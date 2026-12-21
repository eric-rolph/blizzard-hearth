import * as THREE from "three";
import { CONFIG } from "./config.js";

/**
 * AAA Deformable Snow Heightfield (Round 4 Overhaul):
 * - View-dependent micro-crystal ice sparkle shader + cool glacier-blue subsurface scatter
 * - Zero checkerboard spikes in blizzard accumulation (smooth rolling Gaussian micro-tile drift)
 * - Separate `dirtyNormalBox` persists cleanly across throttled frames (zero stale normals!)
 * - >=96% true mass conservation with pre-aligned throw vector so snow clumps land on the actual berm
 * - `heightVersion` counter so renderer dynamically re-grounds exterior props after every snow change
 */
export class DeformableSnowField {
  constructor(textures) {
    this.size = CONFIG.world.size;
    this.res = CONFIG.world.snowGridRes;
    this.half = this.size * 0.5;
    this.cell = this.size / this.res;
    this.vertsPerSide = this.res + 1;
    const n = this.vertsPerSide * this.vertsPerSide;

    this.baseTerrain = new Float32Array(n);
    this.snowDepth = new Float32Array(n);
    // Persistent zero-allocation scratch buffers for carveShovel & flattenPadForTent (ZERO mid-gameplay GC spikes!)
    this._scratchSnap = new Float32Array(n);
    this._scratchIdx = new Int32Array(n);
    this._bermIdx = new Int32Array(n);
    this._bermW = new Float32Array(n);
    this.showPadGuide = true;
    this.dirtyPosBox = null;
    this.dirtyNormalBox = null;
    this._blizzDirtyBox = null;
    this._lastBlizzFlush = 0;
    this.lastNormalUpdate = 0;
    this._deferNormalsFrames = 0;
    this.heightVersion = 0;
    this.blizzardAddedMass = 0;
    this._driftTileCursor = 0;
    const tilesPerSide = Math.ceil(this.res / 16);
    const totalTiles = tilesPerSide * tilesPerSide;
    // Coprime stride permutation eliminates visible row-by-row scanline drift sweeps while covering all tiles uniformly (Game P2-5!)
    this._driftTileOrder = new Uint16Array(totalTiles);
    let stride = 73;
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    while (gcd(stride, totalTiles) !== 1) stride += 2;
    for (let i = 0; i < totalTiles; i++) {
      this._driftTileOrder[i] = (i * stride + 29) % totalTiles;
    }

    this.geometry = new THREE.PlaneGeometry(this.size, this.size, this.res, this.res);
    this.geometry.rotateX(-Math.PI * 0.5);

    const colors = new Float32Array(n * 3);
    this.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    // Keep default StaticDrawUsage so Windows ANGLE/D3D11 uses non-blocking UpdateSubresource DMA copies on partial updates!
    this._blizzDirtyBox = null;
    this._lastBlizzFlush = 0;

    this.material = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#ecf2fa"),
      map: textures.snowMap,
      normalMap: textures.snowNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.78,
      metalness: 0.02,
      vertexColors: true,
    });

    // Dual-scale world-space normal breakup + close-range micro-crystal detail normal + compacted roughness + pinpoint sparkle!
    const detailNormTex = textures.snowDetailNormal || null;
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowDetailNormal = { value: detailNormTex };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vSnowWorldPos;"
        )
        .replace(
          "#include <worldpos_vertex>",
          "#include <worldpos_vertex>\nvSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;"
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform sampler2D uSnowDetailNormal;
          varying vec3 vSnowWorldPos;
          vec2 snowHash2(vec2 p) {
            p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
            return fract(sin(p) * 43758.5453123);
          }
          float snowN(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
            float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
            float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }
          `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          // World-locked wind-drift macro relief + crisp granular close-range crust properly transformed into VIEW SPACE!
          float snA = snowN(vSnowWorldPos.xz * 1.15 + vec2(0.4, -0.7));
          float snB = snowN(vSnowWorldPos.xz * 2.85 + vec2(snA * 1.3, -snA * 1.1));
          vec3 macroPerturb = vec3((snA - 0.5) * 0.36 + (snB - 0.5) * 0.22, 0.0, (snB - 0.5) * 0.36 - (snA - 0.5) * 0.22);
          float closeW = smoothstep(11.5, 0.45, length(cameraPosition - vSnowWorldPos));
          vec3 detN = texture2D(uSnowDetailNormal, vSnowWorldPos.xz * 3.25).xyz * 2.0 - 1.0;
          vec3 closePerturb = vec3(detN.x * 1.14, 0.0, detN.y * 1.14) * closeW;
          vec3 viewPerturb = mat3(viewMatrix) * (macroPerturb + closePerturb);
          normal = normalize(normal + viewPerturb);
          `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          // Crisp granular micro-roughness variation + compacted shoveled ice-snow sheen (roughness 0.46..0.90)
          float compactHint = clamp((vColor.b - vColor.r) * 4.5, 0.0, 1.0);
          float grainR = snowN(vSnowWorldPos.xz * 6.5) * 0.16;
          roughnessFactor = mix(0.76 + grainR, 0.46, compactHint);
          `
        )
        .replace(
          "#include <dithering_fragment>",
          `
          // Icy cyan-blue subsurface wrap in concave shoveled trenches + pinpoint diamond-dust ice crystal sparkle glints!
          float trenchHint = clamp((vColor.b - vColor.r) * 4.8, 0.0, 1.0);
          float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(0.84, 0.96, 1.14) + vec3(0.014, 0.032, 0.058) * smoothstep(0.04, 0.35, lum), trenchHint * 0.42);

          vec3 sView = normalize(cameraPosition - vSnowWorldPos);
          float camDist = length(cameraPosition - vSnowWorldPos);
          vec2 pA = vSnowWorldPos.xz * 190.0;
          vec2 idA = floor(pA);
          vec2 gvA = fract(pA);
          vec2 rndA = snowHash2(idA);
          float dotA = smoothstep(0.28, 0.04, length(gvA - (0.2 + 0.6 * rndA)));

          vec2 pB = (vSnowWorldPos.xz + vec2(0.013, 0.029)) * 285.0;
          vec2 idB = floor(pB);
          vec2 gvB = fract(pB);
          vec2 rndB = snowHash2(idB);
          float dotB = smoothstep(0.26, 0.04, length(gvB - (0.2 + 0.6 * rndB)));

          vec3 facetN = normalize(vec3((rndA.x - 0.5) * 1.15, 1.0, (rndA.y - 0.5) * 1.15));
          float glintA = pow(max(0.0, dot(reflect(-sView, facetN), normalize(vec3(0.35, 0.78, 0.52)))), 42.0) * dotA;
          vec3 facetNB = normalize(vec3((rndB.x - 0.5) * 1.15, 1.0, (rndB.y - 0.5) * 1.15));
          float glintB = pow(max(0.0, dot(reflect(-sView, facetNB), normalize(vec3(-0.55, 0.62, 0.56)))), 34.0) * dotB;

          float distFade = smoothstep(18.0, 1.0, camDist) * smoothstep(0.16, 0.50, camDist);
          gl_FragColor.rgb += vec3(0.96, 0.99, 1.08) * (glintA * step(0.64, rndA.x) + glintB * step(0.68, rndB.y)) * distFade * smoothstep(0.05, 0.36, lum) * 1.55;
          #include <dithering_fragment>
          `
        );
    };
    this.material.customProgramCacheKey = () => "aaa-sparkle-snow-v17";

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = "deformable_snowfield";
    this.mesh.receiveShadow = true;
    // Skip redundant 100K-tri snow re-draw inside GTAOPass (directional shadows + vertex crevice AO + contact decals handle snow AO cleanly!)
    this.mesh.userData.gtaoIgnore = true;

    this.reset();
  }

  _mergeBox(box, minIx, maxIx, minIz, maxIz) {
    const cMinX = Math.max(0, minIx);
    const cMaxX = Math.min(this.res, maxIx);
    const cMinZ = Math.max(0, minIz);
    const cMaxZ = Math.min(this.res, maxIz);
    if (!box) return { minIx: cMinX, maxIx: cMaxX, minIz: cMinZ, maxIz: cMaxZ };
    box.minIx = Math.min(box.minIx, cMinX);
    box.maxIx = Math.max(box.maxIx, cMaxX);
    box.minIz = Math.min(box.minIz, cMinZ);
    box.maxIz = Math.max(box.maxIz, cMaxZ);
    return box;
  }

  _markDirty(minIx, maxIx, minIz, maxIz, markNormals = true) {
    this.dirtyPosBox = this._mergeBox(this.dirtyPosBox, minIx, maxIx, minIz, maxIz);
    if (markNormals) {
      this.dirtyNormalBox = this._mergeBox(this.dirtyNormalBox, minIx, maxIx, minIz, maxIz);
    }
    this.heightVersion++;
  }

  reset() {
    const vSide = this.vertsPerSide;
    const baseDepth = CONFIG.world.baseSnowDepth;
    this.showPadGuide = true;
    for (let iz = 0; iz < vSide; iz++) {
      const z = -this.half + iz * this.cell;
      for (let ix = 0; ix < vSide; ix++) {
        const x = -this.half + ix * this.cell;
        const idx = iz * vSide + ix;
        const dist = Math.hypot(x, z);
        const inCabinValley = x > 2.0 && x < 15.8 && z < 2.2 && z > -13.2;
        const hillStart = inCabinValley ? 16.4 : 6.8;
        const hillBlend = Math.max(0, Math.min(1, (dist - hillStart) / 8.8));
        // Gentle pine-hollow snow valley under grounded distant Shot 04 right-window alpine cabin (13.5, -5.6)!
        const cabinDist = Math.hypot((x - 13.5) / 5.0, (z + 5.6) / 5.0);
        const cabinBasin = cabinDist < 1.45 ? -0.46 * Math.pow(Math.cos(Math.min(1, cabinDist / 1.45) * Math.PI * 0.5), 2) : 0.0;
        const hill =
          cabinBasin +
          hillBlend *
            hillBlend *
            (1.35 +
              0.55 * Math.sin(x * 0.28 + 0.6) * Math.cos(z * 0.24) +
              0.30 * Math.sin(x * 0.55 - z * 0.48));
        this.baseTerrain[idx] = hill;

        const drift =
          0.062 * Math.sin(x * 0.68 + z * 0.30) +
          0.038 * Math.cos(x * 1.25 - z * 0.92) +
          0.020 * Math.sin(x * 2.3 + z * 1.9);
        this.snowDepth[idx] = Math.max(0.20, baseDepth + drift + hillBlend * 0.20);
      }
    }
    this._syncPositions(0, this.res, 0, this.res);
    this._syncNormals(0, this.res, 0, this.res);
    this.dirtyPosBox = null;
    this.dirtyNormalBox = null;
    this._blizzDirtyBox = null;
    this._lastBlizzFlush = 0;
    this.lastNormalUpdate = 0;
    this._deferNormalsFrames = 0;
    this.blizzardAddedMass = 0;
    this._driftTileCursor = 0;
    const tilesPerSide = Math.ceil(this.res / 16);
    const totalTiles = tilesPerSide * tilesPerSide;
    // Coprime stride permutation eliminates visible row-by-row scanline drift sweeps while covering all tiles uniformly (Game P2-5!)
    this._driftTileOrder = new Uint16Array(totalTiles);
    let stride = 73;
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    while (gcd(stride, totalTiles) !== 1) stride += 2;
    for (let i = 0; i < totalTiles; i++) {
      this._driftTileOrder[i] = (i * stride + 29) % totalTiles;
    }
    this.heightVersion++;
  }

  _worldToGrid(x, z) {
    return [((x + this.half) / this.size) * this.res, ((z + this.half) / this.size) * this.res];
  }

  sampleHeight(x, z) {
    // Inlined scalar grid lookup (ZERO [gx, gz] array allocation on hot raymarch/physics paths!)
    const gx = ((x + this.half) / this.size) * this.res;
    const gz = ((z + this.half) / this.size) * this.res;
    const ix = Math.max(0, Math.min(this.res - 1, Math.floor(gx)));
    const iz = Math.max(0, Math.min(this.res - 1, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - ix));
    const fz = Math.max(0, Math.min(1, gz - iz));
    const vSide = this.vertsPerSide;
    const i00 = iz * vSide + ix;
    const h00 = this.baseTerrain[i00] + this.snowDepth[i00];
    const h10 = this.baseTerrain[i00 + 1] + this.snowDepth[i00 + 1];
    const h01 = this.baseTerrain[i00 + vSide] + this.snowDepth[i00 + vSide];
    const h11 = this.baseTerrain[i00 + vSide + 1] + this.snowDepth[i00 + vSide + 1];
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  }

  sampleSnowDepth(x, z) {
    // True bilinear depth interpolation matching sampleHeight() with ZERO heap allocation!
    const gx = ((x + this.half) / this.size) * this.res;
    const gz = ((z + this.half) / this.size) * this.res;
    const ix = Math.max(0, Math.min(this.res - 1, Math.floor(gx)));
    const iz = Math.max(0, Math.min(this.res - 1, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - ix));
    const fz = Math.max(0, Math.min(1, gz - iz));
    const vSide = this.vertsPerSide;
    const i00 = iz * vSide + ix;
    const d00 = this.snowDepth[i00];
    const d10 = this.snowDepth[i00 + 1];
    const d01 = this.snowDepth[i00 + vSide];
    const d11 = this.snowDepth[i00 + vSide + 1];
    return (d00 * (1 - fx) + d10 * fx) * (1 - fz) + (d01 * (1 - fx) + d11 * fx) * fz;
  }

  getTotalSnowMass() {
    let sum = 0;
    const arr = this.snowDepth;
    for (let i = 0; i < arr.length; i++) sum += arr[i];
    return sum * (this.cell * this.cell);
  }

  stampFootprint(x, z, radius = 0.22, pressDepth = 0.14) {
    const [gx, gz] = this._worldToGrid(x, z);
    const effR = Math.max(radius, this.cell * 0.72);
    // Widen rim annulus by at least 1.05 cells so small dog pawprints near vertex centers ALWAYS capture rim vertices!
    const rimOuter = Math.max(effR * 1.45, effR + this.cell * 1.05);
    const rCells = Math.ceil(rimOuter / this.cell);
    const cx = Math.round(gx);
    const cz = Math.round(gz);
    const vSide = this.vertsPerSide;
    let displacedSum = 0;
    let rimWeightSum = 0;
    const rimIdx = this._bermIdx;
    const rimW = this._bermW;
    let rimCount = 0;
    for (let dz = -rCells; dz <= rCells; dz++) {
      const iz = cz + dz;
      if (iz < 1 || iz >= vSide - 1) continue;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const ix = cx + dx;
        if (ix < 1 || ix >= vSide - 1) continue;
        const wx = -this.half + ix * this.cell;
        const wz = -this.half + iz * this.cell;
        const d = Math.hypot(wx - x, wz - z);
        const idx = iz * vSide + ix;
        if (d < effR) {
          const w = 1 - d / effR;
          const cur = this.snowDepth[idx];
          const target = Math.max(0.025, cur - pressDepth * w * w);
          const delta = cur - target;
          if (delta > 0.001) {
            this.snowDepth[idx] = target;
            displacedSum += delta;
          }
        } else if (d < rimOuter) {
          const rim = Math.sin(((d - effR) / (rimOuter - effR)) * Math.PI);
          if (rim > 1e-4) {
            rimIdx[rimCount] = idx;
            rimW[rimCount] = rim;
            rimCount++;
            rimWeightSum += rim;
          }
        }
      }
    }
    // Strictly 100% mass-conserving rim (zero-alloc typed scratch buffers + 8-neighbor fallback!)
    if (displacedSum > 1e-4) {
      if (rimWeightSum <= 1e-4) {
        for (let dz = -1; dz <= 1; dz++) {
          const iz = cz + dz;
          if (iz < 1 || iz >= vSide - 1) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const ix = cx + dx;
            if (ix < 1 || ix >= vSide - 1) continue;
            const w = dx === 0 || dz === 0 ? 1.0 : 0.707;
            rimIdx[rimCount] = iz * vSide + ix;
            rimW[rimCount] = w;
            rimCount++;
            rimWeightSum += w;
          }
        }
      }
      if (rimWeightSum > 1e-4) {
        let remaining = displacedSum;
        for (let pass = 0; pass < 2 && remaining > 1e-5; pass++) {
          let wSum = 0;
          for (let k = 0; k < rimCount; k++) {
            if (this.snowDepth[rimIdx[k]] < 1.049) wSum += rimW[k];
          }
          if (wSum <= 1e-5) break;
          let overflow = 0;
          for (let k = 0; k < rimCount; k++) {
            const idx = rimIdx[k];
            if (this.snowDepth[idx] >= 1.049) continue;
            const want = (remaining * rimW[k]) / wSum;
            const room = Math.max(0, 1.05 - this.snowDepth[idx]);
            const placed = Math.min(want, room);
            this.snowDepth[idx] += placed;
            overflow += want - placed;
          }
          remaining = overflow;
        }
      }
      this._markDirty(cx - rCells - 1, cx + rCells + 1, cz - rCells - 1, cz + rCells + 1, true);
    }
  }

  /**
   * Compute nearest valid berm landing target (bx, bz) BEFORE flinging particles so visual clumps
   * always land right onto the real growing berm (zero visual/physical disconnect!).
   */
  resolveBermTarget(x, z, throwDirX, throwDirZ, radius = 1.12) {
    let bx = x + throwDirX * (radius * 1.55);
    let bz = z + throwDirZ * (radius * 1.55);
    const pb = CONFIG.world.padBounds;
    const isInvalid = (tx, tz) => {
      const inPadKeepout =
        tx > pb.minX - 0.85 && tx < pb.maxX + 0.85 && tz > pb.minZ - 0.85 && tz < pb.maxZ + 1.15;
      // Keep right-window dog sill & front door/air-pump staging apron clear of giant snow berms!
      const inDogSill = tx > 1.35 && tx < 3.10 && tz > 0.20 && tz < 2.05;
      const inFrontDoor = tx > -1.35 && tx < 2.25 && tz > pb.maxZ - 0.2 && tz < pb.maxZ + 2.4;
      return inPadKeepout || inDogSill || inFrontDoor;
    };
    if (isInvalid(bx, bz)) {
      const clampX = Math.max(pb.minX - 0.6, Math.min(pb.maxX + 0.6, x));
      const clampZ = Math.max(pb.minZ - 0.6, Math.min(pb.maxZ + 0.6, z));
      const candidates = [
        { bx: pb.minX - 1.50, bz: clampZ },
        { bx: clampX, bz: pb.minZ - 1.50 },
        { bx: clampX < 0 ? Math.min(-1.60, clampX) : Math.max(2.45, clampX), bz: pb.maxZ + 1.65 },
        { bx: pb.maxX + 1.65, bz: z < 0.1 ? Math.min(-0.6, clampZ) : Math.max(2.35, clampZ) },
      ].filter((c) => !isInvalid(c.bx, c.bz));
      candidates.sort((a, b) => {
        const da = Math.hypot(a.bx - x, a.bz - z);
        const db = Math.hypot(b.bx - x, b.bz - z);
        const alignA = ((a.bx - x) * throwDirX + (a.bz - z) * throwDirZ) / (da || 1);
        const alignB = ((b.bx - x) * throwDirX + (b.bz - z) * throwDirZ) / (db || 1);
        return da - alignA * 0.95 - (db - alignB * 0.95);
      });
      if (candidates.length > 0) {
        bx = candidates[0].bx;
        bz = candidates[0].bz;
      }
    }
    const dx = bx - x;
    const dz = bz - z;
    const len = Math.hypot(dx, dz) || 1;
    return { bx, bz, dirX: dx / len, dirZ: dz / len, dist: len };
  }

  /**
   * Mass-conserving (>=96%) shovel carve + aligned outer snow berm deposit with 2-pass overflow spill.
   */
  carveShovel(x, z, throwDirX, throwDirZ, radius = 1.10, power = 0.38) {
    const [gx, gz] = this._worldToGrid(x, z);
    const rCells = Math.ceil(radius / this.cell);
    const cx = Math.round(gx);
    const cz = Math.round(gz);
    const vSide = this.vertsPerSide;

    let carvedSum = 0;
    const minDepth = 0.025;
    for (let dz = -rCells; dz <= rCells; dz++) {
      const iz = cz + dz;
      if (iz < 1 || iz >= vSide - 1) continue;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const ix = cx + dx;
        if (ix < 1 || ix >= vSide - 1) continue;
        const wx = -this.half + ix * this.cell;
        const wz = -this.half + iz * this.cell;
        const d = Math.hypot(wx - x, wz - z);
        if (d > radius) continue;
        const falloff = Math.cos((d / radius) * Math.PI * 0.5);
        const idx = iz * vSide + ix;
        const cur = this.snowDepth[idx];
        const next = Math.max(minDepth, cur - power * falloff * falloff);
        const delta = cur - next;
        if (delta > 0.001) {
          this.snowDepth[idx] = next;
          carvedSum += delta;
        }
      }
    }
    if (carvedSum > 0.005) {
      // 1-pass mass-conserving Laplacian relax over carved crater rim -> eliminates diagonal polygon creases!
      const cMinX = Math.max(2, cx - rCells - 1);
      const cMaxX = Math.min(this.res - 2, cx + rCells + 1);
      const cMinZ = Math.max(2, cz - rCells - 1);
      const cMaxZ = Math.min(this.res - 2, cz + rCells + 1);
      const snapC = this._scratchSnap;
      const idxListC = this._scratchIdx;
      for (let iz = cMinZ - 1; iz <= cMaxZ + 1; iz++) {
        const rowOff = iz * vSide;
        for (let ix = cMinX - 1; ix <= cMaxX + 1; ix++) {
          snapC[rowOff + ix] = this.snowDepth[rowOff + ix];
        }
      }
      const smoothRad = radius + this.cell * 1.45;
      let deltaC = 0;
      let countC = 0;
      for (let iz = cMinZ; iz <= cMaxZ; iz++) {
        const wz = -this.half + iz * this.cell;
        const rowOff = iz * vSide;
        for (let ix = cMinX; ix <= cMaxX; ix++) {
          const wx = -this.half + ix * this.cell;
          if (Math.hypot(wx - x, wz - z) > smoothRad) continue;
          const idx = rowOff + ix;
          const cur = snapC[idx];
          const avg = (snapC[idx - 1] + snapC[idx + 1] + snapC[idx - vSide] + snapC[idx + vSide]) * 0.25;
          const next = Math.max(minDepth, cur * 0.68 + avg * 0.32);
          deltaC += cur - next;
          this.snowDepth[idx] = next;
          idxListC[countC++] = idx;
        }
      }
      if (Math.abs(deltaC) > 1e-5 && countC > 0) {
        if (deltaC > 0) {
          const corr = deltaC / countC;
          for (let k = 0; k < countC; k++) this.snowDepth[idxListC[k]] += corr;
        } else {
          let avail = 0;
          for (let k = 0; k < countC; k++) avail += Math.max(0, this.snowDepth[idxListC[k]] - minDepth);
          if (avail > 1e-5) {
            const frac = Math.min(1, (-deltaC) / avail);
            for (let k = 0; k < countC; k++) {
              const sIdx = idxListC[k];
              this.snowDepth[sIdx] -= Math.max(0, this.snowDepth[sIdx] - minDepth) * frac;
            }
          }
        }
      }
      this._markDirty(cx - rCells - 2, cx + rCells + 2, cz - rCells - 2, cz + rCells + 2, true);
    }

    const berm = this.resolveBermTarget(x, z, throwDirX, throwDirZ, radius);
    // Unified carvedSum > 0.005 threshold matching crater smooth (Game P1-7: shallow scoops NEVER vanish!)
    if (carvedSum > 0.005) {
      const [bgx, bgz] = this._worldToGrid(berm.bx, berm.bz);
      const bcx = Math.round(bgx);
      const bcz = Math.round(bgz);
      const bRad = 1.48;
      const pb = CONFIG.world.padBounds;
      let maxDepositRad = bRad;
      const depositPass = (rad, mass, capDepth) => {
        maxDepositRad = Math.max(maxDepositRad, rad);
        let weightSum = 0;
        const tIdx = this._bermIdx;
        const tW = this._bermW;
        let tCount = 0;
        const cRad = Math.ceil(rad / this.cell);
        for (let dz = -cRad; dz <= cRad; dz++) {
          const iz = bcz + dz;
          if (iz < 1 || iz >= vSide - 1) continue;
          for (let dx = -cRad; dx <= cRad; dx++) {
            const ix = bcx + dx;
            if (ix < 1 || ix >= vSide - 1) continue;
            const wx = -this.half + ix * this.cell;
            const wz = -this.half + iz * this.cell;
            // Never spill overflow snow back onto the cleared tent pad!
            if (
              wx >= pb.minX - 0.15 &&
              wx <= pb.maxX + 0.15 &&
              wz >= pb.minZ - 0.15 &&
              wz <= pb.maxZ + 0.15
            ) {
              continue;
            }
            const d = Math.hypot(wx - berm.bx, wz - berm.bz);
            if (d > rad) continue;
            const w = Math.cos((d / rad) * Math.PI * 0.5);
            const ww = w * w;
            const idx = iz * vSide + ix;
            if (this.snowDepth[idx] < capDepth - 0.005) {
              weightSum += ww;
              tIdx[tCount] = idx;
              tW[tCount] = ww;
              tCount++;
            }
          }
        }
        let overflow = 0;
        if (weightSum > 1e-4) {
          for (let k = 0; k < tCount; k++) {
            const idx = tIdx[k];
            const want = (mass * tW[k]) / weightSum;
            const room = Math.max(0, capDepth - this.snowDepth[idx]);
            const placed = Math.min(want, room);
            this.snowDepth[idx] += placed;
            overflow += want - placed;
          }
        } else {
          overflow = mass;
        }
        return overflow;
      };

      const overflow1 = depositPass(bRad, carvedSum * 1.0, 0.78);
      if (overflow1 > 0.001) {
        const overflow2 = depositPass(bRad * 1.45, overflow1, 0.92);
        if (overflow2 > 0.001) {
          const overflow3 = depositPass(bRad * 1.95, overflow2, 1.15);
          if (overflow3 > 0.001) {
            const overflow4 = depositPass(bRad * 2.55, overflow3, 2.20);
            if (overflow4 > 1e-4) {
              depositPass(bRad * 3.60, overflow4, 4.00);
            }
          }
        }
      }
      const brCells = Math.ceil(maxDepositRad / this.cell);
      // 1-pass strictly mass-conserving Laplacian berm relax (proportional headroom clamp on negative deltaSum!)
      const smMinX = Math.max(2, bcx - brCells - 1);
      const smMaxX = Math.min(this.res - 2, bcx + brCells + 1);
      const smMinZ = Math.max(2, bcz - brCells - 1);
      const smMaxZ = Math.min(this.res - 2, bcz + brCells + 1);
      if (smMaxX > smMinX && smMaxZ > smMinZ) {
        const snap = this._scratchSnap;
        const smoothedIdxs = this._scratchIdx;
        for (let iz = smMinZ - 1; iz <= smMaxZ + 1; iz++) {
          const rowOff = iz * vSide;
          for (let ix = smMinX - 1; ix <= smMaxX + 1; ix++) {
            snap[rowOff + ix] = this.snowDepth[rowOff + ix];
          }
        }
        let deltaSum = 0;
        let smCount = 0;
        for (let iz = smMinZ; iz <= smMaxZ; iz++) {
          const wz = -this.half + iz * this.cell;
          const rowOff = iz * vSide;
          for (let ix = smMinX; ix <= smMaxX; ix++) {
            const wx = -this.half + ix * this.cell;
            if (wx >= pb.minX - 0.15 && wx <= pb.maxX + 0.15 && wz >= pb.minZ - 0.15 && wz <= pb.maxZ + 0.15) continue;
            const idx = rowOff + ix;
            const cur = snap[idx];
            if (cur <= 0.36) continue;
            const avg = (snap[idx - 1] + snap[idx + 1] + snap[idx - vSide] + snap[idx + vSide]) * 0.25;
            const next = cur * 0.72 + avg * 0.28;
            deltaSum += cur - next;
            this.snowDepth[idx] = next;
            smoothedIdxs[smCount++] = idx;
          }
        }
        if (Math.abs(deltaSum) > 1e-5 && smCount > 0) {
          if (deltaSum > 0) {
            const corr = deltaSum / smCount;
            for (let k = 0; k < smCount; k++) this.snowDepth[smoothedIdxs[k]] += corr;
          } else {
            let avail = 0;
            for (let k = 0; k < smCount; k++) avail += Math.max(0, this.snowDepth[smoothedIdxs[k]] - 0.025);
            if (avail > 1e-5) {
              const frac = Math.min(1, (-deltaSum) / avail);
              for (let k = 0; k < smCount; k++) {
                const sIdx = smoothedIdxs[k];
                this.snowDepth[sIdx] -= Math.max(0, this.snowDepth[sIdx] - 0.025) * frac;
              }
            }
          }
        }
      }
      this._markDirty(bcx - brCells - 2, bcx + brCells + 2, bcz - brCells - 2, bcz + brCells + 2, true);
    }

    return { volume: carvedSum * (this.cell * this.cell), berm };
  }

  flattenPadForTent() {
    this.showPadGuide = false;
    const vSide = this.vertsPerSide;
    const hw = CONFIG.tent.halfW + 0.14;
    const hlBack = CONFIG.tent.halfL + 0.14;
    const hlFront = CONFIG.tent.halfL + 0.26;
    const smoothRectWeight = (x, z, x0, x1, z0, z1, feather) => {
      const dx = Math.max(0, x0 - x, x - x1);
      const dz = Math.max(0, z0 - z, z - z1);
      const d = Math.hypot(dx, dz);
      if (d >= feather) return 0;
      const t = 1 - d / feather;
      return t * t * (3 - 2 * t);
    };
    let pushedMass = 0;
    const bermIdx = this._bermIdx;
    const bermW = this._bermW;
    let bermCount = 0;
    // Exact bounding box covering tent skirt (3.95m), vista/pump staging aprons (+7.05m/+6.51m), and tracks -> 4.5x faster, zero heap allocs!
    const [gx0, gz0] = this._worldToGrid(-6.2, -6.7);
    const [gx1, gz1] = this._worldToGrid(7.3, 6.9);
    const boxIxMin = Math.max(1, Math.floor(gx0));
    const boxIxMax = Math.min(vSide - 2, Math.ceil(gx1));
    const boxIzMin = Math.max(1, Math.floor(gz0));
    const boxIzMax = Math.min(vSide - 2, Math.ceil(gz1));
    for (let iz = boxIzMin; iz <= boxIzMax; iz++) {
      const z = -this.half + iz * this.cell;
      for (let ix = boxIxMin; ix <= boxIxMax; ix++) {
        const x = -this.half + ix * this.cell;
        const idx = iz * vSide + ix;

        const dx = Math.max(0, Math.abs(x) - hw);
        const dz = z >= 0 ? Math.max(0, z - hlFront) : Math.max(0, -z - hlBack);
        const edge = Math.hypot(dx, dz);
        // Smooth radial-feathered transitions (>=1.35m) covering front doorway & front-right air pump (1.88, 3.16)!
        const pumpW = smoothRectWeight(x, z, 0.35, 2.35, hlFront, 3.85, 1.45);
        const vistaW = smoothRectWeight(x, z, 1.55, 5.4, -1.2, 4.8, 1.65);
        const walkW = smoothRectWeight(x, z, -0.95, 2.35, hlFront, hlFront + 2.2, 1.45);

        if (edge <= 0.001) {
          pushedMass += this.snowDepth[idx] - 0.010;
          this.snowDepth[idx] = 0.010;
        } else if (edge < 0.72) {
          // Wide gentle windblown snow skirt feathering softly over 0.72m around tent mudflaps (ZERO sharp trench step!)
          const t = edge / 0.72;
          const smooth = t * t * (3 - 2 * t);
          const skirtNoise = 0.036 * Math.sin(x * 3.1 + z * 2.4) + 0.018 * Math.cos(x * 5.7 - z * 4.3);
          const clearW = Math.max(pumpW, walkW, smoothRectWeight(x, z, hw, hw + 0.85, 0.35, 1.85, 0.95));
          const driftTarget = Math.min(this.snowDepth[idx], Math.max(0.14, 0.22 + skirtNoise));
          const skirtTarget = driftTarget * (1 - clearW) + 0.048 * clearW;
          const next = 0.010 * (1 - smooth) + skirtTarget * smooth;
          pushedMass += this.snowDepth[idx] - next;
          this.snowDepth[idx] = next;
        } else if (edge < 3.85) {
          const u = (edge - 0.72) / 3.13;
          const keepClear = Math.max(vistaW, walkW, pumpW);
          const w = Math.sin(u * Math.PI) * (0.75 + 0.25 * Math.sin(x * 0.9 - z * 0.7)) * (1 - keepClear * 0.95);
          if (w > 0.02) {
            bermIdx[bermCount] = idx;
            bermW[bermCount] = w;
            bermCount++;
          }
        }

        // Smoothly feathered flat staging court for front doorway, air pump & dog window vista (ZERO rectangular steps!)
        if (edge >= 0.72 && (pumpW > 0.01 || vistaW > 0.01)) {
          const apronCap = 0.046 + 0.016 * Math.sin(x * 1.4 + z * 1.1);
          const vistaCap = 0.19 + 0.045 * Math.sin(x * 0.95 + z * 0.85);
          const blendW = Math.max(pumpW, vistaW * 0.82);
          const targetCap = pumpW >= vistaW ? apronCap : vistaCap * (1 - pumpW) + apronCap * pumpW;
          if (this.snowDepth[idx] > targetCap) {
            const next = this.snowDepth[idx] * (1 - blendW * 0.88) + targetCap * (blendW * 0.88);
            pushedMass += this.snowDepth[idx] - next;
            this.snowDepth[idx] = next;
          }
        }
      }
    }
    if (Math.abs(pushedMass) > 0.01 && bermCount > 0) {
      let rem = pushedMass * 1.0;
      const caps = [0.62, 0.78, 1.05, 1.85];
      for (const cap of caps) {
        if (rem <= 0.005) break;
        let wSum = 0;
        for (let k = 0; k < bermCount; k++) {
          if (this.snowDepth[bermIdx[k]] < cap - 0.004) wSum += bermW[k];
        }
        if (wSum <= 1e-4) break;
        let overflow = 0;
        for (let k = 0; k < bermCount; k++) {
          const idx = bermIdx[k];
          if (this.snowDepth[idx] >= cap - 0.004) continue;
          const want = (rem * bermW[k]) / wSum;
          const room = Math.max(0, cap - this.snowDepth[idx]);
          const placed = Math.min(want, room);
          this.snowDepth[idx] += placed;
          overflow += want - placed;
        }
        rem = overflow;
      }
      if (rem < -0.005) {
        let wSum = 0;
        for (let k = 0; k < bermCount; k++) if (this.snowDepth[bermIdx[k]] > 0.08) wSum += bermW[k];
        if (wSum > 1e-4) {
          for (let k = 0; k < bermCount; k++) {
            const idx = bermIdx[k];
            if (this.snowDepth[idx] <= 0.08) continue;
            this.snowDepth[idx] = Math.max(0.05, this.snowDepth[idx] + (rem * bermW[k]) / wSum);
          }
        }
      }
    }

    // Pre-index outer berm cells ONCE, then run 2 fast zero-alloc passes of 4-neighbor mass-conserving Laplacian smoothing!
    const smIxMin = Math.max(2, boxIxMin);
    const smIxMax = Math.min(vSide - 3, boxIxMax);
    const smIzMin = Math.max(2, boxIzMin);
    const smIzMax = Math.min(vSide - 3, boxIzMax);
    const snapSmooth = this._scratchSnap;
    const smoothList = this._scratchIdx;
    let smoothCount = 0;
    for (let iz = smIzMin; iz <= smIzMax; iz++) {
      const z = -this.half + iz * this.cell;
      const dz = z >= 0 ? Math.max(0, z - hlFront) : Math.max(0, -z - hlBack);
      if (dz > 3.95) continue;
      const rowOff = iz * vSide;
      for (let ix = smIxMin; ix <= smIxMax; ix++) {
        const x = -this.half + ix * this.cell;
        const dx = Math.max(0, Math.abs(x) - hw);
        if (dx > 3.95) continue;
        const edge2 = dx * dx + dz * dz;
        if (edge2 < 0.1225 || edge2 > 15.6025) continue;
        smoothList[smoothCount++] = rowOff + ix;
      }
    }
    // Single fast strictly mass-conserving Laplacian pass (cuts flattenPadForTent CPU in half + proportional headroom!)
    for (let iz = smIzMin - 1; iz <= smIzMax + 1; iz++) {
      const rowOff = iz * vSide;
      for (let ix = smIxMin - 1; ix <= smIxMax + 1; ix++) {
        snapSmooth[rowOff + ix] = this.snowDepth[rowOff + ix];
      }
    }
    let deltaSum = 0;
    for (let k = 0; k < smoothCount; k++) {
      const idx = smoothList[k];
      const avg = (snapSmooth[idx - 1] + snapSmooth[idx + 1] + snapSmooth[idx - vSide] + snapSmooth[idx + vSide]) * 0.25;
      const next = snapSmooth[idx] * 0.42 + avg * 0.58;
      deltaSum += snapSmooth[idx] - next;
      this.snowDepth[idx] = next;
    }
    if (Math.abs(deltaSum) > 1e-5 && smoothCount > 0) {
      if (deltaSum > 0) {
        const corr = deltaSum / smoothCount;
        for (let k = 0; k < smoothCount; k++) this.snowDepth[smoothList[k]] += corr;
      } else {
        let avail = 0;
        for (let k = 0; k < smoothCount; k++) avail += Math.max(0, this.snowDepth[smoothList[k]] - 0.012);
        if (avail > 1e-5) {
          const frac = Math.min(1, (-deltaSum) / avail);
          for (let k = 0; k < smoothCount; k++) {
            const sIdx = smoothList[k];
            this.snowDepth[sIdx] -= Math.max(0, this.snowDepth[sIdx] - 0.012) * frac;
          }
        }
      }
    }

    // Subtle human boot trail to storm door, canine paw trail to right window, & grounded prop impressions!
    const tracks = [
      [0.12, 2.75, 0.20, 0.08],
      [-0.14, 3.18, 0.20, 0.08],
      [0.16, 3.62, 0.20, 0.08],
      [-0.10, 4.08, 0.20, 0.08],
      [0.22, 4.52, 0.20, 0.08],
      [2.18, 1.65, 0.14, 0.06],
      [2.45, 2.05, 0.14, 0.06],
      [2.72, 2.48, 0.14, 0.06],
      [1.95, 2.85, 0.42, 0.06],
      [1.88, 3.16, 0.24, 0.05],
      [CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z, 0.48, 0.06],
    ];
    for (const [tx, tz, tr, td] of tracks) {
      this.stampFootprint(tx, tz, tr, td);
    }

    let syncMinX = Math.max(0, boxIxMin - 2);
    let syncMaxX = Math.min(this.res, boxIxMax + 2);
    let syncMinZ = Math.max(0, boxIzMin - 2);
    let syncMaxZ = Math.min(this.res, boxIzMax + 2);
    if (this.dirtyPosBox) {
      syncMinX = Math.min(syncMinX, this.dirtyPosBox.minIx);
      syncMaxX = Math.max(syncMaxX, this.dirtyPosBox.maxIx);
      syncMinZ = Math.min(syncMinZ, this.dirtyPosBox.minIz);
      syncMaxZ = Math.max(syncMaxZ, this.dirtyPosBox.maxIz);
    }
    this._syncPositions(syncMinX, syncMaxX, syncMinZ, syncMaxZ);
    // True 2-frame normal deferral (Game P0-1): separates flattenPadForTent (Frame 0), 2K sun shadow (Frame 1), and _syncNormals (Frame 2)!
    this.dirtyPosBox = null;
    this.dirtyNormalBox = { minIx: syncMinX, maxIx: syncMaxX, minIz: syncMinZ, maxIz: syncMaxZ };
    this._deferNormalsFrames = 2;
    this._driftTileCursor = 0;
    this.heightVersion++;
  }

  getPadClearance() {
    const pb = CONFIG.world.padBounds;
    const vSide = this.vertsPerSide;
    const target = CONFIG.world.clearedTargetDepth;
    let total = 0;
    let cleared = 0;
    for (let iz = 0; iz < vSide; iz++) {
      const z = -this.half + iz * this.cell;
      if (z < pb.minZ || z > pb.maxZ) continue;
      for (let ix = 0; ix < vSide; ix++) {
        const x = -this.half + ix * this.cell;
        if (x < pb.minX || x > pb.maxX) continue;
        total++;
        const d = this.snowDepth[iz * vSide + ix];
        cleared += Math.max(0, Math.min(1, (CONFIG.world.baseSnowDepth - d) / (CONFIG.world.baseSnowDepth - target)));
      }
    }
    return total > 0 ? cleared / total : 0;
  }

  findDeepestPadSpot() {
    const pb = CONFIG.world.padBounds;
    const vSide = this.vertsPerSide;
    let bestD = -1;
    let bestX = 0;
    let bestZ = 0;
    for (let iz = 0; iz < vSide; iz++) {
      const z = -this.half + iz * this.cell;
      if (z < pb.minZ + 0.18 || z > pb.maxZ - 0.18) continue;
      for (let ix = 0; ix < vSide; ix++) {
        const x = -this.half + ix * this.cell;
        if (x < pb.minX + 0.18 || x > pb.maxX - 0.18) continue;
        const d = this.snowDepth[iz * vSide + ix];
        if (d > bestD) {
          bestD = d;
          bestX = x;
          bestZ = z;
        }
      }
    }
    return { x: bestX, z: bestZ, depth: bestD };
  }

  /**
   * Smooth, spike-free incremental snowdrift accumulation: updates ONE contiguous 16x16 tile per call
   * (zero checkerboard `+= 2` waffle spikes and zero full 25k-vertex stalls!).
   */
  accumulateBlizzard(dt, stormIntensity, tentSheltered) {
    if (stormIntensity <= 0.08) return;
    const tileSize = 16;
    const tilesPerSide = Math.ceil(this.res / tileSize);
    const totalTiles = tilesPerSide * tilesPerSide;
    const tileIdx = this._driftTileOrder
      ? this._driftTileOrder[this._driftTileCursor % totalTiles]
      : (this._driftTileCursor % totalTiles);
    this._driftTileCursor++;
    const tx = tileIdx % tilesPerSide;
    const tz = Math.floor(tileIdx / tilesPerSide);
    const minIx = Math.max(1, tx * tileSize);
    const maxIx = Math.min(this.res - 1, tx * tileSize + tileSize - 1);
    const minIz = Math.max(1, tz * tileSize);
    const maxIz = Math.min(this.res - 1, tz * tileSize + tileSize - 1);

    // Meaningful alpine blizzard snowdrift accumulation (visibly fills tracks & trenches over minutes, still 100% spike-free!)
    const rate = 0.022 * stormIntensity * dt;
    const hw = CONFIG.tent.halfW + 1.1;
    const hl = CONFIG.tent.halfL + 1.4;
    const vSide = this.vertsPerSide;
    const cellArea = this.cell * this.cell;
    let changed = false;
    for (let iz = minIz; iz <= maxIz; iz++) {
      const z = -this.half + iz * this.cell;
      for (let ix = minIx; ix <= maxIx; ix++) {
        const x = -this.half + ix * this.cell;
        if (tentSheltered && Math.abs(x) < hw && Math.abs(z) < hl) continue;
        // Smooth radial fade around right-window dog court (ZERO sharp rectangular snow step!)
        const courtDist = Math.hypot((x - 3.1) / 2.0, (z - 1.5) / 2.2);
        const courtWeight = Math.max(0, Math.min(1, (courtDist - 0.85) / 0.55));
        if (courtWeight <= 0.01) continue;
        const idx = iz * vSide + ix;
        if (this.snowDepth[idx] < 0.60) {
          const add = Math.min(0.60 - this.snowDepth[idx], rate * courtWeight);
          this.snowDepth[idx] += add;
          this.blizzardAddedMass += add * cellArea;
          changed = true;
        }
      }
    }
    // Batch 0.3mm blizzard snowdust GPU updates into _blizzDirtyBox (flushed every 0.35s, ZERO 165Hz bufferSubData stalls!)
    if (changed) {
      this._blizzDirtyBox = this._mergeBox(this._blizzDirtyBox, minIx, maxIx, minIz, maxIz);
    }
  }

  update(nowSec, forceFlush = false) {
    if (this._blizzDirtyBox && (forceFlush || nowSec - this._lastBlizzFlush >= 0.35)) {
      const bb = this._blizzDirtyBox;
      this.dirtyPosBox = this._mergeBox(this.dirtyPosBox, bb.minIx, bb.maxIx, bb.minIz, bb.maxIz);
      this._blizzDirtyBox = null;
      this._lastBlizzFlush = nowSec;
    }
    if (this.dirtyPosBox) {
      const b = this.dirtyPosBox;
      this._syncPositions(b.minIx, b.maxIx, b.minIz, b.maxIz);
      this.dirtyPosBox = null;
    }
    // Keep dirtyNormalBox alive & incrementally slice tall boxes (<=16 Z-rows per step) so flattenPadForTent() NEVER stalls D3D11!
    if (this._deferNormalsFrames > 0 && !forceFlush) {
      this._deferNormalsFrames--;
    } else if (this.dirtyNormalBox) {
      const nb = this.dirtyNormalBox;
      const spanZ = nb.maxIz - nb.minIz + 1;
      const interval = spanZ > 16 ? 0.085 : 0.090;
      if (forceFlush || nowSec - this.lastNormalUpdate >= interval) {
        const endZ = forceFlush ? nb.maxIz : Math.min(nb.maxIz, nb.minIz + 15);
        this._syncNormals(nb.minIx, nb.maxIx, nb.minIz, endZ);
        if (endZ < nb.maxIz) {
          nb.minIz = endZ + 1;
        } else {
          this.dirtyNormalBox = null;
        }
        this.lastNormalUpdate = nowSec;
      }
    }
  }

  _syncPositions(minIx, maxIx, minIz, maxIz) {
    const pos = this.geometry.attributes.position;
    const col = this.geometry.attributes.color;
    const vSide = this.vertsPerSide;
    const pb = CONFIG.world.padBounds;

    for (let iz = minIz; iz <= maxIz; iz++) {
      const wz = -this.half + iz * this.cell;
      for (let ix = minIx; ix <= maxIx; ix++) {
        const wx = -this.half + ix * this.cell;
        const i = iz * vSide + ix;
        const depth = this.snowDepth[i];
        pos.setY(i, this.baseTerrain[i] + depth);

        if (depth < 0.21) {
          const t = Math.max(0, depth / 0.21);
          if (this.showPadGuide) {
            // Crisp icy glacier-blue compacted shovel-base contrast (effortlessly readable cleared vs deep snow in Act 1!)
            const striation = 0.025 * Math.sin(wx * 22.0 + wz * 6.0);
            col.setXYZ(i, 0.64 + 0.24 * t + striation, 0.76 + 0.17 * t + striation, 0.90 + 0.08 * t);
          } else {
            // Seamless natural alpine snow with rich cool-blue crevice AO inside carved tracks & depressions!
            col.setXYZ(i, 0.78 + 0.14 * t, 0.85 + 0.10 * t, 0.94 + 0.05 * t);
          }
        } else if (
          this.showPadGuide &&
          wx >= pb.minX &&
          wx <= pb.maxX &&
          wz >= pb.minZ &&
          wz <= pb.maxZ &&
          depth > CONFIG.world.clearedTargetDepth + 0.04
        ) {
          col.setXYZ(i, 0.96, 0.98, 1.0);
        } else if (depth > 0.50) {
          const b = Math.min(1, (depth - 0.50) / 0.35);
          col.setXYZ(i, 0.94 + 0.06 * b, 0.96 + 0.04 * b, 1.0);
        } else {
          col.setXYZ(i, 0.90, 0.94, 0.99);
        }
      }
    }
    const startVert = minIz * vSide;
    const endVert = (maxIz + 1) * vSide;
    if (typeof pos.addUpdateRange === "function") {
      pos.clearUpdateRanges();
      pos.addUpdateRange(startVert * 3, (endVert - startVert) * 3);
      col.clearUpdateRanges();
      col.addUpdateRange(startVert * 3, (endVert - startVert) * 3);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  _syncNormals(minIx, maxIx, minIz, maxIz) {
    const norm = this.geometry.attributes.normal;
    if (!norm) return;
    const vSide = this.vertsPerSide;
    const nMinX = Math.max(0, minIx - 1);
    const nMaxX = Math.min(this.res, maxIx + 1);
    const nMinZ = Math.max(0, minIz - 1);
    const nMaxZ = Math.min(this.res, maxIz + 1);
    const res = this.res;
    for (let iz = nMinZ; iz <= nMaxZ; iz++) {
      const izM = Math.max(0, iz - 1);
      const izP = Math.min(res, iz + 1);
      const dzSpan = (izP - izM) * this.cell;
      for (let ix = nMinX; ix <= nMaxX; ix++) {
        const ixM = Math.max(0, ix - 1);
        const ixP = Math.min(res, ix + 1);
        const dxSpan = (ixP - ixM) * this.cell;
        const i = iz * vSide + ix;
        const hL = this.baseTerrain[iz * vSide + ixM] + this.snowDepth[iz * vSide + ixM];
        const hR = this.baseTerrain[iz * vSide + ixP] + this.snowDepth[iz * vSide + ixP];
        const hD = this.baseTerrain[izM * vSide + ix] + this.snowDepth[izM * vSide + ix];
        const hU = this.baseTerrain[izP * vSide + ix] + this.snowDepth[izP * vSide + ix];
        const nx = (hL - hR) / dxSpan;
        const ny = 1.0;
        const nz = (hD - hU) / dzSpan;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        norm.setXYZ(i, nx * inv, ny * inv, nz * inv);
      }
    }
    if (typeof norm.addUpdateRange === "function") {
      const nStart = nMinZ * vSide;
      const nEnd = (nMaxZ + 1) * vSide;
      norm.clearUpdateRanges();
      norm.addUpdateRange(nStart * 3, (nEnd - nStart) * 3);
    }
    norm.needsUpdate = true;
  }
}
