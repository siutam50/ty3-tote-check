/**
 * Offline box / waybill reader.
 * OCR: tesseract.js LSTM + tessdata_fast eng (small/fast offline model).
 * Targets:
 *  1) Yellow tote label: 1200051469-3 (above QR)
 *  2) Blue tote label: 1400004199 (below barcode)
 *  3) Monitor "箱号:": 1200051469
 *  4) Monitor "箱碼": 1400208544 (Goods-in 四格 B 位下方)
 *  5) Waybill: TA08736795-1
 */
import { createWorker } from "tesseract.js";
import jsQR from "jsqr";
import {
  MultiFormatReader,
  BarcodeFormat,
  DecodeHintType,
  RGBLuminanceSource,
  BinaryBitmap,
  HybridBinarizer,
} from "@zxing/library";

const OCR_BASE = `${import.meta.env.BASE_URL}ocr/`;

const BOX_PREFIX = new Set(["11", "12", "13", "14"]);
const BOX_RE = /(1[1-4]\d{8})(?:\s*[-–—_．.]\s*(\d))?/g;
/* Waybill may OCR as TA0890 2221-1 (spaces inside digits) */
const WAYBILL_RE = /\bTA\s*((?:\d\s*){8,})\s*[-–—_．.]\s*(\d)\b/gi;
const WAYBILL_LOOSE_RE = /\bTA\s*((?:\d\s*){8,12})\b/gi;

let workerPromise = null;
let status = { tried: false, loading: false, ok: false, msg: "" };

export function ocrStatus() {
  return status;
}

/** @internal debug — run harvestText into a votes object */
export function debugHarvest(txt, weight = 3) {
  const votes = {};
  harvestText(txt, votes, weight);
  return votes;
}

/** @internal debug — crop + OCR a relative box on an image blob */
export async function debugCropOcr(blob, box, psm = 6, whitelist = "0123456789-:：") {
  await ensureOcr();
  const raw = await canvasFromBlob(blob, 2200);
  const [rx, ry, rw, rh] = box;
  const c = document.createElement("canvas");
  c.width = Math.max(40, Math.round(raw.width * rw));
  c.height = Math.max(30, Math.round(raw.height * rh));
  c.getContext("2d").drawImage(
    raw,
    Math.round(raw.width * rx),
    Math.round(raw.height * ry),
    c.width,
    c.height,
    0,
    0,
    c.width,
    c.height
  );
  const k = c.width < 700 ? 2.5 : 1.8;
  const txt = await recognize(pad(scale(c, k), 14), whitelist, psm);
  return { text: txt, w: c.width, h: c.height, img: [raw.width, raw.height] };
}

export async function ensureOcr() {
  if (status.ok && workerPromise) return status;
  /* 載入中：共用同一個 promise，唔好再開第二個 worker */
  if (status.loading && workerPromise) {
    try {
      await workerPromise;
    } catch (_) {
      /* status 已喺外層 catch 更新 */
    }
    return status;
  }
  /* 之前失敗過：允許重試（短暫網絡／快取錯唔使整頁 reload） */
  status.tried = true;
  status.loading = true;
  status.msg = "";
  try {
    workerPromise = createWorker("eng", 1, {
      workerPath: `${OCR_BASE}worker.min.js`,
      corePath: `${OCR_BASE}tesseract-core-simd-lstm.wasm.js`,
      langPath: OCR_BASE,
      workerBlobURL: false,
      gzip: true,
      // Pack tessdata_fast eng.traineddata.gz (~2MB); avoid IndexedDB stale best model.
      cacheMethod: "none",
      cachePath: "ty3-ocr-tessdata-fast-v1",
    });
    await workerPromise;
    status.ok = true;
    status.loading = false;
  } catch (e) {
    status.ok = false;
    status.loading = false;
    status.msg = e && e.message ? e.message : String(e);
    workerPromise = null;
  }
  return status;
}

function getWorker() {
  return ensureOcr().then((st) => {
    if (!st.ok || !workerPromise) throw new Error(st.msg || "OCR 引擎未載入");
    return workerPromise;
  });
}

function canvasFromBlob(blob, maxSide = 2200) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => {
      const sc = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(im.naturalWidth * sc));
      cv.height = Math.max(1, Math.round(im.naturalHeight * sc));
      cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv);
    };
    im.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("圖片讀取失敗"));
    };
    im.src = url;
  });
}

function rotColour(src, deg) {
  if (deg === 0) return src;
  const W = src.width;
  const H = src.height;
  const out = document.createElement("canvas");
  out.width = deg === 90 || deg === 270 ? H : W;
  out.height = deg === 90 || deg === 270 ? W : H;
  const cx = out.getContext("2d");
  cx.save();
  if (deg === 90) {
    cx.translate(out.width, 0);
    cx.rotate(Math.PI / 2);
  } else if (deg === 180) {
    cx.translate(out.width, out.height);
    cx.rotate(Math.PI);
  } else {
    cx.translate(0, out.height);
    cx.rotate(-Math.PI / 2);
  }
  cx.drawImage(src, 0, 0);
  cx.restore();
  return out;
}

function gray(cv, stretch) {
  const cx = cv.getContext("2d");
  const W = cv.width;
  const H = cv.height;
  const d = cx.getImageData(0, 0, W, H).data;
  const g = new Float32Array(W * H);
  const hist = new Uint32Array(256);
  for (let i = 0, k = 0; i < d.length; i += 4, k++) {
    const v = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    g[k] = v;
    hist[v | 0]++;
  }
  if (stretch) {
    const tot = W * H;
    let acc = 0;
    let lo = 0;
    let hi = 255;
    let p;
    for (p = 0; p < 256; p++) {
      acc += hist[p];
      if (acc >= tot * 0.02) {
        lo = p;
        break;
      }
    }
    acc = 0;
    for (p = 255; p >= 0; p--) {
      acc += hist[p];
      if (acc >= tot * 0.02) {
        hi = p;
        break;
      }
    }
    if (hi - lo < 40) {
      lo = 0;
      hi = 255;
    }
    const sc = 255 / (hi - lo);
    for (let q = 0; q < g.length; q++) {
      const nv = (g[q] - lo) * sc;
      g[q] = nv < 0 ? 0 : nv > 255 ? 255 : nv;
    }
  }
  return { g, w: W, h: H };
}

function binCanvas(cv, stretch, invert) {
  const G = gray(cv, stretch);
  const { g, w: W, h: H } = G;
  const hist = new Uint32Array(256);
  const tot = W * H;
  let sum = 0;
  for (let i = 0; i < g.length; i++) hist[g[i] | 0]++;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = tot - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = i;
    }
  }
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const ocx = out.getContext("2d");
  const img = ocx.createImageData(W, H);
  const od = img.data;
  for (let k = 0, j = 0; k < g.length; k++, j += 4) {
    let isInk = g[k] < thr;
    if (invert) isInk = !isInk;
    const c = isInk ? 0 : 255;
    od[j] = od[j + 1] = od[j + 2] = c;
    od[j + 3] = 255;
  }
  ocx.putImageData(img, 0, 0);
  return out;
}

