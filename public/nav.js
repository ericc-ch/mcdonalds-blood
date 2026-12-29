/* McDonnell navigation & live-typeahead layer:
 * - Pages are fetched before the click: the whole catalog from the home page, what is on screen, what the mouse is
 *   heading for, and what it is over
 * - Primary-button mousedown navigation with in-place #app-main DOM swaps
 * - Live as-you-type search autocomplete (/api/suggest) with keyboard navigation
 * - Decoupled /api/session hydration so cached catalog shells work for logged-in & active-cart users
 * - History URL & scroll position restoration + inline Add-to-Order
 */
(() => {
  // Pages load this file as /nav.js?v=<version>. The files it loads itself belong to the same version.
  const VERSION = new URL(import.meta.url).searchParams.get('v');
  const versioned = (path) => path + '?v=' + VERSION;
  const cache = new Map();
  const imgDone = new Set();
  const MAX_CACHE = 250;
  const TTL_MS = 30000;
  let lastDownHref = null;
  let lastDownAt = 0;
  let sessionState = null;

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  history.replaceState({ y: window.scrollY }, '', location.href);

  const isInternal = (a) => {
    if (!a || !a.href || a.target || a.hasAttribute('download')) return false;
    const u = new URL(a.href, location.origin);
    return u.origin === location.origin && !u.pathname.startsWith('/assets/') && !u.pathname.startsWith('/img/') && !u.pathname.startsWith('/cad/');
  };

  const toPartialUrl = (href) => {
    const u = new URL(href, location.origin);
    u.searchParams.set('partial', '1');
    return u.pathname + u.search;
  };

  const prefetchImage = (src) => {
    if (!src || imgDone.has(src)) return;
    imgDone.add(src);
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  };

  // Pages that are the same for everyone are kept for the whole visit, the others (cart, account) for TTL_MS.
  const pageKey = (href) => {
    const u = new URL(href, location.origin);
    return u.pathname + u.search;
  };
  const isCached = (href) => {
    const hit = cache.get(pageKey(href));
    return !!hit && (hit.shared || Date.now() - hit.ts < TTL_MS);
  };

  const prefetch = (href, priority = 'auto') => {
    const key = pageKey(href);
    if (isCached(href)) return cache.get(key).p;
    const page = { ts: Date.now(), shared: false };
    page.p = fetch(toPartialUrl(href), { credentials: 'same-origin', priority })
      .then((r) => {
        page.shared = /\bpublic\b/.test(r.headers.get('Cache-Control') || '');
        return r.ok ? r.text() : null;
      })
      .catch(() => null)
      .then((html) => {
        // Do not remember a failure, so that a click tries again.
        if (html === null && cache.get(key) === page) cache.delete(key);
        return html;
      });
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, page);
    return page.p;
  };

  const applySessionToHeader = (st) => {
    if (!st) return;
    if (typeof st.cart_count === 'number') {
      for (const badge of document.querySelectorAll('#header-cart-count, #kiosk-cart-count')) badge.textContent = String(st.cart_count);
    }
    const authSlot = document.getElementById('header-auth-slot');
    if (authSlot) {
      authSlot.textContent = st.logged_in && st.user_name ? st.user_name : 'Sign In';
      authSlot.setAttribute('href', st.logged_in ? '/account' : '/login');
    }
  };

  const refreshSession = () => {
    fetch('/api/session', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((st) => {
        if (st) {
          // A part added while this answer was on its way is not in its count
          if (sessionState) st.cart_count = sessionState.cart_count;
          sessionState = st;
          applySessionToHeader(st);
        }
      })
      .catch(() => {});
  };

  const syncHeader = (main) => {
    const t = main.getAttribute('data-title');
    if (t) document.title = t;
    const isCachedShell = main.getAttribute('data-shell-cached') === '1';
    if (!isCachedShell) {
      const c = main.getAttribute('data-cart-count');
      const u = main.getAttribute('data-user') || '';
      if (c !== null) {
        sessionState = { logged_in: u !== '', user_name: u, cart_count: parseInt(c, 10) || 0 };
        applySessionToHeader(sessionState);
      }
    } else if (sessionState) {
      applySessionToHeader(sessionState);
    }
    const q = main.getAttribute('data-q');
    const inp = document.getElementById('global-search');
    if (inp && document.activeElement !== inp && q !== null) inp.value = q;
    const nav = main.getAttribute('data-nav') || '';
    document.querySelectorAll('.topnav__link').forEach((el) => {
      const h = el.getAttribute('href');
      const on =
        (nav === 'catalog' && h === '/') ||
        (nav === 'quick-order' && h === '/quick-order') ||
        (nav === 'orders' && h === '/orders') ||
        (nav === 'account' && (h === '/account' || h === '/login'));
      el.classList.toggle('is-active', on);
    });
  };

  const shouldPrefetch = () => {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return true;
    if (conn.saveData) return false;
    return conn.effectiveType !== 'slow-2g' && conn.effectiveType !== '2g';
  };

  // Pages that may be wanted next wait here. A few load at a time, and none start while a click is waiting for its page.
  const AT_ONCE = 4;
  let queue = [];
  let loading = 0;
  let clicksWaiting = 0;
  const loadQueue = () => {
    while (!clicksWaiting && loading < AT_ONCE && queue.length) {
      const href = queue.shift();
      if (isCached(href)) continue;
      loading++;
      prefetch(href, 'low').then(() => {
        loading--;
        loadQueue();
      });
    }
  };

  // Categories, product lists and parts, but no filtered lists: there are too many of those.
  const PAGE_LINKS = '#app-main a:is([href^="/c/"], [href^="/p/"]):not([href*="?"])';
  const isOnScreen = (a) => {
    const { top, bottom, height } = a.getBoundingClientRect();
    return height > 0 && bottom > 0 && top < innerHeight;
  };
  /** Queues what is on screen. On the home page the rest follows, which is every category and product list. */
  const queuePages = () => {
    if (!shouldPrefetch()) return;
    const links = [...document.querySelectorAll(PAGE_LINKS)];
    const first = links.filter(isOnScreen);
    queue = (location.pathname === '/' ? [...first, ...links] : first).map((a) => a.href);
    loadQueue();
  };
  // Not in Safari
  const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  let scrollTimer = null;
  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(queuePages, 150);
  }, { passive: true });

  // Where will the mouse be in a moment, if it goes on like this? The page behind a link there goes first.
  const LOOK_AHEAD_MS = 120;
  let from = null;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const now = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    const ms = from ? now.t - from.t : Infinity;
    if (ms < 30) return; // too short to tell a direction
    const before = from;
    from = now;
    if (ms > 100 || !shouldPrefetch()) return; // it was standing still
    const ahead = LOOK_AHEAD_MS / ms;
    const a = document.elementFromPoint(now.x + (now.x - before.x) * ahead, now.y + (now.y - before.y) * ahead)?.closest('a');
    if (!isInternal(a) || queue[0] === a.href) return;
    queue.unshift(a.href);
    loadQueue();
  });

  let suggestSeq = 0;
  let suggestIdx = -1;
  let suggestTimer = null;

  /** Also drops a suggestion request that is waiting or on its way, so that its answer cannot open the box again. */
  const closeSuggest = () => {
    clearTimeout(suggestTimer);
    suggestSeq++;
    const box = document.getElementById('search-suggest');
    if (box) {
      box.setAttribute('hidden', 'hidden');
      box.replaceChildren();
    }
  };

  /** The content of a fetched page, or null if this page cannot show it. */
  const parseMain = (html) => {
    if (!html) return null;
    const tpl = document.createElement('template');
    tpl.innerHTML = html.trim();
    const next = tpl.content.firstElementChild;
    // With another version, the site was updated while this tab was open, and the new page needs the new styles
    // and scripts too.
    return next && next.id === 'app-main' && next.getAttribute('data-version') === VERSION ? next : null;
  };

  // On a phone the filters start folded. Once opened they stay open for that list, also after a look at a part.
  let unfoldedList = null;
  const keepFiltersOpen = (next) => {
    const toggle = document.querySelector('.facet-toggle input');
    if (toggle) unfoldedList = toggle.checked ? toggle.closest('.facet-rail').dataset.list : null;
    const nextToggle = next.querySelector('.facet-toggle input');
    if (nextToggle) nextToggle.checked = nextToggle.closest('.facet-rail').dataset.list === unfoldedList;
  };

  const swapMain = (next, preserveRail) => {
    keepFiltersOpen(next);
    const oldRail = preserveRail ? document.querySelector('.facet-rail .rail-scroll') : null;
    const railTop = oldRail ? oldRail.scrollTop : 0;
    document.getElementById('app-main').replaceWith(next);
    syncHeader(next);
    closeSuggest();
    whenIdle(queuePages);
    hydrateWarehouseStock();
    prefetchModel();
    if (preserveRail) {
      const newRail = document.querySelector('.facet-rail .rail-scroll');
      if (newRail) newRail.scrollTop = railTop;
    }
  };

  // /kiosk is a self-order screen in a restaurant. On the way there the camera backs off until the page you were
  // on turns out to be that screen, and on the way out it moves in again. The styles do the moving.
  const kioskOf = (main) => main.querySelector('.kiosk');
  const moveCamera = async (next, swap) => {
    const root = document.documentElement;
    const measure = () => {
      const s = document.querySelector('.kiosk__screen').getBoundingClientRect();
      const k = Math.max(s.width / innerWidth, s.height / innerHeight);
      const set = (name, value) => root.style.setProperty(name, value);
      set('--k', k);
      set('--x', s.left + s.width / 2 - innerWidth / 2 + 'px');
      set('--y', s.top + s.height / 2 - innerHeight / 2 + 'px');
      set('--cx', (innerWidth - s.width / k) / 2 + 'px');
      set('--cy', (innerHeight - s.height / k) / 2 + 'px');
    };
    const entering = !!kioskOf(next);
    root.dataset.camera = entering ? 'enter' : 'leave';
    if (!entering) measure();
    const move = document.startViewTransition(async () => {
      const sheet = next.querySelector('link[rel="stylesheet"]');
      const styled = sheet && new Promise((resolve) => { sheet.onload = sheet.onerror = resolve; });
      swap();
      await styled;
      if (!entering) return;
      kioskOf(next).style.setProperty('--arrive', '1s');
      measure();
    });
    await move.finished;
    delete root.dataset.camera;
  };

  const renderWarehouseData = (data) => {
    if (!data) return;
    const etaEl = document.getElementById('wh-eta-line');
    if (etaEl && data.eta) etaEl.textContent = data.eta + ' · ' + data.fulfillment_city;
    const list = document.getElementById('wh-list');
    if (!list || !Array.isArray(data.warehouses)) return;
    const frag = document.createDocumentFragment();
    for (const w of data.warehouses) {
      const row = document.createElement('div');
      row.className = w.is_nearest ? 'wh-row wh-row--nearest' : 'wh-row';
      const hub = document.createElement('span');
      hub.className = 'wh-row__hub';
      hub.textContent = w.is_nearest ? w.city + ' ★' : w.city;
      const qty = document.createElement('span');
      qty.className = w.qty > 0 ? 'wh-row__qty' : 'wh-row__qty wh-row__qty--out';
      qty.textContent = w.qty > 0 ? w.qty + ' pks' : 'Out';
      row.appendChild(hub);
      row.appendChild(qty);
      frag.appendChild(row);
    }
    list.replaceChildren(frag);
  };

  // Answers can arrive out of order. Only the one to the latest request counts, here and in `navigate`.
  let stockSeq = 0;
  const hydrateWarehouseStock = (zipOverride) => {
    const box = document.getElementById('pdp-warehouse-box');
    if (!box) return;
    const part = box.getAttribute('data-part');
    if (!part) return;
    let z = zipOverride || '';
    if (!z) {
      try { z = localStorage.getItem('mc_zip') || ''; } catch (_) {}
    }
    if (z) document.getElementById('wh-zip-input').value = z;
    const seq = ++stockSeq;
    const qs = z ? '?zip=' + encodeURIComponent(z) : '';
    fetch('/api/stock/' + encodeURIComponent(part) + qs, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (seq === stockSeq) renderWarehouseData(data); })
      .catch(() => {});
  };

  let navSeq = 0;
  const navigate = async (href, opts = {}) => {
    const { push = true, scrollY = 0, preserveRail = false } = opts;
    if (push) history.replaceState({ y: window.scrollY }, '', location.href);
    const seq = ++navSeq;
    clicksWaiting++;
    const html = await prefetch(href);
    clicksWaiting--;
    loadQueue();
    if (seq !== navSeq) return;
    const next = parseMain(html);
    if (!next) {
      location.href = href;
      return;
    }
    const swap = () => {
      swapMain(next, preserveRail);
      if (kioskOf(next)) { // the header is out of sight, and starts over on the way back
        showGuess(0);
        remark.textContent = '';
      }
      if (push) history.pushState({ y: 0 }, '', href);
      if (!preserveRail) {
        window.scrollTo(0, scrollY);
        if (scrollY > 0) requestAnimationFrame(() => window.scrollTo(0, scrollY));
      }
    };
    // Someone walking around in the restaurant is not in front of the screen that the camera moves into.
    const walking = !!document.querySelector('.kiosk[data-away]');
    const throughKiosk = !kioskOf(next) !== !kioskOf(document) && !walking;
    if (throughKiosk && document.startViewTransition && !calm.matches) await moveCamera(next, swap);
    else swap();
    mountRoom();
  };

  // The logo is not sure of its own name. Every click is another guess, a little warmer than the last, and left
  // alone it cools off again. The right one opens the kiosk.
  const GUESSES = ['McDonnell', 'McDougal', 'McPickle', 'McHungry', 'McDonal', 'McDonald’s'];
  const REMARKS = ['', '', 'Not quite…', 'Warmer…', 'So close…', 'That’s it!'];
  const RIGHT = GUESSES.length - 1;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const brand = document.querySelector('.brand');
  const remark = document.createElement('p');
  remark.className = 'brand-remark';
  remark.setAttribute('role', 'status');
  brand.after(remark);
  let guess = 0;
  let coolTimer = null;

  // The name breaks up as if other universes got in: colors printed off register, slices out of line, someone else's
  // lettering. `names` has one for each frame. There are 12 a second, as in a film drawn on twos.
  const LOOKS = ['split', 'noir', 'split', 'pop', 'split', 'punk', 'neon'];
  let glitchTimer = null;
  const stopGlitch = () => {
    clearTimeout(glitchTimer);
    brand.classList.remove('is-glitching');
    brand.querySelector('.brand__glitch')?.remove();
  };
  const glitch = (names, strength) => {
    stopGlitch();
    if (calm.matches) return;
    const layer = document.createElement('span');
    layer.className = 'brand__glitch';
    layer.setAttribute('aria-hidden', 'true');
    const slices = [0, 1, 2].map(() => layer.appendChild(document.createElement('span')));
    brand.append(layer);
    brand.classList.add('is-glitching');
    const off = (most) => (Math.random() * 2 - 1) * most * strength;
    let look = Math.floor(Math.random() * LOOKS.length);
    const frame = (i) => {
      if (i === names.length) return stopGlitch();
      look = (look + 1) % LOOKS.length;
      layer.dataset.look = LOOKS[look];
      layer.style.transform = `translate(${off(4)}px, ${off(3)}px) skewX(${off(9)}deg) scale(${1 + Math.abs(off(0.12))})`;
      const cuts = [-40, 20 + Math.random() * 25, 55 + Math.random() * 25, 140];
      slices.forEach((slice, k) => {
        slice.textContent = slice.dataset.text = names[i];
        slice.style.clipPath = `inset(${cuts[k]}% -60% ${100 - cuts[k + 1]}% -60%)`;
        slice.style.setProperty('--shift', off(k === 1 ? 9 : 3) + 'px');
        slice.style.setProperty('--split', 1.5 + Math.abs(off(4)) + 'px');
      });
      glitchTimer = setTimeout(frame, 1000 / 12, i + 1);
    };
    frame(0);
  };

  const showGuess = (n) => {
    const before = GUESSES[guess];
    guess = n;
    stopGlitch();
    brand.closest('.topbar').style.setProperty('--heat', n / RIGHT);
    brand.setAttribute('aria-label', GUESSES[n]);
    brand.textContent = GUESSES[n];
    glitch([before, GUESSES[n], GUESSES[n], GUESSES[n]], 0.6 + n * 0.15);
  };
  const coolOff = () => {
    remark.textContent = '';
    showGuess(guess - 1);
    if (guess > 0) coolTimer = setTimeout(coolOff, 450);
  };
  const tapLogo = () => {
    if (guess === RIGHT) return; // on its way
    clearTimeout(coolTimer);
    showGuess(guess + 1);
    remark.textContent = REMARKS[guess];
    if (location.pathname !== '/') navigate('/');
    else window.scrollTo(0, 0);
    if (guess === 2) {
      prefetch('/kiosk');
      if (canShowRoom()) loadRoomRuntime().catch(() => {});
    }
    if (guess === RIGHT) setTimeout(() => navigate('/kiosk'), 750);
    else coolTimer = setTimeout(coolOff, 5000);
  };

  // Once per visit the logo slips up all by itself, to show that there is something about it.
  const SLIPPED = 'logo-slipped';
  const slipUp = () => {
    if (guess > 0 || document.querySelector('.kiosk')) return;
    sessionStorage.setItem(SLIPPED, '1');
    glitch(['McDonnell', 'McDonnell', 'McWrench', 'McDonnell', 'McDonut', 'McDonut', 'McMustard', 'McDonut', 'McDonut', 'McDonut',
      'McDonut', 'McDonnell', 'McPickle', 'McDonut', 'McDonnell', 'McDonnell'], 1);
  };
  const slipUpSoon = () => {
    if (calm.matches || sessionStorage.getItem(SLIPPED)) return;
    if (document.hidden) return document.addEventListener('visibilitychange', slipUpSoon, { once: true });
    setTimeout(() => (document.hidden ? slipUpSoon() : slipUp()), 3000);
  };

  const follow = (a) => {
    if (a === brand) tapLogo();
    else navigate(a.href, { preserveRail: a.hasAttribute('data-preserve-rail') });
  };

  // Live as-you-type autocomplete (/api/suggest?q=...) using safe DOM node builders (zero innerHTML!)
  const renderSuggest = (items) => {
    const box = document.getElementById('search-suggest');
    if (!box) return;
    box.replaceChildren();
    suggestIdx = -1;
    if (!items || !items.length) {
      box.setAttribute('hidden', 'hidden');
      return;
    }
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const a = document.createElement('a');
      a.className = 'suggest-item';
      a.setAttribute('role', 'option');
      a.href = it.url;

      const icon = document.createElement('span');
      icon.className = `hw-sprite hw-sprite--xs hw-sprite--${it.sub_idx}`;
      icon.setAttribute('aria-hidden', 'true');
      a.appendChild(icon);

      const mid = document.createElement('span');
      mid.className = 'suggest-item__text';
      const lbl = document.createElement('span');
      lbl.className = 'suggest-item__label';
      lbl.textContent = it.label;
      const sub = document.createElement('span');
      sub.className = 'suggest-item__sub';
      sub.textContent = it.sublabel;
      mid.appendChild(lbl);
      mid.appendChild(sub);
      a.appendChild(mid);

      const pr = document.createElement('span');
      pr.className = 'suggest-item__price';
      pr.textContent = it.price || '';
      a.appendChild(pr);

      frag.appendChild(a);
    }
    box.appendChild(frag);
    box.removeAttribute('hidden');
  };

  const searchInp = document.getElementById('global-search');
  if (searchInp) {
    searchInp.addEventListener('input', () => {
      const q = searchInp.value.trim();
      clearTimeout(suggestTimer);
      if (q.length < 2) {
        closeSuggest();
        return;
      }
      const seq = ++suggestSeq;
      suggestTimer = setTimeout(() => {
        fetch('/api/suggest?q=' + encodeURIComponent(q), { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (seq !== suggestSeq) return;
            renderSuggest(data ? data.suggestions : []);
          })
          .catch(() => {});
      }, 45);
    });

    searchInp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSuggest();
      const box = document.getElementById('search-suggest');
      if (!box || box.hasAttribute('hidden')) return;
      const links = box.querySelectorAll('.suggest-item');
      if (!links.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        suggestIdx = (suggestIdx + 1) % links.length;
        links.forEach((el, i) => el.classList.toggle('is-focused', i === suggestIdx));
        prefetch(links[suggestIdx].href);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        suggestIdx = (suggestIdx - 1 + links.length) % links.length;
        links.forEach((el, i) => el.classList.toggle('is-focused', i === suggestIdx));
      } else if (e.key === 'Enter' && suggestIdx >= 0 && links[suggestIdx]) {
        e.preventDefault();
        const target = links[suggestIdx].href;
        closeSuggest();
        navigate(target, { push: true, scrollY: 0 });
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && !e.target.closest('.searchbar')) closeSuggest();
  });

  // Hover & keyboard focus prefetching (HTML + card images, saveData-aware)
  const onHover = (e) => {
    if (!shouldPrefetch()) return;
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!isInternal(a)) return;
    prefetch(a.href);
    const imgSrc = a.getAttribute('data-prefetch-img');
    if (imgSrc) prefetchImage(imgSrc);
  };
  document.addEventListener('pointerenter', onHover, true);
  document.addEventListener('focusin', onHover, true);

  // Instant mousedown navigation (matches McMaster-Carr feel!)
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!isInternal(a)) return;
    lastDownHref = a.href;
    lastDownAt = Date.now();
    follow(a);
  });

  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.type = 'module';
      s.src = src;
      s.async = false; // download together, run in order
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  const preload = (href) =>
    new Promise((resolve, reject) => {
      const l = document.createElement('link');
      l.rel = 'preload';
      l.as = 'fetch';
      l.crossOrigin = 'anonymous';
      l.href = href;
      l.onload = resolve;
      l.onerror = reject;
      document.head.appendChild(l);
    });
  const hasWebGL2 = () => !!document.createElement('canvas').getContext('webgl2');
  let viewerRuntime = null;
  const loadViewerRuntime = () => {
    if (!hasWebGL2()) return Promise.reject(new Error('No WebGL2'));
    viewerRuntime ||= Promise.all([
      loadScript(versioned('/js/blood-gpu.min.js')),
      loadScript(versioned('/js/blood-dom.min.js')),
      preload(versioned('/cad3d.wasm')),
    ]);
    return viewerRuntime;
  };

  // The 3D restaurant around the kiosk. Without it the page keeps the one the styles draw, so this stays quiet
  // about anything missing. The room itself gives up where it would be a slide show.
  const canShowRoom = () => shouldPrefetch() && hasWebGL2();
  let roomRuntime = null;
  const loadRoomRuntime = () => {
    roomRuntime ||= Promise.all([
      loadScript(versioned('/js/blood-gpu.min.js')),
      loadScript(versioned('/js/blood-audio.min.js')),
      loadScript(versioned('/js/diner.js')),
      loadScript(versioned('/js/blood-dom.min.js')),
      preload(versioned('/diner.wasm')),
    ]);
    return roomRuntime;
  };
  const mountRoom = async () => {
    const slot = document.getElementById('kiosk-room');
    if (!slot || !canShowRoom()) return;
    try {
      await loadRoomRuntime();
    } catch (_) {
      roomRuntime = null;
      return;
    }
    if (!slot.isConnected || slot.firstElementChild) return;
    const host = document.createElement('div');
    host.setAttribute('data-bw-island', 'diner');
    host.setAttribute('data-bw-src', versioned('/diner.wasm'));
    host.setAttribute('data-bw-mode', 'mount');
    host.setAttribute('data-bw-on', 'load');
    host.setAttribute('data-bw-state', versioned(''));
    slot.append(host);
  };

  const modelUrl = (slot) => slot.getAttribute('data-cad3d-state').split('|')[0];

  // Most parts are not in the CDN yet, so their model takes a trip to the server. It is only 3 KB, so get it
  // before anyone opens the viewer.
  const prefetchModel = () => {
    const slot = document.getElementById('cad-3d-slot');
    if (slot && shouldPrefetch()) fetch(modelUrl(slot), { priority: 'low' }).catch(() => {});
  };

  // The viewer draws out of sight. The styles show it once it marks itself `data-ready`, and keep the
  // 2D drawing in its place until then.
  const mount3d = (box) => {
    const slot = box.querySelector('#cad-3d-slot');
    if (slot.firstElementChild) return;
    const host = document.createElement('div');
    host.setAttribute('data-bw-island', 'cad3d');
    host.setAttribute('data-bw-src', versioned('/cad3d.wasm'));
    host.setAttribute('data-bw-mode', 'mount');
    host.setAttribute('data-bw-on', 'load');
    host.setAttribute('data-bw-state', slot.getAttribute('data-cad3d-state'));
    slot.replaceChildren(host);
    preload(modelUrl(slot)).catch(() => {}); // the viewer reports a missing model itself
    loadViewerRuntime().catch(() => {
      viewerRuntime = null;
      const failed = document.createElement('div');
      failed.className = 'cad3d-failed';
      failed.setAttribute('data-ready', '');
      failed.textContent = 'The 3D preview is unavailable in this browser.';
      slot.replaceChildren(failed);
    });
  };

  // Loading starts when the pointer or the keyboard reaches the tab, so the click usually finds it ready
  for (const type of ['pointerover', 'focusin']) {
    document.addEventListener(type, (e) => {
      const tab = e.target.closest && e.target.closest('[data-cad-tab="3d"]');
      if (tab) mount3d(tab.closest('.cad-box'));
    });
  }

  // Suppress duplicate click after mousedown, handle keyboard Enter click
  document.addEventListener('click', (e) => {
    const cadTab = e.target && e.target.closest ? e.target.closest('[data-cad-tab]') : null;
    if (cadTab) {
      const mode = cadTab.getAttribute('data-cad-tab');
      const box = cadTab.closest('.cad-box');
      if (!box) return;
      box.querySelectorAll('[data-cad-tab]').forEach((b) => {
        const active = b.getAttribute('data-cad-tab') === mode;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      box.setAttribute('data-mode', mode);
      if (mode === '3d') mount3d(box);
      return;
    }
    const jump = e.target && e.target.closest ? e.target.closest('[data-kiosk-jump]') : null;
    if (jump) {
      document.getElementById('kiosk-' + jump.getAttribute('data-kiosk-jump')).scrollIntoView();
      return;
    }
    const fillBtn = e.target && e.target.closest ? e.target.closest('[data-fill-sample]') : null;
    if (fillBtn) {
      const ta = document.getElementById('bom-textarea');
      if (ta) {
        ta.value = fillBtn.getAttribute('data-fill-sample') || '';
        ta.focus();
      }
      return;
    }
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!isInternal(a)) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (a.href === lastDownHref && Date.now() - lastDownAt < 500) return;
    follow(a);
  });

  // The kiosk asks once per order, like they do.
  let washersOffered = false;
  const offerWashers = () => {
    const offer = document.getElementById('kiosk-upsell');
    if (!offer) return;
    if (offer.open) offer.close();
    else if (!washersOffered) offer.showModal();
    washersOffered = true;
  };

  // Search form & inline Add-to-Order progressive enhancement
  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    if (form.id === 'wh-zip-form') {
      e.preventDefault();
      const inp = document.getElementById('wh-zip-input');
      const z = inp ? inp.value.replace(/\D/g, '').slice(0, 5) : '';
      if (z.length === 5) {
        try { localStorage.setItem('mc_zip', z); } catch (_) {}
        hydrateWarehouseStock(z);
      }
      return;
    }
    if (form.hasAttribute('data-nav-form')) {
      e.preventDefault();
      closeSuggest();
      const params = new URLSearchParams(new FormData(form));
      const url = form.getAttribute('action') + '?' + params.toString();
      navigate(url, { push: true, scrollY: 0 });
      return;
    }
    if (form.hasAttribute('data-cart-add')) {
      e.preventDefault();
      const btn = form.querySelector('button[type="submit"]');
      try {
        const body = new URLSearchParams(new FormData(form)).toString();
        const r = await fetch(form.getAttribute('action'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Cart-Ajax': '1' },
          body,
          credentials: 'same-origin',
        });
        if (r.ok) {
          const cnt = parseInt(r.headers.get('X-Cart-Count') || '0', 10);
          sessionState = Object.assign(sessionState || { logged_in: false, user_name: '' }, { cart_count: cnt });
          applySessionToHeader(sessionState);
          cache.delete('/cart');
          // What the tray in the 3D restaurant will hold
          if (form.dataset.dish) {
            const order = sessionStorage.getItem('kiosk-order');
            sessionStorage.setItem('kiosk-order', order ? order + ',' + form.dataset.dish : form.dataset.dish);
          }
          offerWashers();
          if (btn) {
            btn.classList.add('is-added');
            setTimeout(() => btn.classList.remove('is-added'), 900);
          }
          return;
        }
      } catch (_) {}
      form.submit();
    }
  });

  window.addEventListener('popstate', (e) => {
    const y = e.state && typeof e.state.y === 'number' ? e.state.y : 0;
    navigate(location.href, { push: false, scrollY: y });
  });

  // Boot: hydrate decoupled cached shell session state
  const bootMain = document.getElementById('app-main');
  if (bootMain && bootMain.getAttribute('data-shell-cached') === '1') {
    refreshSession();
  }
  if (document.readyState === 'complete') whenIdle(queuePages);
  else window.addEventListener('load', () => whenIdle(queuePages));
  hydrateWarehouseStock();
  prefetchModel();
  mountRoom();
  slipUpSoon();
})();
