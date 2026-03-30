// Runs in ISOLATED world — bridges messages from the page (MAIN world)
// to the background service worker via chrome.runtime.

const VIDEO_MESSAGE_TYPE = "INSTAGRAM_VIDEO_DATA";

function sendVideoDataToBackground(videos) {
  if (!videos || !Array.isArray(videos) || videos.length === 0) return;
  chrome.runtime.sendMessage(
    { action: VIDEO_MESSAGE_TYPE, videos },
    () => {
      if (chrome.runtime.lastError) {
        console.warn("[Instagram Downloader] Bridge sendMessage error:", chrome.runtime.lastError.message);
      }
    },
  );
}

window.addEventListener("message", (e) => {
  if (e.source !== window || e.data?.type !== VIDEO_MESSAGE_TYPE) return;
  sendVideoDataToBackground(e.data.videos);
});

document.addEventListener(VIDEO_MESSAGE_TYPE, (e) => {
  if (e.detail?.videos) sendVideoDataToBackground(e.detail.videos);
});
