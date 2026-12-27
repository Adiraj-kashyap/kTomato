import { createActors, health, leaveStatus } from './api.js';
import { board, clear, riderState, rushOver, ticketLine } from './board.js';
import { openDetails } from './details.js';

const $ = id => document.getElementById(id);
const CAST = { riders: 12, restaurants: 4, customers: 8 };
const STAMPS = { PLACED: 'Placed', ACCEPTED: 'Cooking', READY: 'Ready', PICKED_UP: 'Picked up', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
const RIDER_WORDS = { idle: 'Idle', offered: 'Has an offer', job: 'On a job' };

// checking, down, ready, starting or running
let phase = 'checking';
let rush = null;
let startedAt = 0, hiddenAt = 0;
let drawMap = () => {};
let closingMoves = () => [];
let open = null; // the one ticket whose stream is open: { id, button, details }

function show(next, message) {
  phase = next;
  const busy = phase === 'checking' || phase === 'starting';
  // aria-disabled and not disabled, so the keyboard focus stays on the button.
  $('rush').setAttribute('aria-disabled', busy);
  $('rush').textContent = { down: 'Try again', running: 'Stop the rush' }[phase] ?? 'Start a dinner rush';
  $('message').textContent = message;
  $('message').classList.toggle('error', phase === 'down');
  render();
}

function node(tag, className, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

// Rows are kept and updated in place, so focus survives a redraw.
function sync(list, items, build) {
  const rows = new Map([...list.children].map(row => [row.dataset.id, row]));
  for (const [id, item] of items) {
    let row = rows.get(id);
    if (!row) {
      row = build(item);
      row.dataset.id = id;
      list.prepend(row);
    }
    rows.delete(id);
    row.update(item);
  }
  for (const row of rows.values()) row.remove();
}

function closeTicket() {
  if (!open) return;
  open.details.close();
  open.button.textContent = 'Follow this order';
  open.button.setAttribute('aria-expanded', 'false');
  open = null;
}

function toggleTicket(order, row, button) {
  const wasOpen = open?.id === order.id;
  closeTicket();
  if (wasOpen) return;
  const details = openDetails(order, board.customers.get(order.customer_id), id => board.riders.get(id)?.no ?? id.slice(0, 4));
  row.append(details.el);
  button.textContent = 'Close';
  button.setAttribute('aria-expanded', 'true');
  open = { id: order.id, button, details };
}

function buildTicket(order) {
  const row = node('li', 'ticket');
  const stamp = node('strong', 'stamp'), line = node('p', 'line');
  const items = node('ul', 'items');
  for (const item of order.items ?? []) items.append(node('li', '', `${item.qty} x ${item.name}`));
  const button = node('button', 'follow', 'Follow this order');
  button.type = 'button';
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-describedby', `number-${order.id}`);
  button.addEventListener('click', () => toggleTicket(order, row, button));
  const number = node('span', 'number', `#${order.id.slice(-4)}`);
  number.id = `number-${order.id}`;
  row.append(
    number,
    node('span', 'from', `Kitchen ${board.kitchens.get(order.restaurant_id)?.no ?? ''}`),
    items, node('span', 'total', `Rs ${order.total}`), stamp, line, button,
  );
  row.update = latest => {
    row.dataset.status = latest.status;
    stamp.textContent = STAMPS[latest.status] ?? latest.status;
    line.textContent = ticketLine(board, latest, Date.now());
    if (open?.id === latest.id) open.details.update();
  };
  return row;
}

function buildRider(rider) {
  const row = node('li', 'rider');
  const word = node('span', 'word'), button = node('button', 'silence');
  button.type = 'button';
  button.addEventListener('click', () => {
    rider.silenced = !rider.silenced;
    render();
  });
  row.append(node('span', 'number', rider.no), word, button);
  row.update = () => {
    const state = riderState(board, rider.id, Date.now());
    row.dataset.state = state;
    row.classList.toggle('silenced', rider.silenced);
    word.textContent = rider.silenced ? 'No pings' : RIDER_WORDS[state];
    button.textContent = rider.silenced ? 'Resume' : 'Silence';
    button.setAttribute('aria-label', `${rider.silenced ? 'Resume' : 'Silence'} rider ${rider.no}`);
  };
  return row;
}

export function render() {
  sync($('tickets'), board.orders, buildTicket);
  sync($('riders'), board.riders, buildRider);
  $('riders-empty').hidden = board.riders.size > 0;
  $('tickets-empty').hidden = board.orders.size > 0;
  $('tickets-empty').textContent = phase === 'running'
    ? 'The kitchens are open. The first ticket prints when a customer orders.'
    : 'No orders yet. Start a dinner rush and tickets print here.';
  drawMap();
}

async function check() {
  show('checking', 'Checking that the server is awake. A cold start takes up to a minute.');
  try {
    await health();
    show('ready', `The server is up. A rush brings in ${CAST.riders} riders, ${CAST.restaurants} kitchens and ${CAST.customers} customers.`);
  } catch {
    show('down', 'The server is not answering. Wait a minute, then try again.');
  }
}

const numbered = people => people.map((person, i) => [person.id, { ...person, no: i + 1, silenced: false }]);

async function start() {
  show('starting', 'Calling in the riders and opening the kitchens.');
  rush = new AbortController();
  try {
    const [{ CENTRE }, demo] = await Promise.all([import('./city.js'), import('./demo.js')]);
    closingMoves = demo.closingMoves;
    const actors = await createActors({ ...CAST, near: CENTRE, rider_capacity: 2 }, rush.signal);
    clear();
    startedAt = Date.now();
    for (const [id, rider] of numbered(actors.riders).reverse()) board.riders.set(id, rider);
    for (const [id, kitchen] of numbered(actors.restaurants)) board.kitchens.set(id, kitchen);
    for (const [id, customer] of numbered(actors.customers)) board.customers.set(id, customer);
    const onShift = `${board.riders.size} riders are on shift. Silence one to stop its pings.`;
    show('running', onShift);
    demo.play({ board, render, signal: rush.signal, onTrouble: gone => show('running', gone ? 'The server has stopped answering. The board waits until it is back.' : onShift) });
  } catch (error) {
    show('down', error.status === 404
      ? 'Test actors are switched off on this server. Set EVAL_ENABLED=true, then try again.'
      : `The rush did not start: ${error.message}. Try again.`);
  }
}

function leave() {
  rush.abort();
  for (const [actor, id, status] of closingMoves(board)) leaveStatus(actor, id, status).catch(() => {}); // nobody is left to tell
}

function stop(why = 'The rush has stopped.') {
  leave();
  closeTicket();
  clear();
  show('ready', `${why} Start another when you like.`);
}

$('rush').addEventListener('click', () => ({ down: check, ready: start, running: () => stop() })[phase]?.());

async function loadMap() {
  try {
    drawMap = (await import('./scene.js')).mount($('map'));
  } catch {
    $('map').replaceChildren();
    try {
      drawMap = (await import('./flat.js')).mount($('map'));
    } catch {
      $('map-message').textContent = 'The map did not load. Tickets still work. Reload the page to try again.';
      return;
    }
  }
  $('map-message').hidden = true;
  $('map').classList.add('shown');
}

check();
setInterval(() => {
  if (phase === 'running' && rushOver({ startedAt, hiddenAt }, Date.now())) stop('The rush ended by itself to spare the free server.');
  if (!document.hidden) render(); // countdowns
}, 1000);
addEventListener('pagehide', () => { if (phase === 'running') stop(); });
document.addEventListener('visibilitychange', () => {
  hiddenAt = document.hidden ? Date.now() : 0;
  if (!document.hidden) render();
});
// Two frames: the first paint is on screen before Three.js is fetched.
requestAnimationFrame(() => requestAnimationFrame(loadMap));
