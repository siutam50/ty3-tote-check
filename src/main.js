import "./style.css";
import { boot } from "./app.js";
import { registerSW } from "virtual:pwa-register";
import {
  initOfflineUi,
  markOfflineReady,
  setOfflineUi,
  isOfflineReady,
  hasOfflineCache,
} from "./offline.js";

boot();
initOfflineUi();

try {
  registerSW({
    immediate: true,
    onOfflineReady() {
      markOfflineReady();
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // Already controlling this page → cache from a prior visit.
      if (navigator.serviceWorker.controller || registration.active) {
        if (isOfflineReady()) setOfflineUi(navigator.onLine ? "ready" : "offline");
      } else {
        setOfflineUi("caching");
      }
      // Workbox onOfflineReady 係正式「預快取完成」信號。
      // serviceWorker.ready 只代表 SW 啟用，唔等於 precache 齊；只喺有 cache 時先 mark。
      navigator.serviceWorker.ready
        .then(() => hasOfflineCache())
        .then((ok) => {
          if (ok) markOfflineReady();
        })
        .catch(() => {});
    },
    onRegisterError() {
      setOfflineUi("error");
    },
  });
} catch (_) {
  setOfflineUi("error");
}
