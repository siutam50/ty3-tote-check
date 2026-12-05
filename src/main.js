import "./style.css";
import { boot } from "./app.js";
import { registerSW } from "virtual:pwa-register";

boot();

try {
  registerSW({ immediate: true });
} catch (_) {
  /* PWA optional in some preview modes */
}
