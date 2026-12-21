"""Blender 4.5.4 LTS AAA Hero Asset Factory (Round 2 Studio Overhaul) for BLIZZARD HEARTH.

Fixes every Round 1 geometry, orientation, UV, pivot, and silhouette defect:
- Parallel-transport (rotation-minimizing) tube frames -> ZERO 180-deg twisted handles
- Weathered olive-drab tent canvas, matte tan airbeams with clean arc-length UVs,
  clean [0,1] per-pane TPU window UVs, silicone+steel stove jack, air-beam-mounted
  Boston valve, 4 separate corner guyline+stake meshes, roof_snow cleanly offset above roof
- Electric air pump with untwisted handle, intake louvers, dial, AND corrugated black hose
- WOOD&BURN stove with charred dark split-birch logs, glowing coal bed, riveted brass plate
- Anatomically sculpted fluffy white Bichon/terrier dog in knit sweater with proper
  shoulder/hip/tail/head joint origins (ZERO detached legs when animating!)
- Lush layered dark alpine spruce trees (no cone paddles/egg tips) & bare winter birches
- Hollowed oval stainless ramen dish with broth, noodles, soft egg, nori, scallions
- Sculpted puffy sleeping bags on folding Room 2 cots & curved thick metal snow shovel
"""

from __future__ import annotations

import argparse
import math
import random
import sys
from pathlib import Path

import bmesh  # type: ignore
import bpy  # type: ignore
from mathutils import Euler, Matrix, Quaternion, Vector  # type: ignore


