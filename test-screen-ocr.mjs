import { chromium } from 'playwright';
import fs from 'fs';
const cases = [
  { file: 'samples/screen-1200051469.jpg', expect: '1200051469' },
  { file: 'samples/screen-1100260055.jpg', expect: '1100260055' },
  { file: 'samples/screen-live-1200051469.jpg', expect: '1200051469' },
  { file: 'samples/screen-live-1100260055.jpg', expect: '1100260055' },
  { file: 'samples/screen-1400208544.jpg', expect: '1400208544' },
  { file: 'samples/screen-1400076840.jpg', expect: '1400076840' },
];
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('console', (m) => { if (m.text().startsWith('OCR')) console.log(m.text()); });
await page.goto('http://127.0.0.1:3847/', { waitUntil: 'networkidle' });
await page.waitForSelector('#btnPass');
let failed = 0;
for (const c of cases) {
  const b64 = fs.readFileSync(c.file).toString('base64');
  const mime = c.file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const res = await page.evaluate(async ({ b64, mime }) => {
    const { readBoxId, ensureOcr } = await import('/src/ocr.js');
    await ensureOcr();
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return readBoxId(new Blob([bytes], { type: mime }), { preferWaybill: false });
  }, { b64, mime });
  const ok = res.ok && res.value === c.expect;
  if (!ok) failed++;
  console.log(JSON.stringify({ expect: c.expect, got: res.value, ok, votes: res.votes, tried: res.tried, secs: res.secs, why: res.why, file: c.file }));
}
await browser.close();
process.exit(failed ? 1 : 0);
