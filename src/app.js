import { ensureOcr, readBoxId } from "./ocr.js";
import { createPptxApi } from "./pptx.js";

"use strict";

/* ============================================================
   TY3 Tote Check — offline single-file app
   ============================================================ */

var LS_KEY = "ty3_tote_v1";
var DB_NAME = "ty3_tote_photos";
var DB_VER = 1;
var STORE = "photos";
/** Fail／箱號相暫存本機；超過此時長自動刪除（唔入相簿永久保存） */
var PHOTO_TTL_MS = 48 * 60 * 60 * 1000;

var DEFAULT_STATE = function () {
  return {
    date: todayISO(),
    active: "s0",
    sections: [
      { id: "s0", name: "PTT",         dbl: true,  pass: 0, fail: 0 },
      { id: "s1", name: "Single pick", dbl: false, pass: 0, fail: 0 },
      { id: "s2", name: "爆箱",         dbl: false, pass: 0, fail: 0 },
      { id: "s3", name: "Goodsin", dbl: false, pass: 0, fail: 0 }
    ],
    reasons: [
      "箱內污漕/有塵埃",
      "箱內無放墊底紙",
      "貨品有污跡/表面有塵埃",
      "貨品磨花/甩色",
      "貨品破損",
      "貨品滲漏",
      "泵頭貨無貼膠紙",
      "食品標籤錯/無標籤/標籤甩色",
      "錯到期日/無到期日",
      "錯EAN Code",
      "其他"
    ],
    fails: [],   // {id, secId, reason, photos:[pid]}
    undo: []     // {type:'pass'|'fail', secId, failId}
  };
};

var S = null;        // state
var photoURLs = {};  // pid -> objectURL
var pending = null;  // {secId, reason, photos:[pid]} during FAIL sheet

/* ---------------- storage ---------------- */
function todayISO() {
  var d = new Date();
  var m = String(d.getMonth() + 1), dd = String(d.getDate());
  if (m.length < 2) m = "0" + m;
  if (dd.length < 2) dd = "0" + dd;
  return d.getFullYear() + "-" + m + "-" + dd;
}

function clearLeakyBackups() {
  /* 唔再把檢查紀錄（含箱號／Waybill）寫入網址或 window.name，避免外洩 */
  try {
    if (String(window.name || "").indexOf("TY3::") === 0) window.name = "";
  } catch (e) {}
  try {
    if (location.hash.indexOf("#s=") === 0) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  } catch (e) {}
}

function saveState() {
  var payload = { ts: Date.now(), d: S };
  var s;
  try { s = JSON.stringify(payload); } catch (e) { return; }
  /* 只存本機 localStorage（唔寫 URL hash／window.name，公開版避免 privacy leak） */
  try { localStorage.setItem(LS_KEY, s); } catch (e) {}
  clearLeakyBackups();
  try { snapshotDay(); } catch (e) {}
}

/* ---------------- 版本升級：舊存檔自動轉新格式 ---------------- */
var S_DEFAULT_REASONS = [
  "箱內污漕/有塵埃",
  "箱內無放墊底紙",
  "貨品有污跡/表面有塵埃",
  "貨品磨花/甩色",
  "貨品破損",
  "貨品滲漏",
  "泵頭貨無貼膠紙",
  "食品標籤錯/無標籤/標籤甩色",
  "錯到期日/無到期日",
  "錯EAN Code",
  "其他"
];

/* 同類別同一色（fail 掣 chips） */
var REASON_CAT = {
  "箱內污漕/有塵埃": "box",
  "箱內無放墊底紙": "box",
  "貨品有污跡/表面有塵埃": "goods",
  "貨品磨花/甩色": "goods",
  "貨品破損": "goods",
  "貨品滲漏": "seal",
  "泵頭貨無貼膠紙": "seal",
  "食品標籤錯/無標籤/標籤甩色": "label",
  "錯到期日/無到期日": "label",
  "錯EAN Code": "label",
  "其他": "misc"
};

function reasonCat(r) {
  if (REASON_CAT[r]) return REASON_CAT[r];
  if (/^箱內/.test(r)) return "box";
  if (/^貨品滲漏|^泵頭/.test(r)) return "seal";
  if (/^貨品/.test(r)) return "goods";
  if (/標籤|到期|EAN|ean/i.test(r)) return "label";
  return "misc";
}

var SCHEMA = 5;

/* 舊 reason → 新 reason */
var REASON_MAP = {
  "破損": "貨品破損",
  "污漬/濕": "箱內污漕/有塵埃",
  "標籤錯/無標籤": "食品標籤錯/無標籤/標籤甩色",
  "標籤錯/無標籤/標籤甩色": "食品標籤錯/無標籤/標籤甩色",
  "過滿/爆箱": "其他",
  "錯放/非本公司": "其他",
  "未歸還": "其他",
  "箱內污箱/有塵埃": "箱內污漕/有塵埃",
  "箱內污漕": "箱內污漕/有塵埃",
  "貨品破損/有皺褶": "貨品破損",
  "錯ean code": "錯EAN Code",
  "錯ean Code": "錯EAN Code",
  "無墊底紙": "箱內無放墊底紙",
  "放錯儲存格": "其他",
  "其他": "其他"
};

/* 歷史版本的 reason 清單（一律視為舊版，升級時丟棄） */
var OLD_REASONS = [
  "破損",
  "污漬/濕",
  "標籤錯/無標籤",
  "過滿/爆箱",
  "錯放/非本公司",
  "未歸還",
  "箱內污箱/有塵埃",
  "箱內污漕",
  "標籤錯/無標籤/標籤甩色",
  "貨品破損/有皺褶",
  "錯ean code",
  "無墊底紙",
  "放錯儲存格",
  "其他"
];

function mapReason(r) {
  if (!r) return "其他";
  if (S_DEFAULT_REASONS.indexOf(r) >= 0) return r;      /* 已是新 reason */
  return REASON_MAP[r] || "其他";
}

/* 預設 section 名（用嚟判斷係未改過嘅預設值） */
var DEFAULT_SECNAMES = ["PTT", "Single pick", "爆箱", "Goodsin"];
var OLD_SECNAMES = ["PTT", "Single pick", "爆箱", "第4個Section", "第4個section",
                    "Section 4", "S4", "", "Section4"];

function upgradeState(d) {
  if (!d || !d.sections) return d;
  var prevVer = d.ver | 0;
  d.ver = SCHEMA;

  /* 1) 第 4 個 section：若仍是舊預設／空白，改成 Goodsin */
  if (d.sections.length === 4) {
    var s3 = d.sections[3];
    var nm = String(s3.name == null ? "" : s3.name).trim();
    if (nm === "" || OLD_SECNAMES.indexOf(nm) >= 0) s3.name = "Goodsin";
  }

  /* 2) reasons：只在 schema < 5 時升到預設清單；schema 5+ 尊重用戶自訂（可刪預設項） */
  var reasonsOutOfDate = prevVer < 5 || !Array.isArray(d.reasons);
  if (reasonsOutOfDate) {
    var old = Array.isArray(d.reasons) ? d.reasons : [];
    /* 舊清單的項全部是歷史版本，一律丟棄（其 fail 紀錄已由 REASON_MAP 對應） */
    d.reasons = S_DEFAULT_REASONS.slice();
    /* 只保留真正自訂的（不在舊清單、也不在新清單） */
    old.forEach(function (r) {
      if (OLD_REASONS.indexOf(r) >= 0) return;
      if (S_DEFAULT_REASONS.indexOf(r) >= 0) return;
      if (REASON_MAP[r]) return;
      if (d.reasons.indexOf(r) >= 0) return;
      d.reasons.splice(d.reasons.length - 1, 0, r);
    });
  }

  /* 3) 舊 fail 紀錄 reason 對應到新清單 */
  if (Array.isArray(d.fails)) {
    d.fails.forEach(function (f) {
      if (!f) return;
      if (d.reasons.indexOf(f.reason) < 0) f.reason = mapReason(f.reason);
      if (f.caption == null) f.caption = "";
      if (f.boxNo == null) f.boxNo = "";
      if (!Array.isArray(f.photos)) f.photos = [];
    });
  }

  /* 4) undo 記錄清理（舊 failId 可能已對應新 reason） */
  if (Array.isArray(d.undo)) d.undo = d.undo.slice(-50);

  return d;
}

function _parseCand(raw) {
  if (!raw) return null;
  try {
    var o = JSON.parse(raw);
    if (o && o.sections && o.sections.length === 4) return { ts: 0, d: o };   // 舊格式
    if (o && o.d && o.d.sections && o.d.sections.length === 4) {
      return { ts: o.ts || 0, d: o.d };
    }
  } catch (e) {}
  return null;
}

