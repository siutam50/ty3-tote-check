import PptxGenJS from "pptxgenjs";

const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/* Clear warehouse-report palette — slate + teal, high contrast */
const C = {
  ink: "0F172A",
  muted: "64748B",
  line: "E2E8F0",
  soft: "F1F5F9",
  white: "FFFFFF",
  navy: "0F2744",
  teal: "0F766E",
  tealSoft: "CCFBF1",
  fail: "B91C1C",
  failBg: "FEF2F2",
  ok: "15803D",
};

const TY3_SEC_PPT_NAME = {
  PTT: "PTT",
  "Single pick": "Single Pick",
  "Single Pick": "Single Pick",
  爆箱: "爆箱(Order tote)",
  Goodsin: "Goodsin",
};
const TY3_SEC_ID_LABEL = { 爆箱: "Waybill" };
/* Photo grid sits below the navy fail header (~2.2") */
const TY3_LAYOUTS = {
  1: [[0.4, 2.25, 12.53, 4.95]],
  2: [
    [0.4, 2.25, 6.1, 4.95],
    [6.83, 2.25, 6.1, 4.95],
  ],
  3: [
    [0.4, 2.25, 7.4, 4.95],
    [8.05, 2.25, 4.88, 2.35],
    [8.05, 4.85, 4.88, 2.35],
  ],
  4: [
    [0.4, 2.25, 6.1, 2.35],
    [6.83, 2.25, 6.1, 2.35],
    [0.4, 4.85, 6.1, 2.35],
    [6.83, 4.85, 6.1, 2.35],
  ],
};
const TY3_HEADERS = [
  "Type",
  "Total checked",
  "Pass",
  "Fail",
  "Error rate",
];

function ty3PptName(n) {
  return TY3_SEC_PPT_NAME[n] || n;
}

function ty3Dmy(d) {
  const p = String(d || "").split("-");
  if (p.length !== 3) return "";
  return `${parseInt(p[2], 10)}/${parseInt(p[1], 10)}/${p[0]}`;
}

function ty3Grid(n) {
  const top = 2.25;
  const W = 13.333;
  const H = 7.5;
  const avail = H - top - 0.25;
  const cols = n <= 6 ? 3 : 4;
  const rows = Math.ceil(n / cols);
  const gap = 0.16;
  const w = (W - 0.8 - gap * (cols - 1)) / cols;
  const h = (avail - gap * (rows - 1)) / rows;
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    out.push([0.4 + c * (w + gap), top + r * (h + gap), w, h]);
  }
  return out;
}

function ty3Fit(box, iw, ih) {
  const L = box[0];
  const T = box[1];
  const W = box[2];
  const H = box[3];
  if (!iw || !ih) return { x: L, y: T, w: W, h: H };
  const target = W / H;
  const src = iw / ih;
  let w;
  let h;
  if (src > target) {
    w = W;
    h = W / src;
  } else {
    h = H;
    w = H * src;
  }
  return { x: L + (W - w) / 2, y: T + (H - h) / 2, w, h };
}

function ty3ImgSize(dataUrl) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => res({ w: 0, h: 0 });
    im.src = dataUrl;
  });
}

function ty3B64ToDataUrl(b64) {
  if (/^data:/.test(b64)) return b64;
  return `data:image/jpeg;base64,${b64}`;
}

/** Shrink photos before embedding — big PPTX breaks Android Web Share. */
function compressDataUrl(dataUrl, maxSide, quality) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
        const w = Math.max(1, Math.round(im.naturalWidth * scale));
        const h = Math.max(1, Math.round(im.naturalHeight * scale));
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        const cx = cv.getContext("2d");
        cx.fillStyle = "#fff";
        cx.fillRect(0, 0, w, h);
        cx.drawImage(im, 0, 0, w, h);
        res(cv.toDataURL("image/jpeg", quality));
      } catch (_) {
        res(dataUrl);
      }
    };
    im.onerror = () => res(dataUrl);
    im.src = dataUrl;
  });
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function failReason(f) {
  let reason = f.reason || "";
  if (reason === "其他" && f.caption) reason = `其他：${f.caption}`;
  return reason;
}