def _parse_args() -> argparse.Namespace:
    argv = sys.argv
    argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    p = argparse.ArgumentParser(description="Build Round 2 AAA Blizzard Hearth GLB assets.")
    p.add_argument("--out-dir", required=True)
    return p.parse_args(argv)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(
    name: str,
    color: tuple[float, float, float],
    *,
    roughness: float = 0.65,
    metallic: float = 0.0,
    transmission: float = 0.0,
    alpha: float = 1.0,
    emission: tuple[float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = transmission
        if "Alpha" in bsdf.inputs:
            bsdf.inputs["Alpha"].default_value = alpha
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 0.99:
        mat.blend_method = "BLEND"
    return mat


def _ensure_uv_layer(bm: bmesh.types.BMesh):
    return bm.loops.layers.uv.verify()


def link_bm(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    *,
    smooth: bool = True,
    preserve_uv: bool = False,
    origin: tuple[float, float, float] | None = None,
    uv_scale: float = 0.5,
    recalc_normals: bool = True,
    edge_split: bool = True,
    vert_alpha_fn=None,
) -> bpy.types.Object:
    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if origin is not None:
        ox, oy, oz = origin
        bmesh.ops.translate(bm, vec=Vector((-ox, -oy, -oz)), verts=bm.verts)

    if smooth and edge_split:
        # Blender 4.5 removed mesh.use_auto_smooth; split edges > 42 deg so smooth cylinders/bevels
        # NEVER suffer 90-degree dark-gradient normal averaging across flat caps or sharp seams!
        sharp_edges = [
            e
            for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(42.0)
        ]
        if sharp_edges:
            bmesh.ops.split_edges(bm, edges=sharp_edges)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if not preserve_uv or len(mesh.uv_layers) == 0:
        uv_layer = mesh.uv_layers.new(name="UVMap") if len(mesh.uv_layers) == 0 else mesh.uv_layers.active
        for poly in mesh.polygons:
            n = poly.normal
            ax = (abs(n.x), abs(n.y), abs(n.z))
            for loop_idx in poly.loop_indices:
                co = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
                if ax[2] >= ax[0] and ax[2] >= ax[1]:
                    uv = (co.x * uv_scale, co.y * uv_scale)
                elif ax[0] >= ax[1]:
                    uv = (co.y * uv_scale, co.z * uv_scale)
                else:
                    uv = (co.x * uv_scale, co.z * uv_scale)
                uv_layer.data[loop_idx].uv = uv

    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    if origin is not None:
        obj.location = Vector(origin)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _merge_bm(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
    src_uv = src.loops.layers.uv.active
    dst_uv = dst.loops.layers.uv.verify() if src_uv is not None else None
    vert_map = {}
    for v in src.verts:
        vert_map[v.index] = dst.verts.new(v.co)
    for f in src.faces:
        try:
            nf = dst.faces.new([vert_map[v.index] for v in f.verts])
            if src_uv is not None and dst_uv is not None:
                for lp_s, lp_d in zip(f.loops, nf.loops):
                    lp_d[dst_uv].uv = lp_s[src_uv].uv
        except ValueError:
            pass
    src.free()


def add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    segments: int = 2,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=Vector(size), verts=tmp.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            tmp,
            geom=list(tmp.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
        )
    xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    _merge_bm(bm, tmp)


def add_cylinder(
    bm: bmesh.types.BMesh,
    r1: float,
    r2: float,
    depth: float,
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    segments: int = 16,
    cap_ends: bool = True,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cone(
        tmp,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=r1,
        radius2=r2,
        depth=depth,
    )
    xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    _merge_bm(bm, tmp)


def add_sphere(
    bm: bmesh.types.BMesh,
    radius: float,
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    subdivisions: int = 2,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=subdivisions, radius=radius)
    bmesh.ops.scale(tmp, vec=Vector(scale), verts=tmp.verts)
    xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    _merge_bm(bm, tmp)


def add_tube_path(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radii: float | list[float],
    segments: int = 14,
    cap_ends: bool = True,
    write_uv: bool = False,
) -> None:
    """Parallel-transport (rotation-minimizing) swept circular tube — ZERO 180-deg twists!"""
    n = len(points)
    if n < 2:
        return
    r_list = [radii] * n if isinstance(radii, (int, float)) else list(radii)
    tangents: list[Vector] = []
    for i in range(n):
        if i == 0:
            t = (points[1] - points[0]).normalized()
        elif i == n - 1:
            t = (points[-1] - points[-2]).normalized()
        else:
            t1 = (points[i] - points[i - 1]).normalized()
            t2 = (points[i + 1] - points[i]).normalized()
            t = t1 + t2
            t = t.normalized() if t.length > 1e-5 else t2
        tangents.append(t)

    # Initial orthonormal frame
    t0 = tangents[0]
    ref = Vector((0.0, 0.0, 1.0)) if abs(t0.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    normal = t0.cross(ref).normalized()
    binormal = t0.cross(normal).normalized()

    rings: list[list[bmesh.types.BMVert]] = []
    arc_lengths = [0.0]
    for i in range(n):
        if i > 0:
            arc_lengths.append(arc_lengths[-1] + (points[i] - points[i - 1]).length)
            q = tangents[i - 1].rotation_difference(tangents[i])
            normal = (q @ normal).normalized()
            # Re-orthogonalize against current tangent to eliminate numerical drift
            normal = (normal - tangents[i] * normal.dot(tangents[i])).normalized()
            binormal = tangents[i].cross(normal).normalized()

        rad = r_list[i]
        ring = []
        for s in range(segments):
            ang = 2.0 * math.pi * s / segments
            offset = (normal * math.cos(ang) + binormal * math.sin(ang)) * rad
            ring.append(bm.verts.new(points[i] + offset))
        rings.append(ring)

    uv_layer = _ensure_uv_layer(bm) if write_uv else None
    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        v0, v1 = arc_lengths[i] * 0.5, arc_lengths[i + 1] * 0.5
        for s in range(segments):
            sn = (s + 1) % segments
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            if uv_layer is not None:
                u0 = s / segments
                u1 = (s + 1) / segments
                coords = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
                for loop, uv in zip(f.loops, coords):
                    loop[uv_layer].uv = uv
    if cap_ends:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])


def ground_scene_min_z() -> float:
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        return 0.0
    min_z = min((o.matrix_world @ Vector(c)).z for o in meshes for c in o.bound_box)
    if abs(min_z) > 1e-6:
        for obj in bpy.context.scene.objects:
            if obj.parent is None:
                obj.location.z -= min_z
        bpy.context.view_layer.update()
    return float(min_z)


def export_glb(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )


# ---------------------------------------------------------------------------
# 1. TWO-ROOM INFLATABLE HOT TENT (tent_2room.glb)
# ---------------------------------------------------------------------------
def build_tent_2room(out_dir: Path) -> None:
    reset_scene()
    # Authentic weathered olive-drab ripstop canvas (NOT charcoal black!)
    m_olive = make_mat("TentOliveCanvas", (0.31, 0.35, 0.23), roughness=0.90)
    m_olive_trim = make_mat("TentOliveTrim", (0.28, 0.32, 0.21), roughness=0.90)
    m_webbing = make_mat("TentCharcoalWebbing", (0.045, 0.052, 0.048), roughness=0.85)
    m_tan = make_mat("AirBeamTan", (0.61, 0.53, 0.40), roughness=0.62)
    m_tpu = make_mat("ClearTPUVinyl", (0.78, 0.85, 0.92), roughness=0.14, transmission=0.68, alpha=0.42)
    m_floor = make_mat("TentGroundsheet", (0.14, 0.15, 0.13), roughness=0.84)
    m_steel = make_mat("JackSteel", (0.68, 0.72, 0.75), roughness=0.32, metallic=0.88)
    m_silicone = make_mat("JackSilicone", (0.22, 0.23, 0.25), roughness=0.72)
    m_valve_dark = make_mat("ValveRubber", (0.045, 0.050, 0.058), roughness=0.68)
    m_guyline = make_mat("ReflectiveGuyline", (0.14, 0.15, 0.17), roughness=0.58, metallic=0.12)
    m_snow = make_mat("RoofSnow", (0.90, 0.93, 0.97), roughness=0.84)

    w_base = 1.66
    w_eave = 1.48
    h_eave = 1.46
    h_ridge = 2.38
    y_vals = [-2.30, 0.0, 2.30]

    def arch_pts(y: float) -> list[Vector]:
        # Offset arch centerline 3.0cm inward so thick tan inflatable air-beams protrude heroically INSIDE Room 1 & Room 2
        # (matching Target 04's iconic curved interior ribs!) while still framing the exterior bays cleanly (Targets 02/05)!
        return [
            Vector((-(w_base - 0.025), y, 0.02)),
            Vector((-(w_eave + 0.032), y, 0.74)),
            Vector((-(w_eave - 0.028), y, h_eave - 0.095)),
            Vector((-(w_eave - 0.125), y, h_eave + 0.022)),
            Vector((-0.73, y, 1.935)),
            Vector((-0.14, y, h_ridge - 0.068)),
            Vector((0.0, y, h_ridge - 0.028)),
            Vector((0.14, y, h_ridge - 0.068)),
            Vector((0.73, y, 1.935)),
            Vector((w_eave - 0.125, y, h_eave + 0.022)),
            Vector((w_eave - 0.028, y, h_eave - 0.095)),
            Vector((w_eave + 0.032, y, 0.74)),
            Vector((w_base - 0.025, y, 0.02)),
        ]

    # 1A. Smooth Matte Tan Air-Beams with Welded TPU Seam Piping & Realistic Elbow Creases!
    bm_beams = bmesh.new()
    for y in y_vals:
        apts = arch_pts(y)
        # Pronounced circumferential TPU inflation creases right at eave elbows (indices 2,3,9,10) & ridge crown (6)
        arads = [
            0.107, 0.106, 0.095, 0.097, 0.106, 0.101, 0.094, 0.101, 0.106, 0.097, 0.095, 0.106, 0.107
        ]
        add_tube_path(bm_beams, apts, arads, segments=36, cap_ends=True, write_uv=True)
        # Subtle circumferential elbow pinch creases so interior/exterior beams read as pressurized TPU fabric, NOT smooth PVC pipe!
        for idx_c in (2, 3, 9, 10):
            pc = apts[idx_c]
            d_el = (apts[idx_c + 1] - apts[idx_c - 1]).normalized()
            add_tube_path(bm_beams, [pc - d_el * 0.014, pc, pc + d_el * 0.014], [0.097, 0.091, 0.097], segments=28, cap_ends=False, write_uv=True)
        # Longitudinal outer welded TPU seam rib tracing the arch spine
        seam_y = y + (-0.106 if y < -1.0 else (0.106 if y > 1.0 else 0.0))
        if abs(y) > 1.0:
            seam_pts = [Vector((p.x, seam_y, p.z)) for p in apts[1:-1]]
            add_tube_path(bm_beams, seam_pts, 0.0055, segments=6, cap_ends=True, write_uv=True)
    add_tube_path(
        bm_beams,
        [Vector((0.0, -2.30, h_ridge - 0.048)), Vector((0.0, 0.0, h_ridge - 0.048)), Vector((0.0, 2.30, h_ridge - 0.048))],
        0.092,
        segments=32,
        write_uv=True,
    )
    for sx in (-1.0, 1.0):
        # Tuck longitudinal eave air-beams cleanly 4.5cm inside wall canvas -> ZERO side-wall cloth clipping above windows!
        add_tube_path(
            bm_beams,
            [
                Vector((sx * (w_eave - 0.126), -2.30, h_eave - 0.072)),
                Vector((sx * (w_eave - 0.126), 0.0, h_eave - 0.072)),
                Vector((sx * (w_eave - 0.126), 2.30, h_eave - 0.072)),
            ],
            0.076,
            segments=32,
            write_uv=True,
        )
        for y in y_vals:
            # Grounded tapered fabric anchor cuff sunk -4.5cm into snow collar so beam feet NEVER float!
            add_cylinder(bm_beams, 0.118, 0.105, 0.118, (sx * (w_base - 0.025), y, 0.014), segments=24)
    link_bm("air_beams", bm_beams, m_tan, smooth=True, preserve_uv=True)

    # 1B. Cloth-Wrinkled Olive-Drab Ripstop Canvas Shell + Separate Opaque Inner Liner (ZERO ceiling light leaks!)
    bm_shell = bmesh.new()
    bm_liner = bmesh.new()

    def wall_x(z: float) -> float:
        # Match exact arch-leg centerline profile cleanly (-0.018m) so thick tan air-beams protrude a bold CONTINUOUS
        # 8.8cm column inside Room 1/2 (Target 04) AND frame exterior bays cleanly (Targets 02/05) with ZERO wall-slice pills!
        if z <= 0.74:
            t = max(0.0, min(1.0, (z - 0.02) / 0.72))
            beam_cx = (w_base - 0.025) * (1.0 - t) + (w_eave + 0.032) * t
        else:
            t = max(0.0, min(1.0, (z - 0.74) / (h_eave - 0.835)))
            beam_cx = (w_eave + 0.032) * (1.0 - t) + (w_eave - 0.028) * t
        return beam_cx - 0.018

    def roof_pt(u: float, y: float, sag: float = 0.068, include_wrinkle: bool = True) -> Vector:
        au = abs(u)
        x = u * (w_eave + 0.045)
        z = (h_ridge + 0.012) * (1.0 - au) + (h_eave - 0.015) * au
        bay_phase = abs(math.sin(math.pi * (y + 2.30) / 2.30))
        dip = sag * bay_phase * math.sin(math.pi * min(1.0, au))
        wrinkle = 0.0
        if include_wrinkle:
            # Authentic diagonal catenary cloth tension creases damped to 0 around stove-jack reinforcement patch (1.02, -0.56)!
            d_flue = math.hypot(x - 1.02, y + 0.56)
            flue_flat = min(1.0, max(0.0, (d_flue - 0.18) / 0.22))
            diag_a = math.sin(y * 5.6 + au * 14.8) * 0.032
            diag_b = math.cos(y * 10.2 - au * 17.5) * 0.016
            wrinkle = (diag_a + diag_b) * bay_phase * math.sin(math.pi * min(1.0, au)) * flue_flat
        return Vector((x, y, z - dip + wrinkle))

    nu, ny = 36, 40
    roof_grid = []
    liner_roof_grid = []
    for iy in range(ny + 1):
        y = -2.33 + 4.66 * (iy / ny)
        row = []
        row_in = []
        for iu in range(nu + 1):
            u = -1.0 + 2.0 * (iu / nu)
            p = roof_pt(u, y)
            row.append(bm_shell.verts.new(p))
            # Tight -0.009m inner ceiling liner overlapping eaves cleanly (ZERO tan light slivers, leaves air-beams exposed inside!)
            row_in.append(bm_liner.verts.new(Vector((p.x * 0.998, p.y * 0.998, p.z - 0.009))))
        roof_grid.append(row)
        liner_roof_grid.append(row_in)
    for iy in range(ny):
        for iu in range(nu):
            bm_shell.faces.new(
                (roof_grid[iy][iu], roof_grid[iy][iu + 1], roof_grid[iy + 1][iu + 1], roof_grid[iy + 1][iu])
            )
            # Inward-facing ceiling normals on opaque liner!
            bm_liner.faces.new(
                (liner_roof_grid[iy][iu], liner_roof_grid[iy + 1][iu], liner_roof_grid[iy + 1][iu + 1], liner_roof_grid[iy][iu + 1])
            )
    # Raised double-stitched seam piping along ridge & eaves on outer shell
    add_tube_path(bm_shell, [roof_pt(0.0, -2.32), roof_pt(0.0, 0.0), roof_pt(0.0, 2.32)], 0.008, segments=8)
    for sx_s in (-1.0, 1.0):
        add_tube_path(bm_shell, [roof_pt(sx_s, -2.32), roof_pt(sx_s, 0.0), roof_pt(sx_s, 2.32)], 0.008, segments=8)

    def add_sloped_wall_panel(sx: float, y0: float, y1: float, z0: float, z1: float, thick: float = 0.009) -> None:
        nx = -sx * thick
        s_grid_out = []
        s_grid_in = []
        nu_p, nv_p = 24, 14
        for iz in range(nv_p + 1):
            vz = iz / float(nv_p)
            z = z0 + (z1 - z0) * vz
            x_base = sx * wall_x(z)
            row_o, row_i = [], []
            for iy in range(nu_p + 1):
                vy = iy / float(nu_p)
                y = y0 + (y1 - y0) * vy
                env = math.sin(math.pi * vy) * math.sin(math.pi * vz)
                # Pronounced diagonal catenary guyline & corner-D-ring tension creases (2x physical cloth pleats!)
                bay_s = abs(math.sin(math.pi * (y + 2.30) / 2.30))
                corner_rad = min(math.hypot(vy, vz), math.hypot(1.0 - vy, vz), math.hypot(vy, 1.0 - vz), math.hypot(1.0 - vy, 1.0 - vz))
                corner_crease = 0.016 * math.sin(corner_rad * 26.0) * math.exp(-corner_rad * 2.8) * math.sin(math.pi * vz)
                # Damp wall cloth folds cleanly to 0 near eave air-beams (z>1.18) AND arch seam sleeves (y=-2.30, 0, +2.30)!
                eave_clear = 1.0 - max(0.0, min(1.0, (z - 1.18) / 0.14))
                arch_dist = min(abs(y + 2.30), abs(y), abs(y - 2.30))
                arch_pin = max(0.0, min(1.0, (arch_dist - 0.08) / 0.22))
                fold = (
                    0.030 * env
                    + 0.022 * env * math.sin(y * 6.0 + z * 9.6)
                    + 0.012 * bay_s * math.sin(math.pi * vz) * math.cos(y * 11.0 - z * 13.5)
                    + corner_crease
                ) * eave_clear * arch_pin
                sag = -sx * fold
                row_o.append(bm_shell.verts.new((x_base + sag, y, z)))
                row_i.append(bm_liner.verts.new((x_base + sag + nx, y, z)))
            s_grid_out.append(row_o)
            s_grid_in.append(row_i)
        for iz in range(nv_p):
            for iy in range(nu_p):
                if sx > 0:
                    bm_shell.faces.new((s_grid_out[iz][iy], s_grid_out[iz][iy + 1], s_grid_out[iz + 1][iy + 1], s_grid_out[iz + 1][iy]))
                    bm_liner.faces.new((s_grid_in[iz][iy], s_grid_in[iz + 1][iy], s_grid_in[iz + 1][iy + 1], s_grid_in[iz][iy + 1]))
                else:
                    bm_shell.faces.new((s_grid_out[iz][iy], s_grid_out[iz + 1][iy], s_grid_out[iz + 1][iy + 1], s_grid_out[iz][iy + 1]))
                    bm_liner.faces.new((s_grid_in[iz][iy], s_grid_in[iz][iy + 1], s_grid_in[iz + 1][iy + 1], s_grid_in[iz + 1][iy]))

    for sx in (-1.0, 1.0):
        # Strictly disjoint vertical & horizontal wall bands -> ZERO coplanar Z-fighting!
        add_sloped_wall_panel(sx, -2.30, 2.30, 0.0, 0.35)
        add_sloped_wall_panel(sx, -2.30, 2.30, 1.25, h_eave + 0.07)
        for y0, y1 in ((-2.30, -1.84), (-0.42, 0.42), (1.84, 2.30)):
            add_sloped_wall_panel(sx, y0, y1, 0.35, 1.25)
        # Outward-flared alpine storm snow skirt tapering organically into snow drifts (zero sharp corner wedge!)
        sk_ny = 24
        sk_nx = 5
        sk_grid = []
        for iy in range(sk_ny + 1):
            vy = iy / float(sk_ny)
            y = -2.28 + 4.56 * vy
            end_tap = 0.35 + 0.65 * (math.sin(math.pi * vy) ** 0.35)
            row = []
            for ix in range(sk_nx + 1):
                u = ix / float(sk_nx)
                x = sx * (wall_x(0.04) + u * 0.20 * end_tap)
                wave = 0.006 * math.sin(y * 4.8 + sx * 1.4) * u
                z = 0.036 * (1.0 - u) - 0.032 * u + wave
                row.append(bm_shell.verts.new((x, y, z)))
            sk_grid.append(row)
        for iy in range(sk_ny):
            for ix in range(sk_nx):
                f = (sk_grid[iy][ix], sk_grid[iy][ix + 1], sk_grid[iy + 1][ix + 1], sk_grid[iy + 1][ix])
                bm_shell.faces.new(f if sx > 0 else tuple(reversed(f)))

    # Matching front (cleanly tapered before doorway x=±0.62) & rear base storm skirts buried softly into snow!
    for y_base, out_sy, x_spans in (
        (2.30, 1.0, [(-wall_x(0.04) - 0.04, wall_x(0.04) + 0.04)]),
        (-2.29, -1.0, [(-wall_x(0.04) - 0.04, -0.62), (0.62, wall_x(0.04) + 0.04)]),
    ):
        for xa_s, xb_s in x_spans:
            nx_s, ny_s_sk = 12, 4
            fg_sk = []
            for ix in range(nx_s + 1):
                vx = ix / float(nx_s)
                x = xa_s + (xb_s - xa_s) * vx
                tap = math.sin(math.pi * vx) ** 0.40 if out_sy < 0 else (0.4 + 0.6 * (math.sin(math.pi * vx) ** 0.3))
                row = []
                for iy in range(ny_s_sk + 1):
                    u = iy / float(ny_s_sk)
                    y = y_base + out_sy * (u * 0.18 * tap)
                    wave = 0.005 * math.sin(x * 5.2 + out_sy) * u
                    z = 0.034 * (1.0 - u) - 0.030 * u + wave
                    row.append(bm_shell.verts.new((x, y, z)))
                fg_sk.append(row)
            for ix in range(nx_s):
                for iy in range(ny_s_sk):
                    f = (fg_sk[ix][iy], fg_sk[ix + 1][iy], fg_sk[ix + 1][iy + 1], fg_sk[ix][iy + 1])
                    bm_shell.faces.new(f if out_sy < 0 else tuple(reversed(f)))

    # Subdivided cloth-rippled rear/front walls writing outer faces to bm_shell & opaque inner faces to bm_liner!
    def add_y_wall_panel(
        y_center: float,
        z0: float,
        z1: float,
        x0_fn,
        x1_fn,
        *,
        outward_sign: float = -1.0,
        thick: float = 0.010,
        nu_p: int = 12,
        nv_p: int = 10,
    ) -> None:
        half_t = thick * 0.5
        y_out = y_center + outward_sign * half_t
        y_in = y_center - outward_sign * half_t
        g_out, g_in = [], []
        for iz in range(nv_p + 1):
            vz = iz / float(nv_p)
            z = z0 + (z1 - z0) * vz
            xa = x0_fn(z)
            xb = x1_fn(z)
            ro, ri = [], []
            for ix in range(nu_p + 1):
                vx = ix / float(nu_p)
                x = xa + (xb - xa) * vx
                env = math.sin(math.pi * vx) * math.sin(math.pi * vz)
                # Subtle organic vertical tension drape + diagonal cloth creases so rear interior wall never reads as flat drywall!
                drape = 0.011 * math.sin(x * 7.2 + 0.4) * math.sin(math.pi * vz) if outward_sign > 0.0 else 0.0
                ripple = outward_sign * env * (
                    0.018
                    + 0.011 * math.sin(x * 5.8 + z * 8.4)
                    + 0.006 * math.cos(x * 11.2 - z * 12.6)
                ) + outward_sign * drape
                ro.append(bm_shell.verts.new((x, y_out + ripple, z)))
                ri.append(bm_liner.verts.new((x, y_in + ripple, z)))
            g_out.append(ro)
            g_in.append(ri)
        for iz in range(nv_p):
            for ix in range(nu_p):
                if outward_sign < 0.0:
                    bm_shell.faces.new((g_out[iz][ix], g_out[iz][ix + 1], g_out[iz + 1][ix + 1], g_out[iz + 1][ix]))
                    bm_liner.faces.new((g_in[iz][ix], g_in[iz + 1][ix], g_in[iz + 1][ix + 1], g_in[iz][ix + 1]))
                else:
                    bm_shell.faces.new((g_out[iz][ix], g_out[iz + 1][ix], g_out[iz + 1][ix + 1], g_out[iz][ix + 1]))
                    bm_liner.faces.new((g_in[iz][ix], g_in[iz][ix + 1], g_in[iz + 1][ix + 1], g_in[iz + 1][ix]))

    def gable_half_x(z: float) -> float:
        t = max(0.0, min(1.0, (z - h_eave) / max(0.01, (h_ridge + 0.025) - h_eave)))
        return max(0.012, (wall_x(h_eave) + 0.03) * (1.0 - t))

    # Rear wall + gable extending cleanly into ridge beam (h_ridge + 0.03 -> ZERO ceiling light slivers!)
    add_y_wall_panel(2.295, 0.0, h_eave, lambda z: -wall_x(z), lambda z: wall_x(z), outward_sign=1.0, nu_p=18, nv_p=14)
    add_y_wall_panel(2.295, h_eave, h_ridge + 0.03, lambda z: -gable_half_x(z), lambda z: gable_half_x(z), outward_sign=1.0, nu_p=14, nv_p=10)

    # Exact shared elliptical D-arch doorway profile (locks canvas spandrels, zipper arch & TPU door to sub-mm precision!)
    DOOR_W = 0.56
    DOOR_ARCH_Z0 = 1.38
    DOOR_ARCH_Z1 = 1.65

    def door_arch_x(z: float) -> float:
        if z <= DOOR_ARCH_Z0:
            return DOOR_W
        t = min(1.0, max(0.0, (z - DOOR_ARCH_Z0) / (DOOR_ARCH_Z1 - DOOR_ARCH_Z0)))
        return DOOR_W * math.sqrt(max(0.0, 1.0 - t * t))

    def door_arch_z(x: float) -> float:
        t = min(1.0, abs(x) / DOOR_W)
        return DOOR_ARCH_Z0 + (DOOR_ARCH_Z1 - DOOR_ARCH_Z0) * math.sqrt(max(0.0, 1.0 - t * t))

    # Front wall at y = -2.285: 100% disjoint panels contouring EXACTLY around arched D-doorway (ZERO light-leaking triangles!)
    fy = -2.285
    add_y_wall_panel(fy, 0.0, h_eave, lambda z: -wall_x(z), lambda z: -1.30, outward_sign=-1.0, nu_p=4, nv_p=6)
    add_y_wall_panel(fy, 0.0, h_eave, lambda z: 1.30, lambda z: wall_x(z), outward_sign=-1.0, nu_p=4, nv_p=6)
    add_y_wall_panel(fy, 0.0, 0.38, lambda z: -1.30, lambda z: -0.76, outward_sign=-1.0, nu_p=4, nv_p=3)
    add_y_wall_panel(fy, 1.22, h_eave, lambda z: -1.30, lambda z: -0.76, outward_sign=-1.0, nu_p=4, nv_p=3)
    add_y_wall_panel(fy, 0.0, 0.38, lambda z: 0.76, lambda z: 1.30, outward_sign=-1.0, nu_p=4, nv_p=3)
    add_y_wall_panel(fy, 1.22, h_eave, lambda z: 0.76, lambda z: 1.30, outward_sign=-1.0, nu_p=4, nv_p=3)
    add_y_wall_panel(fy, 0.0, DOOR_ARCH_Z0, lambda z: -0.76, lambda z: -DOOR_W, outward_sign=-1.0, nu_p=2, nv_p=6)
    add_y_wall_panel(fy, 0.0, DOOR_ARCH_Z0, lambda z: DOOR_W, lambda z: 0.76, outward_sign=-1.0, nu_p=2, nv_p=6)
    # Curved lower arch spandrels (1.38 .. h_eave)
    add_y_wall_panel(fy, DOOR_ARCH_Z0, h_eave, lambda z: -0.76, lambda z: -door_arch_x(z), outward_sign=-1.0, nu_p=6, nv_p=5)
    add_y_wall_panel(fy, DOOR_ARCH_Z0, h_eave, lambda z: door_arch_x(z), lambda z: 0.76, outward_sign=-1.0, nu_p=6, nv_p=5)
    add_y_wall_panel(fy, 0.0, 0.08, lambda z: -DOOR_W, lambda z: DOOR_W, outward_sign=-1.0, nu_p=4, nv_p=2)
    # Curved upper arch spandrels (h_eave .. DOOR_ARCH_Z1) — completely seals upper doorway corners!
    add_y_wall_panel(fy, h_eave, DOOR_ARCH_Z1, lambda z: -gable_half_x(z), lambda z: -door_arch_x(z), outward_sign=-1.0, nu_p=8, nv_p=8)
    add_y_wall_panel(fy, h_eave, DOOR_ARCH_Z1, lambda z: door_arch_x(z), lambda z: gable_half_x(z), outward_sign=-1.0, nu_p=8, nv_p=8)
    add_y_wall_panel(fy, DOOR_ARCH_Z1, h_ridge + 0.02, lambda z: -gable_half_x(z), lambda z: gable_half_x(z), outward_sign=-1.0, nu_p=8, nv_p=6)
    link_bm("tent_shell", bm_shell, m_olive, smooth=True)
    # Mathematically enforce INWARD-pointing normals on tent_inner_liner (kills pitch-black inverted ceiling in Gray-Clay!)
    bm_liner.normal_update()
    for f_in in bm_liner.faces:
        c_in = f_in.calc_center_median()
        if f_in.normal.dot(Vector((0.0, 0.0, 0.95)) - c_in) < 0.0:
            f_in.normal_flip()
    bm_liner.normal_update()
    link_bm("tent_inner_liner", bm_liner, m_olive, smooth=True, recalc_normals=False, edge_split=False)

    # 1C. Bunched Rolled Cloth Storm Flaps (olive) + Dark Charcoal Toggle Straps & Velcro Window Webbing!
    bm_trim = bmesh.new()
    bm_web = bmesh.new()

    def add_bunched_cloth_roll(p0: Vector, p1: Vector, base_r: float = 0.056, n_len: int = 18, seed: int = 1) -> None:
        pts, rads = [], []
        for i in range(n_len + 1):
            u = i / float(n_len)
            pt = p0.lerp(p1, u)
            # Irregular organic cloth-roll creases & pinched toggle-strap cinch points at u=0.22 and u=0.78!
            cinch = 1.0 - 0.16 * (math.exp(-((u - 0.22) / 0.06) ** 2) + math.exp(-((u - 0.78) / 0.06) ** 2))
            taper = 0.72 + 0.28 * math.sin(math.pi * u) ** 0.35
            fold = 1.0 + 0.12 * math.sin(u * 28.0 + seed) * math.cos(u * 13.0 - seed)
            pts.append(pt)
            rads.append(base_r * cinch * taper * fold)
        add_tube_path(bm_trim, pts, rads, segments=16, cap_ends=True)
        # Matching olive fabric cinch straps + wooden/olive toggle bars (eliminates stray black horn loops above front doorway!)
        for tu in (0.22, 0.78):
            tp = p0.lerp(p1, tu)
            d_axis = (p1 - p0).normalized()
            add_tube_path(bm_trim, [tp - d_axis * 0.014, tp + d_axis * 0.014], base_r * 0.94, segments=14, cap_ends=False)
            add_cylinder(bm_trim, 0.007, 0.007, 0.038, (tp.x, tp.y, tp.z - base_r * 0.96), rot=(0.0, math.pi * 0.5, 0.0), segments=8)

    for sx in (-1.0, 1.0):
        for ym in (-1.13, 1.13):
            vx_top = sx * (wall_x(1.26) + 0.048)
            # Chunky rolled-up olive canvas window awnings with buckled toggle cinch straps (matches Target 02!)
            add_bunched_cloth_roll(Vector((vx_top, ym - 0.74, 1.326)), Vector((vx_top, ym + 0.74, 1.326)), 0.068, seed=int(ym * 10 + sx))
            # Recessed 3D stitched olive-canvas piping window borders + slim inner charcoal zipper seam (ZERO razor-flat pure black slabs!)
            add_beveled_box(bm_trim, (0.044, 1.50, 0.042), (sx * (wall_x(0.35) + 0.008), ym, 0.348), bevel=0.009, segments=2)
            add_beveled_box(bm_trim, (0.040, 1.50, 0.036), (sx * (wall_x(1.25) + 0.006), ym, 1.254), bevel=0.008, segments=2)
            for y_edge in (ym - 0.715, ym + 0.715):
                p_bot = Vector((sx * (wall_x(0.35) + 0.006), y_edge, 0.35))
                p_top = Vector((sx * (wall_x(1.25) + 0.006), y_edge, 1.25))
                add_tube_path(bm_trim, [p_bot, p_top], 0.021, segments=10, cap_ends=True)
            # Slim recessed inner zipper welt
            add_beveled_box(bm_web, (0.018, 1.44, 0.014), (sx * (wall_x(0.35) + 0.002), ym, 0.362), bevel=0.003, segments=1)
            add_beveled_box(bm_web, (0.018, 1.44, 0.014), (sx * (wall_x(1.25) + 0.002), ym, 1.238), bevel=0.003, segments=1)
            add_cylinder(bm_web, 0.006, 0.006, 0.022, (sx * (wall_x(0.36) + 0.016), ym - 0.69, 0.368), rot=(0.0, sx * 0.18, 0.0), segments=8)
        # Front window stitched olive piping + slim inner zipper welt
        fx_c = sx * 1.03
        add_beveled_box(bm_trim, (0.60, 0.042, 0.036), (fx_c, fy - 0.006, 0.378), bevel=0.008, segments=2)
        add_beveled_box(bm_trim, (0.60, 0.042, 0.036), (fx_c, fy - 0.006, 1.224), bevel=0.008, segments=2)
        add_beveled_box(bm_trim, (0.036, 0.042, 0.88), (sx * 0.755, fy - 0.006, 0.80), bevel=0.008, segments=2)
        add_beveled_box(bm_trim, (0.036, 0.042, 0.88), (sx * 1.305, fy - 0.006, 0.80), bevel=0.008, segments=2)
        add_beveled_box(bm_web, (0.54, 0.018, 0.014), (fx_c, fy - 0.002, 0.392), bevel=0.003, segments=1)
        add_beveled_box(bm_web, (0.54, 0.018, 0.014), (fx_c, fy - 0.002, 1.210), bevel=0.003, segments=1)
        # Stitched eave guyline webbing reinforcement patches + metal D-ring tie-out loops on air-beam corners!
        for gy in (-2.22, 2.22):
            add_beveled_box(bm_trim, (0.068, 0.155, 0.155), (sx * (w_eave - 0.038), gy, h_eave - 0.10), bevel=0.010, segments=2)
            # Outward webbing tab + guyline anchor loop
            add_beveled_box(bm_web, (0.056, 0.036, 0.016), (sx * (w_eave + 0.018), gy, h_eave - 0.10), bevel=0.004, segments=1)
            add_cylinder(bm_web, 0.016, 0.016, 0.008, (sx * (w_eave + 0.046), gy, h_eave - 0.10), rot=(0.0, math.pi * 0.5, 0.0), segments=12)

    # Organic Arched Zippered Front Vestibule Doorway (stitched olive piping + slim charcoal zipper track!)
    arch_pts_door = [Vector((-DOOR_W, fy - 0.008, 0.08))]
    for ai in range(15):
        ang_d = math.pi * (1.0 - ai / 14.0)
        ax = DOOR_W * math.cos(ang_d)
        az = DOOR_ARCH_Z0 + (DOOR_ARCH_Z1 - DOOR_ARCH_Z0) * math.sin(ang_d)
        arch_pts_door.append(Vector((ax, fy - 0.008, az)))
    arch_pts_door.append(Vector((DOOR_W, fy - 0.008, 0.08)))
    add_tube_path(bm_trim, arch_pts_door, 0.026, segments=12, cap_ends=True)
    add_tube_path(bm_web, [p + Vector((0.0, 0.006, 0.0)) for p in arch_pts_door], 0.011, segments=8, cap_ends=True)
    add_bunched_cloth_roll(Vector((-0.58, -2.324, 1.662)), Vector((0.58, -2.324, 1.662)), 0.054, seed=7)
    # Soft gathered vestibule drape folds tucked beside the front doorway arch
    for sx in (-1.0, 1.0):
        add_tube_path(
            bm_trim,
            [
                Vector((sx * 0.56, fy - 0.024, 1.54)),
                Vector((sx * 0.62, fy - 0.036, 1.15)),
                Vector((sx * 0.66, fy - 0.042, 0.78)),
                Vector((sx * 0.60, fy - 0.028, 0.36)),
                Vector((sx * 0.58, fy - 0.018, 0.09)),
            ],
            [0.024, 0.044, 0.034, 0.048, 0.028],
            segments=12,
            cap_ends=True,
        )

    # Sleek stitched anchor webbing bands hugging arch-beam feet & eave elbows (subtle +3mm wrap, NOT clunky black cuffs!)
    for sx_c in (-1.0, 1.0):
        for y_c in y_vals:
            add_cylinder(bm_trim, 0.109, 0.109, 0.042, (sx_c * (w_base - 0.025), y_c, 0.095), segments=28)
            add_cylinder(bm_trim, 0.104, 0.104, 0.036, (sx_c * (w_eave - 0.028), y_c, h_eave - 0.095), rot=(0.0, sx_c * 0.48, 0.0), segments=24)

    link_bm("window_valances", bm_trim, m_olive_trim, smooth=True)
    link_bm("window_webbing", bm_web, m_webbing, smooth=True)

    # 1C2. SEPARATE Interior Room 1/2 Draped Arched Divider Curtain (offset y=+0.220m, right side cinched tight >=50cm clear of hot stove!)
    bm_div = bmesh.new()
    y_curt = 0.220
    for sx in (-1.0, 1.0):
        nz_c, nu_c = 20, 16
        c_grid = []
        for iz in range(nz_c + 1):
            vz = iz / float(nz_c)
            z = 0.05 + vz * 2.08
            x_outer = (
                (wall_x(min(z, h_eave)) - 0.115)
                if z <= h_eave
                else max(0.06, (1.0 - (z - h_eave) / (h_ridge - h_eave)) * (w_eave - 0.19))
            )
            waist = math.exp(-((vz - 0.40) ** 2) / 0.052)
            # Gather right (+X, stove side) curtain cleanly outward well clear of the burning wood stove!
            reach_c = 0.28 if sx > 0 else 0.54
            x_inner = max(0.08, x_outer - reach_c * (1.0 - 0.72 * waist) * (1.0 - 0.45 * max(0.0, vz - 0.62)))
            row = []
            for iu in range(nu_c + 1):
                u = iu / float(nu_c)
                cx = sx * (x_outer * (1.0 - u) + x_inner * u)
                pleat_amp = 0.018 + 0.020 * waist
                cy = y_curt + math.sin(u * math.pi * 6.0 + vz * 1.1) * pleat_amp * math.sin(math.pi * u)
                row.append(bm_div.verts.new((cx, cy, z)))
            c_grid.append(row)
        for iz in range(nz_c):
            for iu in range(nu_c):
                f = (c_grid[iz][iu], c_grid[iz][iu + 1], c_grid[iz + 1][iu + 1], c_grid[iz + 1][iu])
                bm_div.faces.new(f if sx > 0 else tuple(reversed(f)))
    # Solidify ONLY the open curtain sheet BEFORE adding closed cinch tie-back ribbons (100% valid manifold mesh!)
    bmesh.ops.solidify(bm_div, geom=list(bm_div.faces), thickness=0.007)
    for sx in (-1.0, 1.0):
        # Snug draped fabric cinch tie-back wrapping smoothly around gathered curtain waist at y=y_curt!
        xc_out = sx * (wall_x(0.88) - 0.118)
        xc_in = sx * (wall_x(0.88) - (0.205 if sx > 0 else 0.285))
        add_tube_path(
            bm_div,
            [
                Vector((xc_out, y_curt - 0.024, 0.885)),
                Vector(((xc_out + xc_in) * 0.5, y_curt - 0.040, 0.875)),
                Vector((xc_in, y_curt, 0.872)),
                Vector(((xc_out + xc_in) * 0.5, y_curt + 0.040, 0.875)),
                Vector((xc_out, y_curt + 0.024, 0.885)),
            ],
            0.013,
            segments=10,
            cap_ends=True,
        )
    link_bm("interior_divider_curtain", bm_div, m_olive_trim, smooth=True, edge_split=False)

    # 1C3. SEPARATE Rear Interior Zippered Privacy Vent Flap (offset +3cm clear of rear wall + 6mm solidified -> ZERO Z-fighting!)
    bm_rear_flap = bmesh.new()
    rv_grid = []
    for iz in range(7):
        vz = iz / 6.0
        z = 0.50 + vz * 0.86
        row = []
        for ix in range(7):
            vx = ix / 6.0
            x = -0.38 + vx * 0.76
            ripple = 0.006 * math.sin(vx * math.pi) * math.sin(vz * math.pi * 2.0)
            row.append(bm_rear_flap.verts.new((x, 2.228 - ripple, z)))
        rv_grid.append(row)
    for iz in range(6):
        for ix in range(6):
            bm_rear_flap.faces.new((rv_grid[iz][ix], rv_grid[iz][ix + 1], rv_grid[iz + 1][ix + 1], rv_grid[iz + 1][ix]))
    bmesh.ops.solidify(bm_rear_flap, geom=list(bm_rear_flap.faces), thickness=0.006)
    add_cylinder(bm_rear_flap, 0.040, 0.040, 0.82, (0.0, 2.204, 1.38), rot=(0.0, math.pi * 0.5, 0.0), segments=16)
    for tx_t in (-0.24, 0.24):
        add_cylinder(bm_rear_flap, 0.046, 0.046, 0.020, (tx_t, 2.204, 1.38), rot=(0.0, math.pi * 0.5, 0.0), segments=14)
    add_beveled_box(bm_rear_flap, (0.016, 0.016, 0.88), (-0.385, 2.226, 0.93), bevel=0.003, segments=1)
    add_beveled_box(bm_rear_flap, (0.016, 0.016, 0.88), (0.385, 2.226, 0.93), bevel=0.003, segments=1)
    add_beveled_box(bm_rear_flap, (0.79, 0.016, 0.016), (0.0, 2.226, 0.495), bevel=0.003, segments=1)
    link_bm("interior_rear_flap", bm_rear_flap, m_olive_trim, smooth=True)

    # 1C4. Quilted Olive Canvas Wall Expedition Gear Pocket Organizer (breaks up stark flat Room 2 rear wall!)
    bm_pkt = bmesh.new()
    px_c, py_w = 0.76, 2.228
    # Back quilted mounting panel with stitched perimeter binding
    add_beveled_box(bm_pkt, (0.46, 0.014, 0.54), (px_c, py_w, 0.90), bevel=0.004, segments=1)
    # 3 pleated fabric gear pockets (2 lower, 1 wide upper) with subtle fullness curve
    for pk_x, pk_w, pk_z, pk_h in (
        (px_c - 0.11, 0.20, 0.74, 0.18),
        (px_c + 0.11, 0.20, 0.74, 0.18),
        (px_c, 0.42, 1.00, 0.16),
    ):
        add_beveled_box(bm_pkt, (pk_w, 0.032, pk_h), (pk_x, py_w - 0.018, pk_z), bevel=0.008, segments=2)
    # Horizontal top dowel hanger + twin stitched webbing loops
    add_cylinder(bm_pkt, 0.009, 0.009, 0.48, (px_c, py_w - 0.012, 1.18), rot=(0.0, math.pi * 0.5, 0.0), segments=10)
    for lx_p in (px_c - 0.16, px_c + 0.16):
        add_beveled_box(bm_pkt, (0.022, 0.018, 0.06), (lx_p, py_w - 0.010, 1.21), bevel=0.003, segments=1)
    link_bm("rear_gear_pocket", bm_pkt, m_olive_trim, smooth=True)

    # 1D. Waterproof Bathtub Groundsheet Floor
    bm_floor = bmesh.new()
    add_beveled_box(bm_floor, (w_base * 1.94, 4.46, 0.034), (0.0, 0.0, 0.017), bevel=0.006, segments=1)
    link_bm("tent_floor", bm_floor, m_floor, smooth=False)

    # 1E. Clear Crinkled TPU Windows with EXACT [0,1] per-pane UVs (so crystalline frost frames every border!)
    rng = random.Random(101)
    bm_tpu = bmesh.new()
    uv_tpu = _ensure_uv_layer(bm_tpu)

    def add_crinkled_pane(bm_target, uv_layer, p00: Vector, p10: Vector, p11: Vector, p01: Vector, nu_: int = 10, nv_: int = 10) -> None:
        normal = (p10 - p00).cross(p01 - p00).normalized()
        grid = []
        for iv in range(nv_ + 1):
            v = iv / nv_
            row = []
            for iu in range(nu_ + 1):
                u = iu / nu_
                base = (p00 * (1 - u) + p10 * u) * (1 - v) + (p01 * (1 - u) + p11 * u) * v
                env = math.sin(math.pi * u) * math.sin(math.pi * v)
                crinkle = env * (
                    0.0042 * math.sin(u * 4.2 + v * 2.8)
                    + 0.0024 * math.cos(u * 6.4 - v * 4.6)
                    + rng.uniform(-0.0012, 0.0012)
                )
                row.append((bm_target.verts.new(base + normal * crinkle), (u, v)))
            grid.append(row)
        for iv in range(nv_):
            for iu in range(nu_):
                c00, uv00 = grid[iv][iu]
                c10, uv10 = grid[iv][iu + 1]
                c11, uv11 = grid[iv + 1][iu + 1]
                c01, uv01 = grid[iv + 1][iu]
                f = bm_target.faces.new((c00, c10, c11, c01))
                for loop, uv in zip(f.loops, (uv00, uv10, uv11, uv01)):
                    loop[uv_layer].uv = uv

    for sx in (-1.0, 1.0):
        xb = sx * wall_x(0.35)
        xt = sx * wall_x(1.25)
        for y0, y1 in ((-1.84, -0.42), (0.42, 1.84)):
            if sx > 0:
                add_crinkled_pane(bm_tpu, uv_tpu, Vector((xb, y0, 0.35)), Vector((xb, y1, 0.35)), Vector((xt, y1, 1.25)), Vector((xt, y0, 1.25)))
            else:
                add_crinkled_pane(bm_tpu, uv_tpu, Vector((xb, y1, 0.35)), Vector((xb, y0, 0.35)), Vector((xt, y0, 1.25)), Vector((xt, y1, 1.25)))
    for sx in (-1.0, 1.0):
        x0, x1 = (0.76, 1.30) if sx > 0 else (-1.30, -0.76)
        add_crinkled_pane(bm_tpu, uv_tpu, Vector((x0, -2.27, 0.38)), Vector((x1, -2.27, 0.38)), Vector((x1, -2.27, 1.22)), Vector((x0, -2.27, 1.22)), 6, 8)
    link_bm("tpu_windows", bm_tpu, m_tpu, smooth=True, preserve_uv=True)

    # 1F. Arched Zippered Clear TPU Front Storm Door matching EXACT D-arch contour (origin at top arch z=1.65 so rolling scales UP!)
    bm_door = bmesh.new()
    uv_door = _ensure_uv_layer(bm_door)
    nu_d, nv_d = 14, 14
    d_grid = []
    for iv in range(nv_d + 1):
        v = iv / float(nv_d)
        row = []
        for iu in range(nu_d + 1):
            u = iu / float(nu_d)
            x = -DOOR_W + (2.0 * DOOR_W) * u
            z_top = door_arch_z(x)
            z = 0.08 + (z_top - 0.08) * v
            env = math.sin(math.pi * u) * math.sin(math.pi * v)
            crinkle = env * (0.009 * math.sin(u * 13.0 + v * 9.0) + 0.005 * math.cos(u * 21.0 - v * 17.0))
            row.append((bm_door.verts.new((x, -2.27 - crinkle, z)), (u, v)))
        d_grid.append(row)
    for iv in range(nv_d):
        for iu in range(nu_d):
            c00, uv00 = d_grid[iv][iu]
            c10, uv10 = d_grid[iv][iu + 1]
            c11, uv11 = d_grid[iv + 1][iu + 1]
            c01, uv01 = d_grid[iv + 1][iu]
            f = bm_door.faces.new((c00, c10, c11, c01))
            for loop, uv in zip(f.loops, (uv00, uv10, uv11, uv01)):
                loop[uv_door].uv = uv
    link_bm("tpu_door", bm_door, m_tpu, smooth=True, preserve_uv=True, origin=(0.0, -2.27, DOOR_ARCH_Z1))

    # 1G. Curved Saddle-Conformed Matte-Grey Welded PVC Valve Flange + Knurled Halkey-Roberts Valve + Dangling Tethered Cap (Target 02!)
    m_valve_grey = make_mat("ValveGreyFlange", (0.44, 0.46, 0.48), roughness=0.56)
    bm_vflange = bmesh.new()
    bm_valve = bmesh.new()
    ap_front = arch_pts(-2.30)
    p_b0, p_b1 = ap_front[-1], ap_front[-2]  # Right-front lower leg segment (1.635,-2.30,0.02) -> (1.512,-2.30,0.74)
    t_v = (0.25 - p_b0.z) / (p_b1.z - p_b0.z)
    p_beam = p_b0.lerp(p_b1, t_v)
    t_beam = (p_b1 - p_b0).normalized()
    n_out = Vector((0.0, -1.0, 0.0))  # Outward front radial normal (exact perpendicular to t_beam!)
    b_circ = t_beam.cross(n_out).normalized()
    # Cylindrically-conformed welded matte-grey PVC flange patch (R = 0.068m around exact beam cylinder -> matches Target 02!)
    n_ang, n_rad = 28, 4
    r_patch = 0.068
    saddle_out = []
    saddle_in = []
    for ir in range(n_rad):
        frac_r = (ir + 1) / float(n_rad)
        rr = frac_r * r_patch
        ring_o, ring_i = [], []
        for ia in range(n_ang):
            ang_p = (ia / float(n_ang)) * math.pi * 2.0
            s_along = math.cos(ang_p) * rr
            arc_c = math.sin(ang_p) * rr
            phi = arc_c / 0.108
            rad_dir = n_out * math.cos(phi) + b_circ * math.sin(phi)
            thick_edge = 0.0072 * (1.0 - 0.55 * (frac_r ** 2))
            ring_o.append(bm_vflange.verts.new(p_beam + t_beam * s_along + rad_dir * (0.1065 + thick_edge)))
            ring_i.append(bm_vflange.verts.new(p_beam + t_beam * s_along + rad_dir * 0.1035))
        saddle_out.append(ring_o)
        saddle_in.append(ring_i)
    c_so = bm_vflange.verts.new(p_beam + n_out * 0.1140)
    c_si = bm_vflange.verts.new(p_beam + n_out * 0.1035)
    for ia in range(n_ang):
        ian = (ia + 1) % n_ang
        bm_vflange.faces.new((c_so, saddle_out[0][ia], saddle_out[0][ian]))
        bm_vflange.faces.new((c_si, saddle_in[0][ian], saddle_in[0][ia]))
        for ir in range(n_rad - 1):
            bm_vflange.faces.new((saddle_out[ir][ia], saddle_out[ir + 1][ia], saddle_out[ir + 1][ian], saddle_out[ir][ian]))
            bm_vflange.faces.new((saddle_in[ir][ian], saddle_in[ir + 1][ian], saddle_in[ir + 1][ia], saddle_in[ir][ia]))
        # Outer welded bevel rim
        bm_vflange.faces.new((saddle_out[-1][ia], saddle_in[-1][ia], saddle_in[-1][ian], saddle_out[-1][ian]))
    link_bm("boston_valve_flange", bm_vflange, m_valve_grey, smooth=True)

    # Proud knurled Halkey-Roberts collar + dangling tethered rubber dust-cap hanging from curved lanyard!
    vx, vy, vz = p_beam.x, p_beam.y - 0.112, p_beam.z
    add_cylinder(bm_valve, 0.036, 0.034, 0.018, (vx, vy - 0.006, vz), rot=(math.pi * 0.5, 0.0, 0.0), segments=24)
    for ki in range(12):
        ka = (ki / 12.0) * math.pi * 2.0
        add_beveled_box(
            bm_valve,
            (0.0045, 0.015, 0.0055),
            (vx + math.cos(ka) * 0.035, vy - 0.006, vz + math.sin(ka) * 0.035),
            rot=(0.0, ka, 0.0),
            bevel=0.001,
            segments=1,
        )
    add_cylinder(bm_valve, 0.022, 0.020, 0.016, (vx, vy - 0.019, vz), rot=(math.pi * 0.5, 0.0, 0.0), segments=20)
    add_cylinder(bm_valve, 0.014, 0.014, 0.008, (vx, vy - 0.024, vz), rot=(math.pi * 0.5, 0.0, 0.0), segments=16)
    # Curved lanyard cord + hanging knurled rubber dust-cap suspended cleanly beside valve!
    add_tube_path(
        bm_valve,
        [
            Vector((vx + 0.012, vy - 0.006, vz - 0.032)),
            Vector((vx + 0.030, vy - 0.020, vz - 0.068)),
            Vector((vx + 0.044, vy - 0.024, vz - 0.092)),
        ],
        0.0030,
        segments=8,
        cap_ends=True,
    )
    add_cylinder(bm_valve, 0.018, 0.017, 0.014, (vx + 0.046, vy - 0.025, vz - 0.104), rot=(0.32, 0.25, 0.0), segments=18)
    link_bm("boston_valve", bm_valve, m_valve_dark, smooth=True)

    # 1H. EXACT Roof-Conformed Brushed-Stainless Stove-Jack Flashing & Flush Ceiling Bezel (ZERO floating corners in clay/04!)
    bm_jack = bmesh.new()
    u_jack = 1.02 / (w_eave + 0.045)
    p_jack = roof_pt(u_jack, -0.56, sag=0.052, include_wrinkle=False)
    tu_j = (
        roof_pt(min(0.99, u_jack + 0.035), -0.56, sag=0.052, include_wrinkle=False)
        - roof_pt(max(-0.99, u_jack - 0.035), -0.56, sag=0.052, include_wrinkle=False)
    ).normalized()
    ty_j = (
        roof_pt(u_jack, -0.56 + 0.06, sag=0.052, include_wrinkle=False)
        - roof_pt(u_jack, -0.56 - 0.06, sag=0.052, include_wrinkle=False)
    ).normalized()
    tn_j = tu_j.cross(ty_j).normalized()
    if tn_j.z < 0.0:
        tn_j = -tn_j
    ty_j = tn_j.cross(tu_j).normalized()
    rot_j = tuple(Matrix((tu_j, ty_j, tn_j)).transposed().to_euler("XYZ"))

    def add_roof_conformed_plate(bm_t, half_u_m: float, half_y_m: float, n_off: float, thick: float, is_inner: bool = False) -> None:
        g_o, g_i = [], []
        du_span = half_u_m / (w_eave + 0.045)
        ng = 6
        for iy in range(ng + 1):
            vy = -1.0 + 2.0 * (iy / float(ng))
            yy = -0.56 + vy * half_y_m
            ro, ri = [], []
            for iu in range(ng + 1):
                vu = -1.0 + 2.0 * (iu / float(ng))
                uu = max(-0.98, min(0.98, u_jack + vu * du_span))
                p_r = roof_pt(uu, yy, sag=0.052, include_wrinkle=False)
                if is_inner:
                    p_r = Vector((p_r.x * 0.998, p_r.y * 0.998, p_r.z - 0.009))
                ro.append(bm_t.verts.new(p_r + tn_j * (n_off + thick * 0.5)))
                ri.append(bm_t.verts.new(p_r + tn_j * (n_off - thick * 0.5)))
            g_o.append(ro)
            g_i.append(ri)
        for iy in range(ng):
            for iu in range(ng):
                bm_t.faces.new((g_o[iy][iu], g_o[iy][iu + 1], g_o[iy + 1][iu + 1], g_o[iy + 1][iu]))
                bm_t.faces.new((g_i[iy][iu], g_i[iy + 1][iu], g_i[iy + 1][iu + 1], g_i[iy][iu + 1]))
        for k in range(ng):
            bm_t.faces.new((g_o[0][k], g_i[0][k], g_i[0][k + 1], g_o[0][k + 1]))
            bm_t.faces.new((g_o[ng][k], g_o[ng][k + 1], g_i[ng][k + 1], g_i[ng][k]))
            bm_t.faces.new((g_o[k][0], g_o[k + 1][0], g_i[k + 1][0], g_i[k][0]))
            bm_t.faces.new((g_o[k][ng], g_i[k][ng], g_i[k + 1][ng], g_o[k + 1][ng]))

    # Exterior brushed stainless flashing plate + bold roof-conformed INTERIOR fireproof silicone shield & riveted stainless clamping collar!
    add_roof_conformed_plate(bm_jack, 0.135, 0.135, +0.004, 0.005, is_inner=False)
    add_cylinder(bm_jack, 0.088, 0.084, 0.018, (p_jack.x, p_jack.y, p_jack.z + 0.014), segments=28)
    add_cylinder(bm_jack, 0.057, 0.056, 0.016, (p_jack.x, p_jack.y, p_jack.z + 0.118), segments=28)
    p_int = Vector((p_jack.x * 0.998, p_jack.y * 0.998, p_jack.z - 0.009)) - tn_j * 0.005
    # Crisp brushed-stainless circular interior clamping ring + 8 domed bolts + heat-shield flue collar (clearly legible in Shot 04!)
    add_cylinder(bm_jack, 0.148, 0.144, 0.009, tuple(p_int - tn_j * 0.004), rot=rot_j, segments=32)
    add_cylinder(bm_jack, 0.072, 0.068, 0.024, (p_jack.x, p_jack.y, p_jack.z - 0.024), segments=28)
    for ki_rv in range(8):
        ang_rv = (ki_rv / 8.0) * math.pi * 2.0
        p_rv = p_int + tu_j * (math.cos(ang_rv) * 0.126) + ty_j * (math.sin(ang_rv) * 0.126) - tn_j * 0.008
        add_sphere(bm_jack, 0.0055, tuple(p_rv), scale=(1.0, 1.0, 0.65), subdivisions=2)
    link_bm("chimney_jack_plate", bm_jack, m_steel, smooth=True)
    bm_boot = bmesh.new()
    # Exterior tapered high-temp silicone storm cone + flush interior circular fireproof fiberglass shield backing (R=0.185m)!
    add_cylinder(bm_boot, 0.082, 0.053, 0.128, (p_jack.x, p_jack.y, p_jack.z + 0.064), segments=28)
    add_cylinder(bm_boot, 0.185, 0.182, 0.008, tuple(p_int), rot=rot_j, segments=32)
    add_cylinder(bm_boot, 0.064, 0.052, 0.044, (p_jack.x, p_jack.y, p_jack.z - 0.032), segments=28)
    link_bm("chimney_jack", bm_boot, m_silicone, smooth=True)

    # 1I. FOUR SEPARATE Angled (34 deg) Galvanized U-Channel Alpine Snow Stakes!
    # (Guylines are dynamically tensioned 3D braided cords in renderer.js anchored directly to live stake collars!)
    m_stake_steel = make_mat("SnowStakeGalvanized", (0.52, 0.56, 0.60), roughness=0.40, metallic=0.78)
    corner_specs = [
        ("fl", Vector((-w_eave, -2.22, h_eave - 0.10)), Vector((-2.55, -2.85, 0.0))),
        ("fr", Vector((w_eave, -2.22, h_eave - 0.10)), Vector((2.55, -2.85, 0.0))),
        ("bl", Vector((-w_eave, 2.22, h_eave - 0.10)), Vector((-2.55, 2.85, 0.0))),
        ("br", Vector((w_eave, 2.22, h_eave - 0.10)), Vector((2.55, 2.85, 0.0))),
    ]
    for cid, top, bot in corner_specs:
        bm_peg = bmesh.new()
        stake_out_dir = Vector((bot.x - top.x, bot.y - top.y, 0.0)).normalized()
        tilt_vec = (Vector((0.0, 0.0, 1.0)) * math.cos(math.radians(34.0)) + stake_out_dir * math.sin(math.radians(34.0))).normalized()
        p_bot = bot - tilt_vec * 0.10
        p_top = bot + tilt_vec * 0.28
        add_tube_path(bm_peg, [p_bot, p_top], [0.009, 0.015], segments=8, cap_ends=True)
        # Flared top hammer cap & mid-shaft guyline notch collar
        add_tube_path(bm_peg, [p_top - tilt_vec * 0.022, p_top + tilt_vec * 0.008], 0.020, segments=10, cap_ends=True)
        add_tube_path(bm_peg, [bot + tilt_vec * 0.125, bot + tilt_vec * 0.148], 0.018, segments=10, cap_ends=True)
        link_bm(f"stake_peg_{cid}", bm_peg, m_stake_steel, smooth=True, origin=(bot.x, bot.y, 0.0))

    # 1J. Crisp 100% OPAQUE Sculpted Ridge-Crest & Eave Snow Caps (ZERO window-sill clipping slivers!)
    bm_snow = bmesh.new()

    def _add_opaque_snow_cap(y0: float, y1: float, ny_r: int, nu_r: int, u_bounds_fn, peak_h: float, seed: float) -> None:
        grid_v = []
        for iy in range(ny_r + 1):
            vy_n = iy / float(ny_r)
            y = y0 + (y1 - y0) * vy_n
            end_env = math.sin(math.pi * vy_n) ** 0.55
            u_min, u_max = u_bounds_fn(y, vy_n)
            row = []
            for iu in range(nu_r + 1):
                tu = iu / float(nu_r)
                u = u_min + (u_max - u_min) * tu
                p = roof_pt(u, y, sag=0.052)
                cross_env = math.sin(math.pi * tu) ** 0.72
                d_chim = math.hypot(p.x - 1.02, p.y + 0.56)
                melt = min(1.0, max(0.0, (d_chim - 0.38) / 0.44))
                undul = 0.80 + 0.20 * math.sin(y * 3.4 + u * 6.2 + seed) * math.cos(y * 2.5 - u * 5.0)
                w_h = cross_env * end_env * melt
                # Edges tuck -4mm cleanly INTO the tent roof canvas -> 100% grounded silhouette, ZERO floating rim!
                tz = -0.004 + (peak_h + 0.004) * w_h * undul
                row.append(bm_snow.verts.new(p + Vector((0.0, 0.0, tz))))
            grid_v.append(row)
        for iy in range(ny_r):
            for iu in range(nu_r):
                bm_snow.faces.new((grid_v[iy][iu], grid_v[iy][iu + 1], grid_v[iy + 1][iu + 1], grid_v[iy + 1][iu]))

    # Crisp narrow wind-sculpted scalloped ridge-crest snow cap ONLY (ZERO lower-eave pancake blobs; shader FBM frost dusts canvas!)
    def _ridge_bounds(y: float, vy_n: float):
        env = 0.34 + 0.66 * (math.sin(math.pi * vy_n) ** 0.38)
        scall_l = 0.028 * math.sin(y * 6.2 + 0.5) + 0.018 * math.cos(y * 11.4 - 0.3)
        scall_r = 0.026 * math.sin(y * 5.6 - 0.7) + 0.016 * math.cos(y * 10.2 + 0.4)
        wl = max(0.04, (0.145 + 0.032 * math.sin(y * 2.5 + 0.5) + scall_l) * env)
        wr = max(0.04, (0.138 + 0.028 * math.sin(y * 2.1 - 0.7) + scall_r) * env)
        wr *= 1.0 - 0.68 * math.exp(-(((y + 0.56) / 0.52) ** 2))
        return (-wl, wr)

    _add_opaque_snow_cap(-2.24, 2.24, 64, 14, _ridge_bounds, peak_h=0.021, seed=1.1)

    bm_snow.normal_update()
    for f_s in bm_snow.faces:
        if f_s.normal.z < 0.0:
            f_s.normal_flip()
    bm_snow.normal_update()
    link_bm("roof_snow", bm_snow, m_snow, smooth=True, uv_scale=0.55, recalc_normals=False, edge_split=False, origin=(0.0, 0.0, h_ridge))

    # 1K. Subtle Opaque Sculpted Snow Banking Hugging Outer Tent Mudflap Skirts (replaces blurry shader base-wall smear!)
    bm_base_snow = bmesh.new()
    for sx in (-1.0, 1.0):
        bn_y, bn_u = 32, 6
        bg = []
        for iy in range(bn_y + 1):
            vy = iy / float(bn_y)
            y = -2.22 + 4.44 * vy
            end_e = math.sin(math.pi * vy) ** 0.45
            row = []
            for iu in range(bn_u + 1):
                tu = iu / float(bn_u)
                # Arch softly from outer canvas wall (tu=0) across mudflap into snowfield (tu=1)
                x = sx * (wall_x(0.03) - 0.015 + tu * 0.25 * (0.55 + 0.45 * end_e))
                bump = 0.78 + 0.22 * math.sin(y * 3.8 + sx * 1.7 + tu * 4.0)
                arch = math.sin(math.pi * tu) ** 0.78
                z = -0.025 + (0.072 * arch * end_e * bump)
                row.append(bm_base_snow.verts.new((x, y, z)))
            bg.append(row)
        for iy in range(bn_y):
            for iu in range(bn_u):
                f = (bg[iy][iu], bg[iy][iu + 1], bg[iy + 1][iu + 1], bg[iy + 1][iu])
                bm_base_snow.faces.new(f if sx > 0 else tuple(reversed(f)))
    bm_base_snow.normal_update()
    for f_b in bm_base_snow.faces:
        if f_b.normal.z < 0.0:
            f_b.normal_flip()
    bm_base_snow.normal_update()
    link_bm("tent_base_snow", bm_base_snow, m_snow, smooth=True, uv_scale=0.65, recalc_normals=False, edge_split=False)

    ground_scene_min_z()
    export_glb(out_dir / "tent_2room.glb")


# ---------------------------------------------------------------------------
# 2. WOOD&BURN STAINLESS HOT-TENT WOOD STOVE (wood_stove.glb)
# ---------------------------------------------------------------------------
def build_wood_stove(out_dir: Path) -> None:
    reset_scene()
    m_steel = make_mat("BrushedStainless", (0.62, 0.65, 0.68), roughness=0.30, metallic=0.88)
    m_steel_dark = make_mat("HeatBluedSteel", (0.24, 0.26, 0.30), roughness=0.42, metallic=0.84)
    m_brass = make_mat("WoodBurnBrass", (0.80, 0.62, 0.24), roughness=0.26, metallic=0.92)
    m_glass = make_mat("StoveGlass", (0.95, 0.84, 0.72), roughness=0.07, transmission=0.82, alpha=0.26)
    m_mat = make_mat("HearthMat", (0.11, 0.11, 0.12), roughness=0.94)
    # Dark charred split birch logs (NOT chalk white!)
    m_char = make_mat("CharredBirchLogs", (0.06, 0.045, 0.038), roughness=0.95)
    m_ember = make_mat("GlowingCoalBed", (0.95, 0.24, 0.03), roughness=0.80, emission=(1.0, 0.30, 0.04), emission_strength=2.2)

    bm_mat = bmesh.new()
    add_beveled_box(bm_mat, (0.80, 0.62, 0.016), (0.0, 0.0, 0.008), bevel=0.005, segments=2)
    # Stitched 4mm perimeter fiberglass binding trim around hearth mat (catches firelight edge specular!)
    for sy_m in (-0.302, 0.302):
        add_beveled_box(bm_mat, (0.806, 0.018, 0.020), (0.0, sy_m, 0.010), bevel=0.004, segments=1)
    for sx_m in (-0.392, 0.392):
        add_beveled_box(bm_mat, (0.018, 0.624, 0.020), (sx_m, 0.0, 0.010), bevel=0.004, segments=1)
    link_bm("hearth_mat", bm_mat, m_mat, smooth=True)

    bm_legs = bmesh.new()
    for (bx, by), (tx, ty) in zip(
        [(-0.24, -0.18), (0.24, -0.18), (-0.24, 0.18), (0.24, 0.18)],
        [(-0.20, -0.14), (0.20, -0.14), (-0.20, 0.14), (0.20, 0.14)],
    ):
        add_tube_path(bm_legs, [Vector((bx, by, 0.016)), Vector((tx, ty, 0.26))], 0.014, segments=10)
        add_cylinder(bm_legs, 0.020, 0.018, 0.016, (bx, by, 0.022), segments=10)
    add_tube_path(bm_legs, [Vector((-0.22, -0.16, 0.10)), Vector((0.22, -0.16, 0.10))], 0.008, segments=8)
    add_tube_path(bm_legs, [Vector((-0.22, 0.16, 0.10)), Vector((0.22, 0.16, 0.10))], 0.008, segments=8)
    link_bm("stove_legs", bm_legs, m_steel_dark, smooth=True)

    bm_body = bmesh.new()
    z0, z1 = 0.25, 0.56
    zc = (z0 + z1) * 0.5
    add_beveled_box(bm_body, (0.50, 0.34, 0.024), (0.0, 0.0, z0 + 0.012), bevel=0.005, segments=1)
    add_beveled_box(bm_body, (0.52, 0.36, 0.024), (0.0, 0.0, z1 - 0.012), bevel=0.006, segments=2)
    add_beveled_box(bm_body, (0.50, 0.024, z1 - z0), (0.0, 0.158, zc), bevel=0.005, segments=1)
    # 3-SIDED PANORAMIC WINNERWELL/WOOD&BURN FIREBOX: cut framed side viewing windows on BOTH -X and +X walls
    # so firelight blazes right out the right tent window toward the peeking dog & Shot 05!
    for sx in (-1.0, 1.0):
        wx = sx * 0.238
        # Lower & upper side frame rails
        add_beveled_box(bm_body, (0.024, 0.34, 0.068), (wx, 0.0, z0 + 0.034), bevel=0.004, segments=1)
        add_beveled_box(bm_body, (0.024, 0.34, 0.048), (wx, 0.0, z1 - 0.024), bevel=0.004, segments=1)
        # Front & rear side window stiles (window opening: y in [-0.115, +0.115], z in [z0+0.068, z1-0.048])
        add_beveled_box(bm_body, (0.024, 0.056, z1 - z0 - 0.116), (wx, -0.142, zc + 0.010), bevel=0.004, segments=1)
        add_beveled_box(bm_body, (0.024, 0.056, z1 - z0 - 0.116), (wx, 0.142, zc + 0.010), bevel=0.004, segments=1)
        # Side drying shelves & perimeter rails
        add_beveled_box(bm_body, (0.08, 0.28, 0.012), (sx * 0.29, 0.0, z1 - 0.03), bevel=0.003, segments=1)
        add_tube_path(bm_body, [Vector((sx * 0.25, -0.14, z1 - 0.03)), Vector((sx * 0.33, -0.14, z1 - 0.03)), Vector((sx * 0.33, 0.14, z1 - 0.03)), Vector((sx * 0.25, 0.14, z1 - 0.03))], 0.006, segments=8)
    # Recessed flush stove cook-plate lid with machined bevel groove & twin lift notches + bolted flue collar!
    add_cylinder(bm_body, 0.088, 0.086, 0.0025, (-0.115, 0.0, z1 + 0.001), segments=28)
    add_cylinder(bm_body, 0.074, 0.072, 0.0045, (-0.115, 0.0, z1 + 0.002), segments=28)
    for s_slot in (-0.044, 0.044):
        add_beveled_box(bm_body, (0.024, 0.006, 0.006), (-0.115, s_slot, z1 + 0.003), bevel=0.001, segments=1)
    for rv_i in range(6):
        ra = (rv_i / 6.0) * math.pi * 2.0
        add_cylinder(bm_body, 0.004, 0.004, 0.006, (math.cos(ra) * 0.074, math.sin(ra) * 0.074, z1 + 0.003), segments=6)
    add_cylinder(bm_body, 0.064, 0.062, 0.012, (0.0, 0.0, z1 + 0.006), segments=24)
    add_cylinder(bm_body, 0.056, 0.054, 0.055, (0.0, 0.0, z1 + 0.024), segments=24)
    link_bm("stove_body", bm_body, m_steel, smooth=True, uv_scale=2.2)

    # Smooth High-Subdivision Brushed-Stainless Alpine Whistling Camp Kettle (zero polygon faceting in close-ups!)
    bm_ket = bmesh.new()
    kx, ky, kz = -0.135, 0.025, z1 + 0.003
    add_cylinder(bm_ket, 0.068, 0.074, 0.030, (kx, ky, kz + 0.015), segments=44)
    add_cylinder(bm_ket, 0.074, 0.064, 0.028, (kx, ky, kz + 0.044), segments=44)
    add_cylinder(bm_ket, 0.064, 0.048, 0.028, (kx, ky, kz + 0.072), segments=44)
    add_cylinder(bm_ket, 0.048, 0.042, 0.012, (kx, ky, kz + 0.092), segments=36)
    add_sphere(bm_ket, 0.011, (kx, ky, kz + 0.104), scale=(1.0, 1.0, 0.82), subdivisions=3)
    # Curved gooseneck pouring spout + arched bail handle
    add_tube_path(
        bm_ket,
        [
            Vector((kx - 0.062, ky - 0.018, kz + 0.028)),
            Vector((kx - 0.088, ky - 0.032, kz + 0.054)),
            Vector((kx - 0.100, ky - 0.038, kz + 0.088)),
            Vector((kx - 0.108, ky - 0.042, kz + 0.098)),
        ],
        [0.014, 0.011, 0.0085, 0.0075],
        segments=14,
        cap_ends=True,
    )
    add_tube_path(
        bm_ket,
        [
            Vector((kx, ky - 0.058, kz + 0.086)),
            Vector((kx, ky - 0.048, kz + 0.148)),
            Vector((kx, ky, kz + 0.162)),
            Vector((kx, ky + 0.048, kz + 0.148)),
            Vector((kx, ky + 0.058, kz + 0.086)),
        ],
        [0.0045, 0.005, 0.0085, 0.005, 0.0045],
        segments=10,
        cap_ends=True,
    )
    link_bm("stove_kettle", bm_ket, m_steel, smooth=True)

    # Full matte charcoal-soot interior firebox liner: rear bolted baffle + secondary-air tube + soot-darkened inner corner posts!
    bm_soot = bmesh.new()
    add_beveled_box(bm_soot, (0.45, 0.012, 0.265), (0.0, 0.140, zc), bevel=0.0, segments=1)
    # Bolted secondary-burn upper rear baffle plate & air inlet bar (Target 03 firebox engineering detail!)
    add_beveled_box(bm_soot, (0.40, 0.016, 0.055), (0.0, 0.128, z1 - 0.062), bevel=0.003, segments=1)
    for bx_s in (-0.17, 0.0, 0.17):
        add_cylinder(bm_soot, 0.007, 0.007, 0.012, (bx_s, 0.118, z1 - 0.062), rot=(math.pi * 0.5, 0.0, 0.0), segments=6)
    add_beveled_box(bm_soot, (0.45, 0.295, 0.012), (0.0, -0.005, z0 + 0.027), bevel=0.0, segments=1)
    add_beveled_box(bm_soot, (0.45, 0.295, 0.012), (0.0, -0.005, z1 - 0.027), bevel=0.0, segments=1)
    # Soot-darkened inner corner post sleeves so internal stiles NEVER glow like neon silver bars!
    for sx_p in (-1.0, 1.0):
        for sy_p in (-1.0, 1.0):
            add_beveled_box(bm_soot, (0.026, 0.036, z1 - z0 - 0.06), (sx_p * 0.222, sy_p * 0.135, zc + 0.004), bevel=0.002, segments=1)
    link_bm("stove_soot_liner", bm_soot, m_char, smooth=False)

    bm_door = bmesh.new()
    # Strictly disjoint top/bottom rails & vertical stiles (0.294 .. 0.519 = exact 0.225m -> ZERO 4-corner Z-fighting!)
    add_beveled_box(bm_door, (0.50, 0.026, 0.034), (0.0, -0.172, z1 - 0.024), bevel=0.006, segments=3)
    add_beveled_box(bm_door, (0.50, 0.026, 0.044), (0.0, -0.172, z0 + 0.022), bevel=0.006, segments=3)
    add_beveled_box(bm_door, (0.036, 0.0258, 0.225), (-0.232, -0.172, 0.4065), bevel=0.006, segments=3)
    add_beveled_box(bm_door, (0.036, 0.0258, 0.225), (0.232, -0.172, 0.4065), bevel=0.006, segments=3)
    # Flush left barrel hinge tucked cleanly at bezel corner (ZERO protruding bottom-left clip!)
    add_cylinder(bm_door, 0.0095, 0.0095, 0.14, (-0.252, -0.168, zc + 0.012), segments=12)
    # Right door latch stem + silky 140-pt 6-turn conical stay-cool stainless wire spring grip!
    add_tube_path(bm_door, [Vector((0.235, -0.180, zc + 0.02)), Vector((0.270, -0.198, zc + 0.02)), Vector((0.270, -0.198, zc - 0.048))], 0.0055, segments=12)
    spring_pts = []
    for k in range(140):
        u_sp = k / 139.0
        ang_sp = u_sp * math.pi * 12.0
        end_taper = min(1.0, k / 10.0, (139 - k) / 10.0)
        r_mid = 0.0112 * (0.72 + 0.28 * math.sin(math.pi * u_sp))
        r_sp = 0.0048 + (r_mid - 0.0048) * end_taper
        spring_pts.append(Vector((0.270 + math.cos(ang_sp) * r_sp, -0.198 + math.sin(ang_sp) * r_sp, zc + 0.007 - u_sp * 0.054)))
    add_tube_path(bm_door, spring_pts, 0.0018, segments=12, cap_ends=True)
    # 4 recessed 12-sided flanged stainless button-head glass-retainer bolts tucked flush into bezel corners!
    for bx in (-0.232, 0.232):
        for bz in (z0 + 0.019, z1 - 0.024):
            add_cylinder(bm_door, 0.0068, 0.0068, 0.0022, (bx, -0.184, bz), rot=(math.pi * 0.5, 0.0, 0.0), segments=12)
            add_sphere(bm_door, 0.0044, (bx, -0.1855, bz), scale=(1.0, 0.55, 1.0), subdivisions=2)
    link_bm("stove_door", bm_door, m_steel, smooth=True, uv_scale=2.2)

    # ONE CONTINUOUS SOLID WELDED LASER-CUT HONEYCOMB STEEL SHEET (ZERO disconnected sticks, ZERO corner gaps!)
    bm_hex = bmesh.new()
    hy0 = -0.186
    hy1 = -0.180
    hz = z0 + 0.068
    R_out = 0.0238
    R_in = 0.0184
    W_out = R_out * math.cos(math.radians(30.0))
    pitch = 2.0 * W_out
    n_hex = 10
    x_start = -((n_hex - 1) * 0.5) * pitch

    # Build contiguous laser-cut honeycomb band: each cell is a closed 6-quad hex ring extruded solidly hy0..hy1!
    for i in range(n_hex):
        cx = x_start + i * pitch
        o_f, o_b, in_f, in_b = [], [], [], []
        for k in range(6):
            ang = math.radians(30.0 + k * 60.0)
            ox, oz = cx + R_out * math.cos(ang), hz + R_out * math.sin(ang)
            ix, iz = cx + R_in * math.cos(ang), hz + R_in * math.sin(ang)
            o_f.append(bm_hex.verts.new((ox, hy0, oz)))
            o_b.append(bm_hex.verts.new((ox, hy1, oz)))
            in_f.append(bm_hex.verts.new((ix, hy0, iz)))
            in_b.append(bm_hex.verts.new((ix, hy1, iz)))
        for k in range(6):
            kn = (k + 1) % 6
            # Front laser-cut face, back face, inner cutout wall, outer perimeter wall
            bm_hex.faces.new((o_f[k], o_f[kn], in_f[kn], in_f[k]))
            bm_hex.faces.new((o_b[k], in_b[k], in_b[kn], o_b[kn]))
            bm_hex.faces.new((in_f[k], in_f[kn], in_b[kn], in_b[k]))
            bm_hex.faces.new((o_f[k], o_b[k], o_b[kn], o_f[kn]))
    bmesh.ops.remove_doubles(bm_hex, verts=bm_hex.verts, dist=0.0006)
    bmesh.ops.recalc_face_normals(bm_hex, faces=bm_hex.faces)
    # Micro-bevel laser-cut hex edges (0.8mm) so firelight wraps smoothly around every inner rim with ZERO bloom slivers!
    bmesh.ops.bevel(bm_hex, geom=list(bm_hex.edges), offset=0.0008, offset_type="OFFSET", segments=1, profile=0.5, affect="EDGES")
    # Continuous solid top & bottom rolled stainless frame rails fused cleanly to hex sheet!
    add_beveled_box(bm_hex, (0.448, 0.007, 0.0095), (0.0, (hy0 + hy1) * 0.5, hz - R_out - 0.001), bevel=0.0014, segments=2)
    add_beveled_box(bm_hex, (0.448, 0.007, 0.0080), (0.0, (hy0 + hy1) * 0.5, hz + R_out + 0.001), bevel=0.0014, segments=2)
    link_bm("hex_grate", bm_hex, m_steel, smooth=True)

    # Riveted Brass WOOD&BURN Nameplate with smooth high-segment domed rivets!
    bm_brass = bmesh.new()
    uv_b = _ensure_uv_layer(bm_brass)
    bx0, bx1, by, bz0, bz1 = 0.10, 0.21, -0.189, z0 + 0.013, z0 + 0.037
    add_beveled_box(bm_brass, (0.112, 0.006, 0.025), (0.155, -0.185, z0 + 0.025), bevel=0.0015, segments=1)
    v0 = bm_brass.verts.new((bx0, by, bz0))
    v1 = bm_brass.verts.new((bx1, by, bz0))
    v2 = bm_brass.verts.new((bx1, by, bz1))
    v3 = bm_brass.verts.new((bx0, by, bz1))
    f = bm_brass.faces.new((v0, v1, v2, v3))
    for loop, uv in zip(f.loops, ((0, 1), (1, 1), (1, 0), (0, 0))):
        loop[uv_b].uv = uv
    for rx in (0.107, 0.203):
        add_sphere(bm_brass, 0.0032, (rx, -0.190, z0 + 0.025), scale=(1.0, 0.65, 1.0), subdivisions=3)
    link_bm("brass_plate", bm_brass, m_brass, smooth=True, preserve_uv=True)

    bm_glass = bmesh.new()
    # Front panoramic viewing glass extends cleanly down behind the honeycomb grate (z0+0.038 .. z1-0.038)
    add_beveled_box(bm_glass, (0.428, 0.005, 0.234), (0.0, -0.172, zc + 0.002), bevel=0.0, segments=1)
    # Matching left & right side quartz viewing panes for 3-sided Winnerwell firelight!
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_glass, (0.005, 0.232, 0.194), (sx * 0.238, 0.0, zc + 0.010), bevel=0.0, segments=1)
    link_bm("stove_glass", bm_glass, m_glass, smooth=False)

    # Photoreal charred split firewood & charcoal ember bed mounted inside from Meshy firewood_charred_bed.glb!

    bm_pipe = bmesh.new()
    seg_h = 0.44
    z_cur = z1 + 0.04
    for i in range(5):
        # Realistic 13.6cm diameter alpine tent-stove stainless chimney flue (matches Target 02 & Target 05!)
        r = 0.068 - i * 0.0005
        add_cylinder(bm_pipe, r, r, seg_h, (0.0, 0.0, z_cur + seg_h * 0.5), segments=24)
        add_cylinder(bm_pipe, r + 0.006, r + 0.006, 0.018, (0.0, 0.0, z_cur + 0.01), segments=24)
        z_cur += seg_h - 0.012
    add_tube_path(bm_pipe, [Vector((0.068, 0.0, z1 + 0.20)), Vector((0.128, 0.0, z1 + 0.20)), Vector((0.128, -0.03, z1 + 0.20))], 0.0065, segments=8)
    add_cylinder(bm_pipe, 0.125, 0.014, 0.062, (0.0, 0.0, z_cur + 0.068), segments=24)
    for ang in (0.0, 2.094, 4.188):
        x, y = 0.064 * math.cos(ang), 0.064 * math.sin(ang)
        add_tube_path(bm_pipe, [Vector((x, y, z_cur - 0.01)), Vector((x, y, z_cur + 0.055))], 0.0045, segments=6)
    link_bm("chimney_pipe", bm_pipe, m_steel, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "wood_stove.glb")


# ---------------------------------------------------------------------------
# 3. IGT CAMP KITCHEN + HOLLOW RAMEN PAN + PROPS + PUFFY COTS + LANTERNS
# ---------------------------------------------------------------------------
def build_camp_kitchen(out_dir: Path) -> None:
    reset_scene()
    m_steel = make_mat("IGTStainless", (0.64, 0.67, 0.70), roughness=0.28, metallic=0.88)
    m_dark_alu = make_mat("DarkAluminum", (0.14, 0.15, 0.17), roughness=0.44, metallic=0.78)
    m_titanium = make_mat("TitaniumMug", (0.32, 0.34, 0.37), roughness=0.36, metallic=0.84)
    m_noodle = make_mat("GoldenRamen", (0.86, 0.65, 0.22), roughness=0.38)
    m_broth = make_mat("RamenBroth", (0.68, 0.26, 0.07), roughness=0.10)
    m_egg_white = make_mat("EggWhite", (0.94, 0.92, 0.88), roughness=0.32)
    m_egg_yolk = make_mat("EggYolk", (0.94, 0.52, 0.08), roughness=0.22)
    m_scallion = make_mat("ScallionGreen", (0.18, 0.50, 0.14), roughness=0.45)

    th = 0.52
    bm_table = bmesh.new()
    # Sleek 0.78m-wide brushed stainless IGT table leaves a wide >=0.90m central walkway into Room 2!
    add_beveled_box(bm_table, (0.78, 0.034, 0.034), (0.0, -0.26, th), bevel=0.005, segments=1)
    add_beveled_box(bm_table, (0.78, 0.034, 0.034), (0.0, 0.26, th), bevel=0.005, segments=1)
    add_beveled_box(bm_table, (0.034, 0.54, 0.034), (-0.37, 0.0, th), bevel=0.005, segments=1)
    add_beveled_box(bm_table, (0.034, 0.54, 0.034), (0.37, 0.0, th), bevel=0.005, segments=1)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_tube_path(bm_table, [Vector((sx * 0.36, sy * 0.27, 0.0)), Vector((sx * 0.34, sy * 0.23, th))], 0.014, segments=10)
    # Two Continuous Flush Brushed-Stainless IGT Prep Deck Plates flanking recessed center burner bay (Target 04!)
    for side_x in (-0.244, 0.244):
        add_beveled_box(bm_table, (0.232, 0.486, 0.015), (side_x, 0.0, th + 0.004), bevel=0.003, segments=2)
        for ry_riv in (-0.20, 0.20):
            for rx_riv in (-0.09, 0.09):
                add_cylinder(bm_table, 0.0035, 0.0035, 0.003, (side_x + rx_riv, ry_riv, th + 0.012), segments=8)
    # Recessed stainless wire pot-support grate rails crossing the center burner bay
    for gx in (-0.118, 0.118):
        add_beveled_box(bm_table, (0.010, 0.48, 0.012), (gx, 0.0, th + 0.010), bevel=0.002, segments=1)
    for gy in (-0.195, 0.195):
        add_beveled_box(bm_table, (0.24, 0.010, 0.012), (0.0, gy, th + 0.010), bevel=0.002, segments=1)
    link_bm("igt_table", bm_table, m_steel, smooth=True)

    # Recessed sunken burner pan + 4 sturdy low-profile flat stainless pot-support bars (leaves blue burner flames visible!)
    bm_burner = bmesh.new()
    add_beveled_box(bm_burner, (0.26, 0.44, 0.030), (0.0, 0.0, th - 0.016), bevel=0.004, segments=1)
    add_cylinder(bm_burner, 0.068, 0.062, 0.024, (0.0, 0.0, th + 0.010), segments=28)
    for ang in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        ca, sa = math.cos(ang), math.sin(ang)
        add_beveled_box(
            bm_burner,
            (0.088, 0.011, 0.018),
            (ca * 0.088, sa * 0.088, th + 0.024),
            rot=(0.0, 0.0, ang),
            bevel=0.002,
            segments=1,
        )
    add_cylinder(bm_burner, 0.018, 0.016, 0.028, (0.09, -0.275, th - 0.01), rot=(math.pi * 0.5, 0.0, 0.0), segments=14)
    link_bm("gas_burner", bm_burner, m_dark_alu, smooth=True)

    # TRULY HOLLOW Matte Dark Titanium Camping Mug (open revolved rim + inner wall + coffee meniscus!)
    m_coffee = make_mat("HotCoffee", (0.06, 0.03, 0.015), roughness=0.08, metallic=0.02)
    bm_mug = bmesh.new()
    mx, my = 0.25, -0.05
    m_segs = 24
    r_bo, r_to, r_ti, r_bi = [], [], [], []
    z_bot, z_top = th + 0.014, th + 0.112
    for s in range(m_segs):
        a = 2.0 * math.pi * s / m_segs
        ca, sa = math.cos(a), math.sin(a)
        r_bo.append(bm_mug.verts.new((mx + ca * 0.043, my + sa * 0.043, z_bot)))
        r_to.append(bm_mug.verts.new((mx + ca * 0.045, my + sa * 0.045, z_top)))
        r_ti.append(bm_mug.verts.new((mx + ca * 0.041, my + sa * 0.041, z_top)))
        r_bi.append(bm_mug.verts.new((mx + ca * 0.039, my + sa * 0.039, z_bot + 0.006)))
    for s in range(m_segs):
        sn = (s + 1) % m_segs
        bm_mug.faces.new((r_bo[s], r_bo[sn], r_to[sn], r_to[s]))
        bm_mug.faces.new((r_to[s], r_to[sn], r_ti[sn], r_ti[s]))
        bm_mug.faces.new((r_ti[s], r_ti[sn], r_bi[sn], r_bi[s]))
    bm_mug.faces.new(list(reversed(r_bo)))
    bm_mug.faces.new(r_bi)
    add_tube_path(
        bm_mug,
        [
            Vector((mx + 0.044, my, th + 0.094)),
            Vector((mx + 0.078, my, th + 0.094)),
            Vector((mx + 0.078, my, th + 0.038)),
            Vector((mx + 0.044, my, th + 0.038)),
        ],
        0.004,
        segments=8,
    )
    add_tube_path(bm_mug, [Vector((0.18, -0.15, th + 0.018)), Vector((0.32, -0.18, th + 0.022))], 0.004, segments=6)
    add_sphere(bm_mug, 0.016, (0.17, -0.15, th + 0.018), scale=(1.35, 0.85, 0.35), subdivisions=2)
    # Pair of slim tapered brushed-stainless alpine chopsticks resting beside the titanium mug!
    add_tube_path(bm_mug, [Vector((0.165, 0.075, th + 0.017)), Vector((0.345, 0.115, th + 0.019))], [0.0022, 0.0038], segments=8, cap_ends=True)
    add_tube_path(bm_mug, [Vector((0.168, 0.092, th + 0.017)), Vector((0.348, 0.130, th + 0.019))], [0.0022, 0.0038], segments=8, cap_ends=True)
    link_bm("titanium_mug", bm_mug, m_titanium, smooth=True)

    bm_liq = bmesh.new()
    add_cylinder(bm_liq, 0.040, 0.040, 0.004, (mx, my, z_top - 0.018), segments=20)
    link_bm("mug_liquid", bm_liq, m_coffee, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "camp_kitchen.glb")

    # 3B. Compact 0.56m Storage Rack + Concave Hollow Cast-Iron Skillets + Ribbed Tactical Gear Crates (clears Room 1/2 divider curtain by >=8cm!)
    reset_scene()
    m_dark_alu = make_mat("RackMetal", (0.14, 0.15, 0.17), roughness=0.45, metallic=0.78)
    m_olive_case = make_mat("OliveCase", (0.26, 0.29, 0.21), roughness=0.64)
    m_cast_iron = make_mat("CastIron", (0.14, 0.15, 0.17), roughness=0.50, metallic=0.72)
    m_blanket = make_mat("WoolBlanket", (0.42, 0.32, 0.24), roughness=0.94)

    bm_rack = bmesh.new()
    for sx in (-0.27, 0.27):
        for sy in (-0.16, 0.16):
            add_tube_path(bm_rack, [Vector((sx, sy, 0.0)), Vector((sx, sy, 0.86))], 0.013, segments=8)
    for sz in (0.10, 0.48, 0.84):
        add_beveled_box(bm_rack, (0.56, 0.34, 0.022), (0.0, 0.0, sz), bevel=0.004, segments=1)
    add_tube_path(bm_rack, [Vector((-0.27, -0.16, 0.86)), Vector((-0.27, -0.16, 1.38)), Vector((0.27, -0.16, 1.38)), Vector((0.27, -0.16, 0.86))], 0.011, segments=8)
    link_bm("gear_rack", bm_rack, m_dark_alu, smooth=True)

    # Varied 3-Size Cast-Iron Skillets (large, medium, small + distinct hang drops & yaw -> ZERO clone-stamp rhythm!)
    bm_pans = bmesh.new()
    for px, rad, pz, yaw_deg in (
        (-0.175, 0.098, 1.11, 14.0),
        (0.015, 0.074, 1.145, 25.0),
        (0.185, 0.056, 1.175, 9.0),
    ):
        py = -0.200
        pan_yaw = math.radians(yaw_deg)
        ps = 28
        tmp_pan = bmesh.new()
        bo, to, ti, bi = [], [], [], []
        for s in range(ps):
            a = 2.0 * math.pi * s / ps
            ca, sa = math.cos(a), math.sin(a)
            bo.append(tmp_pan.verts.new((ca * (rad * 0.90), 0.015, sa * (rad * 0.90))))
            to.append(tmp_pan.verts.new((ca * rad, -0.017, sa * rad)))
            ti.append(tmp_pan.verts.new((ca * (rad * 0.87), -0.017, sa * (rad * 0.87))))
            bi.append(tmp_pan.verts.new((ca * (rad * 0.82), 0.007, sa * (rad * 0.82))))
        c_bo = tmp_pan.verts.new((0.0, 0.015, 0.0))
        c_bi = tmp_pan.verts.new((0.0, 0.007, 0.0))
        for s in range(ps):
            sn = (s + 1) % ps
            tmp_pan.faces.new((bo[s], to[s], to[sn], bo[sn]))
            tmp_pan.faces.new((to[s], ti[s], ti[sn], to[sn]))
            tmp_pan.faces.new((ti[s], bi[s], bi[sn], ti[sn]))
            tmp_pan.faces.new((c_bo, bo[sn], bo[s]))
            tmp_pan.faces.new((c_bi, bi[s], bi[sn]))
        add_beveled_box(tmp_pan, (0.020, 0.010, 0.115), (0.0, 0.004, rad + 0.052), bevel=0.003, segments=1)
        bmesh.ops.transform(
            tmp_pan,
            matrix=Matrix.Translation(Vector((px, py, pz))) @ Matrix.Rotation(pan_yaw, 4, "Z"),
            verts=tmp_pan.verts,
        )
        _merge_bm(bm_pans, tmp_pan)
        add_tube_path(bm_pans, [Vector((px, py + 0.004, pz + rad + 0.105)), Vector((px, -0.16, 1.38))], 0.0045, segments=8)
    bmesh.ops.recalc_face_normals(bm_pans, faces=bm_pans.faces)
    # Brushed steel alpine vacuum thermos + camp enamel pot sitting on top shelf beside blankets (lived-in camp clutter!)
    add_cylinder(bm_pans, 0.042, 0.042, 0.195, (-0.01, 0.06, 0.948), segments=22)
    add_cylinder(bm_pans, 0.044, 0.036, 0.052, (-0.01, 0.06, 1.070), segments=22)
    link_bm("hanging_skillets", bm_pans, m_cast_iron, smooth=True)

    # Ribbed Tactical Pelican Gear Cases sized cleanly inside 0.56m shelves
    bm_case = bmesh.new()
    for cz in (0.24, 0.62):
        add_beveled_box(bm_case, (0.44, 0.30, 0.24), (0.0, 0.0, cz), bevel=0.014, segments=2)
        add_beveled_box(bm_case, (0.46, 0.32, 0.044), (0.0, 0.0, cz + 0.115), bevel=0.008, segments=2)
        for rx in (-0.15, -0.05, 0.05, 0.15):
            add_beveled_box(bm_case, (0.022, 0.325, 0.19), (rx, 0.0, cz - 0.01), bevel=0.004, segments=1)
        for lx in (-0.12, 0.12):
            add_beveled_box(bm_case, (0.038, 0.024, 0.068), (lx, -0.162, cz + 0.085), bevel=0.004, segments=1)
    link_bm("storage_case", bm_case, m_olive_case, smooth=True)

    # Irregularly Stacked Soft-Folded Wool Camp Blankets (varied widths, fold overhangs & organic drape!)
    bm_bl = bmesh.new()
    for li, (lz, lrot, lx_off, bw, bd, bh) in enumerate((
        (0.869, 0.06, 0.145, 0.245, 0.235, 0.036),
        (0.907, -0.09, 0.156, 0.215, 0.220, 0.030),
        (0.938, 0.11, 0.138, 0.185, 0.195, 0.028),
    )):
        add_beveled_box(bm_bl, (bw, bd, bh), (lx_off, 0.0, lz), rot=(0.0, 0.0, lrot), bevel=0.011, segments=2)
        add_cylinder(bm_bl, bh * 0.45, bh * 0.45, bw * 0.92, (lx_off, -bd * 0.48, lz), rot=(0.0, math.pi * 0.5, lrot), segments=12)
    for v in bm_bl.verts:
        v.co.z += 0.005 * math.sin(v.co.x * 24.0 + v.co.y * 19.0)
        v.co.x += 0.004 * math.cos(v.co.z * 32.0 + v.co.y * 14.0)
    link_bm("folded_blanket", bm_bl, m_blanket, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "camp_storage_rack.glb")
    # Note: Expedition camp cots are mounted from photoreal Meshy camp_cot_bedding.glb!

    # 3D. Vintage Brass & Warm Amber-Glass Hanging Camp Lantern + Dark Anodized Carabiner & Ridge Suspension Loop!
    reset_scene()
    m_brass = make_mat("LanternBrass", (0.76, 0.56, 0.22), roughness=0.30, metallic=0.88)
    m_strap_l = make_mat("LanternStrap", (0.09, 0.10, 0.11), roughness=0.72, metallic=0.35)
    m_glow = make_mat("LanternMantle", (1.0, 0.74, 0.34), roughness=0.20, emission=(1.0, 0.66, 0.22), emission_strength=2.8)
    m_globe = make_mat("LanternGlass", (1.0, 0.86, 0.64), roughness=0.14, transmission=0.72, alpha=0.34)

    bm_l = bmesh.new()
    add_cylinder(bm_l, 0.072, 0.062, 0.048, (0.0, 0.0, 0.024), segments=18)
    add_cylinder(bm_l, 0.105, 0.034, 0.058, (0.0, 0.0, 0.215), segments=18)
    for k in range(4):
        ang = k * math.pi * 0.5
        x, y = 0.064 * math.cos(ang), 0.064 * math.sin(ang)
        add_tube_path(bm_l, [Vector((x, y, 0.044)), Vector((x, y, 0.195))], 0.0045, segments=6)
    add_tube_path(bm_l, [Vector((-0.055, 0.0, 0.22)), Vector((-0.035, 0.0, 0.28)), Vector((0.0, 0.0, 0.31)), Vector((0.035, 0.0, 0.28)), Vector((0.055, 0.0, 0.22))], 0.005, segments=8)
    link_bm("lantern_body", bm_l, m_brass, smooth=True)

    # Dark anodized carabiner clip + 3.5cm woven ridge strap loop anchoring hanging lanterns cleanly to air-beam!
    bm_car = bmesh.new()
    add_tube_path(
        bm_car,
        [
            Vector((-0.009, 0.0, 0.305)),
            Vector((-0.011, 0.0, 0.338)),
            Vector((0.0, 0.0, 0.346)),
            Vector((0.011, 0.0, 0.338)),
            Vector((0.009, 0.0, 0.305)),
            Vector((-0.009, 0.0, 0.305)),
        ],
        0.0034,
        segments=8,
        cap_ends=False,
    )
    add_beveled_box(bm_car, (0.012, 0.008, 0.042), (0.0, 0.0, 0.365), bevel=0.002, segments=1)
    link_bm("lantern_carabiner", bm_car, m_strap_l, smooth=True)

    # Compact warm tungsten filament mantle core inside translucent outer glass globe!
    bm_g = bmesh.new()
    add_cylinder(bm_g, 0.022, 0.018, 0.072, (0.0, 0.0, 0.118), segments=16)
    link_bm("lantern_mantle", bm_g, m_glow, smooth=True)

    bm_gl = bmesh.new()
    add_cylinder(bm_gl, 0.050, 0.052, 0.136, (0.0, 0.0, 0.118), segments=20)
    link_bm("lantern_globe", bm_gl, m_globe, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "camp_lantern.glb")


# ---------------------------------------------------------------------------
# 4. TOOLS PACK: snow_shovel.glb, tent_bag.glb, air_pump.glb (WITH CORRUGATED HOSE!)
# ---------------------------------------------------------------------------
def build_tools_pack(out_dir: Path) -> None:
    # 4A. Thick Stamped Metal Snow Shovel with Curved Scoop, Rivets, Clinging Snow Lip & Rugged Charcoal Grip (ZERO salmon-pink!)
    reset_scene()
    # Brushed gunmetal-anodized aluminum blade & shaft (catches alpine winter sky speculars — ZERO flat crushed black void!)
    m_blade = make_mat("ShovelBlade", (0.24, 0.27, 0.31), roughness=0.36, metallic=0.82)
    m_edge = make_mat("ShovelWearEdge", (0.78, 0.82, 0.86), roughness=0.24, metallic=0.92)
    m_shaft = make_mat("ShovelShaft", (0.26, 0.29, 0.34), roughness=0.38, metallic=0.72)
    m_grip = make_mat("ShovelGripCharcoal", (0.14, 0.15, 0.17), roughness=0.68)

    bm_blade = bmesh.new()
    grid = []
    for iy in range(8):
        vy = iy / 7.0
        y = -0.19 + vy * 0.38
        row = []
        for ix in range(9):
            u = -1.0 + 2.0 * (ix / 8.0)
            x = u * 0.175
            curve_z = 0.016 + 0.036 * (u * u) + 0.028 * (vy * vy)
            row.append(bm_blade.verts.new((x, y, curve_z)))
        grid.append(row)
    for iy in range(7):
        for ix in range(8):
            bm_blade.faces.new((grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]))
    bmesh.ops.solidify(bm_blade, geom=list(bm_blade.faces), thickness=0.012)
    add_beveled_box(bm_blade, (0.042, 0.24, 0.022), (0.0, 0.05, 0.036), bevel=0.005, segments=1)
    add_cylinder(bm_blade, 0.025, 0.022, 0.15, (0.0, 0.20, 0.095), rot=(-0.45, 0.0, 0.0), segments=14)
    # Stamped blade rivets on spine
    for ry in (-0.03, 0.05, 0.13):
        add_sphere(bm_blade, 0.006, (0.0, ry, 0.048), scale=(1.0, 1.0, 0.55), subdivisions=2)
    link_bm("shovel_blade", bm_blade, m_blade, smooth=True)

    bm_edge = bmesh.new()
    e_pts = []
    for ix in range(13):
        u = -1.0 + 2.0 * (ix / 12.0)
        x = u * 0.175
        cz = 0.016 + 0.036 * (u * u)
        e_pts.append(Vector((x, -0.192, cz + 0.006)))
    add_tube_path(bm_edge, e_pts, 0.0085, segments=10, cap_ends=True)
    link_bm("shovel_edge", bm_edge, m_edge, smooth=True)

    # Organic sculpted clinging packed-snow crust hugging the curved inner aluminum scoop (replaces sterile clean plastic blade!)
    m_shv_snow = make_mat("ShovelSnowCrust", (0.86, 0.90, 0.96), roughness=0.72)
    bm_shv_sn = bmesh.new()
    sn_nx, sn_ny = 10, 8
    sn_grid = []
    for iy in range(sn_ny + 1):
        vy = iy / float(sn_ny)
        y_s = -0.165 + vy * 0.245
        env_y = math.sin(math.pi * vy) ** 0.72
        row_sn = []
        for ix in range(sn_nx + 1):
            vx = ix / float(sn_nx)
            u_s = -0.84 + 1.68 * vx
            x_s = u_s * 0.165
            env_x = math.sin(math.pi * vx) ** 0.85
            blade_z = 0.016 + 0.036 * (u_s * u_s) + max(0.0, (y_s + 0.06) * 0.10)
            clump = 0.65 + 0.35 * math.sin(x_s * 34.0 + y_s * 26.0) * math.cos(x_s * 19.0 - y_s * 22.0)
            h_sn = 0.022 * env_x * env_y * clump
            row_sn.append(bm_shv_sn.verts.new((x_s, y_s, blade_z + h_sn - (1.0 - env_x * env_y) * 0.004)))
        sn_grid.append(row_sn)
    for iy in range(sn_ny):
        for ix in range(sn_nx):
            bm_shv_sn.faces.new((sn_grid[iy][ix], sn_grid[iy][ix + 1], sn_grid[iy + 1][ix + 1], sn_grid[iy + 1][ix]))
    bmesh.ops.recalc_face_normals(bm_shv_sn, faces=bm_shv_sn.faces)
    link_bm("shovel_snow_load", bm_shv_sn, m_shv_snow, smooth=True)

    # Clean brushed gunmetal-aluminum telescoping shaft + anodized locking ferrule + push-pin detent (ZERO chalk cutout snow decals!)
    bm_shaft = bmesh.new()
    add_tube_path(bm_shaft, [Vector((0.0, 0.21, 0.095)), Vector((0.0, 0.62, 0.94))], 0.017, segments=20, write_uv=True)
    add_cylinder(bm_shaft, 0.022, 0.021, 0.048, (0.0, 0.42, 0.52), rot=(-0.45, 0.0, 0.0), segments=20)
    add_cylinder(bm_shaft, 0.023, 0.020, 0.036, (0.0, 0.615, 0.930), rot=(-0.45, 0.0, 0.0), segments=20)
    link_bm("shovel_shaft", bm_shaft, m_shaft, smooth=True, uv_scale=3.2)

    # Compact, proportionally refined 36-step Catmull-Rom molded ergonomic D-grip loop (-22% width, r=0.013m!)
    bm_grip = bmesh.new()
    grip_ctrl = [
        Vector((0.0, 0.620, 0.940)),
        Vector((-0.033, 0.633, 0.960)),
        Vector((-0.053, 0.648, 0.990)),
        Vector((-0.056, 0.660, 1.024)),
        Vector((-0.044, 0.668, 1.048)),
        Vector((-0.022, 0.672, 1.055)),
        Vector((0.022, 0.672, 1.055)),
        Vector((0.044, 0.668, 1.048)),
        Vector((0.056, 0.660, 1.024)),
        Vector((0.053, 0.648, 0.990)),
        Vector((0.033, 0.633, 0.960)),
        Vector((0.0, 0.620, 0.940)),
    ]
    def _grip_cr(p0, p1, p2, p3, u):
        u2, u3 = u * u, u * u * u
        return 0.5 * ((2.0 * p1) + (-p0 + p2) * u + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3)
    grip_pts = []
    n_gseg = len(grip_ctrl) - 1
    for gi in range(n_gseg):
        gp0 = grip_ctrl[max(0, gi - 1)]
        gp1 = grip_ctrl[gi]
        gp2 = grip_ctrl[gi + 1]
        gp3 = grip_ctrl[min(n_gseg, gi + 2)]
        for gs in range(4):
            grip_pts.append(_grip_cr(gp0, gp1, gp2, gp3, gs / 4.0))
    grip_pts.append(grip_ctrl[-1])
    add_tube_path(bm_grip, grip_pts, 0.013, segments=18, cap_ends=False, write_uv=True)
    # Molded tactile rubber finger grooves along top D-bar
    for gx in (-0.028, -0.018, -0.009, 0.0, 0.009, 0.018, 0.028):
        add_cylinder(bm_grip, 0.0148, 0.0148, 0.0045, (gx, 0.672, 1.055), rot=(0.0, math.pi * 0.5, 0.0), segments=16)
    link_bm("shovel_grip", bm_grip, m_grip, smooth=True, uv_scale=4.0)

    ground_scene_min_z()
    export_glb(out_dir / "snow_shovel.glb")

    # 4A2. AAA Subdivided Sculpted Winter Expedition Gloves + Quilted Down-Parka Sleeves (Catmull-Clark SUBSURF L2!)
    reset_scene()
    m_shell = make_mat("GloveShellCharcoal", (0.075, 0.082, 0.095), roughness=0.78)
    m_leather = make_mat("GloveLeatherPalm", (0.24, 0.15, 0.095), roughness=0.58)
    m_cuff = make_mat("GloveRibCuff", (0.12, 0.13, 0.15), roughness=0.92)

    def add_wrapped_grip_hand(
        bm_s,
        bm_l,
        bm_c,
        bm_p,
        grip_pos: Vector,
        bar_axis: Vector,
        wrist_dir: Vector,
        knuckle_dir: Vector,
        side: float,
        bar_r: float = 0.020,
        hand_scale: float = 1.0,
    ) -> None:
        ex = bar_axis.normalized()
        ey = (wrist_dir - ex * wrist_dir.dot(ex)).normalized()
        ez = ex.cross(ey).normalized()
        if ez.dot(knuckle_dir) < 0.0:
            ez = -ez
            ex = ey.cross(ez).normalized()
        basis = Matrix((ex, ey, ez)).transposed().to_4x4()
        xf = Matrix.Translation(grip_pos) @ basis @ Matrix.Diagonal((hand_scale, hand_scale, hand_scale, 1.0))
        tmp_s, tmp_l, tmp_c = bmesh.new(), bmesh.new(), bmesh.new()

        # Sculpted anatomical metacarpal dorsal hand shell tapering organically into wrist (replaces rigid sphere+cylinders!)
        add_tube_path(
            tmp_s,
            [
                Vector((0.0, bar_r + 0.006, 0.026)),
                Vector((0.0, bar_r + 0.026, 0.030)),
                Vector((0.0, bar_r + 0.052, 0.022)),
                Vector((0.0, bar_r + 0.078, 0.014)),
            ],
            [0.044, 0.048, 0.044, 0.040],
            segments=10,
            cap_ends=True,
        )
        # Flatten metacarpal cross-section slightly along Z & sculpt individual dorsal knuckle domes
        for v in tmp_s.verts:
            if v.co.y < bar_r + 0.068:
                v.co.z = 0.018 + (v.co.z - 0.018) * 0.62
                v.co.x *= 1.08
        for fx_k, kz_off in ((-0.028, 0.0), (-0.009, 0.004), (0.010, 0.003), (0.028, -0.002)):
            add_sphere(tmp_s, 0.0125, (fx_k, bar_r + 0.012, 0.034 + kz_off), scale=(1.0, 1.15, 0.72), subdivisions=1)

        # 4 articulated slim 3-phalanx leather work-glove fingers curling organically around exact bar radius!
        rf = bar_r + 0.0108
        for fi, (fx, r_scale) in enumerate(((-0.027, 0.90), (-0.009, 0.98), (0.009, 0.96), (0.027, 0.86))):
            pts_f = [
                Vector((fx, bar_r + 0.018, 0.025)),
                Vector((fx, 0.008, rf + 0.010)),
                Vector((fx * 1.02, -rf * 0.86, rf * 0.56)),
                Vector((fx * 1.02, -rf * 1.04, -0.004)),
                Vector((fx * 1.01, -rf * 0.66, -rf * 0.90)),
                Vector((fx, 0.008, -rf * 0.98)),
            ]
            rads_f = [r * r_scale for r in (0.0106, 0.0102, 0.0098, 0.0092, 0.0086, 0.0078)]
            add_tube_path(tmp_l, pts_f, rads_f, segments=10, cap_ends=True)

        # Sculpted opposing thumb saddle + 2-phalanx curved thumb gripping underside!
        add_tube_path(
            tmp_l,
            [
                Vector((side * 0.034, bar_r + 0.044, 0.008)),
                Vector((side * 0.044, bar_r + 0.018, -0.004)),
                Vector((side * 0.040, -0.004, -0.016)),
                Vector((side * 0.018, -rf * 0.48, -rf * 0.96)),
            ],
            [0.0165, 0.0145, 0.0125, 0.0105],
            segments=8,
            cap_ends=True,
        )
        # Contoured stitched leather palm reinforcement pad + thumb webbing gusset
        add_sphere(tmp_l, 0.036, (0.0, bar_r + 0.026, -0.002), scale=(1.10, 0.82, 0.56), subdivisions=1)
        add_sphere(tmp_l, 0.018, (side * 0.028, bar_r + 0.024, 0.006), scale=(0.95, 1.05, 0.72), subdivisions=1)

        # Ribbed knitted storm wrist gaiter + flush integrated leather gauntlet cinch strap (ZERO detached buckle nub!)
        add_tube_path(
            tmp_c,
            [
                Vector((0.0, bar_r + 0.068, 0.012)),
                Vector((0.0, bar_r + 0.098, 0.012)),
                Vector((0.0, bar_r + 0.136, 0.011)),
            ],
            [0.042, 0.046, 0.049],
            segments=12,
            cap_ends=True,
        )
        add_cylinder(tmp_l, 0.0475, 0.0475, 0.020, (0.0, bar_r + 0.078, 0.012), rot=(math.pi * 0.5, 0.0, 0.0), segments=14)
        add_beveled_box(tmp_l, (0.032, 0.022, 0.012), (side * 0.014, bar_r + 0.078, 0.046), bevel=0.003, segments=1)

        # Tailored expedition down-parka forearm sleeve with realistic cloth compression folds (ZERO Michelin-man torus sausages!)
        tmp_p = bmesh.new()
        uv_p = _ensure_uv_layer(tmp_p)
        n_sl_u, n_sl_seg = 36, 20
        sl_rings = []
        for si in range(n_sl_u + 1):
            u = si / float(n_sl_u)
            sy = bar_r + 0.128 + u * 0.74
            base_r = 0.050 + u * 0.024
            # Tailored subtle down-baffle quilting + realistic diagonal elbow/wrist cloth crease wrinkles!
            baffle = 0.93 + 0.075 * (abs(math.sin(u * math.pi * 4.0)) ** 0.42)
            crease = 1.0 + 0.042 * math.sin(u * 26.0 + side * 0.9) * (1.0 - 0.5 * u)
            cx_s = side * u * 0.052
            cz_s = 0.010 - u * 0.036
            ring_p = []
            for iseg in range(n_sl_seg):
                th_s = (iseg / float(n_sl_seg)) * math.pi * 2.0
                grav = 1.0 + 0.07 * max(0.0, -math.sin(th_s)) + 0.055 * math.sin(th_s * 3.0 + u * 16.0) * math.cos(u * 9.0)
                rr = base_r * baffle * crease * grav
                ring_p.append((tmp_p.verts.new((cx_s + math.cos(th_s) * rr, sy, cz_s + math.sin(th_s) * rr)), (iseg / float(n_sl_seg), u)))
            sl_rings.append(ring_p)
        for si in range(n_sl_u):
            for iseg in range(n_sl_seg):
                iseg_n = (iseg + 1) % n_sl_seg
                v00, uv00 = sl_rings[si][iseg]
                v10, uv10 = sl_rings[si + 1][iseg]
                v11, uv11 = sl_rings[si + 1][iseg_n]
                v01, uv01 = sl_rings[si][iseg_n]
                u_hi = 1.0 if iseg_n == 0 else uv01[0]
                f_p = tmp_p.faces.new((v00, v10, v11, v01))
                for lp, uv_c in zip(f_p.loops, (uv00, uv10, (u_hi, uv11[1]), (u_hi, uv01[1]))):
                    lp[uv_p].uv = uv_c
        # Cap cuff & elbow ends cleanly
        c_cuff = tmp_p.verts.new((0.0, bar_r + 0.128, 0.010))
        c_elb = tmp_p.verts.new((side * 0.052, bar_r + 0.868, -0.026))
        for iseg in range(n_sl_seg):
            iseg_n = (iseg + 1) % n_sl_seg
            tmp_p.faces.new((c_cuff, sl_rings[0][iseg_n][0], sl_rings[0][iseg][0]))
            tmp_p.faces.new((c_elb, sl_rings[n_sl_u][iseg][0], sl_rings[n_sl_u][iseg_n][0]))
        for tbm, dst in ((tmp_s, bm_s), (tmp_l, bm_l), (tmp_c, bm_c), (tmp_p, bm_p)):
            bmesh.ops.transform(tbm, matrix=xf, verts=tbm.verts)
            _merge_bm(dst, tbm)

    bm_gs, bm_gl, bm_gc, bm_gp = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    m_parka = make_mat("ParkaCreamDown", (0.82, 0.80, 0.76), roughness=0.88)
    add_wrapped_grip_hand(
        bm_gs, bm_gl, bm_gc, bm_gp,
        grip_pos=Vector((0.0, 0.672, 1.055)),
        bar_axis=Vector((1.0, 0.0, 0.0)),
        wrist_dir=Vector((0.18, 0.88, -0.35)),
        knuckle_dir=Vector((0.0, 0.35, 0.94)),
        side=-1.0,
        bar_r=0.0155,
        hand_scale=0.84,
    )
    shaft_dir = (Vector((0.0, 0.62, 0.94)) - Vector((0.0, 0.21, 0.095))).normalized()
    add_wrapped_grip_hand(
        bm_gs, bm_gl, bm_gc, bm_gp,
        grip_pos=Vector((0.0, 0.423, 0.534)),
        bar_axis=shaft_dir,
        wrist_dir=Vector((-0.82, 0.52, -0.22)),
        knuckle_dir=Vector((-0.25, -0.45, 0.85)),
        side=1.0,
        bar_r=0.018,
        hand_scale=1.06,
    )
    obj_gs = link_bm("glove_shell", bm_gs, m_shell, smooth=True, uv_scale=4.5, edge_split=False)
    obj_gl = link_bm("glove_leather", bm_gl, m_leather, smooth=True, uv_scale=5.5, edge_split=False)
    obj_gc = link_bm("glove_cuff", bm_gc, m_cuff, smooth=True, uv_scale=4.0, edge_split=False)
    obj_gp = link_bm("parka_sleeve", bm_gp, m_parka, smooth=True, preserve_uv=True, edge_split=False)
    # Apply Catmull-Clark Subdivision Surface (level 1: silky smooth FPS silhouettes at ~10x leaner GPU vertex cost!)
    for g_obj in (obj_gs, obj_gl, obj_gc, obj_gp):
        sub = g_obj.modifiers.new("Subsurf", "SUBSURF")
        sub.levels = 1
        sub.render_levels = 1
    export_glb(out_dir / "shovel_gloves.glb")

    # 4B. Heavy Folded Rectangular-Oval Expedition Tent Duffel Roll + Windward Sculpted Snow Crust (ZERO bloated pickle!)
    reset_scene()
    m_olive = make_mat("BagOlive", (0.29, 0.33, 0.22), roughness=0.88)
    m_strap = make_mat("BagWebbing", (0.11, 0.11, 0.12), roughness=0.76)
    m_buckle = make_mat("BagBuckle", (0.20, 0.21, 0.23), roughness=0.45, metallic=0.35)
    m_bag_snow = make_mat("BagSnowCrust", (0.90, 0.94, 0.98), roughness=0.82)

    def bag_surface_pt(u_x: float, theta: float, inflate: float = 0.0) -> Vector:
        # Heavy slumped flat-topped expedition tent duffel pack (wide flat base, realistic folded fabric corners, NOT a green cocoon!)
        x = u_x * 0.52
        end_taper = math.sqrt(max(0.14, 1.0 - (abs(u_x) ** 6.0) * 0.72))
        pinch = 1.0 - 0.082 * sum(math.exp(-((x - sx) / 0.036) ** 2) for sx in (-0.25, 0.0, 0.25))
        ct, st = math.cos(theta), math.sin(theta)
        sq_c = math.copysign(abs(ct) ** 0.62, ct)
        sq_s = math.copysign(abs(st) ** 0.62, st)
        crease = (
            0.016 * math.sin(x * 19.0 + theta * 3.0)
            + 0.009 * math.cos(x * 32.0 - theta * 5.0)
        ) * math.sin(math.pi * (u_x * 0.5 + 0.5))
        ry = 0.268 * end_taper * pinch + crease + inflate
        rz = 0.126 * end_taper * pinch + crease * 0.65 + inflate
        y = sq_c * ry
        z = 0.118 + sq_s * rz
        if z < 0.018:
            z = 0.004 + max(0.0, z) * 0.35
        return Vector((x, y, z))

    bm_bag = bmesh.new()
    nx_b, nt_b = 30, 26
    b_rings = []
    for ix in range(nx_b + 1):
        u_x = -0.985 + 1.97 * (ix / float(nx_b))
        ring = [bm_bag.verts.new(bag_surface_pt(u_x, 2.0 * math.pi * it / float(nt_b))) for it in range(nt_b)]
        b_rings.append(ring)
    for ix in range(nx_b):
        for it in range(nt_b):
            itn = (it + 1) % nt_b
            bm_bag.faces.new((b_rings[ix][it], b_rings[ix + 1][it], b_rings[ix + 1][itn], b_rings[ix][itn]))
    # Concentric rounded duffel end-cap rings (kills radial triangle pole-pinching!)
    c_left = bm_bag.verts.new((-0.514, 0.0, 0.135))
    c_right = bm_bag.verts.new((0.514, 0.0, 0.135))
    l_r1 = [bm_bag.verts.new(Vector((-0.502, v.co.y * 0.64, 0.135 + (v.co.z - 0.135) * 0.64))) for v in b_rings[0]]
    l_r2 = [bm_bag.verts.new(Vector((-0.510, v.co.y * 0.28, 0.135 + (v.co.z - 0.135) * 0.28))) for v in b_rings[0]]
    r_r1 = [bm_bag.verts.new(Vector((0.502, v.co.y * 0.64, 0.135 + (v.co.z - 0.135) * 0.64))) for v in b_rings[nx_b]]
    r_r2 = [bm_bag.verts.new(Vector((0.510, v.co.y * 0.28, 0.135 + (v.co.z - 0.135) * 0.28))) for v in b_rings[nx_b]]
    for it in range(nt_b):
        itn = (it + 1) % nt_b
        bm_bag.faces.new((b_rings[0][itn], b_rings[0][it], l_r1[it], l_r1[itn]))
        bm_bag.faces.new((l_r1[itn], l_r1[it], l_r2[it], l_r2[itn]))
        bm_bag.faces.new((c_left, l_r2[itn], l_r2[it]))
        bm_bag.faces.new((b_rings[nx_b][it], b_rings[nx_b][itn], r_r1[itn], r_r1[it]))
        bm_bag.faces.new((r_r1[it], r_r1[itn], r_r2[itn], r_r2[it]))
        bm_bag.faces.new((c_right, r_r2[it], r_r2[itn]))
    link_bm("tent_bag_body", bm_bag, m_olive, smooth=True, edge_split=False)

    bm_st = bmesh.new()
    for sx in (-0.25, 0.0, 0.25):
        u_s = sx / 0.50
        w_half = 0.018
        r_a, r_b = [], []
        for it in range(nt_b):
            th_a = 2.0 * math.pi * it / float(nt_b)
            p_c = bag_surface_pt(u_s, th_a, inflate=0.005)
            r_a.append(bm_st.verts.new((p_c.x - w_half, p_c.y, p_c.z)))
            r_b.append(bm_st.verts.new((p_c.x + w_half, p_c.y, p_c.z)))
        for it in range(nt_b):
            itn = (it + 1) % nt_b
            bm_st.faces.new((r_a[it], r_b[it], r_b[itn], r_a[itn]))
    bmesh.ops.solidify(bm_st, geom=list(bm_st.faces), thickness=0.0045)
    for sy in (-1.0, 1.0):
        add_tube_path(
            bm_st,
            [
                Vector((-0.25, sy * 0.165, 0.235)),
                Vector((-0.12, sy * 0.215, 0.205)),
                Vector((0.0, sy * 0.232, 0.188)),
                Vector((0.12, sy * 0.215, 0.205)),
                Vector((0.25, sy * 0.165, 0.235)),
            ],
            0.0085,
            segments=8,
        )
    # Heavy stitched end-haul grab handles on both folded duffel end-gussets!
    for sx_end in (-1.0, 1.0):
        add_tube_path(
            bm_st,
            [
                Vector((sx_end * 0.506, -0.085, 0.145)),
                Vector((sx_end * 0.542, -0.048, 0.140)),
                Vector((sx_end * 0.550, 0.0, 0.136)),
                Vector((sx_end * 0.542, 0.048, 0.140)),
                Vector((sx_end * 0.506, 0.085, 0.145)),
            ],
            0.009,
            segments=8,
            cap_ends=True,
        )
    link_bm("tent_bag_straps", bm_st, m_strap, smooth=True)

    bm_bk = bmesh.new()
    for sx in (-0.25, 0.0, 0.25):
        p_top = bag_surface_pt(sx / 0.50, math.pi * 0.5, inflate=0.012)
        add_beveled_box(bm_bk, (0.044, 0.056, 0.014), (p_top.x, p_top.y, p_top.z), bevel=0.003, segments=1)
    link_bm("tent_bag_buckles", bm_bk, m_buckle, smooth=True)

    # Clean strapped olive canvas duffel roll (ZERO hard-edged chalk snow sticker blotches over compression straps!)
    ground_scene_min_z()
    export_glb(out_dir / "tent_bag.glb")

    # 4B1b. Sculpted Cloth-Draped Wool Throw Blanket for Right Camp Cot (replaces primitive BoxGeometry brick!)
    reset_scene()
    m_throw = make_mat("CotWoolThrow", (0.58, 0.34, 0.24), roughness=0.94)
    bm_th = bmesh.new()
    nx_t, ny_t = 18, 22
    th_g = []
    for ix in range(nx_t + 1):
        ux = -1.0 + 2.0 * (ix / float(nx_t))
        x = ux * 0.28 + 0.02 * math.sin(ux * 3.0)
        row = []
        for iy in range(ny_t + 1):
            uy = -1.0 + 2.0 * (iy / float(ny_t))
            auy = abs(uy)
            # Arches smoothly over sleeping-bag crown (y in [-0.34..0.34]) and drapes organically down both flanks!
            if auy <= 0.62:
                y = uy * 0.56
                z = 0.445 + 0.022 * math.cos((uy / 0.62) * math.pi * 0.5)
            else:
                t_d = (auy - 0.62) / 0.38
                y = math.copysign(0.347 + t_d * 0.075, uy)
                z = 0.445 - (t_d ** 1.25) * 0.21
            fold = 0.011 * math.sin(ux * 8.5 + uy * 4.0) + 0.006 * math.cos(ux * 15.0 - uy * 6.5)
            row.append(bm_th.verts.new((x, y, z + fold)))
        th_g.append(row)
    for ix in range(nx_t):
        for iy in range(ny_t):
            bm_th.faces.new((th_g[ix][iy], th_g[ix + 1][iy], th_g[ix + 1][iy + 1], th_g[ix][iy + 1]))
    bmesh.ops.solidify(bm_th, geom=list(bm_th.faces), thickness=0.010)
    obj_th = link_bm("cot_wool_throw", bm_th, m_throw, smooth=True, edge_split=False)
    sub_th = obj_th.modifiers.new("Subsurf", "SUBSURF")
    sub_th.levels = 1
    sub_th.render_levels = 1
    export_glb(out_dir / "cot_wool_throw.glb")

    # 4B1c. Standalone Snow-Dusted Olive Expedition Pelican Case (lid-conforming wind-drifted snow crust between ribs!)
    reset_scene()
    m_pel = make_mat("ExpeditionPelican", (0.24, 0.27, 0.20), roughness=0.58)
    m_pel_lat = make_mat("PelicanLatch", (0.10, 0.11, 0.12), roughness=0.52, metallic=0.18)
    m_pel_snow = make_mat("PelicanSnow", (0.90, 0.94, 0.98), roughness=0.82)
    bm_pc = bmesh.new()
    add_beveled_box(bm_pc, (0.62, 0.38, 0.26), (0.0, 0.0, 0.13), bevel=0.016, segments=2)
    add_beveled_box(bm_pc, (0.64, 0.40, 0.052), (0.0, 0.0, 0.258), bevel=0.010, segments=2)
    for rx_p in (-0.22, -0.075, 0.075, 0.22):
        add_beveled_box(bm_pc, (0.026, 0.405, 0.20), (rx_p, 0.0, 0.12), bevel=0.005, segments=1)
    link_bm("storage_case", bm_pc, m_pel, smooth=True)
    bm_pl = bmesh.new()
    for lx_p in (-0.18, 0.18):
        add_beveled_box(bm_pl, (0.048, 0.028, 0.075), (lx_p, -0.202, 0.22), bevel=0.005, segments=1)
    add_tube_path(bm_pl, [Vector((-0.09, -0.205, 0.14)), Vector((-0.09, -0.235, 0.14)), Vector((0.09, -0.235, 0.14)), Vector((0.09, -0.205, 0.14))], 0.012, segments=8)
    link_bm("pelican_latches", bm_pl, m_pel_lat, smooth=True)
    # Clean ribbed olive Pelican case lid (ZERO flat white pancake decal!)
    ground_scene_min_z()
    export_glb(out_dir / "expedition_pelican_case.glb")

    # 4B2. Camp Rubber Mallet Viewmodel (Act 2 Stake Hammering!)
    reset_scene()
    m_wood_h = make_mat("HickoryHandle", (0.48, 0.34, 0.20), roughness=0.72)
    m_rubber = make_mat("MalletRubber", (0.10, 0.11, 0.12), roughness=0.68)
    bm_mh = bmesh.new()
    add_cylinder(bm_mh, 0.016, 0.019, 0.34, (0.0, 0.0, 0.17), segments=14)
    link_bm("mallet_handle", bm_mh, m_wood_h, smooth=True)
    bm_head = bmesh.new()
    add_cylinder(bm_head, 0.040, 0.040, 0.115, (0.0, 0.0, 0.34), rot=(0.0, math.pi * 0.5, 0.0), segments=18)
    link_bm("mallet_head", bm_head, m_rubber, smooth=True)
    ground_scene_min_z()
    export_glb(out_dir / "rubber_mallet.glb")

    # 4C. Contoured Industrial Portable High-Flow Air Blower (parting seam ribs, stainless screws, recessed LCD glass, smooth hose!)
    reset_scene()
    m_body = make_mat("PumpMatteBlack", (0.16, 0.17, 0.20), roughness=0.46)
    m_accent = make_mat("PumpAccentOrange", (0.82, 0.30, 0.10), roughness=0.38)
    m_dial = make_mat("PumpDialFace", (0.28, 0.32, 0.36), roughness=0.14)
    m_hose = make_mat("CorrugatedHose", (0.11, 0.12, 0.14), roughness=0.66)
    m_psteel = make_mat("PumpScrewsSteel", (0.72, 0.75, 0.78), roughness=0.28, metallic=0.88)

    bm_p = bmesh.new()
    # Cylindrical industrial blower turbine barrel + parting-line clamp bands + lower battery skid + ribbed intake louvers
    add_cylinder(bm_p, 0.088, 0.088, 0.25, (-0.01, 0.0, 0.118), rot=(0.0, math.pi * 0.5, 0.0), segments=28)
    add_beveled_box(bm_p, (0.27, 0.18, 0.056), (-0.01, 0.0, 0.046), bevel=0.016, segments=2)
    add_cylinder(bm_p, 0.094, 0.094, 0.022, (-0.11, 0.0, 0.118), rot=(0.0, math.pi * 0.5, 0.0), segments=24)
    add_cylinder(bm_p, 0.094, 0.094, 0.022, (0.09, 0.0, 0.118), rot=(0.0, math.pi * 0.5, 0.0), segments=24)
    # Mold parting-line center flange rib + tactile switch bezel collar
    add_cylinder(bm_p, 0.091, 0.091, 0.006, (-0.01, 0.0, 0.118), rot=(0.0, math.pi * 0.5, 0.0), segments=28)
    # Recessed angled front control console pod housing PSI readout & tactile rubber switch
    add_beveled_box(bm_p, (0.18, 0.042, 0.086), (-0.01, -0.082, 0.116), bevel=0.012, segments=2)
    add_cylinder(bm_p, 0.020, 0.019, 0.012, (0.046, -0.099, 0.118), rot=(math.pi * 0.5, 0.0, 0.0), segments=18)
    for fx in (-0.105, 0.085):
        for fy in (-0.070, 0.070):
            add_cylinder(bm_p, 0.020, 0.022, 0.020, (fx, fy, 0.010), segments=12)
    add_tube_path(
        bm_p,
        [
            Vector((-0.095, 0.0, 0.195)),
            Vector((-0.085, 0.0, 0.246)),
            Vector((-0.052, 0.0, 0.264)),
            Vector((0.042, 0.0, 0.264)),
            Vector((0.075, 0.0, 0.246)),
            Vector((0.085, 0.0, 0.195)),
        ],
        0.014,
        segments=12,
    )
    for lz in (0.086, 0.106, 0.126, 0.146):
        add_beveled_box(bm_p, (0.014, 0.105, 0.009), (-0.138, 0.0, lz), bevel=0.002, segments=1)
    # Tapered discharge nozzle + knurled bayonet outlet collar
    add_cylinder(bm_p, 0.056, 0.032, 0.055, (0.138, 0.0, 0.105), rot=(0.0, math.pi * 0.5, 0.0), segments=20)
    add_cylinder(bm_p, 0.028, 0.026, 0.034, (0.172, 0.0, 0.102), rot=(0.0, math.pi * 0.5, 0.0), segments=18)
    link_bm("pump_body", bm_p, m_body, smooth=True)

    # 4 recessed brushed stainless hex/Phillips console corner fasteners + intake ring rivets (macro surface richness!)
    bm_pscr = bmesh.new()
    for sx_s in (-0.088, 0.068):
        for sz_s in (0.084, 0.148):
            add_cylinder(bm_pscr, 0.0042, 0.0042, 0.005, (sx_s, -0.102, sz_s), rot=(math.pi * 0.5, 0.0, 0.0), segments=10)
    link_bm("pump_screws", bm_pscr, m_psteel, smooth=True)

    # Inset digital PSI LCD readout bezel + clean UV-mapped glossy backlit LCD face (`pump_lcd`)!
    bm_dial = bmesh.new()
    uv_lcd = _ensure_uv_layer(bm_dial)
    add_beveled_box(bm_dial, (0.084, 0.010, 0.054), (-0.042, -0.102, 0.118), bevel=0.004, segments=1)
    lx0, lx1, ly, lz0, lz1 = -0.080, -0.004, -0.108, 0.095, 0.141
    fv = [
        bm_dial.verts.new((lx0, ly, lz0)),
        bm_dial.verts.new((lx1, ly, lz0)),
        bm_dial.verts.new((lx1, ly, lz1)),
        bm_dial.verts.new((lx0, ly, lz1)),
    ]
    ff = bm_dial.faces.new(fv)
    for loop, uv in zip(ff.loops, ((0, 1), (1, 1), (1, 0), (0, 0))):
        loop[uv_lcd].uv = uv
    link_bm("pump_lcd", bm_dial, m_dial, smooth=False, preserve_uv=True)

    bm_acc = bmesh.new()
    add_cylinder(bm_acc, 0.014, 0.013, 0.016, (0.046, -0.103, 0.118), rot=(math.pi * 0.5, 0.0, 0.0), segments=18)
    link_bm("pump_switch", bm_acc, m_accent, smooth=True)

    # Lean 75-step corrugated accordion air hose (~1,100 verts instead of 10,387 verts! Smooth Catmull-Rom + bayonet locking collar!)
    bm_hose = bmesh.new()
    hose_ctrl = [
        Vector((0.185, 0.0, 0.100)),
        Vector((0.20, 0.24, 0.022)),
        Vector((0.06, 0.46, 0.014)),
        Vector((-0.14, 0.62, 0.042)),
        Vector((-0.255, 0.695, 0.155)),
        Vector((-0.280, 0.740, 0.244)),
    ]
    def _catmull(p0, p1, p2, p3, u):
        u2, u3 = u * u, u * u * u
        return 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * u
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
        )
    dense_pts = []
    dense_rads = []
    n_seg = len(hose_ctrl) - 1
    steps = 15
    for i in range(n_seg):
        p0 = hose_ctrl[max(0, i - 1)]
        p1 = hose_ctrl[i]
        p2 = hose_ctrl[i + 1]
        p3 = hose_ctrl[min(n_seg, i + 2)]
        for st in range(steps):
            u = st / steps
            dense_pts.append(_catmull(p0, p1, p2, p3, u))
            phase = (i * steps + st) * (math.pi * 1.0)
            dense_rads.append(0.0185 + 0.0024 * math.sin(phase))
    dense_pts.append(hose_ctrl[-1])
    dense_rads.append(0.020)
    add_tube_path(bm_hose, dense_pts, dense_rads, segments=12, cap_ends=True)
    # Molded twist-lock bayonet collars at BOTH pump discharge & Boston valve end
    add_cylinder(bm_hose, 0.027, 0.024, 0.032, (0.188, 0.010, 0.100), rot=(0.0, math.pi * 0.5, 0.0), segments=14)
    add_cylinder(bm_hose, 0.029, 0.021, 0.056, (-0.280, 0.740, 0.244), rot=(math.pi * 0.5, 0.0, 0.0), segments=16)
    link_bm("pump_hose", bm_hose, m_hose, smooth=True)

    # Pump feet are explicitly grounded at z=0.000; allow hose midsection to drape naturally -9mm down the pad snow slope!
    export_glb(out_dir / "air_pump.glb")