function loadState() {
  var cands = [];
  try { var c1 = _parseCand(localStorage.getItem(LS_KEY)); if (c1) cands.push(c1); } catch (e) {}
  /* 一次性讀返舊版 window.name／URL hash 備份，隨即清走，唔再寫入 */
  try {
    if (String(window.name).indexOf("TY3::") === 0) {
      var c2 = _parseCand(String(window.name).slice(5));
      if (c2) cands.push(c2);
    }
  } catch (e) {}
  try {
    if (location.hash.indexOf("#s=") === 0) {
      var dec = decodeURIComponent(escape(atob(location.hash.slice(3))));
      var c3 = _parseCand(dec);
      if (c3) cands.push(c3);
    }
  } catch (e) {}
  if (!cands.length) {
    clearLeakyBackups();
    return DEFAULT_STATE();
  }
  cands.sort(function (a, b) { return b.ts - a.ts; });
  var st = cands[0].d;
  try { st = upgradeState(st); } catch (e) {}
  /* 遷移到 localStorage 後清走可外洩嘅備份 */
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ts: Date.now(), d: st }));
  } catch (e) {}
  clearLeakyBackups();
  return st;
}

/* ---------------- IndexedDB for photo blobs ---------------- */
var db = null;

function openDB() {
  return new Promise(function (res) {
    try {
      if (!window.indexedDB) { res(null); return; }
      var rq = indexedDB.open(DB_NAME, DB_VER);
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      };
      rq.onsuccess = function () { db = rq.result; res(db); };
      rq.onerror = function () { res(null); };
      rq.onblocked = function () { res(null); };
    } catch (e) {
      /* file:// 底部 IndexedDB 可能直接 throw —— 唔可以令成個 app 死 */
      res(null);
    }
  });
}

function unwrapPhotoRec(raw) {
  if (!raw) return null;
  /* 新格式 { blob, at }；舊格式直接係 Blob */
  if (raw.blob) return { blob: raw.blob, at: raw.at || 0 };
  if (typeof Blob !== "undefined" && raw instanceof Blob) return { blob: raw, at: 0 };
  return null;
}

function idbPut(key, blob) {
  return new Promise(function (res) {
    if (!db) { res(false); return; }
    try {
      var tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ blob: blob, at: Date.now() }, key);
      tx.oncomplete = function () { res(true); };
      tx.onerror = function () { res(false); };
    } catch (e) { res(false); }
  });
}

function idbGet(key) {
  return new Promise(function (res) {
    if (!db) { res(null); return; }
    try {
      var tx = db.transaction(STORE, "readonly");
      var rq = tx.objectStore(STORE).get(key);
      rq.onsuccess = function () {
        var rec = unwrapPhotoRec(rq.result);
        res(rec ? rec.blob : null);
      };
      rq.onerror = function () { res(null); };
    } catch (e) { res(null); }
  });
}

function idbDel(key) {
  return new Promise(function (res) {
    if (!db) { res(false); return; }
    try {
      var tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = function () { res(true); };
      tx.onerror = function () { res(false); };
    } catch (e) { res(false); }
  });
}

function idbAllEntries() {
  return new Promise(function (res) {
    if (!db) { res([]); return; }
    try {
      var tx = db.transaction(STORE, "readonly");
      var rq = tx.objectStore(STORE).openCursor();
      var out = [];
      rq.onsuccess = function (ev) {
        var cur = ev.target.result;
        if (cur) {
          out.push({ key: cur.key, rec: unwrapPhotoRec(cur.value) });
          cur.continue();
        } else {
          res(out);
        }
      };
      rq.onerror = function () { res([]); };
    } catch (e) { res([]); }
  });
}

/** 刪一組暫存相片（IndexedDB + object URL） */
function deletePhotoIds(pids) {
  (pids || []).forEach(function (pid) {
    if (!pid) return;
    try { idbDel(pid); } catch (e) {}
    try {
      if (photoURLs[pid]) {
        URL.revokeObjectURL(photoURLs[pid]);
        delete photoURLs[pid];
      }
    } catch (e) {}
  });
}

function failPhotoIds(fails) {
  var pids = [];
  (fails || []).forEach(function (f) {
    if (!f) return;
    (f.photos || []).forEach(function (p) { pids.push(p); });
    (f.boxPhotos || []).forEach(function (p) { pids.push(p); });
  });
  return pids;
}

/** 刪超過 48 小時嘅暫存相，並清走 fail 紀錄入面嘅死 pid */
function purgeExpiredPhotos() {
  var cutoff = Date.now() - PHOTO_TTL_MS;
  /* 唔好用 `at | 0`：Date.now() 超過 32-bit，ToInt32 會變成負數，開頁就當過期刪光 */
  return idbAllEntries().then(function (entries) {
    var live = {};
    failPhotoIds(S.fails).forEach(function (p) { if (p) live[p] = true; });
    var dead = {};
    var jobs = [];
    entries.forEach(function (e) {
      if (!e.rec) {
        dead[e.key] = true;
        jobs.push(idbDel(e.key));
        return;
      }
      var at = Number(e.rec.at) || 0;
      /* 缺 timestamp 舊資料：仍被今日 fail 引用就補 timestamp；否則過期清走 */
      if (!at) {
        if (live[e.key] && e.rec.blob) {
          jobs.push(idbPut(e.key, e.rec.blob));
        } else {
          dead[e.key] = true;
          jobs.push(idbDel(e.key));
        }
        return;
      }
      if (at < cutoff) {
        dead[e.key] = true;
        jobs.push(idbDel(e.key));
        try {
          if (photoURLs[e.key]) {
            URL.revokeObjectURL(photoURLs[e.key]);
            delete photoURLs[e.key];
          }
        } catch (err) {}
      }
    });
    return Promise.all(jobs).then(function () {
      var n = 0;
      (S.fails || []).forEach(function (f) {
        var before = (f.photos || []).length + (f.boxPhotos || []).length;
        f.photos = (f.photos || []).filter(function (p) { return !dead[p]; });
        f.boxPhotos = (f.boxPhotos || []).filter(function (p) { return !dead[p]; });
        n += before - (f.photos.length + f.boxPhotos.length);
      });
      if (n > 0) saveState();
      return Object.keys(dead).length;
    });
  });
}

/* ---------------- helpers ---------------- */
function $(id) { return document.getElementById(id); }

