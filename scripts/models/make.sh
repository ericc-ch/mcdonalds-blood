#!/usr/bin/env sh
# Makes public/diner-models.txt and public/img/diner-models.webp from free models. Both are in the repository, so this
# is only for changing who is in the restaurant, what they do, or which cars are outside: see cast.py.
# Needs uv and Blender, for example `nix shell nixpkgs#blender -c sh scripts/models/make.sh`.
set -eu
cd "$(dirname "$0")/../.."
downloads="target/models"

[ -d "$downloads" ] || uv run scripts/models/fetch.py "$downloads"
uv run --with pillow --with scipy scripts/models/pictures.py "$downloads" public/img/diner-models.webp
blender -b --factory-startup --python scripts/models/export.py -- "$downloads" public/diner-models.txt
