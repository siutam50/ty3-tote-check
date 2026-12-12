# TY3 Tote Check

現場 tote 品質檢查（手機網頁／PWA）：PASS／FAIL 計數、影相紀錄、**離線 OCR／掃碼讀箱號與 Waybill**，一掣出 `.pptx`。

**正式版（公開 HTTPS／可離線）：** https://ty3-tote-check.apps.grok.bot/

**離線：** 用 Wi‑Fi／數據打開一次，等到頂部顯示「已可離線使用」，再「加到主畫面」。未完成快取就斷網，瀏覽器會顯示無網絡頁（恐龍），呢個係正常。

## 功能

- 4 個 section：PTT / Single pick / 爆箱 / Goodsin
- Fail 流程：揀原因 → 影問題相 → 影箱號／Waybill 相 → 自動讀號（可人手改）→ 確認
- 出 WhatsApp 文案、下載改名相片、**預覽 PPT → 分享去 WhatsApp**（新風格報告，唔使先下載）
- 計數器／出訊息／設定；備份／還原喺設定頁（檢查紀錄只留喺你部機嘅瀏覽器，唔會寫入網址）
- Fail／箱號相暫存本機 IndexedDB，約 **48 小時**後自動刪除
- **離線可用**：首次用瀏覽器打開後可安裝／快取；OCR 引擎與模型一併打包

## 自動讀號（4 款）

| 類型 | 例子 | 來源 |
|------|------|------|
| 黃箱標籤 | `1200051469-3` | QR 上方文字／掃碼 |
| 藍箱標籤 | `1400004199` | 條碼下方文字／掃碼 |
| 螢幕箱號 | `1200051469` | 工作站「箱号:」旁 |
| Waybill | `TA08736795-1` | 運單標籤（爆箱 section 優先） |

## 本機運行

```bash
npm install
npm run dev
```

瀏覽器打開提示的本機位址（預設 port **3847**）。手機請用 `https` 或同一個 Wi‑Fi 下的網址；`file://` 開檔唔支援 OCR Worker。

正式檔：

```bash
npm run build
npm run preview
```

## 使用提示

1. 第一次讀號會載入本機 OCR 引擎（**tessdata_fast** 細模型，約 2MB）；一般讀號約 1–3 秒。
2. 箱號相盡量影正、夠光；太暗／太模糊會提示重拍。
3. 讀錯可以人手改「箱號／Waybill」欄再確認。
4. 「出訊息」→「預覽 PPT」先望報告，確認後撳底「下載 PPT 並分享去 WhatsApp」（會下載檔案並打開分享／WhatsApp）。
5. 底欄「計數器」返回 PASS／FAIL 計數頁。

## 教學 PPT

現場培訓用：`public/TY3_Tote_Check_使用教學.pptx`（App「出訊息」頁亦可下載）。

重新生成：

```bash
node scripts/build-tutorial-pptx.mjs
```
