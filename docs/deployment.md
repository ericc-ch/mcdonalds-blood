# Deployment

One Fly.io machine runs the server and holds the database. Cloudflare's free plan sits in front. [alchemy.run.ts](../alchemy.run.ts) describes all of it, and one command creates or updates it.

```
visitor -> Cloudflare (TLS, CDN cache, adds the origin key) -> Fly machine (shared-cpu-1x, 256 MB) -> /data volume (1 GB)
```

- **Shared pages** (home, categories, search, products, drawings, CAD files, preview images) carry no cookies and send a public `Cache-Control`. Cloudflare answers repeat requests without waking the machine.
- **Visitor pages** (cart, orders, account, stock) send `no-store` and always reach the machine.
- **When idle** the machine is suspended, and you pay only for storage. The next uncached request wakes it. Fly says a resume takes a few hundred milliseconds. After a deploy or a host move it is a cold start instead, which also reloads the million-row index.
- **The database ships inside the image** and is copied to the volume on first boot. Seeding on the machine would be slow, because a new shared CPU gets 5 s of burst and then runs at 1/16 of a core.

## Deploy

You need a Fly.io account with a payment method or credit, and access to the `ericc.ch` zone on Cloudflare. Fly builds the image from the `Dockerfile`, but Alchemy starts that build through the Docker client and its `buildx` plugin. The Nix dev shell has both. No Docker daemon is needed, and Podman does not work here.

```sh
nix develop
bun install
bunx alchemy profile edit --add Fly   # once: paste an organization token from the Tokens page of the Fly dashboard
bun run plan                          # shows the changes, makes none
bun run deploy
```

The certificate can take a few minutes the first time. Until then Cloudflare shows an SSL error.

To move to another address, change `ZONE` and `HOST` in `alchemy.run.ts` and `SITE_ORIGIN` in the `Dockerfile`.

### Check it

The second request should print `HIT`, the cart should never do so, and the Fly address should answer 403.

```sh
curl -sI https://mcmaster.ericc.ch/p/91251A101 | grep -i cf-cache-status
curl -sI https://mcmaster.ericc.ch/cart | grep -i cf-cache-status
curl -s -o /dev/null -w '%{http_code}\n' https://mcdonnell.fly.dev/
```

### Later deploys

Run `nix develop -c bun run deploy` again, then use **Caching > Configuration > Purge Everything** in Cloudflare. That empties the cache for all of `ericc.ch`, which is harmless. Without it, old pages stay for up to five minutes, and old drawings and preview images for much longer.

Requests fail for a few seconds during a deploy, because one volume means one machine.

The volume keeps its database, so changes to the catalog generator do not reach a deployed site. To start again with the catalog from the new image, which **deletes all accounts, carts and orders**, install `flyctl` and run:

```sh
fly ssh console -a mcdonnell -C "sh -c 'rm -f /data/catalog.sqlite*'"
fly apps restart mcdonnell
```

`bun run destroy` removes everything, **including the database volume**.

## How it is protected

- **The Fly address is closed.** Cloudflare adds a secret `X-Origin-Key` header to every request, and the server answers 403 without it. All traffic therefore goes through the cache. Only `/api/health` is open, for Fly's own checks. A refused request can still wake the machine.
- **Sign-in and signup** share five attempts per IP address, then one more every three minutes. The server does this itself, because the free Cloudflare plan allows one rate limit rule per zone and that one is already in use.
- **Crawlers.** A million product pages attract crawlers, and each uncached page keeps the machine awake.

`ericc.ch` is shared with other projects, so mind this: a zone has one ruleset per phase, and Alchemy owns the whole ruleset. This project owns `http_request_cache_settings` and `http_request_late_transform`. If another project needs a cache rule or a request header rule, add it in `alchemy.run.ts` here. Two projects declaring the same phase overwrite each other.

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

Traffic out of Fly is extra: $0.02/GB in North America and Europe, $0.04/GB in Asia Pacific. Other regions cost more; Singapore is $2.78 for the same machine.

These numbers are calculated from the price list, not taken from a bill.

### Why not something cheaper

- **Oracle Always Free** costs $0, but Oracle may reclaim instances that stay under 20% CPU for a week, which describes this server. You also maintain the machine yourself.
- **Cloudflare Workers** cannot run a native binary with a local database file.

## Known gaps

- **No off-site backup.** Fly keeps daily volume snapshots for five days.
- **One machine.** If its host fails, the site is down until Fly recovers it.
