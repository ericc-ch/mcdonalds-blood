#!/usr/bin/env sh
set -eu

export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"

mkdir -p target data

# 1. Build & run blood-web static site generator (Tier-0 home + 12 category hubs + 404 + sitemap)
if [ ! -x target/ssg ] || [ "${FORCE_REBUILD:-0}" = "1" ] || [ -n "$(find blood vendor -name '*.blood' -newer target/ssg 2>/dev/null)" ]; then
  blood build ssg.main --release --opt 2 --lto off -o target/ssg
fi
./target/ssg target/site

# 2. Minify tiny vanilla JS navigation layer & CSS and copy raster assets into target/site/
mkdir -p target/site/img
cp -f public/img/* target/site/img/
if [ -x ./node_modules/.bin/esbuild ]; then
  ./node_modules/.bin/esbuild public/nav.js --minify --outfile=target/site/nav.js
  ./node_modules/.bin/esbuild public/catalog.css --minify --outfile=target/site/catalog.css
elif command -v esbuild >/dev/null 2>&1; then
  esbuild public/nav.js --minify --outfile=target/site/nav.js
  esbuild public/catalog.css --minify --outfile=target/site/catalog.css
else
  cp -f public/nav.js target/site/nav.js
  cp -f public/catalog.css target/site/catalog.css
fi

# 3. Build single native Blood HTTP server binary (bsqlite + in-memory index + blood-web SSR)
if [ ! -x target/mcmaster-server ] || [ "${FORCE_REBUILD:-0}" = "1" ] || [ -n "$(find blood vendor -name '*.blood' -newer target/mcmaster-server 2>/dev/null)" ]; then
  blood build server.main --release --opt 2 --lto off -o target/mcmaster-server
fi

echo "Build complete: target/mcmaster-server + target/site"
