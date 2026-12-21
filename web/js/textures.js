import * as THREE from "three";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function toTex(canvas, repeatX = 1, repeatY = 1, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

// Fast tileable 2D value noise for seamless wind-sculpted snow sastrugi & organic PBR surfaces!
function makeTileNoise(period, seed) {
  const rng = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  return (u, v) => {
    const x = ((u % 1) + 1) % 1 * period;
    const y = ((v % 1) + 1) % 1 * period;
    const x0 = Math.floor(x) % period;
    const y0 = Math.floor(y) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = grid[y0 * period + x0];
    const b = grid[y0 * period + x1];
    const c = grid[y1 * period + x0];
    const d = grid[y1 * period + x1];
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}

/**
 * Complete AAA Procedural PBR Texture Pack (Round 8 Studio Polish):
 * - True 1024x1024 tangent-space oliveCanvasNormal (woven canvas + stitched seams + tension pleats)
 * - 1024x1024 fine-weave Nordic kilim wool expedition rug (ZERO dev-checkerboard!)
 * - High-contrast wind-carved snow sastrugi normal map with asymmetric drift crests
 * - Live dynamic updatePumpLcd(psi) canvas texture
 * - Raised castIronMap albedo for firelight rim reflections
 */
export function createProceduralTexturePack() {
  // 1. Weathered Expedition Khaki-Olive Ripstop Tent Canvas + Deep-Pleat 1024x1024 Tangent-Space Normal Map!
  const ow = 1024;
  const cOlive = makeCanvas(ow, ow);
  const gOlive = cOlive.getContext("2d");
  const cOliveN = makeCanvas(ow, ow);
  const gOliveN = cOliveN.getContext("2d");
  const rng1 = mulberry32(1042);

  // Desaturated weathered khaki-olive canvas matching Targets 02/04/05 (warm tactile duck-canvas, ZERO tile-grid squares!)
  gOlive.fillStyle = "#67694f";
  gOlive.fillRect(0, 0, ow, ow);

  // Organic weathered heavy duck-canvas weave & subtle dye variation (ZERO synthetic pixel-aligned wallpaper grid!)
  for (let i = 0; i < 64; i++) {
    const x = rng1() * ow;
    const y = rng1() * ow;
    const r = 90 + rng1() * 190;
    const gr = gOlive.createRadialGradient(x, y, 8, x, y, r);
    gr.addColorStop(0, rng1() > 0.5 ? "rgba(48,50,36,0.026)" : "rgba(138,140,114,0.024)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    gOlive.fillStyle = gr;
    gOlive.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const oAlbImg = gOlive.getImageData(0, 0, ow, ow);
  const nWeave = makeTileNoise(32, 1049);
  const nSlub = makeTileNoise(96, 1051);
  for (let y = 0; y < ow; y++) {
    const v = y / ow;
    for (let x = 0; x < ow; x++) {
      const u = x / ow;
      const idx = (y * ow + x) * 4;
      const yarn = (nSlub(u, v) - 0.5) * 11.0 + (nWeave(u * 2.0, v * 2.0) - 0.5) * 6.5;
      const micro = (((x + y) & 1) === 0 ? 2.0 : -2.0) + (rng1() - 0.5) * 4.2;
      oAlbImg.data[idx] = Math.max(46, Math.min(150, Math.round(oAlbImg.data[idx] + yarn + micro)));
      oAlbImg.data[idx + 1] = Math.max(48, Math.min(154, Math.round(oAlbImg.data[idx + 1] + yarn + micro)));
      oAlbImg.data[idx + 2] = Math.max(36, Math.min(126, Math.round(oAlbImg.data[idx + 2] + yarn * 0.85 + micro * 0.8)));
    }
  }
  gOlive.putImageData(oAlbImg, 0, 0);

  // Seamless 1024x1024 tangent-space duck-canvas normal map (subtle diagonal fabric tension & weave, ZERO dark blotchy ceiling noise!)
  const oHeight = new Float32Array(ow * ow);
  const onImg = gOliveN.createImageData(ow, ow);
  const nCanvas1 = makeTileNoise(6, 1081);
  const nCanvas2 = makeTileNoise(14, 1082);
  const nCanvas3 = makeTileNoise(44, 1083);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < ow; y++) {
    const v = y / ow;
    for (let x = 0; x < ow; x++) {
      const u = x / ow;
      const pleat1 = Math.sin((u * 2.0 + v * 1.0) * twoPi + nCanvas1(u, v) * 2.6) * 0.24;
      const pleat2 = Math.cos((u * 3.0 - v * 2.0) * twoPi + nCanvas2(u, v) * 2.0) * 0.14;
      const duckWeave = (nCanvas3(u * 2.0, v * 2.0) - 0.5) * 0.08 + ((((x + y) & 1) === 0) ? 0.022 : -0.022);
      oHeight[y * ow + x] =
        0.5 +
        pleat1 +
        pleat2 +
        (nCanvas1(u, v) - 0.5) * 0.16 +
        (nCanvas2(u, v) - 0.5) * 0.10 +
        duckWeave;
    }
  }
  const oNStrength = 2.4;
  for (let y = 0; y < ow; y++) {
    const ym = (y - 1 + ow) % ow;
    const yp = (y + 1) % ow;
    for (let x = 0; x < ow; x++) {
      const xm = (x - 1 + ow) % ow;
      const xp = (x + 1) % ow;
      const dx = (oHeight[y * ow + xp] - oHeight[y * ow + xm]) * oNStrength;
      const dy = (oHeight[yp * ow + x] - oHeight[ym * ow + x]) * oNStrength;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * ow + x) * 4;
      onImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      onImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      onImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      onImg.data[idx + 3] = 255;
    }
  }
  gOliveN.putImageData(onImg, 0, 0);

  // 2. Seamless Matte Tan-Olive TPU-Coated Air-Beam Fabric + Circumferential Pressure-Wrinkle Tangent Normal Map!
  const cBeam = makeCanvas(512, 512);
  const gBeam = cBeam.getContext("2d");
  const cBeamB = makeCanvas(512, 512);
  const gBeamB = cBeamB.getContext("2d");
  const cBeamN = makeCanvas(512, 512);
  const gBeamN = cBeamN.getContext("2d");
  const bImg = gBeam.createImageData(512, 512);
  const bbImg = gBeamB.createImageData(512, 512);
  const bnImg = gBeamN.createImageData(512, 512);
  const bHeight = new Float32Array(512 * 512);
  const nB1 = makeTileNoise(10, 2044);
  const nB2 = makeTileNoise(28, 2047);
  const rng2 = mulberry32(2045);
  for (let y = 0; y < 512; y++) {
    const v = y / 512;
    const circCrease = Math.sin(v * twoPi * 5.0 + nB1(0.3, v) * 1.8) * 0.07 + Math.cos(v * twoPi * 11.0) * 0.025;
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      const mottle = (nB1(u, v) - 0.5) * 12 + (nB2(u, v) - 0.5) * 6;
      const weave = ((x & 3) === 0 || (y & 3) === 0 ? -3 : 2) + (rng2() - 0.5) * 3.5;
      const idx = (y * 512 + x) * 4;
      bImg.data[idx] = Math.max(110, Math.min(220, Math.round(176 + mottle + weave + circCrease * 6)));
      bImg.data[idx + 1] = Math.max(100, Math.min(208, Math.round(164 + mottle * 0.9 + weave + circCrease * 5)));
      bImg.data[idx + 2] = Math.max(82, Math.min(180, Math.round(138 + mottle * 0.8 + weave + circCrease * 4)));
      bImg.data[idx + 3] = 255;
      const bv = Math.max(80, Math.min(180, Math.round(128 + weave * 3.5 + circCrease * 12)));
      bbImg.data[idx] = bv;
      bbImg.data[idx + 1] = bv;
      bbImg.data[idx + 2] = bv;
      bbImg.data[idx + 3] = 255;
      bHeight[y * 512 + x] = 0.5 + circCrease * 0.22 + (nB2(u, v) - 0.5) * 0.14 + weave * 0.010;
    }
  }
  for (let y = 0; y < 512; y++) {
    const ym = (y - 1 + 512) % 512;
    const yp = (y + 1) % 512;
    for (let x = 0; x < 512; x++) {
      const xm = (x - 1 + 512) % 512;
      const xp = (x + 1) % 512;
      const dx = (bHeight[y * 512 + xp] - bHeight[y * 512 + xm]) * 1.15;
      const dy = (bHeight[yp * 512 + x] - bHeight[ym * 512 + x]) * 1.15;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * 512 + x) * 4;
      bnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      bnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      bnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      bnImg.data[idx + 3] = 255;
    }
  }
  gBeam.putImageData(bImg, 0, 0);
  gBeamB.putImageData(bbImg, 0, 0);
  gBeamN.putImageData(bnImg, 0, 0);

  // 3. Directional Brushed 304 Stainless Steel (1024x1024, tiled 3x3 + Tangent-Space Normal & Roughness Variation -> real metal!)
  const cSteel = makeCanvas(1024, 1024);
  const gSteel = cSteel.getContext("2d");
  const cSteelB = makeCanvas(1024, 1024);
  const gSteelB = cSteelB.getContext("2d");
  const cSteelN = makeCanvas(1024, 1024);
  const gSteelN = cSteelN.getContext("2d");
  const cSteelR = makeCanvas(1024, 1024);
  const gSteelR = cSteelR.getContext("2d");
  const rng3 = mulberry32(3099);
  gSteel.fillStyle = "#cfd9e3";
  gSteel.fillRect(0, 0, 1024, 1024);
  gSteelB.fillStyle = "#808080";
  gSteelB.fillRect(0, 0, 1024, 1024);
  gSteelR.fillStyle = "#5a5a5a";
  gSteelR.fillRect(0, 0, 1024, 1024);
  const stH = new Float32Array(1024 * 1024);
  stH.fill(0.5);
  for (let i = 0; i < 11000; i++) {
    const y = Math.floor(rng3() * 1024);
    const x = Math.floor(rng3() * 1024);
    const len = 36 + Math.floor(rng3() * 220);
    const delta = rng3() - 0.48;
    const shade = Math.max(150, Math.min(238, Math.round(202 + delta * 58)));
    gSteel.fillStyle = `rgba(${shade},${shade + 3},${shade + 7},0.22)`;
    gSteel.fillRect(x, y, len, 1);
    const bShade = Math.max(76, Math.min(184, Math.round(128 + delta * 64)));
    gSteelB.fillStyle = `rgba(${bShade},${bShade},${bShade},0.24)`;
    gSteelB.fillRect(x, y, len, 1);
    const rShade = Math.max(52, Math.min(132, Math.round(88 - delta * 46)));
    gSteelR.fillStyle = `rgba(${rShade},${rShade},${rShade},0.28)`;
    gSteelR.fillRect(x, y, len, 1.5);
    const rowOff = y * 1024;
    const dv = delta * 0.28;
    for (let k = 0; k < len; k += 2) {
      stH[rowOff + ((x + k) & 1023)] += dv;
    }
  }
  const stnImg = gSteelN.createImageData(1024, 1024);
  for (let y = 0; y < 1024; y++) {
    const ym = (y - 1 + 1024) & 1023;
    const yp = (y + 1) & 1023;
    for (let x = 0; x < 1024; x++) {
      const xm = (x - 1 + 1024) & 1023;
      const xp = (x + 1) & 1023;
      const dx = (stH[y * 1024 + xp] - stH[y * 1024 + xm]) * 0.48;
      const dy = (stH[yp * 1024 + x] - stH[ym * 1024 + x]) * 1.20;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * 1024 + x) * 4;
      stnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      stnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      stnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      stnImg.data[idx + 3] = 255;
    }
  }
  gSteelN.putImageData(stnImg, 0, 0);

  // 4. Crisp 512x128 Gleaming Etched Brushed-Brass WOOD & BURN Nameplate with recessed bevel text!
  const cBrass = makeCanvas(512, 128);
  const gBrass = cBrass.getContext("2d");
  const gradB = gBrass.createLinearGradient(0, 0, 512, 128);
  gradB.addColorStop(0, "#e8c670");
  gradB.addColorStop(0.48, "#fff0aa");
  gradB.addColorStop(1, "#c89d46");
  gBrass.fillStyle = gradB;
  gBrass.fillRect(0, 0, 512, 128);
  const rngBr = mulberry32(4111);
  for (let i = 0; i < 280; i++) {
    gBrass.fillStyle = `rgba(110,82,28,${0.04 + rngBr() * 0.05})`;
    gBrass.fillRect(0, rngBr() * 128, 512, 1);
  }
  gBrass.strokeStyle = "#3a270c";
  gBrass.lineWidth = 4;
  gBrass.strokeRect(8, 8, 496, 112);
  gBrass.strokeStyle = "rgba(255,248,205,0.55)";
  gBrass.lineWidth = 1.5;
  gBrass.strokeRect(12, 12, 488, 104);
  gBrass.save();
  gBrass.translate(68, 64);
  gBrass.rotate(Math.PI * 0.25);
  gBrass.strokeStyle = "#221406";
  gBrass.lineWidth = 4;
  gBrass.strokeRect(-18, -18, 36, 36);
  gBrass.fillStyle = "#221406";
  gBrass.fillRect(-7, -7, 14, 14);
  gBrass.restore();
  gBrass.font = "900 42px 'Trebuchet MS', 'Segoe UI', sans-serif";
  gBrass.textAlign = "left";
  gBrass.textBaseline = "middle";
  // Recessed etched bevel highlight + deep dark stamped lettering
  gBrass.fillStyle = "rgba(255,248,206,0.58)";
  gBrass.fillText("WOOD & BURN", 109, 69);
  gBrass.fillStyle = "#190f04";
  gBrass.fillText("WOOD & BURN", 108, 67);

  // 5. High-Contrast Wind-Sculpted Alpine Snow Sastrugi + True Tangent-Space Normal Map (512x512 crisp wind ridges!)
  const sw = 512;
  const cSnow = makeCanvas(sw, sw);
  const gSnow = cSnow.getContext("2d");
  const cSnowB = makeCanvas(sw, sw);
  const gSnowB = cSnowB.getContext("2d");
  const cSnowN = makeCanvas(sw, sw);
  const gSnowN = cSnowN.getContext("2d");
  const sImg = gSnow.createImageData(sw, sw);
  const sbImg = gSnowB.createImageData(sw, sw);
  const snImg = gSnowN.createImageData(sw, sw);
  const sHeight = new Float32Array(sw * sw);
  const nS1 = makeTileNoise(5, 4401);
  const nS2 = makeTileNoise(12, 4402);
  const nS3 = makeTileNoise(28, 4403);
  const nS4 = makeTileNoise(64, 4404);
  const rngS = mulberry32(4409);
  for (let y = 0; y < sw; y++) {
    const v = y / sw;
    for (let x = 0; x < sw; x++) {
      const u = x / sw;
      // Asymmetric wind-scoured sastrugi ripples + micro-crust sparkle grain
      const macroRaw =
        0.52 * nS1(u * 1.0 + v * 0.25, v * 2.0) +
        0.28 * nS2(u * 1.0 + v * 0.20, v * 2.0) +
        0.13 * nS3(u, v) +
        0.07 * nS4(u, v);
      // Sharpen windward drift lip without stair-stepping
      const flute = Math.sin((v * 4.0 + u * 1.0 + macroRaw * 1.15) * twoPi) * 0.14;
      const ridge = Math.pow(Math.max(0, Math.min(1, macroRaw + flute)), 1.25);
      const grain = (rngS() - 0.5) * 0.075;
      const h = Math.max(0, Math.min(1, ridge + grain));
      sHeight[y * sw + x] = h;
      const idx = (y * sw + x) * 4;
      sImg.data[idx] = Math.round(212 + h * 38);
      sImg.data[idx + 1] = Math.round(224 + h * 29);
      sImg.data[idx + 2] = Math.round(240 + h * 15);
      sImg.data[idx + 3] = 255;

      const bv = Math.round(Math.max(0, Math.min(255, 64 + h * 130 + grain * 160)));
      sbImg.data[idx] = bv;
      sbImg.data[idx + 1] = bv;
      sbImg.data[idx + 2] = bv;
      sbImg.data[idx + 3] = 255;
    }
  }
  const nStrength = 2.6;
  for (let y = 0; y < sw; y++) {
    const ym = (y - 1 + sw) % sw;
    const yp = (y + 1) % sw;
    for (let x = 0; x < sw; x++) {
      const xm = (x - 1 + sw) % sw;
      const xp = (x + 1) % sw;
      const dx = (sHeight[y * sw + xp] - sHeight[y * sw + xm]) * nStrength;
      const dy = (sHeight[yp * sw + x] - sHeight[ym * sw + x]) * nStrength;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * sw + x) * 4;
      snImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      snImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      snImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      snImg.data[idx + 3] = 255;
    }
  }
  gSnow.putImageData(sImg, 0, 0);
  gSnowB.putImageData(sbImg, 0, 0);
  gSnowN.putImageData(snImg, 0, 0);

  // 5B. High-Frequency Close-Range Granular Snow Crust Detail Normal (512x512 seamless for 0..6.5m crisp foreground micro-relief!)
  const dsw = 512;
  const cSnowDetN = makeCanvas(dsw, dsw);
  const gSnowDetN = cSnowDetN.getContext("2d");
  const sdImg = gSnowDetN.createImageData(dsw, dsw);
  const sdH = new Float32Array(dsw * dsw);
  const nSD1 = makeTileNoise(22, 4511);
  const nSD2 = makeTileNoise(54, 4512);
  const nSD3 = makeTileNoise(112, 4513);
  const rngSD = mulberry32(4519);
  for (let y = 0; y < dsw; y++) {
    const v = y / dsw;
    for (let x = 0; x < dsw; x++) {
      const u = x / dsw;
      const windMicro = 0.45 * nSD1(u + v * 0.15, v * 2.0) + 0.35 * nSD2(u, v) + 0.20 * nSD3(u, v);
      const crystal = (rngSD() - 0.5) * 0.18;
      sdH[y * dsw + x] = windMicro + crystal;
    }
  }
  const sdStr = 3.1;
  for (let y = 0; y < dsw; y++) {
    const ym = (y - 1 + dsw) % dsw;
    const yp = (y + 1) % dsw;
    for (let x = 0; x < dsw; x++) {
      const xm = (x - 1 + dsw) % dsw;
      const xp = (x + 1) % dsw;
      const dx = (sdH[y * dsw + xp] - sdH[y * dsw + xm]) * sdStr;
      const dy = (sdH[yp * dsw + x] - sdH[ym * dsw + x]) * sdStr;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * dsw + x) * 4;
      sdImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      sdImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      sdImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      sdImg.data[idx + 3] = 255;
    }
  }
  gSnowDetN.putImageData(sdImg, 0, 0);

  // 6. Fine-Weave 1024x1024 Nordic Kilim Wool Expedition Rug (ZERO dev-checkerboard! Organic slubbed wool + woven kilim end bands!)
  const rw = 1024;
  const cRug = makeCanvas(rw, rw);
  const gRug = cRug.getContext("2d");
  const cRugB = makeCanvas(rw, rw);
  const gRugB = cRugB.getContext("2d");
  const rImg = gRug.createImageData(rw, rw);
  const rbImg = gRugB.createImageData(rw, rw);
  const nRug1 = makeTileNoise(10, 7713);
  const nRug2 = makeTileNoise(28, 7714);
  const rngR = mulberry32(7711);
  // Smooth low-aliasing organic wool slub noise (eliminates perspective corduroy moire banding!)
  const nRugSlubA = makeTileNoise(48, 7713);
  const nRugSlubB = makeTileNoise(96, 7714);
  const rowSlub = new Float32Array(rw);
  for (let y = 0; y < rw; y++) {
    rowSlub[y] = (rngR() - 0.5) * 4.5;
  }
  const colWarp = new Float32Array(rw);
  for (let x = 0; x < rw; x++) {
    colWarp[x] = (rngR() - 0.5) * 3.0;
  }
  for (let y = 0; y < rw; y++) {
    const v = y / rw;
    const distEnd = Math.min(v, 1.0 - v);
    const rSlub = rowSlub[y];
    const inEdgeBind = distEnd < 0.022;
    const inRustBand = distEnd >= 0.052 && distEnd <= 0.118;
    const inCreamTrimA = (distEnd >= 0.036 && distEnd < 0.048) || (distEnd > 0.124 && distEnd <= 0.138);
    const inDarkPinstripe = (distEnd >= 0.148 && distEnd <= 0.160) || (distEnd >= 0.172 && distEnd <= 0.180);
    const inCenterAccent = Math.abs(v - 0.5) < 0.016;
    const inCenterHairline = Math.abs(Math.abs(v - 0.5) - 0.030) < 0.005;
    for (let x = 0; x < rw; x++) {
      const u = x / rw;
      const distSide = Math.min(u, 1.0 - u);
      const inSideBind = distSide < 0.020;

      // Plush woven wool herringbone-twill (lower aliasing frequency + wool pile noise -> ZERO perspective moire!)
      const mottle = (nRug1(u, v) - 0.5) * 7.5 + (nRug2(u * 2.0, v * 2.0) - 0.5) * 5.0;
      const chevY = Math.abs(((v * 34.0) % 1.0) - 0.5) * 2.0;
      const herring = Math.sin((u * 66.0 + chevY * 1.8) * twoPi) * 3.4;
      const yarnCross = Math.cos((v * 72.0) * twoPi) * 1.4;
      const fiber = (nRugSlubA(u, v) - 0.5) * 9.0 + (nRugSlubB(u, v) - 0.5) * 7.5 + colWarp[x] + herring + yarnCross;
      const speckle = (rngR() - 0.5) * 5.5;

      // Subtle warm mottled charcoal-taupe field wool
      let r = 92 + mottle * 0.95 + rSlub * 0.75 + fiber + speckle;
      let g = 84 + mottle * 0.88 + rSlub * 0.70 + fiber * 0.9 + speckle;
      let b = 75 + mottle * 0.78 + rSlub * 0.62 + fiber * 0.8 + speckle;

      // Subtle center-aisle foot-traffic wear warmth
      const aisleWear = Math.exp(-Math.pow((u - 0.5) * 3.8, 2)) * 7.5;
      r += aisleWear;
      g += aisleWear * 0.92;
      b += aisleWear * 0.80;

      if (inEdgeBind || inSideBind) {
        // Whip-stitched dark espresso wool binding edge
        const stitch = Math.sin((inEdgeBind ? x : y) * 0.45) * 7.0;
        r = 52 + stitch + speckle * 0.6;
        g = 46 + stitch * 0.9 + speckle * 0.6;
        b = 41 + stitch * 0.8 + speckle * 0.6;
      } else if (inRustBand) {
        // Deep Nordic crimson-terracotta band with fine woven cream chevron/lozenge motif!
        r = 128 + mottle * 0.7 + rSlub * 0.6 + fiber + speckle;
        g = 56 + mottle * 0.45 + rSlub * 0.4 + fiber * 0.7 + speckle * 0.8;
        b = 42 + mottle * 0.35 + rSlub * 0.35 + fiber * 0.6 + speckle * 0.7;
        const bandT = (distEnd - 0.052) / (0.118 - 0.052);
        const triX = Math.abs(((u * 16.0) % 1.0) - 0.5) * 2.0;
        const lozenge = Math.abs(bandT - 0.5) * 2.0 + triX * 0.92;
        if (lozenge > 0.72 && lozenge < 0.92) {
          // Cream kilim diamond outline
          r = 186 + rSlub * 0.6 + fiber + speckle;
          g = 172 + rSlub * 0.55 + fiber + speckle;
          b = 148 + rSlub * 0.5 + fiber + speckle;
        } else if (lozenge < 0.32) {
          // Charcoal kilim diamond core
          r = 58 + fiber + speckle * 0.7;
          g = 54 + fiber + speckle * 0.7;
          b = 50 + fiber + speckle * 0.7;
        }
      } else if (inCreamTrimA || inCenterHairline) {
        r = 178 + mottle * 0.6 + rSlub * 0.6 + fiber + speckle;
        g = 165 + mottle * 0.55 + rSlub * 0.55 + fiber + speckle;
        b = 144 + mottle * 0.5 + rSlub * 0.5 + fiber + speckle;
      } else if (inDarkPinstripe || inCenterAccent) {
        r = 56 + mottle * 0.5 + fiber + speckle * 0.7;
        g = 52 + mottle * 0.5 + fiber + speckle * 0.7;
        b = 48 + mottle * 0.45 + fiber + speckle * 0.7;
      }

      // Soft contact vignette near perimeter so rug grounds organically into dark tent floor
      const edgeAO = Math.min(1.0, distEnd / 0.045) * Math.min(1.0, distSide / 0.040);
      const aoMul = 0.78 + 0.22 * edgeAO;

      const idx = (y * rw + x) * 4;
      rImg.data[idx] = Math.max(24, Math.min(220, Math.round(r * aoMul)));
      rImg.data[idx + 1] = Math.max(22, Math.min(208, Math.round(g * aoMul)));
      rImg.data[idx + 2] = Math.max(20, Math.min(192, Math.round(b * aoMul)));
      rImg.data[idx + 3] = 255;

      const bv = Math.max(28, Math.min(232, Math.round(128 + fiber * 4.5 + rSlub * 2.2 + speckle * 1.4)));
      rbImg.data[idx] = bv;
      rbImg.data[idx + 1] = bv;
      rbImg.data[idx + 2] = bv;
      rbImg.data[idx + 3] = 255;
    }
  }
  gRug.putImageData(rImg, 0, 0);
  gRugB.putImageData(rbImg, 0, 0);

  // 7. Weathered Matte-Charcoal Polymer with Subtle Frost Edge-Dusting (Air Pump Housing + Bump) & Live 7.0 PSI LCD!
  const cPump = makeCanvas(256, 256);
  const gPump = cPump.getContext("2d");
  const cPumpB = makeCanvas(256, 256);
  const gPumpB = cPumpB.getContext("2d");
  const pImg = gPump.createImageData(256, 256);
  const pbImg = gPumpB.createImageData(256, 256);
  const nPump = makeTileNoise(12, 5509);
  const rngP = mulberry32(5501);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = (rngP() - 0.5) * 18;
      const mottle = (nPump(x / 256, y / 256) - 0.5) * 18;
      const frost = Math.max(0, nPump(x / 256 + 0.3, y / 256 - 0.2) - 0.72) * 85;
      const idx = (y * 256 + x) * 4;
      pImg.data[idx] = Math.min(235, Math.round(52 + mottle * 0.55 + n * 0.45 + frost));
      pImg.data[idx + 1] = Math.min(242, Math.round(58 + mottle * 0.55 + n * 0.45 + frost * 1.05));
      pImg.data[idx + 2] = Math.min(250, Math.round(66 + mottle * 0.55 + n * 0.45 + frost * 1.12));
      pImg.data[idx + 3] = 255;
      const bv = Math.max(20, Math.min(240, Math.round(128 + n * 3.1 + mottle * 1.4)));
      pbImg.data[idx] = bv;
      pbImg.data[idx + 1] = bv;
      pbImg.data[idx + 2] = bv;
      pbImg.data[idx + 3] = 255;
    }
  }
  gPump.putImageData(pImg, 0, 0);
  gPumpB.putImageData(pbImg, 0, 0);

  const cLcd = makeCanvas(256, 160);
  const gLcd = cLcd.getContext("2d");
  const drawPumpLcd = (psi) => {
    const val = Math.max(0, Math.min(7.0, Number(psi) || 0));
    const frac = val / 7.0;
    gLcd.fillStyle = "#0e1b23";
    gLcd.fillRect(0, 0, 256, 160);
    gLcd.strokeStyle = "#3c5a6c";
    gLcd.lineWidth = 6;
    gLcd.strokeRect(5, 5, 246, 150);
    gLcd.fillStyle = frac >= 0.99 ? "#74f2be" : "#76e0ff";
    gLcd.font = "900 54px 'Consolas', 'Courier New', monospace";
    gLcd.textAlign = "center";
    gLcd.textBaseline = "middle";
    gLcd.fillText(val.toFixed(1), 100, 68);
    gLcd.font = "700 25px 'Segoe UI', sans-serif";
    gLcd.fillStyle = "#c8f2ff";
    gLcd.fillText("PSI", 196, 72);
    // Progress track & live bar
    gLcd.fillStyle = "#1c313d";
    gLcd.fillRect(26, 114, 204, 16);
    gLcd.fillStyle = frac >= 0.99 ? "#48d888" : frac > 0.45 ? "#4eb8e8" : "#e8a848";
    gLcd.fillRect(28, 116, Math.round(200 * frac), 12);
    gLcd.font = "700 13px 'Consolas', monospace";
    gLcd.fillStyle = "#90bcd0";
    gLcd.fillText(frac >= 0.99 ? "TARGET 7.0 OK" : "PUMPING", 128, 142);
  };
  drawPumpLcd(7.0);
  const pumpLcdTex = toTex(cLcd, 1, 1, true);
  // Disable runtime mipmap generation on live-updating LCD canvas texture (zero mid-inflation GPU stalls!)
  pumpLcdTex.generateMipmaps = false;
  pumpLcdTex.minFilter = THREE.LinearFilter;
  let lastLcdStep = 70;
  const updatePumpLcd = (psi) => {
    const clamped = Math.max(0, Math.min(7.0, Number(psi) || 0));
    // Snap to 0.5 PSI steps while inflating (exact 0.0 and 7.0 endpoints) -> 5x fewer mid-gameplay texImage2D stalls!
    const step = clamped >= 6.95 ? 70 : clamped <= 0.05 ? 0 : Math.round(clamped * 2) * 5;
    if (step === lastLcdStep) return;
    lastLcdStep = step;
    drawPumpLcd(step / 10);
    pumpLcdTex.needsUpdate = true;
  };

  // 8. Seasoned Pebbly Cast Iron (Raised mid-charcoal albedo so hanging skillets catch warm firelight rims!)
  const cIron = makeCanvas(256, 256);
  const gIron = cIron.getContext("2d");
  const cIronB = makeCanvas(256, 256);
  const gIronB = cIronB.getContext("2d");
  const iImg = gIron.createImageData(256, 256);
  const ibImg = gIronB.createImageData(256, 256);
  const rngI = mulberry32(6101);
  for (let i = 0; i < 256 * 256; i++) {
    const n = (rngI() - 0.5) * 26;
    const idx = i * 4;
    iImg.data[idx] = Math.round(62 + n * 0.45);
    iImg.data[idx + 1] = Math.round(64 + n * 0.45);
    iImg.data[idx + 2] = Math.round(70 + n * 0.45);
    iImg.data[idx + 3] = 255;
    const bv = Math.round(128 + n * 3.4);
    ibImg.data[idx] = bv;
    ibImg.data[idx + 1] = bv;
    ibImg.data[idx + 2] = bv;
    ibImg.data[idx + 3] = 255;
  }
  gIron.putImageData(iImg, 0, 0);
  gIronB.putImageData(ibImg, 0, 0);

  // 9. Anti-Aliased Directional Fiberglass Twill Fireproof Hearth Mat (ZERO 4x4 XOR checkerboard Moire!)
  const cMat = makeCanvas(256, 256);
  const gMat = cMat.getContext("2d");
  const cMatB = makeCanvas(256, 256);
  const gMatB = cMatB.getContext("2d");
  const mImg = gMat.createImageData(256, 256);
  const mbImg = gMatB.createImageData(256, 256);
  const nMat = makeTileNoise(10, 6805);
  const rngM = mulberry32(6801);
  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const twillA = Math.sin((u * 28.0 + v * 28.0) * twoPi) * 6.5;
      const twillB = Math.cos((u * 28.0 - v * 28.0) * twoPi) * 2.8;
      const cloth = (nMat(u, v) - 0.5) * 10.0;
      const n = (rngM() - 0.5) * 6.0;
      const weave = twillA + twillB + cloth;
      const idx = (y * 256 + x) * 4;
      mImg.data[idx] = Math.max(18, Math.min(92, Math.round(44 + weave * 0.72 + n * 0.45)));
      mImg.data[idx + 1] = Math.max(18, Math.min(96, Math.round(46 + weave * 0.72 + n * 0.45)));
      mImg.data[idx + 2] = Math.max(20, Math.min(102, Math.round(50 + weave * 0.72 + n * 0.45)));
      mImg.data[idx + 3] = 255;
      const bv = Math.max(24, Math.min(232, Math.round(128 + (twillA + twillB) * 5.2 + n)));
      mbImg.data[idx] = bv;
      mbImg.data[idx + 1] = bv;
      mbImg.data[idx + 2] = bv;
      mbImg.data[idx + 3] = 255;
    }
  }
  gMat.putImageData(mImg, 0, 0);
  gMatB.putImageData(mbImg, 0, 0);

  // 10. Weathered Pale Winter Split-Birch Bark & Desaturated Ash-Ivory Heartwood (ZERO salmon-orange log ends!)
  const cBirch = makeCanvas(512, 512);
  const gBirch = cBirch.getContext("2d");
  const cBirchB = makeCanvas(512, 512);
  const gBirchB = cBirchB.getContext("2d");
  const rngBi = mulberry32(7201);
  gBirch.fillStyle = "#b8b2a6";
  gBirch.fillRect(0, 0, 512, 512);
  gBirchB.fillStyle = "#808080";
  gBirchB.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 900; i++) {
    const x = rngBi() * 512;
    const y = rngBi() * 512;
    const h = 40 + rngBi() * 140;
    const shade = rngBi() > 0.45 ? "rgba(128,118,104,0.22)" : "rgba(218,216,210,0.24)";
    gBirch.fillStyle = shade;
    gBirch.fillRect(x, y, 2 + rngBi() * 3, h);
    gBirchB.fillStyle = rngBi() > 0.5 ? "rgba(165,165,165,0.35)" : "rgba(95,95,95,0.35)";
    gBirchB.fillRect(x, y, 2, h);
  }
  // Papery white-birch bark lenticel bands along half the UV wrap
  gBirch.fillStyle = "#dcd9d0";
  gBirch.fillRect(0, 0, 220, 512);
  for (let i = 0; i < 240; i++) {
    const x = rngBi() * 205;
    const y = rngBi() * 512;
    gBirch.fillStyle = rngBi() > 0.35 ? "rgba(38,34,30,0.62)" : "rgba(115,92,68,0.42)";
    gBirch.fillRect(x, y, 10 + rngBi() * 28, 2 + rngBi() * 2);
  }

  // 11. Fine 48x18 Matte Alligator-Charred Split Birch + Tangent Normal + Explicit Glowing Ember-Fissure Mask!
  const cChar = makeCanvas(512, 512);
  const gChar = cChar.getContext("2d");
  const cCharN = makeCanvas(512, 512);
  const gCharN = cCharN.getContext("2d");
  const cCharE = makeCanvas(512, 512);
  const gCharE = cCharE.getContext("2d");
  const chImg = gChar.createImageData(512, 512);
  const chnImg = gCharN.createImageData(512, 512);
  const cheImg = gCharE.createImageData(512, 512);
  const chHeight = new Float32Array(512 * 512);
  const nCh1 = makeTileNoise(14, 8101);
  const nCh2 = makeTileNoise(44, 8102);
  const nCh3 = makeTileNoise(88, 8103);
  // Authentic longitudinal split-birch char fibers + rectangular heat-checking + flaky pale wood-ash ridges (ZERO Voronoi lava web!)
  for (let y = 0; y < 512; y++) {
    const v = y / 512;
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      const macro = nCh1(u, v);
      const micro = nCh2(u, v);
      const fine = nCh3(u, v);
      // Anisotropic longitudinal wood-grain splits (along U) crossed by subtle heat-check cracks (along V)
      const grainWarp = (macro - 0.5) * 0.08 + (micro - 0.5) * 0.025;
      const longFissure = Math.pow(Math.max(0, 1.0 - Math.abs(Math.sin((v + grainWarp) * Math.PI * 22.0)) * 2.4), 2.2);
      const crossCheck = Math.pow(Math.max(0, 1.0 - Math.abs(Math.sin((u + (macro - 0.5) * 0.04) * Math.PI * 14.0)) * 2.8), 2.6);
      const crack = Math.min(1.0, Math.max(longFissure, crossCheck * 0.78));
      const plate = 1.0 - crack;
      const woodFibers = 0.5 + 0.5 * Math.sin((v + grainWarp * 0.5) * Math.PI * 96.0 + fine * 2.2);
      // Powdery velvety pale-grey birch wood ash dusted organically along raised charred ridges & corners
      const ashPocket = Math.max(0, (macro * 0.65 + micro * 0.35) - 0.52) / 0.48;
      const ashEdge = Math.max(0, Math.min(1, longFissure * 1.8)) * (1.0 - longFissure) * 2.4;
      const ashDust = Math.min(1.0, ashPocket * 0.78 + ashEdge * 0.45) * (0.65 + 0.35 * fine);
      const lum = Math.max(7, Math.min(148, Math.round(9 + plate * (10 + woodFibers * 5) + fine * 3 + ashDust * 110)));
      const idx = (y * 512 + x) * 4;
      chImg.data[idx] = lum;
      chImg.data[idx + 1] = Math.round(lum * 0.98);
      chImg.data[idx + 2] = Math.round(lum * 0.97);
      chImg.data[idx + 3] = 255;
      // Sparse deep-fissure incandescent ember veins (modulated by macro burning pockets so top bark stays matte black-char & ash!)
      const hotPocket = Math.max(0, nCh1(u + 0.31, v + 0.57) - 0.36) / 0.64;
      const eMask = Math.round(Math.pow(crack, 1.85) * (0.25 + 0.75 * hotPocket) * (0.60 + 0.40 * micro) * 255);
      cheImg.data[idx] = eMask;
      cheImg.data[idx + 1] = eMask;
      cheImg.data[idx + 2] = eMask;
      cheImg.data[idx + 3] = 255;
      chHeight[y * 512 + x] = plate * 0.56 + woodFibers * 0.14 + micro * 0.16 - crack * 0.42;
    }
  }
  const chStr = 1.8;
  for (let y = 0; y < 512; y++) {
    const ym = (y - 1 + 512) % 512;
    const yp = (y + 1) % 512;
    for (let x = 0; x < 512; x++) {
      const xm = (x - 1 + 512) % 512;
      const xp = (x + 1) % 512;
      const dx = (chHeight[y * 512 + xp] - chHeight[y * 512 + xm]) * chStr;
      const dy = (chHeight[yp * 512 + x] - chHeight[ym * 512 + x]) * chStr;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * 512 + x) * 4;
      chnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      chnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      chnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      chnImg.data[idx + 3] = 255;
    }
  }
  gChar.putImageData(chImg, 0, 0);
  gCharN.putImageData(chnImg, 0, 0);
  gCharE.putImageData(cheImg, 0, 0);

  // 12. Soft Heather Oatmeal / Stone-Grey Wool Knit + Bump (Folded Blankets & Sculpted Walking Dog Sweater!)
  const cWool = makeCanvas(256, 256);
  const gWool = cWool.getContext("2d");
  const cWoolB = makeCanvas(256, 256);
  const gWoolB = cWoolB.getContext("2d");
  const wImg = gWool.createImageData(256, 256);
  const wbImg = gWoolB.createImageData(256, 256);
  const rngW = mulberry32(8401);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const rib = Math.sin((x / 256) * Math.PI * 36) * 14;
      const stitch = Math.sin(((y + (x & 3)) / 256) * Math.PI * 64) * 6;
      const fleck = (rngW() - 0.5) * 16;
      const idx = (y * 256 + x) * 4;
      wImg.data[idx] = Math.max(76, Math.min(224, Math.round(166 + rib + stitch + fleck)));
      wImg.data[idx + 1] = Math.max(72, Math.min(216, Math.round(156 + rib * 0.92 + stitch + fleck)));
      wImg.data[idx + 2] = Math.max(66, Math.min(204, Math.round(142 + rib * 0.86 + stitch + fleck)));
      wImg.data[idx + 3] = 255;
      const bv = Math.max(24, Math.min(234, Math.round(128 + rib * 4.2 + stitch * 3.8 + fleck * 1.4)));
      wbImg.data[idx] = bv;
      wbImg.data[idx + 1] = bv;
      wbImg.data[idx + 2] = bv;
      wbImg.data[idx + 3] = 255;
    }
  }
  gWool.putImageData(wImg, 0, 0);
  gWoolB.putImageData(wbImg, 0, 0);

  // 13. 1024x1024 Fine Brushed/Scratched Anodized Aluminum Shovel Blade + Tangent Normal Map (ZERO coarse bars!)
  const shvW = 1024;
  const cShov = makeCanvas(shvW, shvW);
  const gShov = cShov.getContext("2d");
  const cShovN = makeCanvas(shvW, shvW);
  const gShovN = cShovN.getContext("2d");
  const rngSh = mulberry32(8901);
  gShov.fillStyle = "#3c4652";
  gShov.fillRect(0, 0, shvW, shvW);
  const shH = new Float32Array(shvW * shvW);
  const nSh1 = makeTileNoise(24, 8902);
  for (let y = 0; y < shvW; y++) {
    const v = y / shvW;
    for (let x = 0; x < shvW; x++) {
      const u = x / shvW;
      shH[y * shvW + x] = 0.5 + (nSh1(u, v) - 0.5) * 0.14;
    }
  }
  for (let i = 0; i < 2400; i++) {
    const sx = rngSh() * shvW;
    const sy = rngSh() * shvW;
    const len = 14 + rngSh() * 88;
    const bright = rngSh() > 0.36;
    gShov.fillStyle = bright ? "rgba(206,220,238,0.11)" : "rgba(18,22,28,0.12)";
    gShov.fillRect(sx, sy, 1, len);
    const ix = Math.floor(sx) % shvW;
    const iy0 = Math.floor(sy);
    const iy1 = Math.min(shvW - 1, iy0 + Math.floor(len));
    const dv = bright ? 0.08 : -0.07;
    for (let yy = iy0; yy < iy1; yy++) shH[yy * shvW + ix] += dv;
  }
  const shnImg = gShovN.createImageData(shvW, shvW);
  for (let y = 0; y < shvW; y++) {
    const ym = (y - 1 + shvW) % shvW;
    const yp = (y + 1) % shvW;
    for (let x = 0; x < shvW; x++) {
      const xm = (x - 1 + shvW) % shvW;
      const xp = (x + 1) % shvW;
      const dx = (shH[y * shvW + xp] - shH[y * shvW + xm]) * 2.8;
      const dy = (shH[yp * shvW + x] - shH[ym * shvW + x]) * 2.8;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * shvW + x) * 4;
      shnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      shnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      shnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      shnImg.data[idx + 3] = 255;
    }
  }
  gShovN.putImageData(shnImg, 0, 0);

  // 13B. Weathered Dark PVC-Tarpaulin Expedition Bathtub Tent Floor + Tangent Crease Normal Map!
  const fw = 512;
  const cTFlr = makeCanvas(fw, fw);
  const gTFlr = cTFlr.getContext("2d");
  const cTFlrN = makeCanvas(fw, fw);
  const gTFlrN = cTFlrN.getContext("2d");
  const tfImg = gTFlr.createImageData(fw, fw);
  const tfnImg = gTFlrN.createImageData(fw, fw);
  const tfH = new Float32Array(fw * fw);
  const nTF1 = makeTileNoise(8, 9201);
  const nTF2 = makeTileNoise(28, 9202);
  const rngTF = mulberry32(9203);
  for (let y = 0; y < fw; y++) {
    const v = y / fw;
    for (let x = 0; x < fw; x++) {
      const u = x / fw;
      const fold =
        Math.sin((u * 3 + v * 2) * twoPi + nTF1(u, v) * 3.2) * 0.36 +
        Math.cos((u * 5 - v * 4) * twoPi + nTF1(u + 0.4, v + 0.2) * 2.4) * 0.16;
      const scuff = (nTF2(u, v) - 0.5) * 0.34;
      const weave = ((x & 3) === 0 || (y & 3) === 0 ? -0.06 : 0.03) + (rngTF() - 0.5) * 0.05;
      const hVal = 0.5 + fold + scuff + weave;
      tfH[y * fw + x] = hVal;
      const idx = (y * fw + x) * 4;
      const base = 38 + scuff * 26 + fold * 14 + weave * 20;
      tfImg.data[idx] = Math.max(18, Math.min(78, Math.round(base * 0.96)));
      tfImg.data[idx + 1] = Math.max(20, Math.min(82, Math.round(base * 1.02)));
      tfImg.data[idx + 2] = Math.max(16, Math.min(72, Math.round(base * 0.88)));
      tfImg.data[idx + 3] = 255;
    }
  }
  for (let y = 0; y < fw; y++) {
    const ym = (y - 1 + fw) % fw;
    const yp = (y + 1) % fw;
    for (let x = 0; x < fw; x++) {
      const xm = (x - 1 + fw) % fw;
      const xp = (x + 1) % fw;
      const dx = (tfH[y * fw + xp] - tfH[y * fw + xm]) * 5.2;
      const dy = (tfH[yp * fw + x] - tfH[ym * fw + x]) * 5.2;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * fw + x) * 4;
      tfnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      tfnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      tfnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      tfnImg.data[idx + 3] = 255;
    }
  }
  gTFlr.putImageData(tfImg, 0, 0);
  gTFlrN.putImageData(tfnImg, 0, 0);

  // 13C. Scratched Anisotropic Brushed Stainless Steel Roughness Map for Continuous IGT Table Plates (kills mirror white hotspot!)
  const cIgtR = makeCanvas(512, 512);
  const gIgtR = cIgtR.getContext("2d");
  const rngIR = mulberry32(9255);
  gIgtR.fillStyle = "#7a7a7a";
  gIgtR.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3200; i++) {
    const shade = 74 + Math.floor(rngIR() * 124);
    gIgtR.fillStyle = `rgba(${shade},${shade},${shade},0.34)`;
    gIgtR.fillRect(rngIR() * 512, rngIR() * 512, 32 + rngIR() * 190, 1 + Math.floor(rngIR() * 2));
  }
  // Fine cookware camp-use micro-scratches across table surface
  gIgtR.strokeStyle = "rgba(188,188,188,0.22)";
  gIgtR.lineWidth = 1;
  for (let s = 0; s < 95; s++) {
    const sx = rngIR() * 512;
    const sy = rngIR() * 512;
    const ang = (rngIR() - 0.5) * 0.9;
    const len = 18 + rngIR() * 68;
    gIgtR.beginPath();
    gIgtR.moveTo(sx, sy);
    gIgtR.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    gIgtR.stroke();
  }

  // 13D. Stippled Matte Vulcanized Charcoal Rubber Grip Map & Bump (for Snow Shovel D-Handle!)
  const cGrip = makeCanvas(256, 256);
  const gGrip = cGrip.getContext("2d");
  const cGripB = makeCanvas(256, 256);
  const gGripB = cGripB.getContext("2d");
  const grImg = gGrip.createImageData(256, 256);
  const grbImg = gGripB.createImageData(256, 256);
  const nGrp = makeTileNoise(36, 9311);
  const rngGrp = mulberry32(9312);
  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const peb = (nGrp(u, v) - 0.5) * 28.0 + (rngGrp() - 0.5) * 18.0;
      const rib = Math.sin(v * Math.PI * 32.0) * 6.0;
      const idx = (y * 256 + x) * 4;
      grImg.data[idx] = Math.max(16, Math.min(72, Math.round(32 + peb * 0.45 + rib * 0.4)));
      grImg.data[idx + 1] = Math.max(18, Math.min(76, Math.round(35 + peb * 0.45 + rib * 0.4)));
      grImg.data[idx + 2] = Math.max(20, Math.min(82, Math.round(40 + peb * 0.45 + rib * 0.4)));
      grImg.data[idx + 3] = 255;
      const bv = Math.max(20, Math.min(238, Math.round(128 + peb * 2.8 + rib * 3.0)));
      grbImg.data[idx] = bv;
      grbImg.data[idx + 1] = bv;
      grbImg.data[idx + 2] = bv;
      grbImg.data[idx + 3] = 255;
    }
  }
  gGrip.putImageData(grImg, 0, 0);
  gGripB.putImageData(grbImg, 0, 0);

  // 14B. Optical Soft-Bokeh Circular/Elliptical Snow Puff Sprite (ZERO clipart 5-pointed star/asterisk arms!)
  const cFlake = makeCanvas(128, 128);
  const gFlake = cFlake.getContext("2d");
  const flImg = gFlake.createImageData(128, 128);
  const nFlk = makeTileNoise(6, 9405);
  for (let y = 0; y < 128; y++) {
    const ny = (y / 127) * 2 - 1;
    for (let x = 0; x < 128; x++) {
      const nx = (x / 127) * 2 - 1;
      const r = Math.hypot(nx * 1.04, ny * 0.96);
      const n = nFlk(x / 128, y / 128);
      const gauss = Math.exp(-r * r * 4.6) * Math.max(0, 1.0 - r * 1.06);
      const bokeh = Math.max(0, 1.0 - Math.pow(r / (0.84 + 0.08 * (n - 0.5)), 2.2)) * 0.36;
      const a = Math.min(1, (gauss * 0.88 + bokeh) * (0.90 + 0.10 * n));
      const idx = (y * 128 + x) * 4;
      flImg.data[idx] = 248;
      flImg.data[idx + 1] = 251;
      flImg.data[idx + 2] = 255;
      flImg.data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  gFlake.putImageData(flImg, 0, 0);

  const cPel = makeCanvas(256, 256);
  const gPel = cPel.getContext("2d");
  const rngPe = mulberry32(9101);
  gPel.fillStyle = "#484f38";
  gPel.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 650; i++) {
    gPel.fillStyle = rngPe() > 0.5 ? "rgba(96,104,78,0.12)" : "rgba(26,30,20,0.12)";
    gPel.fillRect(rngPe() * 256, rngPe() * 256, 4 + rngPe() * 14, 3 + rngPe() * 10);
  }

  // 14. Soft Radial Snow/Smoke Particle Sprite & Hot Ember Spark Sprite
  const cPart = makeCanvas(128, 128);
  const gPart = cPart.getContext("2d");
  const pg = gPart.createRadialGradient(64, 64, 3, 64, 64, 60);
  pg.addColorStop(0, "rgba(255,255,255,0.92)");
  pg.addColorStop(0.45, "rgba(242,248,255,0.42)");
  pg.addColorStop(1, "rgba(240,246,255,0.0)");
  gPart.fillStyle = pg;
  gPart.fillRect(0, 0, 128, 128);

  const cSpark = makeCanvas(128, 128);
  const gSpark = cSpark.getContext("2d");
  const sg = gSpark.createRadialGradient(64, 64, 2, 64, 64, 54);
  sg.addColorStop(0, "rgba(255,250,210,1.0)");
  sg.addColorStop(0.28, "rgba(255,145,30,0.85)");
  sg.addColorStop(0.62, "rgba(220,45,5,0.25)");
  sg.addColorStop(1, "rgba(180,20,0,0.0)");
  gSpark.fillStyle = sg;
  gSpark.fillRect(0, 0, 128, 128);

  // 15. Painterly Billowing Volumetric Cloud/Smoke/Steam Puff Sprite (camera-facing sprites -> ZERO flat crossed planes!)
  const cPuff = makeCanvas(256, 256);
  const gPuff = cPuff.getContext("2d");
  const pufImg = gPuff.createImageData(256, 256);
  const nP1 = makeTileNoise(5, 9911);
  const nP2 = makeTileNoise(11, 9912);
  for (let y = 0; y < 256; y++) {
    const ny = (y / 255) * 2 - 1;
    for (let x = 0; x < 256; x++) {
      const nx = (x / 255) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const u = x / 256;
      const v = y / 256;
      const f = 0.62 * nP1(u, v) + 0.38 * nP2(u, v);
      const radMask = Math.max(0, 1 - r / (0.82 + 0.24 * (f - 0.5)));
      const a = Math.pow(radMask, 1.45) * (0.62 + 0.38 * f);
      // Soft top-lit moonlight cloud shading (brighter crown, gentle shadowed underside)
      const lit = Math.max(0, Math.min(1, 0.72 - ny * 0.22 + (f - 0.5) * 0.26));
      const idx = (y * 256 + x) * 4;
      pufImg.data[idx] = Math.round(200 + lit * 55);
      pufImg.data[idx + 1] = Math.round(212 + lit * 43);
      pufImg.data[idx + 2] = Math.round(228 + lit * 27);
      pufImg.data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  gPuff.putImageData(pufImg, 0, 0);

  // 16. Delicate Wispy Curled Ramen Steam Filament Sprite (replaces chunky grey cloud-puff stack over ramen!)
  const cWisp = makeCanvas(128, 256);
  const gWisp = cWisp.getContext("2d");
  const wiImg = gWisp.createImageData(128, 256);
  const nW1 = makeTileNoise(4, 9951);
  const nW2 = makeTileNoise(9, 9952);
  for (let y = 0; y < 256; y++) {
    const v = y / 255;
    const vertEnv = Math.sin(v * Math.PI) * Math.pow(1.0 - v * 0.65, 0.8);
    const sway = Math.sin(v * Math.PI * 3.0) * 0.24;
    for (let x = 0; x < 128; x++) {
      const nx = (x / 127) * 2 - 1 - sway;
      const u = x / 128;
      const f = 0.60 * nW1(u, v) + 0.40 * nW2(u * 2.0, v * 2.0);
      const ribA = Math.exp(-Math.pow((nx - (f - 0.5) * 0.55) / (0.26 + v * 0.24), 2));
      const ribB = Math.exp(-Math.pow((nx + 0.28 - (f - 0.5) * 0.45) / (0.18 + v * 0.18), 2)) * 0.65;
      const a = Math.min(1, (ribA + ribB) * vertEnv * (0.45 + 0.65 * f));
      const idx = (y * 128 + x) * 4;
      wiImg.data[idx] = 255;
      wiImg.data[idx + 1] = 248;
      wiImg.data[idx + 2] = 236;
      wiImg.data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  gWisp.putImageData(wiImg, 0, 0);

  // 16B. Multi-Lobe Curl-Noise Chimney Smoke Wisp Sprite (organic wispy smoke ribbons — ZERO circular snowballs!)
  const cSmoke = makeCanvas(256, 256);
  const gSmoke = cSmoke.getContext("2d");
  const smImg = gSmoke.createImageData(256, 256);
  const nSm1 = makeTileNoise(5, 9971);
  const nSm2 = makeTileNoise(11, 9972);
  const nSm3 = makeTileNoise(23, 9973);
  for (let y = 0; y < 256; y++) {
    const ny = (y / 255) * 2 - 1;
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const nx = (x / 255) * 2 - 1;
      const u = x / 256;
      const curlX = (nSm1(u, v) - 0.5) * 0.48 + (nSm2(u * 2, v * 2) - 0.5) * 0.22;
      const curlY = (nSm1(u + 0.4, v + 0.3) - 0.5) * 0.42;
      const p1 = Math.hypot((nx + curlX) * 1.05, (ny + curlY) * 1.15);
      const p2 = Math.hypot((nx - 0.28 + curlX * 0.8) * 1.35, (ny + 0.22 + curlY) * 1.25);
      const p3 = Math.hypot((nx + 0.26 + curlX * 0.9) * 1.45, (ny - 0.24 + curlY) * 1.30);
      const lobe = Math.max(0, 1 - p1 * 1.12) * 0.68 + Math.max(0, 1 - p2 * 1.24) * 0.44 + Math.max(0, 1 - p3 * 1.32) * 0.38;
      const f = 0.55 * nSm2(u + curlX * 0.4, v + curlY * 0.4) + 0.45 * nSm3(u, v);
      const edgeSoft = Math.max(0, 1.0 - Math.pow(Math.hypot(nx, ny), 2.1));
      const a = Math.min(1, Math.pow(Math.min(1, lobe), 1.80) * edgeSoft * (0.42 + 0.68 * f));
      const lit = Math.max(0, Math.min(1, 0.72 - ny * 0.24 + (f - 0.5) * 0.28));
      const idx = (y * 256 + x) * 4;
      smImg.data[idx] = Math.round(196 + lit * 56);
      smImg.data[idx + 1] = Math.round(210 + lit * 44);
      smImg.data[idx + 2] = Math.round(226 + lit * 28);
      smImg.data[idx + 3] = Math.round(a * 255);
    }
  }
  gSmoke.putImageData(smImg, 0, 0);

  // 17. Smooth Isotropic GORE-TEX Micro-Ripstop Shell Normal & Pebble-Grain Oiled Leather Normal (ZERO corduroy sleeve pinstripes!)
  const gw = 256;
  const cGlvFab = makeCanvas(gw, gw);
  const gGlvFab = cGlvFab.getContext("2d");
  const gfImg = gGlvFab.createImageData(gw, gw);
  const gfH = new Float32Array(gw * gw);
  const nGF = makeTileNoise(14, 9611);
  const nGF2 = makeTileNoise(44, 9613);
  for (let y = 0; y < gw; y++) {
    const v = y / gw;
    const ripY = (y & 15) === 0 ? 0.045 : 0;
    for (let x = 0; x < gw; x++) {
      const u = x / gw;
      const ripX = (x & 15) === 0 ? 0.045 : 0;
      const weave = ((x & 1) ^ (y & 1)) ? 0.032 : -0.032;
      gfH[y * gw + x] = 0.5 + ripX + ripY + weave + (nGF(u, v) - 0.5) * 0.16 + (nGF2(u, v) - 0.5) * 0.08;
    }
  }
  for (let y = 0; y < gw; y++) {
    const ym = (y - 1 + gw) % gw;
    const yp = (y + 1) % gw;
    for (let x = 0; x < gw; x++) {
      const xm = (x - 1 + gw) % gw;
      const xp = (x + 1) % gw;
      const dx = (gfH[y * gw + xp] - gfH[y * gw + xm]) * 1.9;
      const dy = (gfH[yp * gw + x] - gfH[ym * gw + x]) * 1.9;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * gw + x) * 4;
      gfImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      gfImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      gfImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      gfImg.data[idx + 3] = 255;
    }
  }
  gGlvFab.putImageData(gfImg, 0, 0);

  const cLeatherN = makeCanvas(gw, gw);
  const gLeatherN = cLeatherN.getContext("2d");
  const lnImg = gLeatherN.createImageData(gw, gw);
  const lnH = new Float32Array(gw * gw);
  const nL1 = makeTileNoise(18, 9621);
  const nL2 = makeTileNoise(48, 9622);
  for (let y = 0; y < gw; y++) {
    const v = y / gw;
    for (let x = 0; x < gw; x++) {
      const u = x / gw;
      const crease = Math.sin((u * 3 + v * 2) * twoPi + nL1(u, v) * 2.5) * 0.18;
      const pebble = nL2(u, v) * 0.45 + nL1(u, v) * 0.35;
      lnH[y * gw + x] = pebble + crease;
    }
  }
  for (let y = 0; y < gw; y++) {
    const ym = (y - 1 + gw) % gw;
    const yp = (y + 1) % gw;
    for (let x = 0; x < gw; x++) {
      const xm = (x - 1 + gw) % gw;
      const xp = (x + 1) % gw;
      const dx = (lnH[y * gw + xp] - lnH[y * gw + xm]) * 4.0;
      const dy = (lnH[yp * gw + x] - lnH[ym * gw + x]) * 4.0;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * gw + x) * 4;
      lnImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      lnImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      lnImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      lnImg.data[idx + 3] = 255;
    }
  }
  gLeatherN.putImageData(lnImg, 0, 0);

  // 18. Quilted Expedition Down-Parka Sleeve Albedo + Stitched Baffle-Seam Normal Map (Target 01 cream-oatmeal parka with frosted cuff!)
  const pw = 512;
  const cParka = makeCanvas(pw, pw);
  const gParka = cParka.getContext("2d");
  const cParkaN = makeCanvas(pw, pw);
  const gParkaN = cParkaN.getContext("2d");
  const pkImg = gParka.createImageData(pw, pw);
  const pknImg = gParkaN.createImageData(pw, pw);
  const pkH = new Float32Array(pw * pw);
  const nPk1 = makeTileNoise(10, 9711);
  const nPk2 = makeTileNoise(36, 9712);
  const rngPk = mulberry32(9715);
  for (let y = 0; y < pw; y++) {
    const v = y / pw;
    // 5 horizontal quilted baffle stitch seams at v = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0!
    const bPhase = (v * 5.0) % 1.0;
    const distSeam = Math.min(bPhase, 1.0 - bPhase);
    const seamTuck = Math.exp(-Math.pow(distSeam / 0.048, 2));
    const pillow = Math.pow(Math.sin(bPhase * Math.PI), 0.52);
    const cuffFrost = Math.max(0, 1.0 - v / 0.16);
    for (let x = 0; x < pw; x++) {
      const u = x / pw;
      const rip = ((x & 7) === 0 || (y & 7) === 0) ? -4.0 : 1.5;
      const crease = (nPk1(u * 2.0, v * 3.0) - 0.5) * 14.0 + (nPk2(u * 2.0, v * 2.0) - 0.5) * 7.0;
      const stitchDash = distSeam < 0.012 && ((x >> 2) & 1) === 0 ? -18.0 : 0.0;
      const frostSpot = cuffFrost * Math.max(0, nPk2(u * 3.0, v * 6.0) - 0.42) * 75.0;
      const grain = (rngPk() - 0.5) * 4.0;
      const idx = (y * pw + x) * 4;
      const baseR = 204 - seamTuck * 46 + pillow * 12 + crease + rip + stitchDash + grain;
      const baseG = 197 - seamTuck * 44 + pillow * 11 + crease * 0.96 + rip + stitchDash + grain;
      const baseB = 185 - seamTuck * 40 + pillow * 10 + crease * 0.90 + rip + stitchDash + grain;
      pkImg.data[idx] = Math.max(88, Math.min(248, Math.round(baseR + frostSpot)));
      pkImg.data[idx + 1] = Math.max(85, Math.min(250, Math.round(baseG + frostSpot * 1.04)));
      pkImg.data[idx + 2] = Math.max(80, Math.min(254, Math.round(baseB + frostSpot * 1.12)));
      pkImg.data[idx + 3] = 255;
      pkH[y * pw + x] = pillow * 0.62 - seamTuck * 0.55 + (nPk1(u * 2.0, v * 3.0) - 0.5) * 0.24 + (nPk2(u * 2.0, v * 2.0) - 0.5) * 0.12 + rip * 0.008;
    }
  }
  for (let y = 0; y < pw; y++) {
    const ym = (y - 1 + pw) % pw;
    const yp = (y + 1) % pw;
    for (let x = 0; x < pw; x++) {
      const xm = (x - 1 + pw) % pw;
      const xp = (x + 1) % pw;
      const dx = (pkH[y * pw + xp] - pkH[y * pw + xm]) * 3.8;
      const dy = (pkH[yp * pw + x] - pkH[ym * pw + x]) * 3.8;
      const len = Math.hypot(-dx, -dy, 1.0);
      const idx = (y * pw + x) * 4;
      pknImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      pknImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      pknImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      pknImg.data[idx + 3] = 255;
    }
  }
  gParka.putImageData(pkImg, 0, 0);
  gParkaN.putImageData(pknImg, 0, 0);

  return {
    oliveCanvasMap: toTex(cOlive, 5.0, 5.0, true),
    oliveCanvasNormal: toTex(cOliveN, 5.0, 5.0, false),
    airBeamMap: toTex(cBeam, 1.0, 3.0, true),
    airBeamBump: toTex(cBeamB, 1.0, 3.0, false),
    airBeamNormal: toTex(cBeamN, 1.0, 3.0, false),
    brushedSteelMap: toTex(cSteel, 3.0, 3.0, true),
    brushedSteelBump: toTex(cSteelB, 3.0, 3.0, false),
    brushedSteelNormal: toTex(cSteelN, 3.0, 3.0, false),
    brushedSteelRoughness: toTex(cSteelR, 3.0, 3.0, false),
    brassPlateMap: toTex(cBrass, 1, 1, true),
    snowMap: toTex(cSnow, 22, 22, true),
    snowBump: toTex(cSnowB, 22, 22, false),
    snowNormal: toTex(cSnowN, 22, 22, false),
    snowDetailNormal: toTex(cSnowDetN, 42, 42, false),
    cozyRugMap: toTex(cRug, 1.0, 1.0, true),
    cozyRugBump: toTex(cRugB, 1.0, 1.0, false),
    pumpBodyMap: toTex(cPump, 2.0, 2.0, true),
    pumpBodyBump: toTex(cPumpB, 2.0, 2.0, false),
    pumpLcdMap: pumpLcdTex,
    updatePumpLcd,
    castIronMap: toTex(cIron, 3.0, 3.0, true),
    castIronBump: toTex(cIronB, 3.0, 3.0, false),
    hearthMatMap: toTex(cMat, 4.0, 3.0, true),
    hearthMatBump: toTex(cMatB, 4.0, 3.0, false),
    birchWoodMap: toTex(cBirch, 1.0, 1.0, true),
    birchWoodBump: toTex(cBirchB, 1.0, 1.0, false),
    charredLogMap: toTex(cChar, 1.5, 1.5, true),
    charredLogNormal: toTex(cCharN, 1.5, 1.5, false),
    charredEmberCrackMap: toTex(cCharE, 1.5, 1.5, false),
    woolBlanketMap: toTex(cWool, 2.0, 2.0, true),
    woolBlanketBump: toTex(cWoolB, 2.0, 2.0, false),
    shovelMetalMap: toTex(cShov, 2.0, 2.0, true),
    shovelMetalNormal: toTex(cShovN, 2.0, 2.0, false),
    shovelGripMap: toTex(cGrip, 2.0, 2.0, true),
    shovelGripBump: toTex(cGripB, 2.0, 2.0, false),
    tentFloorMap: toTex(cTFlr, 3.0, 4.0, true),
    tentFloorNormal: toTex(cTFlrN, 3.0, 4.0, false),
    igtRoughnessMap: toTex(cIgtR, 2.0, 2.0, false),
    pelicanCaseMap: toTex(cPel, 2.0, 2.0, true),
    gloveFabricNormal: toTex(cGlvFab, 2.5, 2.5, false),
    leatherNormal: toTex(cLeatherN, 3.0, 3.0, false),
    parkaSleeveMap: toTex(cParka, 1.0, 1.0, true),
    parkaSleeveNormal: toTex(cParkaN, 1.0, 1.0, false),
    softParticle: toTex(cPart, 1, 1, true),
    snowFlakeSprite: toTex(cFlake, 1, 1, true),
    emberSprite: toTex(cSpark, 1, 1, true),
    cloudPuff: toTex(cPuff, 1, 1, true),
    smokeWisp: toTex(cSmoke, 1, 1, true),
    steamWisp: toTex(cWisp, 1, 1, true),
  };
}
