import * as THREE from "three";

/**
 * AAA Custom GLSL Shaders (Round 8 Studio Overhaul):
 * 1. Crystal-Center Crinkled TPU Vinyl Window Shader (perimeter ice-needle frost + crisp daytime sky sheen + clear interior view at twilight!)
 * 2. True 3D Raymarched Volumetric Firebox Shader (zero intersecting fire-card edges from ANY viewing angle!)
 * 3. Smoky Quartz Wood-Stove Door Glass Shader (soot-vignetted upper corners + crisp grazing highlight!)
 * 4. 100% GPU Blizzard Snowfall (gated by uTentUp, uTitleSafeZone text clearance, refined bokeh flakes & soft wind streaks!)
 * 5. Smooth-Antialiased 3-Layer Alpine Mountain Sky Dome!
 * 6. Tent Canvas Backlit Golden Lantern Subsurface + Patchy Organic Roof Snow Dusting exposing wrinkled olive canvas!
 */

export function createTPUWindowMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFrost: { value: 0.92 },
      uInteriorGlow: { value: 0.2 },
      uWind: { value: 0.5 },
      uTwilight: { value: 0.0 },
      uMotionScale: { value: 1.0 },
      uStovePos: { value: new THREE.Vector3(1.02, 0.56, 0.56) },
      uLantern1Pos: { value: new THREE.Vector3(-0.08, 1.92, 0.72) },
      uLantern2Pos: { value: new THREE.Vector3(0.0, 1.72, -1.02) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      uniform float uMotionScale;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float flutter = sin(uTime * 7.5 + pos.y * 4.2 + pos.x * 3.1) * 0.0045 * uWind * uMotionScale;
        pos += normal * flutter;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFrost;
      uniform float uInteriorGlow;
      uniform float uTwilight;
      uniform vec3 uStovePos;
      uniform vec3 uLantern1Pos;
      uniform vec3 uLantern2Pos;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.04 + vec2(1.7, 0.9);
          a *= 0.5;
        }
        return v;
      }
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        // Corner-radiating crinkled flexible TPU vinyl tension creases (Target 02 strong daylight sky reflection + Shot 05 clear amber glow!)
        vec2 cUv = vUv - 0.5;
        float cornerPull = smoothstep(0.16, 0.74, length(cUv));
        float diagA = sin((cUv.x + cUv.y) * 16.0 + fbm(vUv * 3.8) * 3.2) * cornerPull;
        float diagB = sin((cUv.x - cUv.y) * 14.0 - fbm(vUv * 4.4 + 2.1) * 2.8) * cornerPull;
        float fBase = fbm(vUv * 2.8 + vec2(0.7, -0.4));
        float fDx = (fbm((vUv + vec2(0.025, 0.0)) * 2.8 + vec2(0.7, -0.4)) - fBase) + (diagA + diagB) * 0.095;
        float fDy = (fbm((vUv + vec2(0.0, 0.025)) * 2.8 + vec2(0.7, -0.4)) - fBase) + (diagA - diagB) * 0.095;
        float fFine = fbm(vUv * 7.0 + vec2(fBase * 1.1, -fBase * 0.9)) - 0.5;
        float creaseAmp = 1.48 + 0.76 * cornerPull;
        vec3 N = normalize(vWorldNormal + vec3(fDx * creaseAmp + fFine * 0.08, fDy * creaseAmp - fFine * 0.07, fFine * 0.05));
        bool viewingFromOutside = gl_FrontFacing;
        if (!gl_FrontFacing) N = -N;

        // Physical Schlick Fresnel for clear crinkled flexible PVC vinyl (IOR 1.50 -> F0 = 0.04)
        float ndv = clamp(abs(dot(N, viewDir)), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 3.8);

        // Crisp crinkled PVC sky-dome & warm lantern specular catchlights (ZERO smeared border fog!)
        vec3 refl = reflect(-viewDir, N);
        vec3 skyReflCol = mix(vec3(0.44, 0.54, 0.66), vec3(0.86, 0.92, 0.97), smoothstep(-0.18, 0.62, refl.y));
        float daySkyRefl = (0.24 + 0.76 * fresnel) * (1.0 - uTwilight * 0.92);

        vec3 lStove = normalize(uStovePos - vWorldPos);
        vec3 lLan1  = normalize(uLantern1Pos - vWorldPos);
        vec3 lLan2  = normalize(uLantern2Pos - vWorldPos);
        vec3 skyL   = normalize(vec3(0.45, 0.90, 0.48));
        float spStv = pow(max(0.0, dot(reflect(-lStove, N), viewDir)), 28.0) * 0.30 + pow(max(0.0, dot(reflect(-lStove, N), viewDir)), 96.0) * 0.68;
        float spLn1 = pow(max(0.0, dot(reflect(-lLan1, N), viewDir)), 26.0) * 0.24 + pow(max(0.0, dot(reflect(-lLan1, N), viewDir)), 84.0) * 0.56;
        float spLn2 = pow(max(0.0, dot(reflect(-lLan2, N), viewDir)), 26.0) * 0.18;
        float specWarm = clamp((spStv + spLn1 + spLn2) * (0.24 + uInteriorGlow * 0.82), 0.0, 0.84);
        float specSky =
          viewingFromOutside
            ? (pow(max(0.0, dot(reflect(-skyL, N), viewDir)), 18.0) * 0.68 +
               pow(max(0.0, dot(reflect(-skyL, N), viewDir)), 76.0) * 1.95) * (1.20 * (1.0 - uTwilight * 0.95))
            : 0.0;
        float creaseGlint = clamp((abs(fDx) + abs(fDy)) * 7.4, 0.0, 1.0) * (0.34 + 0.50 * cornerPull);

        // Delicate crystalline ice-rime frost STRICTLY confined to the outer 6-10% margin (ZERO muddy smoke streaks!)
        float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
        float cornerFactor = smoothstep(0.32, 0.72, length(cUv));
        float fbmSoft = fbm(vUv * 6.5 + vec2(1.3, -0.7));
        float fbmIce  = fbm(vUv * 24.0 + vec2(fbmSoft * 2.2, -fbmSoft * 1.8));
        float iceCrystal = smoothstep(0.46, 0.78, fbmIce);
        float borderWidth = viewingFromOutside ? 0.088 : 0.105;
        float softBorder = smoothstep(borderWidth, 0.0, edgeDist + (fbmSoft - 0.5) * 0.036);
        float cornerRime = softBorder * (0.48 + 0.52 * cornerFactor) * (0.52 + 0.48 * iceCrystal);
        // Tiny sparse wind-stuck snow crystal flecks near corners only
        vec2 speckGrid = floor(vUv * vec2(38.0, 30.0));
        float speckRnd = hash(speckGrid);
        vec2 speckLoc = fract(vUv * vec2(38.0, 30.0)) - (0.25 + 0.5 * vec2(speckRnd, fract(speckRnd * 17.3)));
        float snowSpeck = smoothstep(0.15, 0.02, length(speckLoc)) * step(0.86, speckRnd) * (0.14 + 0.86 * softBorder);
        float maxFrost = viewingFromOutside ? mix(0.24, 0.34, uTwilight) : mix(0.26, 0.38, uTwilight);
        float frostMask = clamp((cornerRime * 0.95 + snowSpeck * 0.42) * (0.42 + 0.58 * uFrost) * maxFrost * 1.35, 0.0, maxFrost);

        vec3 glassDay   = mix(vec3(0.06, 0.10, 0.14), skyReflCol, clamp(daySkyRefl * 0.62, 0.0, 0.72));
        vec3 glassNight = viewingFromOutside ? vec3(0.022, 0.020, 0.018) : vec3(0.018, 0.032, 0.062);
        vec3 baseCol    = mix(glassDay, glassNight, uTwilight);

        vec3 frostColDay   = vec3(0.86, 0.92, 0.98);
        vec3 frostColInt   = vec3(0.44, 0.58, 0.76);
        vec3 frostColExtTw = mix(vec3(0.86, 0.80, 0.70), vec3(1.02, 0.76, 0.40), clamp(0.48 + 0.42 * uInteriorGlow, 0.0, 1.0));
        vec3 frostCol      = mix(frostColDay, viewingFromOutside ? frostColExtTw : frostColInt, uTwilight);

        float room1Bias = smoothstep(-0.95, 0.55, vWorldPos.z);
        float frontDoorBias = smoothstep(1.85, 2.22, vWorldPos.z);
        float warmZone = max(room1Bias * 0.98, frontDoorBias * 1.18);
        // Target-05 luminous warm frosted-vinyl lantern scatter (front door & side window blaze warmly against freezing twilight while interior stays crisp!)
        float paneGlowScatter = 0.22 + frostMask * 0.96 + creaseGlint * 0.36;
        vec3 extFrostGlow =
          viewingFromOutside
            ? vec3(1.58, 0.98, 0.38) * paneGlowScatter * uInteriorGlow * uTwilight * (0.34 + 0.72 * warmZone)
            : vec3(0.0);
        vec3 intCreaseWarm =
          !viewingFromOutside
            ? vec3(1.18, 0.82, 0.40) * (creaseGlint * 0.30 + specWarm * 0.26) * uInteriorGlow * uTwilight
              + vec3(0.36, 0.54, 0.82) * (creaseGlint * 0.22 + fresnel * 0.28 + snowSpeck * 0.42) * uTwilight
            : vec3(0.0);

        vec3 color = mix(baseCol, frostCol, frostMask * (viewingFromOutside ? 0.66 : 0.74));
        color += vec3(0.92, 0.97, 1.0) * (specSky * 0.96 + creaseGlint * 0.54 * (1.0 - uTwilight * 0.72));
        color += vec3(1.0, 0.84, 0.50) * specWarm * (viewingFromOutside ? 0.76 : 0.48);
        color += extFrostGlow + intCreaseWarm;

        float daySheen = (0.22 + fresnel * 0.46 + specSky * 0.44 + creaseGlint * 0.26) * (1.0 - uTwilight * 0.90);
        float extNightAlpha =
          viewingFromOutside
            ? uTwilight * (0.14 * warmZone * uInteriorGlow + fresnel * 0.20 + creaseGlint * 0.14 + specWarm * 0.18)
            : uTwilight * (0.06 + fresnel * 0.20 + creaseGlint * 0.15 + specWarm * 0.16 + snowSpeck * 0.16);
        float frostAlphaW = viewingFromOutside ? (0.48 + 0.18 * uFrost) : (0.50 + 0.18 * uFrost);
        float alpha = clamp(daySheen + extNightAlpha + frostMask * frostAlphaW, 0.05, 0.62);
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
}

