// One order seen by four roles. Every click is one call to the API, and the server's answer is printed as it came.
import { createActors, health, trackUrl } from './api.js';
import { countdown } from './details.js';
import { moveToward } from './demo.js';
import { STEPS, stepMarks } from './rolesView.js';

const MENU = [['Paneer roll', 120], ['Masala dosa', 90], ['Veg biryani', 180], ['Tomato soup', 80], ['Filter coffee', 35]];
const MOVES = {
  customer: [['Cancel', 'CANCELLED']],
  restaurant: [['Accept', 'ACCEPTED'], ['Food is ready', 'READY'], ['Cancel', 'CANCELLED']],
  rider: [['Picked up', 'PICKED_UP'], ['Delivered', 'DELIVERED']],
  admin: STEPS.concat('CANCELLED').filter((s) => s !== 'PLACED').map((s) => [s, s]),
};
const FINISHED = ['DELIVERED', 'CANCELLED'];
const PING_MS = 4000, STEP_M = 100; // about 90 km/h, so a delivery fits a short visit
const SAVED = 'tomato-roles';

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const button = (text, onclick) => el('button', { type: 'button', textContent: text, onclick });
const short = (id) => id.slice(0, 8);

let cast = null; // { near, kitchenId, customer, restaurant, rider, admin }, each { id, token, name }
let place = null; // where the rider is
let lastOrder = null; // { key, body }, to send the same request again
let stream = null; // { id, source, message }

const save = () => sessionStorage.setItem(SAVED, JSON.stringify(cast));

// Never throws. Prints method, path, status and the error of the server in the panel of that role.
async function call(role, method, path, { body, token = cast?.[role]?.token, headers, quiet } = {}) {
  let status = 0, json = null;
  try {
    const res = await fetch(path, {
      method, signal: AbortSignal.timeout(15_000), body: body && JSON.stringify(body),
      headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers },
    });
    status = res.status;
    json = await res.json().catch(() => null);
    json = json && { ...json, replayed: res.headers.get('idempotency-replayed') === 'true' };
  } catch { /* offline or too slow: status stays 0 */ }
  const ok = status >= 200 && status < 300;
  if (!quiet) {
    const reply = $(`#${role} .reply`);
    const what = ok ? (json?.replayed ? `Same key: the server returned order ${short(json.id)} again` : 'Done') : `${json?.error?.code ?? 'NO ANSWER'}: ${json?.error?.message ?? 'The server did not answer'}`;
    reply.textContent = `${method} ${path.replace(/[0-9a-f-]{36}/g, short)}\n${status || '---'} ${what}`;
    reply.classList.toggle('refused', !ok);
  }
  return { ok, json };
}

async function act(role, ...request) {
  const result = await call(role, ...request);
  await refresh();
  return result;
}

// Redraws only when something changed, so the keyboard focus and the scroll position stay.
function draw(box, key, build) {
  const now = JSON.stringify(key);
  if (box.dataset.key === now) return;
  const focused = [...box.querySelectorAll('button')].indexOf(document.activeElement);
  box.dataset.key = now;
  box.replaceChildren(...build());
  box.querySelectorAll('button')[focused]?.focus();
}

function orderCard(role, order) {
  const steps = el('ol', { className: 'steps' }, ...stepMarks(order.status).map(({ name, mark }) => el('li', { className: mark, textContent: name })));
  const buttons = el('div', { className: 'buttons' });
  if (role === 'customer' && order.payment_status === 'PENDING') buttons.append(button(`Pay Rs ${order.total}`, () => act('customer', 'POST', '/api/demo/pay', { body: { order_id: order.id } })));
  for (const [text, status] of MOVES[role]) buttons.append(button(text, () => act(role, 'POST', `/api/orders/${order.id}/status`, { body: { status } })));
  if (role === 'customer') buttons.append(button('Ask support', async () => {
    const { ok, json } = await call('customer', 'POST', '/api/support/ask', { body: { question: 'Where is my order?', order_id: order.id } });
    if (ok) $('#customer .reply').textContent += `\n${json.answer}`;
  }));
  return el('article', { className: 'order' },
    el('p', { className: 'facts', textContent: `${short(order.id)}  ${order.items.map((i) => `${i.qty} x ${i.name}`).join(', ')}\nRs ${order.total}, ${order.payment_status}${order.rider_id ? `, rider ${short(order.rider_id)}` : ''}` }), steps, buttons);
}

const EMPTY = {
  customer: 'No orders yet. Pick something from the menu.', restaurant: 'No orders yet. They appear when the customer places one.',
  rider: 'No delivery. An offer appears when food is ready and paid.', admin: 'No orders in this kitchen yet.',
};
function drawOrders(role, orders) {
  draw($(`#${role} .orders`), orders.map((o) => [o.id, o.status, o.payment_status, o.rider_id]),
    () => orders.length ? orders.map((order) => orderCard(role, order)) : [el('p', { textContent: EMPTY[role] })]);
}