function toast(msg) {
  var t = $("toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { t.classList.remove("on"); }, 1600);
}

function vib(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (e) {}
}

/** Strong pattern — used when countdown hits 00:00 to prompt Stop */
function vibAlarm() {
  try {
    if (navigator.vibrate) {
      navigator.vibrate([320, 140, 320, 140, 480, 200, 480, 200, 640]);
    }
  } catch (e) {}
}

function secById(id) {
  for (var i = 0; i < S.sections.length; i++) if (S.sections[i].id === id) return S.sections[i];
  return null;
}

function cur() { return secById(S.active); }

function failsFor(secId) {
  return S.fails.filter(function (f) { return f.secId === secId; });
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function dmy(iso) {
  var p = iso.split("-");
  return parseInt(p[2], 10) + "/" + parseInt(p[1], 10) + "/" + p[0];
}

function sanitize(s) {
  return String(s).replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, "").slice(0, 24);
}

/* ---------------- per-section countdown (PTT / Single Pick / Goodsin) ---------------- */
var TIMER_LS_KEY = "ty3_tote_timers_v1";
var TIMER_DEFAULTS = { ptt: 30 * 60, single: 30 * 60, goodsin: 60 * 60 };
var secTimers = {
  ptt: { duration: TIMER_DEFAULTS.ptt, remain: TIMER_DEFAULTS.ptt, running: false, endAt: 0, alarmed: false },
  single: { duration: TIMER_DEFAULTS.single, remain: TIMER_DEFAULTS.single, running: false, endAt: 0, alarmed: false },
  goodsin: { duration: TIMER_DEFAULTS.goodsin, remain: TIMER_DEFAULTS.goodsin, running: false, endAt: 0, alarmed: false }
};
var timerTickId = null;
var timerDispFocused = false;

function timerKeyForSec(sec) {
  var n = String((sec && sec.name) || "").toLowerCase().replace(/\s+/g, "");
  if (n === "ptt" || n === "ppt") return "ptt";
  if (n.indexOf("single") === 0) return "single";
  if (n.indexOf("goodsin") === 0 || n.indexOf("goods-in") === 0) return "goodsin";
  return null;
}

function formatMMSS(sec) {
  var s = Math.max(0, Math.floor(sec || 0));
  var m = Math.floor(s / 60);
  var r = s % 60;
  return (m < 10 ? "0" : "") + m + ":" + (r < 10 ? "0" : "") + r;
}

/** Accept "30:00", "30", "1:30", "90" → seconds (1–180 min). */
function parseTimerInput(raw) {
  var s = String(raw || "").trim().replace(/[^\d:]/g, "");
  if (!s) return null;
  var sec = 0;
  if (s.indexOf(":") >= 0) {
    var p = s.split(":");
    var m = parseInt(p[0], 10);
    var r = parseInt(p[1] || "0", 10);
    if (isNaN(m) || isNaN(r) || r > 59) return null;
    sec = m * 60 + r;
  } else {
    var n = parseInt(s, 10);
    if (isNaN(n)) return null;
    /* bare number = minutes if ≤180, else treat as seconds if large */
    sec = n <= 180 ? n * 60 : n;
  }
  if (sec < 60) sec = 60;           /* min 1:00 */
  if (sec > 180 * 60) sec = 180 * 60; /* max 3h */
  return sec;
}

function timerRemainNow(t) {
  if (!t) return 0;
  if (t.running && t.endAt) {
    return Math.max(0, Math.ceil((t.endAt - Date.now()) / 1000));
  }
  return Math.max(0, t.remain | 0);
}

function saveTimers() {
  try {
    var out = {};
    Object.keys(secTimers).forEach(function (k) {
      var t = secTimers[k];
      var remain = timerRemainNow(t);
      out[k] = {
        duration: t.duration | 0,
        remain: remain,
        running: !!t.running,
        endAt: t.running ? (t.endAt || 0) : 0,
        alarmed: !!t.alarmed
      };
    });
    localStorage.setItem(TIMER_LS_KEY, JSON.stringify(out));
  } catch (e) {}
}

function loadTimers() {
  try {
    var raw = localStorage.getItem(TIMER_LS_KEY);
    if (!raw) return;
    var o = JSON.parse(raw);
    if (!o || typeof o !== "object") return;
    Object.keys(TIMER_DEFAULTS).forEach(function (k) {
      var src = o[k];
      if (!src || typeof src !== "object") return;
      var t = secTimers[k];
      var dur = parseInt(src.duration, 10);
      if (!isNaN(dur) && dur >= 60) t.duration = dur;
      else t.duration = TIMER_DEFAULTS[k];
      t.alarmed = !!src.alarmed;
      if (src.running && src.endAt) {
        var left = Math.max(0, Math.ceil((src.endAt - Date.now()) / 1000));
        if (left > 0) {
          t.running = true;
          t.endAt = src.endAt;
          t.remain = left;
          t.alarmed = false;
        } else {
          t.running = false;
          t.endAt = 0;
          t.remain = 0;
          if (!t.alarmed) {
            t.alarmed = true;
            /* defer buzz until UI ready */
            setTimeout(function () {
              vibAlarm();
              toast("時間到 — 請 Stop／Reset");
              saveTimers();
            }, 400);
          }
        }
      } else {
        t.running = false;
        t.endAt = 0;
        var rem = parseInt(src.remain, 10);
        t.remain = !isNaN(rem) && rem >= 0 ? rem : t.duration;
      }
    });
  } catch (e) {}
}

function ensureTimerTick() {
  var any = Object.keys(secTimers).some(function (k) { return secTimers[k].running; });
  if (any && !timerTickId) {
    timerTickId = setInterval(function () {
      var changed = false;
      Object.keys(secTimers).forEach(function (k) {
        var t = secTimers[k];
        if (!t.running) return;
        var r = timerRemainNow(t);
        if (r !== t.remain) {
          t.remain = r;
          changed = true;
        }
        if (r <= 0) {
          t.running = false;
          t.endAt = 0;
          t.remain = 0;
          changed = true;
          if (!t.alarmed) {
            t.alarmed = true;
            vibAlarm();
            toast("時間到 — 請 Stop／Reset");
          }
        }
      });
      if (changed) {
        saveTimers();
        syncSecTimer();
      }
      if (!Object.keys(secTimers).some(function (k) { return secTimers[k].running; })) {
        clearInterval(timerTickId);
        timerTickId = null;
      }
    }, 250);
  }
  if (!any && timerTickId) {
    clearInterval(timerTickId);
    timerTickId = null;
  }
}

function syncSecTimer() {
  var bar = $("secTimer");
  var disp = $("timerDisp");
  if (!bar || !disp) return;
  var key = timerKeyForSec(cur());
  if (!key) {
    bar.classList.add("hidden");
    return;
  }
  var t = secTimers[key];
  var remain = timerRemainNow(t);
  t.remain = remain;
  bar.classList.remove("hidden");
  bar.classList.toggle("warn", remain > 0 && remain < 5 * 60);
  bar.classList.toggle("done", remain === 0);
  if (!timerDispFocused) disp.value = formatMMSS(remain);
  ensureTimerTick();
}

function applyTimerDuration(sec, opts) {
  var key = timerKeyForSec(cur());
  if (!key || sec == null) return false;
  var t = secTimers[key];
  var keepRunning = !!(opts && opts.keepRunning && t.running);
  t.duration = sec;
  t.remain = sec;
  t.alarmed = false;
  if (keepRunning || t.running) {
    t.running = true;
    t.endAt = Date.now() + sec * 1000;
  } else {
    t.running = false;
    t.endAt = 0;
  }
  saveTimers();
  syncSecTimer();
  return true;
}

function commitTimerEdit() {
  var disp = $("timerDisp");
  if (!disp) return;
  var sec = parseTimerInput(disp.value);
  if (sec == null) {
    syncSecTimer();
    toast("時長格式：30:00 或 45（分鐘）");
    return;
  }
  applyTimerDuration(sec, { keepRunning: true });
  toast("已設 " + formatMMSS(sec));
  vib(8);
}

function timerStart() {
  var key = timerKeyForSec(cur());
  if (!key) return;
  var t = secTimers[key];
  if (t.remain <= 0) {
    t.remain = t.duration || TIMER_DEFAULTS[key];
    t.alarmed = false;
  }
  if (t.running) return;
  t.running = true;
  t.endAt = Date.now() + t.remain * 1000;
  saveTimers();
  syncSecTimer();
  vib(8);
}

function timerStop() {
  var key = timerKeyForSec(cur());
  if (!key) return;
  var t = secTimers[key];
  if (!t.running) return;
  t.remain = timerRemainNow(t);
  t.running = false;
  t.endAt = 0;
  try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
  saveTimers();
  syncSecTimer();
  vib(8);
}

function timerReset() {
  var key = timerKeyForSec(cur());
  if (!key) return;
  var t = secTimers[key];
  t.running = false;
  t.endAt = 0;
  /* Reset → factory default for this page (30/30/60) */
  t.duration = TIMER_DEFAULTS[key];
  t.remain = TIMER_DEFAULTS[key];
  t.alarmed = false;
  try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
  saveTimers();
  syncSecTimer();
  vib(8);
}

/* ---------------- render: check view ---------------- */
function render() {
  // tabs
  var tabs = $("tabs");
  tabs.innerHTML = "";
  S.sections.forEach(function (s) {
    var total = s.pass + s.fail;
    var el = document.createElement("div");
    el.className = "tab" + (s.id === S.active ? " on" : "");
    el.innerHTML = '<div class="tn"></div><div class="tc' + (s.fail ? " bad" : "") + '"></div>';
    el.querySelector(".tn").textContent = s.name;
    el.querySelector(".tc").textContent = s.pass + "/" + total;
    el.onclick = function () { S.active = s.id; saveState(); render(); vib(8); };
    tabs.appendChild(el);
  });

  syncSecTimer();

  // big counter
  var c = cur();
  if (c) {
    $("curName").textContent = c.name;
    $("curPass").textContent = c.pass;
    $("curTotal").textContent = c.pass + c.fail;
    $("curSub").textContent = c.fail > 0
      ? c.pass + " pass · " + c.fail + " fail（pass / 總數）"
      : "pass / 已檢查總數";
  }

  // fail list
  var fl = $("failList");
  fl.innerHTML = "";
  if (!c) return;
  var list = failsFor(c.id);
  $("failsTitle").textContent = list.length
    ? c.name + " — " + list.length + " 隻 fail"
    : c.name + " — 暫無 fail";
  list.forEach(function (f, i) {
    var div = document.createElement("div");
    div.className = "fitem";
    var thumb;
    if (f.photos && f.photos.length) {
      thumb = '<img alt="">';
    } else {
      thumb = '<div class="noimg">未影相</div>';
    }
    div.innerHTML = thumb +
      '<div class="meta"><div class="rs"></div><div class="sm"></div></div>' +
      '<button class="del">刪除</button>';
    div.querySelector(".rs").textContent =
      (i + 1) + ". " + (f.reason || "未填 reason") + (f.caption ? "：" + f.caption : "");
    div.querySelector(".sm").textContent = f.photos && f.photos.length
      ? f.photos.length + " 張相（點此改 reason / 加相）" : "⚠ 冇相片 — 點此補相";
    if (f.photos && f.photos.length) {
      var img = div.querySelector("img");
      if (photoURLs[f.photos[0]]) img.src = photoURLs[f.photos[0]];
    }
    /* 成個 item 可點 → 補相／改 reason */
    div.style.cursor = "pointer";
    div.onclick = function () { openFailSheet(f.id); };
    div.querySelector(".del").onclick = function (ev) {
      ev.stopPropagation();
      removeFail(f.id);
    };
    fl.appendChild(div);
  });
}

/* ---------------- counting ---------------- */
function addPass() {
  var c = cur();
  if (!c) return;
  c.pass++;
  S.undo.push({ type: "pass", secId: c.id });
  saveState(); render(); vib(14);
}

function addFail() {
  pending = { secId: S.active, reason: null, caption: "", photos: [], boxNo: "" };
  openFailSheet(null);
}

function openFailSheet(failId) {
  var editing = null;
  if (failId) {
    for (var i = 0; i < S.fails.length; i++) if (S.fails[i].id === failId) editing = S.fails[i];
    if (editing) {
      pending = { secId: editing.secId, reason: editing.reason, caption: editing.caption || "", boxNo: editing.boxNo || "",
                  photos: editing.photos.slice(),
                  boxPhotos: (editing.boxPhotos || []).slice(), editId: editing.id };
    }
  }
  if (!pending) return;

  $("failTitle").textContent = "Fail reason — " + (secById(pending.secId) || {}).name;
  var chips = $("reasonChips");
  chips.innerHTML = "";
  S.reasons.forEach(function (r) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chip cat-" + reasonCat(r) + (pending.reason === r ? " on" : "");
    b.textContent = r;
    b.onclick = function () {
      pending.reason = r;
      Array.prototype.forEach.call(chips.children, function (x) { x.classList.remove("on"); });
      b.classList.add("on");
      syncCap(true);
      vib(8);
    };
    chips.appendChild(b);
  });
  $("capInput").value = pending.caption || "";
  var bni = $("boxNoInput");
  if (bni) bni.value = pending.boxNo || "";
  syncCap(false);
  renderThumbs();
  renderBoxThumbs();
  $("maskFail").classList.add("on");
}

