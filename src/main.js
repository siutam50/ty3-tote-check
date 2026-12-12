import "./style.css";
import { boot } from "./app.js";
import { registerSW } from "virtual:pwa-register";
import {
  initOfflineUi,
  markOfflineReady,
  setOfflineUi,
  isOfflineReady,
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
      // When a fresh SW finishes installing, Workbox fires onOfflineReady;
      // also mark ready once the worker activates and claims clients.
      navigator.serviceWorker.ready
        .then(() => {
          markOfflineReady();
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