function scale(cv, k) {
  if (!k || k <= 1.02) return cv;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(cv.width * k));
  out.height = Math.max(1, Math.round(cv.height * k));
  const cx = out.getContext("2d");
  cx.imageSmoothingEnabled = false;
  cx.drawImage(cv, 0, 0, out.width, out.height);
  return out;
}

function pad(cv, px) {
  const out = document.createElement("canvas");
  out.width = cv.width + px * 2;
  out.height = cv.height + px * 2;
  const cx = out.getContext("2d");
  cx.fillStyle = "#fff";
  cx.fillRect(0, 0, out.width, out.height);
  cx.drawImage(cv, px, px);
  return out;
}

/** Find brightest white label band; returns {src,y0,y1} or null. */
function findLabelBand(cv) {
  const bW = cv.width;
  const bH = cv.height;
  const dd = cv.getContext("2d").getImageData(0, 0, bW, bH).data;
  const rowW = new Float32Array(bH);
  for (let y = 0; y < bH; y++) {
    let c1 = 0;
    for (let x = 0; x < bW; x++) {
      const i = (y * bW + x) * 4;
      const v = (dd[i] * 299 + dd[i + 1] * 587 + dd[i + 2] * 114) / 1000;
      if (v > 190) c1++;
    }
    rowW[y] = c1 / bW;
  }
  let st = -1;
  const segs = [];
  for (let yy = 0; yy <= bH; yy++) {
    const ok = yy < bH && rowW[yy] > 0.22;
    if (ok && st < 0) st = yy;
    if (!ok && st >= 0) {
      if (yy - st > bH * 0.01) segs.push({ y0: st, len: yy - st });
      st = -1;
    }
  }
  let best = null;
  segs.forEach((sg) => {
    if (!best || sg.len > best.len) best = sg;
  });
  if (!best) return null;
  return { y0: best.y0, y1: best.y0 + best.len, w: bW, h: bH };
}

/** Fixed crops for close-up yellow/blue totes (whole body is bright — band detect fails). */
function toteLabelCrops(cv) {
  const W = cv.width;
  const H = cv.height;
  const boxes = [
    [0.15, 0.3, 0.7, 0.4], // label square zone
    [0.18, 0.32, 0.35, 0.36], // digits left of QR (yellow — often vertical)
    [0.2, 0.45, 0.6, 0.28], // digits under barcode (blue)
    [0.35, 0.32, 0.4, 0.36], // QR neighbourhood
  ];
  return boxes.map(([rx, ry, rw, rh]) => {
    const x = Math.round(W * rx);
    const y = Math.round(H * ry);
    const w = Math.max(40, Math.round(W * rw));
    const h = Math.max(24, Math.round(H * rh));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(cv, x, y, w, h, 0, 0, w, h);
    return c;
  });
}

/**
 * Yellow tote: digits sit vertically left of the QR.
 * Center-label left strip → rotate to horizontal (matches known-good crop).
 */
function verticalDigitCrops(cv) {
  const W = cv.width;
  const H = cv.height;
  const out = [];
  const pushRot = (c) => {
    if (!c || c.width < 8 || c.height < 8) return;
    out.push(rotColour(c, 90));
    out.push(rotColour(c, 270));
  };
  // Primary: left third of the central label zone (verified on sample)
  const strips = [
    [0.25, 0.35, 0.18, 0.35],
    [0.22, 0.32, 0.2, 0.4],
  ];
  try {
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const img = cx.getImageData(0, 0, W, H);
    const code = jsQR(img.data, W, H, { inversionAttempts: "attemptBoth" });
    if (code && code.location) {
      const pts = [
        code.location.topLeftCorner,
        code.location.topRightCorner,
        code.location.bottomLeftCorner,
        code.location.bottomRightCorner,
      ];
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const qx0 = Math.min(...xs);
      const qy0 = Math.min(...ys);
      const qy1 = Math.max(...ys);
      const qw = Math.max(...xs) - qx0;
      const pad = Math.round(Math.max(qw, qy1 - qy0) * 0.15);
      const left = document.createElement("canvas");
      const lx0 = Math.max(0, qx0 - Math.round(qw * 0.95));
      const lx1 = Math.max(lx0 + 16, qx0 + Math.round(qw * 0.05));
      left.width = Math.max(16, lx1 - lx0);
      left.height = Math.min(H, qy1 + pad) - Math.max(0, qy0 - pad);
      left.getContext("2d").drawImage(
        cv,
        lx0,
        Math.max(0, qy0 - pad),
        left.width,
        left.height,
        0,
        0,
        left.width,
        left.height
      );
      pushRot(left);
    }
  } catch (_) {
    /* fall through */
  }
  strips.forEach(([rx, ry, rw, rh]) => {
    const c = document.createElement("canvas");
    c.width = Math.round(W * rw);
    c.height = Math.round(H * rh);
    c.getContext("2d").drawImage(
      cv,
      Math.round(W * rx),
      Math.round(H * ry),
      c.width,
      c.height,
      0,
      0,
      c.width,
      c.height
    );
    pushRot(c);
  });
  return out;
}

/**
 * White label crops (yellow digits+QR / blue under barcode).
 * Keep crop count tiny — each OCR pass is ~2–4s on phone.
 */
function labelBands(cv, degs = [0]) {
  const out = [];
  degs.forEach((deg) => {
    const src = rotColour(cv, deg);
    const band = findLabelBand(src);
    const bH = src.height;
    const bh = band ? band.y1 - band.y0 : 0;
    // Close-up totes: luminance band is often a thin highlight or whole frame
    if (!band || bh > bH * 0.4 || bh < bH * 0.08) {
      toteLabelCrops(src).forEach((c) => out.push(c));
      return;
    }
    const { y0, y1, w: bW } = band;
    // Full label + left-of-QR strip + top third (yellow) + bottom third (blue)
    const slices = [
      [y0, y1, 1.0],
      [y0, y1, 0.62],
      [y0, y0 + Math.round(bh * 0.4), 1.0],
      [y0 + Math.round(bh * 0.55), y1, 1.0],
    ];
    slices.forEach(([h0, h1, wf]) => {
      if (h1 - h0 < 8) return;
      const p = Math.max(4, Math.round((h1 - h0) * 0.12));
      const s0 = Math.max(0, h0 - p);
      const s1 = Math.min(bH, h1 + p);
      const lw = Math.max(40, Math.round(bW * wf));
      const c = document.createElement("canvas");
      c.width = lw;
      c.height = s1 - s0;
      c.getContext("2d").drawImage(src, 0, s0, lw, s1 - s0, 0, 0, lw, s1 - s0);
      out.push(c);
    });
  });
  return out;
}

