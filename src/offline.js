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

export function clearOfflineReady() {
  try {
    localStorage.removeItem(LS_READY);
  } catch (_) {}
}

export function isOfflineReady() {
  try {
    return localStorage.getItem(LS_READY) === "1";
  } catch (_) {
    return false;
  }
}

/** Workbox / VitePWA precache present? */
export async function hasOfflineCache() {
  if (!("caches" in window)) return false;
  try {
    const keys = await caches.keys();
    return keys.some((k) => /workbox|precache/i.test(k));
  } catch (_) {
    return false;
  }
}

/**
 * Sticky LS 「ready」要對到真有 cache；否則清旗標，避免清咗 cache 後仍顯示可離線。
 */
export async function reconcileOfflineReady() {
  if (!isOfflineReady()) return false;
  const ok = await hasOfflineCache();
  if (!ok) {
    clearOfflineReady();
    return false;
  }
  return true;
}

export function initOfflineUi() {
  if (!navigator.onLine) {
    setOfflineUi(isOfflineReady() ? "offline" : "error");
  } else if (isOfflineReady() && navigator.serviceWorker?.controller) {
    setOfflineUi("ready");
  } else {
    setOfflineUi("caching");
  }

  /* 非同步核對 cache，修正 sticky LS 假陽性 */
  reconcileOfflineReady()
    .then((ok) => {
      if (!navigator.onLine) {
        setOfflineUi(ok ? "offline" : "error");
        return;
      }
      if (ok && navigator.serviceWorker?.controller) setOfflineUi("ready");
      else if (!ok && !navigator.serviceWorker?.controller) setOfflineUi("caching");
      else if (!ok) setOfflineUi("caching");
    })
    .catch(() => {});

  window.addEventListener("online", () => {
    setOfflineUi(isOfflineReady() ? "ready" : "caching");
  });
  window.addEventListener("offline", () => {
    setOfflineUi(isOfflineReady() ? "offline" : "error");
  });
}