/**
 * True Front-to-Back 3D Volumetric Raymarched Firebox Flame Shader with Analytic Log-Bed SDF Occlusion (Round 11):
 * Rendered on THREE.FrontSide so flames genuinely wrap AROUND and IN FRONT OF the charred birch logs while
 * terminating cleanly against each log's 3D surface — ZERO flat cards, ZERO cardboard-sticker log cutouts!
 */
export function createVolumetricFireMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.0 },
      uDamper: { value: 0.68 },
      uLocalCam: { value: new THREE.Vector3(0, 0, 1) },
      uBoxHalf: { value: new THREE.Vector3(0.205, 0.140, 0.145) },
      uQualitySteps: { value: 32 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uDamper;
      uniform vec3 uLocalCam;
      uniform vec3 uBoxHalf;
      uniform int uQualitySteps;
      varying vec3 vLocalPos;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }
      float fbm3(vec3 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 3; i++) {
          v += a * noise3(p);
          p = p * 2.07 + vec3(1.7, 3.1, 2.3);
          a *= 0.48;
        }
        return v;
      }
      float fbm3_2(vec3 p) {
        return 0.66 * noise3(p) + 0.34 * noise3(p * 2.11 + vec3(1.9, 2.7, 1.3));
      }

      float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
        vec3 pa = p - a, ba = b - a;
        float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
        return length(pa - ba * h) - r;
      }

      // EXACT 6 Blender-exported charred logs inside firewood_charred_bed.glb (R15 sub-mm SDF match!)
      float logBedSdf(vec3 lp) {
        float d = lp.y - 0.036 * max(0.0, 1.0 - length(lp.xz / vec2(0.19, 0.135)));
        d = min(d, sdCapsule(lp, vec3( 0.0631, 0.0358,  0.0296), vec3(-0.1831, 0.0482, -0.0096), 0.0319));
        d = min(d, sdCapsule(lp, vec3( 0.1924, 0.0527, -0.0486), vec3(-0.0524, 0.0353, -0.0034), 0.0319));
        d = min(d, sdCapsule(lp, vec3( 0.1079, 0.0636,  0.0527), vec3(-0.0879, 0.0924, -0.0207), 0.0277));
        d = min(d, sdCapsule(lp, vec3( 0.0743, 0.0931, -0.0657), vec3(-0.1343, 0.0669,  0.0017), 0.0277));
        d = min(d, sdCapsule(lp, vec3( 0.1305, 0.0847, -0.0265), vec3(-0.0505, 0.0993, -0.0095), 0.0210));
        d = min(d, sdCapsule(lp, vec3(-0.0095, 0.0632,  0.0208), vec3(-0.1705, 0.0768, -0.0408), 0.0210));
        return d;
      }

      vec3 blackbody(float temp) {
        vec3 darkRed   = vec3(1.12, 0.065, 0.002);
        vec3 emberOrg  = vec3(2.25, 0.38, 0.012);
        vec3 flameGold = vec3(2.95, 1.18, 0.075);
        vec3 hotCream  = vec3(3.48, 2.38, 0.78);
        vec3 c = mix(darkRed, emberOrg, smoothstep(0.06, 0.36, temp));
        c = mix(c, flameGold, smoothstep(0.34, 0.70, temp));
        c = mix(c, hotCream, smoothstep(0.70, 0.98, temp));
        return c;
      }

      void main() {
        if (uIntensity <= 0.01) discard;

        // Normalize into [-1, 1]^3 canonical firebox volume; ray enters at FrontSide vLocalPos!
        vec3 ro = uLocalCam / uBoxHalf;
        vec3 entryP = vLocalPos / uBoxHalf;
        vec3 rd = normalize(entryP - ro);

        // NaN-proof component-wise reciprocal (Game P2-9: never divides by 0 when rd == -1e-6!)
        vec3 safeRd = mix(rd, vec3(1e-5), lessThan(abs(rd), vec3(1e-5)));
        vec3 invD = 1.0 / safeRd;
        vec3 tA = (-1.0 - ro) * invD;
        vec3 tB = ( 1.0 - ro) * invD;
        vec3 tMinV = min(tA, tB);
        vec3 tMaxV = max(tA, tB);
        float tNear = max(0.0, max(tMinV.x, max(tMinV.y, tMinV.z)));
        float tFar  = min(tMaxV.x, min(tMaxV.y, tMaxV.z));
        if (tFar <= tNear) discard;

        float rayLen = tFar - tNear;
        int steps = clamp(uQualitySteps, 18, 40);
        float ds = rayLen / float(steps);
        // Zero-stipple smooth ray start (kills Bayer-like stipple dots in macro stove crop!)
        float t = tNear + ds * 0.5;

        float spd = 4.4 + uDamper * 4.0;
        vec3 accum = vec3(0.0);
        float trans = 1.0;
        float logOcc = 1.0;

        for (int i = 0; i < 40; i++) {
          if (i >= steps) break;
          vec3 q = ro + rd * t;
          // Smooth volumetric log wrap (eliminates curved mid-flame horizontal intersection seam!)
          vec3 lp = q * uBoxHalf + vec3(0.0, 0.142, 0.006);
          float dLog = logBedSdf(lp);
          float logClear = smoothstep(-0.008, 0.026, dLog);
          if (dLog < 0.006) {
            logOcc *= smoothstep(-0.018, 0.006, dLog);
            if (logOcc < 0.02) break;
          }

          float h = clamp(q.y * 0.5 + 0.5, 0.0, 1.0);
          float wallMask =
            (1.0 - smoothstep(0.72, 0.96, abs(q.x))) *
            (1.0 - smoothstep(0.70, 0.95, abs(q.z))) *
            smoothstep(0.0, 0.06, h) *
            (1.0 - smoothstep(0.89, 0.995, h));

          if (wallMask > 0.01 && logClear > 0.01) {
            vec3 adv = vec3(q.x * 5.2, h * 3.5 - uTime * spd * 1.02, q.z * 4.6);
            float n1 = fbm3(adv);
            float n2 = fbm3_2(adv * 2.75 + vec3(n1 * 2.35, -uTime * spd * 0.84, -n1 * 1.75));
            float ridge = pow(1.0 - abs(n2 * 2.0 - 1.0), 1.48);
            float flueDraft = pow(h, 1.35) * 0.24;
            vec2 curlShift = vec2((n1 - 0.48) * 0.86 - flueDraft, (n2 - 0.48) * 0.46) * (0.10 + h * 1.34);

            float hWave = h + (n1 - 0.48) * 0.15;
            vec2 pBase = vec2(q.x * 1.18 + curlShift.x * 0.55, q.z * 1.25 + curlShift.y * 0.55);
            float hearthCore = exp(-dot(pBase, pBase) * mix(4.2, 12.0, h)) * smoothstep(0.46, 0.04, hWave) * 1.18;

            vec2 p1 = vec2(q.x + 0.34 + curlShift.x * 1.12, q.z - 0.03 + curlShift.y);
            vec2 p2 = vec2(q.x - 0.04 + curlShift.x * 1.24, q.z - 0.06 + curlShift.y);
            vec2 p3 = vec2(q.x - 0.36 + curlShift.x * 1.04, q.z + 0.05 + curlShift.y);

            float taper = mix(1.15, 5.10, pow(h, 1.22));
            float core1 = exp(-dot(p1, p1) * (13.2 * taper)) * max(0.0, 1.44 - hWave * 0.96);
            float core2 = exp(-dot(p2, p2) * (11.2 * taper)) * max(0.0, 1.66 - hWave * 0.78);
            float core3 = exp(-dot(p3, p3) * (14.0 * taper)) * max(0.0, 1.36 - hWave * 1.02);
            float baseShape = max(hearthCore, max(max(core1, core2), core3));

            float tipFade = 1.0 - smoothstep(0.86, 0.995, hWave);
            float turb = (n1 - 0.50) * 1.18 + (ridge - 0.52) * 1.68;
            float plumeGate = smoothstep(0.10, 0.52, baseShape);
            float field = (baseShape * 1.54 + turb * plumeGate * (0.46 + 0.48 * h)) * tipFade;
            // Silky smooth-alpha sculptural tongues (ZERO hard stipple cutoff!)
            float dens = smoothstep(0.37, 0.72, field) * wallMask * logClear * logOcc * uIntensity;

            if (dens > 0.006) {
              float temp = clamp((field - 0.38) * 1.15 - h * 0.42 + uDamper * 0.10, 0.0, 1.0);
              vec3 emit = blackbody(temp) * (1.36 + 0.38 * uIntensity);
              // Authentic blue hydrocarbon wood-gas combustion licks right at the base of burning logs!
              float blueZone = smoothstep(0.19, 0.03, h) * smoothstep(0.38, 0.64, field) * smoothstep(0.032, 0.004, dLog);
              emit = mix(emit, vec3(0.45, 0.85, 2.60), blueZone * 0.58);
              float stepAlpha = 1.0 - exp(-dens * ds * 4.5);
              accum += trans * emit * stepAlpha;
              trans *= (1.0 - stepAlpha);
              if (trans < 0.03) break;
            }
          }
          t += ds;
        }

        float alpha = clamp(1.0 - trans, 0.0, 0.95);
        if (alpha <= 0.015) discard;
        gl_FragColor = vec4(accum / max(0.08, alpha), alpha);
      }
    `,
  });
}

/**
 * Foreground-Interleaved Animated Flame Tongue Shader (Round 9):
 * Placed selectively between & slightly in front of the middle/upper split birch logs so crisp sinuous flames
 * visibly lick AROUND the charred logs instead of sitting strictly behind them (Target 03 depth layering!).
 */
export function createForegroundFlameTongueMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.0 },
      uDamper: { value: 0.68 },
      uSeed: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uDamper;
      uniform float uSeed;
      varying vec2 vUv;

      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1,0)), f.x), mix(hash2(i + vec2(0,1)), hash2(i + vec2(1,1)), f.x), f.y);
      }
      float fbm2(vec2 p) {
        float v = 0.0, a = 0.55;
        for (int i = 0; i < 4; i++) {
          v += a * n2(p);
          p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.15 + vec2(1.9, 0.7);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        if (uIntensity <= 0.04) discard;
        float edgeX = smoothstep(0.0, 0.36, vUv.x) * smoothstep(1.0, 0.64, vUv.x);
        float edgeY = smoothstep(0.0, 0.44, vUv.y) * smoothstep(1.0, 0.58, vUv.y);
        float edgeMask = edgeX * edgeY;
        if (edgeMask <= 0.01) discard;
        float spd = 3.8 + uDamper * 3.4;
        float y = vUv.y;
        float sway = (fbm2(vec2(uSeed * 2.3 + y * 2.8, -uTime * spd * 0.74)) - 0.5) * (0.18 + 0.36 * y);
        float x = (vUv.x - 0.5) * 2.35 + sway;
        float width = mix(0.38, 0.03, pow(y, 0.88));
        float turb = fbm2(vec2(vUv.x * 5.6 + uSeed, y * 5.0 - uTime * spd * 0.98));
        float ridge = 1.0 - abs(turb * 2.0 - 1.0);
        float shape = (1.0 - smoothstep(width * 0.22, width, abs(x))) * edgeMask;
        float lick = smoothstep(0.36, 0.78, shape * 1.18 + (ridge - 0.54) * 0.70) * edgeMask;
        if (lick <= 0.02) discard;
        vec3 col = mix(vec3(1.18, 0.18, 0.008), vec3(2.30, 0.84, 0.09), smoothstep(0.24, 0.78, lick * (1.08 - y * 0.48)));
        col = mix(col, vec3(2.55, 1.80, 0.68), smoothstep(0.78, 0.99, lick * (1.0 - y * 0.58)));
        gl_FragColor = vec4(col * lick * uIntensity * 0.46, lick * uIntensity * 0.46);
      }
    `,
  });
}