/** Screen UI: crop right of dense dark columns (near 「箱号」). */
function anchorCrops(cv) {
  const G = gray(cv, true);
  const { g, w: W, h: H } = G;
  const bins = 100;
  const bw = Math.max(1, Math.floor(W / bins));
  const colDark = new Uint32Array(bins);
  for (let y = 0; y < H; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      if (g[rowOff + x] < 110) colDark[Math.floor(x / bw) % bins]++;
    }
  }
  let bestI = 0;
  let bestV = 0;
  for (let i = 0; i < bins; i++) {
    if (colDark[i] > bestV) {
      bestV = colDark[i];
      bestI = i;
    }
  }
  const out = [];
  [0, 1.5, 2.6, 4.0].forEach((dxm) => {
    const x0 = Math.min(W - 20, bestI * bw + Math.round(dxm * bw));
    const cw = Math.min(W - x0, Math.round(bw * 16));
    if (cw < 60) return;
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = H;
    c.getContext("2d").drawImage(cv, x0, 0, cw, H, 0, 0, cw, H);
    out.push(c);
  });
  return out;
}

/** Waybill shipping label: top-middle region often holds TA…. */
function waybillCrops(cv) {
  const W = cv.width;
  const H = cv.height;
  const boxes = [
    [0.05, 0.2, 0.9, 0.35],
    [0.1, 0.28, 0.8, 0.28],
    [0.35, 0.22, 0.55, 0.3],
  ];
  return boxes.map(([rx, ry, rw, rh]) => {
    const x = Math.round(W * rx);
    const y = Math.round(H * ry);
    const w = Math.round(W * rw);
    const h = Math.round(H * rh);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(cv, x, y, w, h, 0, 0, w, h);
    return c;
  });
}

function normalizeRaw(txt) {
  return String(txt || "")
    .replace(/[OoQＤ]/g, "0")
    .replace(/[Il|！]/g, "1")
    .replace(/[Ss]/g, (m, off, s) => {
      // keep S inside words; for digit contexts treat as 5 later via regex cleanup
      return m;
    })
    .replace(/\uFF0D/g, "-");
}

function addVote(votes, value, kind, weight = 1, src = "") {
  if (!value) return;
  const key = value;
  if (!votes[key]) votes[key] = { value: key, kind, n: 0, colon: 0, colon9: 0 };
  votes[key].n += weight;
  if (src === "colon") votes[key].colon += weight;
  // 9-digit colon + repeat-last — useful (1100260055) but must not early-accept alone
  if (src === "colon9") votes[key].colon9 += weight;
  if (kind === "waybill") votes[key].kind = "waybill";
}

function normalizeDashes(s) {
  return String(s || "")
    .replace(/[–—＿_．]/g, "-")
    .replace(/(\d)\s*-\s*(\d)/g, "$1-$2");
}

