#!/bin/sh
# Nightly backup for docker-compose.yml. Cron:
# 0 2 * * * /opt/catalog/scripts/backup.sh >> /var/log/catalog-backup.log 2>&1
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
file="backups/catalog-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db sh -c 'pg_dump -U postgres -Fc "$POSTGRES_DB"' > "$file.tmp"
mv "$file.tmp" "$file"
find backups -name 'catalog-*.dump' -mtime +14 -delete
echo "Backup written: $file (copy it off this server)"
