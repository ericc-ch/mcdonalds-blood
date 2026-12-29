/* McDonnell tiny navigation & live-typeahead layer (~3.4 KB gzipped):
 * - Hover, focus, and viewport IntersectionObserver HTML partial prefetching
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
  const MAX_CACHE = 48;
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

  const prefetch = (href) => {
    const u = new URL(href, location.origin);
    const key = u.pathname + u.search;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.ts < TTL_MS) return hit.p;
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    const p = fetch(toPartialUrl(href), { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    cache.set(key, { ts: Date.now(), p });
    return p;
  };

  const applySessionToHeader = (st) => {
    if (!st) return;
    const badge = document.getElementById('header-cart-count');
    if (badge && typeof st.cart_count === 'number') badge.textContent = String(st.cart_count);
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

  // Viewport IntersectionObserver prefetching for visible catalog & subcategory links (NextFaster-style, saveData-aware)
  let viewObserver = null;
  let observedCount = 0;
  const setupViewportPrefetch = () => {
    if (!('IntersectionObserver' in window) || !shouldPrefetch()) return;
    if (viewObserver) viewObserver.disconnect();
    observedCount = 0;
    viewObserver = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const a = en.target;
          viewObserver.unobserve(a);
          if (observedCount < 12) {
            observedCount += 1;
            prefetch(a.href);
          }
        }
      },
      { rootMargin: '120px' }
    );
    document.querySelectorAll('#app-main a.photo-card, #app-main a.hub-sub-card, #app-main a.cat-rail__link').forEach((a) => {
      if (isInternal(a)) viewObserver.observe(a);
    });
  };

  const closeSuggest = () => {
    const box = document.getElementById('search-suggest');
    if (box) {
      box.setAttribute('hidden', 'hidden');
      box.replaceChildren();
    }
  };

  const swapHtml = (html, preserveRail) => {
    const cur = document.getElementById('app-main');
    if (!cur || !html) return false;
    const oldRail = preserveRail ? document.getElementById('facet-rail') : null;
    const railTop = oldRail ? oldRail.scrollTop : 0;
    const tpl = document.createElement('template');
    tpl.innerHTML = html.trim();
    const next = tpl.content.firstElementChild;
    if (!next || next.id !== 'app-main') return false;
    // The site was updated while this tab was open, so the new page needs the new styles and scripts too.
    if (next.getAttribute('data-version') !== VERSION) return false;
    cur.replaceWith(next);
    syncHeader(next);
    closeSuggest();
    setupViewportPrefetch();
    hydrateWarehouseStock();
    prefetchModel();
    if (preserveRail) {
      const newRail = document.getElementById('facet-rail');
      if (newRail) newRail.scrollTop = railTop;
    }
    return true;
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
    const html = await prefetch(href);
    if (seq !== navSeq) return;
    if (!html || !swapHtml(html, preserveRail)) {
      location.href = href;
      return;
    }
    if (push) history.pushState({ y: 0 }, '', href);
    if (!preserveRail) {
      window.scrollTo(0, scrollY);
      if (scrollY > 0) requestAnimationFrame(() => window.scrollTo(0, scrollY));
    }
  };

  // Live as-you-type autocomplete (/api/suggest?q=...) using safe DOM node builders (zero innerHTML!)
  let suggestSeq = 0;
  let suggestIdx = -1;
  let suggestTimer = null;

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
      } else if (e.key === 'Escape') {
        closeSuggest();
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
    navigate(a.href, { push: true, scrollY: 0, preserveRail: a.hasAttribute('data-preserve-rail') });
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
  let viewerRuntime = null;
  const loadViewerRuntime = () => {
    if (!document.createElement('canvas').getContext('webgl2')) return Promise.reject(new Error('No WebGL2'));
    viewerRuntime ||= Promise.all([
      loadScript(versioned('/js/blood-gpu.min.js')),
      loadScript(versioned('/js/blood-dom.min.js')),
      preload(versioned('/cad3d.wasm')),
    ]);
    return viewerRuntime;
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
    navigate(a.href, { push: true, scrollY: 0, preserveRail: a.hasAttribute('data-preserve-rail') });
  });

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
      const orig = btn ? btn.textContent : '';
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
          if (btn) {
            btn.textContent = 'Added ✓';
            btn.classList.add('is-added');
            setTimeout(() => {
              btn.textContent = orig;
              btn.classList.remove('is-added');
            }, 900);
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

  // Boot: hydrate decoupled cached shell session state + start viewport prefetch observer
  const bootMain = document.getElementById('app-main');
  if (bootMain && bootMain.getAttribute('data-shell-cached') === '1') {
    refreshSession();
  }
  setupViewportPrefetch();
  hydrateWarehouseStock();
  prefetchModel();
})();
