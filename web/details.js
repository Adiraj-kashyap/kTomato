// The open ticket: the order's own live stream, and a question to support.
import { askSupport, trackUrl } from './api.js';

const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

export function countdown(etaAt, now) {
  const left = Math.max(0, Math.round((Date.parse(etaAt) - now) / 1000));
  return left ? `Arrives in ${Math.floor(left / 60)} min ${left % 60} s` : 'Due now';
}

export function streamLines(message, riderNo, now) {
  if (!message) return ['Opening the live stream.'];
  const { status, rider, eta_at, at } = message;
  if (status === 'DELIVERED' || status === 'CANCELLED') return [`${status === 'DELIVERED' ? 'Delivered' : 'Cancelled'}. The server closed the stream.`];
  const where = rider?.lat != null ? ` is at ${rider.lat.toFixed(4)}, ${rider.lng.toFixed(4)}` : ' has no known position';
  return [
    rider ? `Rider ${riderNo(rider.id)}${where}` : 'No rider yet',
    eta_at ? countdown(eta_at, now) : 'No arrival time yet',
    `Last update ${Math.max(0, Math.round((now - Date.parse(at)) / 1000))} s ago`,
  ];
}

function supportForm(order, customer) {
  const form = make('form', 'ask'), label = make('label', '', 'Ask support about this order');
  const input = Object.assign(make('input', ''), { value: 'Where is my order?', maxLength: 1000, required: true });
  const button = make('button', '', 'Ask'), answer = make('p', 'answer');
  answer.setAttribute('role', 'status');
  label.append(input);
  form.append(label, button, answer);
  let asking = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (asking) return;
    asking = true;
    answer.textContent = 'Support is looking at the order.';
    try {
      const reply = await askSupport(customer, input.value, order.id);
      answer.textContent = `${reply.answer} (${reply.source === 'llm' ? 'worded by the model' : 'from the template'})`;
    } catch (error) {
      answer.textContent = `No answer: ${error.message}. Try again.`;
    }
    asking = false;
  });
  return form;
}

export function openDetails(order, customer, riderNo) {
  const el = make('div', 'details'), lines = make('p', 'stream');
  el.append(lines, supportForm(order, customer));
  const stream = new EventSource(trackUrl(customer, order.id));
  let latest = null, lost = false;
  const update = () => {
    lines.textContent = [...(lost ? ['The stream broke off. Connecting again.'] : []), ...streamLines(latest, riderNo, Date.now())].join('\n');
  };
  stream.onmessage = event => {
    latest = JSON.parse(event.data);
    lost = false;
    if (['DELIVERED', 'CANCELLED'].includes(latest.status)) stream.close(); // or the browser would connect again
    update();
  };
  stream.onerror = () => { lost = true; update(); };
  update();
  return { el, update, close: () => { stream.close(); el.remove(); } };
}
