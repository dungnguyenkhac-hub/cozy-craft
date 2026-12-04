// Authoring tool: generates complete order JSON files (contours, fold panels, authoritative 3D targets,
// guaranteed nest solution) into src/data/orders. Run: npm run gen:orders
// Uses the same geometry / hinge math modules as the runtime so authored targets match the game.
import * as THREE from 'three';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { circle, nestShape, posePolygon, polygonsOverlap, insideRect, bbox, round3, signedArea } from '../src/core/geom.ts';
import { foldedPoint, MM } from '../src/core/foldMath.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'orders');
const KRAFT = '#C9A36B';
const THIN = '#D8B98A';
const WOOD = '#C08A55';
const r6 = (v) => Math.round(v * 1e6) / 1e6;

const rect = (w, h, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const T = (posMm, quat = [0, 0, 0, 1]) => ({ position: posMm.map((v) => r6(v * MM)), quaternion: quat.map(r6), scale: [1, 1, 1] });
function basisQuat(u, v) {
  const U = new THREE.Vector3(...u).normalize();
  const V = new THREE.Vector3(...v).normalize();
  const N = new THREE.Vector3().crossVectors(U, V);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, V, N));
  return [q.x, q.y, q.z, q.w];
}
const place = (O, u, v) => T(O, basisQuat(u, v));
function eulerQuat(x, y, z) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...[x, y, z].map(THREE.MathUtils.degToRad)));
  return [q.x, q.y, q.z, q.w];
}
const pts = (arr) => arr.map((p) => p.map(r6));
const mm3 = (arr) => arr.map((p) => p.map((v) => r6(v * MM)));

function part(id, shapeId, label, contour, group, target, extra = {}) {
  const c = contour.map(([x, y]) => [round3(x), round3(y)]);
  if (signedArea(c) <= 0) throw new Error(`${id}: contour must be CCW`);
  return { id, shapeId, label, material: 'cardboard', color: KRAFT, contour: c, holes: [], thickness: 2, group, nested: true, target, ...extra };
}
function stick(id, label, lengthMm, radius, group, target) {
  return {
    id, shapeId: `stick_${lengthMm}`, label, material: 'wood', color: WOOD, contour: circle(radius, 12), holes: [],
    thickness: lengthMm, group, nested: false, stick: { radius, length: lengthMm }, target,
  };
}

function crossNet(h, f) {
  const contour = [[-h, -h - f], [h, -h - f], [h, -h], [h + f, -h], [h + f, h], [h, h], [h, h + f], [-h, h + f], [-h, h], [-h - f, h], [-h - f, -h], [-h, -h]];
  const panels = [
    { id: 'base', polygon: [[-h, -h], [h, -h], [h, h], [-h, h]], parent: null },
    { id: 'front', polygon: [[-h, -h - f], [h, -h - f], [h, -h], [-h, -h]], parent: 'base', hinge: { a: [-h, -h], b: [h, -h] }, angleDeg: 90 },
    { id: 'right', polygon: [[h, -h], [h + f, -h], [h + f, h], [h, h]], parent: 'base', hinge: { a: [h, -h], b: [h, h] }, angleDeg: 90 },
    { id: 'back', polygon: [[-h, h], [h, h], [h, h + f], [-h, h + f]], parent: 'base', hinge: { a: [h, h], b: [-h, h] }, angleDeg: 90 },
    { id: 'left', polygon: [[-h - f, -h], [-h, -h], [-h, h], [-h - f, h]], parent: 'base', hinge: { a: [-h, h], b: [-h, -h] }, angleDeg: 90 },
  ];
  return { contour, fold: { mode: 'sequential', panels } };
}