// Backwards-compatible alias if referenced externally
export const createFireShaderMaterial = createVolumetricFireMaterial;

/**
 * Smoky Thermal Quartz Wood-Stove Door Glass Shader (Round 8):
 * Crystal-clear viewing center + dark smoky soot vignette hugging upper corners + crisp grazing reflection!
 */
export function createStoveGlassMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uFireIntensity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = position;
        vLocalNormal = normalize(normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFireIntensity;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
      }

      void main() {
        // Normalize pane coordinates cleanly from local mesh geometry (independent of cube-projected UVs -> ZERO offset glare!)
        vec2 pUv;
        if (abs(vLocalNormal.z) > 0.5) {
          pUv = vec2(clamp(vLocalPos.x / 0.428 + 0.5, 0.0, 1.0), clamp((vLocalPos.y - 0.270) / 0.238, 0.0, 1.0));
        } else {
          pUv = vec2(clamp(vLocalPos.z / 0.232 + 0.5, 0.0, 1.0), clamp((vLocalPos.y - 0.295) / 0.200, 0.0, 1.0));
        }

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
        // Physical Schlick Fresnel for ceramic hearth glass (F0 = 0.04)
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);

        // Authentic smoky-cornered ceramic hearth glass with crisp tent-interior Fresnel sheen & diagonal catchlights (Target 03!)
        vec2 c = pUv - vec2(0.5, 0.36);
        float radial = length(c * vec2(1.12, 1.28));
        float topBias = smoothstep(0.46, 0.99, pUv.y);
        float sootNoise = noise(pUv * 10.0) * 0.55 + noise(pUv * 24.0) * 0.45;
        float soot = smoothstep(0.38, 0.78, radial + topBias * 0.38 + (sootNoise - 0.5) * 0.18);
        soot = clamp(soot * 0.78, 0.0, 0.74);

        float edgeDist = min(min(pUv.x, 1.0 - pUv.x), min(pUv.y, 1.0 - pUv.y));
        float edgeBevel = smoothstep(0.040, 0.0, edgeDist);
        // Subtle tent-interior vertical lantern reflection + crisp diagonal glass specular streak (grounds glass physically!)
        float dLine = pUv.x * 0.68 + pUv.y * 0.50;
        float diagGlare = exp(-pow((dLine - 0.46) / 0.036, 2.0)) * 0.22
                        + exp(-pow((dLine - 0.84) / 0.022, 2.0)) * 0.16;
        float roomRefl = exp(-pow((pUv.x - 0.22) / 0.11, 2.0)) * smoothstep(0.18, 0.88, pUv.y) * 0.12
                       + exp(-pow((pUv.x - 0.82) / 0.09, 2.0)) * smoothstep(0.24, 0.90, pUv.y) * 0.10;

        vec3 glassTint = vec3(0.034, 0.028, 0.024);
        vec3 sootCol   = vec3(0.042, 0.020, 0.008);
        vec3 fireRim   = vec3(1.08, 0.60, 0.20) * (fresnel * (0.28 + 0.40 * uFireIntensity) + edgeBevel * (0.32 + 0.36 * uFireIntensity));
        vec3 reflSheen = vec3(0.96, 0.88, 0.76) * (diagGlare + roomRefl + fresnel * 0.38);

        vec3 col = mix(glassTint, sootCol, soot) + fireRim + reflSheen;
        float alpha = clamp(0.075 + diagGlare * 0.58 + roomRefl * 0.52 + edgeBevel * 0.28 + fresnel * 0.30 + soot * 0.68, 0.072, 0.72);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 100% GPU Alpine Blizzard Snowfall (Round 8):
 * - Tent interior snow exclusion gated by uTentUp (snow falls naturally over open Act 1 pad!)
 * - uTitleSafeZone smoothly clears left-side Title typography
 * - Refined bokeh snowflakes at twilight & soft subtle wind streaks in Act 1 (ZERO 5.8:1 confetti dashes!)
 */
