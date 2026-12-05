import { chromium } from 'playwright';
import fs from 'fs';
const cases = [
  { file: 'samples/yellow-suffix-1200190249-1.png', expect: '1200190249-1', preferWaybill: false },
  { file: 'samples/waybill-TA08902221-1.png', expect: 'TA08902221-1', preferWaybill: true },
];
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:3847/', { waitUntil: 'networkidle' });
await page.waitForSelector('#btnPass');
for (const c of cases) {
  const buf = fs.readFileSync(c.file);
  const b64 = buf.toString('base64');
  const mime = c.file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const res = await page.evaluate(async ({ b64, mime, preferWaybill }) => {
    const { readBoxId, ensureOcr } = await import('/src/ocr.js');
    await ensureOcr();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return readBoxId(new Blob([bytes], { type: mime }), { preferWaybill });
  }, { b64, mime, preferWaybill: c.preferWaybill });
  console.log(JSON.stringify({ expect: c.expect, got: res.value, ok: res.ok && res.value === c.expect, votes: res.votes, why: res.why, secs: res.secs }));
}
await browser.close();
