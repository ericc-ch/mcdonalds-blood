#!/usr/bin/env sh
# Creates the catalog database at $1: the server seeds an empty path on start, then shuts down cleanly.
set -eu
mkdir -p "$(dirname "$1")"
PORT=3999 CATALOG_DB="$1" ./target/mcdonnell-server &
server=$!
until curl -sf -o /dev/null http://localhost:3999/api/health; do
  kill -0 "$server" # stop waiting if the server died
  sleep 1
done
kill -TERM "$server"
wait "$server"
