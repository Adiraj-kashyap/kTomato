const NUMBER_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const TENS = { thirty: 30, forty: 40, fifty: 50, sixty: 60 };
const NUMBER = /\d+(?:[.:]\d+)*/g;
const UNKNOWABLE = /\b(refund|compensat|voucher|coupon|discount|guarantee|promise|traffic|weather|rain|accident|breakdown)|\b(half )?an hour\b|\bhalf an\b/i;

// [word, is it true]. "accepted" can be about the restaurant or about a rider.
const CLAIMS = [
  [/\b(deliver(ed)?|arrived|dropped off|handed over|completed)\b/g, ({ reached }) => reached.has('DELIVERED')],
  [/\b(picked (it |your order )?up|collected)\b/g, ({ reached }) => reached.has('PICKED_UP')],
  [/\b(on (the|its|their|his|her) way|out for delivery|in transit|en route)\b/g, ({ order }) => order.status === 'PICKED_UP'],
  [/\bcancell?ed\b/g, ({ order }) => order.status === 'CANCELLED'],
  [/\bready\b/g, ({ reached }) => reached.has('READY')],
  [/\b(prepar(ed|ing)|cook(ed|ing))\b/g, ({ order }) => order.status === 'ACCEPTED'],
  [/\b(accepted|confirmed)\b/g, ({ order, reached }, before) => (/\b(rider|driver|courier)\b/.test(before) ? order.has_rider : reached.has('ACCEPTED'))],
  [/\b(assigned|found (a|your|you a) rider)\b/g, ({ order }) => order.has_rider],
  [/\b(paid|payment (is|was|has been) (received|successful))\b/g, ({ order }) => order.payment_status !== 'PENDING'],
  [/\b(late|delay(ed)?|overdue|behind|longer)\b/g, ({ late }) => late],
  [/\bon (time|schedule|track)\b/g, ({ late }) => !late],
];

// "has not been", "once it is" within four words, or "will be" directly before. A wider window would let
// "No problem, it was delivered" pass as a denial.
const DENIED = /(\b(not|never|no|once|when|until|if)|n['’]t)$/;
const FUTURE = /\b(will|should|to)( (then|soon|also|be|have|been))*$/;
const isHedged = (before) => FUTURE.test(before.trim()) || before.trim().split(/\s+/).slice(-4).some((word) => DENIED.test(word));

function claimsHold(text, context) {
  const clauses = text.toLowerCase().split(/[,;:.!?\n]|\band\b|\bbut\b/);
  return clauses.every((clause) => CLAIMS.every(([words, isTrue]) => [...clause.matchAll(words)].every((match) => {
    const before = clause.slice(0, match.index);
    return isTrue(context, before) !== isHedged(before);
  })));
}

const plain = (number) => (number.includes(':') ? number : String(Number(number)));

function numbersHold(text, facts) {
  const digits = text.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/\b[a-z]+\b/g, (word) => TENS[word] ?? (NUMBER_WORDS.indexOf(word) > 1 ? NUMBER_WORDS.indexOf(word) : word)); // "one" is mostly not a number
  const source = JSON.stringify(facts);
  const known = new Set((source.match(NUMBER) ?? []).map(plain));
  const minutes = [facts.get_delivery_eta.eta_minutes, facts.get_delay_reason.late_by_minutes].filter(Boolean).map(String);
  return [...digits.matchAll(NUMBER)].every(({ 0: number, index }) => {
    const after = digits.slice(index + number.length);
    if (/^[\s-]*(more |extra )?min/.test(after)) return minutes.includes(plain(number));
    if (/^[\s-]*(more |extra )?(h(ou)?rs?\b|sec|day|km|kilomet|met(re|er))/.test(after)) return false; // no tool returns these units
    const half = after.match(/^\s*([ap])\.?m\b/);
    return half ? source.includes(`"${number} ${half[1]}m"`) : known.has(plain(number));
  });
}

// True only if every status word and every number in the text agrees with the facts. It may refuse a true sentence,
// because then the template answers. It reads English only, so text in another script is refused.
export function verifyAnswer(text, facts) {
  if (typeof text !== 'string' || !text.trim() || text.length > 500) return false;
  if (/^\W*(sorry\W+)?(but )?i (do not|don['’]t) know[^.!?]*[.!?]*\s*$/i.test(text)) return false; // true, but the template says more
  if (/[^\p{Script=Latin}\P{L}]/u.test(text) || UNKNOWABLE.test(text)) return false;
  const order = facts.get_order;
  const reached = new Set([order.status, ...facts.get_order_timeline.map(({ event }) => event)]);
  const late = !['ON_TIME', 'CANCELLED'].includes(facts.get_delay_reason.reason);
  // An arrival time without the missing payment would be a promise we cannot keep.
  if (order.payment_status === 'PENDING' && facts.get_delivery_eta.eta_minutes && /\d/.test(text) && !/\b(pay|paid|payment|unpaid)\b/i.test(text)) return false;
  return claimsHold(text, { order, reached, late }) && numbersHold(text, facts);
}
