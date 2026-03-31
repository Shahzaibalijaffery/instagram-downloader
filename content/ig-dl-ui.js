// Shared quality menu + styles for Instagram download UIs (reel bar, post grid).
// Loaded before reel-download-button.js and post-download-button.js.

(function () {
  const MENU_OPEN_CLASS = "ig-dl-menu-open";
  const SHARED_STYLE_ID = "ig-dl-shared-ui-style";

  function qOrder(q) {
    const map = {
      "1080p": 10,
      HD: 9,
      "720p": 8,
      "480p": 7,
      "360p": 6,
      "270p": 5,
      "240p": 4,
      SD: 3,
      "180p": 2,
      MP4: 1,
    };
    if (map[q] != null) return map[q];
    const m = String(q || "").match(/^(\d+)p\b/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function progressiveRank(u) {
    if (!u) return 0;
    if (u.quality === "Audio") return -1;
    if (typeof u.bandwidth === "number" && u.bandwidth > 0) return u.bandwidth;
    const wh = (u.width || 0) * (u.height || 0);
    if (wh > 0) return wh;
    return qOrder(u.quality) * 100000;
  }

  function isAudioUrl(u) {
    if (u?.quality === "Audio") return true;
    const url = u?.url || "";
    return (
      /\.m4a($|\?)/i.test(url) ||
      /\.aac($|\?)/i.test(url) ||
      /\.mp3($|\?)/i.test(url) ||
      /\.ogg($|\?)/i.test(url) ||
      /\/audio\//i.test(url)
    );
  }

  function getQualityTag(u) {
    if (isAudioUrl(u)) return "AUDIO";
    if (u.type === "progressive") return "VIDEO";
    if (u.type === "dash") return "DASH";
    return null;
  }

  function normalizeUrls(urls) {
    const sorted = [...(urls || [])].sort((a, b) => {
      if (a.type === "progressive" && b.type !== "progressive") return -1;
      if (a.type !== "progressive" && b.type === "progressive") return 1;
      return progressiveRank(b) - progressiveRank(a);
    });
    const uniq = [];
    const seen = new Set();
    for (const u of sorted) {
      if (u.type !== "progressive") continue;
      const key = `${u.quality}-${u.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniq.push(u);
    }
    return uniq;
  }

  function ensureSharedStyles() {
    if (document.getElementById(SHARED_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = SHARED_STYLE_ID;
    style.textContent = `
      .ig-dl-wrapper { position: relative; overflow: visible !important; }
      .ig-dl-wrapper * { box-sizing: border-box; }
      .ig-dl-menu {
        position: absolute;
        right: 0;
        bottom: calc(100% + 6px);
        top: auto;
        min-width: 160px;
        max-width: calc(100vw - 16px);
        max-height: 260px;
        overflow: auto;
        padding: 6px 0;
        border-radius: 10px;
        background: rgba(24, 25, 26, 0.96);
        box-shadow: 0 10px 28px rgba(0,0,0,0.45);
        border: 1px solid rgba(255,255,255,0.08);
        z-index: 2147483647;
        display: none;
      }
      .ig-dl-menu.${MENU_OPEN_CLASS} { display: block; }
      .ig-dl-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        color: rgba(255,255,255,0.92);
        font: 600 13px/1.1 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
      }
      .ig-dl-item:hover { background: rgba(255,255,255,0.08); }
      .ig-dl-tag {
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        padding: 2px 6px;
        border-radius: 999px;
        background: rgba(255,255,255,0.12);
        color: rgba(255,255,255,0.92);
        flex: 0 0 auto;
      }
      .ig-dl-muted { opacity: 0.75; font-weight: 600; }
    `;
    document.documentElement.appendChild(style);
  }

  function closeMenu(menu, wrapper) {
    menu.classList.remove(MENU_OPEN_CLASS);
    wrapper.classList.remove(MENU_OPEN_CLASS);
  }

  function openMenu(menu, wrapper) {
    menu.classList.add(MENU_OPEN_CLASS);
    wrapper.classList.add(MENU_OPEN_CLASS);
  }

  /**
   * Reel-style download control + dropdown shell (matches Instagram action icons).
   * @param {{ attr?: string, attrValue?: string, extraWrapperClass?: string }} [opts]
   */
  function createReelStyleDownloadControl(opts) {
    opts = opts || {};
    const wrapper = document.createElement("div");
    if (opts.attr) wrapper.setAttribute(opts.attr, opts.attrValue ?? "1");
    wrapper.className =
      "x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xzboxd6 x14l7nz5";
    wrapper.classList.add("ig-dl-wrapper");
    if (opts.extraWrapperClass) wrapper.classList.add(opts.extraWrapperClass);

    const span = document.createElement("span");
    span.className =
      "html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x4k7w5x x1h91t0o x1h9r5lt x1jfb8zj xv2umb2 x1beo9mf xaigb6o x12ejxvf x3igimt xarpa2k xedcshv x1lytzrv x1t2pt76 x7ja8zs x1qrby5j";

    const btn = document.createElement("div");
    btn.setAttribute("aria-label", "Download");
    btn.setAttribute("role", "button");
    btn.setAttribute("tabindex", "0");
    btn.className =
      "x1i10hfl x1qjc9v5 xjbqb8w xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg x1ja2u2z x1t137rt x1fmog5m xu25z0z x140muxe xo1y3bh x3nfvp2 x1q0g3np x87ps6o x1lku1pv x1a2a7pz x1useyqa";
    btn.style.cursor = "pointer";

    btn.innerHTML = `
<div style="padding: 0px;" class="x1n2onr6 x1ja2u2z x9f619 x78zum5 xdt5ytf x2lah0s x193iq5w xz9dl7a xsag5q8">
  <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x1iyjqo2 x2lwn1j">
    <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w x6s0dn4 x1g0dm76 xpdmqnj x1gslohp x12nagc xzboxd6 x14l7nz5">
      <div class="x1ypdohk">
        <svg width="32px" height="32px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="#000000" stroke-width="1.548"><g stroke-width="0"></g><g stroke-linecap="round" stroke-linejoin="round"></g><g><path d="M12 12V19M12 19L9.75 16.6667M12 19L14.25 16.6667M6.6 17.8333C4.61178 17.8333 3 16.1917 3 14.1667C3 12.498 4.09438 11.0897 5.59198 10.6457C5.65562 10.6268 5.7 10.5675 5.7 10.5C5.7 7.46243 8.11766 5 11.1 5C14.0823 5 16.5 7.46243 16.5 10.5C16.5 10.5582 16.5536 10.6014 16.6094 10.5887C16.8638 10.5306 17.1284 10.5 17.4 10.5C19.3882 10.5 21 12.1416 21 14.1667C21 16.1917 19.3882 17.8333 17.4 17.8333" stroke="#ffffff" stroke-linecap="round" stroke-linejoin="round"></path></g></svg>
      </div>
    </div>
  </div>
</div>`;

    const menu = document.createElement("div");
    menu.className = "ig-dl-menu";
    menu.setAttribute("role", "list");

    span.appendChild(btn);
    wrapper.appendChild(span);
    wrapper.appendChild(menu);
    return { wrapper, btn, menu };
  }

  function renderQualityMenu(menu, urls, title) {
    menu.innerHTML = "";
    const items = normalizeUrls(urls);
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "ig-dl-item ig-dl-muted";
      empty.textContent = "No qualities yet";
      menu.appendChild(empty);
      return;
    }
    const closeCurrentMenu = () => {
      const wrapper = menu.closest(".ig-dl-wrapper");
      if (wrapper) closeMenu(menu, wrapper);
      else menu.classList.remove(MENU_OPEN_CLASS);
    };

    for (const u of items) {
      const item = document.createElement("div");
      item.className = "ig-dl-item";
      item.setAttribute("role", "option");
      const left = document.createElement("span");
      left.textContent = `${u.quality}`;
      const tag = getQualityTag(u);
      item.appendChild(left);
      if (tag) {
        const t = document.createElement("span");
        t.className = "ig-dl-tag";
        t.textContent = tag;
        item.appendChild(t);
      }
      item.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeCurrentMenu();
        const safeTitle = (title || "Instagram Video")
          .replace(/[\\/:*?"<>|]/g, "_")
          .slice(0, 80);
        chrome.runtime.sendMessage({
          action: "download",
          url: u.url,
          quality: u.quality,
          filename: `${safeTitle} - ${u.quality || "video"}.mp4`,
        });
      });
      menu.appendChild(item);
    }
  }

  window.__IG_DL_UI__ = {
    MENU_OPEN_CLASS,
    ensureSharedStyles,
    closeMenu,
    openMenu,
    renderQualityMenu,
    createReelStyleDownloadControl,
  };
})();
