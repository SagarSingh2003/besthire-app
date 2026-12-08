#!/usr/bin/env bash
# Dumps the whole BestHire database (besthire + leadgen schemas) to a file
# outside Docker, so scraping results survive even a full environment reset.
#
#   ./scripts/backup-db.sh              # -> ~/besthire-backups/besthire-<ts>.sql
#   OUT_DIR=/some/dir ./scripts/backup-db.sh
set -euo pipefail
OUT_DIR=${OUT_DIR:-$HOME/besthire-backups}
DOCKER=${DOCKER:-$(command -v docker >/dev/null 2>&1 && echo docker || echo /snap/bin/docker)}
mkdir -p "$OUT_DIR"
FILE="$OUT_DIR/besthire-$(date +%Y%m%d-%H%M%S).sql"
"$DOCKER" exec besthire-db pg_dump -U besthire -d besthire > "$FILE"
echo "wrote $FILE ($(du -h "$FILE" | cut -f1))"
