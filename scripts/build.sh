#!/usr/bin/env sh
set -eu

export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"

mkdir -p target data

# 1. Build & run blood-web static site generator (Tier-0 home + 12 category hubs + 404 + sitemap)
if [ ! -x target/ssg ] || [ "${FORCE_REBUILD:-0}" = "1" ] || [ -n "$(find blood vendor -name '*.blood' -newer target/ssg 2>/dev/null)" ]; then
  blood build ssg.main --release --opt 2 --lto off -o target/ssg
fi
./target/ssg target/site

# 2. Minify tiny vanilla JS navigation layer & CSS and copy raster + blood-web GPU runtime assets into target/site/
mkdir -p target/site/img target/site/js
cp -f public/img/* target/site/img/
cp -f public/js/blood-dom.min.js target/site/js/blood-dom.min.js
cp -f public/js/blood-gpu.min.js target/site/js/blood-gpu.min.js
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

# 2b. Build lazy-loaded Blood WASM32 3D CAD viewer island (0 bytes on cold page load)
if [ ! -f target/site/cad3d.wasm ] || [ "${FORCE_REBUILD:-0}" = "1" ] || [ -n "$(find blood/cad3d vendor/web -name '*.blood' -newer target/site/cad3d.wasm 2>/dev/null)" ]; then
  blood build cad3d.root -o target/site/cad3d.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
fi

# 3. Build single native Blood HTTP server binary (bsqlite + in-memory index + blood-web SSR)
if [ ! -x target/mcmaster-server ] || [ "${FORCE_REBUILD:-0}" = "1" ] || [ -n "$(find blood vendor -name '*.blood' -newer target/mcmaster-server 2>/dev/null)" ]; then
  blood build server.main --release --opt 2 --lto off -o target/mcmaster-server
fi

echo "Build complete: target/mcmaster-server + target/site (including cad3d.wasm)"