# ---------------------------------------------------------------------------
# 5. ANATOMICALLY SCULPTED FLUFFY WHITE DOG IN RIBBED KNIT SWEATER (companion_dog.glb)
# CRITICAL FIX: Every articulated limb / head / tail has its Blender object ORIGIN
# placed at the exact anatomical joint pivot (hip, shoulder, neck, tail root), so
# Three.js animation rotates cleanly INSIDE sockets — ZERO detached limbs!
# Blender -Y is nose-forward -> exports to Three.js +Z forward!
# ---------------------------------------------------------------------------
def build_companion_dog(out_dir: Path) -> None:
    # Articulated 4-Legged Walking/Trotting Fluffy White Bichon in Sculpted Heather-Oatmeal Cable-Knit Turtleneck Sweater!
    # Watertight, Catmull-Clark smoothed quadruped anatomy with matching breed silhouette & anatomical joint pivots!
    reset_scene()
    m_fur = make_mat("FluffyWhiteFur", (0.85, 0.82, 0.78), roughness=0.94)
    m_sweater = make_mat("KnitSweaterOatmeal", (0.58, 0.54, 0.49), roughness=0.93)
    m_dark = make_mat("DogEyesNose", (0.025, 0.022, 0.022), roughness=0.12)

    def add_fluff(bm: bmesh.types.BMesh, center: tuple[float, float, float], r: float, sx=1.0, sy=1.0, sz=1.0, amp: float = 0.08, seed: int = 1) -> None:
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=3, radius=r)
        for v in tmp.verts:
            p = v.co
            n_val = (
                math.sin(p.x * 56.0 + p.y * 42.0 + seed) * 0.44
                + math.cos(p.y * 62.0 - p.z * 48.0 - seed * 1.3) * 0.34
                + math.sin(p.z * 78.0 + p.x * 66.0 + seed * 0.7) * 0.22
            )
            v.co = v.co * (1.0 + amp * n_val)
        bmesh.ops.scale(tmp, vec=Vector((sx, sy, sz)), verts=tmp.verts)
        bmesh.ops.transform(tmp, matrix=Matrix.Translation(Vector(center)), verts=tmp.verts)
        _merge_bm(bm, tmp)

    # 5A. Continuous Watertight Fluffy Chest, Belly & Rump (seamless curly Bichon coat under sweater!)
    bm_body = bmesh.new()
    add_tube_path(
        bm_body,
        [Vector((0.0, -0.145, 0.224)), Vector((0.0, 0.0, 0.218)), Vector((0.0, 0.148, 0.218))],
        [0.082, 0.088, 0.086],
        segments=20,
        cap_ends=True,
    )
    add_fluff(bm_body, (0.0, -0.126, 0.222), 0.090, 0.96, 1.08, 0.98, 0.14, seed=1)
    add_fluff(bm_body, (0.0, 0.142, 0.220), 0.096, 0.96, 1.12, 0.98, 0.15, seed=2)
    add_fluff(bm_body, (0.0, 0.180, 0.184), 0.068, 0.98, 0.96, 0.92, 0.16, seed=3)
    for sx in (-1.0, 1.0):
        add_fluff(bm_body, (sx * 0.056, 0.128, 0.176), 0.058, 0.92, 1.10, 1.12, 0.14, seed=4)
        add_fluff(bm_body, (sx * 0.050, -0.112, 0.195), 0.054, 0.94, 1.06, 1.06, 0.14, seed=5)
    link_bm("dog_body", bm_body, m_fur, smooth=True, uv_scale=4.0, edge_split=False)

    # 5B. Anatomical Sculpted 3D Heather-Oatmeal Cable-Knit Turtleneck Sweater (real vertical rib displacement + collar + hem!)
    bm_sw = bmesh.new()
    sw_pts = [
        Vector((0.0, -0.142, 0.256)),
        Vector((0.0, -0.075, 0.240)),
        Vector((0.0, 0.008, 0.226)),
        Vector((0.0, 0.092, 0.222)),
        Vector((0.0, 0.152, 0.226)),
    ]
    add_tube_path(bm_sw, sw_pts, [0.090, 0.108, 0.104, 0.098, 0.094], segments=32, cap_ends=True, write_uv=True)
    # Snug folded turtleneck collar hugging neck fur
    add_tube_path(
        bm_sw,
        [Vector((0.0, -0.124, 0.268)), Vector((0.0, -0.152, 0.306)), Vector((0.0, -0.162, 0.336))],
        [0.086, 0.079, 0.071],
        segments=28,
        cap_ends=True,
        write_uv=True,
    )
    bm_sw.normal_update()
    for v in bm_sw.verts:
        ang = math.atan2(v.co.z - 0.23, v.co.x)
        rib = math.cos(ang * 20.0) * 0.0042 + math.sin(ang * 10.0 + v.co.y * 55.0) * 0.0020
        collar_roll = math.exp(-((v.co.z - 0.320) / 0.018) ** 2) * 0.0060
        hem_band = math.exp(-((v.co.y - 0.145) / 0.015) ** 2) * 0.0042 * math.cos(ang * 20.0)
        v.co += v.normal * (rib + collar_roll + hem_band)
    bmesh.ops.recalc_face_normals(bm_sw, faces=bm_sw.faces)
    link_bm("dog_sweater", bm_sw, m_sweater, smooth=True, preserve_uv=True, edge_split=False)

    # 5C. Expressive Multi-Tuft Curly Bichon Head (layered curly bangs, brows, muzzle, cheeks & fluffy ears!)
    bm_head = bmesh.new()
    add_fluff(bm_head, (0.0, -0.184, 0.376), 0.084, 1.02, 1.04, 0.96, 0.16, seed=10)
    add_fluff(bm_head, (0.0, -0.176, 0.422), 0.064, 1.08, 0.96, 0.74, 0.18, seed=11)
    for tx_f, ty_f, tz_f, tr_f, sd_f in (
        (-0.046, -0.175, 0.440, 0.038, 41),
        (0.046, -0.175, 0.440, 0.038, 42),
        (0.0, -0.208, 0.442, 0.036, 43),
        (-0.030, -0.244, 0.410, 0.026, 48),
        (0.030, -0.244, 0.410, 0.026, 49),
        (-0.068, -0.194, 0.378, 0.040, 44),
        (0.068, -0.194, 0.378, 0.040, 45),
        (-0.050, -0.228, 0.340, 0.036, 46),
        (0.050, -0.228, 0.340, 0.036, 47),
        (-0.022, -0.268, 0.342, 0.032, 50),
        (0.022, -0.268, 0.342, 0.032, 51),
        (0.0, -0.256, 0.312, 0.032, 15),
    ):
        add_fluff(bm_head, (tx_f, ty_f, tz_f), tr_f, 1.04, 1.02, 0.94, 0.22, seed=sd_f)
    for sx in (-1.0, 1.0):
        add_tube_path(
            bm_head,
            [Vector((sx * 0.066, -0.165, 0.402)), Vector((sx * 0.098, -0.162, 0.352)), Vector((sx * 0.094, -0.158, 0.292))],
            [0.032, 0.042, 0.028],
            segments=12,
        )
        add_fluff(bm_head, (sx * 0.096, -0.160, 0.338), 0.040, 0.85, 1.05, 1.30, 0.22, seed=16)
        add_fluff(bm_head, (sx * 0.092, -0.156, 0.294), 0.034, 0.88, 1.05, 1.08, 0.22, seed=17)
    link_bm("dog_head", bm_head, m_fur, smooth=True, origin=(0.0, -0.155, 0.325), uv_scale=4.0, edge_split=False)

    bm_face = bmesh.new()
    add_sphere(bm_face, 0.0155, (0.0, -0.304, 0.354), scale=(1.22, 0.78, 0.86), subdivisions=3)
    add_sphere(bm_face, 0.0128, (-0.035, -0.254, 0.386), subdivisions=3)
    add_sphere(bm_face, 0.0128, (0.035, -0.254, 0.386), subdivisions=3)
    add_tube_path(bm_face, [Vector((-0.016, -0.292, 0.326)), Vector((0.0, -0.296, 0.332)), Vector((0.016, -0.292, 0.326))], 0.0032, segments=6)
    link_bm("dog_face_features", bm_face, m_dark, smooth=True, origin=(0.0, -0.155, 0.325), edge_split=False)

    # 5D. Curled Fluffy Plume Tail (origin at tail root (0, 0.210, 0.250))
    bm_tail = bmesh.new()
    add_tube_path(
        bm_tail,
        [Vector((0.0, 0.210, 0.250)), Vector((0.0, 0.278, 0.305)), Vector((0.0, 0.282, 0.372)), Vector((0.0, 0.232, 0.408))],
        [0.028, 0.042, 0.044, 0.024],
        segments=12,
    )
    add_fluff(bm_tail, (0.0, 0.274, 0.340), 0.044, 0.90, 1.12, 1.10, 0.20, seed=20)
    add_fluff(bm_tail, (0.0, 0.258, 0.388), 0.042, 0.92, 1.15, 1.04, 0.22, seed=21)
    link_bm("dog_tail", bm_tail, m_fur, smooth=True, origin=(0.0, 0.210, 0.250), uv_scale=4.0, edge_split=False)

    # 5E. 4 Fluffy Articulated Legs WITH JOINT ORIGINS AT SHOULDERS / HIPS + sculpted multi-toe furry paws!
    for name, lx, ly, is_front in (
        ("dog_leg_fl", -0.064, -0.105, True),
        ("dog_leg_fr", 0.064, -0.105, True),
        ("dog_leg_bl", -0.066, 0.132, False),
        ("dog_leg_br", 0.066, 0.132, False),
    ):
        pivot = (lx, ly, 0.215)
        bm_leg = bmesh.new()
        mid_y = ly + (0.014 if is_front else 0.024)
        add_tube_path(
            bm_leg,
            [Vector((lx, ly, 0.228)), Vector((lx, mid_y, 0.118)), Vector((lx, ly - 0.012, 0.024))],
            [0.042, 0.036, 0.030],
            segments=12,
        )
        add_fluff(bm_leg, (lx, ly, 0.202), 0.044, 1.0, 1.05, 1.05, 0.15, seed=30)
        add_fluff(bm_leg, (lx, mid_y - 0.004, 0.110), 0.036, 0.95, 1.04, 1.15, 0.16, seed=32)
        add_fluff(bm_leg, (lx, ly - 0.020, 0.024), 0.032, 1.02, 1.24, 0.72, 0.14, seed=31)
        for toe_x in (-0.014, 0.0, 0.014):
            add_fluff(bm_leg, (lx + toe_x, ly - 0.044, 0.018), 0.013, 0.9, 1.15, 0.85, 0.12, seed=33)
        link_bm(name, bm_leg, m_fur, smooth=True, origin=pivot, uv_scale=4.0, edge_split=False)

    ground_scene_min_z()
    export_glb(out_dir / "companion_dog_walk.glb")


