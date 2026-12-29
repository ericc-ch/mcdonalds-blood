/* McMaster-Blood tiny navigation layer (~2.6 KB):
 * - Hover/focus HTML partial prefetch + image preload
 * - Primary-button mousedown navigation with in-place #app-main DOM swap
 * - History URL & scroll position restoration (plus facet-rail scroll preservation)
 * - Progressive-enhancement inline Add-to-Order + sample BOM helper
 */
(() => {
  const cache = new Map();
  const imgDone = new Set();
  const MAX_CACHE = 48;
  const TTL_MS = 30000;
  let lastDownHref = null;
  let lastDownAt = 0;

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  history.replaceState({ y: window.scrollY }, '', location.href);

  const isInternal = (a) => {
    if (!a || !a.href || a.target || a.hasAttribute('download')) return false;
    const u = new URL(a.href, location.origin);
    return u.origin === location.origin && !u.pathname.startsWith('/assets/') && !u.pathname.startsWith('/img/');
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
    const key = new URL(href, location.origin).pathname + new URL(href, location.origin).search;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.ts < TTL_MS) return hit.p;
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    const p = fetch(toPartialUrl(href), { headers: { 'X-Partial': '1' }, credentials: 'same-origin' })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    cache.set(key, { ts: Date.now(), p });
    return p;
  };

  const syncHeader = (main) => {
    const t = main.getAttribute('data-title');
    if (t) document.title = t;
    const c = main.getAttribute('data-cart-count');
    const badge = document.getElementById('header-cart-count');
    if (badge && c !== null) badge.textContent = c;
    const q = main.getAttribute('data-q');
    const inp = document.getElementById('global-search');
    if (inp && document.activeElement !== inp && q !== null) inp.value = q;
    const nav = main.getAttribute('data-nav') || '';
    document.querySelectorAll('.topnav__link').forEach((el) => {
      const h = el.getAttribute('href');
      const on = (nav === 'catalog' && h === '/') || (nav === 'quick-order' && h === '/quick-order') || (nav === 'orders' && h === '/orders');
      el.classList.toggle('is-active', on);
    });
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
    cur.replaceWith(next);
    syncHeader(next);
    if (preserveRail) {
      const newRail = document.getElementById('facet-rail');
      if (newRail) newRail.scrollTop = railTop;
    }
    return true;
  };

  const navigate = async (href, opts = {}) => {
    const { push = true, scrollY = 0, preserveRail = false } = opts;
    if (push) history.replaceState({ y: window.scrollY }, '', location.href);
    const html = await prefetch(href);
    if (!html || !swapHtml(html, preserveRail)) {
      location.href = href;
      return;
    }
    if (push) history.pushState({ y: 0 }, '', href);
    if (!preserveRail) window.scrollTo(0, scrollY);
  };

  // Hover & keyboard focus prefetching (HTML + card images)
  const onHover = (e) => {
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

  // Suppress duplicate click after mousedown, handle keyboard Enter click
  document.addEventListener('click', (e) => {
    const fillBtn = e.target && e.target.closest ? e.target.closest('[data-fill-sample]') : null;
    if (fillBtn) {
      const ta = document.getElementById('bom-textarea');
      if (ta) { ta.value = fillBtn.getAttribute('data-fill-sample') || ''; ta.focus(); }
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
    if (form.hasAttribute('data-nav-form')) {
      e.preventDefault();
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
          const cnt = r.headers.get('X-Cart-Count');
          const badge = document.getElementById('header-cart-count');
          if (badge && cnt !== null) badge.textContent = cnt;
          cache.delete('/cart');
          if (btn) {
            btn.textContent = 'Added ✓';
            btn.classList.add('is-added');
            setTimeout(() => { btn.textContent = orig; btn.classList.remove('is-added'); }, 900);
          }
          return;
        }
      } catch (_) {}
      form.submit();
    }
  });

  // Back/Forward popstate with exact scroll restoration
  window.addEventListener('popstate', (e) => {
    const y = (e.state && typeof e.state.y === 'number') ? e.state.y : 0;
    navigate(location.href, { push: false, scrollY: y });
  });
})();
