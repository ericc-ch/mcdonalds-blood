#!/usr/bin/env sh
set -eu

export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"
export PORT="${PORT:-3000}"
export CATALOG_DB="${CATALOG_DB:-data/catalog.sqlite}"
export SITE_DIR="${SITE_DIR:-target/site}"

if [ ! -x target/mcmaster-server ] || [ ! -f target/site/index.html ]; then
  sh scripts/build.sh
fi

exec ./target/mcmaster-server