export function createGPUBlizzardSnowMaterial(spriteTex) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uWind: { value: 0.65 },
      uWindAngle: { value: 0.42 },
      uTwilight: { value: 0.0 },
      uNearMin: { value: 0.45 },
      uTentUp: { value: 1.0 },
      uTitleSafeZone: { value: 0.0 },
      uSprite: { value: spriteTex },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform float uWind;
      uniform float uWindAngle;
      uniform float uTwilight;
      uniform float uNearMin;
      uniform float uTentUp;
      uniform float uTitleSafeZone;
      varying float vAlpha;
      varying float vWind;
      varying float vDepth;
      varying float vTier;
      varying float vWarmSpill;
      void main() {
        vec3 p = position;
        // 3 distinct alpine snowfall tiers (fine wind-sheared spindrift mist, mid driven flakes, foreground varied bokeh!)
        float tier = step(0.55, aSeed.x) + step(0.88, aSeed.x);
        float speed = mix(2.25, 1.25, tier * 0.5) + aSeed.x * 1.20;
        float fall = mod(p.y - uTime * speed + 120.0, 12.0);
        float windMul = mix(2.85, 1.85, tier * 0.5) + aSeed.z * 0.75;
        float driftX = sin(uTime * 0.9 + aSeed.y) * 0.48 + cos(uWindAngle) * uWind * uTime * windMul;
        float driftZ = cos(uTime * 0.7 + aSeed.z) * 0.42 + sin(uWindAngle) * uWind * uTime * windMul;
        p.x = mod(p.x + driftX + 14.0, 28.0) - 14.0;
        p.y = fall;
        p.z = mod(p.z + driftZ + 14.0, 28.0) - 14.0;

        if (uTentUp > 0.5 && abs(p.x) < 1.68 && abs(p.z) < 2.32 && p.y < 2.38) {
          p.y += 2.6;
        }

        // Warm golden window-spill tinting on twilight snowflakes passing within 3.2m of tent windows/door!
        float dWinR = length(p - vec3(1.85, 1.05, 1.05));
        float dWinF = length(p - vec3(0.0, 1.10, 2.55));
        vWarmSpill = uTentUp * uTwilight * max(smoothstep(3.2, 0.35, dWinR), smoothstep(3.2, 0.35, dWinF));

        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        float distCam = length(mvPos.xyz);

        float nearFade = smoothstep(uNearMin, uNearMin + 1.15, distCam);
        float farFade = smoothstep(25.0, 8.5, distCam);

        gl_Position = projectionMatrix * mvPos;
        vec2 ndc = gl_Position.xy / max(0.001, gl_Position.w);
        float titleMask =
          (1.0 - smoothstep(-0.22, 0.08, ndc.x)) *
          smoothstep(-0.48, -0.20, ndc.y) *
          (1.0 - smoothstep(0.45, 0.75, ndc.y));
        float titleAtten = 1.0 - 0.88 * uTitleSafeZone * titleMask;

        float tierAlpha = tier < 0.5 ? 0.86 : (tier < 1.5 ? 0.94 : 0.78);
        vAlpha = nearFade * farFade * titleAtten * tierAlpha * (0.80 + 0.20 * fract(aSeed.y * 3.17));
        vWind = uWind;
        vDepth = clamp(distCam / 14.0, 0.0, 1.0);
        vTier = tier;

        // Dense high-motion Act 1 whiteout streaks + larger soft foreground bokeh flakes at twilight (Target 01/05!)
        float twSizeMul = mix(1.36, 0.94, uTwilight);
        float basePx = (tier < 0.5 ? 30.0 : (tier < 1.5 ? 46.0 : 72.0)) * twSizeMul;
        float maxSz = tier < 0.5 ? mix(16.0, 9.0, uTwilight) : (tier < 1.5 ? mix(22.0, 13.5, uTwilight) : mix(28.0, 20.0, uTwilight));
        gl_PointSize = clamp((basePx + fract(aSeed.z * 7.3) * 18.0 * twSizeMul) / max(1.0, -mvPos.z), 2.4, maxSz) * nearFade;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSprite;
      uniform float uTwilight;
      varying float vAlpha;
      varying float vWind;
      varying float vDepth;
      varying float vTier;
      varying float vWarmSpill;
      void main() {
        if (vAlpha < 0.02) discard;
        vec2 p = gl_PointCoord - 0.5;
        // 3-tier wind-driven alpine blizzard streaks (strong diagonal shear in Act 1 AND subtle wind-streaked motion at twilight — ZERO flat polka-dots!)
        float shearScale = vTier < 0.5 ? 1.0 : (vTier < 1.5 ? 0.78 : 0.42);
        float ang = mix(-0.62, -0.34, uTwilight) * clamp(vWind, 0.42, 1.40);
        float ca = cos(ang), sa = sin(ang);
        vec2 rp = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
        float stretchX = mix(1.0 + 2.35 * shearScale * clamp(vWind, 0.0, 1.30), 1.0 + 0.92 * shearScale, uTwilight);
        float stretchY = mix(1.0 - 0.68 * shearScale * clamp(vWind, 0.0, 1.30), 1.0 - 0.34 * shearScale, uTwilight);
        rp.x *= stretchX;
        rp.y *= stretchY;
        vec2 uv = rp + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
        vec4 tex = texture2D(uSprite, uv);
        vec3 dayCol = mix(vec3(0.99, 1.0, 1.0), vec3(0.86, 0.91, 0.96), smoothstep(0.50, 1.0, vDepth));
        vec3 twCol  = mix(vec3(0.76, 0.84, 0.94), vec3(1.16, 0.86, 0.46), vWarmSpill * 0.88);
        vec3 col = mix(dayCol, twCol, uTwilight);
        float depthFade = mix(1.0, 0.62, vDepth * uTwilight);
        float opacityMul = mix(0.96, 0.68, uTwilight) * depthFade;
        gl_FragColor = vec4(col, tex.a * vAlpha * opacityMul);
      }
    `,
  });
}

/**
 * Deep Midnight Blue-Hour Alpine Sky Dome with Smooth-Antialiased 3-Layer Snowy Mountain Ridges!
 */
export function createSkyDomeMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTwilight: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTwilight;
      uniform float uTime;
      varying vec3 vDir;

      float hash1(float n) { return fract(sin(n) * 43758.5453123); }
      float noise1(float x) {
        float i = floor(x), f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(hash1(i), hash1(i + 1.0), f);
      }
      float ridge(float a) {
        float v = 0.055;
        float amp = 0.088;
        float freq = 1.9;
        for (int i = 0; i < 5; i++) {
          float n = 1.0 - abs(noise1(a * freq + float(i) * 7.3) * 2.0 - 1.0);
          v += pow(n, 1.75) * amp;
          freq *= 2.15;
          amp *= 0.48;
        }
        return v;
      }

      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        float az = atan(vDir.z, vDir.x);

        vec3 dayZenith  = vec3(0.46, 0.54, 0.64);
        vec3 dayHorizon = vec3(0.74, 0.80, 0.87);
        vec3 twZenith   = vec3(0.015, 0.036, 0.098);
        vec3 twMid      = vec3(0.036, 0.078, 0.178);
        vec3 twHorizon  = vec3(0.068, 0.128, 0.245);

        vec3 dayCol = mix(dayHorizon, dayZenith, smoothstep(0.44, 0.92, h));
        vec3 twCol  = mix(twHorizon, twMid, smoothstep(0.45, 0.68, h));
        twCol = mix(twCol, twZenith, smoothstep(0.65, 0.95, h));

        vec3 sky = mix(dayCol, twCol, uTwilight);

        // Smooth antialiased 3-layer alpine ranges (ZERO sharp jagged pixel step!)
        float horizGate = smoothstep(-0.10, -0.02, vDir.y);
        float rFar  = ridge(az * 1.25 + 0.6) * 1.18;
        float rMid  = ridge(az * 1.85 - 2.1) * 0.78;
        float rNear = ridge(az * 2.65 + 3.4) * 0.46;

        float horizMist = smoothstep(0.0, 0.14, vDir.y);
        float farMask = smoothstep(rFar + 0.005, rFar - 0.005, vDir.y) * horizGate;
        float snowSlopeFar = smoothstep(rFar - 0.048, rFar, vDir.y);
        vec3 mtnFarDay = mix(vec3(0.60, 0.67, 0.76), vec3(0.80, 0.86, 0.92), snowSlopeFar);
        vec3 mtnFarTw  = mix(vec3(0.052, 0.095, 0.185), vec3(0.085, 0.145, 0.255), snowSlopeFar);
        sky = mix(sky, mix(mtnFarDay, mtnFarTw, uTwilight), farMask * (0.42 + 0.42 * horizMist));

        float midMask = smoothstep(rMid + 0.004, rMid - 0.004, vDir.y) * horizGate;
        float snowSlopeMid = smoothstep(rMid - 0.036, rMid, vDir.y);
        vec3 mtnMidDay = mix(vec3(0.52, 0.59, 0.68), vec3(0.72, 0.78, 0.85), snowSlopeMid);
        vec3 mtnMidTw  = mix(vec3(0.038, 0.072, 0.145), vec3(0.068, 0.118, 0.215), snowSlopeMid);
        sky = mix(sky, mix(mtnMidDay, mtnMidTw, uTwilight), midMask * (0.48 + 0.40 * horizMist));

        float nearMask = smoothstep(rNear + 0.004, rNear - 0.004, vDir.y) * horizGate;
        vec3 mtnNearDay = vec3(0.46, 0.53, 0.62);
        vec3 mtnNearTw  = vec3(0.018, 0.038, 0.088);
        sky = mix(sky, mix(mtnNearDay, mtnNearTw, uTwilight), nearMask * (0.58 + 0.34 * horizMist));

        // Soft misty blue-hour alpine valley aerial haze along distant mountain horizon (ZERO cartoon sawtooth pine triangles!)
        float valleyMist = exp(-abs(vDir.y - 0.02) * 14.0) * smoothstep(-0.08, 0.04, vDir.y);
        vec3 mistDay = vec3(0.72, 0.78, 0.85);
        vec3 mistTw  = vec3(0.056, 0.108, 0.215);
        sky = mix(sky, mix(mistDay, mistTw, uTwilight), valleyMist * 0.42);

        float cloud = 0.5 + 0.5 * sin(vDir.x * 5.0 + uTime * 0.05) * cos(vDir.z * 4.5 - uTime * 0.04);
        sky += vec3(0.04, 0.05, 0.07) * cloud * (1.0 - uTwilight * 0.78) * smoothstep(0.05, 0.55, vDir.y);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

/**
 * Tent Canvas Shader Injection (Round 8):
 * 1. Patchy organic FBM roof snow dusting strictly along exterior ridges/eaves, exposing ~65% wrinkled olive canvas (Target 05!)
 * 2. Warm backlit golden lantern subsurface translucency glowing organically through BOTH olive walls AND exposed roof canvas!
 */
export function patchTentBacklitSubsurface(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBacklitGlow = uniforms.uBacklitGlow;
    shader.uniforms.uRoofSnowLoad = uniforms.uRoofSnowLoad;
    shader.uniforms.uTwilight = uniforms.uTwilight;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vTentLocalPos;\nvarying vec3 vTentWorldNormal;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvTentLocalPos = position;\nvTentWorldNormal = normalize(mat3(modelMatrix) * objectNormal);"
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uBacklitGlow;
        uniform float uRoofSnowLoad;
        uniform float uTwilight;
        varying vec3 vTentLocalPos;
        varying vec3 vTentWorldNormal;
        float tentHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
        float tentNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tentHash(i), tentHash(i + vec2(1.0, 0.0)), f.x),
                     mix(tentHash(i + vec2(0.0, 1.0)), tentHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float tentFbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * tentNoise(p);
            p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.05 + vec2(1.3, 0.7);
            a *= 0.5;
          }
          return v;
        }
        `
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        // Shader-driven granular FBM snow frosting along roof ridge, beam pockets & horizontal folds (~55-65% olive canvas exposed!)
        float rFrostMask = 0.0;
        float upFace = smoothstep(0.35, 0.82, vTentWorldNormal.y) * smoothstep(1.36, 1.68, vTentLocalPos.y);
        if (gl_FrontFacing && upFace > 0.01 && uRoofSnowLoad > 0.04) {
          float dChim = length(vTentLocalPos.xz - vec2(1.02, 0.56));
          float chimMelt = smoothstep(0.42, 0.96, dChim);
          float macroDrift = tentFbm(vec2(vTentLocalPos.x * 2.4, vTentLocalPos.z * 1.9));
          float microGrain = tentFbm(vec2(vTentLocalPos.x * 16.0, vTentLocalPos.z * 14.0));
          float ridgeBias = smoothstep(1.92, 2.34, vTentLocalPos.y) * 0.26;
          float eavePocket = (1.0 - smoothstep(1.42, 1.72, vTentLocalPos.y)) * 0.22;
          float bayFold = (1.0 - abs(sin(3.14159 * (vTentLocalPos.z + 2.30) / 2.30))) * 0.14;
          float cov = macroDrift * 0.66 + microGrain * 0.34 + ridgeBias + eavePocket + bayFold;
          rFrostMask = smoothstep(0.56, 0.82, cov) * upFace * chimMelt * clamp(uRoofSnowLoad, 0.25, 0.90) * 0.82;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.87, 0.91, 0.96), rFrostMask);
        }
        `
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.96, rFrostMask);
        `
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        // Target-05 luminous warm backlit olive-canvas subsurface translucency:
        // Front vestibule gable, Room 1 stove walls, and lower roof bays softly transmit glowing hearth gold through woven ripstop,
        // naturally attenuated by seam folds, roof snow frost caps, and distance into cool moonlit Room 2 olive canvas!
        float dStove    = length(vTentLocalPos - vec3(0.98, 0.96, 0.58));
        float dLantern1 = length(vTentLocalPos - vec3(-0.08, 1.65, 0.72));
        float dVest     = length(vTentLocalPos - vec3(0.0, 1.02, 2.26));
        float dChimJack = length(vTentLocalPos.xz - vec2(1.02, 0.56));
        float jackMask  = smoothstep(0.18, 0.44, dChimJack);
        float frontWall = smoothstep(1.35, 2.30, vTentLocalPos.z);
        float room1Wall = smoothstep(-0.65, 1.45, vTentLocalPos.z);
        float fabricMod = 0.80 + 0.20 * tentNoise(vTentLocalPos.xz * 4.5 + vec2(0.0, vTentLocalPos.y * 3.2));
        float trans     = (exp(-dVest * 0.88) * 0.92 * frontWall
                        + exp(-dStove * 0.95) * 0.62 * room1Wall
                        + exp(-dLantern1 * 0.85) * 0.48 * room1Wall) * fabricMod;
        float roofSuppress = mix(1.0, 0.42, smoothstep(1.48, 2.28, vTentLocalPos.y));
        float frostDamp = (1.0 - rFrostMask * 0.88) * roofSuppress * jackMask;
        vec3 canvasTransCol = vec3(1.24, 0.58, 0.14) * (0.34 + 0.66 * diffuseColor.rgb * 1.95);
        vec3 warmGlow   = canvasTransCol * trans * frostDamp * uBacklitGlow * 0.88;
        float roofUpM   = smoothstep(0.25, 0.80, vTentWorldNormal.y);
        vec3 moonLift   = diffuseColor.rgb * mix(vec3(0.09, 0.13, 0.18), vec3(0.18, 0.24, 0.30), roofUpM) * uTwilight;
        totalEmissiveRadiance += warmGlow + moonLift;
        `
      );
  };
  material.customProgramCacheKey = () => "aaa-tent-backlit-sss-v15";
}

/**
 * Air-Beam Snow-Frost Top-Crown Shader (Round 11):
 * Dusts upward-facing exterior inflatable air-beam shoulders & ridge arches with crisp alpine frost/snow
 * matching Target 02 & Target 05 without dark muddy chocolate shadows!
 */
export function patchAirBeamFrost(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRoofSnowLoad = uniforms.uRoofSnowLoad;
    shader.uniforms.uTwilight = uniforms.uTwilight;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBeamLocalPos;\nvarying vec3 vBeamWorldNormal;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBeamLocalPos = position;\nvBeamWorldNormal = normalize(mat3(modelMatrix) * objectNormal);"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uRoofSnowLoad;
        uniform float uTwilight;
        varying vec3 vBeamLocalPos;
        varying vec3 vBeamWorldNormal;
        float bmHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float bmNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(bmHash(i), bmHash(i + vec2(1,0)), f.x), mix(bmHash(i + vec2(0,1)), bmHash(i + vec2(1,1)), f.x), f.y);
        }
        `
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float bUp = smoothstep(0.52, 0.86, vBeamWorldNormal.y) * smoothstep(1.18, 1.56, vBeamLocalPos.y);
        float bN = bmNoise(vBeamLocalPos.xz * 7.5) * 0.65 + bmNoise(vBeamLocalPos.xz * 18.0) * 0.35;
        float bSnow = smoothstep(0.32, 0.72, bN) * bUp * clamp(0.45 + uRoofSnowLoad * 0.75, 0.45, 1.0) * 0.76;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.92, 0.97), bSnow);
        `
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float bUpE = smoothstep(0.52, 0.86, vBeamWorldNormal.y) * smoothstep(1.18, 1.56, vBeamLocalPos.y);
        totalEmissiveRadiance += vec3(0.08, 0.14, 0.24) * bUpE * uTwilight * 0.55;
        `
      );
  };
  material.customProgramCacheKey = () => "aaa-airbeam-frost-v11";
}