/* 每個 fail reason 應該影咩（揀完 reason 即時提示） */
var PHOTO_HINT = {
  "箱內污漕/有塵埃": "影箱內：俯拍底部同四邊角，見到污漬／塵埃範圍",
  "箱內無放墊底紙": "影箱底：見到直接放貨、冇墊底紙",
  "貨品有污跡/表面有塵埃": "影貨品表面污跡／塵埃特寫，光線要夠",
  "貨品磨花/甩色": "影磨花、甩色位特寫，光線要夠見到色差",
  "貨品破損": "影損壞位特寫：壓扁、缺角、破裂要見清楚",
  "貨品滲漏": "影滲漏範圍同污漬，平放拍到流出位",
  "泵頭貨無貼膠紙": "影泵頭位特寫：見到冇貼膠紙封口",
  "食品標籤錯/無標籤/標籤甩色": "影食品標籤特寫：見到錯／無／甩色嗰張標籤",
  "錯到期日/無到期日": "影到期日位置特寫：見到錯咗或冇日期",
  "錯EAN Code": "影 EAN 條碼同相關貨品：一張拍到錯嘅 code",
  "其他": "影到能說明問題嘅相，再喺 caption 寫一句"
};

function syncCap(focus) {
  var isOther = !!(pending && pending.reason === "其他");
  $("capWrap").classList.toggle("hidden", !isOther);
  if (isOther && focus) {
    try { $("capInput").focus(); } catch (e) {}
  }
  syncGate();
}

/* 規則：揀 Fail 一定要先揀 reason，之後才准交相；相片亦係必須 */
var CAM_TXT = (function () {
  var t = document.getElementById("camTxt");
  return t ? t.textContent.trim() : "📷 影相 / 揀相";
})();
var BOX_TXT = "\ud83d\udcf7 \u5f71\u7bb1\u865f\u76f8\uff08\u4e00\u7981\u5373\u958b\u76f8\u6a5f\uff09";

function syncGate() {
  var hasR = !!(pending && pending.reason);
  var hasP = !!(pending && pending.photos && pending.photos.length);
  var hasB = !!(pending && pending.boxPhotos && pending.boxPhotos.length);
  var lbl = $("camLabel"), inp = $("fileInput"), sb = $("btnSaveFail"), note = $("gateNote");
  var bl = $("boxLabel"), bi = $("boxInput");
  var ul = $("uploadLabel"), ui = $("uploadInput");
  var bul = $("boxUploadLabel"), bui = $("boxUploadInput");
  if (lbl) lbl.classList.toggle("locked", !hasR);
  if (inp) inp.disabled = !hasR;
  if (ul) ul.classList.toggle("locked", !hasR);
  if (ui) ui.disabled = !hasR;
  if (bl) bl.classList.toggle("locked", !hasR);
  if (bi) bi.disabled = !hasR;
  if (bul) bul.classList.toggle("locked", !hasR);
  if (bui) bui.disabled = !hasR;
  /* reason + 問題相 + 箱號相，三樣齊才准確認 */
  if (sb) sb.disabled = !(hasR && hasP && hasB);
  var t = $("camTxt");
  if (t) t.textContent = hasR ? (hasP
      ? "📷 再加問題相（已 " + pending.photos.length + " 張）"
      : CAM_TXT) : "🔒 先揀 fail reason";
  var bt = $("boxTxt");
  if (bt) bt.textContent = hasR ? (hasB ? "✅ 箱號相已加" : BOX_TXT) : "🔒 先揀 fail reason";
  if (note) {
    if (!hasR) {
      note.textContent = "① 揀 fail reason　② 影問題相　③ 影箱號相　④ 確認";
      note.classList.remove("ok");
    } else if (!hasP) {
      note.textContent = "✅ 已揀：" + pending.reason + " — 仲要影 ① 問題相（最少 1 張）";
      note.classList.remove("ok");
    } else if (!hasB) {
      note.textContent = "✅ " + pending.reason + "　·　問題相 " + pending.photos.length
        + " 張 — 仲要影 ② 箱號相（必須）";
      note.classList.remove("ok");
    } else {
      note.textContent = "✅ " + pending.reason + "　·　問題相 " + pending.photos.length
        + " 張　·　箱號相 " + pending.boxPhotos.length + " 張 — 可以確認";
      note.classList.add("ok");
    }
  var hb = $("hintBox");
  if (hb) {
    if (hasR && PHOTO_HINT[pending.reason]) {
      hb.classList.remove("hidden");
      hb.textContent = "";
      var b = document.createElement("b");
      b.textContent = "影相提示";
      hb.appendChild(b);
      hb.appendChild(document.createTextNode("：" + PHOTO_HINT[pending.reason]));
    } else {
      hb.classList.add("hidden");
    }
  }
  }
}

function renderThumbs() {
  var box = $("thumbs");
  box.innerHTML = "";
  (pending.photos || []).forEach(function (pid) {
    var w = document.createElement("div");
    w.className = "tw";
    var im = document.createElement("img");
    if (photoURLs[pid]) im.src = photoURLs[pid];
    var x = document.createElement("button");
    x.type = "button";
    x.className = "tx";
    x.textContent = "×";
    x.title = "刪除呢張相";
    x.onclick = function (ev) {
      ev.stopPropagation();
      removePhoto(pid);
    };
    w.appendChild(im);
    w.appendChild(x);
    box.appendChild(w);
  });
  var n = (pending.photos || []).length;
  $("camLabel").className = "cam" + (n ? " has" : "") + (pending && pending.reason ? "" : " locked");
  /* 每次加／刪相後同步閘門（確認掣要等有相才解鎖） */
  if (typeof syncGate === "function") syncGate();
}

function renderBoxThumbs() {
  var box = $("boxThumbs");
  if (!box) return;
  box.innerHTML = "";
  (pending.boxPhotos || []).forEach(function (pid) {
    var w = document.createElement("div");
    w.className = "tw";
    var im = document.createElement("img");
    if (photoURLs[pid]) im.src = photoURLs[pid];
    var x = document.createElement("button");
    x.type = "button";
    x.className = "tx";
    x.textContent = "\u00d7";
    x.title = "\u522a\u9664\u5462\u5f35\u76f8";
    x.onclick = function (ev) { ev.stopPropagation(); removeBoxPhoto(pid); };
    w.appendChild(im); w.appendChild(x);
    box.appendChild(w);
  });
  if (typeof syncGate === "function") syncGate();
}

function removeBoxPhoto(pid) {
  if (!pending) return;
  pending.boxPhotos = (pending.boxPhotos || []).filter(function (p) { return p !== pid; });
  try { idbDel(pid); } catch (e) {}
  try { delete photoURLs[pid]; } catch (e) {}
  renderBoxThumbs();
  vib(12);
}

/* 已上載嘅相可以逐張刪 */
function removePhoto(pid) {
  if (!pending) return;
  pending.photos = (pending.photos || []).filter(function (p) { return p !== pid; });
  try { idbDel(pid); } catch (e) {}
  try { delete photoURLs[pid]; } catch (e) {}
  renderThumbs();
  vib(12);
}

