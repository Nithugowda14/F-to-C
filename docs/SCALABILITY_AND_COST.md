# 10 Million Registered Member Architecture, Capacity & Cost Model

## Realistic Traffic Assumptions
10M registered accounts ≠ 10M simultaneous users.

| Stage | Registered | MAU (25%) | DAU (10%) | Daily Orders | Peak Read RPS | Peak Write RPS |
|---|---|---|---|---|---|---|
| Launch | 10,000 | 2,500 | 1,000 | 120 | 50 | 5 |
| Growth | 1,000,000 | 250,000 | 100,000 | 12,000 | 2,500 | 250 |
| Scale | 10,000,000 | 2,500,000 | 1,000,000 | 120,000 | 18,000 | 2,200 |

## Horizontal Scaling Blueprint
1. **CDN & Edge:** CloudFront / Cloud CDN caches product images and public catalog responses (`GET /catalog/products`, `/categories`, `/banners`), offloading ~80% of read RPS.
2. **Load Balancer:** Nginx / AWS ALB (`least_conn`, keepalive, rate limit zones, health probes `/health` & `/ready`).
3. **Stateless API Tier:** Kubernetes Deployment with HPA (`minReplicas: 4`, `maxReplicas: 40`, CPU 65% target), `PodDisruptionBudget` (`minAvailable: 2`), zero-downtime `RollingUpdate`.
4. **Redis 7 Cluster:** Shared rate limiting (`rate-limit-redis`), hot catalog response cache (30–120s TTL), global settings cache, and BullMQ distributed job queues.
5. **MongoDB 7 Sharded Cluster (at 10M):**
   - Replica Set with `primaryPreferred` read preference and `w: "majority"` write durability.
   - Connection pool tuned per pod (`MONGODB_MAX_POOL_SIZE=100`).
   - Recommended Shard Keys when crossing ~1 TB:
     - `orders`: `{ customerId: "hashed" }` (or compound `{ pincode: 1, createdAt: 1 }` for regional warehousing).
     - `auditlogs`: `{ createdAt: 1 }` (archive > 180 days to S3/Glacier via Atlas Online Archive).
     - `notifications`: automatic 90-day TTL index (already configured).
     - `sessions` & `otpchallenges`: automatic TTL cleanup (already configured).
6. **Inventory Concurrency Protection:** Guarded atomic `$inc` (`availableStock >= qty`) + FEFO batch allocation inside MongoDB transactions prevents overselling during 6–9 AM peak order waves.

## Estimated Monthly Cloud Cost (`ap-south-1` Mumbai / `asia-south1`)
- **Launch (10K users):** ₹10,000 – ₹22,000/month (\$120 – \$260)
- **Growth (1M users):** ₹1.4L – ₹3.2L/month (\$1,700 – \$3,800)
- **Scale (10M users):** ₹11L – ₹22L/month (\$13,000 – \$26,000)

*Variable pass-throughs (per Proposal Section 9):* SMS OTP ₹0.15–₹0.50/OTP (MSG91/Twilio); Payment Gateway 1.5%–2.5%/tx (Razorpay/Cashfree); Domain ₹800–₹1,500/yr; Play Store \$25 one-time; App Store \$99/yr.

## Load Testing
Use `infra/scripts/load-test.js` with [k6](https://k6.io) against staging before scaling events:
```powershell
k6 run -e BASE_URL=https://staging-api.example.com/api/v1 infra/scripts/load-test.js
```
Target SLOs: p95 < 300ms, p99 < 800ms, error rate < 1%.
