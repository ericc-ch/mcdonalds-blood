#!/usr/bin/env sh
# Builds target/mcdonnell-server and target/site. Blood's own cache makes repeat builds quick.
set -eu
cd "$(dirname "$0")/.."

mkdir -p target
blood pkg fetch
blood build ssg.main --release --opt 2 --lto off -o target/ssg
# BLOOD_CPU is for the server. The viewer would grow by half with it.
env -u BLOOD_CPU blood build cad3d.root -o target/cad3d.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
blood build server.main --release --opt 2 --lto off -o target/mcdonnell-server

# The generator writes the static pages and copies public/ next to them.
./target/ssg target/site
cp target/cad3d.wasm target/site/