function closeFailSheet() {
  $("maskFail").classList.remove("on");
  if (pending) {
    /* 取消時清走今次新加嘅 staged blobs；編輯中保留原本已存嘅 pid */
    var keep = {};
    if (pending.editId) {
      for (var i = 0; i < S.fails.length; i++) {
        if (S.fails[i].id === pending.editId) {
          (S.fails[i].photos || []).forEach(function (p) { keep[p] = true; });
          (S.fails[i].boxPhotos || []).forEach(function (p) { keep[p] = true; });
          break;
        }
      }
    }
    var staged = [].concat(pending.photos || [], pending.boxPhotos || []);
    deletePhotoIds(staged.filter(function (pid) { return !keep[pid]; }));
  }
  pending = null;
}

function saveFail() {
  if (!pending) return;

  /* 規則：未揀 reason 唔准確認 */
  if (!pending.reason) {
    toast("請先揀 fail reason");
    $("reasonChips").scrollIntoView({ block: "center" });
    return;
  }

  /* 規則：冇相唔准確認 */
  if (!pending.photos || !pending.photos.length) {
    toast("請最少加 1 張問題相");
    $("camLabel").scrollIntoView({ block: "center" });
    return;
  }

  /* 規則：冇箱號相唔准確認（全部 section） */
  if (!pending.boxPhotos || !pending.boxPhotos.length) {
    toast("請影 1 張箱號相");
    try { $("boxLabel").scrollIntoView({ block: "center" }); } catch (e) {}
    return;
  }

  /* 箱號／Waybill：有填就記落嚟；空白會令 PPT「箱號:」留空，要人確認 */
  var bni2 = $("boxNoInput");
  pending.boxNo = bni2 ? String(bni2.value || "").trim() : "";
  if (!pending.boxNo) {
    if (!window.confirm("未填箱號／Waybill，PPT 會留空「箱號:」。\n仍然確認 fail？\n\n（建議影清楚螢幕「箱号」或黃／藍箱標籤再自動讀）")) {
      try { bni2 && bni2.focus(); } catch (e) {}
      return;
    }
  }

  /* 「其他」必須人手輸入 caption */
  if (pending.reason === "其他") {
    var cap = ($("capInput").value || "").trim();
    if (!cap) {
      toast("揀「其他」要輸入 caption");
      try { $("capInput").focus(); } catch (e) {}
      return;
    }
    pending.caption = cap;
  } else {
    pending.caption = "";
  }

  if (pending.editId) {
    for (var i = 0; i < S.fails.length; i++) {
      if (S.fails[i].id === pending.editId) {
        S.fails[i].reason = pending.reason;
        S.fails[i].caption = pending.caption;
        S.fails[i].photos = pending.photos.slice();
        S.fails[i].boxPhotos = pending.boxPhotos.slice();
        S.fails[i].boxNo = pending.boxNo || "";
      }
    }
  } else {
    var s = secById(pending.secId);
    s.fail++;
    var f = { id: uid(), secId: pending.secId, reason: pending.reason,
              caption: pending.caption, photos: pending.photos.slice(),
              boxPhotos: pending.boxPhotos.slice(), boxNo: pending.boxNo || "" };
    S.fails.push(f);
    S.undo.push({ type: "fail", secId: pending.secId, failId: f.id });
  }
  pending = null;
  $("maskFail").classList.remove("on");
  saveState(); render(); vib(20);
}

function removeFail(failId) {
  var s = null, keep = [];
  for (var i = 0; i < S.fails.length; i++) {
    var f = S.fails[i];
    if (f.id === failId) { s = secById(f.secId); }
    else keep.push(f);
  }
  if (s && s.fail > 0) s.fail--;
  S.fails = keep;
  S.undo = S.undo.filter(function (u) { return u.failId !== failId; });
  saveState(); render(); vib(20);
  toast("已刪除");
}

function undo() {
  var u = S.undo.pop();
  if (!u) { toast("冇嘢可撤銷"); return; }
  var s = secById(u.secId);
  if (u.type === "pass") {
    if (s.pass > 0) s.pass--;
  } else {
    removeFailQuiet(u.failId);
  }
  saveState(); render(); vib(18);
  toast("已撤銷");
}

function removeFailQuiet(failId) {
  var s = null, keep = [];
  for (var i = 0; i < S.fails.length; i++) {
    var f = S.fails[i];
    if (f.id === failId) s = secById(f.secId); else keep.push(f);
  }
  if (s && s.fail > 0) s.fail--;
  S.fails = keep;
}

function resetSection() {
  var c = cur();
  if (!c) return;
  if (!confirm("重設「" + c.name + "」的 pass 同 fail 數？\n（相片紀錄亦會一併移除）")) return;
  var dropped = S.fails.filter(function (f) { return f.secId === c.id; });
  deletePhotoIds(failPhotoIds(dropped));
  c.pass = 0; c.fail = 0;
  S.fails = S.fails.filter(function (f) { return f.secId !== c.id; });
  S.undo = S.undo.filter(function (u) { return u.secId !== c.id; });
  saveState(); render(); vib(20);
  toast("已重設");
}

function resetAllSections() {
  if (!confirm("重設所有 section 的 pass 同 fail 數？\n（今日全部相片紀錄亦會一併移除）")) return;
  deletePhotoIds(failPhotoIds(S.fails));
  S.sections.forEach(function (s) { s.pass = 0; s.fail = 0; });
  S.fails = [];
  S.undo = [];
  histDropDate(S.date);
  saveState(); render(); vib(20);
  toast("已重設所有 section");
}

/* ---------------- photos ---------------- */
function handleFiles(files) {
  if (!files || !files.length) return;

  if (!pending || !pending.reason) {
    toast("請先揀 fail reason，然後再加相");
    return;
  }
  var arr = Array.prototype.slice.call(files);
  var chain = Promise.resolve();
  arr.forEach(function (file) {
    chain = chain.then(function () {
      return downscale(file).then(function (blob) {
        var pid = uid();
        return idbPut(pid, blob).then(function () {
          if (!photoURLs[pid]) photoURLs[pid] = URL.createObjectURL(blob);
          pending.photos.push(pid);
          renderThumbs();
        });
      });
    });
  });
  chain.then(function () { vib(18); });
}

function blobToB64(blob) {
  return new Promise(function (res) {
    try {
      var fr = new FileReader();
      fr.onload = function () {
        var s2 = String(fr.result || "");
        var k = s2.indexOf(",");
        res(k >= 0 ? s2.slice(k + 1) : s2);
      };
      fr.onerror = function () { res(""); };
      fr.readAsDataURL(blob);
    } catch (e) { res(""); }
  });
}

/* 出 PPT 包：state + 相片（base64）打包成一個 JSON，交電腦端生成 PPT */
function buildPptBundle() {
  var out = {
    app: "TY3_Tote_Check", ver: 1,
    exportedAt: new Date().toISOString(),
    date: S.date,
    sections: [], fails: []
  };
  S.sections.forEach(function (sec) {
    out.sections.push({
      id: sec.id, name: sec.name,
      pass: sec.pass | 0, fail: sec.fail | 0
    });
  });
  var jobs = [];
  S.fails.forEach(function (f) {
    var rec = {
      secId: f.secId, sec: secNameOf(f.secId),
      reason: f.reason || "", caption: f.caption || "",
      boxNo: f.boxNo || "",
      photos: [], box: []
    };
    var n = 0;
    (f.photos || []).forEach(function (pid) {
      n++;
      jobs.push({ pid: pid, arr: rec.photos,
        name: S.date + "_" + sanitize(rec.sec) + "_" + String(n).padStart(2, "0")
              + "_" + sanitize(f.reason || "問題") + ".jpg" });
    });
    (f.boxPhotos || []).forEach(function (pid) {
      jobs.push({ pid: pid, arr: rec.box,
        name: S.date + "_" + sanitize(rec.sec) + "_箱號.jpg" });
    });
    out.fails.push(rec);
  });
  return Promise.all(jobs.map(function (j) {
    return idbGet(j.pid).then(function (blob) {
      if (!blob) return null;
      return blobToB64(blob).then(function (b64) {
        if (b64) j.arr.push({ name: j.name, b64: b64 });
      });
    });
  })).then(function () { return out; });
}

function exportPptBundle() {
  toast("正在打包相片，請等…");
  buildPptBundle().then(function (bundle) {
    var json = JSON.stringify(bundle);
    var blob = new Blob([json], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "TY3_PPT_" + S.date + ".json";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1500);
    var nph = bundle.fails.reduce(function (t, f) {
      return t + f.photos.length + f.box.length;
    }, 0);
    toast("✅ 已出 PPT 包：" + bundle.fails.length + " 筆 fail，"
          + nph + " 張相（" + Math.round(json.length / 1048576 * 10) / 10 + " MB）");
  }).catch(function (e) {
    toast("出包失敗：" + (e && e.message ? e.message : e));
  });
}

/* 箱號相：只收 1 張（再揀就換走舊嘅） */
function handleBoxFiles(files) {
  if (!files || !files.length) return;
  if (!pending || !pending.reason) { toast("請先揀 fail reason"); return; }
  var file = files[0];
  downscale(file).then(function (blob) {
    var old = (pending.boxPhotos || []).slice();
    var pid = uid();
    return idbPut(pid, blob).then(function () {
      if (!photoURLs[pid]) photoURLs[pid] = URL.createObjectURL(blob);
      pending.boxPhotos = [pid];
      old.forEach(function (p) {
        try { idbDel(p); } catch (e) {}
        try { delete photoURLs[p]; } catch (e) {}
      });
      renderBoxThumbs();
      boxQualityCheck(blob, pid);
      autoReadBoxNo(blob);
      vib(18);
    });
  });
}

