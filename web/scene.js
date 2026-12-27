// The paper city in 3D. It reads the board every frame and never changes it.
import {
  BackSide, BoxGeometry, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group, HemisphereLight,
  InstancedMesh, LatheGeometry, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PerspectiveCamera,
  Scene, Shape, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { board, onMap, riderState, threads } from './board.js';
import { SIZE, makeCity, toMap } from './city.js';

const COLOURS = {
  card: new Color('#F4F6F3'), ink: new Color('#17201B'), water: new Color('#A9BCC2'),
  job: new Color('#E5341D'), offered: new Color('#E0A100'), idle: new Color('#6F8791'),
};
// shortcut: at most 64 riders, kitchens or threads are drawn. The demo uses 12 riders.
const MAX = 64;
const PIN_HEIGHT = 12, POST_HEIGHT = 11, GROW_MS = 450, SNAP_MS = 220;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const dummy = new Object3D();
const place = (mesh, i) => { dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); };
const paper = (color = '#ffffff') => new MeshLambertMaterial({ color, flatShading: true });

function buildings(list) {
  const box = new BoxGeometry().translate(0, 0.5, 0);
  const faces = new InstancedMesh(box, paper(COLOURS.card), list.length);
  // Edges are a slightly larger dark box seen from the inside.
  const edges = new InstancedMesh(box, new MeshBasicMaterial({ color: COLOURS.ink, side: BackSide }), list.length);
  list.forEach((b, i) => {
    dummy.rotation.set(0, b.turn, 0);
    dummy.position.set(b.x, 0, b.z);
    dummy.scale.set(b.w, b.h, b.d);
    place(faces, i);
    dummy.position.y = 0.02;
    dummy.scale.set(b.w + 0.22, b.h + 0.1, b.d + 0.22);
    place(edges, i);
  });
  return [faces, edges];
}

// Two sheets of card with the river cut out between them, over a sheet of blue.
function ground(river) {
  const half = SIZE / 2;
  const sheet = side => {
    const shape = new Shape();
    shape.moveTo(-half, side * half);
    for (let x = -half; x <= half; x += 2) shape.lineTo(x, -river(x) + side * 4);
    shape.lineTo(half, side * half);
    return new Mesh(
      new ExtrudeGeometry(shape, { depth: 2, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -2, 0),
      paper('#E3E8E1'),
    );
  };
  const water = new Mesh(new BoxGeometry(SIZE, 0.6, SIZE).translate(0, -2.3, 0), paper(COLOURS.water));
  return [sheet(1), sheet(-1), water];
}

function markers(points, sides) {
  const profile = points.map(([r, y]) => new Vector2(r, y));
  const mesh = new InstancedMesh(new LatheGeometry(profile, sides), paper(), MAX);
  for (let i = 0; i < MAX; i++) mesh.setColorAt(i, COLOURS.ink); // creates the colour buffer before first use
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

// Riders glide from one ping to the next over the time the last gap took.
function glide(pins, now) {
  for (const id of pins.keys()) if (!board.riders.has(id)) pins.delete(id);
  for (const rider of onMap(board.riders)) {
    const to = toMap(rider);
    let pin = pins.get(rider.id);
    if (!pin) pins.set(rider.id, pin = { from: to, to, x: to.x, z: to.z, start: now, span: 1 });
    if (to.x !== pin.to.x || to.z !== pin.to.z) {
      Object.assign(pin, { from: { x: pin.x, z: pin.z }, to, span: Math.min(6000, Math.max(300, now - pin.start)), start: now });
    }
    const t = reduced.matches ? 1 : Math.min(1, (now - pin.start) / pin.span);
    pin.x = pin.from.x + (pin.to.x - pin.from.x) * t;
    pin.z = pin.from.z + (pin.to.z - pin.from.z) * t;
    pin.moving = t < 1;
  }
}

function drawRiders(mesh, pins, wall) {
  let i = 0;
  for (const [id, pin] of pins) {
    if (i === MAX) break;
    const dx = pin.to.x - pin.from.x, dz = pin.to.z - pin.from.z, length = Math.hypot(dx, dz);
    const lean = pin.moving && length ? 0.22 / length : 0;
    dummy.rotation.set(dz * lean, 0, -dx * lean);
    dummy.position.set(pin.x, 0, pin.z);
    dummy.scale.setScalar(1);
    place(mesh, i);
    mesh.setColorAt(i++, COLOURS[riderState(board, id, wall)]);
  }
  finish(mesh, i);
}

function finish(mesh, count) {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// Ink posts are kitchens. Smaller red posts are the doors riders are heading to.
function drawPosts(mesh, live) {
  const posts = [
    ...onMap(board.kitchens).map(k => ({ at: k, size: 1, colour: COLOURS.ink })),
    ...live.filter(t => t.collected).map(t => ({ at: t.from, size: 0.6, colour: COLOURS.job })),
  ].slice(0, MAX);
  dummy.rotation.set(0, Math.PI / 4, 0);
  posts.forEach(({ at, size, colour }, i) => {
    const { x, z } = toMap(at);
    dummy.position.set(x, 0, z);
    dummy.scale.setScalar(size);
    place(mesh, i);
    mesh.setColorAt(i, colour);
  });
  finish(mesh, posts.length);
}

// A new thread reaches for its rider. A thread that is gone from the board snaps back, then is dropped.
function drawThreads(mesh, strung, live, pins, elapsed) {
  const wanted = new Set(live.map(t => t.id));
  for (const t of live) strung.set(t.id, { reach: 0, ...strung.get(t.id), ...t });
  let i = 0;
  for (const [id, t] of strung) {
    const pin = pins.get(t.riderId);
    const step = reduced.matches ? 1 : elapsed / (wanted.has(id) ? GROW_MS : SNAP_MS);
    t.reach = wanted.has(id) ? Math.min(1, t.reach + step) : t.reach - step;
    if (t.reach <= 0 || !pin) { strung.delete(id); continue; }
    if (i === MAX) continue;
    const { x, z } = toMap(t.from), y = POST_HEIGHT * (t.collected ? 0.6 : 1);
    const end = new Vector3(x + (pin.x - x) * t.reach, y + (PIN_HEIGHT - 1 - y) * t.reach, z + (pin.z - z) * t.reach);
    dummy.position.set(x, y, z);
    dummy.scale.set(1, 1, Math.max(0.01, dummy.position.distanceTo(end)));
    dummy.lookAt(end);
    place(mesh, i);
    mesh.setColorAt(i++, COLOURS[t.kind]);
  }
  finish(mesh, i);
}

// Numbers are HTML, so they stay sharp and match the tickets.
function labeller(el, camera) {
  const layer = el.appendChild(document.createElement('div'));
  layer.className = 'labels';
  layer.ariaHidden = 'true';
  const spans = [], point = new Vector3();
  return (pins, width, height) => {
    const items = [
      ...onMap(board.kitchens).map(k => ({ text: `K${k.no}`, ...toMap(k), y: POST_HEIGHT + 2 })),
      ...[...pins].map(([id, pin]) => ({ text: board.riders.get(id).no, x: pin.x, z: pin.z, y: PIN_HEIGHT + 2 })),
    ];
    while (spans.length < items.length) spans.push(layer.appendChild(document.createElement('span')));
    spans.forEach((span, i) => {
      const item = items[i];
      span.hidden = !item;
      if (!item) return;
      if (span.textContent !== String(item.text)) span.textContent = item.text;
      point.set(item.x, item.y, item.z).project(camera);
      span.style.transform = `translate(${(point.x + 1) / 2 * width}px, ${(1 - point.y) / 2 * height}px) translate(-50%, -100%)`;
    });
  };
}

function orbit(camera, canvas, wake) {
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enablePan: false, minDistance: 90, maxDistance: 330, minPolarAngle: 0.3, maxPolarAngle: 1.15 });
  controls.target.set(0, 0, 6); // the near edge looks bigger, so centre a little in front
  controls.update();
  controls.addEventListener('change', wake);
  canvas.style.touchAction = 'pan-y'; // a vertical swipe still scrolls the page on a phone
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'City map in 3D. Arrow keys turn it, plus and minus zoom. The ticket and rider lists hold the same facts.');
  const keys = {
    ArrowLeft: () => controls.rotateLeft(0.12), ArrowRight: () => controls.rotateLeft(-0.12),
    ArrowUp: () => controls.rotateUp(0.08), ArrowDown: () => controls.rotateUp(-0.08),
    '+': () => controls.dollyIn(0.9), '=': () => controls.dollyIn(0.9), '-': () => controls.dollyOut(0.9),
  };
  canvas.addEventListener('keydown', event => {
    if (!keys[event.key] || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    keys[event.key]();
  });
}

function fit(el, renderer, camera, wake) {
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = el;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    // Keep the whole city in view on a narrow screen by widening the vertical angle.
    camera.fov = Math.min(60, 26 * Math.max(1, 1.25 / camera.aspect));
    camera.updateProjectionMatrix();
    wake();
  };
  new ResizeObserver(resize).observe(el);
  resize();
}

