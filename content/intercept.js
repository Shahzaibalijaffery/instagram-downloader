// Runs in MAIN world — patches fetch/XHR to intercept Instagram document (HTML) responses,
// parses embedded JSON (e.g. all_video_dash_prefetch_representations), normalizes to shared video shape.

(function () {
  const VIDEO_MESSAGE_TYPE = "INSTAGRAM_VIDEO_DATA";

  function isInstagramHost(url) {
    if (!url || typeof url !== "string") return false;
    try {
      const u = new URL(url, window.location.origin);
      const h = u.hostname.toLowerCase();
      return h === "instagram.com" || h.endsWith(".instagram.com");
    } catch {
      return false;
    }
  }

  /** HTML navigation responses we scan for embedded video prefetch JSON */
  function isInstagramDocumentUrlToProcess(url) {
    if (!isInstagramHost(url)) return false;
    try {
      const u = new URL(url, window.location.origin);
      const p = u.pathname || "/";
      if (p.includes("/graphql/")) return false;
      if (/\/api\//i.test(p)) return false;
      const path = p.replace(/\/+$/, "") || "/";
      if (path === "/" || path === "") return true;
      return /^\/(reel|reels|p|tv|stories)\//i.test(path);
    } catch {
      return false;
    }
  }

  /** POST https://www.instagram.com/graphql/query */
  function isInstagramGraphqlUrl(url) {
    if (!url || typeof url !== "string") return false;
    if (!isInstagramHost(url)) return false;
    try {
      const p = new URL(url, window.location.origin).pathname.replace(/\/+$/, "") || "/";
      return p === "/graphql/query" || p.endsWith("/graphql/query");
    } catch {
      return false;
    }
  }

  function parseDashManifestXml(xmlStr) {
    const urls = [];
    if (!xmlStr || typeof xmlStr !== "string") return urls;
    try {
      const doc = new DOMParser().parseFromString(xmlStr, "text/xml");
      if (doc.querySelector("parsererror")) return urls;
      for (const rep of doc.querySelectorAll("Representation")) {
        const mime = (rep.getAttribute("mimeType") || "").toLowerCase();
        const baseEl = rep.querySelector("BaseURL");
        const raw = baseEl?.textContent?.trim();
        if (!raw) continue;
        const url = raw.replace(/&amp;/g, "&");
        const bw = parseInt(rep.getAttribute("bandwidth") || "0", 10) || 0;
        const w = parseInt(rep.getAttribute("width") || "0", 10) || 0;
        const h = parseInt(rep.getAttribute("height") || "0", 10) || 0;
        const label = rep.getAttribute("FBQualityLabel") || "";
        if (mime.includes("video")) {
          const quality =
            label ||
            (w && h ? `${Math.min(w, h)}p (${w}×${h})` : bw ? `${Math.round(bw / 1000)}k DASH` : "video");
          urls.push({ url, quality, type: "progressive", bandwidth: bw, width: w, height: h });
        } else if (mime.includes("audio")) {
          urls.push({ url, quality: "Audio", type: "progressive", bandwidth: bw, width: 0, height: 0 });
        }
      }
    } catch (_) {}
    return urls;
  }

  /** Instagram post/reel shortcodes are URL-safe; skip obvious non-shortcodes from other JSON keys. */
  function isPlausibleShortcode(s) {
    if (!s || typeof s !== "string") return false;
    const len = s.length;
    if (len < 3 || len > 40) return false;
    return /^[A-Za-z0-9_-]+$/.test(s);
  }

  /** Map media pk (matches prefetch video_id) → shortcode from embedded HTML/JSON. */
  function buildPkToCodeMapFromHtml(html) {
    const map = new Map();
    if (!html || typeof html !== "string") return map;
    const re1 = /"code"\s*:\s*"([A-Za-z0-9_-]+)"\s*,\s*"pk"\s*:\s*"([0-9]+)"/g;
    let m;
    while ((m = re1.exec(html)) !== null) {
      if (isPlausibleShortcode(m[1])) map.set(m[2], m[1]);
    }
    const re2 = /"pk"\s*:\s*"([0-9]+)"\s*,\s*"code"\s*:\s*"([A-Za-z0-9_-]+)"/g;
    while ((m = re2.exec(html)) !== null) {
      if (isPlausibleShortcode(m[2])) map.set(m[1], m[2]);
    }
    return map;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function findMediaPkForShortcode(html, code) {
    if (!html || !code || !isPlausibleShortcode(code)) return null;
    const e = escapeRegExp(code);
    let x = html.match(new RegExp(`"code"\\s*:\\s*"${e}"\\s*,\\s*"pk"\\s*:\\s*"([0-9]+)"`));
    if (x) return x[1];
    x = html.match(new RegExp(`"pk"\\s*:\\s*"([0-9]+)"\\s*,\\s*"code"\\s*:\\s*"${e}"`));
    return x ? x[1] : null;
  }

  function shortcodeFromInstagramDocumentUrl(urlStr) {
    if (!urlStr || typeof urlStr !== "string") return "";
    try {
      const p = new URL(urlStr, "https://www.instagram.com").pathname.replace(/\/+$/, "") || "/";
      const x = p.match(/^\/(?:reel|reels|p|tv)\/([^/?#]+)$/i);
      return x && isPlausibleShortcode(x[1]) ? x[1] : "";
    } catch {
      return "";
    }
  }

  function looksLikeGraphqlVideoMedia(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return false;
    const has =
      (Array.isArray(o.video_versions) && o.video_versions.length > 0) ||
      (typeof o.video_dash_manifest === "string" && o.video_dash_manifest.indexOf("<MPD") !== -1);
    if (!has) return false;
    if (o.media_type != null && Number(o.media_type) !== 2) return false;
    return !!(o.pk || o.id);
  }

  function buildUrlsFromGraphqlMedia(media) {
    const urls = [];
    const seen = new Set();
    if (Array.isArray(media.video_versions)) {
      for (const vv of media.video_versions) {
        const u = vv?.url;
        if (!u || typeof u !== "string" || seen.has(u)) continue;
        seen.add(u);
        const w = parseInt(vv.width, 10) || 0;
        const h = parseInt(vv.height, 10) || 0;
        const t = vv.type != null ? String(vv.type) : "";
        const quality =
          w && h
            ? `${Math.min(w, h)}p (${w}×${h})` + (t ? ` · v${t}` : "")
            : `progressive` + (t ? ` · ${t}` : "");
        urls.push({ url: u, quality, type: "progressive", bandwidth: 0, width: w, height: h });
      }
    }
    if (typeof media.video_dash_manifest === "string" && media.video_dash_manifest.length > 50) {
      for (const du of parseDashManifestXml(media.video_dash_manifest)) {
        if (seen.has(du.url)) continue;
        seen.add(du.url);
        urls.push(du);
      }
    }
    return urls;
  }

  function graphqlMediaToVideo(media) {
    const urls = buildUrlsFromGraphqlMedia(media);
    if (!urls.length) return null;
    const pk = media.pk != null ? String(media.pk) : null;
    const idStr = media.id != null ? String(media.id) : null;
    const codeRaw = media.code != null ? String(media.code) : "";
    const code = isPlausibleShortcode(codeRaw) ? codeRaw : "";
    const videoId =
      code ||
      pk ||
      (idStr && idStr.includes("_") ? idStr.replace(/_.*/, "") : idStr);
    if (!videoId) return null;
    const pt = String(media.product_type || "").toLowerCase();
    const useReel = pt === "clips" || pt === "igtv";
    const permalink = code
      ? `https://www.instagram.com/${useReel ? "reel" : "p"}/${code}/`
      : "";
    const cap = media.caption?.text || "";
    const title = String(cap).split("\n")[0].trim().slice(0, 220);
    const author = media.user?.username || media.user?.full_name || "";
    const thumbnail = media.image_versions2?.candidates?.[0]?.url || "";
    const duration =
      typeof media.video_duration === "number"
        ? media.video_duration
        : typeof media.length === "number"
          ? media.length
          : 0;

    return {
      videoId,
      title,
      author,
      permalink,
      duration,
      thumbnail,
      reelPrefetchIndex: null,
      urls,
    };
  }

  function walkGraphqlForVideoMedia(obj, out, depth) {
    if (depth > 40 || obj == null) return;
    if (typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      for (const item of obj) walkGraphqlForVideoMedia(item, out, depth + 1);
      return;
    }
    if (looksLikeGraphqlVideoMedia(obj)) {
      const v = graphqlMediaToVideo(obj);
      if (v) out.push(v);
    }
    for (const k of Object.keys(obj)) {
      walkGraphqlForVideoMedia(obj[k], out, depth + 1);
    }
  }

  function mergeVideosById(rawVideos) {
    const byId = new Map();
    for (const v of rawVideos) {
      if (!v?.videoId || !v.urls?.length) continue;
      const ex = byId.get(v.videoId);
      if (!ex) {
        byId.set(v.videoId, { ...v, urls: v.urls.slice() });
      } else {
        mergeUrlLists(ex.urls, v.urls);
        if (v.title && !ex.title) ex.title = v.title;
        if (v.author && !ex.author) ex.author = v.author;
        if (v.permalink && !ex.permalink) ex.permalink = v.permalink;
        if (v.thumbnail && !ex.thumbnail) ex.thumbnail = v.thumbnail;
        if (v.duration && !ex.duration) ex.duration = v.duration;
      }
    }
    return [...byId.values()];
  }

  function processGraphqlResponse(url, responseText) {
    if (!responseText || typeof responseText !== "string") return;
    const t = responseText.trim();
    if (!t.startsWith("{") && !t.startsWith("[")) return;
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (_) {
      return;
    }
    const found = [];
    walkGraphqlForVideoMedia(data, found, 0);
    const videos = mergeVideosById(found);
    if (!videos.length) return;

    console.groupCollapsed("[Instagram Downloader] GraphQL video data");
    console.log("url:", url, "videos:", videos.length);
    consoleLogAllNormalizedVideoUrls(videos, url);
    console.groupEnd();

    const msg = { type: VIDEO_MESSAGE_TYPE, videos };
    window.postMessage(msg, "*");
    document.dispatchEvent(new CustomEvent(VIDEO_MESSAGE_TYPE, { detail: msg }));
  }

  // Brace-balanced JSON object from an anchor position (handles nested strings).
  function extractEnclosingJson(str, anchorIndex) {
    if (anchorIndex < 0 || anchorIndex >= str.length) return null;
    let start = str.lastIndexOf("{", anchorIndex);
    if (start === -1) return null;
    let depth = 0,
      inString = false,
      escape = false,
      quote = null;
    for (let i = start; i < str.length; i++) {
      const c = str[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (c === "\\" && inString) {
        escape = true;
        continue;
      }
      if (!inString) {
        if (c === '"' || c === "'") {
          inString = true;
          quote = c;
          continue;
        }
        if (c === "{") depth++;
        else if (c === "}") {
          depth--;
          if (depth === 0) return str.substring(start, i + 1);
        }
        continue;
      }
      if (c === quote) inString = false;
    }
    return null;
  }

  function extractEnclosingArray(str, openBracketIndex) {
    if (openBracketIndex < 0 || str[openBracketIndex] !== "[") return null;
    let depth = 0,
      inString = false,
      escape = false,
      quote = null;
    const start = openBracketIndex;
    for (let i = start; i < str.length; i++) {
      const c = str[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (c === "\\" && inString) {
        escape = true;
        continue;
      }
      if (!inString) {
        if (c === '"' || c === "'") {
          inString = true;
          quote = c;
          continue;
        }
        if (c === "[") depth++;
        else if (c === "]") {
          depth--;
          if (depth === 0) return str.substring(start, i + 1);
        }
        continue;
      }
      if (c === quote) inString = false;
    }
    return null;
  }

  function parseMetaFromInstagramHtml(html) {
    let title = "";
    let author = "";
    let thumbnail = "";
    let permalink = "";
    try {
      const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
      const inner = headMatch
        ? headMatch[1]
        : html.slice(0, Math.min(html.length, 800000));
      const doc = new DOMParser().parseFromString(
        `<html><head>${inner}</head><body></body></html>`,
        "text/html",
      );
      const ogTitle =
        doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || "";
      const ogImage =
        doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
      const ogUrl =
        doc.querySelector('meta[property="og:url"]')?.getAttribute("content") || "";
      const canonical =
        doc.querySelector('link[rel="canonical"]')?.getAttribute("href") || "";
      permalink = ogUrl || canonical || "";
      thumbnail = ogImage;
      title = ogTitle;
      const onIg = ogTitle.split(" on Instagram")[0];
      if (onIg && onIg.length < ogTitle.length) author = onIg.trim();
      if (!title && ogTitle) title = ogTitle;
    } catch (_) {}
    return { title, author, thumbnail, permalink };
  }

  /**
   * Find "all_video_dash_prefetch_representations":[ ... ] and parse each top-level array.
   */
  function extractPrefetchArraysFromHtml(html) {
    const arrays = [];
    const marker = '"all_video_dash_prefetch_representations"';
    let from = 0;
    while (true) {
      const keyPos = html.indexOf(marker, from);
      if (keyPos === -1) break;
      const colon = html.indexOf(":", keyPos + marker.length);
      if (colon === -1) break;
      let i = colon + 1;
      while (i < html.length && /\s/.test(html[i])) i++;
      if (html[i] !== "[") {
        from = keyPos + marker.length;
        continue;
      }
      const arrStr = extractEnclosingArray(html, i);
      if (arrStr) {
        try {
          const parsed = JSON.parse(arrStr);
          if (Array.isArray(parsed) && parsed.length) arrays.push(parsed);
        } catch (_) {}
      }
      from = keyPos + marker.length;
    }
    return arrays;
  }

  function representationToUrlEntry(rep) {
    if (!rep || !rep.base_url || typeof rep.base_url !== "string") return null;
    const mime = String(rep.mime_type || "");
    const w = parseInt(rep.width, 10) || 0;
    const h = parseInt(rep.height, 10) || 0;
    const bw = parseInt(rep.bandwidth, 10) || 0;
    if (mime.includes("video")) {
      const quality =
        w > 0 && h > 0
          ? `${Math.min(w, h)}p (${w}×${h})`
          : bw > 0
            ? `${Math.round(bw / 1000)}k`
            : "video";
      return {
        url: rep.base_url,
        quality,
        type: "progressive",
        bandwidth: bw,
        width: w,
        height: h,
      };
    }
    if (mime.includes("audio")) {
      return {
        url: rep.base_url,
        quality: "Audio",
        type: "progressive",
        bandwidth: bw,
        width: 0,
        height: 0,
      };
    }
    return null;
  }

  function resolvePrefetchVideoId(vid, pkToCode, html, documentUrl, meta) {
    const fromMap = pkToCode.get(vid);
    if (fromMap) return fromMap;
    const pageCode =
      shortcodeFromInstagramDocumentUrl(documentUrl || "") ||
      shortcodeFromInstagramDocumentUrl(meta?.permalink || "");
    if (pageCode && findMediaPkForShortcode(html, pageCode) === vid) return pageCode;
    return vid;
  }

  function buildVideosFromPrefetchArrays(prefetchArrays, meta, html, documentUrl) {
    const pkToCode = buildPkToCodeMapFromHtml(html);
    const byId = new Map();

    for (const arr of prefetchArrays) {
      arr.forEach((block, reelPrefetchIndex) => {
        const vid = block && block.video_id != null ? String(block.video_id) : null;
        if (!vid) return;
        const reps = Array.isArray(block.representations) ? block.representations : [];
        const urls = [];
        for (const rep of reps) {
          const u = representationToUrlEntry(rep);
          if (u) urls.push(u);
        }
        if (!urls.length) return;

        const videoId = resolvePrefetchVideoId(vid, pkToCode, html, documentUrl, meta);
        const existing = byId.get(videoId);
        const base = {
          videoId,
          title: meta.title || "",
          author: meta.author || "",
          permalink: meta.permalink || "",
          duration: 0,
          thumbnail: meta.thumbnail || "",
          reelPrefetchIndex,
          urls: [],
        };

        if (!existing) {
          base.urls = urls.slice();
          byId.set(videoId, base);
        } else {
          mergeUrlLists(existing.urls, urls);
          if (reelPrefetchIndex < existing.reelPrefetchIndex)
            existing.reelPrefetchIndex = reelPrefetchIndex;
        }
      });
    }

    return [...byId.values()].filter((v) => v.urls.length > 0);
  }

  function mergeUrlLists(target, source) {
    for (const u of source) {
      const key = `${u.quality}|${u.url.slice(0, 120)}`;
      if (!target.some((e) => `${e.quality}|${e.url.slice(0, 120)}` === key)) target.push(u);
    }
  }

  /** Log every representation row from prefetch JSON — no filtering (includes unknown mime, missing base_url). */
  function consoleLogAllRawPrefetchUrls(prefetchArrays, documentUrl) {
    console.groupCollapsed(
      "[Instagram Downloader] Raw prefetch — all representation URLs (nothing excluded)",
    );
    console.log("document:", documentUrl);
    let row = 0;
    for (let ai = 0; ai < prefetchArrays.length; ai++) {
      const arr = prefetchArrays[ai];
      console.log(`prefetch array #${ai} length=${arr.length}`);
      arr.forEach((block, blockIdx) => {
        const vid = block?.video_id;
        const reps = Array.isArray(block.representations) ? block.representations : [];
        console.log(`  block[${blockIdx}] video_id=${vid} representations=${reps.length}`);
        reps.forEach((rep, repIdx) => {
          row++;
          const u = rep?.base_url;
          console.log(`  [${row}] rep#${repIdx}`, {
            video_id: vid,
            representation_id: rep?.representation_id,
            mime_type: rep?.mime_type,
            codecs: rep?.codecs,
            bandwidth: rep?.bandwidth,
            width: rep?.width,
            height: rep?.height,
            base_url: u || "(missing)",
          });
          if (u) console.log(`  [${row}] URL (full):`, u);
          else console.log(`  [${row}] full rep object (no base_url):`, rep);
        });
      });
    }
    console.log(`[Instagram Downloader] Raw total representation rows: ${row}`);
    console.groupEnd();
  }

  /** Log every URL on the normalized video objects we emit (full strings, none omitted). */
  function consoleLogAllNormalizedVideoUrls(videos, documentUrl) {
    console.groupCollapsed(
      "[Instagram Downloader] Normalized video data — all urls[] entries (nothing excluded)",
    );
    console.log("document:", documentUrl);
    videos.forEach((v, vi) => {
      console.log(
        `video[${vi}] videoId=${v.videoId} reelPrefetchIndex=${v.reelPrefetchIndex} urls.length=${v.urls.length}`,
      );
      v.urls.forEach((entry, ui) => {
        console.log(`  urls[${ui}]`, {
          quality: entry.quality,
          type: entry.type,
          bandwidth: entry.bandwidth,
          width: entry.width,
          height: entry.height,
        });
        console.log(`  urls[${ui}] URL (full):`, entry.url);
      });
    });
    console.groupEnd();
  }

  function processInstagramDocumentResponse(url, responseText) {
    if (!url || typeof responseText !== "string") return;
    const trimmed = responseText.trim();
    const isHtml =
      trimmed.startsWith("<!") ||
      trimmed.startsWith("<html") ||
      trimmed.includes("</html>") ||
      (trimmed.length > 500 && trimmed.includes("<"));
    if (!isHtml) return;
    if (!responseText.includes("all_video_dash_prefetch_representations")) return;

    const meta = parseMetaFromInstagramHtml(responseText);
    const prefetchArrays = extractPrefetchArraysFromHtml(responseText);
    if (!prefetchArrays.length) return;

    const videos = buildVideosFromPrefetchArrays(prefetchArrays, meta, responseText, url);
    if (!videos.length) return;

    consoleLogAllRawPrefetchUrls(prefetchArrays, url);
    consoleLogAllNormalizedVideoUrls(videos, url);

    const msg = { type: VIDEO_MESSAGE_TYPE, videos };
    window.postMessage(msg, "*");
    document.dispatchEvent(new CustomEvent(VIDEO_MESSAGE_TYPE, { detail: msg }));
  }

  function runPageExtraction() {
    const url = window.location.href;
    if (!isInstagramDocumentUrlToProcess(url)) return;
    fetch(url, { credentials: "include", redirect: "follow" })
      .then((r) => r.text())
      .then((text) => processInstagramDocumentResponse(url, text))
      .catch(() => {});
    setTimeout(function () {
      const docHtml = document.documentElement && document.documentElement.outerHTML;
      if (docHtml && docHtml.length > 5000) {
        processInstagramDocumentResponse(url, docHtml);
      }
    }, 2500);
  }

  // ─── Patch fetch ────────────────────────────────────────────
  const _fetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await _fetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url;
      if (url && isInstagramDocumentUrlToProcess(url)) {
        res.clone().text().then((t) => processInstagramDocumentResponse(url, t)).catch(() => {});
      } else if (url && isInstagramGraphqlUrl(url)) {
        res.clone().text().then((t) => processGraphqlResponse(url, t)).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  // ─── Patch XMLHttpRequest ───────────────────────────────────
  const _open = XMLHttpRequest.prototype.open;
  const _send = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._igDlUrl = url;
    return _open.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this._igDlUrl;
    if (url && isInstagramDocumentUrlToProcess(url)) {
      this.addEventListener("load", function () {
        try {
          processInstagramDocumentResponse(url, this.responseText);
        } catch (_) {}
      });
    } else if (url && isInstagramGraphqlUrl(url)) {
      this.addEventListener("load", function () {
        try {
          processGraphqlResponse(url, this.responseText);
        } catch (_) {}
      });
    }
    return _send.apply(this, args);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runPageExtraction);
  } else {
    runPageExtraction();
  }
})();