/** Shelf packer producing the authored guaranteed nest solution. Throws if it does not fit. */
function shelfPack(parts, sheet, margin = 5, spacing = 4) {
  const items = parts.map((p) => {
    const b = bbox(nestShape(p.contour).outline);
    const rot = b.w >= b.h ? 0 : 90; // lay landscape: smaller height per row
    const w = rot ? b.h : b.w, h = rot ? b.w : b.h;
    return { p, rot, w, h };
  });
  items.sort((a, b) => b.h - a.h || b.w - a.w);
  let x = margin, y = margin, rowH = 0;
  const out = [];
  for (const it of items) {
    if (x + it.w > sheet.width - margin) { x = margin; y += rowH + spacing; rowH = 0; }
    if (y + it.h > sheet.height - margin || x + it.w > sheet.width - margin) throw new Error(`nest: ${it.p.id} (${it.w}x${it.h}) does not fit ${sheet.id} at ${x},${y}`);
    out.push({ partId: it.p.id, sheetId: sheet.id, x: round3(x), y: round3(y), rotationDeg: it.rot });
    x += it.w + spacing;
    rowH = Math.max(rowH, it.h);
  }
  // verify with real polygon tests
  const polys = out.map((pl) => posePolygon(nestShape(parts.find((p) => p.id === pl.partId).contour).outline, pl.x, pl.y, pl.rotationDeg));
  polys.forEach((a, i) => {
    if (!insideRect(a, sheet.width, sheet.height)) throw new Error(`nest: ${out[i].partId} outside`);
    polys.forEach((b, j) => { if (j > i && polygonsOverlap(a, b)) throw new Error(`nest overlap ${out[i].partId}/${out[j].partId}`); });
  });
  return out;
}

const steps = [];
let sid = 0;
const step = (type, title, extra) => ({ id: `s${String(++sid).padStart(2, '0')}_${type}`, type, title, ...extra });

// ---------------------------------------------------------------- Order 01: Gift box
function giftBox() {
  sid = 0;
  const box = crossNet(30, 40);
  const lid = crossNet(32, 12);
  const parts = [
    part('box_net', 'box_net', 'Box body', box.contour, 'box', T([0, 0, 0], eulerQuat(-90, 0, 0)), { fold: box.fold, anchor: true }),
    part('lid_net', 'lid_net', 'Lid', lid.contour, 'lid', T([0, 0, 0], eulerQuat(90, 0, 0)), { fold: lid.fold, anchor: true }),
  ];
  const sheets = [{ id: 'S1', label: 'Cardboard A', width: 260, height: 170, material: 'cardboard' }];
  const nestSolution = shelfPack(parts, sheets[0]);
  const corner = (x, z) => ({ id: `seam_${x > 0 ? 'r' : 'l'}${z > 0 ? 'f' : 'b'}`, points: mm3([[x, 4, z], [x, 38, z]]) });
  return {
    schemaVersion: 1, orderId: 'gift_box_01', productId: 'gift_box', title: 'Pastel Gift Box', index: 1,
    customer: { name: 'Mia', request: 'A little pastel-pink gift box with a golden star on the lid, please!', avatar: { skin: '#F2C9A5', hair: '#5A3A2E', shirt: '#9DB8E8', hairStyle: 'bun' } },
    rewardCoins: 60, nestGap: 0, sheets,
    extras: [{ id: 'x_sticker', kind: 'paper', label: 'Star sticker', color: '#F5C542' }],
    parts,
    groups: [
      { id: 'box', label: 'Box', transform: T([0, 0, 0]) },
      { id: 'lid', label: 'Lid', transform: T([0, 42, 0]) },
    ],
    nestSolution,
    steps: [
      step('nest', 'Arrange the box nets', { sheetIds: ['S1'], partIds: ['box_net', 'lid_net'] }),
      step('cut', 'Cut out the nets', { sheetIds: ['S1'], partIds: ['box_net', 'lid_net'] }),
      step('fold', 'Fold up the walls', { partIds: ['box_net', 'lid_net'] }),
      step('glue', 'Glue the corners', { view: 'g:box', paths: [corner(30, 30), corner(-30, 30), corner(-30, -30), corner(30, -30)] }),
      step('paint', 'Paint the box pink', { view: 'g:box', zoneIds: ['box_pink'] }),
      step('decal', 'Stick the star on the lid', { view: 'g:lid', decalIds: ['star'] }),
      step('assemble', 'Put the lid on', { style: 'assemble', containers: ['product'], anchors: ['g:box'], items: [{ ref: 'g:lid', deps: [] }] }),
    ],
    decorationZones: [{ id: 'box_pink', label: 'Box walls', partIds: ['box_net'], color: '#F3B6C8', method: 'brush' }],
    skins: [],
    decals: [{ id: 'star', label: 'Star', partId: 'lid_net', panelId: 'base', face: 'back', center: [0, 0], size: 36, icon: 'star', color: '#F5C542' }],
    reveal: { gesture: 'lid', spinGroups: [], wheelGroups: [], wheelRadius: 0 },
    palette: ['#F3B6C8', '#A8D8C8', '#9DB8E8', '#F5C542'],
  };
}

