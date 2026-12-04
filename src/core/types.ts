// Order data schema (schemaVersion 1).
// Conventions:
//  - 2D contours: part-local XY in millimetres, Y up, counter-clockwise, implicitly closed
//    (last point is NOT repeated). Holes are separate contours.
//  - Nesting uses the "nest shape": contour flipped to Y-down with bbox min at (0,0).
//  - 3D: metres, Y up (glTF convention). Part geometry is the contour extruded along local +Z
//    by `thickness` (mm), scaled by 0.001. A part's target transform maps part-local -> group-local,
//    a group's transform maps group-local -> product-local.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface Transform {
  position: Vec3; // metres
  quaternion: Quat; // x, y, z, w
  scale: Vec3;
}

export type Material = 'cardboard' | 'thin' | 'paper' | 'wood';

export interface HoleDef {
  id: string;
  kind: 'punch' | 'window';
  contour: Vec2[];
}

export interface FoldPanel {
  id: string;
  polygon: Vec2[];
  parent: string | null;
  hinge?: { a: Vec2; b: Vec2 };
  angleDeg?: number; // magnitude; direction is always toward part-local +Z
}

export interface FoldDef {
  mode: 'sequential' | 'simultaneous'; // simultaneous = bend (segmented curve)
  panels: FoldPanel[];
}

export interface StickDef {
  radius: number; // mm
  length: number; // mm, along part-local +Z, starting at z=0
  flat?: boolean;
}

export interface PartDef {
  id: string; // unique instance id
  shapeId: string; // reusable shape type
  label: string;
  material: Material;
  color: string; // base surface colour
  contour: Vec2[];
  holes: HoleDef[];
  thickness: number; // mm
  group: string;
  nested: boolean; // cut from a sheet?
  anchor?: boolean; // auto-placed when its group is first shown
  fold?: FoldDef;
  stick?: StickDef;
  target: Transform; // part-local -> group-local
}

export interface GroupDef {
  id: string;
  label: string;
  transform: Transform; // group-local -> product-local
  inline?: boolean; // container is pre-attached to the product (parts attach directly)
  spin?: { axis: Vec3; kind: 'rotor' | 'wheel' };
}

export interface SheetDef {
  id: string;
  label: string;
  width: number;
  height: number;
  material: 'cardboard' | 'thin';
}

export interface ExtraDef {
  id: string;
  kind: 'paper' | 'wood';
  label: string;
  color: string;
}

export interface NestPlacement {
  partId: string;
  sheetId: string;
  x: number;
  y: number;
  rotationDeg: number;
}

export interface ZoneDef {
  id: string;
  label: string;
  partIds: string[];
  color: string;
  method: 'brush';
}

export interface SkinDef {
  id: string;
  label: string;
  partId: string;
  panelId?: string;
  face: 'front' | 'back';
  rect: [number, number, number, number]; // x, y, w, h in part-local mm
  color: string;
  pattern: 'plain' | 'stripes' | 'dots' | 'checks';
  patternColor: string;
}

export interface DecalDef {
  id: string;
  label: string;
  partId: string;
  panelId?: string;
  face: 'front' | 'back';
  center: Vec2; // part-local mm
  size: number; // mm
  rotationDeg?: number;
  icon: 'star' | 'lifebuoy' | 'heart';
  color: string;
}

export interface GluePath {
  id: string;
  points: Vec3[]; // metres, in the step view's container frame
}

export interface AssembleItem {
  ref: string; // "p:<partId>" or "g:<groupId>"
  deps: string[];
}

export type StepDef =
  | { id: string; type: 'nest'; title: string; sheetIds: string[]; partIds: string[] }
  | { id: string; type: 'cut'; title: string; sheetIds: string[]; partIds: string[] }
  | { id: string; type: 'punch'; title: string; partIds: string[] }
  | { id: string; type: 'fold'; title: string; partIds: string[] }
  | { id: string; type: 'glue'; title: string; view: string; paths: GluePath[] }
  | {
      id: string;
      type: 'assemble';
      title: string;
      style: 'assemble' | 'stack';
      containers: string[]; // "product" or group ids
      anchors: string[];
      items: AssembleItem[];
    }
  | { id: string; type: 'paint'; title: string; view: string; zoneIds: string[] }
  | { id: string; type: 'skin'; title: string; view: string; skinIds: string[] }
  | { id: string; type: 'decal'; title: string; view: string; decalIds: string[] };

export type StepType = StepDef['type'];

export interface RevealDef {
  gesture: 'spin' | 'roll' | 'lid';
  spinGroups: string[];
  wheelGroups: string[];
  wheelRadius: number; // metres
}

export interface OrderDef {
  schemaVersion: 1;
  orderId: string;
  productId: string;
  title: string;
  index: number;
  customer: {
    name: string;
    request: string;
    avatar: { skin: string; hair: string; shirt: string; hairStyle: 'short' | 'bun' | 'cap' };
  };
  rewardCoins: number;
  nestGap: number;
  sheets: SheetDef[];
  extras: ExtraDef[];
  parts: PartDef[];
  groups: GroupDef[];
  nestSolution: NestPlacement[];
  steps: StepDef[];
  decorationZones: ZoneDef[];
  skins: SkinDef[];
  decals: DecalDef[];
  reveal: RevealDef;
  palette: string[];
}
