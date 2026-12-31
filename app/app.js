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

// Product's decision (after SCHED-4511): Ack stays on the row, but asks to confirm, and the confirm names the
// incident id. The id is fixed at the moment of the click, so a row that slid under the pointer shows up
// in the confirm by its own id and can be cancelled.
const confirmBox = document.querySelector('[data-testid="confirm"]');
const confirmText = confirmBox.querySelector('.confirm-text');
const confirmAck = confirmBox.querySelector('[data-testid="confirm-ack"]');
const confirmCancel = confirmBox.querySelector('[data-testid="confirm-cancel"]');
let pending = null; // { id, row, summary }

function openConfirm(row) {
  const id = row.dataset.id;
  pending = { id, row };
  const what = row.querySelector('.what').textContent;
  const sev = row.querySelector('.sev').textContent;
  confirmText.replaceChildren('Ack ', el('strong', { class: 'confirm-id' }, id), `? ${sev} · ${what}`);
  confirmAck.textContent = `Ack ${id}`;
  confirmBox.hidden = false;
  confirmCancel.focus(); // Enter on a stray key press cancels, it does not ack
}

function closeConfirm() {
  confirmBox.hidden = true;
  pending = null;
}

function onAck(event) {
  const row = event.currentTarget.closest('[data-testid="incident-row"]');
  if (!row || acked.has(row.dataset.id)) return;
  openConfirm(row);
}

async function doAck({ id, row }) {
  const button = row.querySelector('[data-testid="ack"]');
  if (button) {
    button.disabled = true;
    button.textContent = 'acking…';
  }
  try {
    await ack(id); // R2
    acked.add(id);
    markAcked(row);
  } catch (err) {
    console.error(err);
    if (button) {
      button.disabled = false;
      button.textContent = 'Ack';
    }
    showStatus(`Ack failed for ${id}. Try again.`);
  }
}

confirmAck.addEventListener('click', () => {
  const p = pending;
  closeConfirm();
  if (p) doAck(p);
});
confirmCancel.addEventListener('click', closeConfirm);
confirmBox.addEventListener('click', (e) => { if (e.target === confirmBox) closeConfirm(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !confirmBox.hidden) closeConfirm(); });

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

// R1: newest first; new incidents go in at the top, in the API's order. Rows already on the board are never
// moved, rebuilt or taken off while it is open (only their fields are updated).
function render(incidents) {
  const fresh = [];
  for (const i of incidents) {
    const row = rows.get(i.id);
    if (row) fillRow(row, i);
    else fresh.push(i);
  }
  const anchor = list.firstChild; // the newest row already on the board (null on first load)
  for (const i of fresh) {
    const row = buildRow(i);
    fillRow(row, i);
    rows.set(i.id, row);
    list.insertBefore(row, anchor);
  }
  empty.hidden = incidents.length > 0;
  list.hidden = incidents.length === 0;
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
