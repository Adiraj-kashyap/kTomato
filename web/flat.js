// The same data as a flat SVG, for browsers without WebGL.
import { board, onMap, riderState, threads } from './board.js';
import { SIZE, makeCity, toMap } from './city.js';

const svg = (tag, attrs, text = '') => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.textContent = text;
  return node;
};

function marker(shape, cls, person, name) {
  const { x, z } = toMap(person);
  const group = svg('g', { class: cls, transform: `translate(${x} ${z})` });
  group.append(shape, svg('text', { y: -3 }, name));
  return group;
}

// Returns a function that draws the board again.
export function mount(el) {
  const half = SIZE / 2, { buildings, river } = makeCity();
  const root = svg('svg', { class: 'flat', viewBox: `${-half} ${-half} ${SIZE} ${SIZE}`, role: 'img', 'aria-label': 'Flat map of kitchens and riders. The ticket and rider lists hold the same facts.' });
  const bank = side => Array.from({ length: SIZE / 2 + 1 }, (_, i) => `${i * 2 - half} ${river(i * 2 - half) + side * 4}`);
  const live = svg('g', {});
  root.append(
    svg('rect', { class: 'slab', x: -half, y: -half, width: SIZE, height: SIZE }),
    svg('path', { class: 'river', d: `M${[...bank(-1), ...bank(1).reverse()].join('L')}Z` }),
    ...buildings.map(b => svg('rect', {
      class: 'building', x: -b.w / 2, y: -b.d / 2, width: b.w, height: b.d,
      transform: `translate(${b.x} ${b.z}) rotate(${-b.turn * 180 / Math.PI})`,
    })),
    live,
  );
  el.append(root);

  const draw = () => {
    const now = Date.now();
    live.replaceChildren(
      ...threads(board, now).flatMap(t => {
        const a = toMap(t.from), b = toMap(board.riders.get(t.riderId));
        return [
          svg('line', { class: t.kind, x1: a.x, y1: a.z, x2: b.x, y2: b.z }),
          ...(t.collected ? [svg('rect', { class: 'door', x: a.x - 1, y: a.z - 1, width: 2, height: 2 })] : []),
        ];
      }),
      ...onMap(board.kitchens).map(k => marker(svg('rect', { x: -1.8, y: -1.8, width: 3.6, height: 3.6 }), 'kitchen', k, `K${k.no}`)),
      ...onMap(board.riders).map(r => marker(svg('circle', { r: 1.8 }), riderState(board, r.id, now), r, r.no)),
    );
  };
  draw();
  return draw;
}