function sectionStats(secs, f) {
  let sec = null;
  for (let i = 0; i < secs.length; i++) {
    if (secs[i].name === f.sec || secs[i].id === f.secId) {
      sec = secs[i];
      break;
    }
  }
  const pass = sec ? sec.pass | 0 : 0;
  const tot = sec ? (sec.pass | 0) + (sec.fail | 0) : 0;
  return { pass, tot, name: ty3PptName(f.sec || (sec && sec.name) || "") };
}

/** In-app HTML preview that mirrors the PPT (no download needed). */
export function buildPptPreviewHtml(bundle) {
  const secs = bundle.sections || [];
  const fails = bundle.fails || [];
  let tTotal = 0;
  let tPass = 0;
  let tFail = 0;
  const rows = secs
    .map((sec) => {
      const p = sec.pass | 0;
      const f = sec.fail | 0;
      const tot = p + f;
      tTotal += tot;
      tPass += p;
      tFail += f;
      const rate = tot ? ((f * 100) / tot).toFixed(2) : "0.00";
      const bad = f > 0;
      return `<tr>
        <td>${esc(ty3PptName(sec.name))}</td>
        <td>${tot}</td><td>${p}</td>
        <td class="${bad ? "bad" : ""}">${f}</td>
        <td class="${bad ? "bad" : ""}">${rate}%</td>
      </tr>`;
    })
    .join("");
  const gRate = tTotal ? ((tFail * 100) / tTotal).toFixed(2) : "0.00";

  const cover = `
    <article class="pv-slide pv-cover">
      <div class="pv-band">
        <div class="pv-kicker">TY3 · 3PL</div>
        <h3>Tote checking report</h3>
        <div class="pv-date">${esc(ty3Dmy(bundle.date))} · 沒扣分</div>
      </div>
      <div class="pv-table-wrap">
        <table class="pv-table">
          <thead><tr>
            <th>Type</th><th>Checked</th><th>Pass</th><th>Fail</th><th>Error</th>
          </tr></thead>
          <tbody>
            ${rows}
            <tr class="pv-total">
              <td>Total</td><td>${tTotal}</td><td>${tPass}</td>
              <td class="${tFail ? "bad" : ""}">${tFail}</td>
              <td class="${tFail ? "bad" : ""}">${gRate}%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>`;

  const failSlides = fails
    .map((f, idx) => {
      const st = sectionStats(secs, f);
      const idLabel = TY3_SEC_ID_LABEL[f.sec] || "箱號";
      const imgs = (f.photos || []).concat(f.box || []);
      const imgHtml = imgs.length
        ? imgs
            .map(
              (im, i) =>
                `<figure class="pv-fig"><img src="${ty3B64ToDataUrl(im.b64)}" alt=""><figcaption>${
                  i < (f.photos || []).length ? "問題相" : "箱號相"
                }</figcaption></figure>`
            )
            .join("")
        : `<div class="pv-empty">冇相片</div>`;
      return `
      <article class="pv-slide pv-fail">
        <div class="pv-fail-top">
          <div class="pv-fail-meta">
            <div class="pv-sec">${esc(st.name)}</div>
            <div class="pv-pass">${st.pass}/${st.tot} pass</div>
          </div>
          <div class="pv-box"><span>${esc(idLabel)}</span>${esc(f.boxNo || "—")}</div>
          <div class="pv-issue">問題  ${esc(failReason(f))}</div>
        </div>
        <div class="pv-imgs n${Math.min(imgs.length, 4)}">${imgHtml}</div>
        <div class="pv-idx">Fail ${idx + 1} / ${fails.length}</div>
      </article>`;
    })
    .join("");

  if (!fails.length) {
    return (
      cover +
      `<article class="pv-slide pv-empty-slide"><p>今日冇 fail 紀錄 — 封面統計表已就緒。</p></article>`
    );
  }
  return cover + failSlides;
}

