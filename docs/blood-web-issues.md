# Issues ready to file on blood-web

Ten issues for [anomalyco/blood-web](https://github.com/anomalyco/blood-web), four bugs and six missing features. **None of them are filed yet.** Each section can be copied into a new issue as it is, with its heading as the title.

They come from [our list of problems and workarounds](blood-issues-and-workarounds.md). On December 29, 2026 every blood-web entry there was checked again. For this document:

- All tests ran against an unmodified clone of blood-web at `49f7dca`, the latest commit on `dev`.
- The code in each section is what was compiled and run. The results are from those runs.
- For issues 1 to 4, 6 and 9 the cause was tested too: with only the suspected lines changed in a copy of `blood-gpu.js`, the result became the expected one. Issue 4 has two causes, and only the first was tested this way.
- Issues and pull requests on blood-web were searched for duplicates, open and closed. Related ones are mentioned.
- The API names under "Expected" are suggestions.

**These need another look before filing.** On December 30, 2026 `dev` moved to v4 (`7455e0e`), a rewrite with other names. We have not run the examples on it. From its source: `blood-gpu.js` did not change by a byte, so 1, 2, 3, 6, 8, 9 and 10 should still apply. 4 and 7 got wider, because v4 also has no event for a lost context and no hooks. 5 is fixed: `Response.body` is bytes.

| # | Issue | Kind | Our workaround |
| ---: | --- | --- | --- |
| 1 | [`delete_buffer` leaves its vertex attribute enabled, so the next draw fails](#1-delete_buffer-leaves-its-vertex-attribute-enabled-so-the-next-draw-fails) | Bug | All our vertex layouts use the same four attributes, and no buffer is deleted |
| 2 | [Creating or updating a texture replaces the one bound to the active unit](#2-creating-or-updating-a-texture-replaces-the-one-bound-to-the-active-unit) | Bug | Every texture is bound again on every frame, after any upload |
| 3 | [After a shader fails to compile, draws go on with the previous program](#3-after-a-shader-fails-to-compile-draws-go-on-with-the-previous-program) | Bug | None needed so far |
| 4 | [An island isn't told when its GPU commands can't be drawn](#4-an-island-isnt-told-when-its-gpu-commands-cant-be-drawn) | Bug | `nav.js` loads `blood-gpu` first and checks for WebGL2 itself |
| 5 | [`Cmds.fetch` can't load binary files](#5-cmdsfetch-cant-load-binary-files) | Feature | Text and base64 files |
| 6 | [The WebGL2 adapter has no depth test, so 3D scenes draw in the wrong order](#6-the-webgl2-adapter-has-no-depth-test-so-3d-scenes-draw-in-the-wrong-order) | Feature | A BSP tree in the part viewer, a script that prepares the context in the restaurant |
| 7 | [No relative pointer movement or pointer lock](#7-no-relative-pointer-movement-or-pointer-lock) | Feature | A hook that sends the movement through a port |
| 8 | [No index buffers, and vertex attributes can only be floats](#8-no-index-buffers-and-vertex-attributes-can-only-be-floats) | Feature | Repeated vertices |
| 9 | [No mipmaps, so textures flicker and lose detail when drawn small](#9-no-mipmaps-so-textures-flicker-and-lose-detail-when-drawn-small) | Feature | Nine samples in the fragment shader |
| 10 | [Load a texture from an image URL](#10-load-a-texture-from-an-image-url) | Feature | A hook that uploads the picture to a separate texture unit |

The last section lists [what we left out, and why](#not-worth-filing-here).

---

## 1. `delete_buffer` leaves its vertex attribute enabled, so the next draw fails

`bind_attrib` enables a vertex attribute, and nothing ever disables it. When the buffer behind it is deleted or replaced, WebGL refuses every later draw until that attribute location is bound again, even if the current shader doesn't use it. The draw is skipped and the island isn't told.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Reproduction

The first shader uses two attributes, the second only one. The colors are deleted once they are no longer needed.

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(_s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
}

priv fn floats(vals: [f32]) -> Vec<u8> {
    let out = std.bytes.Bytes.new()
    for i in 0u64..vals.len() { out.push_u32_le(std.f32.to_bits(vals[i])) }
    std.bytes.Bytes.into_vec(move out)
}

const VERT_COLOR: str = """
#version 300 es
layout(location=0) in vec2 p;
layout(location=1) in vec3 c;
out vec3 v;
void main() { gl_Position = vec4(p, 0.0, 1.0); v = c; }
"""
const FRAG_COLOR: str = """
#version 300 es
precision mediump float;
in vec3 v;
out vec4 o;
void main() { o = vec4(v, 1.0); }
"""
const VERT_PLAIN: str = """
#version 300 es
layout(location=0) in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
"""
const FRAG_GREEN: str = """
#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0, 1.0, 0.0, 1.0); }
"""

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.create_program(1u32, VERT_COLOR, FRAG_COLOR)
    g.create_program(2u32, VERT_PLAIN, FRAG_GREEN)
    g.create_buffer(1u32, floats([-1.0, -1.0, 3.0, -1.0, -1.0, 3.0]).view_of(), false)
    g.create_buffer(2u32, floats([1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0]).view_of(), false)
    // A red triangle with two attributes. Its colors are not needed afterwards.
    g.use_program(1u32)
    g.bind_attrib(1u32, 0u32, 2u32, 8u32, 0u32)
    g.bind_attrib(2u32, 1u32, 3u32, 12u32, 0u32)
    g.draw_arrays(web.GPU_TRIANGLES, 0u32, 3u32)
    g.delete_buffer(2u32)
    // A green triangle with one attribute.
    g.clear_color(0.0, 0.0, 0.0, 1.0)
    g.use_program(2u32)
    g.bind_attrib(1u32, 0u32, 2u32, 8u32, 0u32)
    g.draw_arrays(web.GPU_TRIANGLES, 0u32, 3u32)
    c.gpu_bytes("#c", g.to_vec().view_of())
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Center pixel | `gl.getError()` |
| --- | --- | --- |
| Expected | green | `NO_ERROR` |
| Actual | black | `INVALID_OPERATION` |

The console says `WebGL: INVALID_OPERATION: drawArrays: no buffer is bound to enabled attribute`.

Calling `create_buffer` again with an id that is already bound fails the same way, because it deletes the old buffer.

### Cause

[`blood-gpu.js:385-404`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L385-L404) calls `enableVertexAttribArray` on the default vertex array. `disableVertexAttribArray` is not called anywhere in the file. [`blood-gpu.js:427-430`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L427-L430) and [`blood-gpu.js:248`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L248) then delete the buffer, which unbinds it from the attribute but leaves the attribute enabled.

I checked this by disabling, before each `deleteBuffer`, the attributes that read from that buffer. Both cases then draw green with no error.

### Expected

Deleting or replacing a buffer disables the attributes that still point to it. The adapter could keep the buffer id for each location, so that it doesn't have to ask WebGL.

---

## 2. Creating or updating a texture replaces the one bound to the active unit

`create_texture_rgba`, `update_texture_rgba` and `create_texture_3d_r8` bind their texture to whichever unit was used last, and leave it there. A texture bound earlier with `bind_texture` is silently replaced, and the next draw samples the wrong one.

You notice this when textures are bound once at setup and others are uploaded later, such as a light map on unit 1 and a picture that arrives after the first frame.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Reproduction

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(_s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
}

const FRAG: str = """
#version 300 es
precision mediump float;
uniform sampler2D tex;
in vec2 v_uv;
out vec4 o;
void main() { o = texture(tex, v_uv); }
"""

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    let red: [u8; 4] = [255u8, 0u8, 0u8, 255u8]
    let blue: [u8; 4] = [0u8, 0u8, 255u8, 255u8]
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.create_frag_program(1u32, FRAG)
    g.use_program(1u32)
    g.create_texture_rgba(1u32, 1u32, 1u32, red, false, false)
    g.bind_texture(0u32, 1u32, "tex")
    // Uploading another texture should not change what unit 0 has bound.
    g.create_texture_rgba(2u32, 1u32, 1u32, blue, false, false)
    g.draw_fullscreen()
    c.gpu_bytes("#c", g.to_vec().view_of())
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Center pixel |
| --- | --- |
| Expected | red (texture 1) |
| Actual | blue (texture 2) |

`update_texture_rgba` on texture 2 after binding texture 1 gives the same result.

### Cause

[`blood-gpu.js:270`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L270), [`blood-gpu.js:311`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L311) and [`blood-gpu.js:286`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L286) call `gl.bindTexture` without choosing a unit. The active unit is the one from the last `bind_texture` ([`blood-gpu.js:378`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L378)).

I checked this for the two RGBA commands by putting the previous texture back after the upload. Both cases then draw red. I did not run the 3D one.

### Expected

Uploading a texture doesn't change what is bound. Two ways to do it: put the previous binding back, or keep one unit for uploads only, such as the last one.

---

## 3. After a shader fails to compile, draws go on with the previous program

`use_program` with a program that failed to compile leaves the last working program active in WebGL. Uniforms are ignored from then on, but draws still run, with the wrong shader. The island gets no message about the failure either: it is only written to the console.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Reproduction

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(_s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
}

const RED: str = """
#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(1.0, 0.0, 0.0, 1.0); }
"""
const BROKEN: str = """
#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0, 1.0, 0.0, typo); }
"""

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.create_frag_program(1u32, RED)
    g.create_frag_program(2u32, BROKEN)
    g.use_program(1u32)
    g.draw_fullscreen()
    g.clear_color(0.0, 0.0, 0.0, 1.0)
    g.use_program(2u32)
    g.draw_fullscreen() // should draw nothing
    c.gpu_bytes("#c", g.to_vec().view_of())
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Center pixel |
| --- | --- |
| Expected | black (nothing drawn) |
| Actual | red (drawn by program 1) |

The console does show the compile error: `blood-gpu: shader compile failed: ERROR: 0:4: 'typo' : undeclared identifier`.

Replacing the program in use with one that doesn't compile (`create_frag_program(1, BROKEN)`) also goes on drawing red.

### Cause

When the id is unknown, [`blood-gpu.js:240-242`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L240-L242) sets `st.currentProgram = null` but doesn't call `gl.useProgram(null)`. [`blood-gpu.js:230-233`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L230-L233) does the same when a program is replaced. `OP_DELETE_PROGRAM` gets it right ([`blood-gpu.js:423`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L423)).

I checked this by adding `gl.useProgram(null)` in both places. The pixel is then black, and WebGL reports `drawArrays: no valid shader program in use`.

### Expected

- `gl.useProgram(null)` wherever `currentProgram` is set to null.
- A way for the island to learn about it, for example `HostEvent.GpuProgramFailed(req_id, program_id, log)`. Shaders can fail on one visitor's driver only, and an island that knows can show something else.

---

## 4. An island isn't told when its GPU commands can't be drawn

If WebGL2 isn't available, or `blood-gpu.js` hasn't loaded, `Cmds.gpu_bytes` does nothing. The island gets no event, so it goes on animating a blank canvas and can't show a fallback. In the second case nothing is written to the console either, and because the first frame usually creates the programs and buffers, later frames stay broken after the script arrives.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Reproduction

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
    v.p { v => v.id("out"); v.text("GPU events: ${s.count}") }
}

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.clear_color(1.0, 0.0, 0.0, 1.0)
    c.gpu_bytes("#c", g.to_vec().view_of())
}

priv fn notify(mut s: State, ev: web.HostEvent) {
    if ev is .GpuContextLost(_, _) { s.count += 1i64 }
}

@export("bw_notify")
pub fn bw_notify(handle: u64, kind: u32, req_id: u32, payload: [u8], mut out: [u8]) -> u32 {
    let .Some(h) = std.hot.try_box_take<web.IslandHost<State, Msg>>(handle) else { return 0u32 }
    notify(mut h.state, web.HostEvent.decode(kind, req_id, std.text.from_utf8_lossy(payload)))
    let next = web.View.new<Msg>()
    draw(h.state, mut next)
    let n = h.commit(move next, mut out)
    let _ = std.hot.try_box_put<web.IslandHost<State, Msg>>(handle, move h)
    n
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| How the page is opened | "GPU events" after a click | Console |
| --- | --- | --- |
| Chromium with `--disable-3d-apis` (no WebGL) | 0 | nothing from blood-web |
| Without the `blood-gpu.js` script | 0 | nothing |

### Cause

- No WebGL2: [`blood-gpu.js:181-184`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L181-L184) sets `data-bw-gpu="none"` on the canvas and returns. CSS can react to that, and the blood-lang example does, but the island can't see it. `onContextEvent` is available there and isn't called.
- No adapter: [`blood-dom.js:1346-1348`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L1346-L1348) skips the frame when `__bw_caps.gpu` is missing. [`blood-dom.js:1336-1337`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L1336-L1337) (Canvas 2D) and [`blood-dom.js:1373-1376`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L1373-L1376) (audio) have the same check. I only ran the GPU one.

I checked the first by calling `onContextEvent(true)` there. The island then receives `GpuContextLost`.

### Expected

An event such as `HostEvent.GpuUnavailable(req_id)` in both cases. `GpuContextLost(true)` would be misleading, since nothing will restore the context. A `console.error` for the missing adapter would also help, because it is nearly always a forgotten script tag.

#13 is about messages lost in a similar way, before a hook's module has loaded.

---

## 5. `Cmds.fetch` can't load binary files

`FetchReply.body` is a `str`, and the runtime decodes every response as UTF-8 text. Bytes that aren't valid UTF-8 are lost, so an island can't load an image, a 3D model, a sound or any other binary file.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Use case

A WebGL island that loads its models when it opens. We send 750 KB of base64 text and decode it in WASM. As bytes, the same data would be a quarter smaller before compression.

### Reproduction

Put a file with the bytes 0 to 255 next to the page: `bun -e 'await Bun.write("bytes.bin", Uint8Array.from({ length: 256 }, (_, i) => i))'`

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(s: State, mut v: web.View<Msg>) {
    v.button { v => v.on_click(.Run); v.text("run") }
    v.p { v => v.id("out"); v.text("bytes received: ${s.count}") }
}

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    c.fetch_get(1u32, "/bytes.bin")
}

priv fn notify(mut s: State, ev: web.HostEvent) {
    if ev is .FetchOk(_, reply) { s.count = reply.body.len().to_i64() }
}

@export("bw_notify")
pub fn bw_notify(handle: u64, kind: u32, req_id: u32, payload: [u8], mut out: [u8]) -> u32 {
    let .Some(h) = std.hot.try_box_take<web.IslandHost<State, Msg>>(handle) else { return 0u32 }
    notify(mut h.state, web.HostEvent.decode(kind, req_id, std.text.from_utf8_lossy(payload)))
    let next = web.View.new<Msg>()
    draw(h.state, mut next)
    let n = h.commit(move next, mut out)
    let _ = std.hot.try_box_put<web.IslandHost<State, Msg>>(handle, move h)
    n
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Bytes received |
| --- | --- |
| Expected | 256 |
| Actual | 512 |

The 128 bytes from 0x80 up each became U+FFFD, which is three bytes long. The original values can't be recovered.

### Cause

[`blood-dom.js:1183-1184`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L1183-L1184) and [`blood-dom.js:1572`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L1572) read the response with `res.text()`, and [`cmd.blood:558-561`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/pkg/web/cmd.blood#L558-L561) can only hold text.

The way into WASM is ready for bytes: `writeIn` ([`blood-dom.js:874-875`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L874-L875)) accepts a `Uint8Array` as well as a string, and `bw_notify` receives `[u8]`.

### Expected

Something like:

```blood
c.fetch_bytes(req_id, "/model.bin")
// answered by
HostEvent.FetchBytes(u32, FetchBytesReply) // status: u32, body: Vec<u8>
```

`HostEvent.decode` takes its payload as a `str`, and islands call `from_utf8_lossy` before it, so this event needs a path that skips both. Note that `cmd.blood` has 790 lines and the limit is 800.

---

## 6. The WebGL2 adapter has no depth test, so 3D scenes draw in the wrong order

`GpuBuf` has shaders, vertex buffers, instancing and a `mat4` uniform, but 3D geometry can't be drawn correctly with it. The context is created without a depth buffer, and there is no command for depth testing or face culling. Whatever is drawn last ends up on top.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Use case

We built a viewer for CAD parts and a room you can walk around in. The viewer sorts its triangles back to front with a BSP tree on every frame. That doesn't work for a room with moving people, so there a script creates the context with a depth buffer before `blood-gpu.js` does, and wraps `gl.clear` to clear depth too. It works only because `getContext` returns the existing context and ignores new options.

### Reproduction

Two triangles cover the canvas. The near one is red and drawn first, the far one is blue.

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(_s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
}

priv fn floats(vals: [f32]) -> Vec<u8> {
    let out = std.bytes.Bytes.new()
    for i in 0u64..vals.len() { out.push_u32_le(std.f32.to_bits(vals[i])) }
    std.bytes.Bytes.into_vec(move out)
}

const VERT: str = """
#version 300 es
layout(location=0) in vec3 p;
void main() { gl_Position = vec4(p, 1.0); }
"""
const FRAG: str = """
#version 300 es
precision mediump float;
uniform vec4 color;
out vec4 o;
void main() { o = color; }
"""

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.create_program(1u32, VERT, FRAG)
    // The same large triangle twice: z = -0.5 is nearer to the viewer than z = 0.5.
    g.create_buffer(1u32, floats([-1.0, -1.0, -0.5, 3.0, -1.0, -0.5, -1.0, 3.0, -0.5]).view_of(), false)
    g.create_buffer(2u32, floats([-1.0, -1.0, 0.5, 3.0, -1.0, 0.5, -1.0, 3.0, 0.5]).view_of(), false)
    g.clear_color(0.0, 0.0, 0.0, 1.0)
    g.use_program(1u32)
    g.uniform_4f("color", 1.0, 0.0, 0.0, 1.0)
    g.bind_attrib(1u32, 0u32, 3u32, 12u32, 0u32)
    g.draw_arrays(web.GPU_TRIANGLES, 0u32, 3u32) // near, red
    g.uniform_4f("color", 0.0, 0.0, 1.0, 1.0)
    g.bind_attrib(2u32, 0u32, 3u32, 12u32, 0u32)
    g.draw_arrays(web.GPU_TRIANGLES, 0u32, 3u32) // far, blue
    c.gpu_bytes("#c", g.to_vec().view_of())
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Center pixel |
| --- | --- |
| Expected | red (nearer) |
| Actual | blue (drawn last) |

### Cause

- [`blood-gpu.js:54`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L54): `CONTEXT_OPTS = { antialias: false, depth: false, premultipliedAlpha: true }`. An app can't change it.
- [`blood-gpu.js:344-346`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L344-L346): `clear` only clears color.
- No command enables `DEPTH_TEST` or `CULL_FACE`, or sets the depth mask.
- [`blood-gpu.js:314-329`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L314-L329): framebuffers only get a color attachment.

With `depth: true`, `DEPTH_TEST` on and depth included in the clear, the pixel is red.

### Expected

Off by default, so 2D islands don't pay for it:

```blood
g.context(web.GpuContext { depth: true, antialias: true }) // only in the first frame
g.set_depth(test: true, write: true)                       // write: false for glass
g.set_cull(web.GPU_CULL_BACK)
g.clear_depth()
```

Framebuffers would need an optional depth attachment. `draw_fullscreen` writes a depth of 0.5 (`gl_Position.z` is 0), so it should run with the depth test off.

#15 adds WebGPU, which has depth testing, but it leaves this adapter as it is, and not every visitor has WebGPU.

---

## 7. No relative pointer movement or pointer lock

`PointerEvent` has positions but not `movementX` and `movementY`, and there is no command to lock the pointer. An island can't do mouse look, or a drag that goes on past the edge of the screen. While the pointer is locked the browser keeps `clientX` and `clientY` fixed, so the events an island gets carry no information at all.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Use case

A first-person view, a 3D editor or a map, or a number field you change by dragging. We use a hook that listens to `mousemove` and sends the movement through a port.

### Reproduction

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Move }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c"); v.on_pointer_move(.Move) }
    v.p { v => v.id("out"); v.text("client_x: ${s.count}") }
}

pub fn on(mut s: State, move _msg: Msg, payload: str) {
    s.count = web.PointerEvent.parse(payload).client_x.to_i64()
}
```

</details>

In `bw_event`, rename `_payload` to `payload` and change the call to `on` so it passes the text:

```blood
on(mut h.state, move msg, std.text.from_utf8_lossy(payload))
```

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`:

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

Then run this in the console, click the canvas, and move the mouse:

```js
const c = document.querySelector("canvas");
c.addEventListener("click", () => c.requestPointerLock());
c.addEventListener("pointermove", (e) => console.log(e.movementX, e.movementY, document.querySelector("#out").textContent));
```

| `movementX`, `movementY` in the browser | What the island shows |
| --- | --- |
| 10, 0 | `client_x: 20` |
| 15, 5 | `client_x: 20` |
| -5, 25 | `client_x: 20` |

### Cause

[`blood-dom.js:132`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-dom.js#L132) builds the payload from `clientX`, `clientY`, the element's box, `pointerId`, `buttons` and the modifier keys. [`cmd.blood:337-347`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/pkg/web/cmd.blood#L337-L347) has the same fields. Nothing in `js/` calls `requestPointerLock`.

### Expected

- `movement_x` and `movement_y` on `PointerEvent`, added at the end of the payload.
- `Cmds.pointer_lock(selector)` and `Cmds.pointer_unlock()`.
- An event when the lock starts or ends, because the visitor can leave it with Escape: `HostEvent.PointerLock(req_id, locked)`.

Browsers only allow the lock after a click or key press. Commands run in the same task as the event that caused them, so a command sent from `on` should qualify, but I haven't tried that.

---

## 8. No index buffers, and vertex attributes can only be floats

`GpuBuf` can only draw unindexed triangles, and `bind_attrib` always reads 32-bit floats. Every vertex shared between triangles has to be stored again for each of them, and a color or a normal takes 12 bytes instead of 4.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Measurement

There is no way to write this with the current commands, so here is what it costs in a real scene, a furnished room with people. I recorded the two buffers the page passes to `gl.bufferData` and counted the vertices that are different:

| Buffer | Vertices | Different | Now | With a 32-bit index |
| --- | ---: | ---: | ---: | ---: |
| Room, 48 bytes per vertex | 298,677 | 140,216 | 14.3 MB | 7.9 MB |
| People and cars, 44 bytes per vertex | 82,998 | 20,149 | 3.7 MB | 1.2 MB |
| Total | 381,675 | 160,365 | 18.0 MB | 9.1 MB |

The data is also held in WASM memory and copied into the frame on its way to WebGL. With shared vertices the GPU can reuse the result of the vertex shader too, which I haven't measured.

To count this on any page, wrap `WebGL2RenderingContext.prototype.bufferData` before the island starts, cut the data into vertices, and put each one in a `Set`.

### Cause

- [`blood-gpu.js:405-414`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L405-L414): the only draw calls are `drawArrays` and `drawArraysInstanced`.
- [`blood-gpu.js:250-251`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L250-L251): `create_buffer` always uses `ARRAY_BUFFER`. WebGL doesn't let a buffer change to `ELEMENT_ARRAY_BUFFER` later, so index buffers need their own command.
- [`blood-gpu.js:392`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L392) and [`blood-gpu.js:402`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L402): the type is always `gl.FLOAT`, not normalized.

### Expected

```blood
g.create_index_buffer(id, bytes, web.GPU_INDEX_U32)
g.draw_elements(web.GPU_TRIANGLES, index_buf, first, count)
g.draw_elements_instanced(web.GPU_TRIANGLES, index_buf, first, count, instances)
g.bind_attrib_norm(buf, loc, 4u32, web.GPU_U8, stride, offset) // four bytes, read as 0.0 to 1.0
```

The second part could be a separate change. Both would be new commands, so existing frames stay valid.

---

## 9. No mipmaps, so textures flicker and lose detail when drawn small

`create_texture_rgba` offers linear or nearest filtering and no mipmaps. When a texture is drawn at less than half its size, most of its pixels are skipped. Small text and fine patterns break up, and flicker when the camera moves.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Reproduction

A 256 × 256 texture in which every fourth column is white is drawn on a 64 × 64 canvas. On average it is a quarter white.

In `examples/counter/counter.blood`, replace everything between `namespace counter` and `@export("bw_open")` with this:

<details open><summary>Code</summary>

```blood
@derive(Copy, Eq, Show)
pub enum Msg { Run }

@derive(Copy)
pub struct State { pub count: i64 }

pub fn draw(_s: State, mut v: web.View<Msg>) {
    v.el("canvas") { v => v.id("c") }
    v.button { v => v.on_click(.Run); v.text("run") }
}

const FRAG: str = """
#version 300 es
precision mediump float;
uniform sampler2D tex;
in vec2 v_uv;
out vec4 o;
void main() { o = texture(tex, v_uv); }
"""

pub fn on(mut _s: State, move _msg: Msg, mut c: web.Cmds<Msg>) {
    // 256 x 256 texels, every fourth column white: 25% white on average.
    let px = std.bytes.Bytes.new()
    for i in 0u32..65536u32 {
        let on: u8 = if i % 4u32 == 0u32 { 255u8 } else { 0u8 }
        px.push_byte(on); px.push_byte(on); px.push_byte(on); px.push_byte(255u8)
    }
    let g = web.GpuBuf.new()
    g.resize(64.0, 64.0, 1.0)
    g.create_frag_program(1u32, FRAG)
    g.use_program(1u32)
    g.create_texture_rgba(1u32, 256u32, 256u32, px.view_of(), true, false)
    g.bind_texture(0u32, 1u32, "tex")
    g.draw_fullscreen()
    c.gpu_bytes("#c", g.to_vec().view_of())
}
```

</details>

Build it as `AGENTS.md` says, put `counter.wasm`, `js/blood-dom.js` and `js/blood-gpu.js` in one folder with this `index.html`, serve it with `bun js/serve.mjs <folder>`, and click "run":

```html
<!doctype html>
<div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-mode="mount" data-bw-state="0"></div>
<script type="module" src="/blood-gpu.js"></script>
<script type="module" src="/blood-dom.js"></script>
```

| | Center pixel |
| --- | --- |
| Expected | dark gray, 64 of 255 |
| Actual | black, 0 of 255 |

The whole canvas is black: the white columns are never sampled.

### Cause

[`blood-gpu.js:272-274`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L272-L274) uses the same `LINEAR` or `NEAREST` filter for shrinking as for enlarging, and `generateMipmap` isn't called anywhere.

With `gl.generateMipmap` after the upload and `LINEAR_MIPMAP_LINEAR` as the filter, the pixel is 64, 64, 64.

### Expected

A choice when the texture is created, since mipmaps take a third more memory:

```blood
g.create_texture_rgba_mipmapped(id, w, h, rgba, repeat)
```

`update_texture_rgba` would have to generate them again. Anisotropic filtering would help with signs and floors seen at an angle, but mipmaps are the important part. Until then a shader can average several samples, which is what we do.

---

## 10. Load a texture from an image URL

Textures can only be created from raw RGBA bytes in WASM memory. The browser can already download and decode WebP, AVIF, PNG and JPEG, but an island can't use that for a texture.

Tested on `dev` @ 49f7dca595840836a4edbdd2894113de9f5e3cd0 with Blood 0.0.25 and headless Chromium 159.0.8154.6 on Linux.

### Use case

A texture atlas with photos of clothes and faces, 2048 × 2432 pixels:

| | Size |
| --- | ---: |
| The WebP file | 406 KB |
| The same picture as RGBA bytes | 19.9 MB |

With `create_texture_rgba` those 19.9 MB have to be created in WASM memory and copied into a frame. `Cmds.fetch` can't load the WebP file for decoding in WASM either, because replies are text only (see the issue about binary `fetch`).

We load the picture in a hook, on a texture unit that the island never uses. The hook can't register it with the adapter, so `bind_texture` doesn't know about it.

### Cause

[`blood-gpu.js:262-278`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L262-L278) only accepts bytes from the frame, and the map from texture ids to WebGL textures is private to the module ([`blood-gpu.js:55`](https://github.com/anomalyco/blood-web/blob/49f7dca595840836a4edbdd2894113de9f5e3cd0/js/blood-gpu.js#L55)).

### Expected

```blood
g.create_texture_url(id, "/img/atlas.webp", linear, repeat)
```

- Until the image has arrived the texture is a single transparent pixel, so the first frames can draw.
- The island is told when it is ready or has failed: `HostEvent.GpuTexture(req_id, texture_id, ok)`.
- If the texture is deleted, replaced, or the context is lost while the image is loading, the result is dropped.
- `createImageBitmap` can decode it off the main thread. It needs `premultiplyAlpha: "none"` to match `create_texture_rgba`.

---

## Not worth filing here

These are about blood-web, but we would not file them:

| Entry in the list | Why not |
| --- | --- |
| 1.2 Packages and JS must come from the same commit | Mixing them stops with `blood-dom: unknown op`, and the project is pre-alpha without compatibility promises. |
| 1.3 `bw_*` exports dropped by the linker | **Not true** in 0.0.25. Without the calls in `bw_root`, `counter.wasm` has the same exports. |
| 1.5 Hashed names stop at the static generator | **Mostly wrong.** `web_build` writes them to `build-manifest.json`, which a server can read. |
| 1.6 No mesh, camera or light | The adapter is meant to be small. This belongs in a package on top of it. |
| 1.7 Texture updates always start at (0, 0) | True, but we never needed anything else. |
| 1.8 No multi-touch | **Not true.** `PointerEvent.pointer_id` tells fingers apart. |
| 1.9 A hook from `data-bw-hook-src` arrives after the first commands | #13 and #14 cover the loading order. We only needed it for the depth buffer (issue 6). |
| 1.11 No way to measure how long a frame takes | Browsers don't offer it. Chromium even gives out a software context when asked not to. |
| 5 No helper for `<link>` in a view | `Head.stylesheet` covers pages, and `v.el("link")` works for the rest. |

The other sections of the list are about Blood itself, its packages, or our own hosting. `BLOOD_CPU=generic` making WASM bigger (1.4), the `bsqlite`, `http` and `svg` entries and everything about the language belong to [anomalyco/blood](https://github.com/anomalyco/blood).
