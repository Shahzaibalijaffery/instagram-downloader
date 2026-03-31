// Post grid + /p/permalink: reads shortcode from a[href^="/p/…"] (or URL on permalink pages),
// requests getVideoData({ shortcode }), injects a compact download control when the tile is visible.
// Depends on ig-dl-ui.js. Skips dedicated /reel/CODE and /reels/CODE viewers (reel-download-button.js).

(function () {
  const DL = window.__IG_DL_UI__;
  if (!DL) return;

  const {
    MENU_OPEN_CLASS,
    ensureSharedStyles,
    closeMenu,
    openMenu,
    renderQualityMenu,
    createReelStyleDownloadControl,
  } = DL;

  const ATTR_BOUND = "data-ig-dl-post-bound";
  const ATTR_BTN = "data-ig-dl-post-btn";
  const ATTR_PAGE_MOUNT = "data-ig-dl-post-permalink";

  const EXTRA_STYLE_ID = "ig-dl-post-extra-style";

  let intersectionObserver = null;
  let scanScheduled = false;
  let pageBarScheduled = false;

  function isDedicatedReelViewerPath() {
    try {
      const p = (location.pathname || "/").replace(/\/+$/, "") || "/";
      return /^\/reels?\/[^/]+$/i.test(p);
    } catch {
      return true;
    }
  }

  function shortcodeFromPath() {
    try {
      const p = (location.pathname || "/").replace(/\/+$/, "") || "/";
      const m = p.match(/^\/p\/([^/?#]+)$/i);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function shortcodeFromHref(href) {
    if (!href || typeof href !== "string") return "";
    try {
      const p =
        new URL(href, location.origin).pathname.replace(/\/+$/, "") || "/";
      const m = p.match(/^\/p\/([^/?#]+)$/i);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function extractPostShortcodeFromArticle(article) {
    const links = article.querySelectorAll('a[href*="/p/"]');
    for (let i = 0; i < links.length; i++) {
      const c = shortcodeFromHref(links[i].getAttribute("href"));
      if (c) return c;
    }
    return "";
  }

  function findEngagementBarFromShare(el) {
    let cur = el;
    for (let i = 0; i < 15 && cur; i++) {
      cur = cur.parentElement;
      if (!cur || cur.children.length < 4) continue;
      const children = [...cur.children];
      const hasLike = children.some((c) =>
        c.querySelector('[aria-label="Like"]'),
      );
      const hasComment = children.some((c) =>
        c.querySelector('[aria-label="Comment"]'),
      );
      const hasShare = children.some((c) =>
        c.querySelector('[aria-label="Share"]'),
      );
      if (hasLike && hasComment && hasShare) return cur;
    }
    return null;
  }

  function findEngagementBar() {
    const shares = [...document.querySelectorAll('[aria-label="Share"]')];
    for (let i = 0; i < shares.length; i++) {
      const bar = findEngagementBarFromShare(shares[i]);
      if (bar) {
        const r = bar.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return bar;
      }
    }
    return null;
  }

  /** Like/Comment/Share flex row inside a feed/profile article (div.x6s0dn4.x78zum5…). */
  function findEngagementRowInArticle(article) {
    if (!article) return null;
    const shares = article.querySelectorAll(
      'svg[aria-label="Share"], [aria-label="Share"]',
    );
    for (let i = 0; i < shares.length; i++) {
      const bar = findEngagementBarFromShare(shares[i]);
      if (bar && article.contains(bar)) {
        const r = bar.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return bar;
      }
    }
    return null;
  }

  function ensurePostExtraStyles() {
    if (document.getElementById(EXTRA_STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = EXTRA_STYLE_ID;
    s.textContent = `
      .ig-dl-post-corner { pointer-events: auto; }
      .ig-dl-post-corner .ig-dl-menu { right: 0; left: auto; bottom: calc(100% + 6px); }
      .ig-dl-post-inline {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
        position: relative;
        vertical-align: middle;
      }
    `;
    document.documentElement.appendChild(s);
  }

  function ensureArticlePositioning(article) {
    const cs = getComputedStyle(article);
    if (cs.position === "static") article.style.position = "relative";
  }

  function wireDownloadClick(menu, wrapper, btn, shortcode) {
    let docHandler = null;

    function removeDoc() {
      if (docHandler) {
        document.removeEventListener("click", docHandler);
        docHandler = null;
      }
    }

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (menu.classList.contains(MENU_OPEN_CLASS)) {
        closeMenu(menu, wrapper);
        removeDoc();
        return;
      }

      renderQualityMenu(menu, [], "");
      openMenu(menu, wrapper);
      docHandler = (ev) => {
        if (wrapper.contains(ev.target)) return;
        closeMenu(menu, wrapper);
        removeDoc();
      };
      document.addEventListener("click", docHandler);

      chrome.runtime.sendMessage(
        { action: "getVideoData", shortcode },
        (res) => {
          if (chrome.runtime.lastError) {
            renderQualityMenu(menu, [], "");
            return;
          }
          const v = res?.videos?.[0];
          if (!v?.urls?.length) {
            renderQualityMenu(menu, [], "");
            return;
          }
          renderQualityMenu(menu, v.urls, v.title || "Instagram Video");
        },
      );
    });

    btn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        btn.click();
      } else if (e.key === "Escape") {
        closeMenu(menu, wrapper);
        removeDoc();
      }
    });
  }

  function createPostDownloadControl(shortcode) {
    const { wrapper, btn, menu } = createReelStyleDownloadControl({
      attr: ATTR_BTN,
      attrValue: "1",
      extraWrapperClass: "ig-dl-post-corner",
    });
    wireDownloadClick(menu, wrapper, btn, shortcode);
    return wrapper;
  }

  function mountGridButton(article, shortcode) {
    if (article.getAttribute("data-ig-dl-mounting") === "1") return;
    article.setAttribute("data-ig-dl-mounting", "1");
    chrome.runtime.sendMessage({ action: "getVideoData", shortcode }, (res) => {
      article.removeAttribute("data-ig-dl-mounting");
      if (chrome.runtime.lastError || !res?.videos?.length) return;
      if (!article.isConnected || article.querySelector("[" + ATTR_BTN + "]"))
        return;
      ensureSharedStyles();
      ensurePostExtraStyles();

      const wrap = createPostDownloadControl(shortcode);
      const row = findEngagementRowInArticle(article);
      if (row) {
        wrap.classList.add("ig-dl-post-inline");
        row.appendChild(wrap);
      } else {
        ensureArticlePositioning(article);
        wrap.style.cssText = "position:absolute;top:8px;right:8px;z-index:6;";
        article.appendChild(wrap);
      }
    });
  }

  function mountPermalinkBar() {
    if (isDedicatedReelViewerPath()) return;
    const code = shortcodeFromPath();
    if (!code) return;
    if (document.querySelector("[" + ATTR_PAGE_MOUNT + "]")) return;

    const bar = findEngagementBar();
    if (!bar) return;

    chrome.runtime.sendMessage(
      { action: "getVideoData", shortcode: code },
      (res) => {
        if (chrome.runtime.lastError || !res?.videos?.length) return;
        if (document.querySelector("[" + ATTR_PAGE_MOUNT + "]")) return;
        if (!bar.isConnected) return;

        ensureSharedStyles();
        ensurePostExtraStyles();

        const wrap = createPostDownloadControl(code);
        wrap.setAttribute(ATTR_PAGE_MOUNT, "1");
        wrap.classList.add("ig-dl-post-inline");
        bar.appendChild(wrap);
      },
    );
  }

  function ensureIntersectionObserver() {
    if (intersectionObserver) return;
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (isDedicatedReelViewerPath()) return;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry.isIntersecting) continue;
          const article = entry.target;
          if (!(article instanceof HTMLElement)) continue;
          if (article.querySelector("[" + ATTR_BTN + "]")) continue;
          const code = article.getAttribute("data-ig-dl-shortcode");
          if (!code) continue;
          mountGridButton(article, code);
        }
      },
      { root: null, rootMargin: "100px 0px", threshold: 0.02 },
    );
  }

  function scanArticles() {
    if (isDedicatedReelViewerPath()) return;
    const articles = document.querySelectorAll("article");
    for (let i = 0; i < articles.length; i++) {
      const article = articles[i];
      if (article.hasAttribute(ATTR_BOUND)) continue;
      const code = extractPostShortcodeFromArticle(article);
      if (!code) continue;
      article.setAttribute(ATTR_BOUND, "1");
      article.setAttribute("data-ig-dl-shortcode", code);
      ensureIntersectionObserver();
      intersectionObserver.observe(article);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      scanArticles();
    });
  }

  function schedulePermalinkBar() {
    if (pageBarScheduled) return;
    pageBarScheduled = true;
    requestAnimationFrame(() => {
      pageBarScheduled = false;
      mountPermalinkBar();
    });
  }

  function clearPermalinkMounts() {
    document
      .querySelectorAll("[" + ATTR_PAGE_MOUNT + "]")
      .forEach((n) => n.remove());
  }

  function onRouteChange() {
    clearPermalinkMounts();
    document.querySelectorAll("[" + ATTR_BTN + "]").forEach((n) => n.remove());
    document.querySelectorAll("article[" + ATTR_BOUND + "]").forEach((a) => {
      a.removeAttribute(ATTR_BOUND);
      a.removeAttribute("data-ig-dl-shortcode");
      a.removeAttribute("data-ig-dl-mounting");
    });
    if (intersectionObserver) {
      intersectionObserver.disconnect();
      intersectionObserver = null;
    }
    scheduleScan();
    schedulePermalinkBar();
  }

  window.addEventListener("popstate", () => setTimeout(onRouteChange, 40));

  const _push = history.pushState;
  history.pushState = function () {
    const r = _push.apply(this, arguments);
    setTimeout(onRouteChange, 40);
    return r;
  };
  const _replace = history.replaceState;
  history.replaceState = function () {
    const r = _replace.apply(this, arguments);
    setTimeout(onRouteChange, 40);
    return r;
  };

  const mo = new MutationObserver(() => {
    if (isDedicatedReelViewerPath()) return;
    scheduleScan();
    if (shortcodeFromPath()) schedulePermalinkBar();
  });
  mo.observe(document.body, { childList: true, subtree: true });

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.type !== "INSTAGRAM_VIDEO_DATA") return;
    if (isDedicatedReelViewerPath()) return;
    document
      .querySelectorAll("article[" + ATTR_BOUND + "]")
      .forEach((article) => {
        if (article.querySelector("[" + ATTR_BTN + "]")) return;
        const r = article.getBoundingClientRect();
        const vh = window.innerHeight || 0;
        if (r.bottom < 0 || r.top > vh) return;
        const code = article.getAttribute("data-ig-dl-shortcode");
        if (code) mountGridButton(article, code);
      });
    if (shortcodeFromPath()) schedulePermalinkBar();
  });

  scheduleScan();
  schedulePermalinkBar();
})();