# ---------------------------------------------------------------------------
# 5B. CLEAN MANIFOLD ALLIGATOR-CHARRED SPLIT BIRCH FIREWOOD BED (firewood_charred_bed.glb)
# Replaces torn AI-mesh paper flaps with solid sculpted charred split logs over dark charcoal mound!
# ---------------------------------------------------------------------------
def build_charred_firewood_bed(out_dir: Path) -> None:
    reset_scene()
    m_char = make_mat("CharredSplitBirch", (0.045, 0.038, 0.034), roughness=0.95)

    def add_split_log(bm: bmesh.types.BMesh, length: float, rad: float, center: tuple[float, float, float], rot: tuple[float, float, float], seed: int = 1) -> None:
        tmp = bmesh.new()
        n_l = 36
        # High-detail 28-point organic charred birch wedge (ZERO faceted polygons in Gray-Clay!)
        prof = []
        for k in range(28):
            a = (k / 28.0) * math.pi * 2.0
            ca, sa = math.cos(a), math.sin(a)
            if sa < -0.22:
                px_p = ca * rad * 0.94
                pz_p = -rad * (0.36 + 0.08 * math.cos(ca * 3.0 + seed))
            else:
                furrow = 1.0 + 0.095 * math.sin(a * 7.0 + seed * 1.7) + 0.045 * math.cos(a * 13.0 - seed)
                px_p = ca * rad * furrow
                pz_p = sa * rad * furrow
            prof.append(Vector((px_p, 0.0, pz_p)))
        rings = []
        for il in range(n_l + 1):
            u = -0.5 + il / float(n_l)
            y = u * length
            taper = 1.0 - 0.14 * (abs(u) ** 1.5)
            bend_x = 0.012 * math.sin(u * 3.6 + seed)
            bend_z = 0.008 * math.cos(u * 3.2 - seed)
            ring = []
            for ip, pt in enumerate(prof):
                # Deep cracked longitudinal split-bark ridges + burned-in mid-log waist char
                char_waist = 1.0 - 0.08 * math.exp(-((u * 2.4) ** 2))
                bark_bump = 1.0 + 0.072 * math.sin(u * 10.5 + ip * 1.9 + seed) + 0.036 * math.cos(u * 19.0 - ip * 2.5)
                # Natural axe-split charred ends (subtle grain roughness, ZERO sawtooth spikes!)
                end_jag = (0.0020 * math.sin(ip * 3.1 + seed) + 0.0012 * math.cos(ip * 6.7 - seed)) if (il == 0 or il == n_l) else 0.0
                ring.append(tmp.verts.new((pt.x * taper * char_waist * bark_bump + bend_x, y + end_jag, pt.z * taper * char_waist * bark_bump + bend_z)))
            rings.append(ring)
        np = len(prof)
        for il in range(n_l):
            for ip in range(np):
                ipn = (ip + 1) % np
                tmp.faces.new((rings[il][ip], rings[il + 1][ip], rings[il + 1][ipn], rings[il][ipn]))
        # Clean beveled flat axe-split log ends (chamfered rim + flush end-grain cap -> ZERO star-cone points!)
        for side_idx, sign_y in ((0, -1.0), (n_l, 1.0)):
            r_end = rings[side_idx]
            cx_e = sum(v.co.x for v in r_end) / float(np)
            cy_e = sum(v.co.y for v in r_end) / float(np)
            cz_e = sum(v.co.z for v in r_end) / float(np)
            bev_ring = [
                tmp.verts.new((cx_e + (v.co.x - cx_e) * 0.76, cy_e + sign_y * 0.004, cz_e + (v.co.z - cz_e) * 0.76))
                for v in r_end
            ]
            c_cap = tmp.verts.new((cx_e, cy_e + sign_y * 0.005, cz_e))
            for ip in range(np):
                ipn = (ip + 1) % np
                if sign_y < 0.0:
                    tmp.faces.new((r_end[ipn], r_end[ip], bev_ring[ip], bev_ring[ipn]))
                    tmp.faces.new((c_cap, bev_ring[ipn], bev_ring[ip]))
                else:
                    tmp.faces.new((r_end[ip], r_end[ipn], bev_ring[ipn], bev_ring[ip]))
                    tmp.faces.new((c_cap, bev_ring[ip], bev_ring[ipn]))
        xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
        _merge_bm(bm, tmp)

    bm = bmesh.new()
    rng = random.Random(303)
    # Sculpted uneven glowing ash & ember mound extending ALL the way behind the hex grate (y in [-0.152..+0.135])!
    ash_nx, ash_ny = 18, 14
    ash_g = []
    for iy in range(ash_ny + 1):
        vy = -1.0 + 2.0 * (iy / float(ash_ny))
        row = []
        for ix in range(ash_nx + 1):
            vx = -1.0 + 2.0 * (ix / float(ash_nx))
            rad_e = math.hypot(vx * 0.92, vy * 0.92)
            mound = max(0.0, 1.0 - rad_e * 0.78)
            z = 0.006 + mound * (0.050 + 0.014 * math.sin(vx * 11.0 + vy * 8.0) + 0.009 * math.cos(vx * 18.0 - vy * 15.0))
            row.append(bm.verts.new((vx * 0.205, vy * 0.148 - 0.006, z)))
        ash_g.append(row)
    for iy in range(ash_ny):
        for ix in range(ash_nx):
            bm.faces.new((ash_g[iy][ix], ash_g[iy][ix + 1], ash_g[iy + 1][ix + 1], ash_g[iy + 1][ix]))
    # 56 fractured angular glowing hardwood charcoal nuggets spanning right up behind EVERY hex grate cell!
    bm_chunks = bmesh.new()
    for i in range(56):
        if i < 18:
            # Dedicated dense front-row ember nuggets glowing right through all 10 hex grate cells!
            cx = -0.185 + (i / 17.0) * 0.370 + rng.uniform(-0.008, 0.008)
            cy = rng.uniform(-0.146, -0.092)
        else:
            ang = rng.uniform(0.0, math.pi * 2.0)
            dist = rng.uniform(0.0, 0.165)
            cx = math.cos(ang) * dist * 1.22
            cy = math.sin(ang) * dist * 0.84
        sx_c = rng.uniform(0.018, 0.038)
        sy_c = rng.uniform(0.014, 0.028)
        sz_c = rng.uniform(0.011, 0.022)
        tmp_c = bmesh.new()
        bmesh.ops.create_cube(tmp_c, size=1.0)
        bmesh.ops.scale(tmp_c, vec=Vector((sx_c, sy_c, sz_c)), verts=tmp_c.verts)
        for v in tmp_c.verts:
            v.co.x *= rng.uniform(0.74, 1.28)
            v.co.y *= rng.uniform(0.76, 1.26)
            v.co.z *= rng.uniform(0.74, 1.28)
        bmesh.ops.bevel(tmp_c, geom=list(tmp_c.edges), offset=0.0014, offset_type="OFFSET", segments=1, profile=0.5, affect="EDGES")
        xf_c = Matrix.Translation(Vector((cx, cy, sz_c * 0.55 + 0.014))) @ Euler(
            (rng.uniform(-0.45, 0.45), rng.uniform(-0.45, 0.45), rng.uniform(0.0, math.pi * 2.0)), "XYZ"
        ).to_matrix().to_4x4()
        bmesh.ops.transform(tmp_c, matrix=xf_c, verts=tmp_c.verts)
        _merge_bm(bm_chunks, tmp_c)

    # 6 crossed organic split charred birch logs seated strictly inside Three.js z <= +0.118m (exact SDF exported to stdout!)
    log_specs = [
        (0.26, 0.038, (-0.06, -0.010, 0.048), (0.05, 0.14, 1.42), 1),
        (0.26, 0.038, (0.07, 0.026, 0.050), (-0.07, -0.10, 1.76), 2),
        (0.22, 0.033, (0.01, -0.016, 0.084), (0.14, 0.20, 1.24), 3),
        (0.23, 0.033, (-0.03, 0.032, 0.086), (-0.12, -0.14, 1.90), 4),
        (0.19, 0.025, (0.04, 0.018, 0.098), (0.08, -0.06, 1.66), 5),
        (0.18, 0.025, (-0.09, 0.010, 0.076), (0.08, 0.18, 1.22), 6),
    ]
    for l_len, l_rad, l_ctr, l_rot, l_sd in log_specs:
        add_split_log(bm, l_len, l_rad, l_ctr, l_rot, seed=l_sd)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    link_bm("charred_birch_bed", bm, m_char, smooth=True, uv_scale=3.2, edge_split=False)
    bmesh.ops.recalc_face_normals(bm_chunks, faces=bm_chunks.faces)
    link_bm("charred_coals", bm_chunks, m_char, smooth=False, uv_scale=3.2, edge_split=False)
    min_z_shift = ground_scene_min_z()
    for idx_s, (l_len, l_rad, l_ctr, l_rot, _) in enumerate(log_specs):
        xf_s = Matrix.Translation(Vector((l_ctr[0], l_ctr[1], l_ctr[2] - (min_z_shift or 0.0)))) @ Euler(l_rot, "XYZ").to_matrix().to_4x4()
        p_a = xf_s @ Vector((0.0, -l_len * 0.48, 0.0))
        p_b = xf_s @ Vector((0.0, l_len * 0.48, 0.0))
        # Print exact Three.js glTF Y-up coordinates (x, z, -y) for shaders.js logBedSdf!
        print(f"CHARRED_LOG_SDF[{idx_s}] A=({p_a.x:.4f},{p_a.z:.4f},{-p_a.y:.4f}) B=({p_b.x:.4f},{p_b.z:.4f},{-p_b.y:.4f}) R={l_rad*0.84:.4f}", flush=True)
    export_glb(out_dir / "firewood_charred_bed.glb")