// Returns a function that draws the board again. Between calls the scene draws only while something moves.
export function mount(el) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true }); // throws without WebGL
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  el.append(renderer.domElement);
  const scene = new Scene(), camera = new PerspectiveCamera(26, 1, 10, 900), city = makeCity();
  camera.position.set(76, 180, 190);
  const sun = new DirectionalLight('#ffffff', 1.9);
  sun.position.set(-60, 120, 50);
  const pinMesh = markers([[0, 0], [0.22, 0.4], [0.22, 8.6], [1.3, 9.2], [1.7, 10.4], [1.2, 11.6], [0, 12]], 9);
  const postMesh = markers([[0, 0], [0.3, 0.1], [0.3, 8], [2, 8], [2, 11], [0, 11]], 4);
  const threadMesh = new InstancedMesh(new CylinderGeometry(0.28, 0.28, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5), new MeshBasicMaterial(), MAX);
  threadMesh.count = 0;
  threadMesh.frustumCulled = false;
  threadMesh.setColorAt(0, COLOURS.job);
  scene.add(new HemisphereLight('#ffffff', '#9fb0a8', 1.9), sun,
    new Group().add(...ground(city.river), ...buildings(city.buildings)), pinMesh, postMesh, threadMesh);

  const pins = new Map(), strung = new Map(), label = labeller(el, camera);
  let last = 0, frame = 0;
  const wake = () => { frame ||= requestAnimationFrame(draw); };
  function draw(now) {
    frame = 0;
    const wall = Date.now(), live = threads(board, wall);
    glide(pins, now);
    drawRiders(pinMesh, pins, wall);
    drawPosts(postMesh, live);
    drawThreads(threadMesh, strung, live, pins, Math.min(50, now - last)); // after a rest the gap is long, and a thread must still reach
    last = now;
    renderer.render(scene, camera);
    label(pins, el.clientWidth, el.clientHeight);
    if ([...pins.values()].some(pin => pin.moving) || [...strung.values()].some(t => t.reach < 1)) wake();
  }
  orbit(camera, renderer.domElement, wake);
  fit(el, renderer, camera, wake);
  return wake;
}
