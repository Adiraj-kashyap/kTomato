// A paper city built from a seed. Both maps draw it. One unit is 20 metres.

// A new place per visit, far from the coordinates in the brief: the riders of a visitor must not get the orders of a judge.
export const CENTRE = { lat: 26 + Math.random(), lng: 91 + Math.random() };
export const SIZE = 120;

const METRES_PER_DEGREE = 111_320;

// x is east, z is south, as the 3D scene expects.
export function toMap({ lat, lng }) {
  return {
    x: (lng - CENTRE.lng) * METRES_PER_DEGREE * Math.cos(CENTRE.lat * Math.PI / 180) / 20,
    z: (CENTRE.lat - lat) * METRES_PER_DEGREE / 20,
  };
}

// mulberry32: Math.random cannot be seeded.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(random) {
  const grid = Array.from({ length: 1024 }, random);
  const at = (x, y) => grid[(x & 31) + (y & 31) * 32];
  const ease = t => t * t * (3 - 2 * t);
  const mix = (a, b, t) => a + (b - a) * t;
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = ease(x - i), v = ease(y - j);
    return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
  };
}

export function makeCity(seed = Math.random() * 2 ** 32) {
  const random = seeded(seed), noise = valueNoise(random);
  const phase = random() * 6.28, shift = random() * 30 - 15;
  const river = x => shift + 13 * Math.sin(x / 24 + phase) + 4 * Math.sin(x / 9 + phase * 2);
  const buildings = [];
  const edge = SIZE / 2 - 3;
  for (let i = -55; i <= 55; i += 10) for (let j = -55; j <= 55; j += 10) {
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      const gx = i + dx, gz = j + dz;
      const x = gx + 3 * Math.sin(gz / 25 + phase), z = gz + 3 * Math.sin(gx / 30 + phase);
      if (Math.abs(x) > edge || Math.abs(z) > edge || Math.abs(z - river(x)) < 7) continue;
      const size = noise(x / 3 + 40, z / 3 + 40);
      if (size < 0.18) continue; // an empty lot
      buildings.push({
        x, z,
        w: 2.4 + 1.3 * size,
        d: 2.4 + 1.3 * noise(x / 3 + 80, z / 3),
        h: 0.8 + 8 * noise(x / 18, z / 18) ** 2 + 1.6 * random(),
        turn: 3 / 25 * Math.cos(gz / 25 + phase),
      });
    }
  }
  return { buildings, river };
}
