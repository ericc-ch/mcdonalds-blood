# Blood, blood-web and bsqlite: issues and workarounds

Problems met while building this project with Blood 0.0.25, blood-web at `49f7dca` and bsqlite from the Blood 0.0.25 tag, and what we did about each.

---

## 1. `blood-web` (`js/blood-gpu.js` & `pkg/web/gpu.blood`)

### 1.1 The WebGL2 context has no depth buffer
- **What happened**: `js/blood-gpu.js` creates its context with `{ antialias: false, depth: false }`, and the `BWGL` opcodes include no depth test or face culling. Drawing a 3D mesh in file order puts far triangles on top of near ones.
- **Workaround**: `blood/solid/mesh.blood` builds a BSP tree once per model and emits triangles back to front each frame. Sorting by triangle centre is simpler but wrong for long, thin triangles such as the sides of a screw. `mesh_tests.blood` compares the painted order with the true nearest surface from 60 angles.
- **Also**: with no antialiasing, the canvas is drawn at 2x or more and scaled down by the browser.
- **Upstream fix**: an opt-in `depth: true` context and a depth-test opcode.

### 1.2 The Blood packages and the JS runtime must come from the same commit
- **What happened**: `vendor/web` still defined `OP_CLONE_TEMPLATE = 29` after `js/blood-dom.min.js` had moved to `OP_DEF_SLOTS = 32` and `OP_SPAWN_SLOTS = 34`. The two share a binary format with no version check for this, so a mismatch only shows up in the browser.
- **Workaround**: `vendor/` and `public/js/` are copied together from one commit, recorded in `vendor/README.md`.

### 1.3 Island size and exports
- **What happened**: the 3D viewer is 201 KB of WASM (85 KB gzipped), plus 14.5 KB for `blood-dom` and 2.9 KB for `blood-gpu`. The linker also drops the `bw_*` exports unless `bw_root` refers to them.
- **Workaround**: `bw_root` calls every export behind a flag that is never passed. `nav.js` loads all three files, at the same time, only when the pointer or the keyboard reaches the 3D tab. Removing the island's element is enough to close it, because `blood-dom` watches the DOM.

### 1.4 `BLOOD_CPU=generic` makes WASM half as big again
- **What happened**: the Docker build sets `BLOOD_CPU=generic`, because Fly hosts differ. The setting also applies to `wasm32` builds, where it grew the viewer from 201 KB to 311 KB (85 KB to 115 KB gzipped). Builds outside Docker were fine, so only the live site had the big file.
- **Workaround**: `scripts/build.sh` unsets it for the viewer, and `bun run test:live` fails if the viewer grows past 100 KB gzipped. The smaller build uses WASM SIMD, which Chrome and Firefox have had since 2021 and Safari since 16.4.

### 1.5 Hashed file names stop at the static generator
- **What happened**: `web_build` can hash asset names, but only for the pages it writes itself. Most pages here come from the server, and `nav.js` loads the 3D viewer by address, so neither would know the hashed names.
- **Workaround**: `scripts/build.sh` makes one fingerprint of `public/` and the viewer. The generator gets it as an argument, the server reads it from `target/site/version`, and both write addresses such as `/nav.js?v=<version>`. `nav.js` takes the version from its own address. The server marks a file `immutable` only when the version in the address is the current one. Every swapped page fragment names its version too, so a tab from before a deploy loads the next page completely.
- **Cost**: a change to one file makes browsers fetch all of them again, about 120 KB with the viewer.

---

## 2. `bsqlite` (Embedded SQLite Engine)

### 2.1 Unsupported SQLite Pragmas and `DROP INDEX IF EXISTS`
- **What happened**: Running standard SQLite bulk-load tuning statements (`PRAGMA temp_store = MEMORY`, `PRAGMA synchronous = OFF`, `DROP INDEX IF EXISTS ...`) failed at runtime with `unsupported SQLite feature`.
- **Workaround**: Removed unsupported pragmas and restructured first-boot seeding in `blood/server/store.blood` to insert 1,000,000 SKUs in chunked 50,000-row transactions *before* executing `CREATE INDEX IF NOT EXISTS`. On a laptop, seeding takes about 6 seconds and a warm start about 0.5 seconds.

