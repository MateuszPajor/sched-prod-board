import { fetchIncidents, ack } from './api.js';

const REFRESH_MS = 2000; // R4

const board = document.querySelector('[data-testid="board"]');
const loader = document.querySelector('[data-testid="loader"]');
const empty = document.querySelector('[data-testid="empty"]');
const list = document.querySelector('[data-testid="incident-list"]');
const status = document.querySelector('.status');

const rows = new Map(); // incident id -> <li>
const acked = new Set(); // incident ids acked from this board

// R5: the viewer's own zone and the viewer's own day/month order (dd/mm in EU locales).
const timeFormat = new Intl.DateTimeFormat(navigator.languages?.[0] || navigator.language, {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function markAcked(row) {
  const cell = row.querySelector('.act');
  cell.replaceChildren(el('span', { 'data-testid': 'acked', class: 'acked' }, 'acked'));
  row.classList.add('is-acked');
}

async function onAck(event) {
  const button = event.currentTarget;
  const row = button.closest('[data-testid="incident-row"]');
  const id = row.dataset.id;
  button.disabled = true;
  button.textContent = 'acking…';
  try {
    await ack(id); // R2
    acked.add(id);
    markAcked(row);
  } catch (err) {
    console.error(err);
    button.disabled = false;
    button.textContent = 'Ack';
    showStatus(`Ack failed for ${id}. Try again.`);
  }
}

function fillRow(row, i) {
  row.className = `row ${i.severity}${acked.has(i.id) ? ' is-acked' : ''}`;
  row.querySelector('.sev').textContent = i.severity;
  row.querySelector('.what').textContent = `${i.service} · ${i.region} · ${i.summary}`;
  const time = row.querySelector('time');
  if (time.getAttribute('datetime') !== i.openedAt) {
    const opened = new Date(i.openedAt);
    time.setAttribute('datetime', i.openedAt); // full UTC value stays in the attribute
    time.title = i.openedAt;
    time.textContent = Number.isNaN(opened.getTime()) ? i.openedAt : timeFormat.format(opened);
  }
}

function buildRow(i) {
  const row = el('li', { 'data-testid': 'incident-row', 'data-id': i.id });
  const act = el('span', { class: 'act' });
  const button = el('button', { type: 'button', 'data-testid': 'ack' }, 'Ack');
  button.addEventListener('click', onAck);
  act.append(button);
  row.append(el('span', { class: 'id' }, i.id), el('span', { class: 'sev' }), el('span', { class: 'what' }), el('time'), act);
  if (acked.has(i.id)) markAcked(row);
  return row;
}

// R1: newest first; new incidents go in at the top. Existing rows are kept, not rebuilt.
function render(incidents) {
  const sorted = [...incidents].sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  const seen = new Set();
  let prev = null;
  for (const i of sorted) {
    seen.add(i.id);
    let row = rows.get(i.id);
    if (!row) {
      row = buildRow(i);
      rows.set(i.id, row);
    }
    fillRow(row, i);
    const want = prev ? prev.nextSibling : list.firstChild;
    if (row !== want) list.insertBefore(row, want);
    prev = row;
  }
  for (const [id, row] of rows) {
    if (!seen.has(id)) {
      row.remove();
      rows.delete(id);
    }
  }
  empty.hidden = sorted.length > 0;
  list.hidden = sorted.length === 0;
}

function showStatus(text) {
  status.textContent = text;
}

async function refresh() {
  try {
    const page = await fetchIncidents();
    render(page.incidents);
    loader.remove(); // R3: gone once incidents load
    board.setAttribute('aria-busy', 'false');
    showStatus('');
  } catch (err) {
    console.error(err);
    showStatus('Could not load incidents. Retrying…');
  } finally {
    setTimeout(refresh, REFRESH_MS); // R4: every 2 s while open, never overlapping
  }
}

refresh();