function harvestText(txt, votes, weight = 1) {
  const lines = normalizeRaw(txt).split(/\r?\n/);
  lines.forEach((ln) => {
    let t = normalizeDashes(ln)
      .replace(/[Tt]\s*[Aa]/g, "TA")
      .replace(/[7Ｔ]\s*[Aa]/g, "TA")
      .replace(/[Tt]\s*[4Ａ]/g, "TA");

    let m;
    // Screen UI: value immediately after colon (箱号:1200210118 / 1:1200051469)
    // Allow OCR spaces inside the number: 14000 76840 → 1400076840
    const colonRe = /[：:]\s*(1[1-4][\d\s]{6,18})/g;
    while ((m = colonRe.exec(t)) !== null) {
      // OCR often inserts junk "1 " after colon: ":1 100076840" (real 1400076840)
      let chunk = String(m[1]);
      if (/^\s*1\s+/.test(chunk)) {
        const stripped = chunk.replace(/^\s*1\s+/, "");
        const digs = stripped.replace(/\s+/g, "");
        if (/^1[1-4]/.test(digs)) chunk = stripped;
        else continue; // ":1 100076840" → 100076840 not a box id; skip false 1100076840
      }
      let digits = chunk.replace(/\s+/g, "");
      // Stop at first non-box run — keep leading candidate only
      if (digits.length > 14) digits = digits.slice(0, 14);
      if (digits.length === 9) {
        const after = t.slice(m.index + m[0].length, m.index + m[0].length + 2);
        const extra = after.match(/^(\d)/); // only glued digit, not " 3" noise
        if (extra) digits += extra[1];
        else if (isValidBoxId(digits + digits.slice(-1))) {
          // 110026005 → 1100260055; NOT early-accepted (see colon9 / acceptGot)
          addVote(votes, digits + digits.slice(-1), "box", weight + 3, "colon9");
        }
      }
      if (digits.length >= 10) {
        const head = digits.slice(0, 10);
        if (isValidBoxId(head)) addVote(votes, head, "box", weight + 5, "colon");
        else {
          for (let i = 0; i <= digits.length - 10; i++) {
            const sub = digits.slice(i, i + 10);
            if (isValidBoxId(sub)) addVote(votes, sub, "box", weight + 5, "colon");
          }
        }
      }
    }
    // OCR glue: "1:1200051469" → prefer real 10-digit after junk "1"
    const gluedColon = t.match(/(?:^|[^\d])1\s*[：:]\s*(1[1-4]\d{8})(?!\d)/);
    if (gluedColon && isValidBoxId(gluedColon[1])) {
      addVote(votes, gluedColon[1], "box", weight + 5, "colon");
    }
    // OCR 常把「箱号／箱碼」讀成亂碼，但會留下 "hao:" / "号:" / "碼" 之類再接號碼
    // Goods-in UI 用「箱碼」而且有時冇冒號：箱碼 1400208544
    const softLabelRe =
      /(?:箱\s*[号號碼码]|[号號碼码]|hao|hao\s*ma|xiang|ma)\s*[：:]?\s*(1[1-4]\d{8})(?!\d)/gi;
    while ((m = softLabelRe.exec(t)) !== null) {
      if (isValidBoxId(m[1])) addVote(votes, m[1], "box", weight + 5, "colon");
    }

    // Collapse spaces inside TA… digit runs: TA0890 2221-1 → TA08902221-1
    const wb = t
      .replace(/[^0-9A-Za-z\-\s]/g, " ")
      .replace(/\bTA\s*([\d\s]+?)(\s*-\s*\d)?\b/gi, (_, digits, suf) => {
        return `TA${String(digits).replace(/\s+/g, "")}${suf ? suf.replace(/\s+/g, "") : ""}`;
      });
    WAYBILL_RE.lastIndex = 0;
    while ((m = WAYBILL_RE.exec(wb)) !== null) {
      const digits = String(m[1]).replace(/\s+/g, "");
      addVote(votes, `TA${digits}-${m[2]}`, "waybill", weight + 3);
    }
    WAYBILL_LOOSE_RE.lastIndex = 0;
    while ((m = WAYBILL_LOOSE_RE.exec(wb)) !== null) {
      const digits = String(m[1]).replace(/\s+/g, "");
      addVote(votes, `TA${digits}`, "waybill", weight);
      // Look ahead for a dangling " - N" on the same line
      const after = wb.slice(m.index + m[0].length, m.index + m[0].length + 8);
      const suf = after.match(/^\s*-\s*(\d)\b/);
      if (suf) addVote(votes, `TA${digits}-${suf[1]}`, "waybill", weight + 3);
    }

    const digitLine = normalizeDashes(t)
      .replace(/[OoQ]/g, "0")
      .replace(/[Il|]/g, "1")
      .replace(/[Ss]/g, "5")
      .replace(/[^0-9\-\s]/g, " ");

    // Drop OCR junk lone "1 " before another 1… number: "1 100076840" must NOT
    // become false box 1100076840 (real 箱号 was 1400076840).
    const digitClean = digitLine.replace(/\b1\s+(1\d{8,})\b/g, "$1");

    // Collapse spaces inside long digit runs (螢幕 OCR 常拆開: 1200 051 469)
    const compact = digitClean.replace(/(\d)\s+(?=\d)/g, "$1");
    // Sliding 10-digit window — catches 11200051469 → 1200051469
    // Also 5:1400076840 → compact 51400076840 (single junk digit prefix)
    // Keep weights low: noisy full-frame OCR invents false ids otherwise.
    for (let i = 0; i <= compact.length - 10; i++) {
      const sub = compact.slice(i, i + 10);
      if (!/^1[1-4]\d{8}$/.test(sub) || !isValidBoxId(sub)) continue;
      const prev = i > 0 ? compact[i - 1] : " ";
      const next = i + 10 < compact.length ? compact[i + 10] : " ";
      const bounded = !/\d/.test(prev) && !/\d/.test(next);
      // OCR often prefixes a junk digit before the real id (1:1200… / 5:1400…)
      const singleJunk =
        /\d/.test(prev) &&
        (i < 2 || !/\d/.test(compact[i - 2])) &&
        !/\d/.test(next);
      if (bounded || singleJunk) {
        addVote(votes, sub, "box", bounded ? weight + 1 : weight);
      }
    }

    // Prefer tokenized numbers (bounded) over digits carved out of long garbage runs
    const tokens = digitClean.split(/\s+/).filter(Boolean);
    tokens.forEach((tok, idx) => {
      const clean = tok.replace(/\s/g, "");
      if (!clean) return;
      // Exact 10-digit (or 10-1) token
      if (/^1[1-4]\d{8}(-\d)?$/.test(clean) && isValidBoxId(clean)) {
        addVote(votes, clean, "box", /-\d$/.test(clean) ? weight + 3 : weight + 1);
        return;
      }
      // Screen OCR junk lead-in: 11200051469 → 1200051469 (NOT 1120005146-9)
      const lead1 = clean.match(/^1(1[1-4]\d{8})$/);
      if (lead1 && isValidBoxId(lead1[1])) {
        addVote(votes, lead1[1], "box", weight + 4);
        return;
      }
      // Row-index glue + 9-digit 箱号 (PTT panel): 55110026005 → 1100260055
      const rowGlue9 = clean.match(/^\d{1,2}(1[1-4]\d{7})$/);
      if (rowGlue9 && isValidBoxId(rowGlue9[1] + rowGlue9[1].slice(-1))) {
        addVote(votes, rowGlue9[1] + rowGlue9[1].slice(-1), "box", weight + 4, "colon");
      }
      // Yellow label: OCR drops hyphen → 12001902491 → 1200190249-1
      // Exact 11-digit token only — never carve -N out of 批號 long runs
      const glued = clean.match(/^(1[1-4]\d{8})(\d)$/);
      if (glued && isValidBoxId(`${glued[1]}-${glued[2]}`)) {
        addVote(votes, `${glued[1]}-${glued[2]}`, "box", weight + 4);
        return;
      }
      // "1200190249" + next token "-1" (require hyphen — bare "5" is not a suffix)
      const next = tokens[idx + 1] || "";
      if (/^1[1-4]\d{8}$/.test(clean) && isValidBoxId(clean)) {
        const suf = next.match(/^[-–—_](\d)$/);
        if (suf) addVote(votes, `${clean}-${suf[1]}`, "box", weight + 4);
      }
      // Trailing box id after short OCR garbage prefix only, e.g. "157"+"1200210118-1"
      const trail = clean.match(/^(\d{1,5})(1[1-4]\d{8})(-\d)?$/);
      if (trail && isValidBoxId(trail[2] + (trail[3] || ""))) {
        const full = trail[3] ? `${trail[2]}${trail[3]}` : trail[2];
        addVote(votes, full, "box", weight + 2);
      }
      // Trailing 10-digit (or glued 11) after short garbage prefix
      // Short garbage prefix + exact 10/11 — whole token only (not 批號 01287194994260618…)
      const trail11 = clean.match(/^(\d{1,2})(1[1-4]\d{8})(\d)?$/);
      if (trail11) {
        // 1 + 10-digit (junk lead) beats inventing -N
        if (trail11[1] === "1" && trail11[3] && isValidBoxId(trail11[2] + trail11[3])) {
          const ten = (trail11[2] + trail11[3]).slice(0, 10);
          if (isValidBoxId(ten)) addVote(votes, ten, "box", weight + 4);
        } else if (trail11[3] && isValidBoxId(`${trail11[2]}-${trail11[3]}`)) {
          // Exact 11 after tiny prefix only (yellow-style); skip if looks like batch (prefix 0)
          if (trail11[1] !== "0") {
            addVote(votes, `${trail11[2]}-${trail11[3]}`, "box", weight + 3);
          }
        }
        if (!trail11[3] && isValidBoxId(trail11[2])) {
          addVote(votes, trail11[2], "box", weight + 2);
        }
      }
    });

    // Whole-line: prefer junk-1+10-digit; -N only on bounded exact 11 (not inside 批號)
    const solid = digitClean.replace(/\s+/g, "");
    const leadSolid = solid.match(/(?:^|[^\d])1(1[1-4]\d{8})(?:[^\d]|$)/);
    if (leadSolid && isValidBoxId(leadSolid[1])) {
      addVote(votes, leadSolid[1], "box", weight + 3);
    }
    // Bounded exact 11 only (yellow glued hyphen) — never carve out of 批號 long runs
    const gluedBound = /(?:^|[^\d])(1[1-4]\d{8})(\d)(?=[^\d]|$)/g;
    let gm;
    while ((gm = gluedBound.exec(solid)) !== null) {
      if (isValidBoxId(`${gm[1]}-${gm[2]}`)) {
        addVote(votes, `${gm[1]}-${gm[2]}`, "box", weight + 2);
      }
    }

    BOX_RE.lastIndex = 0;
    while ((m = BOX_RE.exec(digitLine)) !== null) {
      const bare = m[1];
      const pfx = bare.slice(0, 2);
      if (!BOX_PREFIX.has(pfx)) continue;
      // Skip if match sits inside a longer digit run (order nos / timestamps)
      const start = m.index;
      const end = start + m[0].length;
      const prev = start > 0 ? digitLine[start - 1] : " ";
      const next = end < digitLine.length ? digitLine[end] : " ";
      const bounded = !/\d/.test(prev) && !/\d/.test(next);
      const full = m[2] != null ? `${bare}-${m[2]}` : bare;
      addVote(votes, full, "box", bounded ? (m[2] != null ? weight + 2 : weight) : Math.max(1, weight - 2));
      if (m[2] != null) addVote(votes, bare, "box", Math.max(1, (bounded ? weight : weight - 2) - 1));
      // Bare match + immediate "-N" only (no spaces) — spaced " - 5" is usually UI noise
      if (m[2] == null) {
        const after = digitLine.slice(end, end + 3);
        const suf = after.match(/^-(\d)(?:\D|$)/);
        if (suf) addVote(votes, `${bare}-${suf[1]}`, "box", weight + 4);
      }
    }
  });
}