### 2.2 Multi-Facet Query Speed Across 1,000,000 Rows
- **What happened**: Running dynamic `GROUP BY` facet counts across 1M rows directly on disk for every keystroke/filter click takes tens to hundreds of milliseconds.
- **Workaround**: Kept `bsqlite` as the durable source of truth on disk (`skus`, `users`, `sessions`, `cart_items`, `orders`, `order_items`, `daily_sales`) while loading a compact Structure-of-Arrays (SoA) integer/bitmask filter index into RAM (about 82 MB for the whole process) on startup. A `?mode=db` mode still queries `bsqlite` directly for apples-to-apples benchmarking.

### 2.3 `date('now')` is a fixed date
- **What happened**: `date('now')` returned 15 December on 29 December. Until the program calls `Database.set_clock_wall_ns`, bsqlite uses a built-in constant as the current time, without any warning.
- **Workaround**: the server reads the system clock with `std.time.wall_ns()` and passes the day to the queries that need it.

---

## 3. Blood Compiler & Language (`v0.0.25`)

### 3.1 `region` Is a Reserved Keyword
- **What happened**: Declaring `pub region: str` on a struct failed to parse (`syntax_error: 'region' is a keyword; use r#region to name it`).
- **Workaround**: Renamed the struct field in `blood/catalog/warehouse.blood` to `zone`.

### 3.2 Unescaped `$` Inside String Literals Triggers String Interpolation
- **What happened**: AutoCAD R12 DXF headers require literal `$ACADVER` and `$INSUNITS` tokens. Writing `"$ACADVER"` failed compilation with `unbound_name: $ACADVER in a string interpolates ACADVER: write $$ for a literal $`.
- **Workaround**: Escaped all literal dollar signs as `$$` (`"$$ACADVER"`, `"$$INSUNITS"`, and `"$$150"` in currency copy).

### 3.3 Math/Trig Function Discovery (`std.f32` / `std.f64` vs `std.math`)
- **What happened**: Blood `0.0.25` does not have a `std.math` namespace; trig and float helpers live directly under `std.f32.*` and `std.f64.*` (`std.f64.sin`, `std.f64.cos`, `std.f64.sin_cos`, `std.f32.clamp`, `std.f32.max`, etc.).
- **Workaround**: look the functions up in `share/skill/std.sig` inside the Blood install. `blood/catalog/cad.blood` and `blood/cad3d` use `std.f64.sin_cos`.

### 3.4 Strict Ownership & `blood lint` Rules
- **`moved_read_param`**: Borrowed (`read`) `str` parameters cannot be moved directly into owned struct fields. Workaround: `.clone()` explicitly when constructing returned structs.
- **`unmarked_copy`**: Small all-Copy value structs (like `Vec3`) trigger a lint advice warning unless marked `@derive(Copy)`. Workaround: `@derive(Copy)` on `Vec3`.

### 3.5 Long `+` chains exceed the parser's nesting limit
- **What happened**: joining about 120 lines of GLSL with `+` failed with `syntax_error: nesting exceeds maximum resolve depth`.
- **Workaround**: use a `"""` block string. Its text must start on the line after the opening quotes, and the closing quotes need their own line. That puts `#version 300 es` first, as GLSL requires.

### 3.6 Integer overflow stops the whole process
- **What happened**: Blood checks arithmetic in release builds and traps on overflow, and a trap ends the server for everyone. `GET /s?page=4294967295` did it, as did viewing a cart with a quantity of 4294967295.
- **Workaround**: clamp numbers where requests are parsed (`MAX_PAGE`, `MAX_LINE_QTY`) and add up money in `u64`. `scripts/smoke.sh` covers both cases.

