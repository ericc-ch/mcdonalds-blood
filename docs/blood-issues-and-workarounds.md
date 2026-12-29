# Blood, `blood-web`, and `bsqlite` — Experimental Issues & Workarounds

Blood (`v0.0.25`), `blood-web`, and `bsqlite` are actively evolving experimental tools. Every item below is a real issue encountered while building **McMaster-Blood** (1,000,000-SKU server + static SSG + lazy-loaded WebGL2 WASM32 3D CAD island), along with the exact workaround applied.

---

## 1. `blood-web` (`js/blood-gpu.js` & `pkg/web/gpu.blood`)

### 1.1 WebGL2 Context Disables Depth Testing (`depth: false`, No Depth Opcodes)
- **What happened**: Reviewing upstream `anomalyco/blood-web/js/blood-gpu.js` revealed:
  - `CONTEXT_OPTS = { antialias: false, depth: false, premultipliedAlpha: true }`
  - `OP_CLEAR` only calls `gl.clear(gl.COLOR_BUFFER_BIT)` (no `gl.DEPTH_BUFFER_BIT`)
  - The `BWGL` v1 opcode table has no `DEPTH_TEST` or `CULL_FACE` opcodes.
- **Impact**: Rendering arbitrary 3D triangle meshes with `GpuBuf.draw_arrays` causes overlapping faces / Z-sorting glitches unless you CPU-sort every triangle back-to-front every frame.
- **Workaround**: Used `blood-web`'s built-in `GpuBuf.create_frag_program` + `GpuBuf.draw_fullscreen()` (zero modifications to `blood-gpu.min.js`) to run an analytical GLSL ES 3.00 SDF raymarcher in `blood/cad3d/shader.blood`. Raymarching needs no WebGL depth buffer, gives anti-aliased edges even with `antialias: false`, and renders helical threads, recessed hex sockets, bearing balls, T-slot extrusions, and section cutaways at 60 fps.

### 1.2 `BWOP` Binary Opcode Drift Between Vendored `vendor/web` and Upstream `blood-dom.min.js`
- **What happened**: The initial `vendor/web/op.blood` defined `OP_CLONE_TEMPLATE = 29`, whereas upstream `blood-web`'s `js/blood-dom.min.js` migrated to `OP_DEF_SLOTS = 32` / `OP_SPAWN_SLOTS = 34` and added `slots.blood` / `slot_list.blood`.
- **Impact**: Mixing an older `vendor/web` WASM island with a newer `blood-dom.min.js` risks `unknown BWOP` runtime mismatches.
- **Workaround**: Synced `vendor/web` and `vendor/web_build` directly from upstream `anomalyco/blood-web` alongside the exact matching `js/blood-dom.min.js` and `js/blood-gpu.min.js`.

### 1.3 WASM32 Island Cold-Load Size & `bw_root` Export Anchoring
- **What happened**: Compiling a `blood-web` island via `blood build cad3d.root --emit cdylib --target wasm32-unknown-unknown --opt z` produces ~125–160 KB raw (~50 KB gzipped) plus `blood-dom.min.js` (~14.5 KB gzipped) and `blood-gpu.min.js` (~2.9 KB gzipped). Additionally, LLVM dead-code-eliminates island exports unless `@export("bw_root")` calls through `bw_open`, `bw_mount`, `bw_event`, `bw_notify`, `bw_flush`, and `bw_close`.
- **Workaround**:
  - Kept the standard `blood-web` `@export("bw_root")` anchor in `blood/cad3d/main.blood`.
  - Deferred loading `blood-gpu.min.js`, `blood-dom.min.js`, and `/cad3d.wasm` until the user explicitly clicks the **3D Interactive (WebGL2)** tab on a product page—keeping cold-load transfer at **0 bytes** for the 3D stack.
  - Because `blood-dom.min.js` watches the DOM via `MutationObserver`, switching back to the 2D tab or navigating via `X-Partial` removes the `[data-bw-island]` node and automatically triggers `bw_close` to clean up WASM memory and RAF timers.

