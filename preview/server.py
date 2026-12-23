"""
FarmFresh Direct — Standalone Localhost Preview Server (Python 3.12 + SQLite)
Separated cleanly from the production Node.js + MongoDB backend in /backend.
Serves all 16 modules, 12 categories, 96 Indian produce SKUs with Kannada names
and verified Wikimedia Commons photography, secure Super Admin login,
Enterprise BI Analytics, and Rule-Based Business Decision Engine.
"""

from __future__ import annotations

import base64
import email.parser
import email.policy
import hashlib
import hmac
import io
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))
from report_exports import build_csv_bytes, build_pdf_bytes, build_xlsx_bytes
PUBLIC_DIR = BASE_DIR / "public"
DB_PATH = Path(os.environ.get("DB_PATH", str(BASE_DIR / "farmfresh_preview.db")))
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", str(DB_PATH.parent / "uploads")))
SEED_JSON = BASE_DIR.parent / "backend" / "src" / "data" / "catalog-seed.json"
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
WEBHOOK_SECRET = os.environ.get("PAYPAL_WEBHOOK_SECRET") or secrets.token_hex(24)
MAX_IMAGE_BYTES = 5 * 1024 * 1024

DB_LOCK = threading.Lock()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def today_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100_000).hex()
    return f"{salt}${dk}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, dk = stored.split("$", 1)
    except ValueError:
        return False
    check = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100_000).hex()
    return hmac.compare_digest(check, dk)


def mask_secret(val: str) -> str:
    cleaned = val.replace(" ", "")
    return "****" if len(cleaned) <= 4 else "*" * max(4, len(cleaned) - 4) + cleaned[-4:]


def gen_code(prefix: str) -> str:
    return f"{prefix}-{datetime.now().strftime('%y%m%d')}-{secrets.token_hex(3).upper()}"


def round2(n: float) -> float:
    return round(float(n or 0), 2)


def pct_change(curr: float, prev: float) -> float:
    if prev == 0:
        return 100.0 if curr > 0 else 0.0
    return round2(((curr - prev) / prev) * 100)


def csv_cell(value: Any) -> str:
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        s = "'" + s
    return '"' + s.replace('"', '""') + '"'


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def rows_to_dicts(rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]


def detect_image_ext(raw: bytes) -> str | None:
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "webp"
    return None


