# User & Administrator Manual

## Customer Mobile App (Flutter — Android & iOS)
1. **Login / Register:** Enter mobile number (`+91...`) → receive 6-digit OTP → verify. New accounts enter name once.
2. **Browse & Discover:** Explore featured banners, category chips, search bar, and organic filter toggle. Tap any vegetable for farm origin, pricing, MRP, and live stock status.
3. **Cart & Checkout:** Add/adjust quantities (kg/bunch/piece steps), apply coupons (e.g., `FRESH20`), select saved address and delivery slot, choose Online (UPI/Card) or Cash on Delivery, and confirm.
4. **Orders & Account:** Track order status, view invoice number, reorder past baskets in one tap, self-cancel within the cancellation window, manage multiple delivery addresses, submit support tickets, and view order notifications.

## Operations & Admin Console (Next.js)
| Role | Primary Console Screens |
|---|---|
| **Super Admin** | Full access including RBAC staff creation, business settings, audit logs |
| **Ops Manager** | Dashboard, Orders, Refunds, Farmers, Procurement, Inventory, Fulfillment, Delivery, Promotions, Reports |
| **Procurement Officer** | Farmers registration, Purchase Orders, farmer payment tracking |
| **Warehouse Staff** | Incoming QC Receiving (batch creation & wastage), Catalog/Stock adjustments, Fulfillment pick/pack queue |
| **Dispatcher** | Dispatch board, rider assignment, delivery history |
| **Support Agent** | Customer directory, order status, support ticket queue & replies |
| **Analyst** | Dashboard, Sales/Procurement/Inventory/Wastage reports & CSV exports |
| **Rider** | Mobile-responsive `/rider` screen: Online/Busy/Offline toggle, Start Delivery, Mark Delivered (COD collection flag), Log Failed Delivery |

## Standard Daily Farm-to-Consumer Workflow
1. **Morning Procurement:** Register farmers (`/farmers`) → create Purchase Order (`/procurement`).
2. **QC Receiving:** Inspect arriving crates → enter Accepted / Rejected quantities & grade → system automatically logs wastage, creates a dated **FEFO Inventory Batch**, and adds accepted quantity to sellable stock.
3. **Order Fulfillment:** Confirmed orders enter `/fulfillment` → Start Picking → Pack & Verify (shows assigned FEFO lot codes).
4. **Dispatch & Last Mile:** Ready orders appear in `/delivery` → assign available rider → rider updates `/rider` (`Out for Delivery` → `Delivered` or `Failed`).
5. **Reconciliation:** Export formula-safe CSV reports from `/reports` (Sales, Procurement, Farmer Purchases, Inventory, Wastage).
