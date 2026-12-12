/**
 * Offline / PWA readiness UI — first online visit must finish caching
 * before the app can open with no network.
 */

const LS_READY = "ty3_offline_ready_v1";

function banner() {
  return document.getElementById("offlineBanner");
}

export function setOfflineUi(state) {
  const el = banner();
  if (!el) return;
  const labels = {
    caching: "正在準備離線… 請保持上網，完成前唔好關頁",
    ready: "已可離線使用 · 建議瀏覽器「加到主畫面」",
    offline: "離線模式 · 用緊本機快取",
    error: "未完成離線準備 · 請連網重新打開一次",
  };
  el.hidden = false;
  el.dataset.state = state;
  el.className = "offline-banner state-" + state;
  el.textContent = labels[state] || labels.caching;
}

export function markOfflineReady() {
  try {
    localStorage.setItem(LS_READY, "1");
  } catch (_) {}
  setOfflineUi(navigator.onLine ? "ready" : "offline");
}

export function isOfflineReady() {
  try {
    return localStorage.getItem(LS_READY) === "1";
  } catch (_) {
    return false;
  }
}

export function initOfflineUi() {
  if (!navigator.onLine) {
    setOfflineUi(isOfflineReady() ? "offline" : "error");
  } else if (isOfflineReady() && navigator.serviceWorker?.controller) {
    setOfflineUi("ready");
  } else {
    setOfflineUi("caching");
  }

  window.addEventListener("online", () => {
    setOfflineUi(isOfflineReady() ? "ready" : "caching");
  });
  window.addEventListener("offline", () => {
    setOfflineUi(isOfflineReady() ? "offline" : "error");
  });
}
