// Injects an icon-only Download button into the Instagram reel action bar.
// Depends on ig-dl-ui.js (shared menu/styles).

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

  const INJECT_ATTR = "data-ig-dl-injected";
  let mountedBar = null;
  let ui = null;
  let scheduled = false;

  function isReelPage() {
    try {
      const path =
        (new URL(window.location.href).pathname || "/").replace(/\/+$/, "") ||
        "/";
      return /^\/reels?\/[^/]+/.test(path);
    } catch {
      return false;
    }
  }

  function findReelActionBarFromAny(el) {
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

  function findBestReelActionBar() {
    const shares = [...document.querySelectorAll('[aria-label="Share"]')];
    if (!shares.length) return null;

    const viewportHeight = window.innerHeight || 0;
    let best = null;
    let bestTop = Infinity;
    const fallbackCandidates = [];

    for (const share of shares) {
      const bar = findReelActionBarFromAny(share);
      if (!bar) continue;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < 0 || rect.top > viewportHeight) continue;

      if (rect.top >= 0) {
        if (rect.top < bestTop) {
          bestTop = rect.top;
          best = bar;
        }
      } else {
        fallbackCandidates.push({ bar, rect });
      }
    }

    if (best) return best;

    let bestScore = Infinity;
    const targetCy = viewportHeight * 0.4;
    for (const { bar, rect } of fallbackCandidates) {
      const cy = rect.top + rect.height / 2;
      const dist = Math.abs(cy - targetCy);
      if (dist < bestScore) {
        bestScore = dist;
        best = bar;
      }
    }
    return best;
  }

  /** Place download as 3rd-to-last child (two native controls after it, e.g. …, Download, X, Y). */
  function insertReelDownloadThirdLast(bar, wrapper) {
    if (!bar || !wrapper) return;
    const others = [...bar.children].filter((c) => c !== wrapper);
    if (others.length < 2) {
      if (others.length === 1) {
        bar.insertBefore(wrapper, others[0]);
      } else {
        bar.appendChild(wrapper);
      }
      return;
    }
    const anchor = others[others.length - 2];
    bar.insertBefore(wrapper, anchor);
  }

  function createDownloadButtonWithMenu() {
    return createReelStyleDownloadControl({
      attr: INJECT_ATTR,
      attrValue: "1",
    });
  }

  function requestCurrentVideoData(cb) {
    chrome.runtime.sendMessage({ action: "getVideoData" }, (res) => {
      if (chrome.runtime.lastError || !res?.videos?.length) {
        cb(null);
        return;
      }
      cb(res.videos[0]);
    });
  }

  function getOrCreateUI() {
    if (ui && ui.wrapper?.isConnected) return ui;
    ui = createDownloadButtonWithMenu();

    function docClick(e) {
      if (ui.wrapper.contains(e.target)) return;
      closeMenu(ui.menu, ui.wrapper);
      document.removeEventListener("click", docClick);
    }

    ui.btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      const isOpen = ui.menu.classList.contains(MENU_OPEN_CLASS);
      if (isOpen) {
        closeMenu(ui.menu, ui.wrapper);
        document.removeEventListener("click", docClick);
        return;
      }

      renderQualityMenu(ui.menu, [], "");
      openMenu(ui.menu, ui.wrapper);
      document.addEventListener("click", docClick);

      requestCurrentVideoData((video) => {
        if (!video) {
          renderQualityMenu(ui.menu, [], "");
          return;
        }
        renderQualityMenu(
          ui.menu,
          video.urls || [],
          video.title || "Instagram Video",
        );
      });
    });

    ui.btn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ui.btn.click();
      } else if (e.key === "Escape") {
        closeMenu(ui.menu, ui.wrapper);
      }
    });

    return ui;
  }

  function mountIntoBestBar() {
    if (!isReelPage()) return;
    ensureSharedStyles();

    const bar = findBestReelActionBar();
    if (!bar) return;

    const { wrapper, menu } = getOrCreateUI();

    document.querySelectorAll("[" + INJECT_ATTR + "]").forEach((n) => {
      if (n !== wrapper) n.remove();
    });

    requestCurrentVideoData((video) => {
      if (!isReelPage()) return;

      if (!video) {
        if (wrapper.isConnected) wrapper.remove();
        mountedBar = null;
        return;
      }

      if (mountedBar !== bar) {
        closeMenu(menu, wrapper);
        mountedBar = bar;
      }
      insertReelDownloadThirdLast(bar, wrapper);
    });
  }

  function scheduleMount() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      mountIntoBestBar();
    });
  }

  function wireUrlChangeHandlers() {
    const fire = () => {
      document
        .querySelectorAll(".ig-dl-menu." + MENU_OPEN_CLASS)
        .forEach((m) => m.classList.remove(MENU_OPEN_CLASS));
      document
        .querySelectorAll(".ig-dl-wrapper." + MENU_OPEN_CLASS)
        .forEach((w) => w.classList.remove(MENU_OPEN_CLASS));
      mountedBar = null;
      scheduleMount();
    };

    window.addEventListener("popstate", fire);

    const origPush = history.pushState;
    history.pushState = function (...args) {
      const r = origPush.apply(this, args);
      setTimeout(fire, 50);
      return r;
    };
    const origReplace = history.replaceState;
    history.replaceState = function (...args) {
      const r = origReplace.apply(this, args);
      setTimeout(fire, 50);
      return r;
    };
  }

  wireUrlChangeHandlers();

  const observer = new MutationObserver(() => {
    if (!isReelPage()) return;
    scheduleMount();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  window.addEventListener(
    "scroll",
    () => {
      if (!isReelPage()) return;
      scheduleMount();
    },
    { passive: true },
  );
  window.addEventListener("resize", () => {
    if (!isReelPage()) return;
    scheduleMount();
  });

  if (isReelPage()) scheduleMount();
})();
