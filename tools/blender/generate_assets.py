"""
Cardboard Workshop DIY - headless Blender asset generator.

Builds a GLB (+ manifest JSON) for one product directly from an order JSON (the same authoritative
data the game uses): extruded cardboard parts (contour + holes), hinged fold/bend panels, wooden
dowels, simple skins/decals, group hierarchy and named targets. No manual modelling required.

Usage (Blender 3.6+ / 4.x):
  blender -b --python tools/blender/generate_assets.py -- \
      --input src/data/orders/helicopter_rescue_03.json --output public/assets/helicopter.glb

Options:
  --input   order JSON (schemaVersion 1)
  --output  .glb path (manifest is written next to it as <name>.manifest.json)
  --state   final | flat   (final = folded + painted as delivered; flat = unfolded raw kraft parts)
  --fbx     also export an .fbx next to the GLB (for a later Unity import)

Coordinates: order data is metres, Y-up (glTF). Blender is Z-up, so every transform is converted
ONCE here (Y-up -> Z-up) and the glTF exporter converts back with export_yup=True.
"""
import argparse
import json
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Quaternion, Vector

MM = 0.001
# Y-up (data) -> Z-up (Blender): (x, y, z) -> (x, -z, y)
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
C_INV = C.inverted()


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--state", default="final", choices=["final", "flat"])
    p.add_argument("--fbx", action="store_true")
    return p.parse_args(argv)


def data_matrix(t):
    """Transform dict (Y-up) -> Blender Matrix (Z-up)."""
    x, y, z, w = t["quaternion"]
    m = Matrix.Translation(Vector(t["position"])) @ Quaternion((w, x, y, z)).to_matrix().to_4x4()
    m = m @ Matrix.Diagonal(Vector(t.get("scale", [1, 1, 1]) + [1]))
    return C @ m @ C_INV


# ----------------------------------------------------------------------------- materials
def hex_rgba(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


_mats = {}


def material(name, color, rough=0.9, fibres=True, stripes=False):
    key = (name, color, stripes)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = hex_rgba(color)
    bsdf.inputs["Roughness"].default_value = rough
    if fibres or stripes:
        # procedural fibres / corrugated flutes (baked by the glTF exporter only as base colour;
        # the runtime uses its own canvas textures, so this is for Blender QA renders)
        tex = nt.nodes.new("ShaderNodeTexWave" if stripes else "ShaderNodeTexNoise")
        if stripes:
            tex.inputs["Scale"].default_value = 250.0
        else:
            tex.inputs["Scale"].default_value = 400.0
            tex.inputs["Detail"].default_value = 8.0
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = tuple(c * 0.8 for c in hex_rgba(color)[:3]) + (1,)
        ramp.color_ramp.elements[1].color = hex_rgba(color)
        nt.links.new(tex.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    _mats[key] = m
    return m


# ----------------------------------------------------------------------------- geometry
def centroid(poly):
    a = cx = cy = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        f = x1 * y2 - x2 * y1
        a += f
        cx += (x1 + x2) * f
        cy += (y1 + y2) * f
    if abs(a) < 1e-12:
        return sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)
    return cx / (3 * a), cy / (3 * a)


def point_in_poly(pt, poly):
    x, y = pt
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-300) + xi:
            inside = not inside
        j = i
    return inside


def extruded_mesh(name, outer, holes, thickness, bbox, face_mat, edge_mat):
    """Closed contour + hole contours (mm, part-local XY) -> extruded mesh along +Z (metres)."""
    bm = bmesh.new()
    edges = []
    for loop in [outer] + holes:
        vs = [bm.verts.new((x * MM, y * MM, 0.0)) for x, y in loop]
        for i in range(len(vs)):
            edges.append(bm.edges.new((vs[i], vs[(i + 1) % len(vs)])))
    bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges)
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    ret = bmesh.ops.extrude_face_region(bm, geom=list(bm.faces))
    top = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=Vector((0, 0, thickness * MM)), verts=top)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    # planar UVs over the part bbox (matches the runtime paint mask convention)
    uv = bm.loops.layers.uv.new("UVMap")
    minx, miny, w, h = bbox
    for f in bm.faces:
        is_cap = abs(f.normal.z) > 0.9
        f.material_index = 0 if is_cap else 1
        for l in f.loops:
            co = l.vert.co
            if is_cap:
                l[uv].uv = ((co.x / MM - minx) / w, (co.y / MM - miny) / h)
            else:
                l[uv].uv = ((co.x + co.y) / 0.004, co.z / (thickness * MM))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(face_mat)
    me.materials.append(edge_mat)
    return me