/* 影完箱號相 → 自動 OCR／掃碼抄箱號或 Waybill（本機離線） */
var _ocrBusy = false;
function autoReadBoxNo(blob) {
  if (_ocrBusy) { ocrTag("等上一張讀完先…", "#fbbf24"); return; }
  _ocrBusy = true;
  ocrTag("🔍 讀緊箱號／Waybill…", "#93c5fd", true);
  var preferWaybill = false;
  try {
    var sec = secById(pending && pending.secId);
    preferWaybill = !!(sec && sec.name === "爆箱");
  } catch (e) {}
  ensureOcr().then(function (st) {
    if (!st.ok) {
      _ocrBusy = false;
      ocrTag("⚠️ 自動讀號唔可用：" + (st.msg || "引擎載入失敗"), "#f87171", true);
      return null;
    }
    return readBoxId(blob, { preferWaybill: preferWaybill }).then(function (res) {
      _ocrBusy = false;
      if (res && res.ok && res.value) {
        var kindLabel = res.kind === "waybill" ? "Waybill" : "箱號";
        var via = res.why === "qr/barcode" ? "掃碼" : "OCR";
        applyBoxNo(res.value, via + " · " + kindLabel + " · " + res.secs + " 秒 / " + res.tried + " 次");
      } else {
        ocrTag((res && res.why) || "讀唔到箱號／Waybill — 請自己打，或者影近啲再試", "#fbbf24");
      }
    });
  }).catch(function (e) {
    _ocrBusy = false;
    ocrTag("自動讀號出錯：" + (e && e.message ? e.message : e), "#f87171");
  });
}

function ocrTag(msg, color, sticky) {
  var tag = $("boxOcrTag");
  if (!tag) return;
  tag.style.display = "inline-block";
  tag.style.color = color || "#4ade80";
  tag.textContent = msg;
  if (!sticky) {
    clearTimeout(ocrTag._t);
    ocrTag._t = setTimeout(function () { if (tag.textContent === msg) tag.style.display = "none"; }, 3500);
  }
}

function applyBoxNo(val, srcInfo) {
  var bni = $("boxNoInput");
  if (!bni || !val) return;
  var old = String(bni.value || "").trim();
  if (old && old !== val) {
    if (!window.confirm("箱號欄已經有「" + old + "」\n相片讀到「" + val + "」\n\n要唔要換成 " + val + "？")) {
      ocrTag("保留手輸入 " + old + "（相片讀到 " + val + "）", "#fbbf24");
      return;
    }
  }
  bni.value = val;
  try { if (pending) pending.boxNo = val; } catch (e) {}
  ocrTag("🤖 自動讀到 " + val + "（" + srcInfo + "）· 望一望啱唔啱", "#4ade80", true);
  vib(20);
}

/* 現場相片質素自檢（唔做 OCR）：太暗／太光／太模糊 就提示重拍 */
function boxQualityCheck(blob, pid) {
  var url = URL.createObjectURL(blob);
  var im = new Image();
  im.onload = function () {
    try {
      var W = 240, H = Math.max(1, Math.round(W * im.naturalHeight / im.naturalWidth));
      var cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      var cx = cv.getContext("2d");
      cx.drawImage(im, 0, 0, W, H);
      var d = cx.getImageData(0, 0, W, H).data;
      var sum = 0, n = W * H, dark = 0, bright = 0;
      var gray = new Uint8Array(n);
      for (var i = 0, k = 0; i < d.length; i += 4, k++) {
        var g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
        gray[k] = g; sum += g;
        if (g < 25) dark++;
        if (g > 245) bright++;
      }
      var mean = sum / n;
      /* 拉普拉斯方差 → 模糊度 */
      var lapSum = 0, lapSum2 = 0, cnt = 0;
      for (var y = 1; y < H - 1; y++) {
        for (var x = 1; x < W - 1; x++) {
          var v = -4 * gray[y * W + x] + gray[(y - 1) * W + x] + gray[(y + 1) * W + x]
                  + gray[y * W + x - 1] + gray[y * W + x + 1];
          lapSum += v; lapSum2 += v * v; cnt++;
        }
      }
      var lapVar = lapSum2 / cnt - Math.pow(lapSum / cnt, 2);
      var msg = [];
      if (mean < 40) msg.push("太暗");
      if (mean > 225) msg.push("太光／反光");
      if (dark / n > 0.7) msg.push("大面積陰影");
      if (bright / n > 0.5) msg.push("大面積過曝");
      if (lapVar < 30) msg.push("太模糊");
      if (pending) {
        if (!pending.boxQuality) pending.boxQuality = {};
        pending.boxQuality[pid] = { mean: Math.round(mean), lapVar: Math.round(lapVar), issues: msg };
      }
      var bl2 = $("boxLabel");
      if (msg.length) {
        toast("\u26a0 \u7bb1\u865f\u76f8\u53ef\u80fd " + msg.join("\u3001")
              + "\uff0c\u8acb\u78ba\u8a8d\u865f\u78bc\u7747\u5f97\u6e05");
        if (bl2) bl2.classList.add("boxWarn");
      } else {
        toast("\u2705 \u7bb1\u865f\u76f8\u8cea\u7d20 OK");
        if (bl2) bl2.classList.remove("boxWarn");
      }
    } catch (e) {}
    URL.revokeObjectURL(url);
  };
  im.onerror = function () { URL.revokeObjectURL(url); };
  im.src = url;
}

/* 縮到最長邊 1600px，夠睇清楚標籤又唔會爆 storage */
function downscale(file) {
  return new Promise(function (res) {
    var url = URL.createObjectURL(file);
    var im = new Image();
    im.onload = function () {
      var MAX = 1600;
      var w = im.naturalWidth, h = im.naturalHeight;
      var scale = Math.min(1, MAX / Math.max(w, h));
      var cw = Math.round(w * scale), ch = Math.round(h * scale);
      try {
        var cv = document.createElement("canvas");
        cv.width = cw; cv.height = ch;
        cv.getContext("2d").drawImage(im, 0, 0, cw, ch);
        cv.toBlob(function (b) {
          URL.revokeObjectURL(url);
          res(b || file);
        }, "image/jpeg", 0.86);
      } catch (e) {
        URL.revokeObjectURL(url);
        res(file);
      }
    };
    im.onerror = function () { URL.revokeObjectURL(url); res(file); };
    im.src = url;
  });
}


/* ---------------- export ---------------- */
function buildMessage() {
  var out = dmy(S.date) + "\n" + "TY3是日tote checking\n";
  var sumPass = 0;
  var sumTotal = 0;
  S.sections.forEach(function (s) {
    var total = s.pass + s.fail;
    sumPass += s.pass;
    sumTotal += total;
    out += s.name + ":" + (s.dbl ? "  " : " ") + s.pass + "/" + total + " pass\n";
  });
  out += "total: " + sumPass + "/" + sumTotal + " pass\n";
  return out;
}

/* 「其他」用 caption 做標籤，其餘用 reason */
function labelOf(f) {
  if (f.caption && String(f.caption).trim()) return String(f.caption).trim();
  return f.reason || "fail";
}

function photoPlan() {
  /* 回傳 [{pid, name}]，檔名 = YYYY-MM-DD_section_序號_reason.jpg */
  var plan = [];
  S.sections.forEach(function (s) {
    var fs = failsFor(s.id);
    var n = 0;
    fs.forEach(function (f) {
      (f.photos || []).forEach(function (pid) {
        n++;
        plan.push({
          pid: pid,
          name: S.date + "_" + sanitize(s.name) + "_" + String(n).padStart(2, "0")
                + "_" + sanitize(labelOf(f)) + ".jpg"
        });
      });
      (f.boxPhotos || []).forEach(function (pid) {
        n++;
        plan.push({
          pid: pid,
          name: S.date + "_" + sanitize(s.name) + "_" + String(n).padStart(2, "0")
                + "_箱號_" + sanitize(labelOf(f)) + ".jpg"
        });
      });
    });
  });
  return plan;
}

