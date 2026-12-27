// Every call the page makes to the server. Paths and bodies follow docs/CONTRACT.md.

async function request(method, path, { token, body, headers, signal, keepalive, timeout = 15_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  const res = await fetch(path, {
    method,
    keepalive,
    headers: {
      ...(body && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body && JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
  });
  // A sleeping host answers with an HTML page, so a body that is not JSON counts as a failure.
  const json = await res.json().catch(() => null);
  if (res.ok && json) return json;
  throw Object.assign(new Error(json?.error?.message ?? 'The server did not answer with JSON'), {
    status: res.status,
    code: json?.error?.code,
  });
}

// The free host needs up to a minute to wake.
export const health = () => request('GET', '/healthz', { timeout: 70_000 });

export const createActors = (body, signal) => request('POST', '/api/eval/actors', { body, signal });

export const createOrder = (customer, key, body, signal) =>
  request('POST', '/api/orders', { token: customer.token, headers: { 'idempotency-key': key }, body, signal });

export const getOrder = (actor, orderId, signal) =>
  request('GET', `/api/orders/${orderId}`, { token: actor.token, signal });

export const setStatus = (actor, orderId, status, signal) =>
  request('POST', `/api/orders/${orderId}/status`, { token: actor.token, body: { status }, signal });

// keepalive lets the request finish when the tab is already closing.
export const leaveStatus = (actor, orderId, status) =>
  request('POST', `/api/orders/${orderId}/status`, { token: actor.token, body: { status }, keepalive: true });

export const payDemo = (customer, orderId, signal) =>
  request('POST', '/api/demo/pay', { token: customer.token, body: { order_id: orderId }, signal });

export const askSupport = (customer, question, orderId) =>
  request('POST', '/api/support/ask', { token: customer.token, body: { question, order_id: orderId } });

// EventSource cannot send headers, so the token goes in the address.
export const trackUrl = (customer, orderId) => `/api/orders/${orderId}/track?token=${encodeURIComponent(customer.token)}`;

export const sendLocation = (rider, { lat, lng }, signal) =>
  request('POST', `/api/riders/${rider.id}/location`, { token: rider.token, body: { lat, lng }, signal });

export const getOffers = (rider, signal) =>
  request('GET', `/api/riders/${rider.id}/offers`, { token: rider.token, signal });

export const acceptOffer = (rider, offerId, signal) =>
  request('POST', `/api/riders/${rider.id}/offers/${offerId}/accept`, { token: rider.token, signal });