/**
 * @param {object} bundle
 * @param {{ light?: boolean }} [opts] light = smaller images for WhatsApp Web Share
 */
export function buildPptx(bundle, opts = {}) {
  const light = !!opts.light;
  const maxSide = light ? 900 : 1200;
  const jpegQ = light ? 0.58 : 0.7;

  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "TY3W", width: 13.333, height: 7.5 });
  pptx.layout = "TY3W";
  pptx.author = "TY3 Tote Check";
  pptx.title = `TY3 Tote Check ${bundle.date || ""}`;

  const secs = bundle.sections || [];
  const fails = bundle.fails || [];

  /* -------- Cover -------- */
  const s1 = pptx.addSlide();
  s1.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.333,
    h: 1.55,
    fill: { color: C.navy },
    line: { color: C.navy },
  });
  s1.addText("TY3 · 3PL", {
    x: 0.55,
    y: 0.22,
    w: 8,
    h: 0.32,
    fontSize: 13,
    color: "99F6E4",
    bold: true,
    fontFace: "Arial",
  });
  s1.addText("Tote checking report", {
    x: 0.55,
    y: 0.52,
    w: 10,
    h: 0.55,
    fontSize: 32,
    bold: true,
    color: C.white,
    fontFace: "Arial",
  });
  s1.addShape(pptx.ShapeType.roundRect, {
    x: 9.55,
    y: 0.45,
    w: 3.2,
    h: 0.65,
    fill: { color: C.teal },
    line: { color: C.teal },
    rectRadius: 0.08,
  });
  s1.addText(`${ty3Dmy(bundle.date)}\n沒扣分`, {
    x: 9.55,
    y: 0.48,
    w: 3.2,
    h: 0.6,
    fontSize: 13,
    color: C.white,
    align: "center",
    valign: "middle",
    bold: true,
    fontFace: "Arial",
  });

  const rows = [
    TY3_HEADERS.map((t) => ({
      text: t,
      options: { bold: true, color: C.white, fill: { color: C.teal } },
    })),
  ];
  let tTotal = 0;
  let tPass = 0;
  let tFail = 0;
  secs.forEach((sec, i) => {
    const p = sec.pass | 0;
    const f = sec.fail | 0;
    const tot = p + f;
    tTotal += tot;
    tPass += p;
    tFail += f;
    const rate = tot ? `${((f * 100) / tot).toFixed(2)}%` : "0.00%";
    const bg = i % 2 ? C.soft : C.white;
    const failColor = f > 0 ? C.fail : C.ink;
    rows.push([
      { text: ty3PptName(sec.name), options: { fill: { color: bg }, color: C.ink, align: "left", bold: true } },
      { text: String(tot), options: { fill: { color: bg }, color: C.ink } },
      { text: String(p), options: { fill: { color: bg }, color: C.ok } },
      { text: String(f), options: { fill: { color: bg }, color: failColor, bold: f > 0 } },
      { text: rate, options: { fill: { color: bg }, color: failColor, bold: f > 0 } },
    ]);
  });
  const gRate = tTotal ? `${((tFail * 100) / tTotal).toFixed(2)}%` : "0.00%";
  rows.push([
    { text: "Total", options: { bold: true, fill: { color: C.navy }, color: C.white, align: "left" } },
    { text: String(tTotal), options: { bold: true, fill: { color: C.navy }, color: C.white } },
    { text: String(tPass), options: { bold: true, fill: { color: C.navy }, color: C.white } },
    {
      text: String(tFail),
      options: { bold: true, fill: { color: C.navy }, color: tFail ? "FCA5A5" : C.white },
    },
    {
      text: gRate,
      options: { bold: true, fill: { color: C.navy }, color: tFail ? "FCA5A5" : C.white },
    },
  ]);
  /* Stretch summary table to fill the slide — less empty white below */
  const tableTop = 1.72;
  const tableBottom = 6.88;
  const rowCount = rows.length; /* header + sections + total */
  const rowH = Math.max(0.55, (tableBottom - tableTop) / rowCount);
  const tableFont = rowCount <= 7 ? 20 : 16;
  s1.addTable(rows, {
    x: 0.4,
    y: tableTop,
    w: 12.53,
    colW: [3.7, 2.35, 1.95, 1.95, 2.58],
    rowH,
    border: [
      { type: "solid", pt: 0.75, color: C.line },
      { type: "solid", pt: 0.75, color: C.line },
      { type: "solid", pt: 0.75, color: C.line },
      { type: "solid", pt: 0.75, color: C.line },
    ],
    fontFace: "Arial",
    fontSize: tableFont,
    valign: "middle",
    align: "center",
    autoPage: false,
  });
  s1.addText("Generated by TY3 Tote Check · offline", {
    x: 0.4,
    y: 7.05,
    w: 12.5,
    h: 0.3,
    fontSize: 11,
    color: C.muted,
    fontFace: "Arial",
  });

  /* -------- Fail slides -------- */
  const jobs = [];
  fails.forEach((f) => {
    const st = sectionStats(secs, f);
    const reason = failReason(f);
    const idLabel = TY3_SEC_ID_LABEL[f.sec] || "箱號";

    const sl = pptx.addSlide();
    /* Unified navy header — blue bg, white text (matches cover band) */
    sl.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.333,
      h: 2.05,
      fill: { color: C.navy },
      line: { color: C.navy },
    });
    sl.addText(st.name, {
      x: 0.5,
      y: 0.22,
      w: 8.6,
      h: 0.45,
      fontSize: 24,
      bold: true,
      color: C.white,
      fontFace: "Arial",
    });
    sl.addText(`${st.pass}/${st.tot} pass`, {
      x: 9.2,
      y: 0.28,
      w: 3.6,
      h: 0.4,
      fontSize: 16,
      align: "right",
      color: "99F6E4",
      fontFace: "Arial",
    });
    sl.addText(`${idLabel}  ${f.boxNo || "—"}`, {
      x: 0.5,
      y: 0.75,
      w: 12.3,
      h: 0.5,
      fontSize: 28,
      bold: true,
      color: C.white,
      fontFace: "Arial",
    });
    sl.addShape(pptx.ShapeType.roundRect, {
      x: 0.5,
      y: 1.38,
      w: 12.3,
      h: 0.48,
      fill: { color: "7F1D1D" },
      line: { color: "7F1D1D" },
      rectRadius: 0.05,
    });
    sl.addText(`問題  ${reason}`, {
      x: 0.65,
      y: 1.4,
      w: 12,
      h: 0.44,
      fontSize: 16,
      bold: true,
      color: C.white,
      fontFace: "Arial",
      valign: "middle",
    });

    const imgs = (f.photos || []).concat(f.box || []);
    if (!imgs.length) return;
    const boxes = TY3_LAYOUTS[imgs.length] || ty3Grid(imgs.length);
    jobs.push(
      Promise.all(
        imgs.map((im) =>
          compressDataUrl(ty3B64ToDataUrl(im.b64), maxSide, jpegQ).then((data) =>
            ty3ImgSize(data).then((size) => ({ data, size }))
          )
        )
      ).then((prepared) => {
        prepared.forEach((p, idx) => {
          const box = boxes[idx % boxes.length];
          sl.addShape(pptx.ShapeType.roundRect, {
            x: box[0] - 0.04,
            y: box[1] - 0.04,
            w: box[2] + 0.08,
            h: box[3] + 0.08,
            fill: { color: C.white },
            line: { color: C.line, pt: 1 },
            rectRadius: 0.04,
          });
          const g = ty3Fit(box, p.size.w, p.size.h);
          sl.addImage({
            data: p.data,
            x: g.x,
            y: g.y,
            w: g.w,
            h: g.h,
          });
        });
      })
    );
  });

  return Promise.all(jobs).then(() => {
    const name = light
      ? `TY3_Tote_Check_${bundle.date}_WA.pptx`
      : `TY3_Tote_Check_${bundle.date}.pptx`;
    return pptx.write({ outputType: "blob" }).then((b) => {
      const blob = new Blob([b], { type: PPTX_MIME });
      return { blob, name };
    });
  });
}

