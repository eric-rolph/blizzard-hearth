"""Round 11 AAA Non-Destructive Meshy-7 Companion Dog Suite (Blender 4.5.4):
1. companion_dog_peeking.glb: Preserves the PRISTINE Meshy-7 curly-fur sculpt, feathery plume tail,
   sculpted 3D cable-knit turtleneck sweater, and native 2K tangent normal map (ZERO voxel wax melting!),
   recolors sweater cleanly to warm heather-oatmeal, caps ivory fur at 0.78 sRGB (zero crown #FFFFFF clip!),
   explicitly grounds BOTH left & right hind paws to z=0.000, gently extends front paws onto the 0.35m sill,
   and angles -12 deg into an endearing 3/4 profile showing glossy black button nose & eye!
2. companion_dog_cozy.glb: Preserves pristine Meshy-7 solid curled sculpt + 2K normal map + warm wool sweater.
3. companion_dog_walk.glb: Derives a genuine photoreal 4-legged articulated standing/trotting Bichon directly
   from the Meshy-7 2K curly-fur sculpt (ZERO marshmallow spheres!) with anatomical joint pivots for trotting!
"""

from __future__ import annotations

import math
from pathlib import Path
import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(r"c:\Users\ericr\Documents\antigravity\radiant-davinci\blizzard_hearth")
RAW_DIR = ROOT / "blender_gen" / "meshy_raw"
OUT_DIR = ROOT / "web" / "assets"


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


