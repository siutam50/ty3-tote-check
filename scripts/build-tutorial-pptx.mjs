/**
 * Generate TY3 Tote Check user tutorial PPTX (Traditional Chinese).
 * Run: node scripts/build-tutorial-pptx.mjs
 */
import PptxGenJS from "pptxgenjs";
import { mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const C = {
  ink: "0F172A",
  muted: "64748B",
  line: "E2E8F0",
  soft: "F1F5F9",
  white: "FFFFFF",
  navy: "0F2744",
  teal: "0F766E",
  tealSoft: "CCFBF1",
  accent: "99F6E4",
  warn: "B45309",
  fail: "B91C1C",
  ok: "15803D",
};

const pptx = new PptxGenJS();
pptx.defineLayout({ name: "TY3W", width: 13.333, height: 7.5 });
pptx.layout = "TY3W";
pptx.author = "TY3 Tote Check";
pptx.title = "TY3 Tote Check 使用教學";
pptx.subject = "現場 tote 品質檢查 App 教學";

function band(slide, title, kicker = "TY3 · 3PL 教學") {
  slide.addShape(pptx.ShapeType.rect, {
    x: 0, y: 0, w: 13.333, h: 1.15,
    fill: { color: C.navy }, line: { color: C.navy },
  });
  slide.addText(kicker, {
    x: 0.5, y: 0.18, w: 12, h: 0.28,
    fontSize: 12, bold: true, color: C.accent, fontFace: "Arial",
  });
  slide.addText(title, {
    x: 0.5, y: 0.48, w: 12.3, h: 0.5,
    fontSize: 26, bold: true, color: C.white, fontFace: "Arial",
  });
}

function footer(slide, n, total) {
  slide.addText("Generated for TY3 warehouse training · offline App", {
    x: 0.5, y: 7.1, w: 9, h: 0.25,
    fontSize: 10, color: C.muted, fontFace: "Arial",
  });
  slide.addText(`${n} / ${total}`, {
    x: 10.5, y: 7.1, w: 2.3, h: 0.25,
    fontSize: 10, color: C.muted, align: "right", fontFace: "Arial",
  });
}

function bullets(slide, items, opts = {}) {
  const x = opts.x ?? 0.55;
  const y = opts.y ?? 1.45;
  const w = opts.w ?? 12.2;
  slide.addText(
    items.map((t) => ({
      text: t,
      options: { breakLine: true },
    })),
    {
      x, y, w, h: opts.h ?? 5.2,
      fontSize: opts.fontSize ?? 18,
      color: C.ink,
      fontFace: "Arial",
      paraSpaceAfter: 10,
      valign: "top",
      bullet: { code: "25CF" },
    }
  );
}

function twoCol(slide, leftTitle, leftItems, rightTitle, rightItems) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.45, y: 1.4, w: 6.05, h: 5.35,
    fill: { color: C.soft }, line: { color: C.line }, rectRadius: 0.08,
  });
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 6.85, y: 1.4, w: 6.05, h: 5.35,
    fill: { color: C.soft }, line: { color: C.line }, rectRadius: 0.08,
  });
  slide.addText(leftTitle, {
    x: 0.7, y: 1.55, w: 5.5, h: 0.4,
    fontSize: 18, bold: true, color: C.navy, fontFace: "Arial",
  });
  slide.addText(rightTitle, {
    x: 7.1, y: 1.55, w: 5.5, h: 0.4,
    fontSize: 18, bold: true, color: C.navy, fontFace: "Arial",
  });
  slide.addText(
    leftItems.map((t) => ({ text: t, options: { breakLine: true } })),
    {
      x: 0.7, y: 2.1, w: 5.5, h: 4.4,
      fontSize: 15, color: C.ink, fontFace: "Arial",
      paraSpaceAfter: 8, bullet: { code: "25CF" },
    }
  );
  slide.addText(
    rightItems.map((t) => ({ text: t, options: { breakLine: true } })),
    {
      x: 7.1, y: 2.1, w: 5.5, h: 4.4,
      fontSize: 15, color: C.ink, fontFace: "Arial",
      paraSpaceAfter: 8, bullet: { code: "25CF" },
    }
  );
}

const TOTAL = 14;