function follow(order) {
  if (stream?.id === order?.id) return;
  stream?.source.close();
  stream = null;
  $('#customer .live').textContent = '';
  if (!order) return;
  stream = { id: order.id, source: new EventSource(trackUrl(cast.customer, order.id)), message: null };
  const mine = stream;
  stream.source.onmessage = (event) => {
    mine.message = JSON.parse(event.data);
    if (FINISHED.includes(mine.message.status)) mine.source.close();
  };
}

function drawLive() {
  const m = stream?.message;
  if (!m || FINISHED.includes(m.status)) return;
  const where = m.rider?.lat != null ? `Rider at ${m.rider.lat.toFixed(4)}, ${m.rider.lng.toFixed(4)}` : 'No rider yet';
  $('#customer .live').textContent = `Live: ${m.status}\n${where}\n${m.eta_at ? countdown(m.eta_at, Date.now()) : 'No arrival time yet'}`;
}

async function drawOffers() {
  const { ok, json } = await call('rider', 'GET', `/api/riders/${cast.rider.id}/offers`, { quiet: true });
  if (!ok) return;
  const answer = (offer, path) => act('rider', 'POST', `/api/riders/${cast.rider.id}/offers/${offer.offer_id}/${path}`);
  draw($('#rider .offers'), json.offers.map((o) => o.offer_id), () => json.offers.map((offer) => el('div', { className: 'offer' },
    el('p', { textContent: `Offer for order ${short(offer.order_id)}, ${offer.distance_m} m away. Open until ${new Date(offer.expires_at).toLocaleTimeString()}.` }),
    el('div', { className: 'buttons' }, button('Take it', () => answer(offer, 'accept')), button('Pass', () => answer(offer, 'decline'))))));
}

async function drawNumbers(orders) {
  const { ok, json } = await call('admin', 'GET', '/api/ops/metrics', { quiet: true });
  if (!ok) return;
  const delays = await call('admin', 'GET', '/api/ops/delays', { quiet: true });
  const late = (delays.json?.orders ?? []).filter((d) => orders.some((o) => o.id === d.order_id)).map((d) => `${short(d.order_id)} ${d.delay_reason}`);
  const rows = [...Object.entries(json.orders), ['Riders online', json.online_riders ?? 'unknown'], ['Open offers', json.open_offers], ['Late in your kitchen', late.join(', ') || 'none']];
  draw($('#admin .numbers'), rows, () => rows.flatMap(([name, value]) => [el('dt', { textContent: name }), el('dd', { textContent: value })]));
}

let refreshing = false, again = false;
async function refresh() {
  if (refreshing) { again = true; return; }
  refreshing = true;
  const mine = cast;
  const list = (role) => call(role, 'GET', '/api/orders?limit=5', { quiet: true });
  const [customer, restaurant, rider] = await Promise.all([list('customer'), list('restaurant'), list('rider'), drawOffers()]);
  if (mine === cast) {
    if (customer.ok) { drawOrders('customer', customer.json.orders); follow(customer.json.orders.find((o) => !FINISHED.includes(o.status))); }
    if (restaurant.ok) { drawOrders('restaurant', restaurant.json.orders); drawOrders('admin', restaurant.json.orders); mine.kitchenOrders = restaurant.json.orders; }
    if (rider.ok) { drawOrders('rider', rider.json.orders); mine.jobs = rider.json.orders.filter((o) => !FINISHED.includes(o.status)); }
    const lost = [customer, restaurant, rider].every((r) => !r.ok);
    $('#message').textContent = lost ? 'The server is not answering. Trying again.' : 'Connected. Everything below comes from the server.';
    $('#message').classList.toggle('error', lost);
  }
  refreshing = false;
  if (again) { again = false; await refresh(); }
}

// The rider rides to the restaurant, then to the customer. Without a job they wait.
async function ping() {
  if (!cast || !$('#shift').checked) return;
  const job = cast.jobs?.[0];
  if (job) place = moveToward(place, job.status === 'PICKED_UP' ? job.drop : job.pickup, STEP_M);
  await call('rider', 'POST', `/api/riders/${cast.rider.id}/location`, { body: place, quiet: true });
}

async function signIn(role, event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  const isNew = event.submitter.value === 'register';
  const body = isNew ? { ...data, name: data.email.split('@')[0], role, ...cast.near } : data;
  const { ok, json } = await call(role, 'POST', `/api/auth/${isNew ? 'register' : 'login'}`, { body, token: null });
  if (!ok) return;
  if (json.user.role !== role) {
    $(`#${role} .reply`).textContent = `This account is a ${json.user.role}. Use it in that panel.`;
    return;
  }
  use(role, { id: json.user.id, token: json.token, name: data.email });
  if (role === 'rider') place = { ...cast.near };
  if (role === 'customer') follow(null);
  await refresh();
}