// ---------------------------------------------------------------- Order 02: Toy car
function toyCar() {
  sid = 0;
  const profile = [[0, 0], [120, 0], [120, 18], [84, 44], [0, 44]];
  const axleHoles = () => [
    { id: 'axle_r', kind: 'punch', contour: circle(2.4, 12, 24, 8) },
    { id: 'axle_f', kind: 'punch', contour: circle(2.4, 12, 96, 8) },
  ];
  const S = Math.hypot(36, 26);
  const alpha = THREE.MathUtils.radToDeg(Math.atan2(36, 26));
  const frontFold = {
    mode: 'sequential',
    panels: [
      { id: 'nose', polygon: rect(60, 18), parent: null },
      { id: 'slope', polygon: rect(60, S, 0, 18), parent: 'nose', hinge: { a: [0, 18], b: [60, 18] }, angleDeg: r6(alpha) },
    ],
  };
  const parts = [
    part('bottom', 'car_bottom', 'Bottom', rect(116, 60), 'body', place([2, 2, -30], [1, 0, 0], [0, 0, 1]), { anchor: true }),
    part('rear', 'car_rear', 'Rear', rect(60, 40), 'body', place([2, 2, -30], [0, 0, 1], [0, 1, 0])),
    part('front', 'car_front', 'Sloping front', rect(60, 18 + S), 'body', place([120, 0, -30], [0, 0, 1], [0, 1, 0]), { fold: frontFold }),
    part('roof', 'car_roof', 'Roof', rect(82, 60), 'body', place([2, 44, -30], [1, 0, 0], [0, 0, 1])),
    part('side_l', 'car_side_l', 'Left side', profile, 'body', place([0, 0, 30], [1, 0, 0], [0, 1, 0]), { holes: axleHoles() }),
    part('side_r', 'car_side_r', 'Right side', profile, 'body', place([0, 0, -32], [1, 0, 0], [0, 1, 0]), { holes: axleHoles() }),
  ];
  const wheelPos = { wheel_1: [96, 16, 33], wheel_2: [96, 16, -37], wheel_3: [24, 16, 33], wheel_4: [24, 16, -37] };
  const discs = [];
  for (const g of Object.keys(wheelPos)) {
    for (const [k, z] of [['a', 0], ['b', 2]]) {
      discs.push(part(`${g}${k}`, 'wheel_disc', `Wheel disc ${g.slice(-1)}${k.toUpperCase()}`, circle(16, 36), g, T([0, 0, z]), {
        holes: [{ id: 'hub', kind: 'punch', contour: circle(2.4, 12) }], anchor: k === 'a',
      }));
    }
  }
  const sticks = [
    stick('axle_f', 'Front axle', 76, 2, 'root', T([96, 16, -38])),
    stick('axle_r', 'Rear axle', 76, 2, 'root', T([24, 16, -38])),
  ];
  const sheets = [
    { id: 'S1', label: 'Body sheet', width: 280, height: 170, material: 'cardboard' },
    { id: 'S2', label: 'Wheel sheet', width: 150, height: 82, material: 'cardboard' },
  ];
  const nestSolution = [...shelfPack(parts, sheets[0]), ...shelfPack(discs, sheets[1])];
  const body = parts.map((p) => p.id);
  return {
    schemaVersion: 1, orderId: 'toy_car_02', productId: 'toy_car', title: 'Cream Toy Car', index: 2,
    customer: { name: 'Theo', request: 'A cream toy car with a red racing stripe — and wheels that really roll!', avatar: { skin: '#C98E6A', hair: '#2B2420', shirt: '#E2734E', hairStyle: 'cap' } },
    rewardCoins: 100, nestGap: 0, sheets,
    extras: [
      { id: 'x_paper_red', kind: 'paper', label: 'Red stripe paper', color: '#D2473D' },
      { id: 'x_axle_f', kind: 'wood', label: 'Wooden axle', color: WOOD },
      { id: 'x_axle_r', kind: 'wood', label: 'Wooden axle', color: WOOD },
    ],
    parts: [...parts, ...discs, ...sticks],
    groups: [
      { id: 'body', label: 'Body', transform: T([0, 8, 0]) },
      ...Object.entries(wheelPos).map(([id, p]) => ({ id, label: `Wheel ${id.slice(-1)}`, transform: T(p), spin: { axis: [0, 0, 1], kind: 'wheel' } })),
      { id: 'root', label: 'Axles', transform: T([0, 0, 0]), inline: true },
    ],
    nestSolution,
    steps: [
      step('nest', 'Arrange the body panels', { sheetIds: ['S1'], partIds: body }),
      step('cut', 'Cut the body panels', { sheetIds: ['S1'], partIds: body }),
      step('nest', 'Arrange the wheel discs', { sheetIds: ['S2'], partIds: discs.map((d) => d.id) }),
      step('cut', 'Cut the wheel discs', { sheetIds: ['S2'], partIds: discs.map((d) => d.id) }),
      step('punch', 'Punch the axle holes', { partIds: ['side_l', 'side_r', ...discs.map((d) => d.id)] }),
      step('fold', 'Fold the sloping front', { partIds: ['front'] }),
      step('assemble', 'Build the car body', {
        style: 'assemble', containers: ['body'], anchors: ['p:bottom'],
        items: [
          { ref: 'p:rear', deps: [] }, { ref: 'p:front', deps: [] }, { ref: 'p:roof', deps: ['p:rear', 'p:front'] },
          { ref: 'p:side_l', deps: ['p:roof'] }, { ref: 'p:side_r', deps: ['p:roof'] },
        ],
      }),
      step('glue', 'Glue the body seams', {
        view: 'g:body',
        paths: [
          { id: 'roof_l', points: mm3([[4, 44, 32], [82, 44, 32]]) },
          { id: 'slope_l', points: mm3([[118, 19, 32], [86, 43, 32]]) },
          { id: 'roof_r', points: mm3([[4, 44, -32], [82, 44, -32]]) },
          { id: 'slope_r', points: mm3([[118, 19, -32], [86, 43, -32]]) },
        ],
      }),
      step('assemble', 'Stack the wheel discs', {
        style: 'stack', containers: ['wheel_1', 'wheel_2', 'wheel_3', 'wheel_4'], anchors: ['p:wheel_1a', 'p:wheel_2a', 'p:wheel_3a', 'p:wheel_4a'],
        items: ['wheel_1b', 'wheel_2b', 'wheel_3b', 'wheel_4b'].map((id) => ({ ref: `p:${id}`, deps: [] })),
      }),
      step('paint', 'Paint the body cream', { view: 'g:body', zoneIds: ['body_cream'] }),
      step('skin', 'Apply the racing stripes', { view: 'g:body', skinIds: ['stripe_l', 'stripe_r'] }),
      step('assemble', 'Fit axles and wheels', {
        style: 'assemble', containers: ['product'], anchors: ['g:body'],
        items: [
          { ref: 'p:axle_f', deps: [] }, { ref: 'p:axle_r', deps: [] },
          { ref: 'g:wheel_1', deps: ['p:axle_f'] }, { ref: 'g:wheel_2', deps: ['p:axle_f'] },
          { ref: 'g:wheel_3', deps: ['p:axle_r'] }, { ref: 'g:wheel_4', deps: ['p:axle_r'] },
        ],
      }),
    ],
    decorationZones: [{ id: 'body_cream', label: 'Body', partIds: ['side_l', 'side_r', 'roof', 'front', 'rear'], color: '#F1E3C4', method: 'brush' }],
    skins: [
      { id: 'stripe_l', label: 'Left stripe', partId: 'side_l', face: 'front', rect: [4, 20, 96, 8], color: '#D2473D', pattern: 'stripes', patternColor: '#F6EBD8' },
      { id: 'stripe_r', label: 'Right stripe', partId: 'side_r', face: 'back', rect: [4, 20, 96, 8], color: '#D2473D', pattern: 'stripes', patternColor: '#F6EBD8' },
    ],
    decals: [],
    reveal: { gesture: 'roll', spinGroups: [], wheelGroups: ['wheel_1', 'wheel_2', 'wheel_3', 'wheel_4'], wheelRadius: 0.016 },
    palette: ['#F1E3C4', '#D2473D', '#7FA7D9', '#8CC084'],
  };
}