let lastPpt = null;
let lastBundle = null;

export function createPptxApi({ toast, vib, $, buildPptBundle }) {
  function setLastPpt(r) {
    if (lastPpt && lastPpt.url) {
      try {
        URL.revokeObjectURL(lastPpt.url);
      } catch (_) {}
    }
    lastPpt = {
      blob: r.blob,
      name: r.name,
      url: URL.createObjectURL(r.blob),
    };
  }

  function readyShareBtn() {
    const btn = $("btnPptShareWa");
    const tip = $("pptShareTip");
    if (!btn) return;
    btn.style.display = "";
    btn.disabled = false;
    btn.textContent = "下載 PPT 並分享去 WhatsApp";
    if (tip) {
      tip.textContent =
        "一掣：下載 PPT ＋ 打開系統分享清單（同「分享到 WhatsApp」文案嗰掣一樣），再揀 WhatsApp";
    }
  }

  function exportPptx() {
    const preview = $("pptPreview");
    const note = $("pptNote");
    const title = $("pptTitle");
    if (title) title.textContent = "PPT 預覽";
    if (note) note.textContent = "生成緊，請等…";
    if (preview) preview.innerHTML = `<div class="pv-loading">正在生成 PPT 預覽…</div>`;
    const shareBtn = $("btnPptShareWa");
    if (shareBtn) {
      shareBtn.disabled = true;
      shareBtn.textContent = "生成緊…";
    }
    const tip = $("pptShareTip");
    if (tip) tip.textContent = "";
    $("maskPpt").classList.add("on");
    toast("正在生成 PPT 預覽…");

    buildPptBundle()
      .then((bundle) => {
        lastBundle = bundle;
        if (preview) preview.innerHTML = buildPptPreviewHtml(bundle);
        // Default build already image-compressed for WhatsApp-friendly size
        return buildPptx(bundle, { light: false }).then((r) => {
          setLastPpt(r);
          const np = bundle.fails.reduce(
            (t, f) =>
              t +
              (f.photos ? f.photos.length : 0) +
              (f.box ? f.box.length : 0),
            0
          );
          if (note) {
            note.textContent = `${r.name} · ${bundle.fails.length} 筆 fail · ${np} 張相 · ${Math.round(
              r.blob.size / 1024
            )} KB`;
          }
          readyShareBtn();
          vib(20);
        });
      })
      .catch((e) => {
        if (preview) {
          preview.innerHTML = `<div class="pv-loading">生成失敗：${esc(
            e && e.message ? e.message : e
          )}</div>`;
        }
        toast(`出 PPT 失敗：${e && e.message ? e.message : e}`);
      });
  }

  function makeFile(blob, name, mime) {
    return new File([blob], name, {
      type: mime || PPTX_MIME,
      lastModified: Date.now(),
    });
  }

  /** Always save PPT to device Downloads / Files. */
  function pptDownload() {
    if (!lastPpt) return;
    const a = document.createElement("a");
    a.href = lastPpt.url;
    a.download = lastPpt.name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 2000);
  }

  function shareFile(file) {
    if (typeof navigator.share !== "function") {
      const err = new Error("no share");
      err.name = "NotSupportedError";
      return Promise.reject(err);
    }
    const payload = { files: [file] };
    if (navigator.canShare) {
      try {
        if (!navigator.canShare(payload)) {
          const err = new Error("canShare rejected files");
          err.name = "NotSupportedError";
          return Promise.reject(err);
        }
      } catch (e) {
        return Promise.reject(e);
      }
    }
    return navigator.share(payload);
  }

  function tryShareBlob(blob, name) {
    const f1 = makeFile(blob, name, PPTX_MIME);
    return shareFile(f1).catch((e) => {
      if (e && e.name === "AbortError") throw e;
      const f2 = makeFile(blob, name, "application/octet-stream");
      return shareFile(f2);
    });
  }

  /**
   * Same mechanism as 「分享到 WhatsApp」summary button: navigator.share({ text }).
   * That path already works on warehouse phones — never redirect to wa.me / api.whatsapp.com.
   */
  function shareTextSheet(message) {
    if (typeof navigator.share !== "function") {
      const err = new Error("no share");
      err.name = "NotSupportedError";
      return Promise.reject(err);
    }
    return navigator.share({ text: message });
  }

  function waAttachHint() {
    return (
      "TY3 tote checking\n" +
      "PPT 已下載：" +
      (lastPpt ? lastPpt.name : "TY3_Tote_Check.pptx") +
      "\n\n請喺 WhatsApp 對話撳 ＋／附件，選啱啱下載嘅 PPT 傳送。"
    );
  }

  /**
   * One button: download PPT + open system share sheet (like summary share).
   * Prefer attaching the file; if the phone rejects file-share, fall back to
   * the same text share sheet that already works for 「TY3是日tote checking」.
   */
  function pptShareWa() {
    if (!lastPpt) {
      toast("未有 PPT");
      return;
    }

    const btn = $("btnPptShareWa");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "下載並分享中…";
    }
    const restoreBtn = () => {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "下載 PPT 並分享去 WhatsApp";
      }
    };

    // 1) Always download first
    pptDownload();
    vib(16);

    const openTextShareLikeSummary = () =>
      shareTextSheet(waAttachHint()).then(() => {
        toast("已下載；分享清單揀 WhatsApp，再加附件選 PPT");
        restoreBtn();
      });

    // 2) Try file share, else same text share as summary button (no wa.me redirect)
    const runShare = (blob, name) =>
      tryShareBlob(blob, name)
        .then(() => {
          toast("已下載；分享清單揀 WhatsApp");
          restoreBtn();
        })
        .catch((e) => {
          if (e && e.name === "AbortError") {
            toast("已下載 PPT：" + lastPpt.name);
            restoreBtn();
            return;
          }
          // Light file retry once, then text-sheet fallback (proven on this phone)
          const fallbackText = () =>
            openTextShareLikeSummary().catch(() => {
              toast(
                "已下載 " +
                  lastPpt.name +
                  " — 打開 WhatsApp，用 ＋ 附件選呢個檔"
              );
              restoreBtn();
            });

          if (!lastBundle) {
            fallbackText();
            return;
          }
          if (btn) btn.textContent = "改用分享清單…";
          buildPptx(lastBundle, { light: true })
            .then((r) => {
              setLastPpt(r);
              pptDownload();
              const note = $("pptNote");
              if (note) {
                note.textContent = `${r.name} · ${Math.round(r.blob.size / 1024)} KB`;
              }
              return tryShareBlob(r.blob, r.name);
            })
            .then(() => {
              toast("已下載；分享清單揀 WhatsApp");
              restoreBtn();
            })
            .catch((e2) => {
              if (e2 && e2.name === "AbortError") {
                toast("已下載 PPT");
                restoreBtn();
                return;
              }
              fallbackText();
            });
        });

    setTimeout(() => runShare(lastPpt.blob, lastPpt.name), 200);
  }

  return { exportPptx, pptShareWa, pptDownload };
}