function use(role, user) {
  cast[role] = user;
  save();
  const form = el('form', { onsubmit: (event) => signIn(role, event) },
    el('label', {}, 'Email', el('input', { name: 'email', type: 'email', required: true, autocomplete: 'off', value: `${role}@tomato.live` })),
    el('label', {}, 'Password (demo accounts: Tomato@123)', el('input', { name: 'password', type: 'password', required: true, minLength: 8, autocomplete: 'off' })),
    el('div', { className: 'buttons' }, el('button', { type: 'submit', value: 'login', textContent: 'Sign in' }),
      ...(role === 'admin' ? [] : [el('button', { type: 'submit', value: 'register', textContent: 'Create account' })])));
  $(`#${role} .account`).replaceChildren(el('p', { textContent: `Signed in as ${user.name}.` }), el('details', {}, el('summary', { textContent: 'Use another account' }), form));
}

async function placeOrder(event) {
  event.preventDefault();
  const items = MENU.map(([name, price], i) => ({ name, price, qty: Number(event.target.elements[`dish${i}`].value) })).filter((item) => item.qty > 0);
  const { lat, lng } = cast.near;
  // The server checks an empty order too, so it is sent.
  lastOrder = { key: crypto.randomUUID(), body: { restaurant_id: cast.kitchenId, items, drop: { lat: lat + 0.012, lng: lng + 0.008 } } };
  await sendOrder();
}
const sendOrder = () => act('customer', 'POST', '/api/orders', { headers: { 'idempotency-key': lastOrder.key }, body: lastOrder.body });

function buildCustomer() {
  $('.dishes').replaceChildren(...MENU.map(([name, price], i) => el('label', { className: 'dish' }, el('span', { textContent: name }), el('span', { textContent: `Rs ${price}` }),
    el('input', { type: 'number', name: `dish${i}`, min: 0, max: 20, value: i ? 0 : 1, ariaLabel: `How many ${name}` }))));
  $('#menu').addEventListener('submit', placeOrder);
  $('.tries').append(
    button('Send the last order twice', () => lastOrder ? sendOrder() : ($('#customer .reply').textContent = 'Place an order first.')),
    button('Read admin numbers', () => call('customer', 'GET', '/api/ops/metrics')),
    button('Read orders without a token', () => call('customer', 'GET', '/api/orders', { token: null })),
    button('Order minus one roll', () => call('customer', 'POST', '/api/orders', { headers: { 'idempotency-key': crypto.randomUUID() }, body: { restaurant_id: cast.kitchenId, items: [{ name: 'Paneer roll', qty: -1 }] } })),
  );
}

async function newCast() {
  // Away from the coordinates of the brief and of the board, so nobody else's rider is near.
  const near = { lat: 21 + Math.random() * 3, lng: 93 + Math.random() * 2 };
  const { riders: [rider], restaurants: [restaurant], customers: [customer] } = await createActors({ riders: 1, restaurants: 1, customers: 1, rider_capacity: 2, near });
  const { ok, json } = await call('admin', 'POST', '/api/auth/login', { body: { email: 'admin@tomato.live', password: 'Tomato@123' }, token: null });
  if (!ok) throw new Error('The admin could not sign in');
  const named = (actor, name) => ({ ...actor, name });
  return { near, kitchenId: restaurant.id, restaurant, customer: named(customer, 'a new test customer'), rider: named(rider, 'a new test rider'), admin: { id: json.user.id, token: json.token, name: json.user.email } };
}

async function start(fresh) {
  try {
    await health();
    const saved = JSON.parse(sessionStorage.getItem(SAVED));
    const next = !fresh && saved ? saved : await newCast();
    follow(null);
    lastOrder = null;
    cast = { ...next, jobs: [], kitchenOrders: [] };
    place = { ...cast.near };
    for (const role of ['customer', 'rider', 'admin']) use(role, cast[role]);
    $('#panels').hidden = false;
    await ping();
    await refresh();
    await drawNumbers(cast.kitchenOrders);
  } catch (error) {
    $('#message').textContent = `The server did not answer: ${error.message}. Press "Start over with new people" to try again.`;
    $('#message').classList.add('error');
  }
}

const every = (ms, work) => setInterval(() => { if (cast && !document.hidden) work(); }, ms);
buildCustomer();
$('#reset').addEventListener('click', () => start(true));
start(false);
every(2000, refresh);
every(5000, () => drawNumbers(cast.kitchenOrders));
every(1000, drawLive);
setInterval(ping, PING_MS);
