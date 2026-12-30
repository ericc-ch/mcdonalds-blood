# Blood, blood-web and bsqlite: issues and workarounds

Problems met while building this project with Blood, blood-web at `49f7dca` and bsqlite, and what we did about each. None of them are filed upstream yet. [blood-web-issues.md](blood-web-issues.md) has the ones worth filing on blood-web, each with a minimal example and its cause.

We started on Blood 0.0.25 and moved to 0.0.28 on December 30, 2026. Our code needed no changes, only `source: .Blood` in every `Grant` and `.Random` for bsqlite. That day we ran 2.1, 2.3, 3.1 to 3.3, 3.5, 3.7 to 3.9, 3.11, 3.12, 3.14, 3.15 and 4.2 again on 0.0.28, and looked up 3.10 and 4.5 in its source. Two are fixed: 3.9 and 4.2. The others behave as described. The rest of the list was last checked on 0.0.25, or not at all since we wrote it (2.2, 4.1, 4.3, 4.4 and 4.6).

## Why blood-web is not the latest

On December 29 and 30, 2026 blood-web was rewritten as v4. We stay on the version before it, because v4 (`7455e0e`) has no replacement for these, and our 3D modules need them all, most of them for the restaurant:

| We use | In v4 |
| --- | --- |
| `cmds.raf`, one message per frame | Nothing. [#70](https://github.com/anomalyco/blood-web/pull/70), still open, adds `App.tick`, but its `Frame` has no GPU commands |
| `observe_resize`, `measure`, `subscribe("scroll")` | Nothing |
| `v.hook` and `cmds.port`, for the mouse, thumbs and photos | Nothing |
| `match_media` for reduced motion | Only `Env.motion`, when the island opens |
| `set_attr_sel`, `set_style_sel`, to move the page's own screen | Nothing |
| `HostEvent.GpuContextLost` | Nothing |
| `pointer_id` and `pointer_capture_sel`, for dragging a part | `PointerEvent` has a button and a position |

Moving only the pages does not work either: both versions are a package called `web`, and Blood refuses two of the same name in one workspace.

What v4 would bring: a table of 60 parts rendered in 58 µs instead of 78 µs, with the same bytes, and fetches that return bytes (1.10). `blood-gpu.js` and `blood-audio.js` are the same files as before, so the GPU entries in section 1 are all still there. [#46](https://github.com/anomalyco/blood-web/pull/46) would add a depth buffer (1.1).

Sections 1 to 4 go by where the problem is. Section 5 collects the paper cuts: small things that each cost a few minutes.

---

## 1. `blood-web` (`js/blood-gpu.js` & `pkg/web/gpu.blood`)

### 1.1 The WebGL2 context has no depth buffer
- **What happened**: `js/blood-gpu.js` creates its context with `{ antialias: false, depth: false }`, and the `BWGL` opcodes include no depth test or face culling. Drawing a 3D mesh in file order puts far triangles on top of near ones.
- **Workaround**: `blood/solid/mesh.blood` builds a BSP tree once per model and emits triangles back to front each frame. Sorting by triangle centre is simpler but wrong for long, thin triangles such as the sides of a screw. `mesh_tests.blood` compares the painted order with the true nearest surface from 60 angles.
- **Also**: with no antialiasing, the canvas is drawn at 2x or more and scaled down by the browser.
- **Second workaround**: a room full of moving people cannot be sorted like that. `public/js/diner.js` asks the canvas for a WebGL2 context with a depth buffer and antialiasing before `blood-gpu` does. A canvas has only one context, so `blood-gpu` gets that one, whatever options it passes. The script also turns the depth test on, wraps `gl.clear` so that it clears depth, and does so again after a lost context. This relies on how `blood-gpu` works today.
- **Upstream fix**: an opt-in `depth: true` context and a depth-test opcode.

### 1.2 The Blood packages and the JS runtime must come from the same commit
- **What happened**: `vendor/web` still defined `OP_CLONE_TEMPLATE = 29` after `js/blood-dom.min.js` had moved to `OP_DEF_SLOTS = 32` and `OP_SPAWN_SLOTS = 34`. The two share a binary format whose version number stayed at 1, so a mismatch only shows up in the browser, as `blood-dom: unknown op`.
- **Workaround**: `vendor/` and `public/js/` are copied together from one commit, recorded in `vendor/README.md`.

### 1.3 Island size
- **What happened**: the 3D viewer is 201 KB of WASM (85 KB gzipped), plus 14.5 KB for `blood-dom` and 2.9 KB for `blood-gpu`.
- **Workaround**: `nav.js` loads all three files, at the same time, only when the pointer or the keyboard reaches the 3D tab. Removing the island's element is enough to close it, because `blood-dom` watches the DOM.

### 1.4 `BLOOD_CPU=generic` makes WASM half as big again
- **What happened**: the Docker build sets `BLOOD_CPU=generic`, because Fly hosts differ. The setting also applies to `wasm32` builds, where it grew the viewer from 201 KB to 311 KB (85 KB to 115 KB gzipped). Builds outside Docker were fine, so only the live site had the big file.
- **Workaround**: `scripts/build.sh` unsets it for the viewer, and `bun run test:live` fails if the viewer grows past 100 KB gzipped. The smaller build uses WASM SIMD, which Chrome and Firefox have had since 2021 and Safari since 16.4.

### 1.5 Hashed file names stop at the static generator
- **What happened**: `web_build` hashes asset names for the pages it writes itself, and lists them in `build-manifest.json`. Most pages here come from the server, and `nav.js` loads the 3D viewer by address, so both would have to read that file.
- **Workaround**: `scripts/build.sh` makes one fingerprint of `public/` and the viewer. The generator gets it as an argument, the server reads it from `target/site/version`, and both write addresses such as `/nav.js?v=<version>`. `nav.js` takes the version from its own address. The server marks a file `immutable` only when the version in the address is the current one. Every swapped page fragment names its version too, so a tab from before a deploy loads the next page completely.
- **Cost**: a change to one file makes browsers fetch all of them again, about 120 KB with the viewer.

### 1.6 Raw WebGL2 commands, and nothing above them
- **What happened**: `GpuBuf` covers shaders, vertex buffers, instancing, textures and framebuffers. There is no mesh, camera, material or light, and `pkg/gpu` and `pkg/shader` in Blood have no browser backend. The `math` package is good and has all the matrices.
- **Workaround**: `blood/diner` brings its own modelling kit (`mesh.blood`), light map (`light.blood`) and shaders.

### 1.7 What the GPU commands leave out
- No depth-write mask or face culling. Glass is simply drawn last.
- No index buffers, so every triangle carries three full vertices: 18.0 MB for the restaurant, its people and cars, where 9.1 MB would do.
- No mipmaps, so small text shimmers. The fragment shader averages nine samples instead.
- Textures come from bytes in WASM memory, not from an image address, and partial updates always start at (0, 0). The photos of the restaurant's people would be 20 MB that way instead of a 0.4 MB WebP. So `public/js/diner.js` loads them, on a texture unit that `blood-gpu` does not use.
- No help for skeletons: `models.blood` poses the bones and sends them to the shader with `uniform_4fv`, which works well.
- Vertex attributes are never switched off. Once a buffer is deleted or replaced, every draw fails until its attribute is bound again. Both layouts in `blood/diner` have the same four attributes, and no buffer is deleted.
- Uploading a texture replaces the one bound to the unit used last. `blood/diner` binds its textures again on every frame.
- After a shader fails to compile, draws go on with the previous program. The error is only in the console.
- If WebGL2 or the `blood-gpu` script is missing, the commands do nothing and the island isn't told. `nav.js` checks for WebGL2 itself.
- The full-screen pass writes a depth of 0.5, which gets in the way once there is a depth buffer.

### 1.8 No pointer lock or mouse movement
- **What happened**: `PointerEvent` has positions and a `pointer_id`, but no `movementX`, and there is no command to lock the pointer. A first-person view needs both.
- **Workaround**: a hook. `v.hook("diner")` hands the canvas to `public/js/diner.js`, which sends messages such as `look` and `stick` to the island. Hooks work well for this and are the only way for page scripts to send an island a message.

### 1.9 A hook has to be registered before the island mounts
- **What happened**: a hook loaded with `data-bw-hook-src` arrives after the first drawing commands, which is too late to choose the context in 1.1.
- **Workaround**: `nav.js` loads the hook's script first, and adds the island to the page once everything is there.

### 1.10 `fetch` returns text only
- **What happened**: the reply is a `str`, so models, pictures and sound files cannot be loaded as they are.
- **Workaround**: the part viewer's model is a text format. The restaurant loads an SVG and makes its own signs, sounds and furniture when it opens, which takes about a second. Its people and cars come as base64, which is a third larger, or a fifth once compressed, and WASM has to decode it.

### 1.11 An island cannot tell how long a frame takes to draw
- **What happened**: the room should not show itself on a computer without a graphics card. But browsers do not wait for frames of a hidden canvas, so `dt_ms` looks perfect at 1 frame per second. `failIfMajorPerformanceCaveat` does not help, because Chrome gives out a software context anyway.
- **Workaround**: until the room is visible, `public/js/diner.js` reads back one pixel per frame, which makes the browser wait. The island times six frames that way and gives up if they are slow.

---

## 2. `bsqlite` (Embedded SQLite Engine)

### 2.1 `PRAGMA temp_store = MEMORY` is not supported
- **What happened**: it fails at runtime with `Error.Unsupported`. `PRAGMA synchronous = OFF` and `DROP INDEX IF EXISTS` work, although this list used to say otherwise.
- **Workaround**: leave it out. First-boot seeding in `blood/server/store.blood` inserts 1,000,000 SKUs in chunked 50,000-row transactions before it creates the indexes. On a laptop, seeding takes about 6 seconds and a warm start about 0.5 seconds.

### 2.2 Multi-Facet Query Speed Across 1,000,000 Rows
- **What happened**: Running dynamic `GROUP BY` facet counts across 1M rows directly on disk for every keystroke/filter click takes tens to hundreds of milliseconds.
- **Workaround**: Kept `bsqlite` as the durable source of truth on disk (`skus`, `users`, `sessions`, `cart_items`, `orders`, `order_items`, `daily_sales`) while loading a compact Structure-of-Arrays (SoA) integer/bitmask filter index into RAM (about 82 MB for the whole process) on startup. A `?mode=db` mode still queries `bsqlite` directly for apples-to-apples benchmarking.

### 2.3 `date('now')` is a fixed date
- **What happened**: `date('now')` returned 15 December on 29 December. Until the program calls `Database.set_clock_wall_ns`, bsqlite uses a built-in constant as the current time, without any warning.
- **Workaround**: the server reads the system clock with `std.time.wall_ns()` and passes the day to the queries that need it.

---

## 3. Blood Compiler & Language

### 3.1 `region` Is a Reserved Keyword
- **What happened**: Declaring `pub region: str` on a struct failed to parse (`syntax_error: 'region' is a keyword; use r#region to name it`).
- **Workaround**: Renamed the struct field in `blood/catalog/warehouse.blood` to `zone`.

### 3.2 Unescaped `$` Inside String Literals Triggers String Interpolation
- **What happened**: AutoCAD R12 DXF headers require literal `$ACADVER` and `$INSUNITS` tokens. Writing `"$ACADVER"` failed compilation with `unbound_name: $ACADVER in a string interpolates ACADVER: write $$ for a literal $`.
- **Workaround**: Escaped all literal dollar signs as `$$` (`"$$ACADVER"`, `"$$INSUNITS"`, and `"$$150"` in currency copy).

### 3.3 Math/Trig Function Discovery (`std.f32` / `std.f64` vs `std.math`)
- **What happened**: Blood does not have a `std.math` namespace; trig and float helpers live directly under `std.f32.*` and `std.f64.*` (`std.f64.sin`, `std.f64.cos`, `std.f64.sin_cos`, `std.f32.clamp`, `std.f32.max`, etc.).
- **Workaround**: look the functions up in `share/skill/std.sig` inside the Blood install. `blood/catalog/cad.blood` and `blood/cad3d` use `std.f64.sin_cos`.

### 3.4 Strict Ownership & `blood lint` Rules
- **`moved_read_param`**: Borrowed (`read`) `str` parameters cannot be moved directly into owned struct fields. Workaround: `.clone()` explicitly when constructing returned structs.
- **`unmarked_copy`**: Small all-Copy value structs (like `Vec3`) trigger a lint advice warning unless marked `@derive(Copy)`. Workaround: `@derive(Copy)` on `Vec3`.
- **`large_copy_struct`**: the opposite advice above 64 bytes. A model with its position and color is 68 bytes, so it cannot be `Copy`.
- **`swappable_str_params`**: more than three `str` parameters in a row are reported. Small structs with named fields are the way out, as in `KioskAdd`.
- **`silent_catch`**: `catch { _ => … }` is reported even where every failure is handled alike. Naming each variant satisfies it.
- **`needless_clone`** and **`shadowed_param`** were useful as they are.
- Without a path, `blood lint` also checks `vendor/`, which we do not change. We run `blood lint blood/`.

### 3.5 `+` does not join strings
- **What happened**: `"a" + "b"` is refused: `str has no +`. Our 120 lines of GLSL joined that way stopped even earlier, with `nesting exceeds maximum resolve depth`, which hid the real reason.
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

### 3.9 Two patterns must name the same parameter alike (fixed)
- **What happened**: routing `/og/c/{file}` next to `/og/c/{cat}/{sub}` compiles, then stops the server at startup with a route conflict.
- **Workaround**: none needed since 0.0.26. Before, use the same name in the same position (`{cat}`).

### 3.10 The `svg` package draws no text
- **What happened**: `svg.render` ignores `<text>`, and link previews need PNG images with a title on them.
- **Workaround**: `scripts/gen_glyphs.py` turns a font into outlines once, and `blood/lettering` draws text as paths. `image.png_encode` does the rest.

### 3.11 A new dependency needs `blood pkg lock`
- **What happened**: after adding a `Dep`, both `blood pkg fetch` and `blood check` stop with `the dep has no locked entry`.
- **Workaround**: run `blood pkg lock` and commit `package.lock`.

### 3.12 A catch-all arm over several error types cannot read the error
- **What happened**: when a call can fail with two different error types, `_ => …` works, but `e => …` stops with `type_mismatch` as soon as it uses `e`, even to print it.
- **Workaround**: one arm per type, or a function that turns them into one type first. The arms must also name the type (`svg.Error.InvalidDimension`): `.InvalidDimension` is refused with `unsupported_pattern`.

### 3.13 `blood check` and `blood lint` failed when run at the same time
- **What happened**: they share a store on disk, and the second one failed. We could not make it happen again on December 29, 2026.
- **Workaround**: run them one after the other.

### 3.14 There is no formatter
- **What happened**: `blood fmt` answers `formatting is not implemented yet`.
- **Workaround**: format by hand.

### 3.15 `std.url.push_query` adds no `?` or `&`
- **What happened**: it appends only `key=value`, so filter links became `/c/fasteners/socket-head-screwsmat=Brass`. Every filter, sort and page link led to a 404.
- **Workaround**: use `std.url.push_with_query`, which adds the separator. `add_param` in `blood/catalog/views.blood` wraps it.

---

## 4. Building and deploying

### 4.1 CPU target
- **What happened**: native builds can use instructions of the build machine, which crash with `SIGILL` on older hosts.
- **Workaround**: `BLOOD_CPU=generic` in the `Dockerfile`.

### 4.2 Dependencies need an explicit fetch (fixed)
- **What happened**: on a clean checkout `blood build` stops with `official dependency bsqlite is not cached`.
- **Now**: since 0.0.26 `blood build` and `blood check` download what `package.lock` names. The `Dockerfile` still runs `blood pkg fetch` as a step of its own, so that Docker keeps the packages between builds. The image also copies `package.lock`, which used to be left out, and installs the matching Blood release instead of the latest.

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

### 4.8 Serving a folder of files
- **What happened**: this list used to say that no helper does it. `http.serve_file` does, and did in 0.0.25.
- **What we do**: the server loads its files at startup instead. That keeps them compressed in memory, and lets it mark a file `immutable` only under its current address (1.5).

---

## 5. Paper cuts

Names we guessed wrong, and what they are:

| We wrote | Blood has |
| --- | --- |
| `std.text.words` | `std.text.words_views` |
| `Date.from_days` | `std.time.civil_from_days` |
| `std.math.min` | `std.num.min` for integers, `std.f32.min` and `std.f64.min` for floats |
| `std.f32.rem(a, b)` | `a % b`, and `std.f32.fract(a)` for the part after the point |
| `std.Vec.filled(value, n)` | `std.Vec.filled(n, value)` |
| `s.slice(a, b)` | `s[a..b]`, plus `.clone()` to keep it |
| `panic("…")`, `println("…")` | `dbg(value)` in tests. Printing needs `std.sys.Stdio` handed down from `main` |

Things that surprised us:

- `std.text.find`, `std.text.split_once` and `Vec.pop` fail with `std.NotFound` instead of returning an `Option`. `split_once` returns a struct, `Pair { before, after }`, not a tuple.
- Borrowing has no sign: `f(x)`, not `f(&x)`. Closures are `{ x => … }`, and `fn (x) …` is refused.
- Numbers in a tuple that comes out of an `if` need a type: `let (x, z): (f32, f32) = if …`.
- A failed `assert` in a loop says which line, but not which round. Collect what is wrong in a string and `dbg` it.
- blood-web has no helper for a `<link>` element, so the kiosk's stylesheet is written with `v.el("link")`.
- `math` and `svg` come with Blood, but each is a separate dependency with its own line in `package.lock`.
