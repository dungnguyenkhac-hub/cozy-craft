// Order validation: structural + semantic. Throws OrderValidationError listing every problem found.
import type { OrderDef, PartDef, Vec2 } from './types.ts';
import { insideRect, isSimplePolygon, nestShape, pointInPolygon, polygonsOverlap, posePolygon } from './geom.ts';

export class OrderValidationError extends Error {
  constructor(public orderId: string, public problems: string[]) {
    super(`Order "${orderId}" failed validation:\n - ${problems.join('\n - ')}`);
  }
}

const isVec2Arr = (v: unknown): v is Vec2[] => Array.isArray(v) && v.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));

export function placedOutline(part: PartDef, x: number, y: number, rot: number): Vec2[] {
  return posePolygon(nestShape(part.contour).outline, x, y, rot);
}

export function validateOrder(raw: unknown): OrderDef {
  const o = raw as OrderDef;
  const P: string[] = [];
  const id = (o as any)?.orderId ?? '(unknown)';
  if (!o || typeof o !== 'object') throw new OrderValidationError(id, ['not an object']);
  if (o.schemaVersion !== 1) P.push(`schemaVersion must be 1 (got ${o.schemaVersion})`);
  for (const k of ['orderId', 'productId', 'title'] as const) if (typeof o[k] !== 'string' || !o[k]) P.push(`missing ${k}`);
  for (const k of ['sheets', 'parts', 'groups', 'nestSolution', 'steps', 'decorationZones', 'skins', 'decals', 'extras', 'palette'] as const) {
    if (!Array.isArray(o[k])) P.push(`${k} must be an array`);
  }
  if (P.length) throw new OrderValidationError(id, P);

  const dup = (list: { id: string }[], what: string) => {
    const s = new Set<string>();
    for (const e of list) {
      if (s.has(e.id)) P.push(`duplicate ${what} id "${e.id}"`);
      s.add(e.id);
    }
    return s;
  };
  const partIds = dup(o.parts, 'part');
  const groupIds = dup(o.groups, 'group');
  const sheetIds = dup(o.sheets, 'sheet');
  dup(o.steps, 'step');
  const zoneIds = dup(o.decorationZones, 'zone');
  const skinIds = dup(o.skins, 'skin');
  const decalIds = dup(o.decals, 'decal');
  const partById = new Map(o.parts.map((p) => [p.id, p]));

  const checkTransform = (t: any, where: string) => {
    if (!t || !Array.isArray(t.position) || t.position.length !== 3 || !Array.isArray(t.quaternion) || t.quaternion.length !== 4) {
      P.push(`${where}: transform needs position[3] + quaternion[4]`);
      return;
    }
    const q = t.quaternion as number[];
    const len = Math.hypot(...q);
    if (Math.abs(len - 1) > 1e-3) P.push(`${where}: quaternion not normalised (|q|=${len.toFixed(4)})`);
  };

  for (const g of o.groups) checkTransform(g.transform, `group ${g.id}`);
  for (const p of o.parts) {
    const w = `part ${p.id}`;
    if (!isVec2Arr(p.contour) || !isSimplePolygon(p.contour)) P.push(`${w}: contour is not a valid simple polygon`);
    if (!groupIds.has(p.group)) P.push(`${w}: unknown group "${p.group}"`);
    if (!(p.thickness > 0)) P.push(`${w}: thickness must be > 0`);
    checkTransform(p.target, w);
    for (const h of p.holes ?? []) {
      if (!isVec2Arr(h.contour) || !isSimplePolygon(h.contour)) P.push(`${w}: hole ${h.id} invalid polygon`);
      else if (!h.contour.every((pt) => pointInPolygon(pt, p.contour))) P.push(`${w}: hole ${h.id} is not inside the contour`);
    }
    if (p.fold) {
      const pids = new Set(p.fold.panels.map((x) => x.id));
      const roots = p.fold.panels.filter((x) => x.parent === null);
      if (roots.length !== 1) P.push(`${w}: fold needs exactly one root panel`);
      for (const pan of p.fold.panels) {
        if (!isSimplePolygon(pan.polygon)) P.push(`${w}: fold panel ${pan.id} invalid polygon`);
        if (pan.parent !== null && !pids.has(pan.parent)) P.push(`${w}: fold panel ${pan.id} has unknown parent ${pan.parent}`);
        if (pan.parent !== null && (!pan.hinge || !pan.angleDeg)) P.push(`${w}: fold panel ${pan.id} needs hinge + angleDeg`);
      }
    }
    if (p.material === 'wood' && !p.stick) P.push(`${w}: wood part needs stick definition`);
    if (p.nested && p.material === 'wood') P.push(`${w}: wooden sticks cannot be nested`);
  }

  // nesting: every nested part placed exactly once, inside its sheet, no overlaps
  const placedCount = new Map<string, number>();
  const bySheet = new Map<string, { id: string; poly: Vec2[] }[]>();
  for (const n of o.nestSolution) {
    const part = partById.get(n.partId);
    if (!part) { P.push(`nestSolution: unknown part ${n.partId}`); continue; }
    if (!sheetIds.has(n.sheetId)) { P.push(`nestSolution: unknown sheet ${n.sheetId}`); continue; }
    if (n.rotationDeg % 90 !== 0) P.push(`nestSolution ${n.partId}: rotation must be a multiple of 90`);
    placedCount.set(n.partId, (placedCount.get(n.partId) ?? 0) + 1);
    const sheet = o.sheets.find((s) => s.id === n.sheetId)!;
    const poly = placedOutline(part, n.x, n.y, n.rotationDeg);
    if (!insideRect(poly, sheet.width, sheet.height)) P.push(`nestSolution ${n.partId}: outside sheet ${sheet.id}`);
    const list = bySheet.get(n.sheetId) ?? [];
    for (const other of list) if (polygonsOverlap(poly, other.poly, o.nestGap)) P.push(`nestSolution: ${n.partId} overlaps ${other.id}`);
    list.push({ id: n.partId, poly });
    bySheet.set(n.sheetId, list);
  }
  for (const p of o.parts) {
    const c = placedCount.get(p.id) ?? 0;
    if (p.nested && c !== 1) P.push(`part ${p.id}: must appear exactly once in nestSolution (found ${c})`);
  }

  // steps: references + ordering
  const nestedDone = new Set<string>();
  const cutDone = new Set<string>();
  const placed = new Set<string>();
  const groupHasAnchor = (gid: string) => o.parts.some((p) => p.group === gid && p.anchor);
  const refExists = (r: string) => (r.startsWith('p:') ? partIds.has(r.slice(2)) : r.startsWith('g:') ? groupIds.has(r.slice(2)) : false);
  const viewOk = (v: string) => v === 'product' || refExists(v);
  for (const s of o.steps) {
    const w = `step ${s.id}`;
    switch (s.type) {
      case 'nest':
        for (const pid of s.partIds) {
          if (!partIds.has(pid)) P.push(`${w}: unknown part ${pid}`);
          const n = o.nestSolution.find((x) => x.partId === pid);
          if (n && !s.sheetIds.includes(n.sheetId)) P.push(`${w}: ${pid} solution sheet ${n.sheetId} not in step sheets`);
          nestedDone.add(pid);
        }
        break;
      case 'cut':
        for (const pid of s.partIds) {
          if (!nestedDone.has(pid)) P.push(`${w}: ${pid} cut before it was nested`);
          cutDone.add(pid);
        }
        break;
      case 'punch':
        for (const pid of s.partIds) {
          if (!cutDone.has(pid)) P.push(`${w}: ${pid} punched before cut`);
          if (!partById.get(pid)?.holes.length) P.push(`${w}: ${pid} has no holes`);
        }
        break;
      case 'fold':
        for (const pid of s.partIds) {
          if (!cutDone.has(pid)) P.push(`${w}: ${pid} folded before cut`);
          if (!partById.get(pid)?.fold) P.push(`${w}: ${pid} has no fold definition`);
        }
        break;
      case 'glue':
      case 'paint':
      case 'skin':
      case 'decal':
        if (!viewOk(s.view)) P.push(`${w}: unknown view ${s.view}`);
        if (s.type === 'paint') for (const z of s.zoneIds) if (!zoneIds.has(z)) P.push(`${w}: unknown zone ${z}`);
        if (s.type === 'skin') for (const z of s.skinIds) if (!skinIds.has(z)) P.push(`${w}: unknown skin ${z}`);
        if (s.type === 'decal') for (const z of s.decalIds) if (!decalIds.has(z)) P.push(`${w}: unknown decal ${z}`);
        if (s.type === 'glue' && !s.paths.length) P.push(`${w}: glue step has no paths`);
        break;
      case 'assemble': {
        for (const c of s.containers) if (c !== 'product' && !groupIds.has(c)) P.push(`${w}: unknown container ${c}`);
        for (const a of s.anchors) {
          if (!refExists(a)) P.push(`${w}: unknown anchor ${a}`);
          placed.add(a);
        }
        const local = new Set<string>(placed);
        const pending = [...s.items];
        let guard = 0;
        while (pending.length && guard++ < 1000) {
          const i = pending.findIndex((it) => it.deps.every((d) => local.has(d)));
          if (i < 0) break;
          local.add(pending[i].ref);
          pending.splice(i, 1);
        }
        if (pending.length) P.push(`${w}: impossible dependencies for ${pending.map((x) => x.ref).join(', ')}`);
        for (const it of s.items) {
          if (!refExists(it.ref)) P.push(`${w}: unknown item ${it.ref}`);
          if (placed.has(it.ref)) P.push(`${w}: ${it.ref} placed twice`);
          if (it.ref.startsWith('p:')) {
            const part = partById.get(it.ref.slice(2));
            if (part?.nested && !cutDone.has(part.id)) P.push(`${w}: ${part.id} assembled before cut`);
            if (part?.fold && !o.steps.some((x) => x.type === 'fold' && x.partIds.includes(part.id))) P.push(`${w}: ${part.id} has a fold but is never folded`);
          }
          placed.add(it.ref);
        }
        break;
      }
      default:
        P.push(`${w}: unknown step type ${(s as any).type}`);
    }
  }
  // every part ends up in the product exactly once
  for (const p of o.parts) {
    const g = o.groups.find((x) => x.id === p.group);
    const partPlaced = placed.has(`p:${p.id}`) || (p.anchor === true && (placed.has(`g:${p.group}`) || groupHasAnchor(p.group)));
    if (!partPlaced) P.push(`part ${p.id}: never assembled`);
    if (g && !g.inline && !placed.has(`g:${g.id}`) && !o.steps.some((s) => s.type === 'assemble' && s.anchors.includes(`g:${g.id}`))) {
      P.push(`group ${g.id}: never attached to the product`);
    }
  }
  for (const z of o.decorationZones) for (const pid of z.partIds) if (!partIds.has(pid)) P.push(`zone ${z.id}: unknown part ${pid}`);
  for (const sk of [...o.skins, ...o.decals]) {
    const part = partById.get(sk.partId);
    if (!part) P.push(`${sk.id}: unknown part ${sk.partId}`);
    else if (sk.panelId && !part.fold?.panels.some((x) => x.id === sk.panelId)) P.push(`${sk.id}: unknown panel ${sk.panelId}`);
  }
  for (const sk of o.skins) if (!o.steps.some((s) => s.type === 'skin' && s.skinIds.includes(sk.id))) P.push(`skin ${sk.id}: never applied`);
  for (const z of o.decorationZones) if (!o.steps.some((s) => s.type === 'paint' && s.zoneIds.includes(z.id))) P.push(`zone ${z.id}: never painted`);
  for (const g of [...o.reveal.spinGroups, ...o.reveal.wheelGroups]) if (!groupIds.has(g)) P.push(`reveal: unknown group ${g}`);

  if (P.length) throw new OrderValidationError(id, P);
  return o;
}