function renderExport() {
  $("expMsg").textContent = buildMessage();

  var warns = [];
  S.sections.forEach(function (s) {
    var noPhoto = failsFor(s.id).filter(function (f) {
      var missProblem = !f.photos || !f.photos.length;
      var missBox = !f.boxPhotos || !f.boxPhotos.length;
      return missProblem || missBox;
    }).length;
    if (noPhoto > 0) warns.push(esc(s.name) + "：" + noPhoto + " 隻 fail 未齊相（問題相／箱號相）");
  });
  var tot = S.sections.reduce(function (a, s) { return a + s.pass + s.fail; }, 0);
  var totFail = S.sections.reduce(function (a, s) { return a + s.fail; }, 0);

  var w = $("expWarn");
  if (tot === 0) {
    w.textContent = "";
    var empty = document.createElement("div");
    empty.className = "warnbox";
    empty.textContent = "仲未有任何紀錄，訊息會全部 0/0。";
    w.appendChild(empty);
  } else if (warns.length) {
    w.textContent = "";
    var warn = document.createElement("div");
    warn.className = "warnbox";
    warn.appendChild(document.createTextNode("⚠ " + warns.join("　·　")));
    warn.appendChild(document.createElement("br"));
    warn.appendChild(document.createTextNode("相片係 fail 嘅證明，建議補拍。"));
    w.appendChild(warn);
  } else {
    w.textContent = "";
    var ok = document.createElement("div");
    ok.className = "okbox";
    ok.textContent = "✓ 共檢查 " + tot + " 隻，" + totFail + " 隻 fail，全部有相片。";
    w.appendChild(ok);
  }

  var plan = photoPlan();
  $("photoNote").textContent = plan.length
    ? "相片命名：日期_section_序號_reason.jpg（例：" + plan[0].name + "）　共 " + plan.length + " 張"
    : "今日冇 fail 相片需要儲存。";
}

function copyText() {
  var txt = buildMessage();
  var done = function () { toast("已複製"); vib(20); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(done).catch(function () { fallbackCopy(txt, done); });
  } else {
    fallbackCopy(txt, done);
  }
}

function fallbackCopy(txt, done) {
  var ta = document.createElement("textarea");
  ta.value = txt;
  ta.style.position = "fixed"; ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); done(); } catch (e) { toast("複製失敗，請長按選取"); }
  document.body.removeChild(ta);
}

function shareText() {
  var txt = buildMessage();
  if (navigator.share) {
    navigator.share({ text: txt }).catch(function () {});
  } else {
    copyText();
    toast("已複製，去 WhatsApp 貼上");
  }
}

function savePhotos() {
  var plan = photoPlan();
  if (!plan.length) { toast("冇相片"); return; }
  var i = 0;
  function next() {
    if (i >= plan.length) { toast("已儲存 " + plan.length + " 張"); return; }
    var p = plan[i++];
    idbGet(p.pid).then(function (blob) {
      if (!blob) { next(); return; }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = p.name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(a.href);
        document.body.removeChild(a);
        next();
      }, 450);
    });
  }
  next();
}

/* ---------------- settings ---------------- */
function renderSettings() {
  $("setDate").value = S.date;
  var box = $("setSecs");
  box.innerHTML = "";
  S.sections.forEach(function (s) {
    var row = document.createElement("div");
    row.className = "srow";
    row.innerHTML = '<input type="text"><label class="dbl"><input type="checkbox">雙空格</label>';
    var inp = row.querySelector("input[type=text]");
    var cb = row.querySelector("input[type=checkbox]");
    inp.value = s.name;
    cb.checked = !!s.dbl;
    inp.oninput = function () { s.name = inp.value; };
    cb.onchange = function () { s.dbl = cb.checked; };
    box.appendChild(row);
  });
  $("setReasons").value = S.reasons.join("\n");
}

function saveSettings() {
  S.date = $("setDate").value || todayISO();
  var rs = $("setReasons").value.split("\n").map(function (x) { return x.trim(); })
             .filter(function (x) { return x.length > 0; });
  if (rs.length) S.reasons = rs;
  saveState(); render(); show("check");
  toast("設定已儲存");
}

function clearAll() {
  if (!confirm("清空今日所有 pass / fail 數字同相片紀錄？")) return;
  deletePhotoIds(failPhotoIds(S.fails));
  S.sections.forEach(function (s) { s.pass = 0; s.fail = 0; });
  S.fails = []; S.undo = [];
  histDropDate(S.date);          /* 清空當日亦要清走歷史，否則會殘留舊數字 */
  saveState(); render(); show("check");
  toast("已清空");
}

/* ================= 跨日 snapshot（內部用；已移除歷史頁 UI） ================= */
var HIST_KEY = "ty3_hist_v1";
var rollDismissed = false;

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"'`]/g, function (c) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
      "`": "&#96;",
    }[c];
  });
}

function histLoad() {
  try {
    var raw = localStorage.getItem(HIST_KEY);
    if (!raw) return [];
    var a = JSON.parse(raw);
    if (!Array.isArray(a)) return [];
    return a.filter(function (d) { return d && d.date && Array.isArray(d.sections); });
  } catch (e) { return []; }
}

function histStore(a) {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(a)); } catch (e) {}
}

function secNameOf(id) {
  var s = secById(id);
  return s ? s.name : "?";
}

function dayFromState() {
  return {
    date: S.date,
    sections: S.sections.map(function (s) {
      return { name: s.name, pass: s.pass | 0, fail: s.fail | 0 };
    }),
    fails: (S.fails || []).map(function (f) {
      return {
        sec: secNameOf(f.secId), reason: f.reason || "", caption: f.caption || "",
        photos: (f.photos || []).length, box: (f.boxPhotos || []).length ? 1 : 0
      };
    })
  };
}

function dayTote(d) {
  var n = 0;
  (d.sections || []).forEach(function (s) { n += (s.pass | 0) + (s.fail | 0); });
  return n;
}

function isEmptyDay(d) { return dayTote(d) === 0 && (!d.fails || !d.fails.length); }

/* 把目前畫面數字寫入歷史（同一日覆蓋） */
function snapshotDay() {
  var d = dayFromState();
  if (isEmptyDay(d)) return;
  var a = histLoad(), hit = false;
  for (var i = 0; i < a.length; i++) {
    if (a[i].date === d.date) { a[i] = d; hit = true; break; }
  }
  if (!hit) a.push(d);
  a.sort(function (x, y) { return x.date < y.date ? 1 : -1; });
  histStore(a);
}

function histDropDate(dt) {
  histStore(histLoad().filter(function (d) { return d.date !== dt; }));
}

/* 跨日：舊紀錄存歷史，畫面歸零開新一日 */
function startNewDay() {
  snapshotDay();
  deletePhotoIds(failPhotoIds(S.fails));
  S.sections.forEach(function (s) { s.pass = 0; s.fail = 0; });
  S.fails = [];
  S.undo = [];
  S.date = todayISO();
  S.active = S.sections[0].id;
  saveState();
  render();
  $("btnDate").textContent = dmy(S.date);
  $("rollBar").classList.add("hidden");
  toast("已開新一日 · " + dmy(S.date));
}

/* ---------------- 備份 / 還原 ---------------- */
var BK_VER = 1;

function bkPayload() {
  var hist = histLoad();
  /* 今日 live state 亦要包入（histLoad 已 merge，但保險再算一次） */
  var days = hist.map(function (d) {
    return { date: d.date, sections: (d.sections || []).map(function (s) {
      return { name: s.name, pass: s.pass | 0, fail: s.fail | 0 };
    }), fails: (d.fails || []).map(function (f) {
      return { sec: f.sec, reason: f.reason, caption: f.caption || "",
               photos: f.photos | 0, box: f.box | 0 };
    }) };
  });
  return {
    app: "TY3_Tote_Check", ver: BK_VER,
    exportedAt: new Date().toISOString(),
    reasons: S.reasons,
    sections: S.sections.map(function (x) { return x.name; }),
    today: dayFromState(),
    days: days
  };
}