function harvestCodePayload(raw, votes) {
  if (!raw) return;
  const t = String(raw).trim();
  harvestText(t, votes, 3);
  // Pure payload: 10 digits or 10-1 or TA…
  if (/^1[1-4]\d{8}(-\d)?$/.test(t)) addVote(votes, t, "box", 4);
  if (/^TA\d{8,}-\d$/i.test(t)) addVote(votes, t.toUpperCase(), "waybill", 4);
  if (/^TA\d{8,}$/i.test(t)) addVote(votes, t.toUpperCase(), "waybill", 3);
}

function looksLikeDateNoise(value) {
  const d = String(value || "").replace(/-/g, "");
  // Order dates / timestamps often OCR into fake box ids, e.g. 1320251013
  // Only reject when a real 2020–2039 year is embedded — NOT tote ids like
  // 1200051469 (the old mmdd heuristic false-positive on "000514").
  if (/20[2-3]\d/.test(d)) return true;
  return false;
}

function isValidBoxId(value) {
  const m = String(value || "").match(/^(1[1-4]\d{8})(?:-(\d))?$/);
  if (!m) return false;
  if (looksLikeDateNoise(m[1])) return false;
  return true;
}

function isValidWaybill(value) {
  return /^TA\d{8,}(?:-\d)?$/i.test(String(value || ""));
}

function pickBest(votes, preferWaybill, preferSuffix = false) {
  let list = Object.values(votes).filter((item) => {
    if (item.kind === "waybill") return isValidWaybill(item.value);
    return isValidBoxId(item.value);
  });
  if (!list.length) return null;

  // Waybill: if both bare TA… and TA…-N exist, keep suffix
  list = list.filter((i) => {
    if (i.kind !== "waybill" || /-\d$/i.test(i.value)) return true;
    const bareKey = i.value.toUpperCase();
    return !list.some(
      (o) =>
        o.kind === "waybill" &&
        /-\d$/i.test(o.value) &&
        o.value.toUpperCase().replace(/-\d$/, "") === bareKey
    );
  });

  // If any colon/label bare 箱号 exists, drop soup-invented -N (批號 → 1287194994-2)
  const hasColonBare = list.some(
    (i) => i.kind === "box" && !/-\d$/.test(i.value) && (i.colon > 0 || i.colon9 > 0)
  );

  // Box: keep -N only when it clearly beats bare twin (real yellow suffix).
  list = list.filter((i) => {
    if (i.kind !== "box" || !/-\d$/.test(i.value)) return true;
    if (hasColonBare && !(i.colon > 0)) return false;
    const bare = i.value.replace(/-\d$/, "");
    const twin = votes[bare];
    if (!twin) return false;
    // Yellow tote prints the -N suffix on the same line; keep it when it ties/beats bare.
    if (preferSuffix) return i.n >= 8 && i.n >= twin.n;
    return i.n >= twin.n + 3;
  });
  // If -N won, drop the bare twin
  const boxSuffixed = new Set(
    list.filter((i) => i.kind === "box" && /-\d$/.test(i.value)).map((i) => i.value.replace(/-\d$/, ""))
  );
  list = list.filter((i) => {
    if (i.kind !== "box" || /-\d$/.test(i.value)) return true;
    return !boxSuffixed.has(i.value);
  });

  const score = (item) => {
    let s = item.n * 10;
    if (preferWaybill && item.kind === "waybill") s += 5;
    if (!preferWaybill && item.kind === "box") s += 5;
    // True 10-digit colon/label hits beat digit-soup / 批號 / colon9 guesses
    if (item.colon) s += 40 + item.colon * 5;
    else if (item.colon9) s += 15 + item.colon9 * 2;
    // Prefer bare screen 箱号 over invented -N unless yellow label clearly wins
    if (/-\d$/.test(item.value)) s += item.colon ? 6 : -8;
    return s;
  };

  list.sort((a, b) => score(b) - score(a));
  return list[0] || null;
}

function tryQr(cv, votes) {
  try {
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const { width, height } = cv;
    const img = cx.getImageData(0, 0, width, height);
    const code = jsQR(img.data, width, height, { inversionAttempts: "attemptBoth" });
    if (code && code.data) harvestCodePayload(code.data, votes);
  } catch (_) {
    /* ignore */
  }
}

function tryBarcode(cv, votes) {
  try {
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const { width, height } = cv;
    const img = cx.getImageData(0, 0, width, height);
    const luminances = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j++) {
      luminances[j] =
        (img.data[i] * 299 + img.data[i + 1] * 587 + img.data[i + 2] * 114) / 1000;
    }
    const source = new RGBLuminanceSource(luminances, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.ITF,
      BarcodeFormat.QR_CODE,
      BarcodeFormat.UPC_A,
    ]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    const reader = new MultiFormatReader();
    reader.setHints(hints);
    const result = reader.decode(bitmap);
    if (result && result.getText) harvestCodePayload(result.getText(), votes);
  } catch (_) {
    /* ignore — common when no barcode */
  }
}

/** Monitor UI: top-left area around 「箱号:」. */
/**
 * Detect the bright monitor rectangle inside a warehouse photo.
 * Returns a cropped canvas of that screen, or the original if none found.
 */
