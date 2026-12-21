# Backup, Restore & Disaster Recovery Runbook

## Recovery Objectives
- **RPO (Recovery Point Objective):** ≤ 15 minutes (MongoDB continuous oplog / Atlas Point-in-Time Recovery).
- **RTO (Recovery Time Objective):** ≤ 30 minutes (Kubernetes multi-AZ failover / restore from encrypted S3 snapshot).

## Automated Daily Backups
Use `infra/scripts/backup-mongo.sh` via cron or Kubernetes CronJob with KMS-encrypted S3 storage (`--sse aws:kms`).

Recommended retention:
- Hourly oplog / PITR: 7 days
- Daily encrypted dumps: 30 days
- Monthly archive snapshots: 12 months

## Restore Procedure (Disaster Recovery Drill)
1. Download encrypted archive from S3:
   ```bash
   aws s3 cp s3://farmfresh-backups/daily/farmfresh-<TIMESTAMP>.tar.gz ./restore.tar.gz
   mkdir -p ./restore && tar -xzf ./restore.tar.gz -C ./restore
   ```
2. Restore to target MongoDB cluster (verify target URI twice!):
   ```bash
   mongorestore --uri="$TARGET_MONGODB_URI" --gzip --oplogReplay --drop ./restore
   ```
3. Verify record counts (`users`, `orders`, `products`, `inventorybatches`, `auditlogs`) and hit `GET /ready`.
4. Flush Redis cache (`FLUSHALL`) so stale stock counts cannot be served after restore.

## Deployment Rollback
```bash
kubectl rollout undo deployment/farmfresh-api -n farmfresh
kubectl rollout status deployment/farmfresh-api -n farmfresh
```

## Drill Cadence
Run a non-production restore drill **monthly** and record elapsed RTO + verification checksum.