---

## 2. `bsqlite` (Embedded SQLite Engine)

### 2.1 Unsupported SQLite Pragmas and `DROP INDEX IF EXISTS`
- **What happened**: Running standard SQLite bulk-load tuning statements (`PRAGMA temp_store = MEMORY`, `PRAGMA synchronous = OFF`, `DROP INDEX IF EXISTS ...`) failed at runtime with `unsupported SQLite feature`.
- **Workaround**: Removed unsupported pragmas and restructured first-boot seeding in `blood/server/store.blood` to insert 1,000,000 SKUs in chunked 50,000-row transactions *before* executing `CREATE INDEX IF NOT EXISTS`. Cold seeding completes in ~11 seconds (`71.4 MB` DB file) and warm restarts reload in ~1.3 seconds.

### 2.2 Multi-Facet Query Speed Across 1,000,000 Rows
- **What happened**: Running dynamic `GROUP BY` facet counts across 1M rows directly on disk for every keystroke/filter click takes tens to hundreds of milliseconds.
- **Workaround**: Kept `bsqlite` as the durable source of truth on disk (`skus`, `users`, `sessions`, `cart_items`, `orders`, `order_items`, `inventory_deltas`) while loading a compact Structure-of-Arrays (SoA) integer/bitmask filter index into RAM (~88 MB RSS total) on startup. A `?mode=db` mode still queries `bsqlite` directly for apples-to-apples benchmarking.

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
- **Workaround**: Checked `$HOME/.blood/default/share/skill/std.sig` directly. For `blood/catalog/cad.blood` (fixed 16-segment cylinders & 6-segment hexes), kept zero-overhead precomputed lookup tables; used `std.f32.clamp`/`max` in `blood/cad3d/main.blood`.

### 3.4 Strict Ownership & `blood lint` Rules
- **`moved_read_param`**: Borrowed (`read`) `str` parameters cannot be moved directly into owned struct fields. Workaround: `.clone()` explicitly when constructing returned structs.
- **`unmarked_copy`**: Small all-Copy value structs (like `Vec3`) trigger a lint advice warning unless marked `@derive(Copy)`. Workaround: added `@derive(Copy)` on `Vec3` and `CadMsg`.
- **Zero-warning policy**: Maintained `blood check && blood lint blood/` at `ok: 0 lint findings` across all workspace members (`catalog`, `cad3d`, `ssg`, `server`).

### 3.5 Parser Nesting Depth Limit on Long Chained `+` String Concatenation
- **What happened**: Concatenating ~120 lines of GLSL with `"..." + "..." + ...` in `blood/cad3d/shader.blood` triggered `syntax_error: nesting exceeds maximum resolve depth`. Also, ASCII string lowercasing is named `std.text.ascii_lower_str` (not `to_ascii_lowercase`).
- **Workaround**: Used Blood's native triple-quoted multiline string literal (`"""..."""`, matching `blood-web`'s `req_gpu_shaders.blood`), which eliminates AST nesting and keeps GLSL shaders clean.

---

## 4. Packaging & Deployment (Docker / Fly.io)

### 4.1 Native CPU Target Portability (`BLOOD_CPU=generic`)
- **What happened**: Native builds can emit host-specific SIMD instructions that trap (`SIGILL`) on older cloud hypervisor CPUs.
- **Workaround**: Set `ENV BLOOD_CPU=generic` and `ENV BLOOD_CC=clang` in `/Dockerfile`.

### 4.2 Workspace Manifest & Capability Grants
- **What happened**: Multi-package Blood workspaces require `workspace.blood` (not just a single `package.blood`) and explicit `grants` (`http`/`tls`/`schedule`) at the workspace root.
- **Workaround**: Updated `/Dockerfile` to copy `workspace.blood` alongside `blood/`, `vendor/`, and `public/`, and kept all runtime capability grants explicit in `/workspace.blood`.