/* 1 Cover */
{
  const s = pptx.addSlide();
  s.addShape(pptx.ShapeType.rect, {
    x: 0, y: 0, w: 13.333, h: 7.5,
    fill: { color: C.navy }, line: { color: C.navy },
  });
  s.addText("TY3 · 3PL", {
    x: 0.7, y: 2.0, w: 12, h: 0.4,
    fontSize: 16, bold: true, color: C.accent, fontFace: "Arial",
  });
  s.addText("TY3 Tote Check\n使用教學", {
    x: 0.7, y: 2.5, w: 12, h: 1.6,
    fontSize: 44, bold: true, color: C.white, fontFace: "Arial",
  });
  s.addText("現場 tote 品質檢查 · PASS／FAIL · 離線 OCR · PPT 報告", {
    x: 0.7, y: 4.4, w: 11.5, h: 0.4,
    fontSize: 18, color: "CBD5E1", fontFace: "Arial",
  });
  s.addText("手機網頁／PWA　·　資料只存本機", {
    x: 0.7, y: 5.0, w: 11.5, h: 0.35,
    fontSize: 15, color: "94A3B8", fontFace: "Arial",
  });
  s.addText("1 / " + TOTAL, {
    x: 10.5, y: 7.0, w: 2.3, h: 0.25,
    fontSize: 11, color: "64748B", align: "right", fontFace: "Arial",
  });
}

/* 2 What it does */
{
  const s = pptx.addSlide();
  band(s, "呢個 App 做咩？");
  bullets(s, [
    "現場用手機做 tote 品質檢查：撳 PASS／FAIL 計數",
    "Fail 時影問題相 + 箱號／Waybill 相，自動讀號（可人手改）",
    "一掣出 WhatsApp 文案，同埋預覽／下載 PPT 報告分享",
    "完全離線可用：首次打開後可安裝；資料只留喺你部機瀏覽器",
    "相片暫存本機約 48 小時後自動刪除（唔會永久入相簿）",
  ]);
  footer(s, 2, TOTAL);
}

/* 3 Open / install */
{
  const s = pptx.addSlide();
  band(s, "點樣開同安裝");
  bullets(s, [
    "用手機瀏覽器打開正式網址：https://ty3-tote-check.apps.grok.bot",
    "建議用 Chrome／Safari；首次載入後可「加到主畫面」當 App 用",
    "需要相機同震動權限（Fail 影相、Timer 夠鐘震機）",
    "唔好用 file:// 開檔——OCR Worker 需要正常網頁環境",
    "換機或清瀏覽器資料會清空計數／設定；請先喺設定頁備份",
  ]);
  footer(s, 3, TOTAL);
}

/* 4 Main screen */
{
  const s = pptx.addSlide();
  band(s, "主畫面導覽");
  twoCol(
    s,
    "上面",
    [
      "標題 + 日期掣（入設定）",
      "倒數 Timer（部分 section）",
      "四個 Section 分頁掣",
      "大字 pass／已檢查總數",
    ],
    "中間同底欄",
    [
      "綠色大掣 PASS",
      "紅色 FAIL → 開 Fail 流程",
      "撤銷上一步／重設此 section",
      "底欄：計數器｜出訊息｜設定",
    ]
  );
  footer(s, 4, TOTAL);
}

/* 5 Sections */
{
  const s = pptx.addSlide();
  band(s, "四個 Section");
  const rows = [
    [
      { text: "Section", options: { bold: true, color: C.white, fill: { color: C.teal } } },
      { text: "用途提示", options: { bold: true, color: C.white, fill: { color: C.teal } } },
      { text: "Timer", options: { bold: true, color: C.white, fill: { color: C.teal } } },
    ],
    [
      { text: "PTT", options: { bold: true, fill: { color: C.white } } },
      { text: "PTT 檢查", options: { fill: { color: C.white } } },
      { text: "30:00", options: { fill: { color: C.white } } },
    ],
    [
      { text: "Single pick", options: { bold: true, fill: { color: C.soft } } },
      { text: "Single pick 檢查", options: { fill: { color: C.soft } } },
      { text: "30:00", options: { fill: { color: C.soft } } },
    ],
    [
      { text: "爆箱 (Order tote)", options: { bold: true, fill: { color: C.white } } },
      { text: "爆箱；箱號欄優先 Waybill", options: { fill: { color: C.white } } },
      { text: "冇 Timer", options: { fill: { color: C.white } } },
    ],
    [
      { text: "Goodsin", options: { bold: true, fill: { color: C.soft } } },
      { text: "Goods-in 檢查", options: { fill: { color: C.soft } } },
      { text: "60:00", options: { fill: { color: C.soft } } },
    ],
  ];
  s.addTable(rows, {
    x: 0.55, y: 1.55, w: 12.2, colW: [3.4, 6.0, 2.8],
    border: [
      { type: "solid", pt: 0.5, color: C.line },
      { type: "solid", pt: 0.5, color: C.line },
      { type: "solid", pt: 0.5, color: C.line },
      { type: "solid", pt: 0.5, color: C.line },
    ],
    fontFace: "Arial", fontSize: 16, valign: "middle", align: "center",
    rowH: 0.72,
  });
  s.addText("每個 section 獨立計數；切換分頁唔會清數。有 Timer 嘅頁各自倒數互唔影響。", {
    x: 0.55, y: 5.6, w: 12.2, h: 0.8,
    fontSize: 15, color: C.muted, fontFace: "Arial",
  });
  footer(s, 5, TOTAL);
}

