# McMaster-Blood

> **DEMO ONLY — NOT A REAL STORE**
>
> This project is a technical performance demo and synthetic catalog benchmark. **It is not a real e-commerce storefront and is not affiliated with, endorsed by, or connected to McMaster-Carr Supply Company.** All 1,000,000 products, prices, warehouses, and orders are synthetic. Checkout is completely simulated — no real payments are processed and nothing is shipped.

A 1,000,000-SKU industrial parts catalog inspired by McMaster-Carr's dense engineering UI and [NextFaster](https://github.com/ethanniser/NextFaster), written in native [Blood](https://blood-lang.org/) with embedded `bsqlite` and designed to run on a single **<$5/month Fly.io machine**.

---

## Honest Feature Comparison

We deliberately avoid overclaiming. Here is what is actually implemented in **Real McMaster-Carr**, **NextFaster** (`ethanniser/NextFaster`), and **McMaster-Blood**, including what is real vs. synthetic:

| Feature | Real McMaster-Carr | NextFaster (Next.js 15 Demo) | McMaster-Blood (This Repo) |
|---|---|---|---|
| **Catalog Data** | ~700k+ **real** physical parts, specs, pricing, compliance docs | 1,000,000 **synthetic** AI-generated products (GPT-4o-mini) | 1,000,000 **synthetic** parametric industrial SKUs (12 categories, 48 subcategories) |
| **Database & Storage** | Enterprise database & search infra | Neon Serverless **Postgres** + Drizzle ORM (networked DB) | Embedded **`bsqlite`** (71.4 MB on disk) + compact in-RAM SoA index (~87.6 MB RSS) |
| **Parametric Spec Table & Faceted Filtering** | **Yes** — live multi-attribute filter rail + dense engineering spec tables | **No** — category/subcategory browsing + search only | **Yes** — live multi-facet filter rail (system, material, size, spec, finish, in-stock) with real counts, zero-count dimming, and sorting |
| **Search** | Part-number jump, inch/metric unit matching, synonyms, live autocomplete | Fast autocomplete dropdown backed by Postgres | Live autocomplete (`/api/suggest`), exact part-number jump, inch/metric unit-aware search (`/s?q=...`) |
| **Product Images / Visuals** | Real studio photos + sprite sheets + technical drawings | AI-generated raster images stored on **Vercel Blob** | 4 optimized category photos + 48-tile sprite sheet + **1,000,000 unique on-the-fly parametric SVG engineering drawings** (`/img/sku/{part}.svg`) — *not* studio photos |
| **Downloadable CAD & 3D Preview** | **Yes** — manufacturer-verified 3D STEP/SOLIDWORKS/STL, 2D DXF/DWG, and interactive 3D preview | **No** | **Yes (parametric)** — downloadable 3D ASCII `.stl`, 2D R12 `.dxf`, 2D `.svg` + click-to-load **WebGL2 3D CAD viewer** built as a native Blood `wasm32` island using `blood-web`'s `web.GpuBuf` & `blood-gpu.min.js` (0 bytes on cold load) |
| **Multi-Warehouse Inventory & ZIP ETA** | **Yes** — real live stock across 5 US warehouses + carrier cutoffs | **No** | **Yes (simulated + live DB)** — 5 US hubs (`IL`, `NJ`, `GA`, `OH`, `CA`), ZIP-to-hub ETA routing (`/api/stock/{part}?zip=...`), and real `bsqlite` stock decrements on checkout |
| **Cart & Bulk Quick Order** | Persistent cart + BOM paste Quick Order + saved lists | Persistent cart (cookie + Postgres/streamed) | Persistent `bsqlite` cart + Bulk Quick Order / CSV BOM import (`/quick-order`) |
| **Checkout & Orders** | **Real** payments, Net 30 billing, tax, shipping, returns | **No real checkout** | **Mock checkout** — persists orders/packing slips in `bsqlite` (`/orders/{code}`) and decrements hub stock; **no real payment or shipping** |
| **Auth / Accounts** | Enterprise B2B accounts, PO approvals | Real sign-up / sign-in (`bcryptjs` + `jose`) | Real sign-up / sign-in (salted password hash + `HttpOnly` sessions in `bsqlite`, merges guest cart) |
| **Caching & Navigation** | Edge CDN + sprite sheets + hover prefetch + minimal JS | Next.js 15 **PPR** + hover `<Link>` & image prefetch | Server-rendered HTML + hover prefetch + partial swaps (`X-Partial`, ~4.9 KB gzip JS) + `0 Set-Cookie` on catalog GETs + `ETag`/`304` + `s-maxage` |
| **Hosting Cost** | Enterprise infrastructure | Vercel + Neon Postgres + Vercel Blob (usage-based) | Single binary on Fly.io (`shared-cpu-1x`, 512 MB RAM + 1 GB volume ≈ **$3.34/mo**) + Cloudflare Free CDN |

