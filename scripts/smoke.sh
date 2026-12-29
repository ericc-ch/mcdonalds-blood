#!/usr/bin/env sh
# Checks a running server: sh scripts/smoke.sh [base url]. Creates a throwaway account and order.
set -eu
B="${1:-http://localhost:3000}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
fails=0

check() { # name, expected, actual
  if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
header() { h="$1"; shift; curl -s -D- -o /dev/null "$@" | tr -d '\r' | sed -n "s/^$h: //Ip"; }

for path in / /c/fasteners /c/fasteners/socket-head-screws '/s?q=m6+bolt' /p/91251A101 /cart /orders \
  /quick-order /login /register /img/sku/91251A101.svg /cad/91251A101.stl /cad/91251A101.dxf \
  /cad3d.wasm /js/blood-dom.min.js /js/blood-gpu.min.js /sitemap.xml /robots.txt; do
  check "GET $path" 200 "$(status "$B$path")"
done
check 'unknown page' 404 "$(status "$B/nope")"
check 'WASM type' application/wasm "$(header content-type "$B/cad3d.wasm")"

# Shared pages may be cached by the CDN, visitor pages may not.
check 'catalog page is cookie free' '' "$(header set-cookie -H 'Cookie: mc_sid=g_smoke' "$B/p/91251A101")"
for path in /cart /orders /login /api/session /api/stock/91251A101; do
  check "no-store $path" no-store "$(header cache-control "$B$path")"
done
full="$(curl -s "$B/" | wc -c)"
check 'a header cannot swap a cached page for a fragment' "$full" "$(curl -s -H 'X-Partial: 1' "$B/" | wc -c)"

# Numbers too large for the arithmetic behind them used to stop the server.
check 'huge page number' 200 "$(status "$B/s?page=4294967295")"
check 'huge page number, SQL mode' 200 "$(status "$B/c/fasteners/socket-head-screws?mode=db&page=4294967295")"
for n in 1 2; do status -c "$T/guest" -b "$T/guest" -d 'part=91251A101&qty=4294967295' "$B/cart/add" >/dev/null; done
check 'cart with a huge quantity' 200 "$(status -b "$T/guest" "$B/cart")"
check 'quantity is capped' '"cart_count":9999' "$(curl -s -b "$T/guest" "$B/api/session" | grep -o '"cart_count":[0-9]*')"

# An account's cart and orders stay private when someone sends its internal id as a guest cookie.
email="smoke-$(date +%s)-$$@example.com"
check 'register' 303 "$(status -c "$T/user" -b "$T/user" -d "email=$email&name=Smoke&password=smoke-test-password" "$B/register")"
status -c "$T/user" -b "$T/user" -d 'part=91251A101&qty=12' "$B/cart/add" >/dev/null
order="$(curl -s -o /dev/null -w '%{redirect_url}' -c "$T/user" -b "$T/user" -d 'customer_name=Smoke&address=1+Test+St,+Chicago,+IL+60601' "$B/checkout")"
check 'owner sees the order' 200 "$(status -b "$T/user" "$order")"
check 'nobody else does' 404 "$(status "$order")"
leaks=0
for id in 1 2 3 4 5 6 7 8 9 10; do
  [ "$(status -H "Cookie: mc_sid=u_$id" "$order")" = 404 ] || leaks=$((leaks + 1))
done
check 'forged account ids see nothing' 0 "$leaks"
check 'cross-site POST' 403 "$(status -H 'Sec-Fetch-Site: cross-site' -d 'part=91251A101' "$B/cart/add")"
check 'still healthy' 200 "$(status "$B/api/health")"

[ "$fails" = 0 ] || { echo "$fails failed"; exit 1; }
echo 'all passed'