// ---------------------------------------------------------------- Order 03: Rescue helicopter
function helicopter() {
  sid = 0;
  const Q = [[0, 0], [84, 0], [60, 48], [0, 48]];
  const sideWindow = () => [{ id: 'window', kind: 'window', contour: [[30, 20], [52, 20], [46, 36], [30, 36]] }];
  const W = Math.hypot(24, 48);
  const vWs = [-24 / W, 48 / W, 0];
  const cabin = [
    part('floor', 'heli_floor', 'Cabin floor', rect(80, 46), 'cabin', place([2, 2, -23], [1, 0, 0], [0, 0, 1]), { anchor: true }),
    part('rear', 'heli_rear', 'Cabin rear', rect(46, 44), 'cabin', place([2, 2, -23], [0, 0, 1], [0, 1, 0])),
    part('windshield', 'heli_windshield', 'Windshield frame', rect(46, W), 'cabin', place([84, 0, -23], [0, 0, 1], vWs), {
      holes: [{ id: 'window', kind: 'window', contour: rect(32, W - 16, 7, 8) }],
    }),
    part('roof', 'heli_roof', 'Cabin roof', rect(58, 46), 'cabin', place([2, 48, -23], [1, 0, 0], [0, 0, 1])),
    part('side_l', 'heli_side_l', 'Cabin left', Q, 'cabin', place([0, 0, 23], [1, 0, 0], [0, 1, 0]), { holes: sideWindow() }),
    part('side_r', 'heli_side_r', 'Cabin right', Q, 'cabin', place([0, 0, -25], [1, 0, 0], [0, 1, 0]), { holes: sideWindow() }),
  ];
  const tail = [
    part('boom_b', 'boom_tb', 'Boom bottom', rect(90, 10), 'tail', place([-90, -5, -5], [1, 0, 0], [0, 0, 1]), { anchor: true }),
    part('boom_l', 'boom_side', 'Boom left', rect(90, 14), 'tail', place([-90, -7, 5], [1, 0, 0], [0, 1, 0])),
    part('boom_r', 'boom_side', 'Boom right', rect(90, 14), 'tail', place([-90, -7, -7], [1, 0, 0], [0, 1, 0])),
    part('boom_t', 'boom_tb', 'Boom top', rect(90, 10), 'tail', place([-90, 7, -5], [1, 0, 0], [0, 0, 1])),
    part('fin', 'tail_fin', 'Tail fin', [[0, 0], [26, 0], [10, 30], [0, 30]], 'tail', place([-90, 7, -1], [1, 0, 0], [0, 1, 0])),
    part('stab', 'tail_stab', 'Stabilizer', [[0, -26], [12, -26], [18, -8], [18, 8], [12, 26], [0, 26]], 'tail', place([-88, -7, 0], [1, 0, 0], [0, 0, 1])),
  ];
  // rotor: hub discs + 4 blades in rotor-group space (hub centre at origin)
  const hubHole = () => [{ id: 'hub', kind: 'punch', contour: circle(2.2, 12) }];
  const rotor = [
    part('hub_a', 'hub_disc', 'Hub disc A', circle(10, 28), 'rotor', place([0, 0, 0], [1, 0, 0], [0, 0, 1]), { holes: hubHole(), anchor: true }),
    part('hub_b', 'hub_disc', 'Hub disc B', circle(10, 28), 'rotor', place([0, 2, 0], [1, 0, 0], [0, 0, 1]), { holes: hubHole() }),
  ];
  const blade = [[0, -5], [64, -5], [70, -2], [70, 2], [64, 5], [0, 5]];
  for (let k = 0; k < 4; k++) {
    const phi = (k * Math.PI) / 2;
    const u = [Math.cos(phi), 0, -Math.sin(phi)], v = [Math.sin(phi), 0, Math.cos(phi)];
    rotor.push(part(`blade_${k + 1}`, 'rotor_blade', `Rotor blade ${k + 1}`, blade, 'rotor', place([u[0] * 6, 4, u[2] * 6], u, v)));
  }
  const tailRotor = [
    part('tail_strip_h', 'tail_strip', 'Tail rotor strip', rect(30, 5, -15, -2.5), 'tail_rotor', T([0, 0, 0])),
    part('tail_strip_v', 'tail_strip', 'Tail rotor strip', rect(30, 5, -15, -2.5), 'tail_rotor', T([0, 0, 2], eulerQuat(0, 0, 90))),
  ];
  const skidC = [[0, 0], [90, 0], [100, 10], [96, 12], [88, 6], [0, 6]];
  const skids = [
    part('skid_l', 'skid', 'Left skid', skidC, 'root', place([-10, 0, 21], [1, 0, 0], [0, 1, 0])),
    part('skid_r', 'skid', 'Right skid', skidC, 'root', place([-10, 0, -23], [1, 0, 0], [0, 1, 0])),
  ];
  // bent cross supports: arch from skid tops (y=6, z=+-22) up to the cabin floor (y=20)
  const N = 8, R = (22 * 22 + 14 * 14) / 28, theta = 2 * Math.asin(22 / R);
  const mkBend = (L) => {
    const l = L / N;
    const panels = [];
    for (let k = 0; k < N; k++) {
      panels.push({
        id: `seg${k}`, polygon: rect(6, l, 0, k * l), parent: k ? `seg${k - 1}` : null,
        ...(k ? { hinge: { a: [0, k * l], b: [6, k * l] }, angleDeg: r6(THREE.MathUtils.radToDeg(theta / N)) } : {}),
      });
    }
    return { mode: 'simultaneous', panels };
  };
  let L = R * theta;
  let bend = mkBend(L);
  const chord = (f, len) => foldedPoint(f, `seg${N - 1}`, [3, len]).distanceTo(foldedPoint(f, 'seg0', [3, 0]));
  L = (L * 44 * MM) / chord(bend, L);
  bend = mkBend(L);
  bend.panels.forEach((p) => (p.polygon = pts(p.polygon)));
  const S = foldedPoint(bend, 'seg0', [3, 0]);
  const E = foldedPoint(bend, `seg${N - 1}`, [3, L]);
  const M = foldedPoint(bend, `seg${N / 2}`, [3, L / 2]);
  const e1 = E.clone().sub(S).normalize();
  const b = M.clone().sub(S.clone().add(E).multiplyScalar(0.5));
  const e2 = b.sub(e1.clone().multiplyScalar(b.dot(e1))).normalize();
  const e3 = new THREE.Vector3().crossVectors(e1, e2);
  const Lm = new THREE.Matrix4().makeBasis(e1, e2, e3);
  const Wm = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
  const Rm = Wm.multiply(Lm.transpose());
  const q = new THREE.Quaternion().setFromRotationMatrix(Rm);
  const supportT = (xs) => {
    const p = new THREE.Vector3(xs * MM, 6 * MM, -22 * MM).sub(S.clone().applyQuaternion(q));
    return { position: p.toArray().map(r6), quaternion: [q.x, q.y, q.z, q.w].map(r6), scale: [1, 1, 1] };
  };
  const supports = [
    part('support_f', 'support', 'Front cross support', pts(rect(6, L)), 'root', supportT(62), { fold: bend, material: 'thin', color: THIN, thickness: 1.5 }),
    part('support_r', 'support', 'Rear cross support', pts(rect(6, L)), 'root', supportT(18), { fold: bend, material: 'thin', color: THIN, thickness: 1.5 }),
  ];
  const sticks = [
    stick('axle_main', 'Main rotor axle', 20, 2, 'root', T([30, 66, 0], eulerQuat(-90, 0, 0))),
    stick('tail_axle', 'Tail rotor axle', 12, 1.5, 'root', T([-82, 82, -3])),
  ];
  const sheets = [
    { id: 'S1', label: 'Cabin & tail sheet', width: 280, height: 150, material: 'cardboard' },
    { id: 'S2', label: 'Rotor & skid sheet', width: 240, height: 130, material: 'cardboard' },
  ];
  const sheet1 = [...cabin, ...tail];
  const sheet2 = [...rotor, ...tailRotor, ...skids, ...supports];
  const nestSolution = [...shelfPack(sheet1, sheets[0]), ...shelfPack(sheet2, sheets[1])];
  return {
    schemaVersion: 1, orderId: 'helicopter_rescue_03', productId: 'helicopter_basic', title: 'Rescue Helicopter', index: 3,
    customer: { name: 'Rosa', request: 'A red & cream rescue helicopter with a lifebuoy badge. Make the rotor spin!', avatar: { skin: '#E8B48F', hair: '#A8452E', shirt: '#C9483F', hairStyle: 'short' } },
    rewardCoins: 180, nestGap: 0, sheets,
    extras: [
      { id: 'x_paper_cream', kind: 'paper', label: 'Checked band paper', color: '#F1E3C4' },
      { id: 'x_sticker', kind: 'paper', label: 'Lifebuoy stickers', color: '#FFFFFF' },
      { id: 'x_axle_main', kind: 'wood', label: 'Rotor axle', color: WOOD },
      { id: 'x_axle_tail', kind: 'wood', label: 'Tail axle', color: WOOD },
    ],
    parts: [...cabin, ...tail, ...rotor, ...tailRotor, ...skids, ...supports, ...sticks],
    groups: [
      { id: 'cabin', label: 'Cabin', transform: T([0, 20, 0]) },
      { id: 'tail', label: 'Tail boom', transform: T([0, 54, 0]) },
      { id: 'rotor', label: 'Main rotor', transform: T([30, 80, 0]), spin: { axis: [0, 1, 0], kind: 'rotor' } },
      { id: 'tail_rotor', label: 'Tail rotor', transform: T([-82, 82, 1.5]), inline: true, spin: { axis: [0, 0, 1], kind: 'rotor' } },
      { id: 'root', label: 'Frame', transform: T([0, 0, 0]), inline: true },
    ],
    nestSolution,
    steps: [
      step('nest', 'Arrange cabin & tail panels', { sheetIds: ['S1'], partIds: sheet1.map((p) => p.id) }),
      step('cut', 'Cut cabin & tail panels', { sheetIds: ['S1'], partIds: sheet1.map((p) => p.id) }),
      step('punch', 'Cut out the windows', { partIds: ['side_l', 'side_r', 'windshield'] }),
      step('assemble', 'Build the cabin', {
        style: 'assemble', containers: ['cabin'], anchors: ['p:floor'],
        items: [
          { ref: 'p:rear', deps: [] }, { ref: 'p:windshield', deps: [] }, { ref: 'p:roof', deps: ['p:rear', 'p:windshield'] },
          { ref: 'p:side_l', deps: ['p:roof'] }, { ref: 'p:side_r', deps: ['p:roof'] },
        ],
      }),
      step('glue', 'Glue the cabin seams', {
        view: 'g:cabin',
        paths: [
          { id: 'roof_l', points: mm3([[4, 48, 25], [58, 48, 25]]) },
          { id: 'ws_l', points: mm3([[83, 2, 25], [61, 46, 25]]) },
          { id: 'roof_r', points: mm3([[4, 48, -25], [58, 48, -25]]) },
          { id: 'ws_r', points: mm3([[83, 2, -25], [61, 46, -25]]) },
        ],
      }),
      step('paint', 'Paint the cabin red', { view: 'g:cabin', zoneIds: ['cabin_red'] }),
      step('skin', 'Wrap the checked rescue band', { view: 'g:cabin', skinIds: ['band_l', 'band_r'] }),
      step('decal', 'Stick on the lifebuoy badges', { view: 'g:cabin', decalIds: ['badge_l', 'badge_r'] }),
      step('assemble', 'Build the tail boom', {
        style: 'assemble', containers: ['tail'], anchors: ['p:boom_b'],
        items: [
          { ref: 'p:boom_l', deps: [] }, { ref: 'p:boom_r', deps: [] }, { ref: 'p:boom_t', deps: ['p:boom_l', 'p:boom_r'] },
          { ref: 'p:fin', deps: ['p:boom_t'] }, { ref: 'p:stab', deps: [] },
        ],
      }),
      step('paint', 'Paint the tail cream', { view: 'g:tail', zoneIds: ['tail_cream'] }),
      step('nest', 'Arrange rotor, skid & support parts', { sheetIds: ['S2'], partIds: sheet2.map((p) => p.id) }),
      step('cut', 'Cut rotor, skid & support parts', { sheetIds: ['S2'], partIds: sheet2.map((p) => p.id) }),
      step('punch', 'Punch the hub holes', { partIds: ['hub_a', 'hub_b'] }),
      step('fold', 'Bend the cross supports', { partIds: ['support_f', 'support_r'] }),
      step('assemble', 'Stack the rotor hub', { style: 'stack', containers: ['rotor'], anchors: ['p:hub_a'], items: [{ ref: 'p:hub_b', deps: [] }] }),
      step('assemble', 'Attach the rotor blades', {
        style: 'assemble', containers: ['rotor'], anchors: [],
        items: [1, 2, 3, 4].map((k) => ({ ref: `p:blade_${k}`, deps: ['p:hub_b'] })),
      }),
      step('assemble', 'Final assembly', {
        style: 'assemble', containers: ['product'], anchors: ['g:cabin'],
        items: [
          { ref: 'g:tail', deps: [] },
          { ref: 'p:support_f', deps: [] }, { ref: 'p:support_r', deps: [] },
          { ref: 'p:skid_l', deps: ['p:support_f', 'p:support_r'] }, { ref: 'p:skid_r', deps: ['p:support_f', 'p:support_r'] },
          { ref: 'p:axle_main', deps: [] }, { ref: 'g:rotor', deps: ['p:axle_main'] },
          { ref: 'p:tail_axle', deps: ['g:tail'] },
          { ref: 'p:tail_strip_h', deps: ['p:tail_axle'] }, { ref: 'p:tail_strip_v', deps: ['p:tail_strip_h'] },
        ],
      }),
    ],
    decorationZones: [
      { id: 'cabin_red', label: 'Cabin', partIds: ['side_l', 'side_r', 'roof', 'rear', 'windshield'], color: '#C9483F', method: 'brush' },
      { id: 'tail_cream', label: 'Tail', partIds: ['boom_l', 'boom_r', 'boom_t', 'fin', 'stab'], color: '#F1E3C4', method: 'brush' },
    ],
    skins: [
      { id: 'band_l', label: 'Left band', partId: 'side_l', face: 'front', rect: [4, 5, 66, 10], color: '#F1E3C4', pattern: 'checks', patternColor: '#3A3F4A' },
      { id: 'band_r', label: 'Right band', partId: 'side_r', face: 'back', rect: [4, 5, 66, 10], color: '#F1E3C4', pattern: 'checks', patternColor: '#3A3F4A' },
    ],
    decals: [
      { id: 'badge_l', label: 'Lifebuoy badge', partId: 'side_l', face: 'front', center: [15, 30], size: 18, icon: 'lifebuoy', color: '#FFFFFF' },
      { id: 'badge_r', label: 'Lifebuoy badge', partId: 'side_r', face: 'back', center: [15, 30], size: 18, icon: 'lifebuoy', color: '#FFFFFF' },
    ],
    reveal: { gesture: 'spin', spinGroups: ['rotor', 'tail_rotor'], wheelGroups: [], wheelRadius: 0 },
    palette: ['#C9483F', '#F1E3C4', '#3A3F4A', '#7FA7D9'],
  };
}

mkdirSync(OUT, { recursive: true });
for (const order of [giftBox(), toyCar(), helicopter()]) {
  const file = join(OUT, `${order.orderId}.json`);
  writeFileSync(file, JSON.stringify(order, null, 1));
  const cardboard = order.parts.filter((p) => p.material !== 'wood').length;
  console.log(`wrote ${order.orderId}: ${cardboard} cardboard parts, ${order.parts.length - cardboard} sticks, ${order.steps.length} steps`);
}
