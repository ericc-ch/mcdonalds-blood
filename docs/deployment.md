# Deployment

One Fly.io machine runs the server and holds the database. Cloudflare's free plan sits in front.

```
visitor -> Cloudflare (TLS, CDN cache, rate limit) -> Fly machine (shared-cpu-1x, 256 MB) -> /data volume (1 GB)
```

- **Shared pages** (home, categories, search, products, drawings, CAD files) carry no cookies and send a public `Cache-Control`. Cloudflare answers repeat requests without waking the machine.
- **Visitor pages** (cart, orders, account, stock) send `no-store` and always reach the machine.
- **When idle** the machine is suspended, and you pay only for storage. The next uncached request wakes it. Fly says a resume takes a few hundred milliseconds. After a deploy or a host move it is a cold start instead, which also reloads the million-row index.
- **The database ships inside the image** and is copied to the volume on first boot. Seeding on the machine would be slow, because a new shared CPU gets 5 s of burst and then runs at 1/16 of a core.

## Cost

From Fly's price list, December 2026, region `iad`:

| Item | Per month |
| --- | ---: |
| Machine, if it never sleeps | $2.19 |
| 1 GB volume | $0.15 |
| Image storage while suspended, about 0.2 GB | $0.03 |
| Shared IPv4, IPv6, one certificate | $0 |
| Cloudflare Free | $0 |
| **Total** | **about $0.20 idle, $2.35 always on** |

Traffic out of Fly is extra: $0.02/GB in North America and Europe, $0.04/GB in Asia Pacific. The domain is also extra. Other regions cost more; Singapore is $2.78 for the same machine.

These numbers are calculated from the price list, not taken from a bill.

### Why not something cheaper

- **Oracle Always Free** costs $0, but Oracle may reclaim instances that stay under 20% CPU for a week, which describes this server. You also maintain the machine yourself.
- **Cloudflare Workers** cannot run a native binary with a local database file.
- **Fly without Cloudflare** works and needs no domain. You lose the CDN, so every request wakes the machine and is billed as traffic.

## First deploy

You need `flyctl`, and a domain whose DNS is on Cloudflare. App names are global on Fly, so pick another one if `mcmaster-blood` is taken.

1. Set `app` and `SITE_ORIGIN` in `fly.toml`.
2. Create the app and deploy. The volume is created from `fly.toml`. `--ha=false` matters: a second machine would have its own separate database.

   ```sh
   fly apps create mcmaster-blood
   fly deploy --ha=false
   ```

3. Add your hostname, then copy the DNS records that Fly prints into Cloudflare. Include the `_fly-ownership` TXT record: Fly needs it to issue a certificate behind the proxy.

   ```sh
   fly certs add shop.example.com
   fly certs setup shop.example.com
   ```

4. In Cloudflare, turn on the proxy (orange cloud) for the A and AAAA records. The TXT record cannot be proxied.
5. Set **SSL/TLS > Overview** to **Full (strict)**. "Flexible" causes a redirect loop.

## Cloudflare settings

**The cache rule is required.** Cloudflare does not cache HTML, JSON or `.stl` files by default, whatever the server sends.

1. **Caching > Cache Rules**, one rule:
   - When: `Hostname` equals `shop.example.com`
   - Cache eligibility: **Eligible for cache**
   - Edge TTL: **Use cache-control header if present, bypass cache if not**
   - Browser TTL: **Respect origin**
2. **Security > Rate limiting rules**. The free plan has one rule, and it belongs on the password forms, where each attempt costs the server 16 MB and real CPU time:
   - When: `URI Path` equals `/login` or `URI Path` equals `/register`
   - Rate: 5 requests per 10 seconds per IP, then block
3. **Security > Bots**: turn on **Bot Fight Mode**. A million product pages attract crawlers, and each uncached page keeps the machine awake.

Check it: the second request should print `HIT`, and the cart should never do so.

```sh
curl -sI https://shop.example.com/p/91251A101 | grep -i cf-cache-status
curl -sI https://shop.example.com/cart | grep -i cf-cache-status
```

## Later deploys

```sh
fly deploy --ha=false
```

Then use **Caching > Configuration > Purge Everything**, or old pages stay in the CDN for up to five minutes and old drawings for much longer. Requests fail for a few seconds during a deploy, because one volume means one machine.

The volume keeps its database, so changes to the catalog generator do not reach a deployed site. To start again with the catalog from the new image, which **deletes all accounts, carts and orders**:

```sh
fly ssh console -C "sh -c 'rm -f /data/catalog.sqlite*'"
fly machine restart
```

## Known gaps

- **The origin is still public.** Anyone who knows the `.fly.dev` name can skip Cloudflare and its rate limit. The damage is limited to one small machine plus traffic at $0.02/GB. Closing it means having Cloudflare add a secret header and the server reject requests without it.
- **No off-site backup.** Fly keeps daily volume snapshots for five days.
- **One machine.** If its host fails, the site is down until Fly recovers it.