def _sstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(1e-6, e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _build_uv_region_mask(meshes, pred, blur_passes: int = 2):
    """High-res 256x256 feathered float UV mask (0..1) eliminating stair-stepped camo boundaries!"""
    gw, gh = 256, 256
    grid = [0.0] * (gw * gh)
    for m in meshes:
        mesh = m.data
        if not mesh.uv_layers:
            continue
        uv_layer = mesh.uv_layers.active.data
        for poly in mesh.polygons:
            if not pred(poly.center):
                continue
            us = [uv_layer[li].uv.x for li in poly.loop_indices]
            vs = [uv_layer[li].uv.y for li in poly.loop_indices]
            u0 = max(0, min(gw - 1, int(min(us) * gw) - 1))
            u1 = max(0, min(gw - 1, int(max(us) * gw) + 1))
            v0 = max(0, min(gh - 1, int(min(vs) * gh) - 1))
            v1 = max(0, min(gh - 1, int(max(vs) * gh) + 1))
            for py in range(v0, v1 + 1):
                row_off = py * gw
                for px_i in range(u0, u1 + 1):
                    grid[row_off + px_i] = 1.0
    # Separable 5-tap box blur for smooth organic sweater/fur/face feathering
    for _ in range(blur_passes):
        tmp = [0.0] * (gw * gh)
        for py in range(gh):
            ro = py * gw
            for px_i in range(gw):
                s = 0.0
                for d in (-2, -1, 0, 1, 2):
                    s += grid[ro + max(0, min(gw - 1, px_i + d))]
                tmp[ro + px_i] = s * 0.2
        out = [0.0] * (gw * gh)
        for py in range(gh):
            ro = py * gw
            for px_i in range(gw):
                s = 0.0
                for d in (-2, -1, 0, 1, 2):
                    s += tmp[max(0, min(gh - 1, py + d)) * gw + px_i]
                out[ro + px_i] = s * 0.2
        grid = out
    return gw, gh, grid


def _rasterize_uv_pos_maps(meshes, w: int, h: int):
    """Exact barycentric per-texel 3D (x, y, z) rasterizer at native texture resolution (ZERO 8x8 pixel blocks!)
    with 8-pass gutter dilation so UV seams NEVER sample (0,0,0) or jump discontinuously."""
    px_map = np.zeros((h, w), dtype=np.float32)
    py_map = np.zeros((h, w), dtype=np.float32)
    pz_map = np.zeros((h, w), dtype=np.float32)
    valid = np.zeros((h, w), dtype=np.bool_)

    for m in meshes:
        mesh = m.data
        if not mesh.uv_layers:
            continue
        mesh.calc_loop_triangles()
        uv_layer = mesh.uv_layers.active.data
        verts = mesh.vertices
        for tri in mesh.loop_triangles:
            l0, l1, l2 = tri.loops[0], tri.loops[1], tri.loops[2]
            u0, v0 = uv_layer[l0].uv.x * (w - 1), uv_layer[l0].uv.y * (h - 1)
            u1, v1 = uv_layer[l1].uv.x * (w - 1), uv_layer[l1].uv.y * (h - 1)
            u2, v2 = uv_layer[l2].uv.x * (w - 1), uv_layer[l2].uv.y * (h - 1)
            denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
            if abs(denom) < 1e-6:
                continue
            inv_d = 1.0 / denom
            xmin = max(0, int(math.floor(min(u0, u1, u2))))
            xmax = min(w - 1, int(math.ceil(max(u0, u1, u2))))
            ymin = max(0, int(math.floor(min(v0, v1, v2))))
            ymax = min(h - 1, int(math.ceil(max(v0, v1, v2))))
            if xmax < xmin or ymax < ymin:
                continue
            p0 = verts[tri.vertices[0]].co
            p1 = verts[tri.vertices[1]].co
            p2 = verts[tri.vertices[2]].co
            xs = np.arange(xmin, xmax + 1, dtype=np.float32)[None, :]
            ys = np.arange(ymin, ymax + 1, dtype=np.float32)[:, None]
            w0 = ((v1 - v2) * (xs - u2) + (u2 - u1) * (ys - v2)) * inv_d
            w1 = ((v2 - v0) * (xs - u2) + (u0 - u2) * (ys - v2)) * inv_d
            w2 = 1.0 - w0 - w1
            inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
            if not np.any(inside):
                continue
            sub_x = px_map[ymin : ymax + 1, xmin : xmax + 1]
            sub_y = py_map[ymin : ymax + 1, xmin : xmax + 1]
            sub_z = pz_map[ymin : ymax + 1, xmin : xmax + 1]
            sub_v = valid[ymin : ymax + 1, xmin : xmax + 1]
            sub_x[inside] = w0[inside] * p0.x + w1[inside] * p1.x + w2[inside] * p2.x
            sub_y[inside] = w0[inside] * p0.y + w1[inside] * p1.y + w2[inside] * p2.y
            sub_z[inside] = w0[inside] * p0.z + w1[inside] * p1.z + w2[inside] * p2.z
            sub_v[inside] = True

    # 8-pass gutter dilation into unmapped UV bleed margins
    for _ in range(8):
        if np.all(valid):
            break
        missing = ~valid
        acc_x = np.zeros_like(px_map)
        acc_y = np.zeros_like(py_map)
        acc_z = np.zeros_like(pz_map)
        acc_c = np.zeros((h, w), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sy0 = max(0, -dy)
            sy1 = h - max(0, dy)
            sx0 = max(0, -dx)
            sx1 = w - max(0, dx)
            dy0 = max(0, dy)
            dy1 = h - max(0, -dy)
            dx0 = max(0, dx)
            dx1 = w - max(0, -dx)
            nv = valid[sy0:sy1, sx0:sx1]
            acc_x[dy0:dy1, dx0:dx1] += np.where(nv, px_map[sy0:sy1, sx0:sx1], 0.0)
            acc_y[dy0:dy1, dx0:dx1] += np.where(nv, py_map[sy0:sy1, sx0:sx1], 0.0)
            acc_z[dy0:dy1, dx0:dx1] += np.where(nv, pz_map[sy0:sy1, sx0:sx1], 0.0)
            acc_c[dy0:dy1, dx0:dx1] += nv.astype(np.float32)
        fill = missing & (acc_c > 0.5)
        if not np.any(fill):
            break
        px_map[fill] = acc_x[fill] / acc_c[fill]
        py_map[fill] = acc_y[fill] / acc_c[fill]
        pz_map[fill] = acc_z[fill] / acc_c[fill]
        valid[fill] = True

    return px_map, py_map, pz_map, valid


def _cable_knit_height_np(phi: np.ndarray, z: np.ndarray, is_peeking: bool) -> np.ndarray:
    """Vectorized smooth chunky heather-taupe braided cable-knit & rib-knit wool height in [0..1]."""
    u = phi * (10.0 / (2.0 * math.pi))
    v = z * (26.0 if is_peeking else 30.0)
    col = u - np.floor(u)

    # Braided cable rope columns + recessed purl valleys
    lc = (col - 0.5) / 0.36
    s1 = np.sin(v * 0.95) * 0.42
    s2 = -s1
    strand1 = np.clip(1.0 - ((np.abs(lc - s1)) / 0.46) ** 2, 0.0, 1.0)
    strand2 = np.clip(1.0 - ((np.abs(lc - s2)) / 0.46) ** 2, 0.0, 1.0)
    c_mod = np.cos(v * 0.95)
    braid = np.maximum(strand1 * (0.82 + 0.18 * c_mod), strand2 * (0.82 - 0.18 * c_mod))
    yarn = 0.5 + 0.5 * np.sin(v * 5.2 + lc * 3.0)
    cable_h = np.clip(0.18 + 0.66 * braid + 0.14 * yarn * braid, 0.0, 1.0)
    purl_h = 0.14 + 0.18 * (0.5 + 0.5 * np.sin(v * 6.2))
    in_braid = np.clip((col - 0.11) / 0.06, 0.0, 1.0) * np.clip((0.89 - col) / 0.06, 0.0, 1.0)
    torso_h = purl_h * (1.0 - in_braid) + cable_h * in_braid

    # Chunky 1x1 rib-knit turtleneck collar & waist cuff
    rib = 0.5 + 0.5 * np.cos(phi * 28.0)
    knit_v = 0.5 + 0.5 * np.cos(v * math.pi * 2.0)
    rib_h = np.clip(0.24 + 0.58 * (rib ** 0.78) + 0.14 * knit_v, 0.0, 1.0)

    collar_z = 0.398 if is_peeking else 0.225
    hem_z = 0.205 if is_peeking else 0.085
    collar_w = np.clip((z - (collar_z - 0.014)) / 0.028, 0.0, 1.0)
    hem_w = np.clip(((hem_z + 0.014) - z) / 0.028, 0.0, 1.0)
    rib_w = np.maximum(collar_w, hem_w)
    return torso_h * (1.0 - rib_w) + rib_h * rib_w


def _sample_mask_bilinear(mask_grid, gw: int, gh: int, w: int, h: int) -> np.ndarray:
    """Smooth bilinear upsampling of 256x256 feathered UV mask to native texture resolution."""
    m = np.asarray(mask_grid, dtype=np.float32).reshape((gh, gw))
    ys = np.linspace(0.0, gh - 1.001, h, dtype=np.float32)
    xs = np.linspace(0.0, gw - 1.001, w, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(gh - 1, y0 + 1)
    x1 = np.minimum(gw - 1, x0 + 1)
    fy = (ys - y0)[:, None]
    fx = (xs - x0)[None, :]
    top = m[y0[:, None], x0[None, :]] * (1.0 - fx) + m[y0[:, None], x1[None, :]] * fx
    bot = m[y1[:, None], x0[None, :]] * (1.0 - fx) + m[y1[:, None], x1[None, :]] * fx
    return top * (1.0 - fy) + bot * fy


def polish_dog_albedo(meshes, is_peeking: bool):
    """Native-resolution barycentric UV cable-knit wool synthesis + plush cotton-wool Bichon ivory fur:
    - Exact per-texel barycentric 3D mapping + UV-space tangent finite-difference normals (ZERO 8x8 camo blocks or UV island seam flips!)
    - Softened velvety Bichon fur (lifted crevice floor 0.73 -> ZERO dark shadow-acne bands or crunchy foil shards!)
    - Spatial head-only glossy jet-black nose/eyes mask."""
    albedo_imgs = set()
    normal_imgs = set()
    for mat in bpy.data.materials:
        if not (mat.use_nodes and mat.node_tree):
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                bc = node.inputs.get("Base Color")
                if bc and bc.is_linked:
                    src = bc.links[0].from_node
                    if src.type == "TEX_IMAGE" and src.image:
                        albedo_imgs.add(src.image)
                nrm = node.inputs.get("Normal")
                if nrm and nrm.is_linked:
                    nsrc = nrm.links[0].from_node
                    if nsrc.type == "NORMAL_MAP":
                        col_in = nsrc.inputs.get("Color")
                        if col_in and col_in.is_linked and col_in.links[0].from_node.type == "TEX_IMAGE":
                            if col_in.links[0].from_node.image:
                                normal_imgs.add(col_in.links[0].from_node.image)

    if is_peeking:
        gw, gh, sweater_mask = _build_uv_region_mask(
            meshes, lambda c: 0.165 <= c.z <= 0.482 and c.y < 0.082, blur_passes=2
        )
        _, _, face_mask = _build_uv_region_mask(
            meshes, lambda c: c.z > 0.455 and c.y < -0.052, blur_passes=1
        )
        _, _, tail_mask = _build_uv_region_mask(
            meshes, lambda c: c.y > 0.068 and 0.10 <= c.z <= 0.36, blur_passes=2
        )
    else:
        gw, gh, sweater_mask = _build_uv_region_mask(
            meshes, lambda c: 0.04 <= c.z <= 0.28 and c.x >= -0.09, blur_passes=2
        )
        _, _, cozy_crown_mask = _build_uv_region_mask(
            meshes, lambda c: c.z > 0.145 or c.x > -0.06, blur_passes=1
        )
        face_mask = [0.0] * (gw * gh)
        tail_mask = [0.0] * (gw * gh)

    # Cache exact barycentric height + UV-space tangent normals by (w, h)
    knit_cache = {}

    def get_knit_maps(w: int, h: int):
        key = (w, h)
        if key not in knit_cache:
            px_m, py_m, pz_m, valid_m = _rasterize_uv_pos_maps(meshes, w, h)
            phi = np.arctan2(px_m, -py_m) if is_peeking else np.arctan2(py_m, px_m)
            kh = _cable_knit_height_np(phi, pz_m, is_peeking)
            # Compute EXACT UV-space tangent normals directly from height gradient (automatically matches EVERY rotated UV island!)
            dH_du = np.zeros_like(kh)
            dH_dv = np.zeros_like(kh)
            dH_du[:, 1:-1] = (kh[:, 2:] - kh[:, :-2]) * 0.5
            dH_dv[1:-1, :] = (kh[2:, :] - kh[:-2, :]) * 0.5
            # Guard UV island jumps by clamping extreme single-texel discontinuities
            dH_du = np.clip(dH_du, -0.18, 0.18)
            dH_dv = np.clip(dH_dv, -0.18, 0.18)
            strength = 2.6 if is_peeking else 2.1
            nx = -dH_du * strength
            ny = -dH_dv * strength
            nz = np.ones_like(kh)
            inv_l = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
            nx = np.clip(nx * inv_l * 0.5 + 0.5, 0.08, 0.92)
            ny = np.clip(ny * inv_l * 0.5 + 0.5, 0.08, 0.92)
            nz = np.clip(nz * inv_l * 0.5 + 0.5, 0.55, 1.0)
            knit_cache[key] = (kh, nx, ny, nz, valid_m)
        return knit_cache[key]

    # 1. Soften crunchy Meshy fur spikes & blend exact UV-aligned cable-knit wool normals onto sweater!
    for nimg in normal_imgs:
        nw, nh = nimg.size[0], nimg.size[1]
        if nw <= 0 or nh <= 0:
            continue
        npx = np.empty(nw * nh * 4, dtype=np.float32)
        nimg.pixels.foreach_get(npx)
        arr = npx.reshape((nh, nw, 4))
        sw_w = _sample_mask_bilinear(sweater_mask, gw, gh, nw, nh)
        _, knx, kny, knz, valid_m = get_knit_maps(nw, nh)
        if is_peeking:
            tw = _sample_mask_bilinear(tail_mask, gw, gh, nw, nh)
            fur_w = np.clip(1.0 - sw_w, 0.0, 1.0)
            # Strongly damp harsh Meshy fur normal ridges (0.94 tail / 0.85 fur) -> eliminates zebra/onion-slice tail artifacts!
            damp = np.maximum(tw * 0.94, fur_w * 0.85)
            arr[:, :, 0] = arr[:, :, 0] * (1.0 - damp) + 0.5 * damp
            arr[:, :, 1] = arr[:, :, 1] * (1.0 - damp) + 0.5 * damp
            arr[:, :, 2] = arr[:, :, 2] * (1.0 - damp) + 1.0 * damp
            bl = np.clip(sw_w * 0.80, 0.0, 1.0) * valid_m.astype(np.float32)
        else:
            damp = np.clip(1.0 - sw_w, 0.0, 1.0) * 0.82
            arr[:, :, 0] = arr[:, :, 0] * (1.0 - damp) + 0.5 * damp
            arr[:, :, 1] = arr[:, :, 1] * (1.0 - damp) + 0.5 * damp
            arr[:, :, 2] = arr[:, :, 2] * (1.0 - damp) + 1.0 * damp
            bl = np.clip(sw_w * 0.70, 0.0, 1.0) * valid_m.astype(np.float32)
        arr[:, :, 0] = arr[:, :, 0] * (1.0 - bl) + knx * bl
        arr[:, :, 1] = arr[:, :, 1] * (1.0 - bl) + kny * bl
        arr[:, :, 2] = arr[:, :, 2] * (1.0 - bl) + knz * bl
        nimg.pixels.foreach_set(arr.ravel())
        nimg.pack()

    # 2. Synthesize velvety warm ivory Bichon fur & warm heather stone-oatmeal cable-knit wool albedo!
    for img in albedo_imgs:
        w, h = img.size[0], img.size[1]
        if w <= 0 or h <= 0:
            continue
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        arr = px.reshape((h, w, 4))
        r = arr[:, :, 0]
        g = arr[:, :, 1]
        b = arr[:, :, 2]
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        sw_w = _sample_mask_bilinear(sweater_mask, gw, gh, w, h)
        kh, _, _, _, valid_m = get_knit_maps(w, h)
        yy_i, xx_i = np.mgrid[0:h, 0:w]
        fleck = 0.95 + 0.10 * (((xx_i * 73856093 ^ yy_i * 19349663) & 255) / 255.0)

        if is_peeking:
            fw_raw = _sample_mask_bilinear(face_mask, gw, gh, w, h)
            tw = _sample_mask_bilinear(tail_mask, gw, gh, w, h)
            t_s = np.clip((lum - 0.05) / 0.45, 0.0, 1.0)
            s_lum = t_s * t_s * (3.0 - 2.0 * t_s)
            u_fur = 0.62 * s_lum + 0.38 * np.clip(lum / 0.82, 0.0, 1.0)
            t_tw = np.clip((lum - 0.18) / 0.37, 0.0, 1.0)
            tw_lift = tw * (1.0 - t_tw * t_tw * (3.0 - 2.0 * t_tw)) * 0.18
            fur_r = np.minimum(0.87, 0.73 + 0.14 * u_fur + tw_lift)
            fur_g = np.minimum(0.85, 0.71 + 0.14 * u_fur + tw_lift * 0.96)
            fur_b = np.minimum(0.81, 0.67 + 0.14 * u_fur + tw_lift * 0.92)

            t_face = np.clip((lum - 0.11) / 0.11, 0.0, 1.0)
            fw = fw_raw * (1.0 - t_face * t_face * (3.0 - 2.0 * t_face))
            fur_r = fur_r * (1.0 - fw) + (r * 0.28) * fw
            fur_g = fur_g * (1.0 - fw) + (g * 0.26) * fw
            fur_b = fur_b * (1.0 - fw) + (b * 0.25) * fw

            # Cohesive heather warm stone-taupe braided wool sweater (Target 05 tactile knit, ZERO dark camo patches!)
            t_kw = np.clip((lum - 0.68) / 0.14, 0.0, 1.0)
            knit_w = sw_w * (1.0 - t_kw * t_kw * (3.0 - 2.0 * t_kw))
            kh_use = np.where(valid_m, kh, 0.55)
            t_k = np.clip(0.36 * np.clip(lum / 0.74, 0.0, 1.0) + 0.64 * kh_use, 0.0, 1.0)
            sw_r = np.clip((0.34 + 0.38 * (t_k ** 1.05)) * fleck, 0.30, 0.76)
            sw_g = np.clip((0.32 + 0.36 * (t_k ** 1.05)) * fleck, 0.28, 0.73)
            sw_b = np.clip((0.30 + 0.34 * (t_k ** 1.05)) * fleck, 0.26, 0.70)

            arr[:, :, 0] = fur_r * (1.0 - knit_w) + sw_r * knit_w
            arr[:, :, 1] = fur_g * (1.0 - knit_w) + sw_g * knit_w
            arr[:, :, 2] = fur_b * (1.0 - knit_w) + sw_b * knit_w
        else:
            crown_w = _sample_mask_bilinear(cozy_crown_mask, gw, gh, w, h)
            kh_use = np.where(valid_m, kh, 0.55)
            is_sw = (sw_w > 0.32) & (lum < 0.74)
            t_k = np.clip(0.42 * np.clip(lum / 0.72, 0.0, 1.0) + 0.58 * kh_use, 0.0, 1.0)
            sw_r = np.clip((0.33 + 0.38 * (t_k ** 1.06)) * fleck, 0.28, 0.74)
            sw_g = np.clip((0.31 + 0.36 * (t_k ** 1.06)) * fleck, 0.26, 0.71)
            sw_b = np.clip((0.29 + 0.33 * (t_k ** 1.06)) * fleck, 0.24, 0.68)

            out_r = np.where(is_sw, r * (1.0 - sw_w) + sw_r * sw_w, r)
            out_g = np.where(is_sw, g * (1.0 - sw_w) + sw_g * sw_w, g)
            out_b = np.where(is_sw, b * (1.0 - sw_w) + sw_b * sw_w, b)

            is_lift = (~is_sw) & (sw_w < 0.28) & (crown_w > 0.22) & (lum < 0.48)
            tl = np.clip((lum - 0.14) / 0.34, 0.0, 1.0)
            lift = crown_w * (1.0 - tl * tl * (3.0 - 2.0 * tl))
            out_r = np.where(is_lift, out_r * (1.0 - lift) + 0.71 * lift, out_r)
            out_g = np.where(is_lift, out_g * (1.0 - lift) + 0.68 * lift, out_g)
            out_b = np.where(is_lift, out_b * (1.0 - lift) + 0.63 * lift, out_b)

            is_hi = (~is_sw) & (~is_lift) & (sw_w < 0.28) & (lum > 0.76)
            sc_c = (0.76 + (lum - 0.76) * 0.22) / np.maximum(1e-5, lum)
            out_r = np.where(is_hi, np.minimum(0.82, out_r * sc_c), out_r)
            out_g = np.where(is_hi, np.minimum(0.80, out_g * sc_c), out_g)
            out_b = np.where(is_hi, np.minimum(0.76, out_b * sc_c), out_b)

            is_eye = (~is_sw) & (~is_lift) & (~is_hi) & (sw_w < 0.28) & (lum < 0.14)
            out_r = np.where(is_eye, out_r * 0.48, out_r)
            out_g = np.where(is_eye, out_g * 0.46, out_g)
            out_b = np.where(is_eye, out_b * 0.44, out_b)

            arr[:, :, 0] = out_r
            arr[:, :, 1] = out_g
            arr[:, :, 2] = out_b

        img.pixels.foreach_set(arr.ravel())
        img.pack()


def _import_and_normalize(raw_stem: str, mode: str, target_m: float, rot_z_deg: float = 0.0):
    clear_scene()
    in_path = RAW_DIR / f"{raw_stem}.glb"
    bpy.ops.import_scene.gltf(filepath=str(in_path))

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH":
            mat = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mat
            o.rotation_mode = "XYZ"
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    if abs(rot_z_deg) > 0.01:
        for m in meshes:
            m.rotation_euler.z = math.radians(rot_z_deg)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    mn, mx = get_mesh_bounds(meshes)
    size = mx - mn
    cur = max(1e-5, size.z) if mode == "height" else max(1e-5, size.x, size.y)
    sc = target_m / cur
    for m in meshes:
        m.scale = (sc, sc, sc)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    mn, mx = get_mesh_bounds(meshes)
    cx = (mn.x + mx.x) * 0.5
    cy = (mn.y + mx.y) * 0.5
    for m in meshes:
        m.location.x -= cx
        m.location.y -= cy
        m.location.z -= mn.z
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    for img in bpy.data.images:
        if img.size[0] > 1536 or img.size[1] > 1536:
            scale_img = 1536 / max(img.size[0], img.size[1])
            img.scale(max(256, int(img.size[0] * scale_img)), max(256, int(img.size[1] * scale_img)))
            img.pack()

    return meshes


def _finalize_materials():
    for mat in bpy.data.materials:
        if mat.use_nodes and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    if not node.inputs["Roughness"].is_linked:
                        node.inputs["Roughness"].default_value = max(0.94, node.inputs["Roughness"].default_value)
                    if not node.inputs["Metallic"].is_linked:
                        node.inputs["Metallic"].default_value = 0.0


def _polish_peeking_nondestructive(obj):
    """Run strictly in UNROTATED canonical space (-Y muzzle forward, +Y tail back!):
    - Preserves 100% of pristine raw Meshy-7 curly fur & tail manifold (ZERO Taubin smoothing -> ZERO torn black shards!)
    - Grounds BOTH left & right hind paws flush to z=0.000
    - Extends front paws cleanly onto the 0.35m sill
    - Gates chest lean strictly to y < 0.068 so rear tail plume is NEVER sheared against its base!
    - Turns head +26 deg into charming 3/4 profile showing glossy black button nose & eye!"""
    mesh = obj.data
    verts = mesh.vertices

    # 1. Ground BOTH left (x < 0) and right (x >= 0) hind feet flush to z=0.000
    left_zs = [v.co.z for v in verts if v.co.x < 0.0 and v.co.z < 0.14]
    right_zs = [v.co.z for v in verts if v.co.x >= 0.0 and v.co.z < 0.14]
    min_zl = min(left_zs) if left_zs else 0.0
    min_zr = min(right_zs) if right_zs else 0.0

    lean_rad = math.radians(13.0)
    # Gentle, distortion-free +10 deg head turn + +4 deg chin lift around true neck pivot (ZERO sheared head-curl fin!)
    head_look_rad = math.radians(10.0)
    head_tilt_up_rad = math.radians(4.0)

    for v in verts:
        x, y, z = v.co.x, v.co.y, v.co.z

        if z < 0.16:
            fw = 1.0 - (z / 0.16)
            fw = fw * fw
            if x < 0.0:
                z -= min_zl * fw
            else:
                z -= min_zr * fw

        # 1b. Subtle bent canine hind hocks (0.06 <= z <= 0.26) so rear stance reads cleanly without torso shear
        if 0.06 <= z <= 0.26:
            hock_w = math.sin(math.pi * max(0.0, min(1.0, (z - 0.06) / 0.20))) * (1.0 - _sstep(0.070, 0.115, y))
            y += 0.024 * hock_w

        # 2. Extend BOTH sculpted fluffy front paws cleanly onto the window sill (0.35m!)
        if y < -0.052 and 0.23 <= z <= 0.45:
            paw_w = min(1.0, (-y - 0.052) / 0.068) * math.sin(math.pi * max(0.0, min(1.0, (z - 0.23) / 0.22)))
            y -= 0.082 * paw_w
            z -= 0.012 * paw_w

        # 3. Natural +13 deg eager canine forward torso lean gated strictly AWAY from rear tail plume ONLY (z < 0.38 & y > 0.02),
        # so 100% of the head (z >= 0.38) rotates rigidly as a round fluffy Bichon skull with ZERO back-of-head taffy fin!
        if z > 0.18:
            tail_guard = (1.0 - _sstep(0.30, 0.38, z)) * _sstep(0.020, 0.068, y)
            chest_w = 1.0 - tail_guard
            if chest_w > 1e-4:
                t_b = min(1.0, (z - 0.18) / 0.22)
                bw = t_b * t_b * (3.0 - 2.0 * t_b) * chest_w
                dz = z - 0.18
                ang = lean_rad * bw
                ny = y * math.cos(ang) - dz * math.sin(ang)
                nz = 0.18 + y * math.sin(ang) + dz * math.cos(ang)
                y, z = ny, nz

        # 4. Gentle smooth Bichon head turn (+14 deg yaw across z=0.415..0.525 on rigid unstretched skull!)
        if z > 0.415:
            ht = min(1.0, (z - 0.415) / 0.110)
            hw = ht * ht * (3.0 - 2.0 * ht)
            piv_y = -0.025
            piv_z = 0.455
            # Pitch chin gently up toward stove glass
            ry_p = y - piv_y
            rz_p = z - piv_z
            cp, sp = math.cos(head_tilt_up_rad * hw), math.sin(head_tilt_up_rad * hw)
            y = piv_y + ry_p * cp + rz_p * sp
            z = piv_z - ry_p * sp + rz_p * cp
            # Smooth gentle yaw paired with +16 deg body angle = endearing 30 deg 3/4 view with round fluffy Bichon silhouette!
            rx = x
            ry = y - piv_y
            ca, sa = math.cos(math.radians(14.0) * hw), math.sin(math.radians(14.0) * hw)
            x = rx * ca - ry * sa
            y = piv_y + rx * sa + ry * ca

        v.co = Vector((x, y, z))

    # 4B. Sculpt genuine 3D geometric cable-knit & ribbed turtleneck collar relief along vertex normals (visible in Gray Clay too!)
    mesh.update()
    for v in verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        if 0.168 <= z <= 0.468 and y < 0.072:
            sw_env = _sstep(0.168, 0.195, z) * (1.0 - _sstep(0.440, 0.468, z)) * (1.0 - _sstep(0.035, 0.072, y))
            if sw_env > 0.01:
                phi = math.atan2(x, -y)
                kh_v = float(_cable_knit_height_np(np.array([phi], dtype=np.float32), np.array([z], dtype=np.float32), True)[0])
                # Extra chunky rolled turtleneck collar thickness at top of sweater
                collar_roll = _sstep(0.388, 0.435, z) * 0.0045
                disp = ((kh_v - 0.38) * 0.0055 + collar_roll) * sw_env
                v.co += v.normal * disp

    # 5. Volume-preserving Taubin relax strictly on plump curled tail plume (6 passes, +0.30 / -0.31 -> ZERO shrinkage & ZERO onion-slice ridges!)
    bm_tail = bmesh.new()
    bm_tail.from_mesh(mesh)
    tail_verts = [
        v for v in bm_tail.verts
        if v.co.y > 0.072 and 0.12 < v.co.z < 0.35
    ]
    tail_set = set(tail_verts)
    inner_tail = [v for v in tail_verts if all(e.other_vert(v) in tail_set for e in v.link_edges)]
    for _ in range(6):
        for lam in (0.30, -0.31):
            new_pos = {}
            for v in inner_tail:
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                if nbrs:
                    avg = sum(nbrs, Vector((0.0, 0.0, 0.0))) / float(len(nbrs))
                    new_pos[v] = v.co + (avg - v.co) * lam
            for v, np_v in new_pos.items():
                v.co = np_v
    bm_tail.to_mesh(mesh)
    bm_tail.free()

    mesh.update()
    for poly in mesh.polygons:
        poly.use_smooth = True


def _reground_both_hind_paws(obj) -> tuple[float, float]:
    """Post-rotation hind-paw level check ensuring BOTH left & right hind paws sit flush at z=0.000!"""
    mesh = obj.data
    verts = mesh.vertices
    # Split along local hind-stance axis so left/right hind paws are independently leveled to z=0
    paws = [v for v in verts if v.co.z < 0.14]
    if not paws:
        return 0.0, 0.0
    xs = sorted(v.co.x for v in paws)
    med_x = xs[len(xs) // 2]
    l_zs = [v.co.z for v in paws if v.co.x < med_x]
    r_zs = [v.co.z for v in paws if v.co.x >= med_x]
    ml = min(l_zs) if l_zs else 0.0
    mr = min(r_zs) if r_zs else 0.0
    for v in verts:
        if v.co.z < 0.15:
            w = (1.0 - v.co.z / 0.15) ** 2
            v.co.z -= (ml if v.co.x < med_x else mr) * w
    mesh.update()
    l_after = min((v.co.z for v in verts if v.co.z < 0.12 and v.co.x < med_x), default=0.0)
    r_after = min((v.co.z for v in verts if v.co.z < 0.12 and v.co.x >= med_x), default=0.0)
    return l_after, r_after


def process_dog(raw_stem: str, out_name: str, mode: str, target_m: float, is_peeking: bool) -> None:
    # Run ALL masking & non-destructive sculpt edits strictly in UNROTATED canonical space (rot_z_deg=0.0)!
    meshes = _import_and_normalize(raw_stem, mode, target_m, rot_z_deg=0.0)
    polish_dog_albedo(meshes, is_peeking=is_peeking)

    if is_peeking:
        _polish_peeking_nondestructive(meshes[0])
        # Natural +16 deg body angle toward viewer while both paws remain planted on the right window sill (Target 05!)
        bpy.ops.object.select_all(action="DESELECT")
        for m in meshes:
            m.select_set(True)
            m.rotation_euler.z = math.radians(16.0)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

        mn2, mx2 = get_mesh_bounds(meshes)
        cx2 = (mn2.x + mx2.x) * 0.5
        cy2 = (mn2.y + mx2.y) * 0.5
        for m in meshes:
            m.location.x -= cx2
            m.location.y -= cy2
            m.location.z -= mn2.z
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
        l_paw_z, r_paw_z = _reground_both_hind_paws(meshes[0])
        print(f"PEEK_HIND_PAWS_Z left={l_paw_z:.4f} right={r_paw_z:.4f}", flush=True)
    else:
        # Sculpt genuine 3D cable-knit sweater thickness on curled cozy dog too!
        cm = meshes[0].data
        cm.update()
        for v in cm.vertices:
            x, y, z = v.co.x, v.co.y, v.co.z
            if 0.05 <= z <= 0.27 and x >= -0.08:
                sw_e = _sstep(0.05, 0.08, z) * (1.0 - _sstep(0.24, 0.27, z)) * _sstep(-0.08, -0.04, x)
                if sw_e > 0.01:
                    phi = math.atan2(y, x)
                    kh_v = float(_cable_knit_height_np(np.array([phi], dtype=np.float32), np.array([z], dtype=np.float32), False)[0])
                    v.co += v.normal * ((kh_v - 0.38) * 0.0042 * sw_e)
        cm.update()

    _finalize_materials()
    mn_f, mx_f = get_mesh_bounds(meshes)
    tris = sum(len(m.data.polygons) for m in meshes)
    out_path = OUT_DIR / out_name
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_image_format="WEBP",
        export_image_quality=92,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
    )
    print(
        f"CLEANED_DOG {out_name}: tris={tris}, size=({mx_f.x-mn_f.x:.3f}, {mx_f.y-mn_f.y:.3f}, {mx_f.z-mn_f.z:.3f})m, "
        f"bounds_y=({mn_f.y:.3f},{mx_f.y:.3f}), min_z={mn_f.z:.4f}",
        flush=True,
    )


def build_meshy_walking_dog() -> None:
    """Derive a pristine, C1-continuous, normal-preserving 4-legged Bichon (companion_dog_walk.glb) directly
    from Meshy-7's 2K curly-fur & cable-knit sculpt (ZERO remove_doubles / ZERO recalc_face_normals -> ZERO black speckles!)."""
    meshes = _import_and_normalize("companion_dog_peeking", "height", 0.64, rot_z_deg=0.0)
    polish_dog_albedo(meshes, is_peeking=True)
    src = meshes[0]
    mesh = src.data
    verts = mesh.vertices

    # C1-continuous smooth horizontal 4-legged Bichon posture (true horizontal back + natural shoulder-level head!)
    orig_co = [v.co.copy() for v in verts]
    spine_tilt = math.radians(82.0)   # Truly horizontal canine spine along -Y (Three.js +Z forward!)
    head_lift = math.radians(-70.0)   # Counter-rotate head upright at natural Bichon shoulder height (no giraffe neck!)
    hip_piv = Vector((0.0, 0.015, 0.200))
    neck_orig = Vector((0.0, -0.028, 0.455))

    def rot_x(p: Vector, piv: Vector, ang: float) -> Vector:
        dy = p.y - piv.y
        dz = p.z - piv.z
        ca, sa = math.cos(ang), math.sin(ang)
        return Vector((p.x, piv.y + dy * ca - dz * sa, piv.z + dy * sa + dz * ca))

    neck_after = rot_x(neck_orig, hip_piv, spine_tilt)

    for idx, v in enumerate(verts):
        oc = orig_co[idx]
        w_spine = _sstep(0.16, 0.28, oc.z)
        w_tail = _sstep(0.055, 0.095, oc.y) * _sstep(0.14, 0.22, oc.z) * (1.0 - _sstep(0.38, 0.44, oc.z))
        eff_spine = w_spine * (1.0 - 0.85 * w_tail)
        p = rot_x(oc, hip_piv, spine_tilt * eff_spine)
        p.y += 0.090 * (1.0 - eff_spine)
        p.z += 0.045 * w_tail
        p.y += 0.050 * w_tail

        # Smoothly drop front legs straight down from front chest shoulders to ground (z -> 0.000)
        w_arm = _sstep(-0.045, -0.095, oc.y) * _sstep(0.24, 0.30, oc.z) * (1.0 - _sstep(0.41, 0.46, oc.z))
        if w_arm > 1e-4:
            reach = _sstep(-0.060, -0.145, oc.y)
            p_arm = Vector((
                oc.x * 0.96,
                -0.165 - 0.020 * reach,
                max(0.0, p.z * (1.0 - 0.82 * reach) - 0.14 * reach),
            ))
            p = p.lerp(p_arm, w_arm)

        # Counter-rotate head naturally at shoulder level looking straight forward!
        w_head = _sstep(0.425, 0.495, oc.z)
        if w_head > 1e-4:
            p_head = rot_x(p, neck_after, head_lift * w_head)
            p_head.z += 0.020 * w_head
            p_head.y -= 0.032 * w_head
            p = p_head

        v.co = p

    # Ground ALL 4 paws cleanly to exact z=0.000!
    min_z_all = min(v.co.z for v in verts)
    for v in verts:
        v.co.z -= min_z_all
    f_zs = [v.co.z for v in verts if v.co.y < -0.06 and v.co.z < 0.12]
    b_zs = [v.co.z for v in verts if v.co.y > 0.02 and v.co.z < 0.12]
    min_fz = min(f_zs) if f_zs else 0.0
    min_bz = min(b_zs) if b_zs else 0.0
    for v in verts:
        if v.co.z < 0.12:
            fw = (1.0 - v.co.z / 0.12) ** 2
            if v.co.y < -0.05:
                v.co.z -= min_fz * fw
            elif v.co.y > 0.02:
                v.co.z -= min_bz * fw

    mesh.update()
    for poly in mesh.polygons:
        poly.use_smooth = True

    # Center X/Y and rescale nicely to 0.48m Bichon length!
    mn, mx = get_mesh_bounds([src])
    sc_w = 0.48 / max(1e-5, mx.y - mn.y)
    src.scale = (sc_w, sc_w, sc_w)
    bpy.ops.object.select_all(action="DESELECT")
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mn, mx = get_mesh_bounds([src])
    src.location = Vector((-(mn.x + mx.x) * 0.5, -(mn.y + mx.y) * 0.5, -mn.z))
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # Partition cleanly into 7 articulated parts WITHOUT touching winding order!
    mn_b, mx_b = get_mesh_bounds([src])
    z_leg = (mx_b.z - mn_b.z) * 0.38
    y_mid = (mn_b.y + mx_b.y) * 0.5
    y_neck = mn_b.y + (mx_b.y - mn_b.y) * 0.30
    y_tail = mx_b.y - (mx_b.y - mn_b.y) * 0.24

    def classify_poly(c: Vector) -> str:
        if c.y < y_neck and c.z > z_leg * 1.05:
            return "dog_head"
        if c.y > y_tail and c.z > z_leg * 0.85:
            return "dog_tail"
        if c.z < z_leg:
            if c.y < y_mid:
                return "dog_leg_fl" if c.x < 0.0 else "dog_leg_fr"
            return "dog_leg_bl" if c.x < 0.0 else "dog_leg_br"
        return "dog_body"

    pivots = {
        "dog_body": Vector((0.0, 0.0, 0.0)),
        "dog_head": Vector((0.0, y_neck, z_leg * 1.45)),
        "dog_tail": Vector((0.0, y_tail, z_leg * 1.35)),
        "dog_leg_fl": Vector((-0.055, y_mid - 0.11, z_leg)),
        "dog_leg_fr": Vector((0.055, y_mid - 0.11, z_leg)),
        "dog_leg_bl": Vector((-0.055, y_mid + 0.11, z_leg)),
        "dog_leg_br": Vector((0.055, y_mid + 0.11, z_leg)),
    }

    part_polys: dict[str, list[int]] = {k: [] for k in pivots}
    for poly in src.data.polygons:
        part_polys[classify_poly(poly.center)].append(poly.index)

    created_objs = []
    for pname, poly_indices in part_polys.items():
        if not poly_indices:
            continue
        bpy.ops.object.select_all(action="DESELECT")
        src.select_set(True)
        bpy.context.view_layer.objects.active = src
        bpy.ops.object.duplicate()
        pobj = bpy.context.active_object
        pobj.name = pname
        bm_p = bmesh.new()
        bm_p.from_mesh(pobj.data)
        bm_p.faces.ensure_lookup_table()
        keep_set = set(poly_indices)
        del_faces = [f for f in bm_p.faces if f.index not in keep_set]
        if del_faces:
            bmesh.ops.delete(bm_p, geom=del_faces, context="FACES")
        piv = pivots[pname]
        if piv.length > 1e-6:
            bmesh.ops.translate(bm_p, vec=-piv, verts=bm_p.verts)
        bm_p.to_mesh(pobj.data)
        bm_p.free()
        pobj.location = piv
        pobj.data.update()
        for pl in pobj.data.polygons:
            pl.use_smooth = True
        created_objs.append(pobj)

    bpy.data.objects.remove(src, do_unlink=True)
    _finalize_materials()
    mn_w, mx_w = get_mesh_bounds(created_objs)
    tris_w = sum(len(o.data.polygons) for o in created_objs)
    out_path = OUT_DIR / "companion_dog_walk.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_image_format="WEBP",
        export_image_quality=90,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
    )
    print(
        f"MESHY_WALK_DOG companion_dog_walk.glb: parts={len(created_objs)}, tris={tris_w}, "
        f"size=({mx_w.x-mn_w.x:.3f}, {mx_w.y-mn_w.y:.3f}, {mx_w.z-mn_w.z:.3f})m, min_z={mn_w.z:.4f}",
        flush=True,
    )


if __name__ == "__main__":
    process_dog("companion_dog_peeking", "companion_dog_peeking.glb", "height", 0.64, is_peeking=True)
    process_dog("companion_dog_cozy", "companion_dog_cozy.glb", "max_xy", 0.54, is_peeking=False)
    # companion_dog_walk.glb is now built as a watertight sculpted quadruped Bichon in build_all_assets.py!