def save_raw_image_bytes(raw: bytes, prefix: str = "prod") -> str:
    if not raw:
        raise ValueError("Uploaded image file is empty.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise ValueError("Image size exceeds 5 MB limit.")
    ext = detect_image_ext(raw)
    if not ext:
        raise ValueError("Invalid image format. Upload a real JPG, JPEG, PNG, or WebP file.")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"{prefix}-{secrets.token_hex(8)}.{ext}"
    (UPLOAD_DIR / fname).write_bytes(raw)
    return f"/uploads/{fname}"


def save_uploaded_image(data_url: str, prefix: str = "img") -> str:
    m = re.match(r"^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$", data_url.strip(), re.I)
    if not m:
        raise ValueError("Unsupported image format. Upload JPG, JPEG, PNG, or WebP.")
    raw = base64.b64decode(m.group(2))
    return save_raw_image_bytes(raw, prefix=prefix)


def parse_multipart_upload(content_type: str, body_bytes: bytes) -> tuple[bytes | None, str]:
    """Parse multipart/form-data cleanly using stdlib email parser (Python 3.12+ safe, no deprecated cgi)."""
    raw_msg = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1") + body_bytes
    msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(raw_msg)
    file_bytes: bytes | None = None
    prefix = "prod"
    if msg.is_multipart():
        for part in msg.iter_parts():
            disp = part.get_content_disposition()
            name = part.get_param("name", header="content-disposition")
            if disp == "form-data" and name in ("file", "image"):
                payload = part.get_payload(decode=True)
                if payload:
                    file_bytes = payload
            elif disp == "form-data" and name == "prefix":
                payload = part.get_payload(decode=True) or b"prod"
                prefix = re.sub(r"[^a-z0-9_-]", "", payload.decode("utf-8", errors="ignore").lower())[:20] or "prod"
    return file_bytes, prefix


def record_product_history(conn: sqlite3.Connection, pid: str, field: str, old_val: Any, new_val: Any, actor: str) -> None:
    conn.execute(
        "INSERT INTO product_change_history VALUES (?,?,?,?,?,?,?)",
        (f"pch-{secrets.token_hex(4)}", pid, field, "" if old_val is None else str(old_val), "" if new_val is None else str(new_val), actor, utc_now()),
    )


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with DB_LOCK:
        conn = get_conn()
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT UNIQUE,
                phone TEXT UNIQUE,
                password_hash TEXT,
                role TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                availability TEXT DEFAULT 'online',
                vehicle_number TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                role TEXT NOT NULL,
                expires_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS otp_codes (
                phone TEXT PRIMARY KEY,
                code TEXT NOT NULL,
                expires_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS password_resets (
                identifier TEXT PRIMARY KEY,
                code_hash TEXT NOT NULL,
                expires_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS addresses (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                label TEXT NOT NULL,
                recipient_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                line1 TEXT NOT NULL,
                city TEXT NOT NULL,
                state TEXT NOT NULL,
                pincode TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS categories (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                slug TEXT UNIQUE NOT NULL,
                description TEXT,
                parent_id TEXT,
                image_url TEXT,
                image_status TEXT NOT NULL DEFAULT 'needs_review',
                image_attribution TEXT,
                sort_order INTEGER DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY,
                sku TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                kannada_name TEXT,
                category_id TEXT NOT NULL,
                subcategory TEXT,
                description TEXT,
                unit TEXT NOT NULL,
                unit_step REAL NOT NULL DEFAULT 0.5,
                variants_json TEXT NOT NULL DEFAULT '[]',
                purchase_price REAL NOT NULL,
                mrp REAL NOT NULL,
                selling_price REAL NOT NULL,
                available_stock REAL NOT NULL DEFAULT 0,
                low_stock_threshold REAL NOT NULL DEFAULT 15,
                origin_farm TEXT,
                image_url TEXT,
                image_status TEXT NOT NULL DEFAULT 'needs_review',
                image_attribution TEXT,
                is_organic INTEGER NOT NULL DEFAULT 0,
                is_seasonal INTEGER NOT NULL DEFAULT 0,
                is_ready_to_cook INTEGER NOT NULL DEFAULT 0,
                prep_flags_json TEXT NOT NULL DEFAULT '[]',
                package_weight TEXT,
                storage_instructions TEXT,
                prep_date TEXT,
                use_by_date TEXT,
                is_best_seller INTEGER NOT NULL DEFAULT 0,
                is_featured INTEGER NOT NULL DEFAULT 0,
                shelf_life_days INTEGER NOT NULL DEFAULT 4,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS banners (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                subtitle TEXT,
                cta_text TEXT,
                image_url TEXT,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS coupons (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                description TEXT NOT NULL,
                discount_type TEXT NOT NULL,
                discount_value REAL NOT NULL,
                min_order_amount REAL NOT NULL DEFAULT 0,
                max_discount_amount REAL,
                usage_limit INTEGER NOT NULL DEFAULT 1000,
                used_count INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS delivery_slots (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                max_orders INTEGER NOT NULL DEFAULT 150,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS farmers (
                id TEXT PRIMARY KEY,
                farmer_code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                phone TEXT UNIQUE NOT NULL,
                farm_name TEXT NOT NULL,
                village TEXT NOT NULL,
                district TEXT NOT NULL,
                state TEXT NOT NULL,
                pincode TEXT NOT NULL,
                crops TEXT NOT NULL,
                bank_name TEXT,
                account_masked TEXT,
                upi_masked TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                total_procurements INTEGER NOT NULL DEFAULT 0,
                total_paid REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS procurements (
                id TEXT PRIMARY KEY,
                po_number TEXT UNIQUE NOT NULL,
                farmer_id TEXT NOT NULL,
                product_id TEXT NOT NULL,
                product_name TEXT NOT NULL,
                unit TEXT NOT NULL,
                ordered_qty REAL NOT NULL,
                accepted_qty REAL NOT NULL DEFAULT 0,
                rejected_qty REAL NOT NULL DEFAULT 0,
                purchase_price REAL NOT NULL,
                estimated_cost REAL NOT NULL,
                payable_cost REAL NOT NULL DEFAULT 0,
                paid_amount REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'ordered',
                payment_status TEXT NOT NULL DEFAULT 'pending',
                harvest_date TEXT NOT NULL,
                procurement_date TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS inventory_batches (
                id TEXT PRIMARY KEY,
                batch_code TEXT UNIQUE NOT NULL,
                product_id TEXT NOT NULL,
                farmer_id TEXT,
                initial_qty REAL NOT NULL,
                remaining_qty REAL NOT NULL,
                unit_cost REAL NOT NULL,
                grade TEXT NOT NULL DEFAULT 'A',
                expires_at TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active'
            );

            CREATE TABLE IF NOT EXISTS stock_adjustments (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL,
                type TEXT NOT NULL,
                quantity_delta REAL NOT NULL,
                reason TEXT NOT NULL,
                cost_impact REAL NOT NULL DEFAULT 0,
                actor TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS cart_items (
                user_id TEXT NOT NULL,
                product_id TEXT NOT NULL,
                quantity REAL NOT NULL,
                PRIMARY KEY (user_id, product_id)
            );

            CREATE TABLE IF NOT EXISTS cart_meta (
                user_id TEXT PRIMARY KEY,
                coupon_code TEXT
            );

            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY,
                order_number TEXT UNIQUE NOT NULL,
                invoice_number TEXT UNIQUE NOT NULL,
                customer_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                items_json TEXT NOT NULL,
                subtotal REAL NOT NULL,
                discount REAL NOT NULL DEFAULT 0,
                coupon_code TEXT,
                delivery_fee REAL NOT NULL DEFAULT 0,
                tax_total REAL NOT NULL DEFAULT 0,
                grand_total REAL NOT NULL,
                address_json TEXT NOT NULL,
                delivery_instructions TEXT,
                bag_count INTEGER NOT NULL DEFAULT 1,
                slot_label TEXT NOT NULL,
                slot_date TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                payment_status TEXT NOT NULL,
                status TEXT NOT NULL,
                rider_id TEXT,
                rider_name TEXT,
                failure_reason TEXT,
                proof_note TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS support_tickets (
                id TEXT PRIMARY KEY,
                ticket_number TEXT UNIQUE NOT NULL,
                customer_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                category TEXT NOT NULL,
                subject TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                messages_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT 'order',
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS business_settings (
                key TEXT PRIMARY KEY,
                business_name TEXT NOT NULL,
                support_phone TEXT NOT NULL,
                support_email TEXT NOT NULL,
                cod_enabled INTEGER NOT NULL,
                cod_max_order_amount REAL NOT NULL,
                online_payment_enabled INTEGER NOT NULL,
                delivery_fee REAL NOT NULL,
                free_delivery_threshold REAL NOT NULL,
                delivery_cost_per_order REAL NOT NULL DEFAULT 22,
                min_order_amount REAL NOT NULL,
                cancellation_window_minutes INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id TEXT PRIMARY KEY,
                actor_role TEXT NOT NULL,
                action TEXT NOT NULL,
                resource TEXT NOT NULL,
                resource_id TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS payment_transactions (
                id TEXT PRIMARY KEY,
                order_id TEXT,
                order_number TEXT NOT NULL,
                customer_id TEXT,
                customer_name TEXT,
                provider TEXT NOT NULL,
                provider_order_id TEXT,
                provider_transaction_id TEXT,
                idempotency_key TEXT UNIQUE,
                amount REAL NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD',
                status TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'sandbox',
                payer_email TEXT,
                refund_id TEXT,
                refund_amount REAL,
                refund_reason TEXT,
                refunded_at TEXT,
                failure_reason TEXT,
                webhook_events_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS product_reviews (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL,
                customer_id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
                comment TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS product_change_history (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL,
                field_name TEXT NOT NULL,
                old_value TEXT,
                new_value TEXT,
                actor TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        # Safe non-destructive schema migration for existing DBs
        prod_cols = {r[1] for r in conn.execute("PRAGMA table_info(products)").fetchall()}
        if "updated_at" not in prod_cols:
            conn.execute("ALTER TABLE products ADD COLUMN updated_at TEXT")
        if "updated_by" not in prod_cols:
            conn.execute("ALTER TABLE products ADD COLUMN updated_by TEXT")

        seed_data = json.loads(SEED_JSON.read_text(encoding="utf-8"))
        now = utc_now()

        # Preserve any existing Super Admin account in the DB; only seed when none exists yet
        admin_username = os.environ.get("SEED_ADMIN_EMAIL", "admin@farmfresh.local").strip().lower()
        admin_password = os.environ.get("SEED_ADMIN_PASSWORD", "").strip()
        existing_admin = conn.execute("SELECT id FROM users WHERE role='super_admin' OR LOWER(email)=? LIMIT 1", (admin_username,)).fetchone()
        if not existing_admin:
            if not admin_password:
                admin_password = secrets.token_urlsafe(12)
                print(f"[INIT] Created Super Admin '{admin_username}' with generated password (set SEED_ADMIN_PASSWORD to override).")
            conn.execute(
                "INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)",
                ("u-superadmin", "Super Admin", admin_username, "+916376500280", hash_password(admin_password), "super_admin", 1, "online", None, now),
            )

        if conn.execute("SELECT COUNT(*) FROM business_settings").fetchone()[0] == 0:
            conn.execute(
                "INSERT INTO business_settings VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                ("global", "FarmFresh Direct", "+91 6376500280", "support@xtromate.com", 1, 2000, 1, 29, 299, 22, 99, 30),
            )

        # Seed staff, riders & customers if minimal
        if conn.execute("SELECT COUNT(*) FROM users WHERE role='customer'").fetchone()[0] == 0:
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", ("u-ops", "Priya Sharma", "ops@farmfresh.local", "+919829010101", hash_password("Ops@12345"), "ops_manager", 1, "online", None, now))
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", ("u-rider1", "Ravi Kumar", "rider@farmfresh.local", "+919876543211", hash_password("Rider@12345"), "rider", 1, "online", "KA-01-AB-4412", now))
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", ("u-rider2", "Vikram Gowda", "rider2@farmfresh.local", "+919876543212", hash_password("Rider@12345"), "rider", 1, "online", "KA-01-CD-9810", now))
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", ("u-cust1", "Anjali Verma", "anjali@example.com", "+919876543210", hash_password("Fresh@123"), "customer", 1, "online", None, (datetime.now(timezone.utc) - timedelta(days=18)).isoformat()))
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", ("u-cust2", "Karthik Rao", "karthik@example.com", "+919845098450", hash_password("Fresh@123"), "customer", 1, "online", None, (datetime.now(timezone.utc) - timedelta(days=3)).isoformat()))
            conn.execute("INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?,?)", ("addr-1", "u-cust1", "Home", "Anjali Verma", "+919876543210", "Flat 402, Indiranagar 100ft Rd", "Bengaluru", "Karnataka", "560038", 1))
            conn.execute("INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?,?)", ("addr-2", "u-cust2", "Home", "Karthik Rao", "+919845098450", "27, Jayanagar 4th Block", "Bengaluru", "Karnataka", "560011", 1))

        if conn.execute("SELECT COUNT(*) FROM delivery_slots").fetchone()[0] == 0:
            conn.executemany(
                "INSERT INTO delivery_slots VALUES (?,?,?,?,?,?)",
                [
                    ("slot-1", "Early Morning", "06:00", "09:00", 150, 1),
                    ("slot-2", "Mid Morning", "09:00", "12:00", 150, 1),
                    ("slot-3", "Evening Fresh", "16:00", "19:00", 200, 1),
                    ("slot-4", "Night Drop", "19:00", "21:30", 120, 1),
                ],
            )

        if conn.execute("SELECT COUNT(*) FROM farmers").fetchone()[0] == 0:
            conn.executemany(
                "INSERT INTO farmers VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    ("f-1", "FRM-KAR-001", "Basavaraj Gowda", "+919845011111", "Sunbeam Partner Farms", "Kolar", "Kolar", "Karnataka", "563101", "Tomato, Onion, Potato, Beans", "Canara Bank", "********9012", "********@upi", "active", 4, 24500, now),
                    ("f-2", "FRM-RAJ-002", "Mahendra Singh Rathore", "+919829022222", "Rathore Green Acres", "Osian", "Jodhpur", "Rajasthan", "342303", "Spinach, Methi, Carrot, Coriander", "SBI", "********1098", "********@ybl", "active", 3, 14800, now),
                ],
            )

        # Seed categories & products ONCE (INSERT OR IGNORE) so ALL admin edits persist permanently across restarts!
        cat_slug_to_id: dict[str, str] = {}
        for idx, c in enumerate(seed_data["categories"], 1):
            cid = f"cat-{c['slug']}"
            cat_slug_to_id[c["slug"]] = cid
            conn.execute(
                """
                INSERT OR IGNORE INTO categories (id, name, slug, description, parent_id, image_url, image_status, image_attribution, sort_order, is_active)
                VALUES (?,?,?,?,NULL,?,?,?,?,1)
                """,
                (cid, c["name"], c["slug"], c["description"], c.get("imageUrl", ""), c.get("imageStatus", "needs_review"), c.get("imageAttribution", ""), idx),
            )

        prod_by_sku: dict[str, dict[str, Any]] = {}
        for idx, p in enumerate(seed_data["products"], 1):
            pid = f"p-{p['sku'].lower()}"
            cid = cat_slug_to_id[p["categorySlug"]]
            conn.execute(
                """
                INSERT OR IGNORE INTO products (id, sku, name, kannada_name, category_id, subcategory, description, unit, unit_step, variants_json,
                    purchase_price, mrp, selling_price, available_stock, low_stock_threshold, origin_farm, image_url,
                    image_status, image_attribution, is_organic, is_seasonal, is_ready_to_cook, prep_flags_json,
                    package_weight, storage_instructions, prep_date, use_by_date, is_best_seller, is_featured, shelf_life_days, is_active)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
                """,
                (
                    pid, p["sku"], p["name"], p.get("kannadaName", ""), cid, p.get("subcategory", ""), p["description"],
                    p["unit"], p["unitStep"], json.dumps(p.get("variants", [])),
                    p["purchasePrice"], p["mrp"], p["sellingPrice"], p["availableStock"], p["lowStockThreshold"],
                    p["originFarm"], p.get("imageUrl", ""), p.get("imageStatus", "needs_review"),
                    p.get("imageAttribution", ""), 1 if p["isOrganic"] else 0, 1 if p["isSeasonal"] else 0,
                    1 if p.get("isReadyToCook") else 0, json.dumps(p.get("prepFlags", [])),
                    p.get("packageWeight", ""), p.get("storageInstructions", ""),
                    p.get("prepDate", ""), p.get("useByDate", ""),
                    1 if p["isBestSeller"] else 0, 1 if p["isFeatured"] else 0, p["shelfLifeDays"],
                ),
            )
            prod_by_sku[p["sku"]] = {**p, "id": pid}
            exp_days = 1 if p["sku"] in ("LFY-SPN-01", "LFY-MTH-01") else p["shelfLifeDays"]
            exp = (datetime.now(timezone.utc) + timedelta(days=exp_days)).isoformat()
            conn.execute(
                "INSERT OR IGNORE INTO inventory_batches VALUES (?,?,?,?,?,?,?,?,?,?)",
                (f"bat-{idx}", f"BAT-{p['sku']}-01", pid, "f-1" if idx % 2 else "f-2", p["availableStock"], p["availableStock"], p["purchasePrice"], "A", exp, "active"),
            )

        if conn.execute("SELECT COUNT(*) FROM banners").fetchone()[0] == 0:
            cat_img_map = {c["slug"]: c.get("imageUrl", "") for c in seed_data["categories"]}
            conn.executemany(
                "INSERT INTO banners VALUES (?,?,?,?,?,1)",
                [
                    ("ban-1", "Morning Harvest — 20% Off", "Use code FRESH20 on orders ₹199+ • Harvested before sunrise", "Shop Now", cat_img_map.get("daily-vegetables", "")),
                    ("ban-2", "Orchard Fresh Fruits", "Tree-ripened mangoes, apples, pomegranates & berries delivered chilled", "Explore Fruits", cat_img_map.get("fresh-fruits", "")),
                    ("ban-3", "Weekly Family Vegetable Basket", "Save ₹150 with curated farm-fresh combos", "View Combos", cat_img_map.get("vegetable-combos", "")),
                ],
            )

        if conn.execute("SELECT COUNT(*) FROM coupons").fetchone()[0] == 0:
            conn.executemany(
                "INSERT INTO coupons VALUES (?,?,?,?,?,?,?,?,?,1)",
                [
                    ("cpn-1", "FRESH20", "20% off farm-fresh basket up to ₹100", "percent", 20, 199, 100, 50000, 2),
                    ("cpn-2", "FLAT50", "Flat ₹50 off orders above ₹349", "flat", 50, 349, 50, 10000, 1),
                    ("cpn-3", "ORGANIC15", "15% off organic & leafy produce", "percent", 15, 149, 75, 20000, 0),
                ],
            )

        if conn.execute("SELECT COUNT(*) FROM procurements").fetchone()[0] == 0:
            conn.executemany(
                "INSERT INTO procurements VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    ("po-1", "PO-261220-A101", "f-1", "p-veg-okr-01", "Lady's Finger", "kg", 80, 0, 0, 34, 2720, 0, 0, "arrived", "pending", today_str(), today_str()),
                    ("po-2", "PO-261219-B204", "f-2", "p-veg-car-01", "Carrot", "kg", 100, 96, 4, 28, 2800, 2688, 2688, "received", "paid", today_str(), (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")),
                    ("po-3", "PO-261218-C309", "f-1", "p-veg-tom-01", "Tomato", "kg", 200, 194, 6, 22, 4400, 4268, 2000, "received", "partial", today_str(), (datetime.now(timezone.utc) - timedelta(days=2)).strftime("%Y-%m-%d")),
                ],
            )

        # Seed realistic multi-day orders for genuine BI analytics & Rider Run Sheet
        if conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0:
            addr1 = json.dumps({"label": "Home", "recipientName": "Anjali Verma", "phone": "+919876543210", "line1": "Flat 402, Indiranagar 100ft Rd", "city": "Bengaluru", "state": "Karnataka", "pincode": "560038"})
            addr2 = json.dumps({"label": "Home", "recipientName": "Karthik Rao", "phone": "+919845098450", "line1": "27, Jayanagar 4th Block", "city": "Bengaluru", "state": "Karnataka", "pincode": "560011"})

            def mk_item(sku: str, qty: float) -> dict[str, Any]:
                p = prod_by_sku[sku]
                return {
                    "productId": p["id"],
                    "name": p["name"],
                    "kannadaName": p["kannadaName"],
                    "unit": p["unit"],
                    "quantity": qty,
                    "unitPrice": p["sellingPrice"],
                    "purchasePrice": p["purchasePrice"],
                    "imageUrl": p["imageUrl"],
                    "lineSubtotal": round2(p["sellingPrice"] * qty),
                    "batch": f"BAT-{sku}-01",
                }

            demo_orders = [
                ("ord-1", "FF-261220-101", "INV-261220-101", "u-cust1", "Anjali Verma", [mk_item("VEG-TOM-01", 2), mk_item("LFY-SPN-01", 2), mk_item("VEG-OKR-01", 1)], 0, None, 29, addr1, "Call on arrival; leave near shoe rack", 1, "Evening Fresh", today_str(), "cod", "pending", "out_for_delivery", "u-rider1", "Ravi Kumar", None, None, 0),
                ("ord-2", "FF-261220-102", "INV-261220-102", "u-cust2", "Karthik Rao", [mk_item("FRT-APL-01", 1), mk_item("FRT-PMG-01", 1), mk_item("CMB-SMB-01", 1)], 50, "FLAT50", 0, addr2, "Ring bell twice — gate code 4412", 2, "Evening Fresh", today_str(), "online", "paid", "assigned", "u-rider1", "Ravi Kumar", None, None, 0),
                ("ord-3", "FF-261220-103", "INV-261220-103", "u-cust1", "Anjali Verma", [mk_item("VEG-POT-01", 3), mk_item("VEG-ONN-01", 2), mk_item("CRC-BRK-01", 1)], 44, "FRESH20", 29, addr1, "Standard doorstep delivery", 1, "Mid Morning", today_str(), "online", "paid", "ready_for_delivery", None, None, None, None, 0),
                ("ord-4", "FF-261219-098", "INV-261219-098", "u-cust1", "Anjali Verma", [mk_item("CMB-FAM-01", 1), mk_item("FRT-BAN-01", 2)], 0, None, 0, addr1, "", 2, "Early Morning", (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d"), "online", "paid", "delivered", "u-rider1", "Ravi Kumar", None, "Handed over fresh", 1),
                ("ord-5", "FF-261218-092", "INV-261218-092", "u-cust2", "Karthik Rao", [mk_item("MSH-BTN-01", 2), mk_item("EXO-RBP-01", 0.5), mk_item("LFY-COR-01", 2)], 0, None, 29, addr2, "", 1, "Evening Fresh", (datetime.now(timezone.utc) - timedelta(days=2)).strftime("%Y-%m-%d"), "cod", "paid", "delivered", "u-rider2", "Vikram Gowda", None, "COD collected", 2),
                ("ord-6", "FF-261216-085", "INV-261216-085", "u-cust1", "Anjali Verma", [mk_item("CMB-WKL-01", 1)], 100, "FRESH20", 0, addr1, "", 2, "Early Morning", (datetime.now(timezone.utc) - timedelta(days=4)).strftime("%Y-%m-%d"), "online", "paid", "delivered", "u-rider1", "Ravi Kumar", None, "Delivered", 4),
                ("ord-7", "FF-261215-081", "INV-261215-081", "u-cust2", "Karthik Rao", [mk_item("FRT-MNG-01", 2), mk_item("VEG-CAR-01", 1)], 0, None, 0, addr2, "", 1, "Mid Morning", (datetime.now(timezone.utc) - timedelta(days=5)).strftime("%Y-%m-%d"), "online", "paid", "failed_delivery", "u-rider2", "Vikram Gowda", "Customer phone unreachable", None, 5),
                ("ord-8", "FF-261211-074", "INV-261211-074", "u-cust1", "Anjali Verma", [mk_item("VEG-TOM-01", 3), mk_item("VEG-ONN-01", 2), mk_item("BNS-PEA-01", 1)], 0, None, 29, addr1, "", 1, "Early Morning", (datetime.now(timezone.utc) - timedelta(days=9)).strftime("%Y-%m-%d"), "online", "paid", "delivered", "u-rider1", "Ravi Kumar", None, "Delivered", 9),
                ("ord-9", "FF-261205-061", "INV-261205-061", "u-cust1", "Anjali Verma", [mk_item("CMB-DLY-01", 2), mk_item("FRT-STR-01", 1)], 0, None, 0, addr1, "", 2, "Evening Fresh", (datetime.now(timezone.utc) - timedelta(days=15)).strftime("%Y-%m-%d"), "online", "paid", "delivered", "u-rider2", "Vikram Gowda", None, "Delivered", 15),
            ]
            for oid, onum, inum, cid, cname, items, disc, cpn, dfee, addr, instr, bags, slbl, sdate, pm, ps, st, rid, rname, freason, pnote, days_ago in demo_orders:
                sub = round2(sum(i["lineSubtotal"] for i in items))
                gtot = round2(max(0.0, sub - disc + dfee))
                ts = (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()
                conn.execute(
                    "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (oid, onum, inum, cid, cname, json.dumps(items), sub, disc, cpn, dfee, 0, gtot, addr, instr, bags, slbl, sdate, pm, ps, st, rid, rname, freason, pnote, ts),
                )

            conn.execute("INSERT OR IGNORE INTO stock_adjustments VALUES (?,?,?,?,?,?,?,?)", ("adj-1", "p-lfy-spn-01", "wastage", -4, "Outer leaf bruising during grading", 44, "warehouse_staff", now))
            conn.execute("INSERT OR IGNORE INTO support_tickets VALUES (?,?,?,?,?,?,?,?,?)", ("tkt-1", "TKT-261220-001", "u-cust1", "Anjali Verma", "delivery", "Prefer morning bell call", "open", json.dumps([{"role": "customer", "body": "Please call 5 minutes before reaching my flat.", "at": now}]), now))
            conn.execute("INSERT OR IGNORE INTO notifications VALUES (?,?,?,?,?,?,?)", ("n-1", "u-cust1", "Welcome to FarmFresh Direct", "Use FRESH20 for 20% off your morning harvest basket!", "promo", 0, now))
            conn.execute("INSERT OR IGNORE INTO notifications VALUES (?,?,?,?,?,?,?)", ("n-2", "u-superadmin", "Low Stock Alert: Lady's Finger", "Only 9 kg remaining (threshold 20 kg).", "alert", 0, now))
            conn.execute("INSERT OR IGNORE INTO audit_logs VALUES (?,?,?,?,?,?)", ("aud-1", "system", "platform.upgraded_v2", "catalog", "96-skus-12-categories", now))

        conn.commit()
        conn.close()


def audit(conn: sqlite3.Connection, role: str, action: str, resource: str, resource_id: str | None = None) -> None:
    conn.execute("INSERT INTO audit_logs VALUES (?,?,?,?,?,?)", (f"aud-{secrets.token_hex(4)}", role, action, resource, resource_id, utc_now()))


def resolve_range(range_key: str, custom_from: str = "", custom_to: str = "") -> tuple[datetime, datetime, datetime, datetime]:
    now = datetime.now(timezone.utc)
    sod = lambda d: datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
    eod = lambda d: datetime(d.year, d.month, d.day, 23, 59, 59, 999999, tzinfo=timezone.utc)
    frm, to = sod(now - timedelta(days=29)), eod(now)
    if range_key == "today":
        frm = sod(now)
    elif range_key == "yesterday":
        y = now - timedelta(days=1)
        frm, to = sod(y), eod(y)
    elif range_key == "7d":
        frm = sod(now - timedelta(days=6))
    elif range_key == "90d":
        frm = sod(now - timedelta(days=89))
    elif range_key == "this_month":
        frm = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
    elif range_key == "last_month":
        end_prev = datetime(now.year, now.month, 1, tzinfo=timezone.utc) - timedelta(microseconds=1)
        frm, to = datetime(end_prev.year, end_prev.month, 1, tzinfo=timezone.utc), end_prev
    elif range_key == "this_year":
        frm = datetime(now.year, 1, 1, tzinfo=timezone.utc)
    elif range_key == "custom" and custom_from and custom_to:
        frm = sod(datetime.fromisoformat(custom_from))
        to = eod(datetime.fromisoformat(custom_to))
    span = max(timedelta(days=1), to - frm)
    prev_to = frm - timedelta(microseconds=1)
    prev_frm = prev_to - span
    return frm, to, prev_frm, prev_to


def compute_bi(conn: sqlite3.Connection, range_key: str, custom_from: str = "", custom_to: str = "") -> dict[str, Any]:
    frm, to, prev_frm, prev_to = resolve_range(range_key, custom_from, custom_to)
    all_orders = rows_to_dicts(conn.execute("SELECT * FROM orders").fetchall())
    products = rows_to_dicts(conn.execute("SELECT * FROM products WHERE is_active=1").fetchall())
    cats = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM categories").fetchall()}
    prod_map = {p["id"]: p for p in products}
    customers = rows_to_dicts(conn.execute("SELECT id, created_at FROM users WHERE role='customer'").fetchall())
    farmers = rows_to_dicts(conn.execute("SELECT * FROM farmers WHERE status='active'").fetchall())
    procs = rows_to_dicts(conn.execute("SELECT * FROM procurements").fetchall())
    wastage_rows = rows_to_dicts(conn.execute("SELECT * FROM stock_adjustments WHERE type IN ('wastage','damage','expiry')").fetchall())
    settings = dict(conn.execute("SELECT * FROM business_settings WHERE key='global'").fetchone())
    exp_cut = (datetime.now(timezone.utc) + timedelta(hours=48)).isoformat()
    expiring = rows_to_dicts(conn.execute("SELECT b.*, p.name AS product_name, p.selling_price, p.unit FROM inventory_batches b JOIN products p ON p.id=b.product_id WHERE b.status='active' AND b.expires_at<=? ORDER BY b.expires_at", (exp_cut,)).fetchall())

    def in_window(iso: str, a: datetime, b: datetime) -> bool:
        try:
            dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return a <= dt <= b
        except Exception:
            return False

    curr_orders = [o for o in all_orders if in_window(o["created_at"], frm, to)]
    prev_orders = [o for o in all_orders if in_window(o["created_at"], prev_frm, prev_to)]

    def summarize(olist: list[dict[str, Any]]) -> dict[str, Any]:
        active = [o for o in olist if o["status"] not in ("cancelled", "refunded")]
        refunded = [o for o in olist if o["status"] == "refunded"]
        gross_sales = round2(sum(o["subtotal"] for o in active))
        discounts = round2(sum(o["discount"] for o in active))
        refunds = round2(sum(o["grand_total"] for o in refunded))
        deliv_rev = round2(sum(o["delivery_fee"] for o in active))
        net_rev = round2(max(0.0, gross_sales - discounts + deliv_rev - refunds))
        cogs = 0.0
        for o in active:
            for it in json.loads(o["items_json"]):
                unit_cost = it.get("purchasePrice") or prod_map.get(it.get("productId"), {}).get("purchase_price", 0)
                cogs += float(unit_cost) * float(it.get("quantity", 0))
        cogs = round2(cogs)
        deliv_exp = round2(len([o for o in active if o["status"] == "delivered"]) * float(settings.get("delivery_cost_per_order", 22)))
        gross_profit = round2(net_rev - cogs)
        net_profit = round2(gross_profit - deliv_exp)
        margin = round2((gross_profit / net_rev) * 100) if net_rev > 0 else 0.0
        aov = round2(net_rev / len(active)) if active else 0.0
        return {
            "totalOrders": len(olist),
            "activeOrders": len(active),
            "grossSales": gross_sales,
            "discounts": discounts,
            "refunds": refunds,
            "deliveryRevenue": deliv_rev,
            "netRevenue": net_rev,
            "cogs": cogs,
            "deliveryExpenses": deliv_exp,
            "grossProfit": gross_profit,
            "netProfit": net_profit,
            "profitMargin": margin,
            "aov": aov,
        }

    curr = summarize(curr_orders)
    prev = summarize(prev_orders)

    # Trend, product & category analytics
    daily_map: dict[str, dict[str, Any]] = {}
    cat_map: dict[str, float] = {}
    prod_perf: dict[str, dict[str, Any]] = {}
    buyer_ids: set[str] = set()
    for o in curr_orders:
        if o["status"] in ("cancelled", "refunded"):
            continue
        buyer_ids.add(o["customer_id"])
        dk = o["created_at"][:10]
        d = daily_map.setdefault(dk, {"date": dk, "revenue": 0.0, "orders": 0})
        d["revenue"] = round2(d["revenue"] + o["grand_total"])
        d["orders"] += 1
        for it in json.loads(o["items_json"]):
            pid = it.get("productId", "")
            prod = prod_map.get(pid, {})
            cname = cats.get(prod.get("category_id", ""), "Other")
            lrev = float(it.get("lineSubtotal", 0))
            lcost = float(it.get("purchasePrice") or prod.get("purchase_price", 0)) * float(it.get("quantity", 0))
            cat_map[cname] = round2(cat_map.get(cname, 0.0) + lrev)
            pp = prod_perf.setdefault(pid, {"id": pid, "name": it.get("name", ""), "qty": 0.0, "revenue": 0.0, "profit": 0.0})
            pp["qty"] = round2(pp["qty"] + float(it.get("quantity", 0)))
            pp["revenue"] = round2(pp["revenue"] + lrev)
            pp["profit"] = round2(pp["profit"] + (lrev - lcost))

    new_cust = len([c for c in customers if in_window(c["created_at"], frm, to)])
    returning_cust = max(0, len(buyer_ids) - new_cust)
    retention_rate = round2((returning_cust / max(1, len(buyer_ids))) * 100) if buyer_ids else 0.0

    low_stock = [p for p in products if 0 < p["available_stock"] <= p["low_stock_threshold"]]
    oos = [p for p in products if p["available_stock"] <= 0]
    inv_val = round2(sum(p["available_stock"] * p["purchase_price"] for p in products))
    wastage_cost = round2(sum(w["cost_impact"] for w in wastage_rows))
    exp_cost_at_risk = round2(sum(b["remaining_qty"] * b["unit_cost"] for b in expiring))
    exp_retail_at_risk = round2(sum(b["remaining_qty"] * b["selling_price"] for b in expiring))
    wastage_items = [
        {
            "productName": prod_map.get(w["product_id"], {}).get("name", w["product_id"]),
            "unit": prod_map.get(w["product_id"], {}).get("unit", ""),
            "type": w["type"],
            "quantity": abs(float(w["quantity_delta"])),
            "costImpact": round2(w["cost_impact"]),
            "reason": w["reason"],
            "createdAt": w["created_at"][:10],
        }
        for w in wastage_rows
    ]
    expiring_preview = [
        {
            "batchCode": b["batch_code"],
            "productName": b["product_name"],
            "unit": b["unit"],
            "remainingQty": b["remaining_qty"],
            "costAtRisk": round2(b["remaining_qty"] * b["unit_cost"]),
            "retailAtRisk": round2(b["remaining_qty"] * b["selling_price"]),
            "expiresAt": b["expires_at"][:10],
        }
        for b in expiring[:10]
    ]
    wastage_summary = {
        "recordedCost": wastage_cost,
        "recordedQty": round2(sum(abs(float(w["quantity_delta"])) for w in wastage_rows)),
        "recordedEvents": len(wastage_rows),
        "expiringBatchCount": len(expiring),
        "expiringCostAtRisk": exp_cost_at_risk,
        "expiringRetailAtRisk": exp_retail_at_risk,
        "totalExposureCost": round2(wastage_cost + exp_cost_at_risk),
        "wastageLogs": wastage_items,
        "expiringBatches": expiring_preview,
    }
    proc_spend = round2(sum((p["payable_cost"] if p["payable_cost"] > 0 else p["estimated_cost"]) for p in procs))
    proc_paid = round2(sum(p["paid_amount"] for p in procs))
    proc_pending = round2(max(0.0, proc_spend - proc_paid))

    delivered = [o for o in curr_orders if o["status"] == "delivered"]
    failed = [o for o in curr_orders if o["status"] == "failed_delivery"]
    cod_collected = round2(sum(o["grand_total"] for o in delivered if o["payment_method"] == "cod" and o["payment_status"] == "paid"))

    # Rule-Based Business Decision Engine (real DB rows only)
    recs: list[dict[str, Any]] = []
    if oos:
        p = oos[0]
        recs.append({
            "id": f"oos-{p['id']}", "priority": "critical", "category": "inventory",
            "headline": f"Restock {p['name']} immediately because it has 0 {p['unit']} available and is blocking customer orders.",
            "issue": f"{len(oos)} active SKU(s) are out of stock.",
            "metrics": {"SKU": p["sku"], "Available": 0, "Out of Stock SKUs": len(oos)},
            "action": f"Raise an urgent farmer purchase order for {p['name']} and prioritize QC receiving.",
            "expectedImpact": "Prevents lost basket conversions during peak slots.",
            "reason": "Zero-stock SKUs remove demand capture opportunities immediately.",
        })
    if low_stock:
        p = sorted(low_stock, key=lambda x: x["available_stock"] / max(1, x["low_stock_threshold"]))[0]
        recs.append({
            "id": f"low-{p['id']}", "priority": "high", "category": "inventory",
            "headline": f"Replenish {p['name']} inventory today because available stock ({p['available_stock']} {p['unit']}) is below its reorder threshold ({p['low_stock_threshold']} {p['unit']}).",
            "issue": f"{len(low_stock)} SKU(s) are running low on stock.",
            "metrics": {"Product": p["name"], "Stock": f"{p['available_stock']} {p['unit']}", "Threshold": f"{p['low_stock_threshold']} {p['unit']}"},
            "action": f"Approve incoming PO or raise a fresh order for {max(50, int(p['low_stock_threshold'] * 3))} {p['unit']}.",
            "expectedImpact": "Avoids stockouts across today's morning and evening delivery windows.",
            "reason": "Current inventory cannot cover typical daily demand safely.",
        })
    if expiring:
        b = expiring[0]
        risk_val = round2(b["remaining_qty"] * b["selling_price"])
        recs.append({
            "id": f"exp-{b['id']}", "priority": "high", "category": "wastage",
            "headline": f"Promote {b['product_name']} before batch {b['batch_code']} expires within 48 hours to prevent ₹{risk_val:,.0f} in potential wastage.",
            "issue": f"{len(expiring)} active FEFO batch(es) expire inside 48 hours.",
            "metrics": {"Batch": b["batch_code"], "Qty at Risk": f"{b['remaining_qty']} {b['unit']}", "Value": f"₹{risk_val:,.0f}"},
            "action": f"Feature {b['product_name']} in homepage offers or apply a short-window coupon.",
            "expectedImpact": "Recovers working capital and reduces perishable spoilage loss.",
            "reason": "Leafy & tender produce loses shelf value rapidly past 48 hours.",
        })
    if failed:
        recs.append({
            "id": "delivery-fail", "priority": "high", "category": "delivery",
            "headline": f"Review {len(failed)} failed delivery attempt(s) and enforce pre-arrival calls via Rider View.",
            "issue": f"{len(failed)} failed delivery recorded in selected period.",
            "metrics": {"Failed": len(failed), "Delivered": len(delivered)},
            "action": "Contact affected customers to reschedule and confirm slot availability.",
            "expectedImpact": "Cuts repeat dispatch costs and perishable return damage.",
            "reason": "Failed runs double last-mile expense and harm retention.",
        })
    if proc_pending > 0:
        recs.append({
            "id": "payables", "priority": "medium", "category": "procurement",
            "headline": f"Settle ₹{proc_pending:,.0f} in pending farmer payables to protect direct-farm morning harvest priority.",
            "issue": "Unpaid farmer procurement invoices remain open.",
            "metrics": {"Pending": f"₹{proc_pending:,.0f}", "Total Spend": f"₹{proc_spend:,.0f}"},
            "action": "Reconcile QC accepted weights and disburse pending farmer payouts.",
            "expectedImpact": "Sustains reliable zero-middlemen farm supply.",
            "reason": "Direct farmer partners prioritize buyers who pay on time.",
        })
    if not recs:
        recs.append({
            "id": "healthy", "priority": "low", "category": "retention",
            "headline": "Operations are healthy across stock, deliveries, and margins — focus on expanding repeat weekly baskets." if curr["activeOrders"] else "Insufficient order data in this range to generate demand recommendations.",
            "issue": "No critical exceptions triggered.",
            "metrics": {"Orders": curr["activeOrders"], "Low Stock": len(low_stock)},
            "action": "Widen date filter or promote combo baskets to grow repeat orders.",
            "expectedImpact": "Improves customer lifetime value and order density.",
            "reason": "Recommendations are strictly grounded in live database rows.",
        })

    # Live ops counts (all-time current pipeline)
    live_ops = {
        "newOrders": len([o for o in all_orders if o["status"] == "confirmed"]),
        "processing": len([o for o in all_orders if o["status"] in ("picking", "packed")]),
        "pendingDispatch": len([o for o in all_orders if o["status"] == "ready_for_delivery"]),
        "activeDeliveries": len([o for o in all_orders if o["status"] in ("assigned", "out_for_delivery")]),
        "completedToday": len([o for o in all_orders if o["status"] == "delivered" and o["created_at"][:10] == today_str()]),
        "failedDeliveries": len([o for o in all_orders if o["status"] == "failed_delivery"]),
        "criticalInventory": len(oos) + len(low_stock),
        "updatedAt": utc_now(),
    }

    return {
        "range": {"key": range_key, "from": frm.isoformat()[:10], "to": to.isoformat()[:10]},
        "financials": curr,
        "procurementCost": proc_spend,
        "wastageCost": wastage_cost,
        "comparisons": {
            "revenuePct": pct_change(curr["netRevenue"], prev["netRevenue"]),
            "ordersPct": pct_change(curr["activeOrders"], prev["activeOrders"]),
            "aovPct": pct_change(curr["aov"], prev["aov"]),
            "profitPct": pct_change(curr["grossProfit"], prev["grossProfit"]),
        },
        "customers": {
            "totalCustomers": len(customers),
            "newCustomers": new_cust,
            "returningCustomers": returning_cust,
            "retentionRate": retention_rate,
            "avgSpendPerBuyer": round2(curr["netRevenue"] / len(buyer_ids)) if buyer_ids else 0.0,
        },
        "sales": {
            "dailyTrend": sorted(daily_map.values(), key=lambda x: x["date"]),
            "categorySales": sorted([{"category": k, "revenue": v} for k, v in cat_map.items()], key=lambda x: x["revenue"], reverse=True),
            "topProducts": sorted(prod_perf.values(), key=lambda x: x["revenue"], reverse=True)[:8],
            "mostProfitable": sorted(prod_perf.values(), key=lambda x: x["profit"], reverse=True)[:8],
        },
        "inventory": {
            "totalSkus": len(products),
            "inventoryValue": inv_val,
            "lowStockCount": len(low_stock),
            "outOfStockCount": len(oos),
            "expiringBatchCount": len(expiring),
            "wastageCost": wastage_cost,
            "expiringCostAtRisk": exp_cost_at_risk,
            "expiringRetailAtRisk": exp_retail_at_risk,
        },
        "wastageSummary": wastage_summary,
        "procurement": {
            "activeFarmers": len(farmers),
            "totalOrders": len(procs),
            "spend": proc_spend,
            "paid": proc_paid,
            "pendingPayables": proc_pending,
        },
        "delivery": {
            "totalDeliveries": len(delivered) + len(failed),
            "successful": len(delivered),
            "failed": len(failed),
            "codCollected": cod_collected,
        },
        "liveOps": live_ops,
        "decisionEngine": {"primary": recs[0], "recommendations": recs, "generatedAt": utc_now()},
    }


def calc_cart(conn: sqlite3.Connection, user_id: str) -> dict[str, Any]:
    s = dict(conn.execute("SELECT * FROM business_settings WHERE key='global'").fetchone())
    meta = conn.execute("SELECT coupon_code FROM cart_meta WHERE user_id=?", (user_id,)).fetchone()
    coupon_code = meta["coupon_code"] if meta else None
    rows = conn.execute(
        """
        SELECT c.product_id, c.quantity, p.name, p.kannada_name, p.unit, p.selling_price, p.purchase_price, p.mrp, p.available_stock, p.image_url
        FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?
        """,
        (user_id,),
    ).fetchall()
    items = []
    subtotal = 0.0
    for r in rows:
        lsub = round2(r["selling_price"] * r["quantity"])
        subtotal += lsub
        items.append({
            "productId": r["product_id"],
            "name": r["name"],
            "kannadaName": r["kannada_name"],
            "unit": r["unit"],
            "quantity": r["quantity"],
            "unitPrice": r["selling_price"],
            "purchasePrice": r["purchase_price"],
            "mrp": r["mrp"],
            "imageUrl": r["image_url"],
            "availableStock": r["available_stock"],
            "lineSubtotal": lsub,
            "inStock": r["available_stock"] >= r["quantity"],
        })
    subtotal = round2(subtotal)
    discount = 0.0
    applied = None
    warning = None
    if coupon_code:
        cpn = conn.execute("SELECT * FROM coupons WHERE code=? AND is_active=1", (coupon_code.upper(),)).fetchone()
        if cpn and subtotal >= cpn["min_order_amount"]:
            discount = cpn["discount_value"] if cpn["discount_type"] == "flat" else subtotal * cpn["discount_value"] / 100.0
            if cpn["max_discount_amount"]:
                discount = min(discount, cpn["max_discount_amount"])
            discount = round2(min(discount, subtotal))
            applied = cpn["code"]
        elif cpn:
            warning = f"Add ₹{round2(cpn['min_order_amount'] - subtotal)} more to use {cpn['code']}"
        else:
            warning = f"Invalid coupon: {coupon_code}"
    after_disc = max(0.0, subtotal - discount)
    delivery_fee = 0.0 if (subtotal == 0 or after_disc >= s["free_delivery_threshold"]) else float(s["delivery_fee"])
    return {
        "items": items,
        "couponCode": applied,
        "warning": warning,
        "pricing": {
            "subtotal": subtotal,
            "discount": discount,
            "deliveryFee": delivery_fee,
            "taxTotal": 0.0,
            "grandTotal": round2(after_disc + delivery_fee),
            "freeDeliveryRemaining": round2(max(0.0, s["free_delivery_threshold"] - after_disc)),
        },
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def send_json(self, code: int, payload: Any) -> None:
        if getattr(self, "_defer_response", False):
            self._deferred_resp = ("json", code, payload)
            return
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(raw)

    def send_csv(self, filename: str, headers: list[str], rows: list[dict[str, Any]]) -> None:
        buf = io.StringIO()
        buf.write(",".join(csv_cell(h) for h in headers) + "\n")
        for r in rows:
            buf.write(",".join(csv_cell(r.get(h, "")) for h in headers) + "\n")
        data = buf.getvalue().encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"Invalid JSON request body: {exc}")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-PayPal-Sandbox-Hmac")
        self.end_headers()

    def get_session_user(self, conn: sqlite3.Connection) -> dict[str, Any] | None:
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return None
        tok = auth[7:].strip()
        row = conn.execute("SELECT u.id, u.name, u.email, u.phone, u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>? AND u.is_active=1", (tok, time.time())).fetchone()
        return dict(row) if row else None

    def require_customer(self, conn: sqlite3.Connection) -> dict[str, Any]:
        u = self.get_session_user(conn)
        if not u or u["role"] != "customer":
            raise PermissionError("Please log in with your customer account.")
        return u

    def require_rider(self, conn: sqlite3.Connection) -> dict[str, Any]:
        u = self.get_session_user(conn)
        if not u or u["role"] != "rider":
            raise PermissionError("Rider authentication required. Please sign in with your rider account.")
        return u

    def require_admin(self, conn: sqlite3.Connection) -> dict[str, Any]:
        u = self.get_session_user(conn)
        if not u or u["role"] in ("customer", "rider"):
            raise PermissionError("Admin authentication required. Please sign in with an authorized admin account.")
        return u

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path, qs = parsed.path, urllib.parse.parse_qs(parsed.query)
        if path == "/health":
            self.send_json(200, {"status": "ok", "mode": "sqlite-localhost-preview", "timestamp": utc_now()})
            return
        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if path.startswith("/uploads/"):
            fname = Path(path[len("/uploads/"):]).name
            fpath = UPLOAD_DIR / fname
            if not fpath.is_file() or UPLOAD_DIR.resolve() not in fpath.resolve().parents:
                self.send_json(404, {"success": False, "error": {"message": "Image not found"}})
                return
            raw = fpath.read_bytes()
            ctype = mimetypes.guess_type(str(fpath))[0] or "application/octet-stream"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(raw)
            return
        if not path.startswith("/api/v1"):
            file_path = PUBLIC_DIR / ("index.html" if path in ("/", "") else path.lstrip("/"))
            if not file_path.is_file() or PUBLIC_DIR not in file_path.resolve().parents:
                file_path = PUBLIC_DIR / "index.html"
            raw = file_path.read_bytes()
            ctype = mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype == "application/javascript":
                ctype += "; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
            return

        with DB_LOCK:
            conn = get_conn()
            try:
                self._handle_get(conn, path[len("/api/v1"):], qs)
            except PermissionError as pe:
                self.send_json(401, {"success": False, "error": {"code": "UNAUTHORIZED", "message": str(pe)}})
            except Exception as exc:
                self.send_json(500, {"success": False, "error": {"message": str(exc)}})
            finally:
                conn.close()

    def do_POST(self) -> None: self._dispatch("POST")
    def do_PATCH(self) -> None: self._dispatch("PATCH")
    def do_PUT(self) -> None: self._dispatch("PUT")
    def do_DELETE(self) -> None: self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/v1"):
            self.send_json(404, {"success": False, "error": {"message": "Not found"}})
            return
        route = parsed.path[len("/api/v1"):]
        ctype = self.headers.get("Content-Type", "")
        raw_body = b""
        body: dict[str, Any] = {}
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length > 8 * 1024 * 1024:
                raise ValueError("Request payload exceeds 8 MB limit")
            raw_body = self.rfile.read(length) if length else b""
            if "multipart/form-data" in ctype:
                body = {"_multipart_raw": raw_body, "_multipart_ctype": ctype}
            elif raw_body:
                body = json.loads(raw_body.decode("utf-8"))
        except ValueError as ve:
            self.send_json(400, {"success": False, "error": {"message": str(ve)}})
            return
        except Exception as exc:
            self.send_json(400, {"success": False, "error": {"message": f"Invalid request body: {exc}"}})
            return
        with DB_LOCK:
            conn = get_conn()
            self._defer_response = True
            self._deferred_resp = None
            try:
                self._handle_write(conn, method, route, body)
                conn.commit()
                self._defer_response = False
                if self._deferred_resp is not None:
                    _, rcode, rpayload = self._deferred_resp
                    self.send_json(rcode, rpayload)
            except PermissionError as pe:
                conn.rollback()
                self._defer_response = False
                self.send_json(401, {"success": False, "error": {"code": "UNAUTHORIZED", "message": str(pe)}})
            except ValueError as ve:
                conn.rollback()
                self._defer_response = False
                self.send_json(400, {"success": False, "error": {"message": str(ve)}})
            except Exception as exc:
                conn.rollback()
                self._defer_response = False
                self.send_json(500, {"success": False, "error": {"message": str(exc)}})
            finally:
                conn.close()

    def _handle_get(self, conn: sqlite3.Connection, route: str, qs: dict[str, list[str]]) -> None:
        if route == "/bootstrap":
            categories = rows_to_dicts(conn.execute("SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.is_active=1) AS product_count FROM categories c WHERE c.is_active=1 ORDER BY c.sort_order").fetchall())
            products = rows_to_dicts(conn.execute("SELECT * FROM products WHERE is_active=1 ORDER BY is_best_seller DESC, is_featured DESC, name").fetchall())
            review_rows = rows_to_dicts(conn.execute("SELECT * FROM product_reviews ORDER BY created_at DESC").fetchall())
            rev_by_prod: dict[str, list[dict[str, Any]]] = {}
            for rv in review_rows:
                rev_by_prod.setdefault(rv["product_id"], []).append(rv)
            for p in products:
                p["variants"] = json.loads(p.get("variants_json") or "[]")
                p["prep_flags"] = json.loads(p.get("prep_flags_json") or "[]")
                prvs = rev_by_prod.get(p["id"], [])
                p["reviews"] = prvs[:10]
                p["review_count"] = len(prvs)
                p["avg_rating"] = round(sum(r["rating"] for r in prvs) / len(prvs), 1) if prvs else 0.0
            banners = rows_to_dicts(conn.execute("SELECT * FROM banners WHERE is_active=1").fetchall())
            slots = rows_to_dicts(conn.execute("SELECT * FROM delivery_slots WHERE is_active=1").fetchall())
            coupons = rows_to_dicts(conn.execute("SELECT * FROM coupons WHERE is_active=1").fetchall())
            settings = dict(conn.execute("SELECT * FROM business_settings WHERE key='global'").fetchone())

            # Strictly scope private customer data to authenticated customer session
            sess = self.get_session_user(conn)
            cust = sess if (sess and sess["role"] == "customer") else None
            addresses = rows_to_dicts(conn.execute("SELECT * FROM addresses WHERE user_id=?", (cust["id"],)).fetchall()) if cust else []
            orders = rows_to_dicts(conn.execute("SELECT * FROM orders WHERE customer_id=? ORDER BY created_at DESC", (cust["id"],)).fetchall()) if cust else []
            for o in orders:
                o["items"] = json.loads(o["items_json"])
                o["address"] = json.loads(o["address_json"])
                tx = conn.execute("SELECT id, provider_order_id, provider_transaction_id, amount, currency, status, mode, refund_id, refund_amount, failure_reason, created_at FROM payment_transactions WHERE order_id=? AND provider='paypal' ORDER BY created_at DESC LIMIT 1", (o["id"],)).fetchone()
                o["paypal_tx"] = dict(tx) if tx else None
            cart = calc_cart(conn, cust["id"]) if cust else {"items": [], "couponCode": None, "warning": None, "pricing": {"subtotal": 0, "discount": 0, "deliveryFee": 0, "taxTotal": 0, "grandTotal": 0, "freeDeliveryRemaining": settings["free_delivery_threshold"]}}
            notifs = rows_to_dicts(conn.execute("SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30", (cust["id"],)).fetchall()) if cust else []
            tickets = [{**dict(t), "messages": json.loads(t["messages_json"])} for t in conn.execute("SELECT * FROM support_tickets WHERE customer_id=? ORDER BY created_at DESC", (cust["id"],)).fetchall()] if cust else []
            dom_inr = os.environ.get("PAYPAL_DOMESTIC_INR_ALLOWED", "false").lower() == "true"
            paypal_cfg = {
                "configured": bool(os.environ.get("PAYPAL_CLIENT_ID") and os.environ.get("PAYPAL_CLIENT_SECRET")),
                "mode": os.environ.get("PAYPAL_MODE", "sandbox"),
                "domesticInrAllowed": dom_inr,
                "fxInrToUsd": float(os.environ.get("PAYPAL_INR_TO_USD_RATE", "0.012")),
                "supportedCurrencies": ["USD", "EUR", "GBP", "INR"] if dom_inr else ["USD", "EUR", "GBP"],
                "indiaComplianceNote": "PayPal India supports cross-border international payments only (RBI PA-CB-E). For domestic INR orders, use Online Payment Gateway (Razorpay/Cashfree) or Cash on Delivery.",
            }

            self.send_json(200, {"success": True, "data": {
                "categories": categories, "products": products, "banners": banners,
                "slots": slots, "coupons": coupons, "settings": settings,
                "customer": cust, "addresses": addresses, "cart": cart,
                "orders": orders, "notifications": notifs, "tickets": tickets,
                "paypalConfig": paypal_cfg,
            }})
            return

        if route == "/auth/me":
            u = self.get_session_user(conn)
            if not u:
                raise PermissionError("Not signed in")
            self.send_json(200, {"success": True, "data": u})
            return

        if route == "/rider/orders":
            ruser = self.require_rider(conn)
            rows = rows_to_dicts(conn.execute("SELECT * FROM orders WHERE rider_id=? AND status IN ('assigned','accepted','picked_up','out_for_delivery','delivered','failed_delivery') ORDER BY created_at DESC", (ruser["id"],)).fetchall())
            for r in rows:
                r["items"] = json.loads(r["items_json"])
                r["address"] = json.loads(r["address_json"])
            self.send_json(200, {"success": True, "data": rows})
            return

        if route == "/sync-version":
            last_aud = conn.execute("SELECT created_at FROM audit_logs ORDER BY created_at DESC LIMIT 1").fetchone()
            cnt_ord = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
            self.send_json(200, {"success": True, "data": {"lastAuditAt": last_aud[0] if last_aud else "", "orders": cnt_ord, "ts": utc_now()}})
            return

        if route == "/orders":
            u = self.get_session_user(conn)
            if not u:
                raise PermissionError("Please log in to view orders.")
            if u["role"] == "customer":
                rows = rows_to_dicts(conn.execute("SELECT * FROM orders WHERE customer_id=? ORDER BY created_at DESC", (u["id"],)).fetchall())
            else:
                rows = rows_to_dicts(conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall())
            for r in rows:
                r["items"] = json.loads(r["items_json"])
                r["address"] = json.loads(r["address_json"])
            self.send_json(200, {"success": True, "data": rows})
            return

        if route == "/cart":
            c = self.require_customer(conn)
            self.send_json(200, {"success": True, "data": calc_cart(conn, c["id"])})
            return

        if route == "/payments/paypal/config":
            dom_inr = os.environ.get("PAYPAL_DOMESTIC_INR_ALLOWED", "false").lower() == "true"
            self.send_json(200, {"success": True, "data": {
                "configured": bool(os.environ.get("PAYPAL_CLIENT_ID") and os.environ.get("PAYPAL_CLIENT_SECRET")),
                "mode": os.environ.get("PAYPAL_MODE", "sandbox"),
                "domesticInrAllowed": dom_inr,
                "fxInrToUsd": float(os.environ.get("PAYPAL_INR_TO_USD_RATE", "0.012")),
                "supportedCurrencies": ["USD", "EUR", "GBP", "INR"] if dom_inr else ["USD", "EUR", "GBP"],
                "indiaComplianceNote": "PayPal India supports cross-border international payments only (RBI PA-CB-E). Domestic INR orders must use Razorpay/Cashfree or Cash on Delivery.",
            }})
            return

        if route == "/payments/paypal/transactions":
            self.require_admin(conn)
            rows = rows_to_dicts(conn.execute("SELECT * FROM payment_transactions WHERE provider='paypal' ORDER BY created_at DESC LIMIT 200").fetchall())
            for r in rows:
                r["webhook_events"] = json.loads(r.get("webhook_events_json") or "[]")
            self.send_json(200, {"success": True, "data": rows})
            return

        if route == "/admin/image-audit":
            self.require_admin(conn)
            cats = rows_to_dicts(conn.execute("SELECT id, name, slug, image_url, image_status FROM categories").fetchall())
            prods = rows_to_dicts(conn.execute("SELECT id, sku, name, category_id, image_url, image_status FROM products").fetchall())
            seen: dict[str, list[str]] = {}
            missing_cats = [c for c in cats if not c["image_url"] or c["image_status"] != "verified"]
            missing_prods = [p for p in prods if not p["image_url"] or p["image_status"] != "verified"]
            bad_urls = []
            for item in cats + prods:
                u = (item.get("image_url") or "").strip()
                if not u:
                    continue
                if not (u.startswith("https://") or u.startswith("data:image/") or u.startswith("/uploads/")):
                    bad_urls.append(item["name"])
                key = u[:200] if u.startswith("data:image/") else u
                seen.setdefault(key, []).append(item["name"])
            duplicates = [{"url": k, "items": v} for k, v in seen.items() if len(v) > 1]
            self.send_json(200, {"success": True, "data": {
                "totalCategories": len(cats),
                "totalProducts": len(prods),
                "missingCategories": missing_cats,
                "missingProducts": missing_prods,
                "duplicateImages": duplicates,
                "invalidUrls": bad_urls,
            }})
            return

        # Protected admin routes
        if route == "/admin/bi":
            self.require_admin(conn)
            rng = qs.get("range", ["30d"])[0]
            cf = qs.get("from", [""])[0]
            ct = qs.get("to", [""])[0]
            self.send_json(200, {"success": True, "data": compute_bi(conn, rng, cf, ct)})
            return

        # Add allOrders for Admin Orders tab
        if route == "/admin/overview":
            self.require_admin(conn)
            all_orders = rows_to_dicts(conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall())
            for o in all_orders:
                o["items"] = json.loads(o["items_json"])
                o["address"] = json.loads(o["address_json"])
            all_users = rows_to_dicts(conn.execute("SELECT id, name, email, phone, role, is_active, availability, vehicle_number, created_at FROM users ORDER BY role, name").fetchall())
            all_prods_admin = rows_to_dicts(conn.execute("SELECT * FROM products ORDER BY is_active DESC, is_featured DESC, name").fetchall())
            for p in all_prods_admin:
                p["variants"] = json.loads(p.get("variants_json") or "[]")
                p["prep_flags"] = json.loads(p.get("prep_flags_json") or "[]")
            counts = {
                "totalCustomers": len([x for x in all_users if x["role"] == "customer"]),
                "totalFarmers": conn.execute("SELECT COUNT(*) FROM farmers WHERE status='active'").fetchone()[0],
                "totalRiders": len([x for x in all_users if x["role"] == "rider"]),
                "totalProducts": len([x for x in all_prods_admin if x["is_active"] == 1]),
                "totalOrders": len(all_orders),
                "pendingOrders": len([o for o in all_orders if o["status"] in ("pending_payment", "confirmed", "picking", "packed", "ready_for_delivery", "assigned", "accepted", "picked_up", "out_for_delivery")]),
                "completedOrders": len([o for o in all_orders if o["status"] == "delivered"]),
                "cancelledOrders": len([o for o in all_orders if o["status"] in ("cancelled", "refunded")]),
                "totalSales": round2(sum(o["grand_total"] for o in all_orders if o["status"] not in ("cancelled", "refunded"))),
            }
            self.send_json(200, {"success": True, "data": {
                "counts": counts,
                "orders": all_orders,
                "products": all_prods_admin,
                "farmers": rows_to_dicts(conn.execute("SELECT * FROM farmers ORDER BY created_at DESC").fetchall()),
                "procurements": rows_to_dicts(conn.execute("SELECT pr.*, f.name AS farmer_name, f.farm_name FROM procurements pr JOIN farmers f ON f.id=pr.farmer_id ORDER BY pr.procurement_date DESC").fetchall()),
                "batches": rows_to_dicts(conn.execute("SELECT b.*, p.name AS product_name, p.unit FROM inventory_batches b JOIN products p ON p.id=b.product_id ORDER BY b.expires_at").fetchall()),
                "adjustments": rows_to_dicts(conn.execute("SELECT a.*, p.name AS product_name FROM stock_adjustments a JOIN products p ON p.id=a.product_id ORDER BY a.created_at DESC LIMIT 80").fetchall()),
                "riders": rows_to_dicts(conn.execute("SELECT id, name, email, phone, availability, vehicle_number, is_active FROM users WHERE role='rider' ORDER BY name").fetchall()),
                "users": all_users,
                "tickets": [{**dict(t), "messages": json.loads(t["messages_json"])} for t in conn.execute("SELECT * FROM support_tickets ORDER BY created_at DESC").fetchall()],
                "audits": rows_to_dicts(conn.execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100").fetchall()),
                "categories": rows_to_dicts(conn.execute("SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.is_active=1) AS product_count FROM categories c ORDER BY c.sort_order").fetchall()),
                "flaggedImages": rows_to_dicts(conn.execute("SELECT id, sku, name, image_status FROM products WHERE is_active=1 AND (image_status != 'verified' OR image_url = '')").fetchall()),
            }})
            return

        if route.startswith("/admin/products/") and route.endswith("/history"):
            self.require_admin(conn)
            pid = route.split("/")[3]
            hist = rows_to_dicts(conn.execute("SELECT * FROM product_change_history WHERE product_id=? ORDER BY created_at DESC LIMIT 50", (pid,)).fetchall())
            self.send_json(200, {"success": True, "data": hist})
            return

        if route.startswith("/admin/reports/"):
            self.require_admin(conn)
            rtype = route.split("/")[-1]
            fmt = qs.get("format", ["json"])[0].lower()
            rng = qs.get("range", ["30d"])[0]
            cf = qs.get("from", [""])[0]
            ct = qs.get("to", [""])[0]
            rng_map = {"today": "today", "7d": "7d", "30d": "30d", "monthly": "this_month", "yearly": "this_year", "custom": "custom"}
            frm, to, _, _ = resolve_range(rng_map.get(rng, "30d"), cf, ct)
            f_iso, t_iso = frm.isoformat(), to.isoformat()
            date_label = f"{f_iso[:10]} to {t_iso[:10]}"

            def in_rng(ts: str) -> bool:
                s = str(ts or "")[:10]
                return f_iso[:10] <= s <= t_iso[:10]

            all_orders = rows_to_dicts(conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall())
            rng_orders = [o for o in all_orders if in_rng(o["created_at"])]
            settings = dict(conn.execute("SELECT * FROM business_settings WHERE key='global'").fetchone())
            summary: dict[str, Any] = {}

            if rtype == "sales":
                title = "Sales Report"
                headers = ["order_number", "order_date", "customer_name", "status", "payment_method", "subtotal", "discount", "delivery_fee", "grand_total"]
                rows = [{**o, "order_date": o["created_at"][:10]} for o in rng_orders]
                act = [o for o in rng_orders if o["status"] not in ("cancelled", "refunded")]
                summary = {"Total Orders": len(rng_orders), "Valid Sales Orders": len(act), "Total Sales": f"Rs.{round2(sum(o['grand_total'] for o in act)):,.2f}"}
            elif rtype == "orders":
                title = "Orders Report"
                headers = ["order_number", "order_date", "customer_name", "status", "payment_method", "payment_status", "rider_name", "grand_total"]
                rows = [{**o, "order_date": o["created_at"][:10], "rider_name": o["rider_name"] or "Unassigned"} for o in rng_orders]
                summary = {
                    "Total": len(rng_orders),
                    "Pending": len([o for o in rng_orders if o["status"] not in ("delivered", "cancelled", "refunded", "failed_delivery")]),
                    "Completed": len([o for o in rng_orders if o["status"] == "delivered"]),
                    "Cancelled/Refunded": len([o for o in rng_orders if o["status"] in ("cancelled", "refunded")]),
                }
            elif rtype == "products":
                title = "Products Report"
                headers = ["sku", "name", "unit", "purchase_price", "mrp", "selling_price", "available_stock", "availability", "image_status", "updated_at"]
                prods = rows_to_dicts(conn.execute("SELECT * FROM products ORDER BY name").fetchall())
                rows = [{**p, "availability": "Active" if p["is_active"] else "Inactive", "updated_at": str(p.get("updated_at") or "")[:10]} for p in prods]
                summary = {"Total SKUs": len(prods), "Active": len([p for p in prods if p["is_active"]]), "Verified Photos": len([p for p in prods if p["image_status"] == "verified"])}
            elif rtype == "customers":
                title = "Customer Report"
                headers = ["name", "email", "phone", "joined_date", "status", "total_orders", "total_spent"]
                custs = rows_to_dicts(conn.execute("SELECT id, name, email, phone, is_active, created_at FROM users WHERE role='customer' ORDER BY name").fetchall())
                rows = []
                for cu in custs:
                    co = [o for o in rng_orders if o["customer_id"] == cu["id"] and o["status"] not in ("cancelled", "refunded")]
                    rows.append({"name": cu["name"], "email": cu["email"], "phone": cu["phone"] or "", "joined_date": cu["created_at"][:10], "status": "Active" if cu["is_active"] else "Inactive", "total_orders": len(co), "total_spent": round2(sum(o["grand_total"] for o in co))})
                summary = {"Registered Customers": len(custs), "Active Buyers in Range": len([r for r in rows if r["total_orders"] > 0])}
            elif rtype == "delivery":
                title = "Delivery Report"
                headers = ["rider_name", "total_assigned", "pending", "active", "completed", "failed", "cod_collected"]
                riders = rows_to_dicts(conn.execute("SELECT id, name FROM users WHERE role='rider' ORDER BY name").fetchall())
                rows = []
                for rd in riders:
                    ro = [o for o in rng_orders if o["rider_id"] == rd["id"]]
                    rows.append({
                        "rider_name": rd["name"],
                        "total_assigned": len(ro),
                        "pending": len([o for o in ro if o["status"] == "assigned"]),
                        "active": len([o for o in ro if o["status"] in ("accepted", "picked_up", "out_for_delivery")]),
                        "completed": len([o for o in ro if o["status"] == "delivered"]),
                        "failed": len([o for o in ro if o["status"] == "failed_delivery"]),
                        "cod_collected": round2(sum(o["grand_total"] for o in ro if o["payment_method"] == "cod" and o["status"] == "delivered")),
                    })
                summary = {"Total Deliveries": sum(r["total_assigned"] for r in rows), "Completed": sum(r["completed"] for r in rows), "Failed": sum(r["failed"] for r in rows)}
            elif rtype == "inventory":
                title = "Inventory & Stock Report"
                headers = ["sku", "name", "unit", "available_stock", "low_stock_threshold", "stock_status", "purchase_price", "selling_price", "stock_value"]
                prods = rows_to_dicts(conn.execute("SELECT * FROM products WHERE is_active=1 ORDER BY available_stock ASC").fetchall())
                rows = [{
                    **p,
                    "stock_status": "Out of Stock" if p["available_stock"] <= 0 else ("Low Stock" if p["available_stock"] <= p["low_stock_threshold"] else "In Stock"),
                    "stock_value": round2(p["available_stock"] * p["purchase_price"]),
                } for p in prods]
                summary = {
                    "Active SKUs": len(prods),
                    "Low Stock": len([r for r in rows if r["stock_status"] == "Low Stock"]),
                    "Out of Stock": len([r for r in rows if r["stock_status"] == "Out of Stock"]),
                    "Total Value": f"Rs.{round2(sum(r['stock_value'] for r in rows)):,.2f}",
                }
            elif rtype == "revenue":
                title = "Revenue & Profit Report"
                bi_rep = compute_bi(conn, rng_map.get(rng, "30d"), cf, ct)
                fin = bi_rep["financials"]
                headers = ["metric", "amount_inr"]
                rows = [
                    {"metric": "Gross Sales", "amount_inr": fin["grossSales"]},
                    {"metric": "Discounts Given", "amount_inr": fin["discounts"]},
                    {"metric": "Delivery Fee Collected", "amount_inr": fin["deliveryRevenue"]},
                    {"metric": "Refunds Issued", "amount_inr": fin["refunds"]},
                    {"metric": "Net Revenue", "amount_inr": fin["netRevenue"]},
                    {"metric": "Procurement Cost (COGS)", "amount_inr": fin["cogs"]},
                    {"metric": "Delivery Expenses", "amount_inr": fin["deliveryExpenses"]},
                    {"metric": "Gross Profit", "amount_inr": fin["grossProfit"]},
                    {"metric": "Net Profit", "amount_inr": fin["netProfit"]},
                    {"metric": "Profit Margin (%)", "amount_inr": fin["profitMargin"]},
                ]
                summary = {"Net Revenue": f"Rs.{fin['netRevenue']:,.2f}", "Gross Profit": f"Rs.{fin['grossProfit']:,.2f}", "Net Profit": f"Rs.{fin['netProfit']:,.2f}", "Margin": f"{fin['profitMargin']}%"}
            elif rtype in ("procurement", "farmer-purchases"):
                title = "Procurement Report"
                headers = ["po_number", "farmer_name", "product_name", "ordered_qty", "accepted_qty", "rejected_qty", "estimated_cost", "payable_cost", "paid_amount", "payment_status", "status"]
                rows = rows_to_dicts(conn.execute("SELECT pr.po_number, f.name AS farmer_name, pr.product_name, pr.ordered_qty, pr.accepted_qty, pr.rejected_qty, pr.estimated_cost, pr.payable_cost, pr.paid_amount, pr.payment_status, pr.status FROM procurements pr JOIN farmers f ON f.id=pr.farmer_id").fetchall())
                summary = {"Purchase Orders": len(rows)}
            elif rtype == "wastage":
                title = "Wastage Report"
                headers = ["created_at", "product_name", "type", "quantity_delta", "cost_impact", "reason"]
                rows = rows_to_dicts(conn.execute("SELECT a.created_at, p.name AS product_name, a.type, a.quantity_delta, a.cost_impact, a.reason FROM stock_adjustments a JOIN products p ON p.id=a.product_id ORDER BY a.created_at DESC").fetchall())
                summary = {"Events": len(rows), "Cost Impact": f"Rs.{round2(sum(r['cost_impact'] for r in rows)):,.2f}"}
            else:
                raise ValueError("Unknown report type")

            if fmt == "csv":
                data = build_csv_bytes(title, date_label, headers, rows)
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="farmfresh-{rtype}-{f_iso[:10]}.csv"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if fmt == "xlsx":
                data = build_xlsx_bytes(title, date_label, headers, rows, summary)
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                self.send_header("Content-Disposition", f'attachment; filename="farmfresh-{rtype}-{f_iso[:10]}.xlsx"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if fmt == "pdf":
                data = build_pdf_bytes(title, date_label, headers, rows, summary)
                self.send_response(200)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Disposition", f'attachment; filename="farmfresh-{rtype}-{f_iso[:10]}.pdf"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self.send_json(200, {"success": True, "data": {"title": title, "dateLabel": date_label, "summary": summary, "headers": headers, "rows": rows}})
            return

        self.send_json(404, {"success": False, "error": {"message": f"Unknown route {route}"}})

    def _handle_write(self, conn: sqlite3.Connection, method: str, route: str, body: dict[str, Any]) -> None:
        # =========================================
        # Customer Auth (separate from Admin/Rider)
        # =========================================
        if route == "/auth/customer/register" and method == "POST":
            name = str(body.get("name", "")).strip()
            phone = str(body.get("phone", "")).strip()
            email = str(body.get("email", "")).strip().lower()
            pw = str(body.get("password", ""))
            if len(name) < 2:
                raise ValueError("Please enter your full name")
            if not phone or len("".join(ch for ch in phone if ch.isdigit())) < 10:
                raise ValueError("Please enter a valid 10-digit mobile number")
            if "@" not in email or "." not in email:
                raise ValueError("Please enter a valid email address")
            if len(pw) < 6:
                raise ValueError("Password must be at least 6 characters")
            if "confirmPassword" in body and body.get("confirmPassword") != pw:
                raise ValueError("Passwords do not match")
            norm_phone = phone if phone.startswith("+") else "+91" + phone.lstrip("0")
            dup = conn.execute("SELECT id FROM users WHERE LOWER(email)=? OR phone=?", (email, norm_phone)).fetchone()
            if dup:
                raise ValueError("An account with this email or mobile number already exists")
            uid = f"u-c-{secrets.token_hex(4)}"
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", (uid, name, email, norm_phone, hash_password(pw), "customer", 1, "online", None, utc_now()))
            tok = secrets.token_urlsafe(32)
            conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (tok, uid, "customer", time.time() + 86400 * 30))
            audit(conn, "customer", "auth.customer_registered", "user", email)
            self.send_json(201, {"success": True, "data": {"accessToken": tok, "user": {"id": uid, "name": name, "email": email, "phone": norm_phone, "role": "customer"}}})
            return

        if route == "/auth/customer/login" and method == "POST":
            ident = str(body.get("identifier", "")).strip()
            pw = str(body.get("password", ""))
            norm_phone = ident if ident.startswith("+") else "+91" + ident.lstrip("0")
            user = conn.execute("SELECT * FROM users WHERE role='customer' AND is_active=1 AND (LOWER(email)=? OR phone=? OR phone=?)", (ident.lower(), ident, norm_phone)).fetchone()
            if not user or not user["password_hash"] or not verify_password(pw, user["password_hash"]):
                raise PermissionError("Invalid email/mobile number or password")
            tok = secrets.token_urlsafe(32)
            conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (tok, user["id"], "customer", time.time() + 86400 * 30))
            audit(conn, "customer", "auth.customer_login", "user", user["email"])
            self.send_json(200, {"success": True, "data": {"accessToken": tok, "user": {"id": user["id"], "name": user["name"], "email": user["email"], "phone": user["phone"], "role": "customer"}}})
            return

        if route == "/auth/otp/request" and method == "POST":
            phone = str(body.get("phone", "")).strip()
            norm_phone = phone if phone.startswith("+") else "+91" + phone.lstrip("0")
            code = f"{secrets.randbelow(900000) + 100000}"
            conn.execute("INSERT INTO otp_codes (phone, code, expires_at) VALUES (?,?,?) ON CONFLICT(phone) DO UPDATE SET code=excluded.code, expires_at=excluded.expires_at", (norm_phone, code, time.time() + 300))
            self.send_json(200, {"success": True, "data": {"phone": norm_phone, "devOtp": code, "expiresInSeconds": 300}})
            return

        if route == "/auth/otp/verify" and method == "POST":
            phone = str(body.get("phone", "")).strip()
            otp = str(body.get("otp", "")).strip()
            norm_phone = phone if phone.startswith("+") else "+91" + phone.lstrip("0")
            row = conn.execute("SELECT * FROM otp_codes WHERE phone=? AND expires_at>?", (norm_phone, time.time())).fetchone()
            if not row or not hmac.compare_digest(row["code"], otp):
                raise ValueError("Invalid or expired OTP code")
            conn.execute("DELETE FROM otp_codes WHERE phone=?", (norm_phone,))
            user = conn.execute("SELECT * FROM users WHERE phone=? AND role='customer'", (norm_phone,)).fetchone()
            if not user:
                uid = f"u-c-{secrets.token_hex(4)}"
                nm = str(body.get("name", "")).strip() or "Fresh Customer"
                conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", (uid, nm, f"{norm_phone.lstrip('+')}@customer.local", norm_phone, None, "customer", 1, "online", None, utc_now()))
                user = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            tok = secrets.token_urlsafe(32)
            conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (tok, user["id"], "customer", time.time() + 86400 * 30))
            self.send_json(200, {"success": True, "data": {"accessToken": tok, "user": {"id": user["id"], "name": user["name"], "email": user["email"], "phone": user["phone"], "role": "customer"}}})
            return

        if route == "/auth/password/forgot" and method == "POST":
            ident = str(body.get("identifier", "")).strip()
            norm_phone = ident if ident.startswith("+") else "+91" + ident.lstrip("0")
            user = conn.execute("SELECT * FROM users WHERE role='customer' AND (LOWER(email)=? OR phone=? OR phone=?)", (ident.lower(), ident, norm_phone)).fetchone()
            if not user:
                self.send_json(200, {"success": True, "data": {"sent": True, "message": "If an account matches, a 6-digit reset code was issued."}})
                return
            code = f"{secrets.randbelow(900000) + 100000}"
            conn.execute("INSERT INTO password_resets VALUES (?,?,?) ON CONFLICT(identifier) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at", (user["id"], hash_password(code), time.time() + 600))
            self.send_json(200, {"success": True, "data": {"sent": True, "devResetCode": code, "message": "6-digit reset code generated (preview mode)."}})
            return

        if route == "/auth/password/reset" and method == "POST":
            ident = str(body.get("identifier", "")).strip()
            code = str(body.get("code", "")).strip()
            new_pw = str(body.get("newPassword", ""))
            if len(new_pw) < 6:
                raise ValueError("New password must be at least 6 characters")
            norm_phone = ident if ident.startswith("+") else "+91" + ident.lstrip("0")
            user = conn.execute("SELECT * FROM users WHERE role='customer' AND (LOWER(email)=? OR phone=? OR phone=?)", (ident.lower(), ident, norm_phone)).fetchone()
            if not user:
                raise ValueError("Invalid account or reset code")
            rst = conn.execute("SELECT * FROM password_resets WHERE identifier=? AND expires_at>?", (user["id"], time.time())).fetchone()
            if not rst or not verify_password(code, rst["code_hash"]):
                raise ValueError("Invalid or expired reset code")
            conn.execute("UPDATE users SET password_hash=? WHERE id=?", (hash_password(new_pw), user["id"]))
            conn.execute("DELETE FROM password_resets WHERE identifier=?", (user["id"],))
            conn.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
            audit(conn, "customer", "auth.password_reset", "user", user["email"])
            self.send_json(200, {"success": True, "data": {"reset": True}})
            return

        # Dedicated Delivery Rider Login (strict role='rider')
        if route == "/auth/rider/login" and method == "POST":
            ident = str(body.get("email") or body.get("identifier") or "").strip().lower()
            pw = str(body.get("password", ""))
            user = conn.execute("SELECT * FROM users WHERE role='rider' AND is_active=1 AND (LOWER(email)=? OR phone=?)", (ident, ident)).fetchone()
            if not user or not user["password_hash"] or not verify_password(pw, user["password_hash"]):
                raise PermissionError("Invalid rider email or password")
            tok = secrets.token_urlsafe(32)
            conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (tok, user["id"], "rider", time.time() + 86400 * 7))
            audit(conn, "rider", "auth.rider_login", "user", user["email"])
            self.send_json(200, {"success": True, "data": {"accessToken": tok, "user": {"id": user["id"], "name": user["name"], "email": user["email"], "phone": user["phone"], "vehicle_number": user["vehicle_number"], "role": "rider"}}})
            return

        # Dedicated Admin/Staff Login (rejects both customers and riders!)
        if route == "/auth/admin/login" and method == "POST":
            ident = str(body.get("email", "")).strip().lower()
            pw = str(body.get("password", ""))
            user = conn.execute("SELECT * FROM users WHERE LOWER(email)=? AND is_active=1", (ident,)).fetchone()
            if not user or not user["password_hash"] or not verify_password(pw, user["password_hash"]):
                raise PermissionError("Invalid admin username/email or password")
            if user["role"] in ("customer", "rider"):
                raise PermissionError("Not authorized for the Admin console")
            tok = secrets.token_urlsafe(32)
            conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (tok, user["id"], user["role"], time.time() + 86400 * 7))
            audit(conn, user["role"], "auth.admin_login", "user", user["email"])
            self.send_json(200, {"success": True, "data": {"accessToken": tok, "user": {"id": user["id"], "name": user["name"], "email": user["email"], "role": user["role"]}}})
            return

        if route == "/auth/logout" and method == "POST":
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                conn.execute("DELETE FROM sessions WHERE token=?", (auth[7:].strip(),))
            self.send_json(200, {"success": True, "data": {"loggedOut": True}})
            return

        if route == "/auth/change-password" and method == "POST":
            u = self.get_session_user(conn)
            if not u:
                raise PermissionError("Please sign in first")
            row = conn.execute("SELECT password_hash FROM users WHERE id=?", (u["id"],)).fetchone()
            if not row or not row["password_hash"] or not verify_password(str(body.get("currentPassword", "")), row["password_hash"]):
                raise PermissionError("Current password is incorrect")
            new_pw = str(body.get("newPassword", ""))
            if len(new_pw) < 6:
                raise ValueError("New password must be at least 6 characters")
            conn.execute("UPDATE users SET password_hash=? WHERE id=?", (hash_password(new_pw), u["id"]))
            audit(conn, u["role"], "auth.password_changed", "user", u["email"])
            self.send_json(200, {"success": True, "data": {"changed": True}})
            return

        if route == "/auth/me" and method in ("PATCH", "PUT"):
            c = self.require_customer(conn)
            name = str(body.get("name", c["name"])).strip()
            phone = str(body.get("phone", c["phone"] or "")).strip()
            if len(name) < 2:
                raise ValueError("Name must be at least 2 characters")
            if phone:
                norm_phone = phone if phone.startswith("+") else "+91" + phone.lstrip("0")
                dup = conn.execute("SELECT id FROM users WHERE phone=? AND id!=?", (norm_phone, c["id"])).fetchone()
                if dup:
                    raise ValueError("Phone number is already used by another account")
            else:
                norm_phone = c["phone"]
            conn.execute("UPDATE users SET name=?, phone=? WHERE id=?", (name, norm_phone, c["id"]))
            audit(conn, "customer", "profile.updated", "user", c["email"])
            self.send_json(200, {"success": True, "data": {"name": name, "phone": norm_phone}})
            return

        if route.startswith("/products/") and route.endswith("/reviews") and method == "POST":
            c = self.require_customer(conn)
            pid = route.split("/")[2]
            prod = conn.execute("SELECT id, name FROM products WHERE id=? AND is_active=1", (pid,)).fetchone()
            if not prod:
                raise ValueError("Product not found")
            rating = int(body.get("rating", 0))
            if rating < 1 or rating > 5:
                raise ValueError("Rating must be between 1 and 5")
            comment = str(body.get("comment", "")).strip()[:500]
            rid = f"rev-{secrets.token_hex(4)}"
            conn.execute("INSERT INTO product_reviews VALUES (?,?,?,?,?,?,?)", (rid, pid, c["id"], c["name"], rating, comment, utc_now()))
            audit(conn, "customer", "review.submitted", "product", prod["name"])
            self.send_json(201, {"success": True, "data": {"id": rid, "rating": rating}})
            return

        # Customer Cart, Checkout, Addresses & Support (Strictly scoped to logged-in customer!)
        if route == "/cart/items" and method == "PUT":
            c = self.require_customer(conn)
            pid, qty = body["productId"], float(body["quantity"])
            if qty <= 0:
                conn.execute("DELETE FROM cart_items WHERE user_id=? AND product_id=?", (c["id"], pid))
            else:
                conn.execute("INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?,?,?) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=excluded.quantity", (c["id"], pid, round(qty, 2)))
            self.send_json(200, {"success": True, "data": calc_cart(conn, c["id"])})
            return

        if route == "/cart/coupon" and method == "POST":
            c = self.require_customer(conn)
            code = (body.get("code") or "").strip().upper() or None
            conn.execute("INSERT INTO cart_meta (user_id, coupon_code) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET coupon_code=excluded.coupon_code", (c["id"], code))
            self.send_json(200, {"success": True, "data": calc_cart(conn, c["id"])})
            return

        if route == "/orders/checkout" and method == "POST":
            c = self.require_customer(conn)
            cart = calc_cart(conn, c["id"])
            if not cart["items"]:
                raise ValueError("Your basket is empty")
            s = dict(conn.execute("SELECT * FROM business_settings WHERE key='global'").fetchone())
            if cart["pricing"]["subtotal"] < s["min_order_amount"]:
                raise ValueError(f"Minimum order value is ₹{s['min_order_amount']}")
            addr = conn.execute("SELECT * FROM addresses WHERE id=? AND user_id=?", (body.get("addressId"), c["id"])).fetchone() or conn.execute("SELECT * FROM addresses WHERE user_id=? LIMIT 1", (c["id"],)).fetchone()
            if not addr:
                raise ValueError("Please add a delivery address before checkout.")
            slot = conn.execute("SELECT * FROM delivery_slots WHERE id=?", (body.get("slotId"),)).fetchone()
            for it in cart["items"]:
                cur = conn.execute("UPDATE products SET available_stock=ROUND(available_stock-?,3) WHERE id=? AND available_stock>=?", (it["quantity"], it["productId"], it["quantity"]))
                if cur.rowcount == 0:
                    raise ValueError(f"Insufficient stock for {it['name']}")
                it["batch"] = f"BAT-{it['productId'].upper()}"
            oid, onum, inum = f"ord-{secrets.token_hex(4)}", gen_code("FF"), gen_code("INV")
            pm = body.get("paymentMethod", "cod")
            init_status = "pending_payment" if pm == "paypal" else "confirmed"
            init_pstatus = "paid" if pm == "online" else "pending"
            conn.execute(
                "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (oid, onum, inum, c["id"], addr["recipient_name"], json.dumps(cart["items"]), cart["pricing"]["subtotal"], cart["pricing"]["discount"], cart["couponCode"], cart["pricing"]["deliveryFee"], 0, cart["pricing"]["grandTotal"], json.dumps(dict(addr)), body.get("deliveryInstructions", ""), max(1, len(cart["items"]) // 4 + 1), slot["label"] if slot else "Evening Fresh", today_str(), pm, init_pstatus, init_status, None, None, None, None, utc_now()),
            )
            conn.execute("DELETE FROM cart_items WHERE user_id=?", (c["id"],))
            conn.execute("DELETE FROM cart_meta WHERE user_id=?", (c["id"],))
            conn.execute("INSERT INTO notifications VALUES (?,?,?,?,?,?,?)", (f"n-{secrets.token_hex(3)}", c["id"], "Order Placed!" if pm != "paypal" else "Complete PayPal Payment", f"Order {onum} (₹{cart['pricing']['grandTotal']}) created.", "order", 0, utc_now()))
            audit(conn, "customer", "order.created", "order", onum)
            self.send_json(201, {"success": True, "data": {"id": oid, "orderNumber": onum, "grandTotalInr": cart["pricing"]["grandTotal"], "status": init_status}})
            return

        # PayPal Sandbox Checkout API (create / capture / cancel / webhook / refund)
        if route == "/payments/paypal/webhook" and method == "POST":
            sig = self.headers.get("X-PayPal-Sandbox-Hmac", "")
            expected = hmac.new(WEBHOOK_SECRET.encode(), json.dumps(body, sort_keys=True).encode(), hashlib.sha256).hexdigest()
            if not sig or not hmac.compare_digest(expected, sig):
                raise PermissionError("Invalid PayPal webhook signature")
            etype = body.get("event_type", "UNKNOWN")
            pp_oid = (body.get("resource") or {}).get("order_id") or (body.get("resource") or {}).get("id")
            tx = conn.execute("SELECT * FROM payment_transactions WHERE provider_order_id=? OR provider_transaction_id=?", (pp_oid, pp_oid)).fetchone()
            if tx:
                events = json.loads(tx["webhook_events_json"] or "[]")
                events.append({"eventType": etype, "receivedAt": utc_now(), "verified": True})
                new_st = tx["status"]
                if etype == "PAYMENT.CAPTURE.COMPLETED":
                    new_st = "completed"
                    conn.execute("UPDATE orders SET status='confirmed', payment_status='paid' WHERE id=?", (tx["order_id"],))
                elif etype == "PAYMENT.CAPTURE.DENIED":
                    new_st = "failed"
                elif etype == "PAYMENT.CAPTURE.REFUNDED":
                    new_st = "refunded"
                conn.execute("UPDATE payment_transactions SET status=?, webhook_events_json=? WHERE id=?", (new_st, json.dumps(events), tx["id"]))
            audit(conn, "webhook", f"paypal.webhook.{etype}", "payment", str(pp_oid))
            self.send_json(200, {"success": True, "received": True, "verified": True, "eventType": etype})
            return

        if route == "/payments/paypal/orders" and method == "POST":
            c = self.require_customer(conn)
            idem = str(body.get("idempotencyKey", "")).strip()
            if idem:
                dup = conn.execute("SELECT * FROM payment_transactions WHERE idempotency_key=?", (idem,)).fetchone()
                if dup:
                    self.send_json(200, {"success": True, "data": dict(dup), "idempotentReplay": True})
                    return
            currency = str(body.get("currency", "USD")).upper()
            dom_inr = os.environ.get("PAYPAL_DOMESTIC_INR_ALLOWED", "false").lower() == "true"
            if currency == "INR" and not dom_inr:
                raise ValueError("PayPal India does not support domestic INR transactions (RBI PA-CB-E). Use USD/EUR/GBP for cross-border sandbox testing, or Razorpay/Cashfree/COD for domestic INR.")
            if currency not in ("USD", "EUR", "GBP", "INR"):
                raise ValueError(f"Unsupported PayPal currency: {currency}")
            order = conn.execute("SELECT * FROM orders WHERE id=? AND customer_id=?", (body.get("orderId"), c["id"])).fetchone()
            if not order:
                raise ValueError("Order not found in your account")
            if order["payment_status"] == "paid":
                raise ValueError("Order is already paid (duplicate payment prevented)")
            fx = {"USD": float(os.environ.get("PAYPAL_INR_TO_USD_RATE", "0.012")), "EUR": 0.011, "GBP": 0.0095, "INR": 1.0}[currency]
            amt = round2(max(1.0, order["grand_total"] * fx))
            pp_oid = f"PP-SBX-{secrets.token_hex(5).upper()}"
            txid = f"tx-{secrets.token_hex(4)}"
            conn.execute(
                "INSERT INTO payment_transactions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (txid, order["id"], order["order_number"], c["id"], c["name"], "paypal", pp_oid, None, idem or None, amt, currency, "created", "sandbox", None, None, None, None, None, None, "[]", utc_now()),
            )
            audit(conn, "customer", "paypal.order_created", "payment", pp_oid)
            self.send_json(201, {"success": True, "data": {"id": txid, "paypalOrderId": pp_oid, "orderNumber": order["order_number"], "amount": amt, "currency": currency, "status": "created", "mode": "sandbox"}})
            return

        if route.startswith("/payments/paypal/orders/") and route.endswith("/capture") and method == "POST":
            c = self.require_customer(conn)
            pp_oid = route.split("/")[4]
            tx = conn.execute("SELECT * FROM payment_transactions WHERE provider_order_id=? AND customer_id=?", (pp_oid, c["id"])).fetchone()
            if not tx:
                raise ValueError("PayPal order not found")
            if tx["status"] == "completed":
                self.send_json(200, {"success": True, "data": dict(tx), "idempotentReplay": True})
                return
            if tx["status"] == "cancelled":
                raise ValueError("Cannot capture a cancelled PayPal payment")
            if body.get("simulateFail"):
                conn.execute("UPDATE payment_transactions SET status='failed', failure_reason=? WHERE id=?", ("Sandbox simulated decline (INSTRUMENT_DECLINED)", tx["id"]))
                audit(conn, "customer", "paypal.capture_failed", "payment", pp_oid)
                self.send_json(200, {"success": True, "data": {"status": "failed", "failureReason": "Sandbox simulated decline (INSTRUMENT_DECLINED)"}})
                return
            cap_id = f"CAP-SBX-{secrets.token_hex(5).upper()}"
            conn.execute("UPDATE payment_transactions SET status='completed', provider_transaction_id=?, payer_email=? WHERE id=?", (cap_id, body.get("payerEmail", "sb-buyer@sandbox.paypal.local"), tx["id"]))
            conn.execute("UPDATE orders SET status='confirmed', payment_status='paid' WHERE id=?", (tx["order_id"],))
            conn.execute("INSERT INTO notifications VALUES (?,?,?,?,?,?,?)", (f"n-{secrets.token_hex(3)}", c["id"], "PayPal Payment Verified", f"Captured {cap_id} ({tx['currency']} {tx['amount']:.2f}) for {tx['order_number']}.", "order", 0, utc_now()))
            audit(conn, "customer", "paypal.captured", "payment", cap_id)
            self.send_json(200, {"success": True, "data": {"id": tx["id"], "captureId": cap_id, "status": "completed", "amount": tx["amount"], "currency": tx["currency"]}})
            return

        if route.startswith("/payments/paypal/orders/") and route.endswith("/cancel") and method == "POST":
            c = self.require_customer(conn)
            pp_oid = route.split("/")[4]
            tx = conn.execute("SELECT * FROM payment_transactions WHERE provider_order_id=? AND customer_id=?", (pp_oid, c["id"])).fetchone()
            if not tx:
                raise ValueError("PayPal order not found")
            if tx["status"] == "completed":
                raise ValueError("Cannot cancel a completed payment")
            conn.execute("UPDATE payment_transactions SET status='cancelled' WHERE id=?", (tx["id"],))
            audit(conn, "customer", "paypal.cancelled", "payment", pp_oid)
            self.send_json(200, {"success": True, "data": {"status": "cancelled"}})
            return

        if route.startswith("/payments/paypal/transactions/") and route.endswith("/refund") and method == "POST":
            u = self.require_admin(conn)
            txid = route.split("/")[4]
            tx = conn.execute("SELECT * FROM payment_transactions WHERE id=? AND provider='paypal'", (txid,)).fetchone()
            if not tx or tx["status"] != "completed":
                raise ValueError("Only completed PayPal captures can be refunded")
            amt = float(body.get("amount", tx["amount"]))
            if amt <= 0 or amt > tx["amount"]:
                raise ValueError("Invalid refund amount")
            ref_id = f"REF-SBX-{secrets.token_hex(4).upper()}"
            reason = str(body.get("reason", "Admin initiated refund"))[:250]
            conn.execute("UPDATE payment_transactions SET status='refunded', refund_id=?, refund_amount=?, refund_reason=?, refunded_at=? WHERE id=?", (ref_id, amt, reason, utc_now(), txid))
            o = conn.execute("SELECT * FROM orders WHERE id=?", (tx["order_id"],)).fetchone()
            if o and o["status"] not in ("cancelled", "refunded"):
                for it in json.loads(o["items_json"]):
                    conn.execute("UPDATE products SET available_stock=ROUND(available_stock+?,3) WHERE id=?", (it["quantity"], it["productId"]))
                conn.execute("UPDATE orders SET status='refunded', payment_status='refunded' WHERE id=?", (tx["order_id"],))
            audit(conn, u["role"], "paypal.refunded", "payment", ref_id)
            self.send_json(200, {"success": True, "data": {"refundId": ref_id, "status": "refunded", "amount": amt}})
            return

        if route.startswith("/orders/") and route.endswith("/reorder") and method == "POST":
            c = self.require_customer(conn)
            oid = route.split("/")[2]
            o = conn.execute("SELECT items_json FROM orders WHERE id=? AND customer_id=?", (oid, c["id"])).fetchone()
            if not o:
                raise PermissionError("Order not found in your account")
            for it in json.loads(o["items_json"]):
                conn.execute("INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?,?,?) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=excluded.quantity", (c["id"], it["productId"], it["quantity"]))
            self.send_json(200, {"success": True, "data": calc_cart(conn, c["id"])})
            return

        if route == "/addresses" and method == "POST":
            c = self.require_customer(conn)
            aid = f"addr-{secrets.token_hex(4)}"
            conn.execute("INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?,1)", (aid, c["id"], body.get("label", "Home"), body.get("recipientName", c["name"]), body.get("phone", c["phone"] or ""), body["line1"], body.get("city", "Bengaluru"), body.get("state", "Karnataka"), body["pincode"]))
            self.send_json(201, {"success": True, "data": {"id": aid}})
            return

        if route.startswith("/addresses/") and method == "DELETE":
            c = self.require_customer(conn)
            aid = route.split("/")[2]
            conn.execute("DELETE FROM addresses WHERE id=? AND user_id=?", (aid, c["id"]))
            self.send_json(200, {"success": True, "data": {"deleted": True}})
            return

        if route == "/support/tickets" and method == "POST":
            c = self.require_customer(conn)
            tid, tnum = f"tkt-{secrets.token_hex(4)}", gen_code("TKT")
            conn.execute("INSERT INTO support_tickets VALUES (?,?,?,?,?,?,?,?,?)", (tid, tnum, c["id"], c["name"], body.get("category", "delivery"), body["subject"], "open", json.dumps([{"role": "customer", "body": body["message"], "at": utc_now()}]), utc_now()))
            self.send_json(201, {"success": True, "data": {"id": tid, "ticketNumber": tnum}})
            return

        if route.startswith("/orders/") and route.endswith("/rider-action") and method == "POST":
            ruser = self.require_rider(conn)
            oid, act = route.split("/")[2], str(body.get("action", "")).strip()
            order = conn.execute("SELECT * FROM orders WHERE id=?", (oid,)).fetchone()
            if not order:
                raise ValueError("Order not found")
            if order["rider_id"] != ruser["id"]:
                raise PermissionError("This order is not assigned to you.")
            status_map = {
                "accept": ("accepted", "Order accepted by delivery rider."),
                "pickup": ("picked_up", "Order picked up from farm hub."),
                "out_for_delivery": ("out_for_delivery", "Order is out for delivery."),
                "deliver": ("delivered", "Delivered fresh to your doorstep."),
                "fail": ("failed_delivery", str(body.get("reason", "Customer unavailable"))),
            }
            if act not in status_map:
                raise ValueError(f"Unsupported rider action: {act}")
            new_st, note = status_map[act]
            if act == "deliver":
                conn.execute("UPDATE orders SET status='delivered', payment_status='paid', proof_note=? WHERE id=?", (note, oid))
            elif act == "fail":
                conn.execute("UPDATE orders SET status='failed_delivery', failure_reason=? WHERE id=?", (note, oid))
            else:
                conn.execute("UPDATE orders SET status=? WHERE id=?", (new_st, oid))
            conn.execute("INSERT INTO notifications VALUES (?,?,?,?,?,?,?)", (f"n-{secrets.token_hex(3)}", order["customer_id"], f"Order {new_st.replace('_',' ').title()}", f"{order['order_number']}: {note}", "order", 0, utc_now()))
            audit(conn, "rider", f"delivery.{act}", "order", oid)
            self.send_json(200, {"success": True, "data": {"id": oid, "status": new_st}})
            return

        # Image upload endpoint (multipart/form-data OR JSON dataUrl) — Admin & authorized Farmer
        if route == "/admin/uploads/image" and method == "POST":
            uploader = self.get_session_user(conn)
            if not uploader or uploader["role"] in ("customer", "rider"):
                raise PermissionError("Only authorized admins or farmers can upload product images.")
            if "_multipart_raw" in body:
                raw_file, prefix = parse_multipart_upload(body["_multipart_ctype"], body["_multipart_raw"])
                if not raw_file:
                    raise ValueError("No image file found in multipart upload (expected field 'file').")
                saved_url = save_raw_image_bytes(raw_file, prefix=prefix)
            else:
                data_url = str(body.get("dataUrl", "")).strip()
                prefix = re.sub(r"[^a-z0-9_-]", "", str(body.get("prefix", "prod")).lower())[:20] or "prod"
                saved_url = save_uploaded_image(data_url, prefix=prefix)
            audit(conn, uploader["role"], "media.uploaded", "image", saved_url)
            self.send_json(201, {"success": True, "data": {"url": saved_url, "storage": "persistent_disk"}})
            return

        # All remaining mutations require authenticated Admin/Staff
        u = self.require_admin(conn)

        if route == "/admin/users/riders" and method == "POST":
            name = str(body.get("name", "")).strip()
            email = str(body.get("email", "")).strip().lower()
            phone = str(body.get("phone", "")).strip()
            vehicle = str(body.get("vehicleNumber", "")).strip()
            pw = str(body.get("password", ""))
            if len(name) < 2 or "@" not in email or len(pw) < 6:
                raise ValueError("Provide valid name, email, and password (min 6 chars)")
            norm_phone = (phone if phone.startswith("+") else "+91" + phone.lstrip("0")) if phone else None
            if conn.execute("SELECT id FROM users WHERE LOWER(email)=?", (email,)).fetchone():
                raise ValueError("An account with this email already exists")
            if norm_phone and conn.execute("SELECT id FROM users WHERE phone=?", (norm_phone,)).fetchone():
                raise ValueError("An account with this phone number already exists")
            rid = f"u-r-{secrets.token_hex(4)}"
            conn.execute("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)", (rid, name, email, norm_phone, hash_password(pw), "rider", 1, "online", vehicle or None, utc_now()))
            audit(conn, u["role"], "user.rider_created", "user", email)
            self.send_json(201, {"success": True, "data": {"id": rid, "name": name, "email": email, "role": "rider"}})
            return

        if route.startswith("/admin/users/") and method == "PATCH":
            uid = route.split("/")[3]
            target = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not target:
                raise ValueError("User not found")
            fields, vals = [], []
            for k, col in [("name", "name"), ("phone", "phone"), ("vehicleNumber", "vehicle_number"), ("availability", "availability")]:
                if k in body and body[k] is not None:
                    fields.append(f"{col}=?"); vals.append(str(body[k]).strip() or None)
            if "role" in body and body["role"] in ("customer", "rider", "ops_manager", "super_admin"):
                fields.append("role=?"); vals.append(body["role"])
            if "isActive" in body:
                fields.append("is_active=?"); vals.append(1 if body["isActive"] else 0)
                if not body["isActive"]:
                    conn.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
            if body.get("newPassword"):
                npw = str(body["newPassword"])
                if len(npw) < 6:
                    raise ValueError("Password must be at least 6 characters")
                fields.append("password_hash=?"); vals.append(hash_password(npw))
            if fields:
                vals.append(uid)
                conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id=?", vals)
            audit(conn, u["role"], "user.updated", "user", uid)
            self.send_json(200, {"success": True, "data": {"id": uid}})
            return

        if route.startswith("/orders/") and route.endswith("/status") and method == "PATCH":
            oid = route.split("/")[2]
            order = conn.execute("SELECT customer_id, order_number FROM orders WHERE id=?", (oid,)).fetchone()
            conn.execute("UPDATE orders SET status=? WHERE id=?", (body["status"], oid))
            if order:
                conn.execute("INSERT INTO notifications VALUES (?,?,?,?,?,?,?)", (f"n-{secrets.token_hex(3)}", order["customer_id"], "Order Status Updated", f"{order['order_number']} is now {str(body['status']).replace('_',' ')}.", "order", 0, utc_now()))
            audit(conn, u["role"], f"order.{body['status']}", "order", oid)
            self.send_json(200, {"success": True, "data": {"id": oid}})
            return

        if route.startswith("/orders/") and route.endswith("/assign-rider") and method == "POST":
            oid = route.split("/")[2]
            rider = conn.execute("SELECT id, name FROM users WHERE id=? AND role='rider' AND is_active=1", (body["riderId"],)).fetchone()
            if not rider:
                raise ValueError("Active delivery rider not found")
            order = conn.execute("SELECT customer_id, order_number FROM orders WHERE id=?", (oid,)).fetchone()
            conn.execute("UPDATE orders SET rider_id=?, rider_name=?, status='assigned' WHERE id=?", (rider["id"], rider["name"], oid))
            if order:
                conn.execute("INSERT INTO notifications VALUES (?,?,?,?,?,?,?)", (f"n-{secrets.token_hex(3)}", order["customer_id"], "Rider Assigned", f"{rider['name']} has been assigned to deliver {order['order_number']}.", "order", 0, utc_now()))
            audit(conn, u["role"], "delivery.rider_assigned", "order", oid)
            self.send_json(200, {"success": True, "data": {"riderName": rider["name"]}})
            return

        if route.startswith("/orders/") and route.endswith("/cancel-refund") and method == "POST":
            oid = route.split("/")[2]
            o = conn.execute("SELECT * FROM orders WHERE id=?", (oid,)).fetchone()
            if o and o["status"] not in ("cancelled", "refunded"):
                for it in json.loads(o["items_json"]):
                    conn.execute("UPDATE products SET available_stock=ROUND(available_stock+?,3) WHERE id=?", (it["quantity"], it["productId"]))
            conn.execute("UPDATE orders SET status=?, payment_status=? WHERE id=?", ("refunded" if o["payment_status"] == "paid" else "cancelled", "refunded" if o["payment_status"] == "paid" else o["payment_status"], oid))
            audit(conn, u["role"], "order.cancelled_refunded", "order", oid)
            self.send_json(200, {"success": True, "data": {"id": oid}})
            return

        if route == "/admin/products" and method == "POST":
            pid = f"p-{body['sku'].lower()}"
            img = body.get("imageUrl", "").strip()
            if img.startswith("data:image/"):
                img = save_uploaded_image(img, prefix="prod")
            cat_id = body.get("categoryId") or conn.execute("SELECT id FROM categories ORDER BY sort_order LIMIT 1").fetchone()[0]
            img_status = "verified" if (img and body.get("approveImage")) else "needs_review"
            ts_now = utc_now()
            conn.execute(
                """INSERT INTO products (id, sku, name, kannada_name, category_id, description, unit, unit_step, variants_json,
                   purchase_price, mrp, selling_price, available_stock, low_stock_threshold, origin_farm, image_url, image_status,
                   image_attribution, is_organic, is_seasonal, is_ready_to_cook, is_best_seller, is_featured, shelf_life_days, is_active, updated_at, updated_by)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)""",
                (pid, body["sku"].upper(), body["name"], body.get("kannadaName", ""), cat_id, body.get("description", ""), body.get("unit", "kg"), 0.5, json.dumps([{"label": "250 g", "multiplier": 0.25}, {"label": "500 g", "multiplier": 0.5}, {"label": "1 kg", "multiplier": 1}]), float(body["purchasePrice"]), float(body["mrp"]), float(body["sellingPrice"]), float(body.get("availableStock", 0)), float(body.get("lowStockThreshold", 15)), body.get("originFarm", "Partner Farm"), img, img_status, "Admin uploaded", 1 if body.get("isOrganic") else 0, 1 if body.get("isSeasonal") else 0, 1 if body.get("isReadyToCook") else 0, 0, 1 if body.get("isFeatured") else 0, 4, ts_now, u["email"] or u["role"]),
            )
            record_product_history(conn, pid, "created", "", f"{body['name']} @ Rs.{body['sellingPrice']}", u["email"] or u["role"])
            audit(conn, u["role"], "product.created", "product", body["sku"].upper())
            self.send_json(201, {"success": True, "data": {"id": pid, "imageUrl": img, "updatedAt": ts_now}})
            return

        if route.startswith("/admin/products/") and method == "PATCH":
            pid = route.split("/")[3]
            old_row = conn.execute("SELECT * FROM products WHERE id=?", (pid,)).fetchone()
            if not old_row:
                raise ValueError("Product not found")
            old = dict(old_row)
            actor = u["email"] or u["role"]
            fields, vals, changes = [], [], []
            for k, col in [("name", "name"), ("kannadaName", "kannada_name"), ("categoryId", "category_id"), ("subcategory", "subcategory"), ("sellingPrice", "selling_price"), ("purchasePrice", "purchase_price"), ("mrp", "mrp"), ("availableStock", "available_stock"), ("description", "description"), ("unit", "unit")]:
                if k in body and body[k] != "":
                    new_v = float(body[k]) if k in ("sellingPrice", "purchasePrice", "mrp", "availableStock") else body[k]
                    if str(old.get(col)) != str(new_v):
                        changes.append((col, old.get(col), new_v))
                    fields.append(f"{col}=?"); vals.append(new_v)
            if "isActive" in body:
                nv = 1 if body["isActive"] else 0
                if old.get("is_active") != nv:
                    changes.append(("is_active", old.get("is_active"), nv))
                fields.append("is_active=?"); vals.append(nv)
            if "isFeatured" in body:
                nv = 1 if body["isFeatured"] else 0
                if old.get("is_featured") != nv:
                    changes.append(("is_featured", old.get("is_featured"), nv))
                fields.append("is_featured=?"); vals.append(nv)
            if "isReadyToCook" in body:
                nv = 1 if body["isReadyToCook"] else 0
                fields.append("is_ready_to_cook=?"); vals.append(nv)
            if "clearImage" in body and body["clearImage"]:
                changes.append(("image_url", old.get("image_url"), ""))
                fields.append("image_url=?"); vals.append("")
                fields.append("image_status=?"); vals.append("needs_review")
            elif "imageUrl" in body and str(body["imageUrl"]).strip():
                new_img = str(body["imageUrl"]).strip()
                if new_img.startswith("data:image/"):
                    new_img = save_uploaded_image(new_img, prefix="prod")
                if old.get("image_url") != new_img:
                    changes.append(("image_url", old.get("image_url"), new_img))
                img_status = "verified" if body.get("approveImage") else "needs_review"
                fields.append("image_url=?"); vals.append(new_img)
                fields.append("image_status=?"); vals.append(img_status)
            elif "approveImage" in body:
                ns = "verified" if body["approveImage"] else "needs_review"
                if old.get("image_status") != ns:
                    changes.append(("image_status", old.get("image_status"), ns))
                fields.append("image_status=?"); vals.append(ns)
            ts_now = utc_now()
            if fields:
                fields.append("updated_at=?"); vals.append(ts_now)
                fields.append("updated_by=?"); vals.append(actor)
                vals.append(pid)
                conn.execute(f"UPDATE products SET {', '.join(fields)} WHERE id=?", vals)
                for col, ov, nv in changes:
                    record_product_history(conn, pid, col, ov, nv, actor)
            audit(conn, u["role"], "product.updated", "product", pid)
            updated = dict(conn.execute("SELECT id, name, selling_price, image_url, image_status, updated_at, updated_by FROM products WHERE id=?", (pid,)).fetchone())
            self.send_json(200, {"success": True, "data": updated})
            return

        if route.startswith("/admin/products/") and method == "DELETE":
            pid = route.split("/")[3]
            conn.execute("UPDATE products SET is_active=0 WHERE id=?", (pid,))
            audit(conn, u["role"], "product.deactivated", "product", pid)
            self.send_json(200, {"success": True, "data": {"deleted": True}})
            return

        if route == "/admin/categories" and method == "POST":
            slug = body["name"].lower().strip().replace(" ", "-")
            cid = f"cat-{slug}"
            img = body.get("imageUrl", "").strip()
            if img.startswith("data:image/"):
                img = save_uploaded_image(img, prefix="cat")
            img_status = "verified" if (img and body.get("approveImage")) else "needs_review"
            conn.execute("INSERT INTO categories VALUES (?,?,?,?,NULL,?,?,?,?,1)", (cid, body["name"], slug, body.get("description", ""), img, img_status, "Admin", 99))
            audit(conn, u["role"], "category.created", "category", cid)
            self.send_json(201, {"success": True, "data": {"id": cid}})
            return

        if route.startswith("/admin/categories/") and method == "PATCH":
            cid = route.split("/")[3]
            fields, vals = [], []
            for k, col in [("name", "name"), ("description", "description"), ("sortOrder", "sort_order")]:
                if k in body and body[k] != "":
                    fields.append(f"{col}=?"); vals.append(body[k])
            if "isActive" in body:
                fields.append("is_active=?"); vals.append(1 if body["isActive"] else 0)
            if "clearImage" in body and body["clearImage"]:
                fields.append("image_url=?"); vals.append("")
                fields.append("image_status=?"); vals.append("needs_review")
            elif "imageUrl" in body and body["imageUrl"]:
                new_img = str(body["imageUrl"]).strip()
                if new_img.startswith("data:image/"):
                    new_img = save_uploaded_image(new_img, prefix="cat")
                img_status = "verified" if body.get("approveImage") else "needs_review"
                fields.append("image_url=?"); vals.append(new_img)
                fields.append("image_status=?"); vals.append(img_status)
            elif "approveImage" in body:
                fields.append("image_status=?"); vals.append("verified" if body["approveImage"] else "needs_review")
            if fields:
                vals.append(cid)
                conn.execute(f"UPDATE categories SET {', '.join(fields)} WHERE id=?", vals)
            audit(conn, u["role"], "category.updated", "category", cid)
            self.send_json(200, {"success": True, "data": {"id": cid}})
            return

        if route.startswith("/admin/categories/") and method == "DELETE":
            cid = route.split("/")[3]
            cnt = conn.execute("SELECT COUNT(*) FROM products WHERE category_id=? AND is_active=1", (cid,)).fetchone()[0]
            if cnt > 0:
                raise ValueError(f"Cannot delete category with {cnt} active product(s). Reassign or deactivate them first.")
            conn.execute("DELETE FROM categories WHERE id=?", (cid,))
            audit(conn, u["role"], "category.deleted", "category", cid)
            self.send_json(200, {"success": True, "data": {"deleted": True}})
            return

        if route == "/inventory/adjustments" and method == "POST":
            pid, atype, qty = body["productId"], body["type"], float(body["quantity"])
            delta = qty if atype == "manual_add" else -qty
            p = conn.execute("SELECT available_stock, purchase_price FROM products WHERE id=?", (pid,)).fetchone()
            if p["available_stock"] + delta < 0:
                raise ValueError("Cannot reduce stock below zero")
            conn.execute("UPDATE products SET available_stock=ROUND(available_stock+?,3) WHERE id=?", (delta, pid))
            conn.execute("INSERT INTO stock_adjustments VALUES (?,?,?,?,?,?,?,?)", (f"adj-{secrets.token_hex(3)}", pid, atype, delta, body.get("reason", atype), round2(qty * p["purchase_price"]), u["role"], utc_now()))
            audit(conn, u["role"], f"inventory.{atype}", "product", pid)
            self.send_json(201, {"success": True, "data": {"delta": delta}})
            return

        if route == "/farmers" and method == "POST":
            fid, code = f"f-{secrets.token_hex(4)}", gen_code("FRM")
            conn.execute("INSERT INTO farmers VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (fid, code, body["name"], body["phone"], body["farmName"], body["village"], body["district"], body.get("state", "Karnataka"), body["pincode"], body.get("crops", ""), body.get("bankName"), mask_secret(body["accountNumber"]) if body.get("accountNumber") else None, None, "active", 0, 0, utc_now()))
            audit(conn, u["role"], "farmer.created", "farmer", code)
            self.send_json(201, {"success": True, "data": {"id": fid, "farmerCode": code}})
            return

        if route == "/procurements" and method == "POST":
            p = conn.execute("SELECT * FROM products WHERE id=?", (body["productId"],)).fetchone()
            qty, price = float(body["orderedQty"]), float(body["purchasePrice"])
            poid, ponum = f"po-{secrets.token_hex(4)}", gen_code("PO")
            conn.execute("INSERT INTO procurements VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (poid, ponum, body["farmerId"], p["id"], p["name"], p["unit"], qty, 0, 0, price, round2(qty * price), 0, 0, "ordered", "pending", today_str(), today_str()))
            audit(conn, u["role"], "procurement.created", "procurement", ponum)
            self.send_json(201, {"success": True, "data": {"id": poid}})
            return

        if route.startswith("/procurements/") and route.endswith("/receive") and method == "POST":
            poid = route.split("/")[2]
            po = conn.execute("SELECT * FROM procurements WHERE id=?", (poid,)).fetchone()
            acc, rej = float(body["acceptedQty"]), float(body["rejectedQty"])
            payable = round2(acc * po["purchase_price"])
            conn.execute("UPDATE procurements SET accepted_qty=?, rejected_qty=?, payable_cost=?, status='received' WHERE id=?", (acc, rej, payable, poid))
            if acc > 0:
                conn.execute("UPDATE products SET available_stock=ROUND(available_stock+?,3), purchase_price=? WHERE id=?", (acc, po["purchase_price"], po["product_id"]))
                conn.execute("INSERT INTO inventory_batches VALUES (?,?,?,?,?,?,?,?,?,?)", (f"bat-{secrets.token_hex(3)}", gen_code("BAT"), po["product_id"], po["farmer_id"], acc, acc, po["purchase_price"], "A", (datetime.now(timezone.utc) + timedelta(days=4)).isoformat(), "active"))
            audit(conn, u["role"], "quality.received", "procurement", po["po_number"])
            self.send_json(200, {"success": True, "data": {"payableCost": payable}})
            return

        if route.startswith("/procurements/") and route.endswith("/pay") and method == "POST":
            poid = route.split("/")[2]
            po = conn.execute("SELECT * FROM procurements WHERE id=?", (poid,)).fetchone()
            due = po["payable_cost"] if po["payable_cost"] > 0 else po["estimated_cost"]
            conn.execute("UPDATE procurements SET paid_amount=?, payment_status='paid' WHERE id=?", (due, poid))
            audit(conn, u["role"], "procurement.paid", "procurement", po["po_number"])
            self.send_json(200, {"success": True, "data": {"paidAmount": due}})
            return

        if route == "/promotions/coupons" and method == "POST":
            conn.execute("INSERT INTO coupons VALUES (?,?,?,?,?,?,?,?,?,1)", (f"cpn-{secrets.token_hex(4)}", body["code"].upper(), body["description"], body["discountType"], float(body["discountValue"]), float(body.get("minOrderAmount", 0)), float(body["maxDiscountAmount"]) if body.get("maxDiscountAmount") else None, 10000, 0))
            audit(conn, u["role"], "coupon.created", "coupon", body["code"].upper())
            self.send_json(201, {"success": True, "data": {"ok": True}})
            return

        if route.startswith("/support/tickets/") and route.endswith("/reply") and method == "POST":
            tid = route.split("/")[3]
            t = conn.execute("SELECT * FROM support_tickets WHERE id=?", (tid,)).fetchone()
            msgs = json.loads(t["messages_json"])
            msgs.append({"role": u["role"], "body": body["body"], "at": utc_now()})
            conn.execute("UPDATE support_tickets SET messages_json=?, status='resolved' WHERE id=?", (json.dumps(msgs), tid))
            self.send_json(200, {"success": True, "data": {"ok": True}})
            return

        if route == "/admin/settings" and method == "PATCH":
            conn.execute("UPDATE business_settings SET business_name=?, delivery_fee=?, free_delivery_threshold=?, min_order_amount=?, cod_enabled=?, cod_max_order_amount=?, online_payment_enabled=?, delivery_cost_per_order=?, cancellation_window_minutes=? WHERE key='global'", (body["business_name"], float(body["delivery_fee"]), float(body["free_delivery_threshold"]), float(body["min_order_amount"]), 1 if body["cod_enabled"] else 0, float(body["cod_max_order_amount"]), 1 if body["online_payment_enabled"] else 0, float(body.get("delivery_cost_per_order", 22)), int(body["cancellation_window_minutes"])))
            audit(conn, u["role"], "settings.updated", "settings", "global")
            self.send_json(200, {"success": True, "data": {"ok": True}})
            return

        self.send_json(404, {"success": False, "error": {"message": f"Unknown write route {method} {route}"}})


def main() -> None:
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"FarmFresh Direct v2 running at http://{HOST}:{PORT} (health: /health)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
