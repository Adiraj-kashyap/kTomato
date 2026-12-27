// The part of the four-role page that needs no browser, so it can be tested.
export const STEPS = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'];

export function stepMarks(status) {
  if (status === 'CANCELLED') return [{ name: 'CANCELLED', mark: 'now' }];
  const at = STEPS.indexOf(status);
  return STEPS.map((name, i) => ({ name, mark: i < at ? 'done' : i === at ? 'now' : '' }));
}
