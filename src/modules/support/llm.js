const URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_FAILURES = 3;
const PAUSE_MS = 60_000;

// Returns chat({ messages, tools, signal }) => the model's message, or it throws. The caller owns the time limit,
// because one answer may need two calls. There are no retries: the template is ready at once.
export function createChat({ openrouterKey, openrouterModels }, { url = URL, now = Date.now } = {}) {
  if (!openrouterKey) return async () => { throw new Error('no model is configured'); };
  let failures = 0;
  let closedUntil = 0;

  async function request({ signal, ...body }) {
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { authorization: `Bearer ${openrouterKey}`, 'content-type': 'application/json' },
      // OpenRouter itself tries the next model of the list when one fails.
      body: JSON.stringify({ models: openrouterModels, temperature: 0, max_tokens: 500, reasoning: { enabled: false }, ...body }),
    });
    if (!res.ok) throw new Error(`model answered ${res.status}`);
    const message = (await res.json()).choices?.[0]?.message;
    if (!message) throw new Error('model sent no message');
    return message;
  }

  return async function chat(input) {
    if (now() < closedUntil) throw new Error('model is paused after failures');
    if (failures >= MAX_FAILURES) closedUntil = now() + PAUSE_MS; // the pause is over: let one call through, not all of them
    try {
      const message = await request(input);
      failures = 0;
      closedUntil = 0;
      return message;
    } catch (err) {
      failures += 1;
      if (failures >= MAX_FAILURES) closedUntil = now() + PAUSE_MS;
      throw err;
    }
  };
}
