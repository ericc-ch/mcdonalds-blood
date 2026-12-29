#!/usr/bin/env sh
# Builds target/mcdonnell-server and target/site. Blood's own cache makes repeat builds quick.
set -eu
cd "$(dirname "$0")/.."

mkdir -p target
blood pkg fetch
blood build ssg.main --release --opt 2 --lto off -o target/ssg
# BLOOD_CPU is for the server. The viewer would grow by half with it.
env -u BLOOD_CPU blood build cad3d.root -o target/cad3d.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
# The restaurant builds its models and its light when the page opens, so this one is for speed.
env -u BLOOD_CPU blood build diner.root -o target/diner.wasm --emit cdylib --target wasm32-unknown-unknown --opt 3
blood build server.main --release --opt 2 --lto off -o target/mcdonnell-server

# Changes whenever a script, a style or a WASM file does. Pages put it in the addresses of those files.
version="$(find public target/cad3d.wasm target/diner.wasm -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-12)"

# The generator writes the static pages and copies public/ next to them.
./target/ssg target/site "$version"
cp target/cad3d.wasm target/diner.wasm target/site/
echo "$version" > target/site/version
