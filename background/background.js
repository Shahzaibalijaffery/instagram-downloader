// Instagram Video Downloader — Background Service Worker
// Video data comes from HTML document interception (content script).

const videoData = {}; // tabId → { videos: {videoId: {...}}, activeVideoId }

// ─── Download progress notifications ─────────────────────────
const downloadMeta = {}; // chrome.downloads id -> { tabId, filename, quality }

// Chrome MV3 uses chrome.action; Firefox MV2 uses chrome.browserAction.
const actionApi = chrome.action || chrome.browserAction;

// ─── URL Helpers ──────────────────────────────────────────────

function isInstagramUrl(pageUrl) {
  if (!pageUrl) return false;
  try {
    const h = new URL(pageUrl).hostname.toLowerCase();
    return h === "instagram.com" || h.endsWith(".instagram.com");
  } catch {
    return false;
  }
}

// On a single reel/post URL, prefer the primary prefetch entry (index 0) so the sidebar clip does not steal focus.
function shouldFilterVideosByPage(pageUrl) {
  if (!pageUrl || !isInstagramUrl(pageUrl)) return false;
  try {
    const path = new URL(pageUrl).pathname.replace(/\/+$/, "") || "/";
    return /^\/reels?\/[^/]+/.test(path);
  } catch {
    return false;
  }
}

/** Shortcode from /reel/CODE, /reels/CODE, /p/CODE, /tv/CODE (matches in-page videoId when using shortcodes). */
function shortcodeFromInstagramPageUrl(pageUrl) {
  if (!pageUrl || !isInstagramUrl(pageUrl)) return "";
  try {
    const path = new URL(pageUrl).pathname.replace(/\/+$/, "") || "/";
    const m = path.match(/^\/(?:reel|reels|p|tv)\/([^/?#]+)$/i);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

/** Strict match for optional getVideoData.shortcode (no fallback to full tab list). */
function filterVideosByExplicitShortcode(videos, code) {
  const list = videos || [];
  const c = String(code || "").trim();
  if (!c) return list;
  const byId = list.filter((v) => v.videoId === c);
  if (byId.length) return byId;
  const needle = `/${c}/`;
  const byPermalink = list.filter(
    (v) => typeof v.permalink === "string" && v.permalink.includes(needle),
  );
  return byPermalink.length ? byPermalink : [];
}

function filterVideosForTabUrl(videos, pageUrl) {
  const list = videos || [];
  const code = shortcodeFromInstagramPageUrl(pageUrl);
  if (!code) return list;
  const narrowed = filterVideosByExplicitShortcode(list, code);
  return narrowed.length ? narrowed : list;
}

// ─── Per-Tab Storage ──────────────────────────────────────────

function getTab(tabId) {
  if (!videoData[tabId]) videoData[tabId] = { videos: {}, activeVideoId: null };
  return videoData[tabId];
}

function ensureVideo(tab, videoId) {
  if (!tab.videos[videoId]) {
    tab.videos[videoId] = {
      videoId,
      title: "",
      author: "",
      permalink: "",
      duration: 0,
      thumbnail: "",
      reelPrefetchIndex: null,
      urls: [],
    };
  }
  return tab.videos[videoId];
}

// Store rich video data from content-script interception
function storeInterceptedVideo(tabId, info) {
  const tab = getTab(tabId);
  const v = ensureVideo(tab, info.videoId);

  if (info.title) v.title = info.title;
  if (info.author) v.author = info.author;
  if (info.permalink) v.permalink = info.permalink;
  if (info.duration) v.duration = info.duration;
  if (info.thumbnail) v.thumbnail = info.thumbnail;
  if (info.reelPrefetchIndex != null) {
    const next = info.reelPrefetchIndex;
    if (v.reelPrefetchIndex == null || next < v.reelPrefetchIndex) v.reelPrefetchIndex = next;
  }

  for (const u of info.urls) {
    const key = `${u.quality}-${u.type}`;
    const idx = v.urls.findIndex((e) => `${e.quality}-${e.type}` === key);
    if (idx >= 0) {
      v.urls[idx] = { ...u, timestamp: Date.now() };
    } else {
      v.urls.push({ ...u, timestamp: Date.now() });
    }
  }

  if (info.reelPrefetchIndex === 0) tab.activeVideoId = info.videoId;
  else if (tab.activeVideoId == null) tab.activeVideoId = info.videoId;

  persist(tabId);
  updateBadge(tabId);
  console.log(
    `[Instagram] Video ${info.videoId}: ${v.urls.length} URLs, title="${(v.title || "").substring(0, 50)}"`,
  );
}

function persist(tabId) {
  if (!videoData[tabId]) return;
  chrome.storage.local.set({ [`vd_${tabId}`]: videoData[tabId] });
}

function restore(tabId, cb) {
  chrome.storage.local.get([`vd_${tabId}`], (r) => {
    const stored = r[`vd_${tabId}`];
    if (stored?.videos && Object.keys(stored.videos).length)
      videoData[tabId] = stored;
    cb(videoData[tabId] || { videos: {}, activeVideoId: null });
  });
}

function updateBadge(tabId) {
  const tab = videoData[tabId];
  const count = tab ? Object.keys(tab.videos).length : 0;
  if (!actionApi) return;
  actionApi.setBadgeText({ text: count > 0 ? String(count) : "", tabId });
  if (count > 0) actionApi.setBadgeBackgroundColor({ color: "#667eea", tabId });
}

// ─── Message Handler ──────────────────────────────────────────

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req.action === "ping") {
    sendResponse({ ok: true });
    return;
  }

  // Rich video data from Instagram HTML document (content script)
  if (req.action === "INSTAGRAM_VIDEO_DATA") {
    const tabId = sender?.tab?.id;
    if (!tabId || !req.videos) {
      sendResponse({ ok: false, reason: !tabId ? "no tab" : "no videos" });
      return;
    }
    for (const video of req.videos) {
      if (video.videoId) storeInterceptedVideo(tabId, video);
    }
    sendResponse({ ok: true });
    return;
  }

  // Popup or content script requesting video data (content script may omit tabId → use sender tab)
  if (req.action === "getVideoData") {
    const tabId = req.tabId ?? sender?.tab?.id;
    if (!tabId) {
      sendResponse({ videos: [] });
      return true;
    }

    const finish = (data) => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError || !tab) {
          sendResponse({ videos: Object.values(data.videos || {}) });
          return;
        }

        let videos = Object.values(data.videos || {});
        const requestedCode =
          typeof req.shortcode === "string" ? req.shortcode.trim() : "";

        if (requestedCode) {
          videos = filterVideosByExplicitShortcode(videos, requestedCode);
        } else {
          const pathCode = shortcodeFromInstagramPageUrl(tab.url);
          if (pathCode) {
            videos = filterVideosForTabUrl(videos, tab.url);
          }
        }

        const filterByPage = shouldFilterVideosByPage(tab.url);
        const pathCodeForHeuristic = requestedCode
          ? ""
          : shortcodeFromInstagramPageUrl(tab.url);
        // If the URL shortcode already resolved to a single clip, do not re-filter by prefetch index
        // (GraphQL entries use reelPrefetchIndex null and would be dropped).
        const usePrefetchHeuristic =
          filterByPage &&
          !requestedCode &&
          (!pathCodeForHeuristic || videos.length > 1);

        if (usePrefetchHeuristic) {
          const primary = videos.filter((v) => v.reelPrefetchIndex === 0);
          if (primary.length) videos = primary;
          else if (data.activeVideoId) {
            const f = videos.filter((v) => v.videoId === data.activeVideoId);
            if (f.length) videos = f;
          }
        }

        sendResponse({ videos });
      });
    };

    if (videoData[tabId] && Object.keys(videoData[tabId].videos).length) {
      finish(videoData[tabId]);
    } else {
      restore(tabId, finish);
    }
    return true;
  }

  // Download request from popup
  if (req.action === "download") {
    const tabId = req.tabId ?? sender?.tab?.id;

    chrome.downloads.download(
      {
        url: req.url,
        filename: req.filename || "instagram_video.mp4",
        saveAs: true,
      },
      (id) => {
        if (id == null) {
          sendResponse({ downloadId: id });
          return;
        }

        // Track download meta for progress notifications.
        if (tabId != null) {
          downloadMeta[id] = {
            tabId,
            filename: req.filename || "Instagram Video",
            quality: req.quality || "",
          };
          // Initial notification card bound to the real downloadId.
          try {
            chrome.tabs.sendMessage(tabId, {
              action: "fbShowDownloadNotification",
              downloadId: id,
              filename: req.filename || "Instagram Video",
              quality: req.quality || "",
            });
          } catch {}
        }

        sendResponse({ downloadId: id });
      },
    );
    return true;
  }
});

