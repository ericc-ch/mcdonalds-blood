#!/usr/bin/env sh
# Builds what changed, then serves on http://localhost:3000. The first start seeds data/catalog.sqlite.
set -eu
cd "$(dirname "$0")/.."

sh scripts/build.sh
mkdir -p data
export PORT="${PORT:-3000}"
export CATALOG_DB="${CATALOG_DB:-data/catalog.sqlite}"
exec ./target/mcdonnell-server
