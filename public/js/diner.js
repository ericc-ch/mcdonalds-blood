/* The browser side of the 3D restaurant (blood/diner): a hook on its canvas for what blood-web has no commands for.
 * It gives the canvas a depth buffer, and turns the mouse, thumbs and the kiosk's buttons into messages. */
const SMALL_MOVE = 6; // px that a click or a tap may wander
const STICK_REACH = 56; // px from where the thumb landed to full speed
const TOUCH_TURN = 2.2; // thumbs move less than a mouse does

/** blood-gpu asks for a context without a depth buffer. The first one made for a canvas is the one it gets. */
const addDepth = (canvas, signal) => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, powerPreference: 'high-performance' });
  const clear = gl.clear.bind(gl);
  const kiosk = canvas.closest('.kiosk');
  gl.clear = (what) => {
    // The room times its first frames before it shows itself, to see if this machine can keep up. Nobody waits for
    // hidden frames, so wait for the one before by reading it.
    if (!kiosk.hasAttribute('data-room')) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    clear(what | gl.DEPTH_BUFFER_BIT);
  };
  gl.enable(gl.DEPTH_TEST);
  canvas.addEventListener('webglcontextrestored', () => gl.enable(gl.DEPTH_TEST), { signal });
};

const listen = (canvas, ctx, signal) => {
  const on = (target, type, run) => target.addEventListener(type, run, { signal });
  const locked = () => document.pointerLockElement === canvas;
  const away = () => canvas.closest('.kiosk').hasAttribute('data-away');
  const lock = () => {
    // Phones have no pointer to lock, and browsers refuse for a moment after Esc. Dragging works either way.
    if (canvas.requestPointerLock && matchMedia('(pointer: fine)').matches) canvas.requestPointerLock()?.catch(() => {});
  };
  const look = (x, y) => ctx.push('look', x + ',' + y);

  on(document, 'pointerlockchange', () => ctx.push('locked', locked() ? '1' : '0'));
  on(document, 'mousemove', (e) => { if (locked()) look(e.movementX, e.movementY); });

  // Fingers, and the mouse while it is not locked, by pointer id
  const held = new Map();
  on(canvas, 'pointerdown', (e) => {
    if (e.button !== 0) return;
    if (locked()) return ctx.push('tap', '');
    const touch = e.pointerType !== 'mouse';
    if (touch) ctx.push('touch', '1');
    canvas.setPointerCapture(e.pointerId);
    held.set(e.pointerId, { touch, stick: touch && e.clientX < innerWidth / 2, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, still: true });
  });
  on(canvas, 'pointermove', (e) => {
    const p = held.get(e.pointerId);
    if (!p || !away()) return;
    const [dx, dy] = [e.clientX - p.x0, e.clientY - p.y0];
    if (Math.hypot(dx, dy) > SMALL_MOVE) p.still = false;
    if (p.stick) {
      const k = 1 / Math.max(STICK_REACH, Math.hypot(dx, dy));
      ctx.push('stick', dx * k + ',' + -dy * k);
    } else if (p.touch) {
      look((e.clientX - p.x) * TOUCH_TURN, (e.clientY - p.y) * TOUCH_TURN);
    } else {
      look(p.x - e.clientX, p.y - e.clientY); // the room follows the hand
    }
    p.x = e.clientX;
    p.y = e.clientY;
  });
  const release = (e) => {
    const p = held.get(e.pointerId);
    if (!p) return;
    held.delete(e.pointerId);
    if (p.stick) ctx.push('stick', '0,0');
    if (!p.still || e.type === 'pointercancel') return;
    const walking = away();
    if (!p.touch) lock();
    if (p.touch || !walking) ctx.push('tap', '');
  };
  on(canvas, 'pointerup', release);
  on(canvas, 'pointercancel', release);

  if (matchMedia('(pointer: coarse)').matches) ctx.push('touch', '1');

  // Walking away from the kiosk needs no button.
  on(document, 'keydown', (e) => {
    if (!/^Key[WASD]$/.test(e.code) || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!canvas.closest('.kiosk').hasAttribute('data-room') || away() || document.querySelector('dialog[open]')) return;
    lock();
    ctx.push('walk', e.code);
  });

  // The kiosk's own buttons
  on(canvas.closest('.kiosk'), 'click', (e) => {
    const button = e.target.closest('[data-diner]');
    if (!button) return;
    lock();
    if (button.dataset.diner === 'look') return ctx.push('tap', '');
    ctx.push('eat', sessionStorage.getItem('kiosk-order') || '');
    sessionStorage.removeItem('kiosk-order');
  });
};

const stops = new WeakMap();
(window.__bw_hooks ||= {}).diner = {
  mounted(canvas, ctx) {
    const stop = new AbortController();
    stops.set(canvas, stop);
    addDepth(canvas, stop.signal);
    listen(canvas, ctx, stop.signal);
  },
  destroyed(canvas) {
    stops.get(canvas).abort();
  },
  onPort(canvas, message) {
    if (message === 'unlock') document.exitPointerLock?.();
    if (message === 'leave') document.querySelector('.kiosk-jump--leave').click();
  },
};
