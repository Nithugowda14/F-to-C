"""
FarmFresh Direct — Pure-Python Report Export Engine (CSV, Excel .xlsx, PDF 1.4)
Zero external pip dependencies so exports work identically on localhost, Docker, and Render Free.
"""

from __future__ import annotations

import io
import zipfile
from datetime import datetime, timezone
from typing import Any
from xml.sax.saxutils import escape as xml_esc


def _csv_cell(value: Any) -> str:
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        s = "'" + s
    return '"' + s.replace('"', '""') + '"'


def build_csv_bytes(title: str, date_label: str, headers: list[str], rows: list[dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM for clean Excel opening
    buf.write(f"{_csv_cell('FarmFresh Direct - ' + title)},{_csv_cell('Range: ' + date_label)},{_csv_cell('Generated: ' + datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC'))}\n")
    buf.write(",".join(_csv_cell(h.replace("_", " ").title()) for h in headers) + "\n")
    for r in rows:
        buf.write(",".join(_csv_cell(r.get(h, "")) for h in headers) + "\n")
    return buf.getvalue().encode("utf-8")


def _col_letter(idx: int) -> str:
    out = ""
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        out = chr(65 + rem) + out
    return out


def build_xlsx_bytes(
    title: str,
    date_label: str,
    headers: list[str],
    rows: list[dict[str, Any]],
    summary: dict[str, Any] | None = None,
) -> bytes:
    """Build a valid OOXML .xlsx workbook using only Python stdlib."""
    gen_ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    sheet_rows: list[str] = []

    def make_str_row(r_num: int, vals: list[str], style: int = 0) -> str:
        cells = []
        for c_idx, v in enumerate(vals):
            ref = f"{_col_letter(c_idx)}{r_num}"
            cells.append(f'<c r="{ref}" t="inlineStr" s="{style}"><is><t>{xml_esc(str(v))}</t></is></c>')
        return f'<row r="{r_num}">{"".join(cells)}</row>'

    r_num = 1
    sheet_rows.append(make_str_row(r_num, [f"FarmFresh Direct — {title}"], style=1))
    r_num += 1
    sheet_rows.append(make_str_row(r_num, [f"Date Filter: {date_label} | Generated: {gen_ts}"], style=0))
    r_num += 1
    if summary:
        kv = " | ".join(f"{k}: {v}" for k, v in summary.items())
        sheet_rows.append(make_str_row(r_num, [f"Summary: {kv}"], style=0))
        r_num += 1
    r_num += 1  # spacer row
    sheet_rows.append(make_str_row(r_num, [h.replace("_", " ").title() for h in headers], style=2))
    r_num += 1

    for row in rows:
        cells = []
        for c_idx, h in enumerate(headers):
            ref = f"{_col_letter(c_idx)}{r_num}"
            val = row.get(h, "")
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                cells.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                s = "" if val is None else str(val)
                if s and s[0] in ("=", "+", "-", "@"):
                    s = "'" + s
                cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{xml_esc(s)}</t></is></c>')
        sheet_rows.append(f'<row r="{r_num}">{"".join(cells)}</row>')
        r_num += 1

    cols_xml = "".join(f'<col min="{i+1}" max="{i+1}" width="20" customWidth="1"/>' for i in range(max(1, len(headers))))

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<cols>{cols_xml}</cols>'
        f'<sheetData>{"".join(sheet_rows)}</sheetData>'
        '</worksheet>'
    )
    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="3">'
        '<font><sz val="10"/><name val="Calibri"/></font>'
        '<font><b/><sz val="14"/><color rgb="FF065F46"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '</fonts>'
        '<fills count="3">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FF059669"/></patternFill></fill>'
        '</fills>'
        '<borders count="1"><border/></borders>'
        '<cellXfs count="3">'
        '<xf fontId="0" fillId="0" borderId="0"/>'
        '<xf fontId="1" fillId="0" borderId="0" applyFont="1"/>'
        '<xf fontId="2" fillId="2" borderId="0" applyFont="1" applyFill="1"/>'
        '</cellXfs>'
        '</styleSheet>'
    )
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f'<sheets><sheet name="{xml_esc(title[:28])}" sheetId="1" r:id="rId1"/></sheets>'
        '</workbook>'
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        '</Relationships>'
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '</Types>'
    )

    bio = io.BytesIO()
    with zipfile.ZipFile(bio, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        zf.writestr("xl/styles.xml", styles_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return bio.getvalue()


def _pdf_esc(text: Any) -> str:
    s = "" if text is None else str(text)
    # Replace Rupee symbol & non-latin1 chars safely for Type1 Helvetica
    s = s.replace("₹", "Rs.").replace("—", "-").replace("–", "-").replace("·", "|").replace("≤", "<=")
    s = s.encode("latin-1", errors="replace").decode("latin-1")
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_pdf_bytes(
    title: str,
    date_label: str,
    headers: list[str],
    rows: list[dict[str, Any]],
    summary: dict[str, Any] | None = None,
) -> bytes:
    """Build a valid multi-page branded PDF 1.4 report in landscape A4 using pure Python stdlib."""
    page_w, page_h = 842, 595  # Landscape A4
    margin_x = 32
    usable_w = page_w - margin_x * 2
    col_w = usable_w / max(1, min(len(headers), 10))
    disp_headers = headers[:10]
    rows_per_page = 24
    gen_ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    chunks = [rows[i:i + rows_per_page] for i in range(0, max(1, len(rows)), rows_per_page)]
    total_pages = len(chunks)

    page_streams: list[bytes] = []
    for p_idx, chunk in enumerate(chunks, 1):
        cmds: list[str] = []
        # Emerald header banner
        cmds.append("0.02 0.59 0.41 rg")
        cmds.append(f"0 {page_h - 68} {page_w} 68 re f")
        cmds.append("1 1 1 rg")
        cmds.append(f"BT /F2 18 Tf {margin_x} {page_h - 32} Td ({_pdf_esc('FarmFresh Direct - ' + title)}) Tj ET")
        cmds.append(f"BT /F1 9 Tf {margin_x} {page_h - 50} Td ({_pdf_esc('Date Filter: ' + date_label + '   |   Generated: ' + gen_ts + '   |   Total Rows: ' + str(len(rows)))}) Tj ET")

        y = page_h - 88
        if p_idx == 1 and summary:
            cmds.append("0.93 0.99 0.96 rg")
            cmds.append(f"{margin_x} {y - 16} {usable_w} 24 re f")
            cmds.append("0.02 0.37 0.27 rg")
            sum_txt = "  |  ".join(f"{k}: {v}" for k, v in list(summary.items())[:6])
            cmds.append(f"BT /F2 8.5 Tf {margin_x + 8} {y - 7} Td ({_pdf_esc(sum_txt)}) Tj ET")
            y -= 32

        # Table header background
        cmds.append("0.06 0.09 0.16 rg")
        cmds.append(f"{margin_x} {y - 14} {usable_w} 20 re f")
        cmds.append("1 1 1 rg")
        for c_idx, h in enumerate(disp_headers):
            tx = margin_x + c_idx * col_w + 4
            label = h.replace("_", " ").title()[:18]
            cmds.append(f"BT /F2 7.5 Tf {tx:.1f} {y - 7} Td ({_pdf_esc(label)}) Tj ET")
        y -= 20

        # Data rows
        for r_i, row in enumerate(chunk):
            if r_i % 2 == 1:
                cmds.append("0.97 0.98 0.98 rg")
                cmds.append(f"{margin_x} {y - 13} {usable_w} 17 re f")
            cmds.append("0.11 0.16 0.22 rg")
            for c_idx, h in enumerate(disp_headers):
                tx = margin_x + c_idx * col_w + 4
                max_chars = max(8, int(col_w / 4.4))
                val = _pdf_esc(str(row.get(h, ""))[:max_chars])
                cmds.append(f"BT /F1 7.2 Tf {tx:.1f} {y - 7} Td ({val}) Tj ET")
            y -= 17

        # Footer
        cmds.append("0.42 0.45 0.50 rg")
        cmds.append(f"BT /F1 8 Tf {margin_x} 20 Td ({_pdf_esc('FarmFresh Direct Confidential Report  |  Page ' + str(p_idx) + ' of ' + str(total_pages))}) Tj ET")
        page_streams.append("\n".join(cmds).encode("latin-1", errors="replace"))

    # Assemble PDF objects
    objs: list[bytes] = []
    def add_obj(body: bytes) -> int:
        objs.append(body)
        return len(objs)

    font_reg = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    font_bold = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    pages_id = add_obj(b"")  # placeholder
    page_ids: list[int] = []
    for stream in page_streams:
        content_id = add_obj(f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream")
        pid = add_obj(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {page_w} {page_h}] "
            f"/Resources << /Font << /F1 {font_reg} 0 R /F2 {font_bold} 0 R >> >> "
            f"/Contents {content_id} 0 R >>".encode("ascii")
        )
        page_ids.append(pid)

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objs[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii"))

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for i, obj in enumerate(objs, 1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(objs) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)
