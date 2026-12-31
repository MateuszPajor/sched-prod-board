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
const until = Date.now() + 12000;
while (Date.now() < until) {
  await page.waitForTimeout(500);
  const now = await page.locator('[data-testid="incident-row"]').first().getAttribute('data-id');
  if (now !== top) { note('watch-board', 'new incident at the top without reload', { top: now, was: top }); top = now; }
}

// ack-incident, the way a person does it: look at a row, move the pointer onto its Ack button, click at that
// spot on the screen. The page does not hold still for a person; if a new incident lands just before the
// click, the rows slide down and the click lands on whatever row is now under the pointer.
await page.evaluate(() => {
  // A visible pointer for the video (headless video has none). Recording aid only, not part of the board.
  const dot = document.createElement('div');
  dot.id = 'rec-pointer';
  dot.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border:3px solid #e0115f;border-radius:50%;pointer-events:none;z-index:10';
  document.body.append(dot);
  addEventListener('mousemove', (e) => { dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'; }, true);
  addEventListener('mousedown', () => { dot.style.background = '#e0115f'; setTimeout(() => (dot.style.background = ''), 400); }, true);
});
const intended = page.locator('[data-testid="incident-row"]').nth(1);
const meantId = await intended.getAttribute('data-id');
const meantText = (await intended.innerText()).replace(/\s+/g, ' ');
const box = await intended.locator('[data-testid="ack"]').boundingBox();
const x = box.x + box.width / 2, y = box.y + box.height / 2;
await caption(`ack-incident · I mean ${meantId}: pointer on its Ack`);
note('ack-incident', 'pointer moves to the Ack of the row I mean', { meant: meantId, meantText, x, y });
await page.mouse.move(640, 400);
await page.mouse.move(x, y, { steps: 25 });
// Wait, pointer resting on the button, until the board changes under it, then click at once (a person's
// click already on its way). Fallback: click after 20 s anyway.
const topBefore = await page.locator('[data-testid="incident-row"]').first().getAttribute('data-id');
const landed = await page.waitForFunction(
  (prev) => document.querySelector('[data-testid="incident-row"]')?.dataset.id !== prev,
  topBefore, { timeout: 20000, polling: 'raf' },
).then(() => true, () => false);
const newTop = await page.locator('[data-testid="incident-row"]').first().getAttribute('data-id');
if (landed) note('watch-board', 'new incident lands at the top while the pointer rests on the Ack', { top: newTop, was: topBefore });
const under = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest('[data-testid="incident-row"]')?.dataset.id, [x, y]);
const raceClick = note('ack-incident', 'click at the spot I aimed at', { meant: meantId, underPointer: under, landed });
await page.mouse.click(x, y);
await page.waitForTimeout(400);
// Product's change: the confirm names the incident the click hit. Read it, as a person does.
const confirmShown = await page.locator('[data-testid="confirm"]:visible').count();
let firstConfirm = confirmShown ? (await page.locator('[data-testid="confirm"]').innerText()).replace(/\s+/g, ' ') : null;
note('ack-incident', 'confirm opens', { confirmShown, confirmText: firstConfirm, names: firstConfirm?.match(/INC-\d+/)?.[0] });
await caption(`ack-incident · I meant ${meantId} · the confirm names ${firstConfirm?.match(/INC-\d+/)?.[0]}`);
await page.waitForTimeout(2500);
if (firstConfirm && !firstConfirm.includes(meantId)) {
  const cb = await page.locator('[data-testid="confirm-cancel"]').boundingBox();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 15 });
  await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
  note('ack-incident', 'not the one I meant: Cancel', { acksSoFar: (await page.evaluate(async () => (await import('./api.js')).acks)).length });
  await caption(`ack-incident · Cancel · no ack sent · now Ack on ${meantId} again`);
  await page.waitForTimeout(1500);
  const b2 = await page.locator(`[data-testid="incident-row"][data-id="${meantId}"] [data-testid="ack"]`).boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 15 });
  await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.waitForTimeout(400);
  const second = (await page.locator('[data-testid="confirm"]').innerText()).replace(/\s+/g, ' ');
  note('ack-incident', 'confirm opens again', { confirmText: second, names: second.match(/INC-\d+/)?.[0] });
  await caption(`ack-incident · the confirm names ${second.match(/INC-\d+/)?.[0]}, the one I meant`);
  await page.waitForTimeout(2000);
}
const ca = await page.locator('[data-testid="confirm-ack"]').boundingBox();
await page.mouse.move(ca.x + ca.width / 2, ca.y + ca.height / 2, { steps: 15 });
const clickAt = note('ack-incident', 'click Ack in the confirm', { meant: meantId });
await page.mouse.click(ca.x + ca.width / 2, ca.y + ca.height / 2);
await page.locator(`[data-testid="incident-row"][data-id="${meantId}"] [data-testid="acked"]`).waitFor({ timeout: 5000 }).catch(() => {});
const receipts = await page.evaluate(async () => (await import('./api.js')).acks);
const ackedRow = receipts.at(-1)?.id;
const ackedAt = note('ack-incident', ackedRow === meantId ? 'the row I meant is acked' : 'a different row got the ack', {
  meant: meantId, acked: ackedRow, acks: receipts.length,
  meantAcked: await page.locator(`[data-testid="incident-row"][data-id="${meantId}"] [data-testid="acked"]`).count(),
});
await caption(`ack-incident · I meant ${meantId} · acked ${ackedRow}`);
await page.locator(`[data-testid="incident-row"][data-id="${ackedRow}"]`).evaluate((r) => { r.style.outline = '3px solid #1b7a35'; }).catch(() => {});
await page.waitForTimeout(6000);
note('watch-board', 'end', { rows: await page.locator('[data-testid="incident-row"]').count() });
await page.screenshot({ path: path.join(outDir, 'end.png') });

const video = page.video();
await ctx.close();
await video.saveAs(path.join(outDir, 'video.webm'));
await video.delete();
await browser.close();
fs.writeFileSync(path.join(outDir, 'events.json'), JSON.stringify({ url, locale, timezoneId, start: new Date(t0).toISOString(), events, acks, receipts, raceClick, clickAt, ackedAt, meant: meantId, acked: ackedRow }, null, 2));
console.log('saved', path.join(outDir, 'video.webm'));