/**
 * Diegetic Razor-Sharp 4-Arc Tactical Surveyor Shovel Aim Ring Shader (Round 13):
 * Crisp 4-arc (70 deg) segmented reticle with ultra-thin dark hairline contrast keyline (ZERO blurry soap-bubble halo!)
 */
export function createDiegeticAimRingMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uValid: { value: 1.0 },
      uMissFlash: { value: 0.0 },
      uColorValid: { value: new THREE.Color("#ffb03a") },
      uColorInvalid: { value: new THREE.Color("#295c96") },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uValid;
      uniform float uMissFlash;
      uniform vec3 uColorValid;
      uniform vec3 uColorInvalid;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float aa = max(0.005, fwidth(r) * 1.35);
        // Subtle organic terrain-conforming alpine snow-contour shimmer (replaces stark sci-fi dashed FPS ring!)
        float segAngle = abs(mod(a + 0.785398, 1.570796) - 0.785398);
        float angAa = max(0.020, fwidth(segAngle) * 1.6);
        float softArc = 1.0 - smoothstep(0.52 - angAa, 0.58 + angAa, segAngle);
        float dRing = abs(r - 0.86);
        float contourLine = (1.0 - smoothstep(0.008 - aa, 0.016 + aa, dRing)) * softArc;
        float softFill = smoothstep(0.92, 0.35, r) * 0.11 * uValid;
        float keyline = (1.0 - smoothstep(0.018 - aa, 0.026 + aa, dRing)) * softArc;

        float pulse = 0.92 + 0.08 * sin(uTime * 2.4);
        vec3 fg = mix(vec3(0.46, 0.58, 0.70), vec3(0.96, 0.76, 0.42), uValid);
        fg = mix(fg, vec3(0.92, 0.38, 0.28), clamp(uMissFlash, 0.0, 1.0));
        vec3 col = mix(vec3(0.08, 0.12, 0.18), fg, clamp(contourLine + softFill * 2.0, 0.0, 1.0));
        float alphaShape = max(keyline * 0.46, contourLine * 0.74 * pulse) + softFill;
        float alpha = clamp(alphaShape * mix(0.42, 0.84, max(uValid, uMissFlash)), 0.0, 0.80);
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Velocity-Stretched Rising Firebox Ember Spark Shader (Round 12):
 * Renders crisp vertical heat-trailed incandescent ember streaks inside the WOOD&BURN stove!
 */
export function createFireEmberMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {},
    vertexShader: /* glsl */ `
      attribute float aHeat;
      varying float vHeat;
      void main() {
        vHeat = aHeat;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((18.0 + aHeat * 14.0) / max(0.35, -mv.z), 3.0, 16.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vHeat;
      void main() {
        if (vHeat <= 0.01) discard;
        vec2 p = gl_PointCoord - 0.5;
        // Elongated vertical upward velocity streak with bright leading tip and tapered ember tail
        float sx = p.x * 4.2;
        float sy = (p.y + 0.08) * 1.45;
        float d = length(vec2(sx, sy));
        float streak = exp(-d * d * 5.5) * smoothstep(0.5, -0.35, p.y);
        if (streak < 0.02) discard;
        vec3 col = mix(vec3(1.8, 0.28, 0.02), vec3(3.2, 2.2, 0.95), smoothstep(0.35, 0.95, streak * vHeat));
        gl_FragColor = vec4(col, streak * vHeat * 0.92);
      }
    `,
  });
}