### 3.7 A closure that reads one field blocks a mutable borrow of another
- **What happened**: `render_page(mut h.gzip_scratch, .., { v => draw(h.idx, v) })` is refused with `call_aliases`, because the closure borrows all of `h`.
- **Workaround**: render to a string first, then pass the scratch buffer to `html_response` in a second call.

### 3.8 No type aliases
- **What happened**: `type Host = web.IslandHost<State, Msg>` is refused, because `type` only declares refined types.
- **Workaround**: write the full type each time.

### 3.9 Two patterns must name the same parameter alike
- **What happened**: routing `/og/c/{file}` next to `/og/c/{cat}/{sub}` compiles, then stops the server at startup with a route conflict.
- **Workaround**: use the same name in the same position (`{cat}`).

### 3.10 The `svg` package draws no text
- **What happened**: `svg.render` ignores `<text>`, and link previews need PNG images with a title on them.
- **Workaround**: `scripts/gen_glyphs.py` turns a font into outlines once, and `blood/catalog/og.blood` draws text as paths. `image.png_encode` does the rest.

### 3.11 A new dependency needs `blood pkg lock`
- **What happened**: after adding a `Dep`, both `blood pkg fetch` and `blood check` stop with `the dep has no locked entry`.
- **Workaround**: run `blood pkg lock` and commit `package.lock`.

### 3.12 `std.url.push_query` adds no `?` or `&`
- **What happened**: it appends only `key=value`, so filter links became `/c/fasteners/socket-head-screwsmat=Brass`. Every filter, sort and page link led to a 404.
- **Workaround**: use `std.url.push_with_query`, which adds the separator. `add_param` in `blood/catalog/views.blood` wraps it.

---

## 4. Building and deploying

### 4.1 CPU target
- **What happened**: native builds can use instructions of the build machine, which crash with `SIGILL` on older hosts.
- **Workaround**: `BLOOD_CPU=generic` in the `Dockerfile`.

### 4.2 Dependencies need an explicit fetch
- **What happened**: on a clean checkout `blood build` stops with `official dependency bsqlite is not cached`.
- **Workaround**: `scripts/build.sh` runs `blood pkg fetch` first. The image also copies `package.lock`, which used to be left out, and installs the matching Blood release instead of the latest.

### 4.3 WASM needs `wasm-ld`
- **What happened**: `--target wasm32-unknown-unknown` fails with `could not start wasm-ld` when only `clang` is installed.
- **Workaround**: install `lld`. The Nix dev shell and the `Dockerfile` both include it.

### 4.4 Seeding is too slow for a small Fly machine
- **What happened**: generating the database takes about 6 seconds of full CPU on a laptop. A new shared Fly CPU gets 5 seconds of burst and then runs at 1/16 of a core.
- **Workaround**: `scripts/seed.sh` creates the database while the image is built, and `scripts/entrypoint.sh` copies it to an empty volume.

### 4.5 The HTTP server accepts only 32 request headers by default
- **What happened**: on the live site, stylesheets, scripts and images failed with `431 Request Header Fields Too Large`, while the same requests worked with `curl` and on localhost. A browser sends up to 20 headers, and Cloudflare and Fly add about a dozen.
- **Workaround**: `serve_loop` sets `max_headers` to 100. The smoke test sends 60 headers.

### 4.6 Fly's remote builders are unreliable for this project
- **What happened**: compiling the server prints nothing for over two minutes there, and Alchemy cancels a build that is silent for two. Other builds hung before the first step or were interrupted.
- **Workaround**: `alchemy.run.ts` sets `build: { remote: false }`, so the image is built on the computer that deploys.

### 4.7 Capability grants belong to the workspace
- **What happened**: `http` and `tls` need grants for the packages they depend on, and those are only read from `workspace.blood`.
- **Workaround**: keep the grants there, and copy that file into the image.