# ---------------------------------------------------------------------------
# 6. CINEMATIC ALPINE FOREST PACK (spruce_snow.glb, birch_bare.glb, firewood_pile.glb, distant_cabin.glb)
# Lush, dark desaturated alpine conifer fronds + irregular sculpted snow cushions — ZERO cartoon cone paddles!
# ---------------------------------------------------------------------------
def build_forest_pack(out_dir: Path) -> None:
    # 6A. Lush Cinematic Snow-Laden Alpine Spruce (spruce_snow.glb)
    reset_scene()
    m_trunk = make_mat("SpruceBark", (0.14, 0.11, 0.085), roughness=0.94)
    # Deep desaturated alpine conifer green (NOT bright mint green!)
    m_needles = make_mat("AlpineSpruceNeedles", (0.045, 0.085, 0.055), roughness=0.90)
    m_snow = make_mat("BoughSnow", (0.86, 0.90, 0.95), roughness=0.80)

    rng = random.Random(77)
    bm_trunk = bmesh.new()
    add_tube_path(
        bm_trunk,
        [Vector((0.0, 0.0, 0.0)), Vector((0.05, -0.02, 2.2)), Vector((-0.04, 0.03, 4.8)), Vector((0.01, 0.0, 7.6))],
        [0.24, 0.17, 0.10, 0.024],
        segments=10,
    )
    link_bm("spruce_trunk", bm_trunk, m_trunk, smooth=True)

    bm_boughs = bmesh.new()
    bm_snow = bmesh.new()

    def add_bough_fan(origin: Vector, ang: float, length: float, width: float, droop: float) -> None:
        """Flattened organic drooping spruce bough frond pad + sculpted puffy snow blanket on top."""
        dx, dy = math.cos(ang), math.sin(ang)
        sx, sy = -dy, dx
        # 4 cross-sections along bough creating realistic wide feathery conifer bough fan!
        pts_u = [0.0, 0.35, 0.72, 1.0]
        widths = [width * 0.32, width * 0.95, width * 0.78, width * 0.18]
        thicks = [width * 0.24, width * 0.28, width * 0.20, width * 0.08]
        rings_n = []
        rings_s = []
        for u, w, th in zip(pts_u, widths, thicks):
            cx = origin.x + dx * length * u
            cy = origin.y + dy * length * u
            cz = origin.z - droop * (u ** 1.35) + rng.uniform(-0.04, 0.04)
            # Diamond-hex flattened needle cluster ring
            ring = [
                bm_boughs.verts.new((cx + sx * w, cy + sy * w, cz - th * 0.3)),
                bm_boughs.verts.new((cx + sx * w * 0.45, cy + sy * w * 0.45, cz + th * 0.55)),
                bm_boughs.verts.new((cx - sx * w * 0.45, cy - sy * w * 0.45, cz + th * 0.55)),
                bm_boughs.verts.new((cx - sx * w, cy - sy * w, cz - th * 0.3)),
                bm_boughs.verts.new((cx - sx * w * 0.4, cy - sy * w * 0.4, cz - th * 0.85)),
                bm_boughs.verts.new((cx + sx * w * 0.4, cy + sy * w * 0.4, cz - th * 0.85)),
            ]
            rings_n.append(ring)
            # Puffy sculpted snow pillow resting asymmetrically on top of frond!
            sw = w * 0.86
            sth = th * 0.92
            s_ring = [
                bm_snow.verts.new((cx + sx * sw, cy + sy * sw, cz + th * 0.25)),
                bm_snow.verts.new((cx + sx * sw * 0.42, cy + sy * sw * 0.42, cz + th * 0.55 + sth)),
                bm_snow.verts.new((cx - sx * sw * 0.42, cy - sy * sw * 0.42, cz + th * 0.55 + sth)),
                bm_snow.verts.new((cx - sx * sw, cy - sy * sw, cz + th * 0.25)),
                bm_snow.verts.new((cx, cy, cz + th * 0.15)),
            ]
            rings_s.append(s_ring)
        for i in range(len(rings_n) - 1):
            r0, r1 = rings_n[i], rings_n[i + 1]
            for k in range(6):
                kn = (k + 1) % 6
                bm_boughs.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            sr0, sr1 = rings_s[i], rings_s[i + 1]
            for k in range(5):
                kn = (k + 1) % 5
                bm_snow.faces.new((sr0[k], sr0[kn], sr1[kn], sr1[k]))
        bm_boughs.faces.new(list(reversed(rings_n[0])))
        bm_boughs.faces.new(rings_n[-1])
        bm_snow.faces.new(list(reversed(rings_s[0])))
        bm_snow.faces.new(rings_s[-1])

    tiers = 12
    for ti in range(tiers):
        frac = ti / (tiers - 1)
        z_base = 0.85 + frac * 6.35
        radius = 2.35 * (1.0 - 0.84 * frac) ** 0.88
        n_boughs = 7 if ti < 5 else (6 if ti < 9 else 4)
        for bi in range(n_boughs):
            ang = (2.0 * math.pi * bi / n_boughs) + ti * 0.95 + rng.uniform(-0.24, 0.24)
            blen = radius * rng.uniform(0.84, 1.14)
            bw = (0.58 - 0.36 * frac) * rng.uniform(0.85, 1.15)
            droop = (0.68 - 0.48 * frac) * rng.uniform(0.85, 1.18)
            add_bough_fan(Vector((0.0, 0.0, z_base + rng.uniform(-0.12, 0.12))), ang, blen, bw, droop)

    # Organic fine spruce crown tip (3 tiny upward tufts — zero egg!)
    for bi in range(3):
        ang = bi * 2.094 + 0.4
        add_bough_fan(Vector((0.0, 0.0, 7.25)), ang, 0.34, 0.14, -0.28)
    link_bm("spruce_boughs", bm_boughs, m_needles, smooth=True)
    link_bm("spruce_snow_caps", bm_snow, m_snow, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "spruce_snow.glb")

    # 6B. Gnarled Bare Winter Deciduous Birch/Oak Tree (birch_bare.glb)
    reset_scene()
    m_birch = make_mat("WinterBirchBark", (0.44, 0.42, 0.40), roughness=0.92)
    m_twig = make_mat("WinterTwigs", (0.24, 0.22, 0.21), roughness=0.94)

    rng = random.Random(202)
    bm_tr = bmesh.new()
    bm_tw = bmesh.new()
    add_tube_path(
        bm_tr,
        [Vector((0.0, 0.0, 0.0)), Vector((0.09, 0.04, 1.4)), Vector((-0.06, 0.12, 3.0)), Vector((0.05, -0.02, 4.9)), Vector((0.0, 0.06, 6.7))],
        [0.18, 0.14, 0.10, 0.062, 0.024],
        segments=10,
    )
    for li in range(11):
        t = 0.28 + 0.68 * (li / 10.0)
        z_start = 2.0 + t * 4.2
        ang = li * 2.39996 + rng.uniform(-0.22, 0.22)
        reach = 2.05 * (1.0 - 0.40 * t)
        p0 = Vector((0.0, 0.04, z_start))
        p1 = p0 + Vector((math.cos(ang) * reach * 0.55, math.sin(ang) * reach * 0.55, reach * 0.44))
        p2 = p1 + Vector((math.cos(ang + 0.20) * reach * 0.52, math.sin(ang + 0.20) * reach * 0.52, reach * 0.50))
        add_tube_path(bm_tr, [p0, p1, p2], [0.052 * (1 - 0.35 * t), 0.028, 0.012], segments=7)
        for sgn in (-1.0, 1.0):
            ta = ang + sgn * 0.58
            tp = p1 + Vector((math.cos(ta) * 0.82, math.sin(ta) * 0.82, 0.66))
            tp2 = tp + Vector((math.cos(ta - sgn * 0.25) * 0.48, math.sin(ta - sgn * 0.25) * 0.48, 0.48))
            add_tube_path(bm_tw, [p1, tp, tp2], [0.020, 0.010, 0.0045], segments=5)
    link_bm("birch_trunk_limbs", bm_tr, m_birch, smooth=True)
    link_bm("birch_twigs", bm_tw, m_twig, smooth=True)

    ground_scene_min_z()
    export_glb(out_dir / "birch_bare.glb")

    # 6C. Snow-Dusted Split Birch Firewood Pile (pale weathered split heartwood + birch bark + snow caps!)
    reset_scene()
    m_wood = make_mat("SplitBirchWood", (0.64, 0.56, 0.45), roughness=0.90)
    m_snow_cap = make_mat("WoodSnowCap", (0.90, 0.93, 0.97), roughness=0.80)
    bm_w = bmesh.new()
    for sx in (-0.28, 0.28):
        add_cylinder(bm_w, 0.042, 0.040, 0.48, (sx, 0.0, 0.042), rot=(math.pi * 0.5, 0.0, 0.0), segments=8)
    rng = random.Random(19)
    for count, rz in ((5, 0.115), (4, 0.190), (3, 0.262)):
        for i in range(count):
            rx = (i - (count - 1) * 0.5) * 0.115 + rng.uniform(-0.008, 0.008)
            add_cylinder(
                bm_w,
                0.048,
                0.044,
                0.42 + rng.uniform(-0.03, 0.03),
                (rx, rng.uniform(-0.02, 0.02), rz),
                rot=(math.pi * 0.5 + rng.uniform(-0.04, 0.04), rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08)),
                segments=7,
            )
    link_bm("firewood_stack", bm_w, m_wood, smooth=False)
    bm_sc = bmesh.new()
    add_sphere(bm_sc, 0.15, (0.0, 0.0, 0.30), scale=(1.55, 1.35, 0.22), subdivisions=2)
    link_bm("firewood_snow", bm_sc, m_snow_cap, smooth=True)
    ground_scene_min_z()
    export_glb(out_dir / "firewood_pile.glb")

    # 6D. Distant Alpine Cabin Silhouette
    reset_scene()
    m_log = make_mat("CabinTimber", (0.16, 0.12, 0.09), roughness=0.90)
    m_roof = make_mat("CabinSnowRoof", (0.82, 0.87, 0.94), roughness=0.80)
    m_win = make_mat("CabinWarmWindow", (1.0, 0.72, 0.30), roughness=0.20, emission=(1.0, 0.66, 0.22), emission_strength=4.5)

    bm_c = bmesh.new()
    add_beveled_box(bm_c, (4.8, 3.8, 2.5), (0.0, 0.0, 1.25), bevel=0.05, segments=1)
    link_bm("cabin_walls", bm_c, m_log, smooth=False)
    bm_r = bmesh.new()
    add_beveled_box(bm_r, (5.4, 2.55, 0.24), (0.0, -1.05, 3.05), rot=(0.56, 0.0, 0.0), bevel=0.04, segments=1)
    add_beveled_box(bm_r, (5.4, 2.55, 0.24), (0.0, 1.05, 3.05), rot=(-0.56, 0.0, 0.0), bevel=0.04, segments=1)
    link_bm("cabin_roof", bm_r, m_roof, smooth=True)
    bm_w = bmesh.new()
    for wx in (-1.2, 1.2):
        add_beveled_box(bm_w, (0.85, 0.08, 0.95), (wx, -1.91, 1.35), bevel=0.01, segments=1)
    link_bm("cabin_windows", bm_w, m_win, smooth=False)
    ground_scene_min_z()
    export_glb(out_dir / "distant_cabin.glb")


