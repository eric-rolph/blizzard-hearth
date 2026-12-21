"""Normalize, orient, ground, compress textures, and export all 8 Meshy-7 2K PBR GLBs in Blender 4.5.4."""

from __future__ import annotations

import math
from pathlib import Path
import bpy
from mathutils import Vector

ROOT = Path(r"c:\Users\ericr\Documents\antigravity\radiant-davinci\blizzard_hearth")
RAW_DIR = ROOT / "blender_gen" / "meshy_raw"
OUT_DIR = ROOT / "web" / "assets"
OUT_DIR.mkdir(parents=True, exist_ok=True)

# (raw_stem, out_filename, mode, target_meters, rot_z_deg, max_tex_px, decimate_ratio, expand_y_factor)
# Note: Meshy glTF assets arrive facing +Y or -Y in Blender (+Z or -Z in Three.js). We normalize and inspect!
SPECS = [
    ("spruce_snow_a", "spruce_snow_a.glb", "height", 6.20, 0.0, 1024, 0.16, 1.0),
    ("spruce_snow_a", "spruce_snow_a_lod1.glb", "height", 6.20, 0.0, 512, 0.048, 1.0),
    ("spruce_snow_b", "spruce_snow_b.glb", "height", 7.10, 0.0, 1024, 0.16, 1.0),
    ("spruce_snow_b", "spruce_snow_b_lod1.glb", "height", 7.10, 0.0, 512, 0.048, 1.0),
    ("birch_bare", "birch_bare.glb", "height", 6.40, 0.0, 1024, 0.22, 1.0),
    ("birch_bare", "birch_bare_lod1.glb", "height", 6.40, 0.0, 512, 0.080, 1.0),
    ("ramen_bowl_hero", "ramen_bowl_hero.glb", "max_xy", 0.30, 0.0, 1536, 0.82, 1.0),
    ("camp_cot_bedding", "camp_cot_bedding.glb", "max_xy", 1.84, 90.0, 1024, 0.78, 1.0),
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_mesh_bounds(objs):
    bpy.context.view_layer.update()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            mn.x, mn.y, mn.z = min(mn.x, w.x), min(mn.y, w.y), min(mn.z, w.z)
            mx.x, mx.y, mx.z = max(mx.x, w.x), max(mx.y, w.y), max(mx.z, w.z)
    return mn, mx


def process_one(raw_stem, out_name, mode, target_m, rot_z_deg, max_tex_px, decimate_ratio, expand_y_factor):
    clear_scene()
    in_path = RAW_DIR / f"{raw_stem}.glb"
    bpy.ops.import_scene.gltf(filepath=str(in_path))

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No meshes in {in_path}")

    # Apply existing parent transforms cleanly & unparent
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            mat = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mat
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Optional depth expansion for flat birch crown so it reads lush in 360°!
    if abs(expand_y_factor - 1.0) > 0.05:
        mn0, mx0 = get_mesh_bounds(meshes)
        dx, dy = mx0.x - mn0.x, mx0.y - mn0.y
        for m in meshes:
            if dy < dx * 0.55:
                m.scale.y *= expand_y_factor
            elif dx < dy * 0.55:
                m.scale.x *= expand_y_factor
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Apply requested yaw alignment (e.g., align camp cot length along Blender Y / Three.js Z!)
    mn, mx = get_mesh_bounds(meshes)
    if raw_stem == "camp_cot_bedding":
        # Auto-align longest horizontal axis along Blender Y (Three.js Z)!
        if (mx.x - mn.x) > (mx.y - mn.y):
            for m in meshes:
                m.rotation_euler.z += math.radians(90.0)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    elif abs(rot_z_deg) > 0.01:
        for m in meshes:
            m.rotation_euler.z += math.radians(rot_z_deg)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    mn, mx = get_mesh_bounds(meshes)
    size = mx - mn
    if mode == "height":
        cur = max(1e-5, size.z)
    elif mode == "width_x":
        cur = max(1e-5, size.x)
    else:
        cur = max(1e-5, size.x, size.y)
    sc = target_m / cur

    for m in meshes:
        m.scale = (sc, sc, sc)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # For firewood_charred_bed, ensure depth fits snugly inside firebox (max Y <= 0.25m, max Z <= 0.17m)
    if raw_stem == "firewood_charred_bed":
        mn, mx = get_mesh_bounds(meshes)
        sz = mx - mn
        sy = min(1.0, 0.24 / max(1e-5, sz.y))
        sz_f = min(1.0, 0.17 / max(1e-5, sz.z))
        for m in meshes:
            m.scale = (1.0, sy, sz_f)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Center X & Y at 0 and ground strictly at min_z == 0.0!
    mn, mx = get_mesh_bounds(meshes)
    cx = (mn.x + mx.x) * 0.5
    cy = (mn.y + mx.y) * 0.5
    for m in meshes:
        m.location.x -= cx
        m.location.y -= cy
        m.location.z -= mn.z
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # Clean decimation to keep high-FPS WebGL2 perf while preserving crisp silhouette
    if decimate_ratio < 0.99:
        for m in meshes:
            if len(m.data.polygons) > 6000:
                mod = m.modifiers.new("Decimate", "DECIMATE")
                mod.ratio = decimate_ratio
                bpy.context.view_layer.objects.active = m
                bpy.ops.object.modifier_apply(modifier=mod.name)

    # Resize large packed 2K PNG images cleanly & set material roughness sanity
    for img in bpy.data.images:
        if img.size[0] > max_tex_px or img.size[1] > max_tex_px:
            scale_img = max_tex_px / max(img.size[0], img.size[1])
            nw = max(256, int(img.size[0] * scale_img))
            nh = max(256, int(img.size[1] * scale_img))
            img.scale(nw, nh)
            img.pack()

    # Naturalize oversaturated cartoon ramen albedo into photoreal savory amber broth & pale wheat noodles!
    if raw_stem == "ramen_bowl_hero":
        for mat in bpy.data.materials:
            if not (mat.use_nodes and mat.node_tree):
                continue
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    bc = node.inputs.get("Base Color")
                    if bc and bc.is_linked and bc.links[0].from_node.type == "TEX_IMAGE":
                        img = bc.links[0].from_node.image
                        if img and img.size[0] > 0:
                            px = list(img.pixels)
                            for i in range(0, len(px), 4):
                                r, g, b = px[i], px[i + 1], px[i + 2]
                                lum = 0.299 * r + 0.587 * g + 0.114 * b
                                # Desaturate 34% & gently warm/deepen into savory Japanese shoyu/miso ramen tone!
                                nr = lum + (r - lum) * 0.66
                                ng = lum + (g - lum) * 0.68
                                nb = lum + (b - lum) * 0.64
                                px[i] = max(0.0, min(0.92, nr * 0.88))
                                px[i + 1] = max(0.0, min(0.90, ng * 0.86))
                                px[i + 2] = max(0.0, min(0.86, nb * 0.82))
                            img.pixels.foreach_set(px)
                            img.pack()

    # Clean baked dark horizontal shadow band across lower sleeping bag foot on camp_cot_bedding!
    if raw_stem == "camp_cot_bedding":
        gw, gh = 128, 128
        foot_mask = [0] * (gw * gh)
        for m in meshes:
            if not m.data.uv_layers:
                continue
            uv_l = m.data.uv_layers.active.data
            for poly in m.data.polygons:
                c = poly.center
                if c.z > 0.28 and c.y < -0.18:
                    us = [uv_l[li].uv.x for li in poly.loop_indices]
                    vs = [uv_l[li].uv.y for li in poly.loop_indices]
                    u0, u1 = max(0, min(gw - 1, int(min(us) * gw) - 1)), max(0, min(gw - 1, int(max(us) * gw) + 1))
                    v0, v1 = max(0, min(gh - 1, int(min(vs) * gh) - 1)), max(0, min(gh - 1, int(max(vs) * gh) + 1))
                    for py_i in range(v0, v1 + 1):
                        for px_i in range(u0, u1 + 1):
                            foot_mask[py_i * gw + px_i] = 1
        for mat in bpy.data.materials:
            if not (mat.use_nodes and mat.node_tree):
                continue
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    bc = node.inputs.get("Base Color")
                    if bc and bc.is_linked and bc.links[0].from_node.type == "TEX_IMAGE":
                        img = bc.links[0].from_node.image
                        if img and img.size[0] > 0:
                            iw, ih = img.size[0], img.size[1]
                            px = list(img.pixels)
                            for py_i in range(ih):
                                my = min(gh - 1, int((py_i / float(ih)) * gh))
                                row_b = py_i * iw * 4
                                for px_i in range(iw):
                                    mx = min(gw - 1, int((px_i / float(iw)) * gw))
                                    if not foot_mask[my * gw + mx]:
                                        continue
                                    idx = row_b + px_i * 4
                                    r, g, b = px[idx], px[idx + 1], px[idx + 2]
                                    lum = 0.299 * r + 0.587 * g + 0.114 * b
                                    if lum < 0.24:
                                        w_lift = (0.24 - lum) / 0.24
                                        px[idx] = r + (0.48 - r) * w_lift * 0.85
                                        px[idx + 1] = g + (0.33 - g) * w_lift * 0.85
                                        px[idx + 2] = b + (0.21 - b) * w_lift * 0.85
                            img.pixels.foreach_set(px)
                            img.pack()

    # Clamp overly shiny roughness on organic matte assets (fur, knit, snow, bark, fabric)
    for mat in bpy.data.materials:
        if mat.use_nodes and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    if raw_stem in ("spruce_snow_a", "spruce_snow_b", "birch_bare", "camp_cot_bedding"):
                        if not node.inputs["Roughness"].is_linked:
                            node.inputs["Roughness"].default_value = max(0.88, node.inputs["Roughness"].default_value)
                        if not node.inputs["Metallic"].is_linked:
                            node.inputs["Metallic"].default_value = min(0.03, node.inputs["Metallic"].default_value)

    mn_f, mx_f = get_mesh_bounds(meshes)
    tris = sum(len(m.data.polygons) for m in meshes)
    out_path = OUT_DIR / out_name
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_image_format="WEBP",
        export_image_quality=88,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
    )
    mb = out_path.stat().st_size / (1024 * 1024)
    print(
        f"EXPORTED {out_name}: tris={tris}, size=({mx_f.x-mn_f.x:.3f}, {mx_f.y-mn_f.y:.3f}, {mx_f.z-mn_f.z:.3f})m, "
        f"min_z={mn_f.z:.4f}, {mb:.2f} MB",
        flush=True,
    )


for spec in SPECS:
    process_one(*spec)
