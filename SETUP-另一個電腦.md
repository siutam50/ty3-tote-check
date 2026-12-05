# TY3 Tote Check — 喺另一部電腦／另一個 Cursor 帳號開

呢個 zip 係完整源碼（含離線 OCR 模型），**唔包** `node_modules`。

## 步驟

1. 解壓 zip
2. 用 Cursor（或 VS Code）**Open Folder** 解壓後嘅資料夾
3. 開終端機，執行：

```bash
npm install
npm run dev
```

4. 瀏覽器打開本機位址（預設 **http://127.0.0.1:3847**）
5. 手機要用同一 Wi‑Fi 嘅電腦 IP，或之後自己 `npm run build` 再部署

## 正式版（只係用、唔使改 code）

直接開：https://siutam50.github.io/ty3-tote-check/  
（舊版：https://ty3-tote-check.apps.grok.bot）

## 注意

- 計數／Fail 相存在**嗰部機瀏覽器**；換機請用 App「設定」→ 備份／還原
- 需要 Node.js 18+（建議 20）
- `file://` 開檔唔得；一定要用 `npm run dev` 或網站