/* 6 Timer */
{
  const s = pptx.addSlide();
  band(s, "倒數 Timer 點用");
  bullets(s, [
    "只喺 PTT、Single Pick、Goodsin 顯示（右上／標題下）",
    "Start：開始／繼續　Stop：暫停　Reset：返預設分鐘",
    "剩低少過 5 分鐘 → 字變橙色",
    "到 00:00 → 紅字閃動 + 震機提示你 Stop（唔會彈阻擋式 alert）",
    "換 section 會顯示嗰頁自己嘅時間；其他頁倒數可繼續喺背景走",
  ]);
  footer(s, 6, TOTAL);
}

/* 7 PASS */
{
  const s = pptx.addSlide();
  band(s, "PASS 點用");
  bullets(s, [
    "確認該 tote／件貨合格 → 撳綠色 PASS",
    "pass 數 +1；大字分數即時更新",
    "撳錯可用「↩ 撤銷上一步」倒退最近一次 PASS 或 FAIL",
    "「重設此 section」會清嗰個分頁嘅數字同相關 fail 紀錄（小心使用）",
    "底欄「重設所有 section」清晒今日四個分頁（會再確認）",
  ]);
  footer(s, 7, TOTAL);
}

/* 8 FAIL flow */
{
  const s = pptx.addSlide();
  band(s, "FAIL 流程（四步）");
  const steps = [
    ["①", "揀 Fail Reason", "同類按鈕同色：箱內／貨品／滲漏泵頭／標籤資料"],
    ["②", "影問題相", "最少 1 張；跟提示影清楚損壞／污跡位置"],
    ["③", "影箱號／Waybill 相", "必須 1 張；離線自動讀號，可人手改"],
    ["④", "確認 fail", "三樣齊先解鎖；確認後 fail 數 +1 並入列表"],
  ];
  steps.forEach((row, i) => {
    const y = 1.45 + i * 1.2;
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.5, y, w: 12.3, h: 1.05,
      fill: { color: i % 2 ? C.soft : C.white },
      line: { color: C.line }, rectRadius: 0.08,
    });
    s.addText(row[0], {
      x: 0.7, y: y + 0.25, w: 1.0, h: 0.55,
      fontSize: 28, bold: true, color: C.teal, fontFace: "Arial",
    });
    s.addText(row[1], {
      x: 1.8, y: y + 0.15, w: 10.6, h: 0.4,
      fontSize: 18, bold: true, color: C.ink, fontFace: "Arial",
    });
    s.addText(row[2], {
      x: 1.8, y: y + 0.55, w: 10.6, h: 0.35,
      fontSize: 14, color: C.muted, fontFace: "Arial",
    });
  });
  footer(s, 8, TOTAL);
}

/* 9 Reasons */
{
  const s = pptx.addSlide();
  band(s, "Fail Reason 顏色分類");
  const cats = [
    ["藍 · 箱內", "箱內污箱／有塵埃；箱內無放墊底紙"],
    ["黃 · 貨品外觀", "污跡／塵埃；磨花／甩色；破損"],
    ["紅 · 滲漏／泵頭", "貨品滲漏；泵頭貨無貼膠紙"],
    ["青 · 標籤資料", "食品標籤問題；錯到期日；錯 EAN Code"],
    ["灰 · 其他", "自訂問題（必須填 Caption）"],
  ];
  cats.forEach((row, i) => {
    const y = 1.4 + i * 0.95;
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.5, y, w: 12.3, h: 0.82,
      fill: { color: C.soft }, line: { color: C.line }, rectRadius: 0.06,
    });
    s.addText(row[0], {
      x: 0.75, y: y + 0.2, w: 3.2, h: 0.42,
      fontSize: 16, bold: true, color: C.navy, fontFace: "Arial",
    });
    s.addText(row[1], {
      x: 4.1, y: y + 0.2, w: 8.4, h: 0.42,
      fontSize: 15, color: C.ink, fontFace: "Arial",
    });
  });
  footer(s, 9, TOTAL);
}

