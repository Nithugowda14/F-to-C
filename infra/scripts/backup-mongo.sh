#!/usr/bin/env bash
set -euo pipefail

# Automated MongoDB encrypted backup script (run via cron / Kubernetes CronJob)
# Usage: MONGODB_URI="mongodb+srv://..." BACKUP_BUCKET="s3://farmfresh-backups" ./backup-mongo.sh

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="/tmp/mongo-backup-${TIMESTAMP}"
ARCHIVE="${OUT_DIR}.tar.gz"

mkdir -p "${OUT_DIR}"
mongodump --uri="${MONGODB_URI}" --oplog --gzip --out="${OUT_DIR}"
tar -czf "${ARCHIVE}" -C "${OUT_DIR}" .

if [[ -n "${BACKUP_BUCKET:-}" ]]; then
  aws s3 cp "${ARCHIVE}" "${BACKUP_BUCKET}/daily/farmfresh-${TIMESTAMP}.tar.gz" --sse aws:kms
  echo "Uploaded encrypted backup to ${BACKUP_BUCKET}/daily/farmfresh-${TIMESTAMP}.tar.gz"
fi

rm -rf "${OUT_DIR}" "${ARCHIVE}"
echo "Backup ${TIMESTAMP} completed."
