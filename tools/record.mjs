// Records the deployed board in use: open-board, watch-board, ack-incident.
// Usage: node record.mjs <board url> <out dir> [locale] [timezone]
// Writes <out dir>/video.webm and <out dir>/events.json (each step with its mm:ss in the video).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir, locale = 'de-DE', timezoneId = 'Europe/Berlin'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch(); // runs on the GitHub runner (record.yml)
const ctx = await browser.newContext({
  locale, timezoneId,
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
});
const t0 = Date.now();
const events = [];
const mmss = () => { const s = Math.floor((Date.now() - t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const note = (flow, what, extra = {}) => { const e = { at: mmss(), wall: new Date().toISOString(), flow, what, ...extra }; events.push(e); console.log(JSON.stringify(e)); return e; };

const page = await ctx.newPage();
const acks = [];
page.on('console', (m) => { if (m.text().startsWith('ack ')) acks.push({ at: mmss(), text: m.text() }); });

// Caption box: a recording note, injected by this script only (not part of the board).
async function caption(text) {
  await page.evaluate((t) => {
    let c = document.getElementById('rec-caption');
    if (!c) {
      c = document.createElement('div');
      c.id = 'rec-caption';
      c.style.cssText = 'position:fixed;right:12px;bottom:12px;max-width:520px;padding:8px 12px;background:#1d1d1f;color:#fff;font:13px/1.4 system-ui;border-radius:6px;z-index:9;opacity:.92';
      document.body.append(c);
    }
    c.textContent = `recording note · ${new Date().toISOString().slice(11, 19)}Z · ${t}`;
  }, text);
}

await page.goto(url, { waitUntil: 'commit', timeout: 60000 });
await page.locator('[data-testid="loader"]').waitFor({ state: 'attached', timeout: 10000 }).catch(() => {});
note('open-board', 'page opened; loader on screen', { loader: await page.locator('[data-testid="loader"]').count() });
await page.locator('[data-testid="incident-row"]').first().waitFor();
const sha = await page.locator('[data-testid="build-sha"]').textContent();
note('open-board', 'incidents on screen; loader gone', {
  loader: await page.locator('[data-testid="loader"]').count(),
  rows: await page.locator('[data-testid="incident-row"]').count(),
  sha, meta: await page.locator('meta[name=build]').getAttribute('content'),
});
await caption(`open-board · build ${sha.slice(0, 7)} · ${locale} ${timezoneId}`);
await page.waitForTimeout(3000);

// watch-board: no reload; note every new top row.
await caption('watch-board · no reload, the board refreshes every 2 s');
const firstTop = await page.locator('[data-testid="incident-row"]').first().getAttribute('data-id');
note('watch-board', 'top row before watching', { top: firstTop });
let top = firstTop;
const until = Date.now() + 25000;
while (Date.now() < until) {
  await page.waitForTimeout(500);
  const now = await page.locator('[data-testid="incident-row"]').first().getAttribute('data-id');
  if (now !== top) { note('watch-board', 'new incident at the top without reload', { top: now, was: top }); top = now; }
}

// ack-incident: ack the top (newest) incident.
const row = page.locator('[data-testid="incident-row"]').first();
const id = await row.getAttribute('data-id');
const rowText = (await row.innerText()).replace(/\s+/g, ' ');
await caption(`ack-incident · Ack on ${id}`);
await row.evaluate((r) => { r.style.outline = '3px solid #0a6cff'; });
await page.waitForTimeout(1500);
const clickAt = note('ack-incident', 'click Ack', { id, rowText });
await page.locator(`[data-testid="incident-row"][data-id="${id}"] [data-testid="ack"]`).click();
await page.locator(`[data-testid="incident-row"][data-id="${id}"] [data-testid="acked"]`).waitFor();
const ackedAt = note('ack-incident', 'row shows acked', { id });
const receipts = await page.evaluate(async () => (await import('./api.js')).acks);
await caption(`ack-incident · ${id} acked`);
await page.waitForTimeout(6000);
note('watch-board', 'end; acked row still marked', {
  ackedStill: await page.locator(`[data-testid="incident-row"][data-id="${id}"] [data-testid="acked"]`).count(),
  rows: await page.locator('[data-testid="incident-row"]').count(),
});
await page.screenshot({ path: path.join(outDir, 'end.png') });

const video = page.video();
await ctx.close();
await video.saveAs(path.join(outDir, 'video.webm'));
await video.delete();
await browser.close();
fs.writeFileSync(path.join(outDir, 'events.json'), JSON.stringify({ url, locale, timezoneId, start: new Date(t0).toISOString(), events, acks, receipts, clickAt, ackedAt }, null, 2));
console.log('saved', path.join(outDir, 'video.webm'));