def fold_sign(panel):
    if not panel.get("hinge"):
        return 1
    ax, ay = panel["hinge"]["a"]
    bx, by = panel["hinge"]["b"]
    cx, cy = centroid(panel["polygon"])
    return 1 if (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= 0 else -1


def link(obj, parent, coll):
    coll.objects.link(obj)
    obj.parent = parent


def empty(name, parent, coll, matrix=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.01
    link(e, parent, coll)
    if matrix is not None:
        e.matrix_parent_inverse = Matrix.Identity(4)
        e.matrix_basis = matrix
    return e


def build_part(part, order, parent, coll, state, painted):
    pid = part["id"]
    node = empty(f"part_{pid}", parent, coll, data_matrix(part["target"]))
    node["partId"] = pid
    node["shapeId"] = part["shapeId"]
    if part.get("stick"):
        s = part["stick"]
        bpy.ops.mesh.primitive_cylinder_add(radius=s["radius"] * MM, depth=s["length"] * MM, vertices=16)
        cyl = bpy.context.active_object
        cyl.name = f"mesh_{pid}"
        for c in cyl.users_collection:
            c.objects.unlink(cyl)
        coll.objects.link(cyl)
        cyl.parent = node
        # cylinder along part-local +Z (data, Y-up) == Blender -Y after conversion
        cyl.matrix_basis = C @ Matrix.Translation((0, 0, s["length"] * MM / 2)) @ C_INV
        cyl.data.materials.append(material("wood", "#C08A55", 0.75, fibres=False, stripes=True))
        return node
    xs = [p[0] for p in part["contour"]]
    ys = [p[1] for p in part["contour"]]
    bbox = (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))
    color = painted.get(pid, part["color"])
    face = material(f"face_{color}", color)
    edge = material(f"edge_{part['color']}", part["color"], stripes=True)
    holes = [h["contour"] for h in part["holes"]] if state == "final" else []
    panels = part["fold"]["panels"] if part.get("fold") else [{"id": "main", "polygon": part["contour"], "parent": None}]
    pivots = {}
    origin = {p["id"]: (p["hinge"]["a"] if p.get("hinge") else (0, 0)) for p in panels}
    # local frame of the part node in Blender space: build data-space hierarchy then convert
    for p in panels:  # parents are listed before children in authored data
        par = pivots[p["parent"]] if p["parent"] else node
        o = origin[p["id"]]
        po = origin[p["parent"]] if p["parent"] else (0, 0)
        m = Matrix.Translation(((o[0] - po[0]) * MM, (o[1] - po[1]) * MM, 0))
        if p.get("hinge") and state == "final":
            a, b = p["hinge"]["a"], p["hinge"]["b"]
            axis = Vector((b[0] - a[0], b[1] - a[1], 0)).normalized()
            m = m @ Matrix.Rotation(fold_sign(p) * math.radians(p["angleDeg"]), 4, axis)
        pv = empty(f"pivot_{pid}_{p['id']}", par, coll, C @ m @ C_INV)
        pivots[p["id"]] = pv
        ph = [h for h in holes if point_in_poly(centroid(h), p["polygon"])]
        me = extruded_mesh(f"mesh_{pid}_{p['id']}", p["polygon"], ph, part["thickness"], bbox, face, edge)
        ob = bpy.data.objects.new(f"mesh_{pid}_{p['id']}", me)
        link(ob, pv, coll)
        ob.matrix_basis = C @ Matrix.Translation((-o[0] * MM, -o[1] * MM, 0)) @ C_INV
        # skins / decals on this panel (simple coloured planes; textures come from runtime)
        for kind in ("skins", "decals"):
            for s in order[kind] if state == "final" else []:
                if s["partId"] != pid or s.get("panelId", "main") not in (p["id"], "main" if len(panels) == 1 else None):
                    continue
                if kind == "skins":
                    x, y, w, h = s["rect"]
                    cx, cy, col = x + w / 2, y + h / 2, s["color"]
                else:
                    w = h = s["size"]
                    cx, cy = s["center"]
                    col = s["color"]
                z = part["thickness"] * MM + 0.0003 if s["face"] == "front" else -0.0003
                bpy.ops.mesh.primitive_plane_add(size=1)
                pl = bpy.context.active_object
                pl.name = f"{kind[:-1]}_{s['id']}"
                for c in pl.users_collection:
                    c.objects.unlink(pl)
                coll.objects.link(pl)
                pl.parent = ob
                rot = Matrix.Rotation(math.pi, 4, "Y") if s["face"] == "back" else Matrix.Identity(4)
                pl.matrix_basis = C @ Matrix.Translation((cx * MM, cy * MM, z)) @ rot @ Matrix.Diagonal((w * MM, h * MM, 1, 1)) @ C_INV
                pl.data.materials.append(material(f"{kind}_{col}", col, 0.6, fibres=False))
    return node


def main():
    args = parse_args()
    with open(args.input, "r", encoding="utf-8") as f:
        order = json.load(f)
    if order.get("schemaVersion") != 1:
        raise SystemExit(f"{args.input}: unsupported schemaVersion {order.get('schemaVersion')}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.data.collections.new(order["productId"])
    bpy.context.scene.collection.children.link(coll)
    root = empty(f"product_{order['productId']}", None, coll)
    painted = {}
    if args.state == "final":
        for z in order["decorationZones"]:
            for pid in z["partIds"]:
                painted[pid] = z["color"]
    groups = {}
    for g in order["groups"]:
        groups[g["id"]] = empty(f"group_{g['id']}", root, coll, data_matrix(g["transform"]))
        groups[g["id"]]["groupId"] = g["id"]
    manifest = {"orderId": order["orderId"], "productId": order["productId"], "state": args.state, "units": "m", "up": "Y", "parts": [], "groups": [g["id"] for g in order["groups"]]}
    for part in order["parts"]:
        build_part(part, order, groups[part["group"]], coll, args.state, painted)
        manifest["parts"].append({"partId": part["id"], "shapeId": part["shapeId"], "node": f"part_{part['id']}", "group": part["group"], "material": part["material"]})
    out = os.path.abspath(args.output)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, use_selection=False, export_extras=True)
    if args.fbx:
        bpy.ops.export_scene.fbx(filepath=os.path.splitext(out)[0] + ".fbx", axis_forward="-Z", axis_up="Y")
    with open(os.path.splitext(out)[0] + ".manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1)
    print(f"[generate_assets] wrote {out} ({len(manifest['parts'])} parts)")


if __name__ == "__main__":
    main()