> See [`docs/blood-issues-and-workarounds.md`](docs/blood-issues-and-workarounds.md) for every experimental Blood, `blood-web`, and `bsqlite` quirk encountered and how each was worked around.

### Trade-offs Worth Calling Out Explicitly
- **Single-node embedded DB vs. networked Postgres**: NextFaster queries a remote serverless Postgres database (Neon) over the network; McMaster-Blood keeps `bsqlite` on local disk and indexes core filter columns in RAM. That makes single-node filtering much faster and far cheaper, at the cost of being single-writer / single-node unless you replicate SQLite.
- **Procedural CAD & drawings vs. stored raster photos**: Generating `/img/sku/{part}.svg`, `/cad/{part}.stl`, and `/cad/{part}.dxf` on the fly avoids storing 1M files in paid object storage (keeping hosting under $5/mo), and every file is valid and dimensionally scaled to the SKU—but the visuals are simplified parametric engineering drawings and primitive CAD meshes, not studio photography or full threaded SolidWorks assemblies.

---

## How Database Persistence & Inventory Work

- **`data/catalog.sqlite` (`bsqlite`)** stores all 1,000,000 SKUs (`skus` table, ~71.4 MB with B-tree indexes) plus live mutable tables:
  - `users` & `sessions` — salted password auth and `HttpOnly` session tokens
  - `cart_items` — persistent shopping cart per session/account
  - `orders` & `order_items` — persisted mock order receipts and packing slips
  - `inventory_deltas` — tracks packs sold per `(part_number, warehouse_code)`
- **How stock decrements work**: Each SKU has a deterministic baseline pack count across the 5 US hubs (`IL`, `NJ`, `GA`, `OH`, `CA`). When a mock order is placed via `POST /checkout`, the server atomically inserts/increments `sold_qty` for the fulfilling hub inside the same `bsqlite` transaction, and live queries (`GET /api/stock/{part}?zip=...`) return `max(0, baseline - sold_qty)`.
- **Restocking**: There is currently no background auto-restock cron. Stock deltas persist across restarts in `data/catalog.sqlite`; clearing `inventory_deltas` (or resetting the DB file) restores baseline stock.

---

## Measured Footprint

- **Catalog**: `1,000,000` SKUs across `12` categories / `48` subcategories
- **Database file**: `~71.4 MB` (`data/catalog.sqlite`)
- **Server memory (RSS)**: `~87.6 MB`
- **Client JS**: `~4.6 KB` gzipped (`public/nav.js`, zero framework runtime, `saveData`/2G backoff)
- **On-the-fly generation**: `~1–2 ms` per unique SKU SVG, 3D STL, or 2D DXF (cached with `ETag`, `304`, `Cache-Control: public, max-age=31536000, immutable`, `0 Set-Cookie`)

---

## Running Locally

```bash
# Build the native Blood server binary
sh scripts/build.sh

# Run check & lint (0 warnings)
npm run lint

# Start server on port 3000 (auto-seeds 1M SKUs on first boot in ~11s; warm reloads in ~1.3s)
./target/release/mcmaster-server
```

---

## Deploying to Fly.io (Under $5/Month)

The included `Dockerfile` (multi-stage Ubuntu 24.04 + Blood native binary, zero Node.js runtime) and `fly.toml` target a single machine + 1 GB persistent volume for `data/catalog.sqlite`:

```bash
fly launch --no-deploy
fly volumes create mcmaster_data --size 1 --region ord
fly deploy
```

**Estimated monthly cost on Fly.io**:
- `shared-cpu-1x` with `512 MB` RAM: **~$3.19/mo** (or `256 MB` RAM: **~$1.94/mo**, since RSS is ~88 MB)
- `1 GB` persistent volume: **~$0.15/mo**
- Cloudflare Free CDN in front (caches `s-maxage` HTML + `immutable` `/img/sku/*.svg` & `/cad/*`): **$0/mo**
- **Total**: **~$3.34/mo** (or **~$2.09/mo** on 256 MB RAM)