/* 10 Photos + OCR */
{
  const s = pptx.addSlide();
  band(s, "影相同自動讀號");
  twoCol(
    s,
    "影相提示",
    [
      "未揀 reason 唔准影相（鎖住）",
      "問題相同箱號相左右平排",
      "預覽圖可撳 × 刪除重影",
      "箱號相要影正、夠光",
      "第一次 OCR 會載入幾秒",
    ],
    "讀到咩",
    [
      "黃箱標籤（例 1200051469-3）",
      "藍箱標籤（例 1400004199）",
      "螢幕「箱号:」旁數字",
      "Waybill（爆箱優先）",
      "讀錯可人手改再確認",
    ]
  );
  footer(s, 10, TOTAL);
}

/* 11 Export */
{
  const s = pptx.addSlide();
  band(s, "出訊息同 PPT 報告");
  bullets(s, [
    "底欄「出訊息」→ 睇今日摘要文案",
    "「複製文字」或「分享到 WhatsApp」＝系統分享清單（揀 WhatsApp）",
    "「預覽 PPT」→ 先望封面統計同每單 fail 詳情頁",
    "「下載 PPT 並分享去 WhatsApp」＝下載檔案 + 打開分享清單",
    "若檔案分享唔得，會用文字分享提示你 attach 剛下載嘅 PPT（唔會跳去網頁 WhatsApp）",
    "「儲存相片（已改名）」可另存已命名嘅問題相",
  ]);
  footer(s, 11, TOTAL);
}

/* 12 Settings */
{
  const s = pptx.addSlide();
  band(s, "設定、備份、日期");
  bullets(s, [
    "檢查日期：預設今日；轉日會問「開新一日」定「繼續舊日」",
    "可改四個 Section 名稱、Fail Reason 清單（每行一個）",
    "⬇ 備份／⬆ 還原：JSON 檔，換機前請先備份",
    "「清空今日紀錄」只清當日數字同 fail（保留設定）",
    "設定只影響本機；清瀏覽器＝重置",
  ]);
  footer(s, 12, TOTAL);
}

/* 13 Tips */
{
  const s = pptx.addSlide();
  band(s, "現場小貼士");
  bullets(s, [
    "開始做 PTT／Single Pick／Goodsin 前先 Start Timer",
    "Fail 一定要齊：reason + 問題相 + 箱號相，先可以確認",
    "箱號欄有數先會印入 PPT；空箱號會提醒你",
    "撤銷得最近一步；重要操作前望清楚分數",
    "離線都用得；有網先方便分享 WhatsApp／下載 PPT",
    "正式地址：https://ty3-tote-check.apps.grok.bot",
  ]);
  footer(s, 13, TOTAL);
}

/* 14 End */
{
  const s = pptx.addSlide();
  s.addShape(pptx.ShapeType.rect, {
    x: 0, y: 0, w: 13.333, h: 7.5,
    fill: { color: C.navy }, line: { color: C.navy },
  });
  s.addText("完", {
    x: 0.7, y: 2.4, w: 12, h: 0.7,
    fontSize: 40, bold: true, color: C.white, fontFace: "Arial",
  });
  s.addText("有問題就喺現場再試一次流程：\nPASS → FAIL（四步）→ 出訊息／PPT", {
    x: 0.7, y: 3.3, w: 11.5, h: 1.2,
    fontSize: 18, color: "CBD5E1", fontFace: "Arial",
  });
  s.addText("https://ty3-tote-check.apps.grok.bot", {
    x: 0.7, y: 4.8, w: 11.5, h: 0.4,
    fontSize: 16, color: C.accent, fontFace: "Arial",
  });
  s.addText(TOTAL + " / " + TOTAL, {
    x: 10.5, y: 7.0, w: 2.3, h: 0.25,
    fontSize: 11, color: "64748B", align: "right", fontFace: "Arial",
  });
}

const outPublic = join(root, "public", "TY3_Tote_Check_使用教學.pptx");
const outDocs = join(root, "docs", "TY3_Tote_Check_使用教學.pptx");
mkdirSync(dirname(outPublic), { recursive: true });
mkdirSync(dirname(outDocs), { recursive: true });

const buf = await pptx.write({ outputType: "nodebuffer" });
writeFileSync(outPublic, buf);
writeFileSync(outDocs, buf);
console.log("Wrote", outPublic);
console.log("Wrote", outDocs);
console.log("Bytes", buf.length);
