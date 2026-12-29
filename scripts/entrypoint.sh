#!/usr/bin/env sh
# Container start. Runs as root only to prepare the volume, which Fly mounts owned by root.
set -eu
if [ ! -f "$CATALOG_DB" ]; then
  # Copy then rename, so an interrupted first boot does not leave half a database behind.
  cp /app/seed/catalog.sqlite "$CATALOG_DB.tmp"
  mv "$CATALOG_DB.tmp" "$CATALOG_DB"
fi
chown -R app: "$(dirname "$CATALOG_DB")"
exec setpriv --reuid=app --regid=app --clear-groups /app/mcdonnell-server
