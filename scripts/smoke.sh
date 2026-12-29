#!/usr/bin/env sh
# Checks a running server: sh scripts/smoke.sh [base url]. Creates a throwaway account and order.
# Set ORIGIN_KEY if the server has one.
set -eu
B="${1:-http://localhost:3000}"
KEY="${ORIGIN_KEY:-}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
fails=0

curl() { command curl -H "X-Origin-Key: $KEY" "$@"; }
check() { # name, expected, actual
  if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
header() { h="$1"; shift; curl -s -D- -o /dev/null "$@" | tr -d '\r' | sed -n "s/^$h: //Ip"; }

for path in / /kiosk /kiosk.css /kiosk.svg /c/fasteners /c/fasteners/socket-head-screws '/s?q=m6+bolt' /p/91251A101 /cart /orders \
  /quick-order /login /register /img/sku/91251A101.svg /cad/91251A101.stl /cad/91251A101.dxf \
  /cad3d.wasm /diner.wasm /diner-models.txt /diner-models.license.txt /img/diner-models.webp /js/diner.js /js/blood-audio.min.js /js/blood-dom.min.js /js/blood-gpu.min.js /sitemap.xml /robots.txt; do
  check "GET $path" 200 "$(status "$B$path")"
done
for path in /og/home.png /og/c/fasteners.png /og/c/fasteners/socket-head-screws.png /og/p/91251A101.png; do
  check "GET $path" '200 image/png' "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$path")"
done
check 'unknown preview' 404 "$(status "$B/og/p/nope.png")"
check 'product page names its preview' 1 "$(curl -s "$B/p/91251A101" | grep -c 'og:image" content="http[^"]*/og/p/91251A101.png"')"
check 'unknown page' 404 "$(status "$B/nope")"
check 'WASM type' application/wasm "$(header content-type "$B/cad3d.wasm")"

# Shared pages may be cached by the CDN, visitor pages may not.
check 'catalog page is cookie free' '' "$(header set-cookie -H 'Cookie: mc_sid=g_smoke' "$B/p/91251A101")"
for path in /cart /orders /login /api/session /api/stock/91251A101; do
  check "no-store $path" no-store "$(header cache-control "$B$path")"
done
# A browser behind Cloudflare and Fly sends more headers than curl does.
check 'request with 60 headers' 200 "$(seq 60 | sed 's/.*/X-Extra-&: 1/' | status -H @- "$B/nav.js")"
full="$(curl -s "$B/" | wc -c)"
check 'a header cannot swap a cached page for a fragment' "$full" "$(curl -s -H 'X-Partial: 1' "$B/" | wc -c)"

filter="$(curl -s "$B/c/fasteners/socket-head-screws" | grep -o 'href="[^"]*mat=Brass"' | cut -d'"' -f2)"
check 'filter link works' 200 "$(status "$B$filter")"

# Numbers too large for the arithmetic behind them used to stop the server.
check 'huge page number' 200 "$(status "$B/s?page=4294967295")"
check 'huge page number, SQL mode' 200 "$(status "$B/c/fasteners/socket-head-screws?mode=db&page=4294967295")"
for n in 1 2; do status -c "$T/guest" -b "$T/guest" -d 'part=91251A101&qty=4294967295' "$B/cart/add" >/dev/null; done
check 'cart with a huge quantity' 200 "$(status -b "$T/guest" "$B/cart")"
check 'quantity is capped' '"cart_count":9999' "$(curl -s -b "$T/guest" "$B/api/session" | grep -o '"cart_count":[0-9]*')"

# An account's cart and orders stay private when someone sends its internal id as a guest cookie.
email="smoke-$(date +%s)-$$@example.com"
me="smoke-$$-$(date +%s)" # stands in for a visitor's address, so repeat runs do not hit the limit
check 'register' 303 "$(status -H "CF-Connecting-IP: $me" -c "$T/user" -b "$T/user" -d "email=$email&name=Smoke&password=smoke-test-password" "$B/register")"
status -c "$T/user" -b "$T/user" -d 'part=91251A101&qty=12' "$B/cart/add" >/dev/null
order="$(curl -s -o /dev/null -w '%{redirect_url}' -c "$T/user" -b "$T/user" -d 'customer_name=Smoke&address=1+Test+St,+Chicago,+IL+60601' "$B/checkout")"
check 'owner sees the order' 200 "$(status -b "$T/user" "$order")"
check 'nobody else does' 404 "$(status "$order")"
stock() { curl -s "$B/api/stock/91251A102" | sed 's/.*"total_packs":\([0-9]*\).*/\1/'; }
before="$(stock)"
status -c "$T/guest2" -b "$T/guest2" -d 'part=91251A102&qty=1' "$B/cart/add" >/dev/null
status -c "$T/guest2" -b "$T/guest2" -d 'customer_name=Smoke&address=1+Test+St,+Chicago,+IL+60601' "$B/checkout" >/dev/null
check 'an order lowers the stock' "$((before - 1))" "$(stock)"
leaks=0
for id in 1 2 3 4 5 6 7 8 9 10; do
  [ "$(status -H "Cookie: mc_sid=u_$id" "$order")" = 404 ] || leaks=$((leaks + 1))
done
check 'forged account ids see nothing' 0 "$leaks"
check 'cross-site POST' 403 "$(status -H 'Sec-Fetch-Site: cross-site' -d 'part=91251A101' "$B/cart/add")"
for n in 1 2 3 4 5; do
  check "wrong password $n" 401 "$(status -H "CF-Connecting-IP: $me-guess" -d 'email=a@example.com&password=wrong' "$B/login")"
done
check 'sixth attempt is refused' 429 "$(status -H "CF-Connecting-IP: $me-guess" -d 'email=a@example.com&password=wrong' "$B/login")"
check 'other visitors can still sign in' 401 "$(status -H "CF-Connecting-IP: $me-other" -d 'email=a@example.com&password=wrong' "$B/login")"

if [ -n "$KEY" ]; then
  check 'no key, no page' 403 "$(command curl -s -o /dev/null -w '%{http_code}' "$B/")"
  check 'health check needs no key' 200 "$(command curl -s -o /dev/null -w '%{http_code}' "$B/api/health")"
fi
check 'still healthy' 200 "$(status "$B/api/health")"

[ "$fails" = 0 ] || { echo "$fails failed"; exit 1; }
echo 'all passed'