function detectScreenCanvas(cv) {
  try {
    const W = cv.width;
    const H = cv.height;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const data = cx.getImageData(0, 0, W, H).data;
    const bright = new Uint8Array(W * H);
    let sumG = 0;
    for (let i = 0, k = 0; i < data.length; i += 4, k++) {
      const g = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      sumG += g;
      bright[k] = g > 115 ? 1 : 0;
    }
    // Yellow/blue tote close-ups are bright overall — don't crop them as "screens"
    const meanG = sumG / (W * H);
    if (meanG > 95) return cv;
    // Integral image for fast rectangle sums
    const integ = new Float64Array((W + 1) * (H + 1));
    for (let y = 1; y <= H; y++) {
      let row = 0;
      for (let x = 1; x <= W; x++) {
        row += bright[(y - 1) * W + (x - 1)];
        integ[y * (W + 1) + x] = integ[(y - 1) * (W + 1) + x] + row;
      }
    }
    const rectSum = (x0, y0, x1, y1) => {
      const A = integ[y0 * (W + 1) + x0];
      const B = integ[y0 * (W + 1) + x1];
      const C = integ[y1 * (W + 1) + x0];
      const D = integ[y1 * (W + 1) + x1];
      return D - B - C + A;
    };
    // Scan coarse windows for densest bright block (≥25% of frame, ≥55% fill)
    let best = null;
    const stepX = Math.max(8, Math.floor(W / 40));
    const stepY = Math.max(8, Math.floor(H / 40));
    for (let y0 = 0; y0 < H * 0.55; y0 += stepY) {
      for (let x0 = 0; x0 < W * 0.35; x0 += stepX) {
        for (const hf of [0.35, 0.45, 0.55]) {
          for (const wf of [0.55, 0.7, 0.85]) {
            const y1 = Math.min(H, y0 + Math.round(H * hf));
            const x1 = Math.min(W, x0 + Math.round(W * wf));
            const area = (x1 - x0) * (y1 - y0);
            if (area < W * H * 0.22) continue;
            const sum = rectSum(x0, y0, x1, y1);
            const fill = sum / area;
            if (fill < 0.5) continue;
            const score = fill * Math.sqrt(area);
            if (!best || score > best.score) best = { x0, y0, x1, y1, score, fill };
          }
        }
      }
    }
    if (!best) return cv;
    // Require a real "monitor in a dark room": enough dark surround left around the rect
    const areaFrac = ((best.x1 - best.x0) * (best.y1 - best.y0)) / (W * H);
    if (areaFrac > 0.85) return cv;
    const pad = Math.round(Math.min(W, H) * 0.01);
    const x = Math.max(0, best.x0 - pad);
    const y = Math.max(0, best.y0 - pad);
    const w = Math.min(W, best.x1 + pad) - x;
    const h = Math.min(H, best.y1 + pad) - y;
    if (w < 80 || h < 80) return cv;
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    out.getContext("2d").drawImage(cv, x, y, w, h, 0, 0, w, h);
    return out;
  } catch (_) {
    return cv;
  }
}

function cropRel(cv, rx, ry, rw, rh) {
  const W = cv.width;
  const H = cv.height;
  const x = Math.round(W * rx);
  const y = Math.round(H * ry);
  const w = Math.max(40, Math.round(W * rw));
  const h = Math.max(30, Math.round(H * rh));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(cv, x, y, w, h, 0, 0, w, h);
  return c;
}

function screenCrops(cv) {
  /* HKTV 工作站：
   *  - PTT / Single Pick：頂部 detail panel「箱号」
   *  - Goods-in 檢查站：四格 A/B/C/D，箱碼喺中左（B 格下方）
   * full-upper 最嘈，放到最後 */
  const boxes = [
    // Left detail first (Single Pick); phone-portrait panel next (箱号, shy of 批號)
    [0.0, 0.06, 0.48, 0.30], // left detail panel (Single Pick)
    [0.12, 0.08, 0.55, 0.24], // phone / angled：箱号 row + panel
    [0.55, 0.06, 0.45, 0.30], // right detail panel (PTT 箱号)
    [0.0, 0.38, 0.55, 0.42], // Goods-in：箱碼 under B cell
    [0.02, 0.48, 0.40, 0.28], // Goods-in：tight 箱碼 line
    [0.58, 0.08, 0.40, 0.20], // right 箱号 tight
    [0.0, 0.04, 1.0, 0.36], // full upper last
  ];
  return boxes.map(([rx, ry, rw, rh]) => cropRel(cv, rx, ry, rw, rh));
}

/** Phone portrait of a monitor: coords on the full frame (not detectScreen crop). */
function phoneMonitorCrops(cv) {
  if (cv.height <= cv.width * 1.05) return [];
  return [
    [0.12, 0.1, 0.5, 0.22], // proven: "5:14000 76840" → 1400076840
    [0.15, 0.12, 0.45, 0.16],
    [0.1, 0.08, 0.55, 0.28],
  ].map(([rx, ry, rw, rh]) => cropRel(cv, rx, ry, rw, rh));
}

/** Yellow tote close-up: strong yellow chroma (not a grey/blue monitor UI). */
function looksLikeYellowTote(cv) {
  try {
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const { width: W, height: H } = cv;
    const step = Math.max(2, Math.floor(Math.min(W, H) / 60));
    const d = cx.getImageData(0, 0, W, H).data;
    let yellow = 0;
    let n = 0;
    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        const i = (y * W + x) * 4;
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        if (r > 140 && g > 120 && b < 110 && (r + g) / 2 - b > 45) yellow++;
        n++;
      }
    }
    return n > 0 && yellow / n > 0.28;
  } catch (_) {
    return false;
  }
}

function isYellowPx(r, g, b) {
  return r > 140 && g > 120 && b < 110 && (r + g) / 2 - b > 45;
}

function isBluePx(r, g, b) {
  return b > 110 && b > r + 25 && b > g + 10 && r < 140;
}

