/**
 * Lightweight regression checks for audit fixes (#1–#6, #8–#9 logic).
 * Run: node scripts/audit-fix-checks.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    failed++;
    console.error("FAIL:", msg);
  } else {
    console.log("ok:", msg);
  }
}

const app = fs.readFileSync(path.join(root, "src/app.js"), "utf8");
const ocr = fs.readFileSync(path.join(root, "src/ocr.js"), "utf8");
const offline = fs.readFileSync(path.join(root, "src/offline.js"), "utf8");
const main = fs.readFileSync(path.join(root, "src/main.js"), "utf8");
const worker = fs.readFileSync(path.join(root, "public/ocr/worker.min.js"), "utf8");

/* #1 restore applies today */
assert(app.includes("applyDayToLive"), "#1 applyDayToLive helper");
assert(/o\.today/.test(app) && app.includes("已還原今日計數"), "#1 restore uses o.today");

/* #2 reasons: schema>=5 respects custom list */
assert(
  /reasonsOutOfDate = prevVer < 5 \|\| !Array\.isArray\(d\.reasons\)/.test(app),
  "#2 reasonsOutOfDate no longer forces full defaults on length mismatch"
);
assert(!/d\.reasons\.length !== S_DEFAULT_REASONS\.length/.test(app), "#2 removed length!==defaults gate");

/* #3 ensureOcr retries */
assert(!/status\.tried && !status\.ok && !status\.loading/.test(ocr), "#3 removed permanent fail short-circuit");
assert(ocr.includes("之前失敗過：允許重試"), "#3 retry comment present");

/* #4 preferWaybill gates colon9 final accept */
assert(
  /!preferWaybill &&\s*got\.kind === "box"/.test(ocr),
  "#4 final okv colon9 gated by !preferWaybill"
);

/* #5 export checks boxPhotos */
assert(app.includes("missBox") && app.includes("未齊相"), "#5 export warns missing boxPhotos");

/* #6 photo cleanup helpers + call sites */
assert(app.includes("function deletePhotoIds"), "#6 deletePhotoIds");
assert(app.includes("deletePhotoIds(failPhotoIds(dropped))"), "#6 resetSection deletes blobs");
assert(app.includes("deletePhotoIds(failPhotoIds(S.fails))"), "#6 reset/clear/newday delete blobs");
assert(app.includes("staged.filter"), "#6 closeFailSheet cleans staged");
assert(/var at = Number\(e\.rec\.at\) \|\| 0;/.test(app), "#6 photo ttl uses Number(at), not 32-bit |0");
assert(!/e\.rec\.at \| 0/.test(app), "#6 must not coerce timestamps with |0");

/* #8 no CDN in worker */
assert(!worker.includes("cdn.jsdelivr.net"), "#8 worker has no jsdelivr CDN");
assert(worker.includes("/ocr/__no_cdn_"), "#8 CDN replaced with local disabled paths");

/* #9 offline reconcile */
assert(offline.includes("reconcileOfflineReady") && offline.includes("hasOfflineCache"), "#9 cache reconcile");
assert(main.includes("hasOfflineCache()"), "#9 main gates ready on cache");

/* #7: no app-side og:image required — host injects preview */
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
assert(!html.includes("__cursor/preview.png"), "#7 index.html does not reference host preview artifact");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll audit-fix checks passed");
