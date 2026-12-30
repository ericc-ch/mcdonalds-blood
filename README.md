# McDonnell

> **Demo only, not a store.** Every product, price, warehouse and order is made up. Checkout charges nothing and ships nothing. Not affiliated with McMaster-Carr, whose name we can never quite remember, or with McDonald's. We can't remember our own name either: the logo says McDonnell, and the rest of the site guesses. Don't enter real personal details.

A pretend industrial parts catalog with 1,000,000 generated SKUs, written in [Blood](https://github.com/anomalyco/blood).

Two sites inspired it. [McMaster-Carr](https://www.mcmaster.com) is dense, plain and gets you to the right screw quickly. [NextFaster](https://github.com/ethanniser/NextFaster) showed how instant such a site can feel with Next.js. We wanted to see if we could get the same feeling with a different design and different constraints: one program written in a young language, with its database inside it, on one small server.

**This is not an attempt to beat either of them, and nothing here shows that it does.** McMaster-Carr runs a real business with real parts. NextFaster is a template built to scale out on a hosting platform, and has served a million page views. This is a hobby project that has done neither.

## Run it

With Nix, the dev shell has everything:

```sh
nix develop -c sh scripts/dev.sh    # http://localhost:3000
```

Without Nix, install Blood 0.0.28, `clang` and `lld`, then run `sh scripts/dev.sh`. The first start generates the catalog, which takes about 6 seconds.

```sh
blood check && blood lint blood/                              # types and lint
blood test --engine native blood/solid/mesh_tests.blood       # 3D triangle ordering
blood test --engine native blood/solid/camera_tests.blood     # dragging the 3D view
blood test --engine native blood/diner/game_tests.blood       # rules of the Easter egg
sh scripts/smoke.sh                                           # HTTP checks against the running server
bun install && bun run test                                   # every feature in a real browser
```

The browser tests in `e2e/app` start their own server with a fresh database, and need `sh scripts/build.sh` first. GitHub Actions runs all of these on every push. `e2e/live` checks the public site after a deploy and only reads pages.

To put it online, run `nix develop -c bun run deploy`. [docs/deployment.md](docs/deployment.md) explains the setup: Fly.io behind Cloudflare, managed with [Alchemy](https://alchemy.run), about $0.20 a month when idle and $2.35 if it never sleeps, plus traffic and a domain.

The live site runs on Fly's smallest machine: one shared CPU and 256 MB of memory, in Virginia. In a [load test](docs/deployment.md#load) with the server held to the same limits, it answered about 6,100 uncached requests a second with a full CPU, and about 310 with the 1/16 that Fly guarantees. Pages that Cloudflare has cached do not count.

## How it differs

The feeling is borrowed, and so are some of the ways to get it. NextFaster also loads links before you click them and opens them when the mouse button goes down rather than up.

What differs is where things live, and each choice gives something up:

| | NextFaster | This repo | What we give up |
| --- | --- | --- | --- |
| Data | Postgres on Neon, reached over the network | SQLite and a search index inside the server process | Only one server can use the data |
| Pages | Next.js on Vercel: static shells from the edge, the rest streamed in | One native program, with Cloudflare's cache in front | Visitors far from the server wait longer for a page that is not cached |
| Scaling | The platform adds capacity | One machine, one request at a time | A traffic spike has nowhere to go, and a crash takes the site down |
| Products | Names, texts and pictures made with AI | Sizes, materials and prices made by rules | The catalog is repetitive, and easier to search than a real one |
| Tools | Widely used, with years of fixes behind them | An early language and libraries | We hit and worked around [many problems](docs/blood-issues-and-workarounds.md) |

The NextFaster column comes from its README and source code, read in December 2026. There is no such column for McMaster-Carr, because we know its site only from the outside.

**Don't compare speeds.** We have not measured either site. Our data sits in the same process as our server, while NextFaster's is a network trip away, so a query time from here says nothing about Next.js, Postgres or the people who built with them. Their authors also published [what a million page views cost](https://github.com/ethanniser/NextFaster#costs). Our hosting figure is a calculation for a site almost nobody visits.

## What works and what is pretend

| | |
| --- | --- |
| Works | Categories, filters with counts, search by part number, inch or metric size, product pages, cart, accounts, order history, pasting a parts list |
| **Mock** | Checkout saves an order and takes no payment |
| **Simulated** | Stock and delivery dates for five warehouses |
| **Simplified** | CAD files (STL, DXF, SVG) have the right nominal size and basic form. Threads, hex sockets, gear teeth, bearing balls, fitting bends and T-slots are missing, and long stock is cut short. The 2D drawings are schematic, and their proportions can differ from the STL |
| Missing | Email verification, password reset, STEP files, a photo per product, a second server to take over |

## How it works

- **Database.** One SQLite file holds everything: SKUs, accounts, carts, orders and sales. `bsqlite`, a SQLite engine written in Blood, runs inside the server process and has one connection. The file is in WAL mode with `synchronous = NORMAL`, so a write does not wait for the disk. The price is that a power cut can lose the last few writes.
- **Product index.** At startup the server copies what search and filters need into compact in-memory columns, about 29 MB. Names such as materials and sizes are stored once and SKUs refer to them by number. SKUs don't change while the server runs, so the copy can't go stale. Stock, carts and orders do change, and always come from the database. Add `mode=db` to a subcategory or product URL to query the database instead of the index. Text search and sorting by size or length always use the index.
- **Pages.** Home and category pages are built ahead of time. Subcategory, search and product pages are rendered on request and kept in a small in-memory cache. They are the same for everyone, so a CDN can cache them. The stylesheet is part of every full page, so a first visit does not wait for a second request. Scripts have a version in their address, so browsers keep them until a deploy changes them.
- **Navigation.** `public/nav.js` fills in the cart count and account name, which cached pages leave out. It fetches pages before the click, four at a time: from the home page all 60 categories and product lists (about 210 KB), elsewhere the parts on screen, and on a computer the page behind the link the mouse is heading for. Filters and searches wait until the pointer or the keyboard gets close, because there are too many. With data saver on, nothing is fetched early. It opens links when the mouse button goes down, and replaces only the main part of the page.
- **Orders.** Checkout runs in one transaction: it saves the order, empties the cart and lowers the simulated stock. Stock refills every day at midnight UTC.
- **3D viewer.** A WebAssembly module written in Blood, loaded only when the pointer or the keyboard reaches the 3D tab. The part's 3 KB model is fetched with the page. The 2D drawing stays in place until the first 3D frame is ready.
- **Looks.** Colors come from McMaster-Carr's stylesheet. Their typefaces are licensed, so your system's Helvetica or Arial stands in for the text, and a squeezed [Jost](https://indestructibletype.com/Jost.html) for the logo and menu.
- **There is an Easter egg.** Finding it on the site is more fun than reading about it. The site can't remember its own name, and it helps to be patient with it.

<details>
<summary>How the Easter egg works (spoilers)</summary>

Clicking the logo enough times opens `/kiosk`, a self-order screen in a fast-food restaurant. The restaurant is a 3D game you can walk around in.

- **The game** is `blood/diner`, compiled to WebAssembly and mounted as a blood-web island. For every frame it reads the input, moves everyone, and sends a list of drawing commands to WebGL2. It downloads only for someone about to reach the kiosk. The kiosk works without it, and a computer that draws too slowly never shows it.
- **The kiosk is ordinary HTML**, on top of the canvas and not in it. The game measures where the page's screen is, and puts the camera where a modelled kiosk fits around it. When you walk away, it works out for every frame where the modelled screen is, moves and shrinks the HTML to match with a CSS transform, and fades it into a picture of the same menu. Coming back does the reverse. The order card and the buttons in the game are HTML too, drawn by the island.
- **The room is made by code** when it opens: furniture, food, signs, sounds, and a map of the light on the floor. The shaders are GLSL. They draw the reflections by drawing the room a second time, upside down, under a half see-through floor.
- **The people and cars** are [free models](public/diner-models.license.txt) made by others. `scripts/models` packs them into a text file and a picture. A person is a mesh on 22 bones. The game blends recorded movements, adds sips and glances, and the graphics card bends the mesh.
- **`public/js/diner.js`** does what blood-web has no commands for: the depth buffer, locking the pointer, telling two thumbs apart, and loading the photos of the models.

</details>

The server, the pages, the database and both 3D modules are written in Blood. The exceptions are `public/nav.js`, `public/js/diner.js`, blood-web's own browser scripts, the styles and the shaders. TypeScript is only used for deployment and browser tests, and Python for making assets.

| Path | Contents |
| --- | --- |
| `blood/catalog` | Data generator, search, page views, CAD, drawings and preview images |
| `blood/server` | HTTP routes, database, accounts |
| `blood/ssg` | Builds the static pages |
| `blood/cad3d` | 3D viewer |
| `blood/diner` | The Easter egg. Spoilers inside |
| `blood/lettering` | Font outlines, for text in images |
| `blood/solid` | 3D geometry, shared by the viewer and the preview images |
| `alchemy.run.ts` | The whole deployment |
| `vendor` | [blood-web](https://github.com/anomalyco/blood-web), unmodified, from [before v4](docs/blood-issues-and-workarounds.md#why-blood-web-is-not-the-latest) |

[docs/blood-issues-and-workarounds.md](docs/blood-issues-and-workarounds.md) lists the problems we hit in Blood, blood-web and bsqlite. [docs/blood-web-issues.md](docs/blood-web-issues.md) has the ones worth filing on blood-web, each with a minimal example and its cause.

## Measurements

These are for spotting our own regressions, not for comparing with other sites. Taken on a developer laptop on December 29, 2026, so expect a small shared CPU to be slower. Times are server time, the median of seven requests, with caches bypassed where there is one.

| | |
| --- | ---: |
| Search `m6 bolt` | 0.43 ms |
| Filter a subcategory | 0.52 ms |
| Product page | 0.14 ms |
| STL file | 0.22 ms |
| Social preview image | 11 ms |
| Subcategory page 50 from the database (`?mode=db`) | 24 ms |
| Memory in use, and peak during the smoke test, in a 256 MB container | 82 MB, 99 MB |
| Database file | 75 MB |
| JavaScript on every page, gzipped | 8.5 KB |
| 3D viewer, only when opened, gzipped | 103 KB |
| Easter egg, only when found, gzipped | 1.2 MB |