/** Downsampled colour blobs so a warehouse photo of one/two totes can be cropped. */
function findColourBlobs(cv, pred, minFrac = 0.045) {
  try {
    const W = cv.width;
    const H = cv.height;
    const scale = Math.max(1, Math.round(Math.max(W, H) / 96));
    const w = Math.max(8, Math.ceil(W / scale));
    const h = Math.max(8, Math.ceil(H / scale));
    const tmp = document.createElement("canvas");
    tmp.width = w;
    tmp.height = h;
    const tx = tmp.getContext("2d", { willReadFrequently: true });
    tx.drawImage(cv, 0, 0, w, h);
    const d = tx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (pred(d[i], d[i + 1], d[i + 2])) mask[y * w + x] = 1;
      }
    }
    const seen = new Uint8Array(w * h);
    const blobs = [];
    const stack = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      let minx = w, miny = h, maxx = 0, maxy = 0, area = 0;
      stack.length = 0;
      stack.push(i);
      seen[i] = 1;
      while (stack.length) {
        const cur = stack.pop();
        const x = cur % w;
        const y = (cur - x) / w;
        area++;
        if (x < minx) minx = x;
        if (y < miny) miny = y;
        if (x > maxx) maxx = x;
        if (y > maxy) maxy = y;
        const neigh = [cur - 1, cur + 1, cur - w, cur + w];
        for (const n of neigh) {
          if (n < 0 || n >= mask.length || seen[n] || !mask[n]) continue;
          const nx = n % w;
          if (Math.abs(nx - x) + Math.abs(((n - nx) / w) - y) !== 1) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
      const frac = area / (w * h);
      if (frac < minFrac) continue;
      const pad = Math.round(scale * 2);
      const x0 = Math.max(0, minx * scale - pad);
      const y0 = Math.max(0, miny * scale - pad);
      const x1 = Math.min(W, (maxx + 1) * scale + pad);
      const y1 = Math.min(H, (maxy + 1) * scale + pad);
      blobs.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, frac });
    }
    blobs.sort((a, b) => b.frac - a.frac);
    // JPEG / lighting can split one tote into nearby fragments — merge those.
    const merged = [];
    blobs.forEach((b) => {
      const hit = merged.find((m) => {
        const gapX = Math.max(0, Math.max(m.x, b.x) - Math.min(m.x + m.w, b.x + b.w));
        const gapY = Math.max(0, Math.max(m.y, b.y) - Math.min(m.y + m.h, b.y + b.h));
        return gapX < W * 0.02 && gapY < H * 0.02;
      });
      if (!hit) {
        merged.push({ ...b });
        return;
      }
      const x0 = Math.min(hit.x, b.x);
      const y0 = Math.min(hit.y, b.y);
      const x1 = Math.max(hit.x + hit.w, b.x + b.w);
      const y1 = Math.max(hit.y + hit.h, b.y + b.h);
      hit.x = x0;
      hit.y = y0;
      hit.w = x1 - x0;
      hit.h = y1 - y0;
      hit.frac += b.frac;
    });
    merged.sort((a, b) => b.frac - a.frac);
    return merged;
  } catch (_) {
    return [];
  }
}

function cropBlob(cv, blob) {
  const c = document.createElement("canvas");
  c.width = Math.max(40, blob.w);
  c.height = Math.max(30, blob.h);
  c.getContext("2d").drawImage(cv, blob.x, blob.y, blob.w, blob.h, 0, 0, c.width, c.height);
  return c;
}

function boxBase(value) {
  return String(value || "").replace(/-\d$/, "");
}

async function recognize(cv, whitelist, psm) {
  const w = await getWorker();
  await w.setParameters({
    tessedit_char_whitelist: whitelist,
    tessedit_pageseg_mode: String(psm),
  });
  // tesseract.js prefers ImageBitmap / HTMLCanvasElement; pass canvas or data URL
  const r = await w.recognize(cv);
  return (r && r.data && r.data.text) || "";
}

const WL_DIGITS = "0123456789-";
const WL_SCREEN = "0123456789-:：";
const WL_SCREEN_LOOSE = "0123456789-:：haoHAO号號碼码箱";
const WL_WAYBILL = "TA0123456789-ta ";

/** Hard cap — phone OCR ~2–4s each; keep wall time under ~20s when possible. */
const MAX_OCR_TRIES = 8;

/**
 * @param {Blob} blob
 * @param {{ preferWaybill?: boolean }} opts
 */