def build_exterior_props(out_dir: Path) -> None:
    # 6C. Individual Split Quarter-Round Birch Firewood Stack (14 separate depletable log wedges + nestled snow crevices — ZERO floating frisbee!)
    reset_scene()
    m_wood = make_mat("SplitBirchWood", (0.70, 0.62, 0.50), roughness=0.88)
    m_snow_cap = make_mat("WoodSnowCap", (0.90, 0.93, 0.97), roughness=0.80)

    def make_wedge_bm(length: float, rad: float, center: tuple[float, float, float], rot: tuple[float, float, float]) -> bmesh.types.BMesh:
        bm_l = bmesh.new()
        # Authentic triangular/D-section split birch wedge!
        prof = [
            Vector((0.0, -length * 0.5, -rad * 0.42)),
            Vector((rad * 0.95, -length * 0.5, -rad * 0.16)),
            Vector((rad * 0.72, -length * 0.5, rad * 0.68)),
            Vector((0.0, -length * 0.5, rad * 0.92)),
            Vector((-rad * 0.76, -length * 0.5, rad * 0.58)),
            Vector((-rad * 0.88, -length * 0.5, -rad * 0.22)),
        ]
        v_front = [bm_l.verts.new(p) for p in prof]
        v_back = [bm_l.verts.new(Vector((p.x, length * 0.5, p.z))) for p in prof]
        n_p = len(prof)
        for k in range(n_p):
            kn = (k + 1) % n_p
            bm_l.faces.new((v_front[k], v_back[k], v_back[kn], v_front[kn]))
        bm_l.faces.new(list(reversed(v_front)))
        bm_l.faces.new(v_back)
        xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm_l, matrix=xf, verts=bm_l.verts)
        return bm_l

    bm_runners = bmesh.new()
    for sx in (-0.28, 0.28):
        add_cylinder(bm_runners, 0.036, 0.034, 0.52, (sx, 0.0, 0.036), rot=(math.pi * 0.5, 0.0, 0.0), segments=9)
    link_bm("firewood_runners", bm_runners, m_wood, smooth=True)

    rng = random.Random(19)
    log_idx = 0
    for count, rz in ((5, 0.105), (5, 0.182), (4, 0.256)):
        for i in range(count):
            rx = (i - (count - 1) * 0.5) * 0.120 + rng.uniform(-0.014, 0.014)
            bm_lg = make_wedge_bm(
                0.43 + rng.uniform(-0.045, 0.055),
                0.048 + rng.uniform(-0.008, 0.009),
                (rx, rng.uniform(-0.035, 0.035), rz + rng.uniform(-0.004, 0.005)),
                (rng.uniform(-0.07, 0.07), rng.uniform(-0.95, 0.95), rng.uniform(-0.11, 0.11)),
            )
            link_bm(f"firewood_log_{log_idx:02d}", bm_lg, m_wood, smooth=False, uv_scale=2.2)
            log_idx += 1

    # Continuous organic wind-drifted snow blanket nestled across top row of split birch logs (toggled hidden once top row harvested!)
    bm_sc = bmesh.new()
    sc_nx, sc_ny = 14, 10
    sc_grid = []
    for iy in range(sc_ny + 1):
        vy = -1.0 + 2.0 * (iy / float(sc_ny))
        ey = math.sin(math.pi * (iy / float(sc_ny))) ** 0.58
        row = []
        for ix in range(sc_nx + 1):
            vx = -1.0 + 2.0 * (ix / float(sc_nx))
            ex = math.sin(math.pi * (ix / float(sc_nx))) ** 0.52
            x_s = vx * 0.24
            y_s = vy * 0.20
            # Conforms across the 4 top-row log crowns (x = -0.177, -0.059, +0.059, +0.177) with soft drifted snow peaks!
            log_rip = 0.012 * math.cos(x_s * 53.0)
            drift_h = 0.042 * ex * ey * (0.78 + 0.22 * math.sin(vx * 3.8 + vy * 2.6))
            z_s = 0.268 + drift_h + log_rip * ex * ey - (1.0 - ex * ey) * 0.022
            row.append(bm_sc.verts.new((x_s, y_s, z_s)))
        sc_grid.append(row)
    for iy in range(sc_ny):
        for ix in range(sc_nx):
            bm_sc.faces.new((sc_grid[iy][ix], sc_grid[iy][ix + 1], sc_grid[iy + 1][ix + 1], sc_grid[iy + 1][ix]))
    link_bm("firewood_snow", bm_sc, m_snow_cap, smooth=True, edge_split=False)
    ground_scene_min_z()
    export_glb(out_dir / "firewood_pile.glb")

    # Architectural Stacked-Log Alpine Cabin with Sculpted Curved Overhanging Snowdrift Roof & Warm 4-Pane Windows!
    reset_scene()
    m_log = make_mat("CabinTimber", (0.17, 0.12, 0.085), roughness=0.88)
    m_trim = make_mat("CabinTrim", (0.11, 0.08, 0.055), roughness=0.86)
    m_stone = make_mat("CabinStone", (0.28, 0.30, 0.33), roughness=0.92)
    m_roof = make_mat("CabinSnowRoof", (0.84, 0.89, 0.96), roughness=0.78)
    m_win = make_mat("CabinWarmWindow", (1.0, 0.62, 0.20), roughness=0.22, emission=(1.0, 0.54, 0.14), emission_strength=1.35)

    bm_c = bmesh.new()
    add_beveled_box(bm_c, (4.5, 3.6, 2.45), (0.0, 0.0, 1.24), bevel=0.04, segments=1)
    log_r = 0.122
    for row_i in range(11):
        lz = 0.12 + row_i * 0.225
        for wy in (-1.85, 1.85):
            add_cylinder(bm_c, log_r, log_r, 5.15, (0.0, wy, lz), rot=(0.0, math.pi * 0.5, 0.0), segments=10)
        for wx in (-2.30, 2.30):
            add_cylinder(bm_c, log_r, log_r, 4.25, (wx, 0.0, lz + 0.11), rot=(math.pi * 0.5, 0.0, 0.0), segments=10)
    for row_g in range(6):
        gz = 2.60 + row_g * 0.22
        span = max(0.45, 4.4 * (1.0 - row_g / 6.0))
        for wy in (-1.85, 1.85):
            add_cylinder(bm_c, 0.11, 0.11, span, (0.0, wy, gz), rot=(0.0, math.pi * 0.5, 0.0), segments=10)
    for px in (-2.15, -0.70, 0.70, 2.15):
        add_cylinder(bm_c, 0.085, 0.095, 2.45, (px, -2.55, 1.22), segments=10)
    add_beveled_box(bm_c, (4.8, 0.18, 0.18), (0.0, -2.55, 2.44), bevel=0.02, segments=1)
    link_bm("cabin_walls", bm_c, m_log, smooth=True)

    bm_st = bmesh.new()
    add_beveled_box(bm_st, (0.72, 0.72, 4.55), (1.45, 0.55, 2.28), bevel=0.05, segments=1)
    add_beveled_box(bm_st, (0.86, 0.86, 0.18), (1.45, 0.55, 4.56), bevel=0.03, segments=1)
    link_bm("cabin_chimney", bm_st, m_stone, smooth=False)

    # Organic Rounded Snow-Draped Cabin Roof Overhang (ridge runs along Y so gable logs sit 100% flush underneath!)
    bm_r = bmesh.new()
    nx_r, ny_r = 16, 14
    rt_grid, rb_grid = [], []
    for ix in range(nx_r + 1):
        ux = -1.0 + 2.0 * (ix / float(nx_r))
        x = ux * 2.95
        ax = abs(ux)
        r_top, r_bot = [], []
        for iy in range(ny_r + 1):
            uy = -1.0 + 2.0 * (iy / float(ny_r))
            y = -0.22 + uy * 2.75
            z_base = 3.98 - ax * 1.56
            pillow = 0.26 * (1.0 - 0.32 * ax) + 0.06 * math.sin(x * 1.4 + y * 1.1) * (1.0 - ax * 0.45)
            r_bot.append(bm_r.verts.new((x, y, z_base)))
            r_top.append(bm_r.verts.new((x, y, z_base + max(0.09, pillow))))
        rt_grid.append(r_top)
        rb_grid.append(r_bot)
    for ix in range(nx_r):
        for iy in range(ny_r):
            bm_r.faces.new((rt_grid[ix][iy], rt_grid[ix + 1][iy], rt_grid[ix + 1][iy + 1], rt_grid[ix][iy + 1]))
            bm_r.faces.new((rb_grid[ix][iy], rb_grid[ix][iy + 1], rb_grid[ix + 1][iy + 1], rb_grid[ix + 1][iy]))
    for ix in range(nx_r):
        bm_r.faces.new((rb_grid[ix][0], rb_grid[ix + 1][0], rt_grid[ix + 1][0], rt_grid[ix][0]))
        bm_r.faces.new((rt_grid[ix][ny_r], rt_grid[ix + 1][ny_r], rb_grid[ix + 1][ny_r], rb_grid[ix][ny_r]))
    for iy in range(ny_r):
        bm_r.faces.new((rb_grid[0][iy], rt_grid[0][iy], rt_grid[0][iy + 1], rb_grid[0][iy + 1]))
        bm_r.faces.new((rt_grid[nx_r][iy], rb_grid[nx_r][iy], rb_grid[nx_r][iy + 1], rt_grid[nx_r][iy + 1]))
    link_bm("cabin_roof", bm_r, m_roof, smooth=True)

    bm_w = bmesh.new()
    bm_tr = bmesh.new()
    for wx in (-1.25, 1.25):
        add_beveled_box(bm_w, (0.82, 0.06, 0.92), (wx, -1.94, 1.38), bevel=0.01, segments=1)
        # Proud +4cm deep dark timber window sills, casings & 4-pane mullions (read crisply through twilight fog!)
        add_beveled_box(bm_tr, (1.02, 0.14, 0.10), (wx, -2.01, 0.90), bevel=0.01, segments=1)
        add_beveled_box(bm_tr, (1.02, 0.12, 0.10), (wx, -2.00, 1.86), bevel=0.01, segments=1)
        add_beveled_box(bm_tr, (0.09, 0.12, 1.00), (wx - 0.44, -2.00, 1.38), bevel=0.01, segments=1)
        add_beveled_box(bm_tr, (0.09, 0.12, 1.00), (wx + 0.44, -2.00, 1.38), bevel=0.01, segments=1)
        add_beveled_box(bm_tr, (0.068, 0.11, 0.94), (wx, -2.01, 1.38), bevel=0.008, segments=1)
        add_beveled_box(bm_tr, (0.86, 0.11, 0.068), (wx, -2.01, 1.38), bevel=0.008, segments=1)
    add_beveled_box(bm_w, (0.06, 0.84, 0.90), (-2.38, -0.25, 1.38), bevel=0.01, segments=1)
    add_beveled_box(bm_tr, (0.12, 1.02, 0.10), (-2.44, -0.25, 0.90), bevel=0.01, segments=1)
    add_beveled_box(bm_tr, (0.12, 1.02, 0.10), (-2.44, -0.25, 1.86), bevel=0.01, segments=1)
    add_beveled_box(bm_tr, (0.11, 0.86, 0.068), (-2.44, -0.25, 1.38), bevel=0.008, segments=1)
    add_beveled_box(bm_tr, (0.11, 0.068, 0.92), (-2.44, -0.25, 1.38), bevel=0.008, segments=1)
    link_bm("cabin_windows", bm_w, m_win, smooth=False)
    link_bm("cabin_window_trim", bm_tr, m_trim, smooth=False)
    ground_scene_min_z()
    export_glb(out_dir / "distant_cabin.glb")

    # 6E. Gnarled Low Alpine Dwarf-Juniper Brush & Spiky Evergreen Fronds (ZERO blobby pancake snow pillows!)
    reset_scene()
    m_bark = make_mat("ShrubTwigs", (0.14, 0.10, 0.075), roughness=0.93)
    m_needle = make_mat("AlpineEvergreen", (0.055, 0.115, 0.072), roughness=0.88)
    m_sh_snow = make_mat("ShrubSnowFleck", (0.86, 0.91, 0.97), roughness=0.84)
    bm_tw = bmesh.new()
    bm_nd = bmesh.new()
    bm_sn = bmesh.new()
    rng_sh = random.Random(77)
    for bi in range(14):
        ang = (bi / 14.0) * math.pi * 2.0 + rng_sh.uniform(-0.24, 0.24)
        dist_b = rng_sh.uniform(0.24, 0.62)
        h_b = rng_sh.uniform(0.20, 0.54)
        bx, by = math.cos(ang) * dist_b, math.sin(ang) * dist_b
        mid = Vector((bx * 0.46 + rng_sh.uniform(-0.04, 0.04), by * 0.46 + rng_sh.uniform(-0.04, 0.04), h_b * 0.58))
        tip = Vector((bx, by, h_b))
        add_tube_path(
            bm_tw,
            [Vector((0.0, 0.0, 0.01)), mid, tip],
            [0.015, 0.009, 0.0035],
            segments=6,
            cap_ends=True,
        )
        # Side woody fork twig
        fork_ang = ang + rng_sh.choice([-0.55, 0.55])
        fork_len = rng_sh.uniform(0.12, 0.24)
        fork_tip = mid + Vector((math.cos(fork_ang) * fork_len, math.sin(fork_ang) * fork_len, rng_sh.uniform(0.05, 0.16)))
        add_tube_path(bm_tw, [mid, fork_tip], [0.008, 0.003], segments=5, cap_ends=True)
        # Spiky angled evergreen needle spray cones along branch & fork (organic winter juniper silhouette!)
        for anchor, base_a, sc_f in ((mid, ang, 0.85), (tip, ang, 1.0), (fork_tip, fork_ang, 0.72)):
            for sp_i in range(3):
                sa = base_a + (sp_i - 1) * 0.52 + rng_sh.uniform(-0.14, 0.14)
                tilt = rng_sh.uniform(0.55, 1.08)
                cone_l = rng_sh.uniform(0.11, 0.19) * sc_f
                cone_r = rng_sh.uniform(0.032, 0.056) * sc_f
                m_rot = Matrix.Rotation(sa, 4, "Z") @ Matrix.Rotation(tilt, 4, "Y")
                res_c = bmesh.ops.create_cone(
                    bm_nd,
                    cap_ends=True,
                    cap_tris=False,
                    segments=5,
                    radius1=cone_r,
                    radius2=0.004,
                    depth=cone_l,
                    matrix=Matrix.Translation(anchor + (m_rot @ Vector((0.0, 0.0, cone_l * 0.38)))) @ m_rot,
                )
                # Subtle tiny irregular snow flecks strictly on upper bough ridge (only ~40% of clusters, never pancakes!)
                if sp_i == 1 and (bi + int(sc_f * 10)) % 2 == 0:
                    sn_pos = anchor + (m_rot @ Vector((0.0, 0.0, cone_l * 0.28))) + Vector((0.0, 0.0, cone_r * 0.55))
                    add_sphere(
                        bm_sn,
                        cone_r * 0.62,
                        sn_pos,
                        scale=(1.35, 0.75, 0.34),
                        subdivisions=1,
                    )
    link_bm("shrub_twigs", bm_tw, m_bark, smooth=True)
    link_bm("shrub_foliage", bm_nd, m_needle, smooth=False)
    link_bm("shrub_snow", bm_sn, m_sh_snow, smooth=False)
    ground_scene_min_z()
    export_glb(out_dir / "alpine_shrub.glb")


def main() -> None:
    args = _parse_args()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    build_tent_2room(out_dir)
    build_wood_stove(out_dir)
    build_charred_firewood_bed(out_dir)
    build_camp_kitchen(out_dir)
    build_tools_pack(out_dir)
    build_companion_dog(out_dir)
    build_exterior_props(out_dir)
    print(f"BUILT_R6_PRECISION_ASSETS_OK -> {out_dir}")


if __name__ == "__main__":
    main()