function backupAll() {
  var p = bkPayload();
  var txt = JSON.stringify(p, null, 1);
  var b = new Blob([txt], { type: "application/json;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(b);
  a.download = "TY3_備份_" + todayISO() + ".json";
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  var tot = 0;
  p.days.forEach(function (d) {
    (d.sections || []).forEach(function (s) { tot += (s.pass | 0) + (s.fail | 0); });
  });
  toast("已備份 " + p.days.length + " 日（" + tot + " 隻 tote）");
}

/** 把備份日（counts + fail stubs）套用到 live state；相片喺備份入面無 blob */
function applyDayToLive(d) {
  if (!d || !Array.isArray(d.sections)) return false;
  d.sections.forEach(function (ds) {
    if (!ds || !ds.name) return;
    for (var i = 0; i < S.sections.length; i++) {
      if (S.sections[i].name === ds.name) {
        S.sections[i].pass = ds.pass | 0;
        S.sections[i].fail = ds.fail | 0;
        break;
      }
    }
  });
  if (Array.isArray(d.fails)) {
    S.fails = d.fails.map(function (f) {
      var secId = S.sections[0] ? S.sections[0].id : "s0";
      for (var i = 0; i < S.sections.length; i++) {
        if (S.sections[i].name === (f && f.sec)) { secId = S.sections[i].id; break; }
      }
      return {
        id: uid(),
        secId: secId,
        reason: (f && f.reason) || "其他",
        caption: (f && f.caption) || "",
        photos: [],
        boxPhotos: [],
        boxNo: ""
      };
    });
  } else {
    S.fails = [];
  }
  S.undo = [];
  if (d.date) S.date = d.date;
  return true;
}

function restoreAll(file) {
  if (!file) return;
  var fr = new FileReader();
  fr.onload = function () {
    var o;
    try { o = JSON.parse(fr.result); } catch (e) { toast("檔案格式唔對（唔係 JSON）"); return; }
    if (!o || o.app !== "TY3_Tote_Check" || !Array.isArray(o.days)) {
      toast("唔係 TY3 備份檔"); return;
    }
    var cur = histLoad();
    var curDates = {};
    cur.forEach(function (d) { curDates[d.date] = 1; });
    var add = 0, skip = 0;
    /* 備份有獨立 today：一併併入歷史（唔覆蓋已有日子） */
    var incoming = o.days.slice();
    if (o.today && o.today.date && Array.isArray(o.today.sections)) {
      var todayInDays = incoming.some(function (d) { return d && d.date === o.today.date; });
      if (!todayInDays) incoming.push(o.today);
    }
    incoming.forEach(function (d) {
      if (!d || !d.date || !Array.isArray(d.sections)) { skip++; return; }
      if (curDates[d.date]) { skip++; return; }   /* 唔覆蓋現有日子 */
      cur.push(d); curDates[d.date] = 1; add++;
    });
    cur.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    histStore(cur);
    if (Array.isArray(o.reasons) && o.reasons.length) {
      S.reasons = o.reasons.slice();
    }
    /* 還原 live today：備份 today（或同日歷史）→ 套用 pass/fail（現況空白先寫入，唔覆蓋） */
    var liveSrc = null;
    if (o.today && o.today.date && Array.isArray(o.today.sections)) liveSrc = o.today;
    else {
      for (var i = 0; i < incoming.length; i++) {
        if (incoming[i] && incoming[i].date === S.date) { liveSrc = incoming[i]; break; }
      }
    }
    var liveApplied = false;
    /* 畫面今日空白先套用，避免覆蓋進行中計數；相片備份無 blob 只還原數字／fail stub */
    if (liveSrc && isEmptyDay(dayFromState())) {
      liveApplied = applyDayToLive(liveSrc);
    }
    saveState();
    render();
    $("btnDate").textContent = dmy(S.date);
    toast("還原完成：新增 " + add + " 日，" + skip + " 日已存在／略過"
      + (liveApplied ? "；已還原今日計數" : ""));
  };
  fr.readAsText(file);
}

/* ---------------- view switching ---------------- */
function show(v) {
  $("viewCheck").classList.toggle("hidden", v !== "check");
  $("viewExport").classList.toggle("hidden", v !== "export");
  $("viewSet").classList.toggle("hidden", v !== "set");
  var gc = $("btnGoCheck");
  var ge = $("btnGoExport");
  var gs = $("btnGoSet");
  if (gc) gc.classList.toggle("primary", v === "check");
  if (ge) ge.classList.toggle("primary", v === "export");
  if (gs) gs.classList.toggle("primary", v === "set");
  if (v === "export") renderExport();
  if (v === "set") renderSettings();
  if (v === "check") syncSecTimer();
  window.scrollTo(0, 0);
}

/* ---------------- boot ---------------- */
function bootImpl() {
  S = loadState();
  if (!S.reasons || !S.reasons.length) S.reasons = DEFAULT_STATE().reasons;
  S.fails = S.fails || [];
  S.undo = S.undo || [];
  loadTimers();

  /* 先 render，唔等 DB —— IndexedDB 失敗都要用得 */
  render();
  $("btnDate").textContent = dmy(S.date);
  snapshotDay();
  if (S.date !== todayISO()) {
    if (isEmptyDay(dayFromState())) {
      S.date = todayISO();
      saveState();
      render();
      $("btnDate").textContent = dmy(S.date);
    } else {
      $("rollTxt").textContent = "而家係 " + dmy(todayISO()) + "，但紀錄仲係 "
        + dmy(S.date) + "。開新一日，定繼續做舊日？";
      $("rollBar").classList.remove("hidden");
    }
  }

  /* 之後才非同步：清過期相 → 載返仲有效嘅 blob → re-render */
  openDB().then(function () {
    return purgeExpiredPhotos();
  }).then(function () {
    var pids = [];
    S.fails.forEach(function (f) {
      (f.photos || []).forEach(function (p) { pids.push(p); });
      (f.boxPhotos || []).forEach(function (p) { pids.push(p); });
    });
    return Promise.all(pids.map(function (pid) {
      return idbGet(pid).then(function (b) {
        if (b) photoURLs[pid] = URL.createObjectURL(b);
      });
    }));
  }).then(function () {
    render();
  }).catch(function (e) {
    /* 相片載入失敗唔影響計數同出訊息 */
    console.warn("photo load skipped:", e);
  });

  // events
  $("btnPass").onclick = addPass;
  $("btnFail").onclick = addFail;
  $("btnUndo").onclick = undo;
  $("btnReset").onclick = resetSection;
  $("btnResetAll").onclick = resetAllSections;

  var ts = $("timerStart"), tp = $("timerStop"), tr = $("timerReset");
  if (ts) ts.onclick = timerStart;
  if (tp) tp.onclick = timerStop;
  if (tr) tr.onclick = timerReset;
  var td = $("timerDisp");
  if (td) {
    td.addEventListener("focus", function () {
      timerDispFocused = true;
      try { td.select(); } catch (e) {}
    });
    td.addEventListener("blur", function () {
      timerDispFocused = false;
      commitTimerEdit();
    });
    td.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        td.blur();
      }
    });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") saveTimers();
    else syncSecTimer();
  });
  window.addEventListener("pagehide", saveTimers);

  $("btnDate").onclick = function () { show("set"); };
  $("btnGoCheck").onclick = function () { show("check"); };
  $("btnGoExport").onclick = function () { show("export"); };
  $("btnGoSet").onclick = function () { show("set"); };
  $("btnBack").onclick = function () { show("check"); };
  $("btnBack2").onclick = function () { show("check"); };
  $("btnBkRestore").onclick = function () { $("bkFile").click(); };
  $("bkFile").onchange = function (e) {
    restoreAll(e.target.files[0]);
    e.target.value = "";
  };
  $("btnRollNew").onclick = startNewDay;
  $("btnRollStay").onclick = function () {
    rollDismissed = true;
    $("rollBar").classList.add("hidden");
  };
  $("btnCopy").onclick = copyText;
  $("btnShare").onclick = shareText;
  $("btnSavePhotos").onclick = savePhotos;

  $("btnBk2").onclick = backupAll;
  $("btnSaveSet").onclick = saveSettings;
  $("btnClearAll").onclick = clearAll;

  $("btnCancelFail").onclick = closeFailSheet;
  $("btnSaveFail").onclick = saveFail;
  function gatePhotoPick(e) {
    if (pending && !pending.reason) {
      e.preventDefault();
      toast("請先揀 fail reason，然後再加相");
      $("reasonChips").scrollIntoView({ block: "center" });
    }
  }
  $("camLabel").onclick = gatePhotoPick;
  var upl = $("uploadLabel");
  if (upl) upl.onclick = gatePhotoPick;
  var bul = $("boxUploadLabel");
  if (bul) bul.onclick = function (e) {
    if (pending && !pending.reason) {
      e.preventDefault();
      toast("請先揀 fail reason");
    }
  };
  $("fileInput").onchange = function (e) {
    handleFiles(e.target.files);
    e.target.value = "";
  };
  var uin = $("uploadInput");
  if (uin) uin.onchange = function (e) {
    handleFiles(e.target.files);
    e.target.value = "";
  };
  var bi = $("boxInput");
  if (bi) bi.onchange = function (e) {
    handleBoxFiles(e.target.files);
    e.target.value = "";
  };
  var bui = $("boxUploadInput");
  if (bui) bui.onchange = function (e) {
    handleBoxFiles(e.target.files);
    e.target.value = "";
  };
  var pptApi = createPptxApi({ toast: toast, vib: vib, $: $, buildPptBundle: buildPptBundle });
  var bp = $("btnPpt");
  if (bp) bp.onclick = pptApi.exportPptx;
  var bpsWa = $("btnPptShareWa");
  if (bpsWa) bpsWa.onclick = pptApi.pptShareWa;
  var bpc = $("btnPptClose");
  if (bpc) bpc.onclick = function () { $("maskPpt").classList.remove("on"); };
  $("maskPpt").onclick = function (e) {
    if (e.target === $("maskPpt")) $("maskPpt").classList.remove("on");
  };
  /* 預載 OCR（離線引擎），唔阻住介面 */
  try { ensureOcr(); } catch (e) {}

  $("maskFail").onclick = function (e) {
    if (e.target === $("maskFail")) closeFailSheet();
  };

  // 防止雙擊縮放
  document.addEventListener("dblclick", function (e) { e.preventDefault(); }, { passive: false });
}



export function boot() {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootImpl);
  } else {
    bootImpl();
  }
}