export async function readBoxId(blob, opts = {}) {
  const t0 = Date.now();
  const preferWaybill = !!opts.preferWaybill;
  const votes = {};
  let tried = 0;
  let done = false;

  const st = await ensureOcr();
  if (!st.ok) {
    return {
      ok: false,
      value: "",
      kind: "",
      votes: 0,
      tried: 0,
      secs: 0,
      why: st.msg || "OCR 引擎未載入",
    };
  }

  const raw = await canvasFromBlob(blob);
  // Warehouse photos often frame the dark room + monitor; OCR the bright screen first.
  let base = detectScreenCanvas(raw);
  const yellowBlobs = preferWaybill ? [] : findColourBlobs(raw, isYellowPx);
  const blueBlobs = preferWaybill ? [] : findColourBlobs(raw, isBluePx);
  const toteBlobs = yellowBlobs.length ? yellowBlobs : blueBlobs;
  const preferSuffix = !preferWaybill && (yellowBlobs.length > 0 || looksLikeYellowTote(raw));
  // One tote filling part of a dark frame: crop to the label so monitor-style crops
  // don't waste the try budget. Two similar totes: keep going, then refuse if IDs clash.
  if (toteBlobs.length === 1 && toteBlobs[0].frac < 0.82) {
    base = cropBlob(raw, toteBlobs[0]);
  } else if (toteBlobs.length >= 2 && toteBlobs[1].frac >= toteBlobs[0].frac * 0.45) {
    base = cropBlob(raw, toteBlobs[0]);
  }

  // Fast path: QR / barcode upright first (rotations only if needed)
  for (const src of [base, raw]) {
    tryQr(src, votes);
    tryBarcode(src, votes);
  }
  let got = pickBest(votes, preferWaybill, preferSuffix);
  const multiTote =
    toteBlobs.length >= 2 && toteBlobs[1].frac >= toteBlobs[0].frac * 0.45;
  if (got && got.n >= 3 && /-\d$/.test(got.value)) {
    if (!multiTote && (!preferWaybill || got.kind === "waybill")) {
      return {
        ok: true,
        value: got.value,
        kind: got.kind,
        votes: got.n,
        tried: 0,
        secs: Math.round((Date.now() - t0) / 100) / 10,
        why: "qr/barcode",
      };
    }
  }
  // Rotated QR only when upright missed
  if (!got || got.n < 2) {
    for (const src of [base]) {
      [90, 270].forEach((deg) => {
        const r = rotColour(src, deg);
        tryQr(r, votes);
        tryBarcode(r, votes);
      });
    }
    got = pickBest(votes, preferWaybill, preferSuffix);
    if (got && got.n >= 3 && /-\d$/.test(got.value)) {
      if (!multiTote && (!preferWaybill || got.kind === "waybill")) {
        return {
          ok: true,
          value: got.value,
          kind: got.kind,
          votes: got.n,
          tried: 0,
          secs: Math.round((Date.now() - t0) / 100) / 10,
          why: "qr/barcode",
        };
      }
    }
  }

  const acceptGot = (g) => {
    if (!g) return false;
    if (preferWaybill && g.kind !== "waybill") return false;
    // Bare screen ids: run ≥3 OCR passes so 批號 / junk "1" can be outvoted
    if (tried < 3 && g.kind === "box" && !/-\d$/i.test(g.value)) return false;
    if (/-\d$/i.test(g.value)) {
      // Waybill -N is trusted; box -N needs bare twin (blocks 批號 → 1287194994-2)
      if (g.kind === "waybill") return g.n >= 2;
      const bare = g.value.replace(/-\d$/, "");
      const twin = votes[bare];
      const colonBare = Object.values(votes).some(
        (v) => v.kind === "box" && !/-\d$/.test(v.value) && v.colon > 0
      );
      if (colonBare && !(g.colon > 0)) return false;
      if (preferSuffix) return !!(twin && g.n >= 8 && g.n >= twin.n);
      return !!(twin && twin.n >= 1 && g.n >= twin.n + 3);
    }
    // True 10-digit colon/label → trust; colon9 (9+repeat) needs more evidence / later picks
    if (g.colon && g.colon >= 3) return true;
    if (g.colon9 && g.colon9 >= 6 && g.n >= 8) return true;
    return g.n >= 10;
  };

  const runDigits = async (cv, psm, weight = 1, whitelist = WL_DIGITS) => {
    if (done || tried >= MAX_OCR_TRIES) return;
    tried++;
    try {
      // Wide short UI bands: moderate upscale. Tall/narrow label strips: stronger.
      // Mid panels use 2.5 — 2.2 misread 14000→110007 on phone monitor shots.
      const aspect = cv.width / Math.max(1, cv.height);
      const k =
        cv.height >= 320 && aspect > 1.8
          ? 1.85
          : cv.width < 500
            ? 3
            : cv.width < 1100
              ? 2.5
              : 1.8;
      const txt = await recognize(pad(scale(cv, k), 14), whitelist, psm);
      harvestText(txt, votes, weight);
      got = pickBest(votes, preferWaybill, preferSuffix);
      if (acceptGot(got)) done = true;
    } catch (_) {
      /* continue */
    }
  };

  const runWaybill = async (cv, psm, weight = 1) => {
    if (done || tried >= MAX_OCR_TRIES) return;
    tried++;
    try {
      const k = cv.width < 500 ? 2.5 : cv.width < 900 ? 1.8 : 1.4;
      const txt = await recognize(pad(scale(cv, k), 14), WL_WAYBILL, psm);
      harvestText(txt, votes, weight);
      got = pickBest(votes, preferWaybill, preferSuffix);
      if (acceptGot(got)) done = true;
    } catch (_) {
      /* continue */
    }
  };

  // Prefer the path that matches the section (爆箱 → waybill first)
  if (preferWaybill) {
    for (const c of waybillCrops(base)) {
      await runWaybill(c, 6, 3);
      if (done) break;
    }
    if (!done) {
      for (const c of labelBands(base, [0])) {
        await runDigits(c, 7, 2);
        if (done) break;
      }
    }
  } else {
    const yellowTote = looksLikeYellowTote(base) || yellowBlobs.length > 0;
    const phone = phoneMonitorCrops(raw);
    const screens = [...phone, ...screenCrops(base)];

    if (!yellowTote) {
      // Monitor / workstation — phone-portrait panel + detail/Goods-in; WL_SCREEN first
      // One whitelist pass per crop so try-budget reaches mid-left 箱碼
      for (const c of screens.slice(0, 5)) {
        await runDigits(c, 6, 3, WL_SCREEN);
        if (done) break;
      }
      if (!done) {
        for (const c of screens.slice(0, 5)) {
          await runDigits(c, 6, 3, "");
          if (done) break;
        }
      }
    }

    // Yellow / blue tote label paths
    if (!done) {
      const vert = verticalDigitCrops(base);
      const vertFirst = vert.filter((_, i) => i % 2 === 0).slice(0, 2);
      for (const c of vertFirst) {
        await runDigits(c, 7, 3);
        if (done) break;
      }
    }
    if (!done) {
      const bands = labelBands(base, [0]);
      const labelList = bands.length ? bands : toteLabelCrops(base);
      for (const c of labelList.slice(0, 2)) {
        await runDigits(c, 7, 2);
        if (done) break;
      }
    }

    // Screen fallback (yellow miss / remaining tight + full-upper)
    if (!done) {
      const rest = yellowTote ? screens.slice(0, 3) : screens.slice(4);
      for (const c of rest) {
        await runDigits(c, 6, 3, WL_SCREEN);
        if (done) break;
      }
    }
  }

  // Pass C: waybill (non-爆箱 fallback) / extra mid crop
  if (!done) {
    for (const c of waybillCrops(base).slice(0, preferWaybill ? 1 : 2)) {
      await runWaybill(c, 6, 3);
      if (done) break;
    }
  }

  // Pass D: one full-frame fallback
  if (!done && tried < MAX_OCR_TRIES) {
    await runDigits(base, 6, 2, preferWaybill ? WL_WAYBILL : WL_SCREEN);
  }

  // Second tote in frame: OCR that crop too, so we don't silently keep the neighbour's id.
  if (
    !preferWaybill &&
    toteBlobs.length >= 2 &&
    toteBlobs[1].frac >= toteBlobs[0].frac * 0.45
  ) {
    const other = cropBlob(raw, toteBlobs[1]);
    try {
      const txt = await recognize(pad(scale(other, other.width < 500 ? 2.4 : 1.8), 14), WL_DIGITS, 7);
      harvestText(txt, votes, 3);
    } catch (_) {
      /* ignore */
    }
  }

  got = pickBest(votes, preferWaybill, preferSuffix);
  const bases = {};
  Object.values(votes).forEach((item) => {
    if (!item || item.kind !== "box" || !isValidBoxId(item.value)) return;
    const b = boxBase(item.value);
    bases[b] = (bases[b] || 0) + item.n;
  });
  const ranked = Object.entries(bases).sort((a, b) => b[1] - a[1]);
  const clash =
    multiTote &&
    ranked.length >= 2 &&
    ranked[1][1] >= 5 &&
    ranked[1][1] >= ranked[0][1] * 0.4;
  // After all crops: allow colon9 winners (9+repeat) — early-accept still requires true 10-digit colon.
  // 爆箱（preferWaybill）唔好用呢個 box colon9 後備，否則會填咗箱號而唔係 waybill。
  const okv = !!(
    !clash &&
    got &&
    (acceptGot(got) ||
      (!preferWaybill &&
        got.kind === "box" &&
        !/-\d$/.test(got.value) &&
        got.colon9 >= 3 &&
        got.n >= 5))
  );
  return {
    ok: okv,
    value: okv ? got.value : "",
    kind: okv ? got.kind : "",
    votes: got ? got.n : 0,
    tried,
    secs: Math.round((Date.now() - t0) / 100) / 10,
    why: clash
      ? "相片入面有多過一個箱號，請影近目標箱再試，或者自己打"
      : okv
        ? "ok"
        : "讀唔到（寧願留白，唔亂填）",
  };
}