// ─── Download progress forwarding ─────────────────────────────
if (chrome.downloads && chrome.downloads.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    const downloadId = delta.id;
    if (downloadId == null) return;
    const meta = downloadMeta[downloadId];

    // Forward progress to the tab that started the download.
    if (meta) {
      const tabId = meta.tabId;

      chrome.downloads.search({ id: downloadId }, (items) => {
        if (chrome.runtime.lastError || !items || !items.length) return;
        const item = items[0];

        const totalBytes =
          item.totalBytes != null ? item.totalBytes : undefined;
        const bytesReceived =
          item.bytesReceived != null ? item.bytesReceived : undefined;

        let progress = 0;
        if (
          typeof totalBytes === "number" &&
          totalBytes > 0 &&
          typeof bytesReceived === "number" &&
          bytesReceived >= 0
        ) {
          progress = Math.max(
            0,
            Math.min(100, Math.round((bytesReceived / totalBytes) * 100)),
          );
        }

        const status = item.state || "";

        try {
          chrome.tabs.sendMessage(tabId, {
            action: "fbDownloadProgress",
            downloadId,
            filename: meta.filename,
            quality: meta.quality,
            progress,
            status,
          });
        } catch {}

        if (status && status !== "in_progress") {
          delete downloadMeta[downloadId];
        }
      });
    }
  });
}

// ─── Tab Lifecycle ────────────────────────────────────────────

chrome.tabs.onRemoved.addListener((tabId) => {
  delete videoData[tabId];
  chrome.storage.local.remove([`vd_${tabId}`]);
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url && !isInstagramUrl(info.url)) {
    delete videoData[tabId];
    chrome.storage.local.remove([`vd_${tabId}`]);
    updateBadge(tabId);
  }
});
