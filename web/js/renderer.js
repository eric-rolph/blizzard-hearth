import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CONFIG } from "./config.js";
import {
  createDiegeticAimRingMaterial,
  createFireEmberMaterial,
  createGPUBlizzardSnowMaterial,
  createSkyDomeMaterial,
  createStoveGlassMaterial,
  createTPUWindowMaterial,
  createVolumetricFireMaterial,
  patchAirBeamFrost,
  patchTentBacklitSubsurface,
} from "./shaders.js";

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * AAA Studio WebGL2 Renderer — Round 4 Overhaul.
 * - EffectComposer (RenderPass -> UnrealBloomPass -> OutputPass ACESFilmic)
 * - Dedicated balanced `envInterior` PMREM so brushed 304 stainless steel gleams silver (not jet-black!)
 * - Mounts all 8 photoreal Meshy-7 2K PBR hero assets (2 dog poses, 2 spruces, birch, charred logs, ramen, cots)
 * - Backlit translucent olive tent canvas subsurface glow + soft SpotLight window snow pools
 * - 100% GPU blizzard snowfall (1.45m camera exclusion), curling steam/smoke ribbons, radial ember sprites
 * - Dynamic exterior prop grounding synced to `snow.heightVersion`, visible Act 2 stake pegs & mallet viewmodel
 */
export class BlizzardRenderer {
  constructor(canvas, snowField, textures) {
    this.canvas = canvas;
    this.snow = snowField;
    this.textures = textures;
    this.loaded = false;
    this.clayMode = false;
    this.captureFreeze = false;
    this.cameraOverride = null;
    this.cameraPresetId = null;
    this.userFov = 56;
    this.reduceMotion = false;
    this._projVec = new THREE.Vector3();
    this.savedMaterials = new Map();
    this.lastSnowVersion = -1;
    this.contextLost = false;
    this.renderClock = 0;
    this.effectClock = 0;
    this._sprayHadActive = true;
    this._emberHadActive = true;
    this._breathHadActive = true;
    this.interiorEnvMats = [];
    this.interiorShadowDirty = true;
    this.sunShadowDirty = true;
    this._lastShadowRefreshAt = -10;
    this._lastSunRefreshAt = -10;
    this._sunSnap = { tw: -1, stage: "", infl: -1, logs: -1, doorZip: -1, stakeSum: -1, dogX: 0, dogZ: 0, snowVer: -1 };
    this._shadowSnap = { dogX: 0, dogZ: 0, doorZip: 1, infl: 1, lit: false, inside: false };
    this._tmpV1 = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3(0, 1, 0);
    this._tmpQuat = new THREE.Quaternion();
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpScale = new THREE.Vector3();
    this._tmpEuler = new THREE.Euler();
    this._padPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.stakeGroundY = [0, 0, 0, 0];
    this.dynamicGuylines = [];
    this._guySegInst = null;
    this._guyTensInst = null;
    this._lastGuyKey = "";
    this._hoseSnowLut = new Float32Array(17);
    this._aimRingSnap = { x: NaN, z: NaN, snowVer: -1 };
    this._composerRT = null;
    this._envDayRT = null;
    this._envNightRT = null;
    this._envInteriorRT = null;
    this._sharedAoTexExt = null;
    this._sharedAoTexInt = null;
    this._sharedAoGeo = null;
    this._aoMatCache = new Map();
    this._aimRingMissFlash = 0;
    this.batchedBillboards = [];
    this.instancedForest = [];
    this.forestSwayBuckets = [[], [], [], []];
    this._treeSwayQuad = 0;
    this.graphicsQuality = "high";
    this._spillShadowDirty = true;
    this._lastSpillShadowAt = -10;
    this._spillSnap = { dogX: 0, dogZ: 0, tw: -1, stage: "" };
    this.kettleSteamSprites = [];
    this.fgFlameMeshes = [];
    this.lanternHaloSprites = [];
    this.twilightCaseMats = [];
    this.cabinPorchLight = null;
    this.windowMoonFillL = null;
    this.windowMoonFillR = null;
    this.snowClumpInstMesh = null;
    this._clumpActive = false;
    this._hoseOrigY = null;
    this._lastTreeSwayAt = -10;
    this.pumpLcdMat = null;
    this._chimneyEnvIsInterior = null;
    this.stakeAoDecals = [];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // EffectComposer renders to its own offscreen FBO; disable redundant backbuffer MSAA & preserveDrawingBuffer blit!
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    // Cap DPR at 1.0 when 4x MSAA HalfFloatType composer is active -> 2.25x leaner GPU fillrate & VRAM bandwidth with crisp AA!
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2("#cfd9e4", 0.068);

    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.06, 150);
    this.scene.add(this.camera);

    // Dedicated depth-cleared viewmodel scene so gloves, snow shovel & mallet NEVER clip snowdrifts or tent walls!
    this.viewmodelScene = new THREE.Scene();
    this.viewmodelCamera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.03, 8.0);
    this.viewmodelScene.add(this.viewmodelCamera);
    this.viewmodelGroup = new THREE.Group();
    this.viewmodelScene.add(this.viewmodelGroup);
    this.vmHemiLight = new THREE.HemisphereLight("#e8eff8", "#8899ae", 1.15);
    this.vmKeyLight = new THREE.DirectionalLight("#f4f8ff", 0.72);
    this.vmKeyLight.position.set(-4, 6, 4);
    this.viewmodelScene.add(this.vmHemiLight, this.vmKeyLight);

    this._initComposer();

    this.skyMat = createSkyDomeMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(72, 36, 20), this.skyMat);
    this.skyMesh.userData.gtaoIgnore = true;
    this.scene.add(this.skyMesh);

    this.scene.add(this.snow.mesh);

    this.clayMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#b4b8bf"),
      roughness: 0.78,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.clayGlassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color("#c8d0dc"),
      roughness: 0.35,
      metalness: 0.0,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.clayBg = new THREE.Color("#2b3038");

    this._dayFog = new THREE.Color("#a8b8c9");
    this._nightFog = new THREE.Color("#091428");
    this._dayHemiSky = new THREE.Color("#dde7f2");
    this._nightHemiSky = new THREE.Color("#243d70");
    this._dayHemiGnd = new THREE.Color("#8899ae");
    this._nightHemiGnd = new THREE.Color("#08101f");
    this._daySun = new THREE.Color("#ecf2fa");
    this._nightMoon = new THREE.Color("#567fc4");
    // Lower raking alpine sun (-12, 9, 8) carves crisp snow-berm & tent-crease shadows in Act 1 & Shot 02!
    this._daySunPos = new THREE.Vector3(-12, 9, 8);
    this._nightMoonPos = new THREE.Vector3(8, 15, 11);
    this._aimValidColor = new THREE.Color("#d8eeff");
    this._aimInvalidColor = new THREE.Color("#e8a464");

    this.tentBacklitUniforms = {
      uBacklitGlow: { value: 0.0 },
      uRoofSnowLoad: { value: 0.56 },
      uTwilight: { value: 0.0 },
    };
    this.charredEmberUniforms = { uEmberPower: { value: 0.0 } };

    this._buildEnvironments();
    this._setupLights();

    this.tpuShader = createTPUWindowMaterial();
    this.fireShader = createVolumetricFireMaterial();
    this.stoveGlassShader = createStoveGlassMaterial();

    this.tentGroup = new THREE.Group();
    this.interiorGroup = new THREE.Group();
    this.dogGroup = new THREE.Group();
    this.particlesGroup = new THREE.Group();
    this.stakeBeaconGroup = new THREE.Group();
    this.scene.add(this.tentGroup, this.interiorGroup, this.dogGroup, this.particlesGroup, this.stakeBeaconGroup);

    this.padOutline = this._buildDiegeticPadOutline();
    this.scene.add(this.padOutline);

    this.shovelAimRing = this._buildShovelAimRing();
    this.scene.add(this.shovelAimRing);

    this.tentSubMeshes = {};
    this.stoveSubMeshes = {};
    this.fireVolumeMesh = null;
    this.swayTentSubMeshes = [];
    this.smokeSprites = [];
    this.steamSprites = [];
    this.spindriftSprites = [];
    this.stakeBeacons = [];
    this.valveBeacon = null;
    this.swayTrees = [];
    this.shadowProxies = [];
    this.worldColliders = [];
    this.woodpileLogMeshes = [];
    this.woodpileSnowMesh = null;
    this.pelicanCases = [];
    this.dogWalkParts = {};
    this.assets = {};
    this.charredBedMats = [];
    this.cabinWinMats = [];
    this.dogMats = [];
    this.moonlitSnowMats = [];
    this.twilightTreeMats = [];
    this.twilightBeamMats = [];
    this.aoDecals = [];
    this.chimneyMat = null;
    this.pumpAo = null;

    this._setupParticles();
    this._onResizeBound = () => this._onResize();
    this._onContextLostBound = (e) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this._onContextRestoredBound = () => {
      this.contextLost = false;
      this.handleContextRestored();
    };
    window.addEventListener("resize", this._onResizeBound);
    this.canvas.addEventListener("webglcontextlost", this._onContextLostBound);
    this.canvas.addEventListener("webglcontextrestored", this._onContextRestoredBound);
  }

  _initComposer(skipDispose = false) {
    if (!skipDispose) {
      if (this.gtaoPass) this.gtaoPass.dispose();
      if (this.bloomPass) this.bloomPass.dispose();
      if (this.outputPass) this.outputPass.dispose();
      if (this.composer) this.composer.dispose();
      if (this._composerRT) this._composerRT.dispose();
    }
    const dpr = this.renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    // WebGL2 4x MSAA HalfFloatType offscreen FBO eliminates 100% of specular & diagonal-edge staircase aliasing!
    this._composerRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, this._composerRT);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this._lastSceneCalls = 0;
    this._lastSceneTris = 0;
    const origRenderPassRender = this.renderPass.render.bind(this.renderPass);
    this.renderPass.render = (...args) => {
      origRenderPassRender(...args);
      this._lastSceneCalls = this.renderer.info.render.calls;
      this._lastSceneTris = this.renderer.info.render.triangles;
    };
    // Lightweight half-res Ground-Truth Ambient Occlusion (skips transparent glass/sprites/fire/proxies cleanly!)
    this.gtaoPass = new GTAOPass(
      this.scene,
      this.camera,
      Math.max(1, Math.floor(window.innerWidth * 0.5)),
      Math.max(1, Math.floor(window.innerHeight * 0.5)),
      undefined,
      { radius: 0.42, distanceExponent: 1.8, thickness: 1.2, scale: 1.05, samples: 4, distanceFallOff: 1.0 },
      { lumaPhi: 10.0, depthPhi: 2.0, normalPhi: 3.0, radius: 5, radiusExponent: 1.5, rings: 2, samples: 4 }
    );
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.56;
    this.gtaoPass.enabled = this.graphicsQuality !== "medium";
    const gtao = this.gtaoPass;
    gtao._overrideVisibility = () => {
      const cache = gtao._visibilityCache;
      const skip = this._gtaoSkipList;
      if (skip) {
        for (let i = 0; i < skip.length; i++) {
          const object = skip[i];
          if (object.visible) {
            object.visible = false;
            cache.push(object);
          }
        }
        return;
      }
      this.scene.traverse((object) => {
        if (
          object.visible &&
          (object.isPoints || object.isLine || object.isLine2 || object.isSprite || object.userData?.gtaoIgnore)
        ) {
          object.visible = false;
          cache.push(object);
        }
      });
    };
    this.viewmodelPass = new RenderPass(this.viewmodelScene, this.viewmodelCamera);
    this.viewmodelPass.clear = false;
    this.viewmodelPass.clearDepth = true;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth * 0.5)), Math.max(1, Math.floor(window.innerHeight * 0.5))),
      0.09, // restrained cinema halation at half-res (75% leaner Bloom fillrate, identical soft glow!)
      0.34,
      1.75
    );
    // Belt-and-suspenders portable IEEE-754 NaN/Inf guard (ZERO HLSL X3577 compiler warnings!)
    if (this.bloomPass.materialHighPassFilter?.fragmentShader) {
      this.bloomPass.materialHighPassFilter.fragmentShader =
        this.bloomPass.materialHighPassFilter.fragmentShader.replace(
          "vec4 texel = texture2D( tDiffuse, vUv );",
          "vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\ttexel.rgb = vec3( texel.r >= 0.0 ? min( texel.r, 32.0 ) : 0.0, texel.g >= 0.0 ? min( texel.g, 32.0 ) : 0.0, texel.b >= 0.0 ? min( texel.b, 32.0 ) : 0.0 );"
        );
      this.bloomPass.materialHighPassFilter.needsUpdate = true;
    }
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gtaoPass);
    this.composer.addPass(this.viewmodelPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
  }

  handleContextRestored() {
    this.justRestored = true;
    // Skip gl.delete* on stale objects from the lost context -> ZERO WebGL INVALID_OPERATION warnings!
    this._initComposer(true);
    this._buildEnvironments(true);
    this.activeEnv = "";
    this.interiorShadowDirty = true;
    this.sunShadowDirty = true;
    this._spillShadowDirty = true;
    this._lastSunRefreshAt = -10;
    this._lastShadowRefreshAt = -10;
    this._lastSpillShadowAt = -10;
    this.snow.lastNormalUpdate = -1;
    const refreshMat = (m) => {
      if (!m) return;
      if (m.map) m.map.needsUpdate = true;
      if (m.normalMap) m.normalMap.needsUpdate = true;
      if (m.bumpMap) m.bumpMap.needsUpdate = true;
      if (m.roughnessMap) m.roughnessMap.needsUpdate = true;
      if (m.metalnessMap) m.metalnessMap.needsUpdate = true;
      if (m.emissiveMap) m.emissiveMap.needsUpdate = true;
      if (m.aoMap) m.aoMap.needsUpdate = true;
      if (m.alphaMap) m.alphaMap.needsUpdate = true;
      if (m.uniforms) {
        for (const u of Object.values(m.uniforms)) {
          if (u && u.value && u.value.isTexture) u.value.needsUpdate = true;
        }
      }
      m.needsUpdate = true;
    };
    const refreshScene = (root) => {
      root.traverse((obj) => {
        if ((obj.isMesh || obj.isPoints || obj.isSprite) && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) refreshMat(m);
        }
      });
    };
    refreshScene(this.scene);
    refreshScene(this.viewmodelScene);
    // Also refresh all saved beauty materials & textures when context was lost during clayMode!
    for (const saved of this.savedMaterials.values()) {
      const mats = Array.isArray(saved) ? saved : [saved];
      for (const m of mats) refreshMat(m);
    }
    // Refresh ALL procedural textures (including uniform-only snowDetailNormal & snowFlakeSprite!)
    for (const tex of Object.values(this.textures || {})) {
      if (tex && tex.isTexture) tex.needsUpdate = true;
    }
    if (this._sharedAoTexExt) this._sharedAoTexExt.needsUpdate = true;
    if (this._sharedAoTexInt) this._sharedAoTexInt.needsUpdate = true;
    if (this.gpuSnowMat?.uniforms?.uSprite?.value) {
      this.gpuSnowMat.uniforms.uSprite.value.needsUpdate = true;
    }
    this.snow.dirtyPosBox = this.snow._mergeBox(this.snow.dirtyPosBox, 0, this.snow.res, 0, this.snow.res);
    this.snow.dirtyNormalBox = this.snow._mergeBox(this.snow.dirtyNormalBox, 0, this.snow.res, 0, this.snow.res);
    // Re-apply active graphicsQuality preset (Game P1-4: never silently re-enable GTAO on Medium after context restore!)
    this.setGraphicsQuality(this.graphicsQuality);
    // Preserve Clay Inspection Mode cleanly if context was lost while clayMode was active!
    if (this.clayMode) {
      this.scene.environment = null;
      if (this.viewmodelScene) this.viewmodelScene.environment = null;
      this.scene.background = this.clayBg;
      this.scene.fog = null;
    }
    this._onResize();
    // Re-warm shaders cleanly post-context-restore so first resumed gameplay frames stay stutter-free!
    if (!this.clayMode) {
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.viewmodelScene, this.viewmodelCamera);
    }
  }

  dispose() {
    if (this._onResizeBound) window.removeEventListener("resize", this._onResizeBound);
    if (this._onContextLostBound) this.canvas.removeEventListener("webglcontextlost", this._onContextLostBound);
    if (this._onContextRestoredBound) this.canvas.removeEventListener("webglcontextrestored", this._onContextRestoredBound);
    const disposedTex = new Set();
    const disposeTex = (t) => {
      if (t && typeof t.dispose === "function" && !disposedTex.has(t)) {
        disposedTex.add(t);
        t.dispose();
      }
    };
    const disposedMats = new Set();
    const disposeMat = (m) => {
      if (!m || disposedMats.has(m)) return;
      disposedMats.add(m);
      for (const k of ["map", "normalMap", "bumpMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap"]) {
        if (m[k]) disposeTex(m[k]);
      }
      if (m.uniforms) {
        for (const u of Object.values(m.uniforms)) {
          if (u && u.value && u.value.isTexture) disposeTex(u.value);
        }
      }
      if (typeof m.dispose === "function") m.dispose();
    };
    const disposedGeos = new Set();
    const disposeTree = (root) => {
      if (!root) return;
      root.traverse((obj) => {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) disposeMat(m);
        }
      });
    };
    disposeTree(this.scene);
    disposeTree(this.viewmodelScene);
    for (const root of Object.values(this.assets || {})) disposeTree(root);
    for (const mat of (this.savedMaterials ? this.savedMaterials.values() : [])) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) disposeMat(m);
    }
    this.savedMaterials?.clear();
    for (const tex of Object.values(this.textures || {})) {
      if (tex && tex.isTexture) disposeTex(tex);
    }
    for (const m of [this.clayMat, this.clayGlassMat, this.aimRingMat, this.tpuShader, this.fireShader, this.stoveGlassShader, this.skyMat, this.gpuSnowMat, this.emberMat]) {
      disposeMat(m);
    }
    if (this._envDayRT) {
      this._envDayRT.dispose();
      this._envDayRT = null;
    }
    if (this._envNightRT) {
      this._envNightRT.dispose();
      this._envNightRT = null;
    }
    if (this._envInteriorRT) {
      this._envInteriorRT.dispose();
      this._envInteriorRT = null;
    }
    disposeTex(this.envDay);
    disposeTex(this.envNight);
    disposeTex(this.envInterior);
    disposeTex(this._sharedAoTexExt);
    disposeTex(this._sharedAoTexInt);
    for (const m of (this._aoMatCache ? this._aoMatCache.values() : [])) disposeMat(m);
    this._aoMatCache?.clear();
    if (this._sharedAoGeo && !disposedGeos.has(this._sharedAoGeo)) {
      disposedGeos.add(this._sharedAoGeo);
      this._sharedAoGeo.dispose();
    }
    if (this.snow?.geometry && !disposedGeos.has(this.snow.geometry)) {
      disposedGeos.add(this.snow.geometry);
      this.snow.geometry.dispose();
    }
    if (this.snow?.material) disposeMat(this.snow.material);
    for (const l of [
      this.sunLight,
      this.lanternShadowSpot,
      this.stoveHearthSpot,
      this.spillRightLight,
      this.spillFrontLight,
      this.lanternLight1,
      this.lanternLight2,
      this.ceilingWarmLight,
      this.interiorBounceLight,
      this.stoveLight,
      this.stoveBounceLight,
      this.burnerLight,
      this.dogRimLight,
      this.cabinPorchLight,
      this.windowMoonFillL,
      this.windowMoonFillR,
    ]) {
      if (l && typeof l.dispose === "function") l.dispose();
    }
    if (this.gtaoPass) this.gtaoPass.dispose();
    if (this.bloomPass) this.bloomPass.dispose();
    if (this.outputPass) this.outputPass.dispose();
    if (this.composer) this.composer.dispose();
    if (this._composerRT) this._composerRT.dispose();
    if (this.renderer.renderLists) this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }

  setUserFov(fov) {
    this.userFov = Math.max(48, Math.min(82, Number(fov) || 56));
  }

  setReduceMotion(flag) {
    this.reduceMotion = Boolean(flag);
  }

  setGraphicsQuality(quality) {
    this.graphicsQuality = quality === "medium" ? "medium" : "high";
    if (this.gtaoPass) this.gtaoPass.enabled = this.graphicsQuality !== "medium";
    if (this.fireShader?.uniforms?.uQualitySteps) {
      this.fireShader.uniforms.uQualitySteps.value = this.graphicsQuality === "medium" ? 18 : 38;
    }
  }

  getProjectedPoint(pt) {
    if (!pt) return null;
    this._projVec.set(pt.x, pt.y, pt.z).project(this.camera);
    const onScreen =
      this._projVec.z >= -1 &&
      this._projVec.z <= 1 &&
      Math.abs(this._projVec.x) <= 0.96 &&
      Math.abs(this._projVec.y) <= 0.96;
    return {
      x: Number(this._projVec.x.toFixed(3)),
      y: Number(this._projVec.y.toFixed(3)),
      z: Number(this._projVec.z.toFixed(3)),
      onScreen,
    };
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.viewmodelCamera) {
      this.viewmodelCamera.aspect = w / h;
      this.viewmodelCamera.updateProjectionMatrix();
    }
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    if (this.gtaoPass) this.gtaoPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  }

  _buildEnvironments(skipDispose = false) {
    if (!skipDispose) {
      if (this._envDayRT) this._envDayRT.dispose();
      if (this._envNightRT) this._envNightRT.dispose();
      if (this._envInteriorRT) this._envInteriorRT.dispose();
      if (this.envDay) this.envDay.dispose();
      if (this.envNight) this.envNight.dispose();
      if (this.envInterior) this.envInterior.dispose();
    }
    this._envDayRT = null;
    this._envNightRT = null;
    this._envInteriorRT = null;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const disposeTempScene = (sc) => {
      sc.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    };

    // 1. Overcast Alpine Daylight Environment with Dark Pine Timberline Horizon (metallic dark/light contrast on stainless chimney & shovel!)
    const dayEnv = new THREE.Scene();
    dayEnv.background = new THREE.Color("#b4c3d4");
    const dayTop = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({ color: "#f0f6fd", side: THREE.DoubleSide })
    );
    dayTop.position.set(0, 8, 0);
    dayTop.rotation.x = Math.PI * 0.5;
    dayEnv.add(dayTop);
    const daySide = new THREE.Mesh(
      new THREE.SphereGeometry(14, 16, 12),
      new THREE.MeshBasicMaterial({ color: "#a8bacd", side: THREE.BackSide })
    );
    dayEnv.add(daySide);
    // Dark alpine pine timberline ring + contrasting bright overcast sky gap panels so cylindrical stainless steel gleams metallic!
    const dayPineBand = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 11.5, 5.2, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: "#1d2732", side: THREE.BackSide })
    );
    dayPineBand.position.set(0, 0.4, 0);
    dayEnv.add(dayPineBand);
    for (const [px, pz, ry] of [[6.5, 5.5, -0.75], [-7.0, 4.5, 0.95]]) {
      const skyGap = new THREE.Mesh(
        new THREE.PlaneGeometry(4.2, 6.4),
        new THREE.MeshBasicMaterial({ color: "#f6fbff", side: THREE.DoubleSide })
      );
      skyGap.position.set(px, 2.2, pz);
      skyGap.rotation.y = ry;
      dayEnv.add(skyGap);
    }
    const dayFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({ color: "#8094a8", side: THREE.DoubleSide })
    );
    dayFloor.position.set(0, -4.5, 0);
    dayFloor.rotation.x = -Math.PI * 0.5;
    dayEnv.add(dayFloor);
    this._envDayRT = pmrem.fromScene(dayEnv, 0.04);
    this.envDay = this._envDayRT.texture;
    disposeTempScene(dayEnv);

    // 2. Deep Midnight Blue-Hour Exterior Twilight Environment (strong dark-cobalt contrast!)
    const nightEnv = new THREE.Scene();
    nightEnv.background = new THREE.Color("#0b152a");
    const moonCard = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshBasicMaterial({ color: "#34528a", side: THREE.DoubleSide })
    );
    moonCard.position.set(-7, 8, 5);
    moonCard.lookAt(0, 0, 0);
    nightEnv.add(moonCard);
    const warmSpillCard = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 8),
      new THREE.MeshBasicMaterial({ color: "#5e3e1e", side: THREE.DoubleSide })
    );
    warmSpillCard.position.set(6, 1.5, 4);
    warmSpillCard.lookAt(0, 0, 0);
    nightEnv.add(warmSpillCard);
    this._envNightRT = pmrem.fromScene(nightEnv, 0.05);
    this.envNight = this._envNightRT.texture;
    disposeTempScene(nightEnv);

    // 3. Crisp Dual-Tone Interior Studio Environment (Round 9):
    // High-contrast cool-silver snow-window reflection cards opposite localized warm tungsten lantern cards
    // so 304 brushed stainless steel (WOOD&BURN stove + IGT table) gleams unmistakably silver-metallic!
    const intEnv = new THREE.Scene();
    intEnv.background = new THREE.Color("#14171d");
    const intDome = new THREE.Mesh(
      new THREE.SphereGeometry(14, 18, 12),
      new THREE.MeshBasicMaterial({ color: "#1c2026", side: THREE.BackSide })
    );
    intEnv.add(intDome);
    const intCeil = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshBasicMaterial({ color: "#34322e", side: THREE.DoubleSide })
    );
    intCeil.position.set(0, 6.2, 0.5);
    intCeil.rotation.x = Math.PI * 0.5;
    intEnv.add(intCeil);
    // Balanced soft studio fill opposite warm tungsten cards (toned down overhead card kills blinding white IGT table hotspot!)
    const intSilverTop = new THREE.Mesh(
      new THREE.PlaneGeometry(5.8, 3.4),
      new THREE.MeshBasicMaterial({ color: "#4a5360", side: THREE.DoubleSide })
    );
    intSilverTop.position.set(1.4, 5.4, 3.8);
    intSilverTop.lookAt(0, 0, 0);
    intEnv.add(intSilverTop);
    const intLanternA = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 2.4),
      new THREE.MeshBasicMaterial({ color: "#c49452", side: THREE.DoubleSide })
    );
    intLanternA.position.set(-1.2, 5.0, 2.2);
    intLanternA.lookAt(0, 0, 0);
    intEnv.add(intLanternA);
    const intLanternB = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 2.0),
      new THREE.MeshBasicMaterial({ color: "#b07c3c", side: THREE.DoubleSide })
    );
    intLanternB.position.set(0.8, 4.8, -4.8);
    intLanternB.lookAt(0, 0, 0);
    intEnv.add(intLanternB);
    const intWinL = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 2.6),
      new THREE.MeshBasicMaterial({ color: "#343c48", side: THREE.DoubleSide })
    );
    intWinL.position.set(-8.5, 2.2, 2.2);
    intWinL.lookAt(0, 0, 0);
    intEnv.add(intWinL);
    const intWinR = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 2.6),
      new THREE.MeshBasicMaterial({ color: "#38414e", side: THREE.DoubleSide })
    );
    intWinR.position.set(8.5, 2.2, 2.2);
    intWinR.lookAt(0, 0, 0);
    intEnv.add(intWinR);
    const intWarm = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 2.4),
      new THREE.MeshBasicMaterial({ color: "#b86b28", side: THREE.DoubleSide })
    );
    intWarm.position.set(4.2, 1.5, -4.2);
    intWarm.lookAt(0, 0, 0);
    intEnv.add(intWarm);
    this._envInteriorRT = pmrem.fromScene(intEnv, 0.035);
    this.envInterior = this._envInteriorRT.texture;
    disposeTempScene(intEnv);

    pmrem.dispose();
    if (this.interiorEnvMats && this.interiorEnvMats.length > 0) {
      for (const m of this.interiorEnvMats) {
        m.envMap = this.envInterior;
        m.needsUpdate = true;
      }
    }
    this.scene.environment = this.envDay;
    if (this.viewmodelScene) this.viewmodelScene.environment = this.envDay;
    this.activeEnv = "day";
  }

  _setupLights() {
    this.hemiLight = new THREE.HemisphereLight("#e8eff8", "#95a6ba", 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight("#f0f5fc", 0.56);
    this.sunLight.position.set(-9, 15, 10);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.autoUpdate = false;
    this.sunLight.shadow.needsUpdate = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1.0;
    this.sunLight.shadow.camera.far = 36.0;
    const d = 12.5;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.009;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight("#7ca4e0", 0.32);
    this.rimLight.position.set(11, 8, -11);
    this.scene.add(this.rimLight);

    // 2550K Molten-Amber Tungsten Lanterns + Tight-Frustum Shadow Spots (low normalBias=0.006 -> grounded contact shadows!)
    this.lanternShadowSpot = new THREE.SpotLight("#ffd494", 0.0, 8.8, Math.PI * 0.46, 0.88, 1.45);
    this.lanternShadowSpot.position.set(-0.08, 2.04, 0.65);
    this.lanternShadowSpot.target.position.set(0.0, 0.0, 0.25);
    this.lanternShadowSpot.castShadow = true;
    this.lanternShadowSpot.shadow.autoUpdate = false;
    this.lanternShadowSpot.shadow.mapSize.set(1024, 1024);
    this.lanternShadowSpot.shadow.camera.near = 0.25;
    this.lanternShadowSpot.shadow.camera.far = 4.6;
    this.lanternShadowSpot.shadow.bias = -0.00035;
    this.lanternShadowSpot.shadow.normalBias = 0.006;
    this.scene.add(this.lanternShadowSpot, this.lanternShadowSpot.target);

    this.stoveHearthSpot = new THREE.SpotLight("#ff8022", 0.0, 6.2, Math.PI * 0.44, 0.84, 1.65);
    this.stoveHearthSpot.position.set(CONFIG.tent.stovePos.x - 0.18, 0.42, CONFIG.tent.stovePos.z + 0.20);
    this.stoveHearthSpot.target.position.set(-0.55, 0.10, -0.35);
    this.stoveHearthSpot.castShadow = true;
    this.stoveHearthSpot.shadow.autoUpdate = false;
    this.stoveHearthSpot.shadow.mapSize.set(1024, 1024);
    this.stoveHearthSpot.shadow.camera.near = 0.20;
    this.stoveHearthSpot.shadow.camera.far = 3.8;
    this.stoveHearthSpot.shadow.bias = -0.0004;
    this.stoveHearthSpot.shadow.normalBias = 0.006;
    this.scene.add(this.stoveHearthSpot, this.stoveHearthSpot.target);

    this.lanternLight1 = new THREE.PointLight("#ffd088", 0.0, 10.5, 1.5);
    this.lanternLight1.position.set(-0.08, 1.92, 0.72);
    this.scene.add(this.lanternLight1);

    this.lanternLight2 = new THREE.PointLight("#ffc87a", 0.0, 8.4, 1.55);
    this.lanternLight2.position.set(0.0, 1.72, -1.02);
    this.scene.add(this.lanternLight2);

    // Soft warm upward ceiling fill light so pitched interior canvas ridge glows golden-olive around hanging lanterns (Target 04!)
    this.ceilingWarmLight = new THREE.PointLight("#ffb65c", 0.0, 5.4, 1.65);
    this.ceilingWarmLight.position.set(-0.06, 2.02, 0.55);
    this.scene.add(this.ceilingWarmLight);

    // Subtle warm golden canvas bounce fill inside Room 1/2 (kept low for rich Target 04 ceiling chiaroscuro!)
    this.interiorBounceLight = new THREE.PointLight("#ffa248", 0.0, 6.4, 1.65);
    this.interiorBounceLight.position.set(-0.18, 1.05, 0.12);
    this.scene.add(this.interiorBounceLight);

    // Cool nocturnal alpine moonlight window bounce entering Room 1 left & right TPU windows (Target 04 blue-vs-gold chiaroscuro!)
    this.windowMoonFillL = new THREE.PointLight("#4e84d4", 0.0, 3.6, 1.75);
    this.windowMoonFillL.position.set(-1.54, 1.04, 0.45);
    this.scene.add(this.windowMoonFillL);

    this.windowMoonFillR = new THREE.PointLight("#548ad8", 0.0, 3.6, 1.75);
    this.windowMoonFillR.position.set(1.54, 1.04, 0.85);
    this.scene.add(this.windowMoonFillR);

    // Firelight tucked back INSIDE the stove firebox (z - 0.04 -> ZERO front-glass hotspot!) + low warm hearth bounce
    this.stoveLight = new THREE.PointLight("#ff7c20", 0.0, 7.6, 1.55);
    this.stoveLight.position.set(CONFIG.tent.stovePos.x, 0.39, CONFIG.tent.stovePos.z - 0.04);
    this.scene.add(this.stoveLight);

    this.stoveBounceLight = new THREE.PointLight("#ff8a2e", 0.0, 5.2, 1.6);
    this.stoveBounceLight.position.set(CONFIG.tent.stovePos.x - 0.62, 0.44, CONFIG.tent.stovePos.z + 0.62);
    this.scene.add(this.stoveBounceLight);

    // Localized cobalt-blue gas burner glow strictly beneath ramen skillet (Target 04 crisp electric-blue grate reflection!)
    this.burnerLight = new THREE.PointLight("#2c8eff", 0.0, 0.54, 2.0);
    this.burnerLight.position.set(CONFIG.tent.kitchenPos.x, 0.556, CONFIG.tent.kitchenPos.z);
    this.scene.add(this.burnerLight);

    // Target-05 shadow-casting golden SpotLight spilling out right window onto snow & casting peeking dog's real shadow!
    // Clamped distance=4.6 keeps distant exterior woodpile (2.76, -1.05) naturally in cool blue moonlight (Visual P1-8!)
    this.spillRightLight = new THREE.SpotLight("#ff9c34", 0.0, 4.6, 1.10, 0.92, 1.85);
    this.spillRightLight.position.set(1.52, 0.96, 1.08);
    this.spillRightLight.target.position.set(3.55, 0.02, 1.08);
    this.spillRightLight.castShadow = true;
    this.spillRightLight.shadow.autoUpdate = false;
    this.spillRightLight.shadow.mapSize.set(512, 512);
    this.spillRightLight.shadow.camera.near = 0.20;
    this.spillRightLight.shadow.camera.far = 4.6;
    this.spillRightLight.shadow.bias = -0.0005;
    this.spillRightLight.shadow.normalBias = 0.012;
    this.scene.add(this.spillRightLight, this.spillRightLight.target);

    this.spillFrontLight = new THREE.SpotLight("#ffa840", 0.0, 6.2, 0.88, 0.90, 1.80);
    this.spillFrontLight.position.set(0.0, 1.14, 1.95);
    this.spillFrontLight.target.position.set(0.0, 0.0, 4.10);
    this.scene.add(this.spillFrontLight, this.spillFrontLight.target);

    // Warm golden rim illuminating peeking pup's heather-oatmeal knit & fluffy profile!
    this.dogRimLight = new THREE.PointLight("#ffba58", 0.0, 3.6, 1.70);
    this.dogRimLight.position.set(2.36, 0.84, 1.44);
    this.scene.add(this.dogRimLight);

    // Subtle warm alpine porch spill on distant pine-hollow cabin
    this.cabinPorchLight = new THREE.PointLight("#e88428", 0.0, 5.2, 1.80);
    this.cabinPorchLight.position.set(12.0, 1.2, -3.5);
    this.scene.add(this.cabinPorchLight);

    this.clayKey = new THREE.DirectionalLight("#ffffff", 0.0);
    this.clayKey.position.set(6, 11, 8);
    this.scene.add(this.clayKey);
    this.clayFill = new THREE.HemisphereLight("#edf1f6", "#bcc4ce", 0.0);
    this.scene.add(this.clayFill);
  }

  _buildDiegeticPadOutline() {
    const grp = new THREE.Group();
    const pb = CONFIG.world.padBounds;
    const pegMat = new THREE.MeshStandardMaterial({ color: "#58422c", roughness: 0.86 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: "#b89c74", roughness: 0.90 });
    const corners = [
      [pb.minX, pb.minZ],
      [pb.maxX, pb.minZ],
      [pb.maxX, pb.maxZ],
      [pb.minX, pb.maxZ],
    ];
    this.padPegs = [];
    for (const [cx, cz] of corners) {
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.011, 0.30, 8), pegMat);
      peg.castShadow = true;
      peg.userData = { cx, cz };
      grp.add(peg);
      this.padPegs.push(peg);
    }
    // Single batched InstancedMesh for all 24 sagging catenary braided hemp pad rope tubes (24 draws -> 1 draw!)
    this.padRopeSubSegs = 6;
    const tubeGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 1.0, 6);
    this.padRopeInstMesh = new THREE.InstancedMesh(tubeGeo, ropeMat, 4 * this.padRopeSubSegs);
    this.padRopeInstMesh.castShadow = true;
    this.padRopeInstMesh.frustumCulled = false;
    grp.add(this.padRopeInstMesh);
    return grp;
  }

  _buildShovelAimRing() {
    // High-resolution 24x24 terrain-conforming 4-arc tactical surveyor aim ring
    const segs = 24;
    const size = 1.04;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI * 0.5);
    this.aimRingMat = createDiegeticAimRingMaterial();
    const ring = new THREE.Mesh(geo, this.aimRingMat);
    ring.renderOrder = 3;
    ring.frustumCulled = false;
    ring.visible = false;
    ring.userData = { segs, halfSize: size * 0.5, gtaoIgnore: true };
    return ring;
  }

  _updateShovelAimRingTerrain(cx, cz) {
    const snap = this._aimRingSnap;
    if (Math.abs(cx - snap.x) < 0.004 && Math.abs(cz - snap.z) < 0.004 && snap.snowVer === this.snow.heightVersion) {
      return;
    }
    snap.x = cx;
    snap.z = cz;
    snap.snowVer = this.snow.heightVersion;
    const { segs, halfSize } = this.shovelAimRing.userData;
    const pos = this.shovelAimRing.geometry.attributes.position;
    let idx = 0;
    for (let iz = 0; iz <= segs; iz++) {
      const vz = (iz / segs) * 2 - 1;
      const wz = cz + vz * halfSize;
      for (let ix = 0; ix <= segs; ix++) {
        const vx = (ix / segs) * 2 - 1;
        const wx = cx + vx * halfSize;
        const h = this.snow.sampleHeight(wx, wz);
        pos.setXYZ(idx++, wx, h + 0.026, wz);
      }
    }
    pos.needsUpdate = true;
  }

  _makeContactShadowDecal(rx, rz, opacity = 0.42, isInterior = false) {
    // True MultiplyBlending AO decals: warm umber-charcoal on interior rug (ZERO blue blob under curled dog!), cool glacier on exterior snow!
    if (!this._sharedAoGeo) {
      this._sharedAoGeo = new THREE.PlaneGeometry(1, 1);
    }
    const buildMulTex = (rC, gC, bC, strength) => {
      const c = document.createElement("canvas");
      c.width = 128;
      c.height = 128;
      const g = c.getContext("2d");
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, 128, 128);
      const gr = g.createRadialGradient(64, 64, 10, 64, 64, 62);
      const r0 = Math.round(255 * (1 - strength) + rC * strength);
      const g0 = Math.round(255 * (1 - strength) + gC * strength);
      const b0 = Math.round(255 * (1 - strength) + bC * strength);
      const sMid = strength * 0.45;
      const r1 = Math.round(255 * (1 - sMid) + rC * sMid);
      const g1 = Math.round(255 * (1 - sMid) + gC * sMid);
      const b1 = Math.round(255 * (1 - sMid) + bC * sMid);
      gr.addColorStop(0, `rgb(${r0},${g0},${b0})`);
      gr.addColorStop(0.58, `rgb(${r1},${g1},${b1})`);
      gr.addColorStop(1, "rgb(255,255,255)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    };
    if (isInterior && !this._sharedAoTexInt) {
      this._sharedAoTexInt = buildMulTex(42, 34, 28, 0.72);
    }
    if (!isInterior && !this._sharedAoTexExt) {
      this._sharedAoTexExt = buildMulTex(48, 60, 78, 0.58);
    }
    const tex = isInterior ? this._sharedAoTexInt : this._sharedAoTexExt;
    const opClamped = Math.min(1.0, opacity * 1.35);
    const cacheKey = `${isInterior ? "i" : "e"}_${Math.round(opClamped * 20)}`;
    let mat = this._aoMatCache.get(cacheKey);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: opClamped,
        blending: THREE.MultiplyBlending,
        premultipliedAlpha: true,
        depthWrite: false,
      });
      this._aoMatCache.set(cacheKey, mat);
    }
    const m = new THREE.Mesh(this._sharedAoGeo, mat);
    m.scale.set(rx * 2, rz * 2, 1);
    m.rotation.x = -Math.PI * 0.5;
    m.renderOrder = 1;
    m.userData.gtaoIgnore = true;
    return m;
  }

  _createBatchedBillboardLayer(count, tex, { renderOrder = 5, useFog = false, mode = 0, seeds = null, origins = null, originOffset = null } = {}) {
    // 100% GPU-driven instanced camera-facing billboard layer (ZERO CPU loops, ZERO per-frame VBO uploads!)
    // mode: 0 = blowing blizzard spindrift, 1 = ramen steam, 2 = kettle steam, 3 = chimney woodsmoke
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    geo.instanceCount = count;
    base.dispose();

    const seedArr = seeds || new Float32Array(count * 4);
    const origArr = origins || new Float32Array(count * 3);
    geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seedArr, 4));
    geo.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(origArr, 3));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: tex },
        uMode: { value: mode },
        uTime: { value: 0.0 },
        uWind: { value: 0.8 },
        uWindDir: { value: new THREE.Vector2(1.0, 0.0) },
        uAlpha: { value: 0.35 },
        uTwilight: { value: 0.0 },
        uFireInt: { value: 0.0 },
        uTentUp: { value: 0.0 },
        uOrigin: { value: originOffset ? originOffset.clone() : new THREE.Vector3() },
        uFogColor: { value: new THREE.Color("#a8b8c9") },
        uFogDensity: { value: useFog ? 0.05 : 0.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        attribute vec3 aOrigin;
        uniform int uMode;
        uniform float uTime;
        uniform float uWind;
        uniform vec2 uWindDir;
        uniform float uAlpha;
        uniform float uTwilight;
        uniform float uFireInt;
        uniform float uTentUp;
        uniform vec3 uOrigin;
        varying vec2 vUv;
        varying vec4 vColA;
        varying float vFogDepth;
        void main() {
          vUv = uv;
          vec3 center = vec3(0.0);
          vec2 sc = vec2(1.0);
          float rotA = 0.0;
          vec3 col = vec3(1.0);
          float alpha = 0.0;

          if (uMode == 0) {
            // Spindrift drifting ground mist wrapped in [-11, 11]
            vec2 xz = aOrigin.xz + uWindDir * (aSeed.z * uWind * uTime);
            xz = mod(xz + 11.0, 22.0) - 11.0;
            float inTent = step(0.5, uTentUp) * step(abs(xz.x), 2.25) * step(abs(xz.y), 2.65);
            center = vec3(xz.x, aOrigin.y + sin(uTime * 1.4 + aSeed.x) * 0.08, xz.y);
            sc = vec2(aSeed.y, aSeed.w);
            col = vec3(0.86 - 0.50 * uTwilight, 0.91 - 0.44 * uTwilight, 0.97 - 0.30 * uTwilight);
            alpha = (1.0 - inTent) * uAlpha * (0.72 + 0.28 * sin(uTime * 0.9 + aSeed.x));
          } else if (uMode == 1) {
            // Delicate curling culinary ramen steam wisps (local to campKitchen)
            float age = fract(uTime * 0.34 + aSeed.x);
            float wob = aSeed.y;
            float curlX = sin(age * 5.2 + wob) * (0.020 + 0.052 * age) + age * 0.024;
            float curlZ = cos(age * 4.6 + wob * 1.3) * (0.016 + 0.044 * age);
            center = vec3(curlX * 1.45, 0.626 + age * 0.26, curlZ * 1.45);
            float s = 0.052 + pow(age, 0.82) * 0.108;
            sc = vec2(s * 0.96, s * 1.42);
            rotA = sin(age * 2.4 + wob) * 0.48;
            float fade = sin(age * 3.14159265) * pow(1.0 - age, 0.78);
            col = vec3(1.0, 0.96, 0.89);
            alpha = 0.135 * fade * uAlpha;
          } else if (uMode == 2) {
            // Whistling kettle spout steam wisps (local to woodStove)
            float age = fract(uTime * 0.42 + aSeed.x);
            float wob = aSeed.y;
            center = vec3(
              -0.22 - age * 0.075 + sin(age * 6.0 + wob) * 0.018 * age,
              0.682 + age * 0.22,
              0.01 + cos(age * 5.2 + wob) * 0.016 * age
            );
            float s = 0.034 + pow(age, 0.78) * 0.082;
            sc = vec2(s * 0.90, s * 1.32);
            rotA = sin(age * 2.2 + wob) * 0.40;
            float fade = sin(age * 3.14159265) * pow(1.0 - age, 0.75);
            col = vec3(1.0, 0.96, 0.89);
            alpha = 0.13 * fade * uAlpha;
          } else {
            // S-curve wind-sheared chimney woodsmoke plume (local to tentGroup)
            float age = fract(uTime * 0.18 + aSeed.x);
            float swirl = aSeed.y;
            float riseY = 2.74 + age * 2.45 + sin(age * 5.2 + swirl) * 0.14 * age;
            float drift = pow(age, 1.10) * (1.85 + 1.55 * max(0.55, uWind));
            float sCurve = sin(age * 2.5 + swirl * 0.22) * 0.28 * age;
            float turbX = sin(age * 5.8 + swirl) * (0.06 + 0.24 * age) + sCurve;
            float turbZ = cos(age * 5.2 + swirl) * (0.06 + 0.20 * age);
            center = vec3(
              uOrigin.x + (uWindDir.x * 0.72 + 0.34) * drift + turbX,
              riseY,
              uOrigin.z + (uWindDir.y * 0.45 - 0.42) * drift + turbZ
            );
            float s = 0.20 + pow(age, 0.74) * 1.24;
            sc = vec2(s * 1.52, s * 0.90);
            rotA = swirl + age * 2.1;
            float fadeIn = min(1.0, age * 7.5);
            float fadeOut = pow(max(0.0, 1.0 - age), 1.38);
            float shade = 0.84 + 0.14 * sin(swirl);
            float flueWarm = max(0.0, 1.0 - age / 0.18) * uTwilight * uFireInt * 0.36;
            vec3 dayCol = vec3(0.46, 0.50, 0.56) * shade;
            vec3 twCol = vec3(
              min(1.0, (0.76 - 0.12 * uTwilight) * shade + flueWarm),
              min(1.0, (0.82 - 0.08 * uTwilight) * shade + flueWarm * 0.52),
              (0.92 - 0.04 * uTwilight) * shade
            );
            col = mix(dayCol, twCol, smoothstep(0.28, 0.42, uTwilight));
            alpha = (0.34 + 0.16 * uFireInt) * fadeIn * fadeOut * uAlpha;
          }

          vColA = vec4(col, alpha);
          if (alpha <= 0.002) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vFogDepth = 0.0;
            return;
          }
          float ca = cos(rotA), sa = sin(rotA);
          vec2 local = vec2(position.x * sc.x, position.y * sc.y);
          vec2 rot = vec2(local.x * ca - local.y * sa, local.x * sa + local.y * ca);
          vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
          mvCenter.xy += rot;
          vFogDepth = -mvCenter.z;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec4 vColA;
        varying float vFogDepth;
        void main() {
          if (vColA.a <= 0.002) discard;
          vec4 t = texture2D(uMap, vUv);
          float a = t.a * vColA.a;
          if (a <= 0.004) discard;
          vec3 col = t.rgb * vColA.rgb;
          if (uFogDensity > 0.0001) {
            float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
            col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));
          }
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.userData.gtaoIgnore = true;
    this.batchedBillboards.push(mesh);
    return { mesh, mat, useFog };
  }

  _setupParticles() {
    // 1. 100% GPU 3-Tier Blizzard Snowfall (16,500 wind-sheared streaks + mid flakes + varied bokeh!)
    const snowCount = 16500;
    const snowPos = new Float32Array(snowCount * 3);
    const snowSeed = new Float32Array(snowCount * 3);
    const rng = seededRand(909);
    for (let i = 0; i < snowCount; i++) {
      snowPos[i * 3] = (rng() - 0.5) * 28;
      snowPos[i * 3 + 1] = rng() * 12;
      snowPos[i * 3 + 2] = (rng() - 0.5) * 28;
      snowSeed[i * 3] = rng();
      snowSeed[i * 3 + 1] = rng() * 6.28;
      snowSeed[i * 3 + 2] = rng() * 6.28;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
    snowGeo.setAttribute("aSeed", new THREE.BufferAttribute(snowSeed, 3));
    this.gpuSnowMat = createGPUBlizzardSnowMaterial(this.textures.snowFlakeSprite || this.textures.softParticle);
    this.snowParticles = new THREE.Points(snowGeo, this.gpuSnowMat);
    this.snowParticles.frustumCulled = false;
    this.particlesGroup.add(this.snowParticles);

    // 1B. 100% GPU-animated low-altitude blowing blizzard spindrift layer (1 draw call, ZERO CPU updates!)
    const spinSeeds = new Float32Array(16 * 4);
    const spinOrigins = new Float32Array(16 * 3);
    for (let i = 0; i < 16; i++) {
      const sx = (rng() - 0.5) * 16;
      const sz = (rng() - 0.5) * 16;
      const sc = 2.6 + rng() * 2.2;
      spinOrigins[i * 3] = sx;
      spinOrigins[i * 3 + 1] = 0.72 + rng() * 0.48;
      spinOrigins[i * 3 + 2] = sz;
      spinSeeds[i * 4] = rng() * 6.28;
      spinSeeds[i * 4 + 1] = sc * 1.65;
      spinSeeds[i * 4 + 2] = 1.9 + rng() * 1.4;
      spinSeeds[i * 4 + 3] = sc * 0.62;
    }
    this.spindriftLayer = this._createBatchedBillboardLayer(16, this.textures.cloudPuff, {
      renderOrder: 2,
      useFog: true,
      mode: 0,
      seeds: spinSeeds,
      origins: spinOrigins,
    });
    this.particlesGroup.add(this.spindriftLayer.mesh);

    // 2. Single-draw InstancedMesh Irregular Jagged Snow Chunks (64 meshes -> 1 draw call!)
    const chunkGeo = new THREE.DodecahedronGeometry(0.042, 0);
    const cPos = chunkGeo.attributes.position;
    for (let i = 0; i < cPos.count; i++) {
      const f = 0.65 + 0.65 * Math.abs(Math.sin(i * 12.7 + 1.3));
      cPos.setXYZ(i, cPos.getX(i) * f, cPos.getY(i) * (0.55 + 0.5 * f), cPos.getZ(i) * f);
    }
    chunkGeo.computeVertexNormals();
    const chunkMat = new THREE.MeshStandardMaterial({ color: "#eef4fb", roughness: 0.86 });
    this.snowClumpInstMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, 64);
    this.snowClumpInstMesh.frustumCulled = false;
    this.snowClumpInstMesh.visible = false;
    this.snowClumpInstMesh.userData.gtaoIgnore = true;
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    this.snowClumps = [];
    for (let i = 0; i < 64; i++) {
      this.snowClumpInstMesh.setMatrixAt(i, zeroMat);
      this.snowClumps.push({
        active: false,
        x: 0, y: -99, z: 0,
        rx: 0, ry: 0, rz: 0,
        sx: 1, sy: 1, sz: 1,
        vx: 0, vy: 0, vz: 0,
        life: 1, maxLife: 0.65,
      });
    }
    this.snowClumpInstMesh.instanceMatrix.needsUpdate = true;
    this.particlesGroup.add(this.snowClumpInstMesh);
    this.clumpCursor = 0;

    // 3. Powdery Snow-Dust Spray Burst & Ice Chips (`Points` mist paired with chunks!)
    const sprayCount = 96;
    this.sprayPos = new Float32Array(sprayCount * 3);
    this.sprayState = Array.from({ length: sprayCount }, () => ({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 99, maxLife: 0.6 }));
    const sprayGeo = new THREE.BufferGeometry();
    const sprayAttr = new THREE.BufferAttribute(this.sprayPos, 3);
    sprayGeo.setAttribute("position", sprayAttr);
    this.sprayPoints = new THREE.Points(
      sprayGeo,
      new THREE.PointsMaterial({
        color: "#edf4fc",
        map: this.textures.softParticle,
        size: 0.24,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
    );
    this.sprayPoints.frustumCulled = false;
    this.particlesGroup.add(this.sprayPoints);
    this.sprayCursor = 0;

    // 4. Velocity-Stretched Swirling Additive Firebox Ember Sparks (64 rising heat streaks dancing up draft!)
    const emberCount = 64;
    this.emberPos = new Float32Array(emberCount * 3);
    this.emberHeat = new Float32Array(emberCount);
    this.emberState = Array.from({ length: emberCount }, () => ({
      x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, swirl: 0, life: 99, maxLife: 0.7,
    }));
    const emberGeo = new THREE.BufferGeometry();
    const emberPosAttr = new THREE.BufferAttribute(this.emberPos, 3);
    const emberHeatAttr = new THREE.BufferAttribute(this.emberHeat, 1);
    emberGeo.setAttribute("position", emberPosAttr);
    emberGeo.setAttribute("aHeat", emberHeatAttr);
    this.emberMat = createFireEmberMaterial();
    this.emberPoints = new THREE.Points(emberGeo, this.emberMat);
    this.emberPoints.frustumCulled = false;
    this.particlesGroup.add(this.emberPoints);
    this.emberCursor = 0;

    // 5. Cold Breath Exhalation + Indoor Smoke Haze Wisps (`Points`)
    const breathCount = 32;
    this.breathPos = new Float32Array(breathCount * 3);
    this.breathState = Array.from({ length: breathCount }, () => ({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 99 }));
    const breathGeo = new THREE.BufferGeometry();
    const breathAttr = new THREE.BufferAttribute(this.breathPos, 3);
    breathGeo.setAttribute("position", breathAttr);
    this.breathPoints = new THREE.Points(
      breathGeo,
      new THREE.PointsMaterial({
        color: "#e6effa",
        map: this.textures.softParticle,
        size: 0.22,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
      })
    );
    this.breathPoints.frustumCulled = false;
    this.particlesGroup.add(this.breathPoints);
    this.breathCursor = 0;
  }

  resetDynamicPools() {
    for (const c of this.snowClumps) {
      c.active = false;
      c.life = c.maxLife;
    }
    if (this.snowClumpInstMesh) {
      this.snowClumpInstMesh.visible = false;
    }
    this._clumpActive = false;
    for (const s of this.sprayState) {
      s.y = -99;
      s.life = 99;
    }
    for (const e of this.emberState) {
      e.y = -99;
      e.life = 99;
    }
    for (const b of this.breathState) {
      b.y = -99;
      b.life = 99;
    }
    this.lastSnowVersion = -1;
    this._lastPumpHoseY = undefined;
    this._lastMidSnowY = undefined;
    this._lastGuyKey = "";
    for (const stAo of this.stakeAoDecals || []) stAo.visible = false;
    this.sunShadowDirty = true;
    this.interiorShadowDirty = true;
  }

  async loadAssets() {
    const loader = new GLTFLoader();
    const manifest = [
      ["tent_2room", "assets/tent_2room.glb"],
      ["wood_stove", "assets/wood_stove.glb"],
      ["firewood_charred_bed", "assets/firewood_charred_bed.glb"],
      ["camp_kitchen", "assets/camp_kitchen.glb"],
      ["ramen_bowl_hero", "assets/ramen_bowl_hero.glb"],
      ["camp_storage_rack", "assets/camp_storage_rack.glb"],
      ["camp_cot_bedding", "assets/camp_cot_bedding.glb"],
      ["cot_wool_throw", "assets/cot_wool_throw.glb"],
      ["expedition_pelican_case", "assets/expedition_pelican_case.glb"],
      ["camp_lantern", "assets/camp_lantern.glb"],
      ["snow_shovel", "assets/snow_shovel.glb"],
      ["shovel_gloves", "assets/shovel_gloves.glb"],
      ["rubber_mallet", "assets/rubber_mallet.glb"],
      ["tent_bag", "assets/tent_bag.glb"],
      ["air_pump", "assets/air_pump.glb"],
      ["companion_dog_peeking", "assets/companion_dog_peeking.glb"],
      ["companion_dog_cozy", "assets/companion_dog_cozy.glb"],
      ["companion_dog_walk", "assets/companion_dog_walk.glb"],
      ["spruce_snow_a", "assets/spruce_snow_a.glb"],
      ["spruce_snow_b", "assets/spruce_snow_b.glb"],
      ["birch_bare", "assets/birch_bare.glb"],
      ["spruce_snow_a_lod1", "assets/spruce_snow_a_lod1.glb"],
      ["spruce_snow_b_lod1", "assets/spruce_snow_b_lod1.glb"],
      ["birch_bare_lod1", "assets/birch_bare_lod1.glb"],
      ["alpine_shrub", "assets/alpine_shrub.glb"],
      ["firewood_pile", "assets/firewood_pile.glb"],
      ["distant_cabin", "assets/distant_cabin.glb"],
    ];

    const sanitizeTangents = (root) => {
      root.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        const tan = o.geometry.attributes?.tangent;
        if (!tan) return;
        const norm = o.geometry.attributes?.normal;
        let fixed = false;
        for (let i = 0; i < tan.count; i++) {
          const tx = tan.getX(i), ty = tan.getY(i), tz = tan.getZ(i), tw = tan.itemSize >= 4 ? tan.getW(i) : 1.0;
          const lenSq = tx * tx + ty * ty + tz * tz;
          if (!Number.isFinite(lenSq) || lenSq < 1e-4 || !Number.isFinite(tw)) {
            const nx = norm ? norm.getX(i) : 0;
            const ny = norm ? norm.getY(i) : 1;
            const nz = norm ? norm.getZ(i) : 0;
            // Orthonormal fallback tangent perpendicular to vertex normal (eliminates normalize(0)=NaN in PBR normal mapping!)
            let ux = Math.abs(ny) < 0.9 ? 0 : 1;
            let uy = Math.abs(ny) < 0.9 ? 1 : 0;
            let uz = 0;
            let cx = uy * nz - uz * ny;
            let cy = uz * nx - ux * nz;
            let cz = ux * ny - uy * nx;
            const cl = Math.hypot(cx, cy, cz) || 1;
            tan.setXYZW(i, cx / cl, cy / cl, cz / cl, 1.0);
            fixed = true;
          }
        }
        if (fixed) tan.needsUpdate = true;
      });
    };

    await Promise.all(
      manifest.map(async ([key, url]) => {
        const gltf = await loader.loadAsync(url);
        sanitizeTangents(gltf.scene);
        this.assets[key] = gltf.scene;
      })
    );

    this._assembleWorld();
    // Pre-cache flat GTAO skip list once on boot (turns per-frame scene.traverse into a ~0.005ms flat array loop!)
    this._gtaoSkipList = [];
    this.scene.traverse((object) => {
      if (object.isPoints || object.isLine || object.isLine2 || object.isSprite || object.userData?.gtaoIgnore) {
        this._gtaoSkipList.push(object);
      }
    });
    // Pre-compile ALL scene shaders AND allocate shadow FBOs / composer targets once on boot -> ZERO runtime stutter!
    const visRestore = [
      [this.tentGroup, this.tentGroup.visible],
      [this.interiorGroup, this.interiorGroup.visible],
      [this.stakeBeaconGroup, this.stakeBeaconGroup.visible],
      [this.particlesGroup, this.particlesGroup.visible],
      [this.dogWalkMesh, this.dogWalkMesh.visible],
      [this.dogPeekingMesh, this.dogPeekingMesh.visible],
      [this.dogCozyMesh, this.dogCozyMesh.visible],
      [this.gasFlameMesh, this.gasFlameMesh.visible],
      [this.heldShovel, this.heldShovel?.visible],
      [this.heldMallet, this.heldMallet.visible],
      [this.viewmodelGroup, this.viewmodelGroup?.visible],
      [this.padOutline, this.padOutline?.visible],
      [this.worldShovelMesh, this.worldShovelMesh.visible],
      [this.airPumpMesh, this.airPumpMesh.visible],
      [this.tentBagMesh, this.tentBagMesh.visible],
      [this.shovelAimRing, this.shovelAimRing.visible],
      [this.valveBeacon, this.valveBeacon.visible],
      [this._guySegInst, this._guySegInst?.visible],
      [this._guyTensInst, this._guyTensInst?.visible],
      [this.stakeAoDecals?.[0], this.stakeAoDecals?.[0]?.visible],
      [this.smokeLayer?.mesh, this.smokeLayer?.mesh?.visible],
      [this.steamLayer?.mesh, this.steamLayer?.mesh?.visible],
      [this.kettleSteamLayer?.mesh, this.kettleSteamLayer?.mesh?.visible],
      [this.spindriftLayer?.mesh, this.spindriftLayer?.mesh?.visible],
      [this.breathPoints, this.breathPoints?.visible],
      [this.emberPoints, this.emberPoints?.visible],
      [this.sprayPoints, this.sprayPoints?.visible],
      [this.snowClumpInstMesh, this.snowClumpInstMesh?.visible],
      [this.lanternHaloSprites?.[0], this.lanternHaloSprites?.[0]?.visible],
      [this.tentSubMeshes?.tpu_door, this.tentSubMeshes?.tpu_door?.visible],
      [this.tentSubMeshes?.roof_snow, this.tentSubMeshes?.roof_snow?.visible],
      [this.woodpileLogMeshes?.[0], this.woodpileLogMeshes?.[0]?.visible],
      ...(this.fgFlameMeshes || []).map((fm) => [fm, fm.visible]),
    ];
    for (const [obj] of visRestore) {
      if (obj) obj.visible = true;
    }
    const prevFireInt = this.fireShader?.uniforms?.uIntensity?.value ?? 0;
    if (this.fireShader?.uniforms?.uIntensity) this.fireShader.uniforms.uIntensity.value = 0.85;
    const cullRestore = [];
    this.scene.traverse((o) => {
      if (o.isMesh || o.isSprite || o.isPoints) {
        cullRestore.push([o, o.frustumCulled]);
        o.frustumCulled = false;
      }
    });
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.viewmodelScene, this.viewmodelCamera);
    this.scene.environment = this.envNight;
    this.viewmodelScene.environment = this.envNight;
    this.renderer.compile(this.scene, this.camera);
    this.scene.environment = this.envInterior;
    this.renderer.compile(this.scene, this.camera);
    this.scene.environment = this.envDay;
    this.viewmodelScene.environment = this.envDay;
    // Pre-upload ALL 2K PBR textures (scene + viewmodel) to GPU during loading screen -> ZERO mid-gameplay texImage2D stutter!
    const uploaded = new Set();
    const warmTex = (tex) => {
      if (tex && tex.isTexture && !uploaded.has(tex)) {
        uploaded.add(tex);
        this.renderer.initTexture(tex);
      }
    };
    const warmRoot = (root) => {
      root.traverse((obj) => {
        if (!obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          warmTex(m.map);
          warmTex(m.normalMap);
          warmTex(m.bumpMap);
          warmTex(m.roughnessMap);
          warmTex(m.metalnessMap);
          warmTex(m.emissiveMap);
        }
      });
    };
    warmRoot(this.scene);
    warmRoot(this.viewmodelScene);
    // Execute 1 off-path warm-up render frame with sun + interior & right-window shadow spots active so ALL GPU FBOs & shaders pre-allocate during boot!
    this.sunLight.shadow.needsUpdate = true;
    this.lanternShadowSpot.intensity = 1.0;
    this.lanternShadowSpot.shadow.autoUpdate = true;
    this.lanternShadowSpot.shadow.needsUpdate = true;
    this.stoveHearthSpot.intensity = 1.0;
    this.stoveHearthSpot.shadow.autoUpdate = true;
    this.stoveHearthSpot.shadow.needsUpdate = true;
    this.spillRightLight.intensity = 1.0;
    this.spillRightLight.shadow.autoUpdate = true;
    this.spillRightLight.shadow.needsUpdate = true;
    const prevVmPass = this.viewmodelPass ? this.viewmodelPass.enabled : false;
    if (this.viewmodelPass) this.viewmodelPass.enabled = true;
    this.composer.render();
    if (this.viewmodelPass) this.viewmodelPass.enabled = prevVmPass;
    this.lanternShadowSpot.intensity = 0.0;
    this.lanternShadowSpot.shadow.autoUpdate = false;
    this.stoveHearthSpot.intensity = 0.0;
    this.stoveHearthSpot.shadow.autoUpdate = false;
    this.spillRightLight.intensity = 0.0;
    this.spillRightLight.shadow.autoUpdate = false;
    this.interiorShadowDirty = true;
    this.sunShadowDirty = true;
    this._spillShadowDirty = true;
    if (this.fireShader?.uniforms?.uIntensity) this.fireShader.uniforms.uIntensity.value = prevFireInt;
    for (const [o, prevCull] of cullRestore) {
      o.frustumCulled = prevCull;
    }
    for (const [obj, prev] of visRestore) {
      if (obj) obj.visible = prev;
    }
    this.loaded = true;
    return this.worldColliders;
  }

  _patchExteriorSnowDusting(mat, strength = 0.56) {
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vDustWorldN;\nvarying vec3 vDustWorldP;")
        .replace(
          "#include <worldpos_vertex>",
          "#include <worldpos_vertex>\nvDustWorldN = normalize(mat3(modelMatrix) * objectNormal);\nvDustWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;"
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vDustWorldN;\nvarying vec3 vDustWorldP;")
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          float snowN = 0.5 + 0.5 * sin(vDustWorldP.x * 16.0 + vDustWorldP.z * 13.0) * cos(vDustWorldP.z * 19.0 - vDustWorldP.x * 11.0);
          float topDust = smoothstep(0.56, 0.88, vDustWorldN.y) * smoothstep(0.24, 0.78, snowN) * ${strength.toFixed(2)};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.93, 0.98), topDust);
          `
        );
    };
    mat.customProgramCacheKey = () => `aaa-ext-snow-dust-${Math.round(strength * 100)}`;
  }

  _applyPBRUpgrades(root, hint, cloneMaterials = true) {
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const n = obj.name.toLowerCase();
      if (!obj.material) return;
      // Avoid orphaned material clones on meshes that receive dedicated ShaderMaterials or fresh MeshPhysicalMaterials (Game P2-7!)
      const skipClone =
        (hint === "tent" && (n.includes("tpu_windows") || n.includes("tpu_door"))) ||
        (hint === "stove" && n.includes("stove_glass")) ||
        hint === "meshy_dog" ||
        hint === "meshy_dog_peek" ||
        hint === "ramen";
      const mat = cloneMaterials && !skipClone ? obj.material.clone() : obj.material;
      if (cloneMaterials && !skipClone) obj.material = mat;

      if (hint === "tent") {
        if (
          n.includes("tent_inner_liner") ||
          n.includes("interior_divider_curtain") ||
          n.includes("interior_rear_flap") ||
          n.includes("rear_gear_pocket")
        ) {
          // Tactile matte interior woven ripstop duck canvas (Visual P1-7: reads as taut draped fabric, NOT smooth drywall!)
          mat.color.set("#ffffff");
          mat.map = this.textures.oliveCanvasMap;
          mat.normalMap = this.textures.oliveCanvasNormal;
          mat.normalScale = new THREE.Vector2(1.05, 1.05);
          mat.roughness = 0.92;
          mat.metalness = 0.0;
          mat.side = n.includes("tent_inner_liner") ? THREE.FrontSide : THREE.DoubleSide;
          obj.castShadow = !n.includes("tent_inner_liner");
          mat.needsUpdate = true;
        } else if (n.includes("window_webbing")) {
          // Dark matte charcoal toggle straps & Velcro window trim borders (authentic hardware contrast!)
          mat.color.set("#1b1e1c");
          mat.map = null;
          mat.roughness = 0.85;
          mat.metalness = 0.02;
          mat.needsUpdate = true;
        } else if (n.includes("boston_valve_flange")) {
          // Matte medium-grey circular welded PVC air-valve flange patch (Target 02 valve realism!)
          mat.color.set("#7d838b");
          mat.map = null;
          mat.roughness = 0.56;
          mat.metalness = 0.02;
          mat.needsUpdate = true;
        } else if (n.includes("boston_valve")) {
          // Satin dark charcoal vulcanized rubber valve collar & dangling tethered cap
          mat.color.set("#262a30");
          mat.map = null;
          mat.roughness = 0.56;
          mat.metalness = 0.04;
          mat.needsUpdate = true;
        } else if (n.includes("tent_shell") || n.includes("window_valances") || n.includes("door_drape")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.oliveCanvasMap;
          mat.normalMap = this.textures.oliveCanvasNormal;
          mat.normalScale = new THREE.Vector2(0.95, 0.95);
          mat.roughness = 0.91;
          mat.metalness = 0.0;
          mat.envMapIntensity = 0.32;
          mat.side = n.includes("tent_shell") ? THREE.FrontSide : THREE.DoubleSide;
          if (n.includes("window_valances") || n.includes("door_drape")) obj.castShadow = false;
          patchTentBacklitSubsurface(mat, this.tentBacklitUniforms);
          mat.needsUpdate = true;
        } else if (n.includes("tent_floor")) {
          // Weathered waterproof dark PVC-tarpaulin expedition groundsheet (ZERO flat untextured grey plastic!)
          mat.color.set("#ffffff");
          mat.map = this.textures.tentFloorMap;
          mat.normalMap = this.textures.tentFloorNormal;
          mat.normalScale = new THREE.Vector2(0.85, 0.85);
          mat.roughness = 0.74;
          mat.metalness = 0.02;
          obj.castShadow = false;
          mat.needsUpdate = true;
        } else if (n.includes("air_beams")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.airBeamMap;
          mat.normalMap = this.textures.airBeamNormal;
          mat.normalScale = new THREE.Vector2(0.28, 0.28);
          mat.bumpMap = null;
          mat.roughness = 0.84;
          mat.metalness = 0.01;
          // Pale stone-khaki twilight lift + frosted snow top-ridge dusting (Target 02 & Target 05!)
          mat.emissive = new THREE.Color("#766a56");
          mat.emissiveIntensity = 0.0;
          patchAirBeamFrost(mat, this.tentBacklitUniforms);
          mat.needsUpdate = true;
          this.twilightBeamMats.push(mat);
        } else if (n.includes("tpu_windows") || n.includes("tpu_door")) {
          obj.material = this.tpuShader;
          obj.castShadow = false;
          obj.renderOrder = 3;
          obj.userData.gtaoIgnore = true;
        } else if (n.includes("roof_snow") || n.includes("tent_base_snow")) {
          // Crisp 100% OPAQUE sculpted ridge-crest & base-skirt snow caps with neutral cool moonlight (ZERO blue puddle glow!)
          mat.color.set("#e8f0f8");
          mat.map = this.textures.snowMap;
          mat.normalMap = this.textures.snowNormal;
          mat.normalScale = new THREE.Vector2(0.82, 0.82);
          mat.roughness = 0.88;
          mat.metalness = 0.0;
          mat.envMapIntensity = 0.28;
          mat.transparent = false;
          mat.depthWrite = true;
          mat.emissive = new THREE.Color("#b8cce6");
          mat.emissiveIntensity = 0.0;
          obj.castShadow = false;
          obj.receiveShadow = true;
          mat.needsUpdate = true;
          this.moonlitSnowMats.push(mat);
        } else if (n.includes("chimney_jack_plate")) {
          // Brushed gunmetal-stainless roof flashing, clamping rings & flush circular interior bezel (ZERO floating shadow!)
          mat.color.set("#9aa5b2");
          mat.map = this.textures.brushedSteelMap;
          mat.normalMap = this.textures.brushedSteelNormal;
          mat.normalScale = new THREE.Vector2(0.42, 0.42);
          mat.metalness = 0.84;
          mat.roughness = 0.34;
          obj.castShadow = false;
          mat.needsUpdate = true;
        } else if (n.includes("chimney_jack")) {
          // High-temp matte reinforced dark silicone storm collar (ZERO pitch-black roof cutout!)
          mat.color.set("#444b54");
          mat.map = null;
          mat.metalness = 0.24;
          mat.roughness = 0.58;
          obj.castShadow = false;
          mat.needsUpdate = true;
        }
        this.tentSubMeshes[obj.name] = obj;
      } else if (hint === "stove") {
        if (n.includes("stove_body") || n.includes("stove_door") || n.includes("chimney_pipe") || n.includes("hex_grate") || n.includes("stove_kettle")) {
          const isGrate = n.includes("hex_grate");
          // Real Directional Brushed 304 Stainless Steel + dark forged gunmetal hex grate catching crisp firelight specular rims (Target 03!)
          mat.color.set(
            n.includes("chimney_pipe")
              ? "#e4ecf5"
              : n.includes("stove_kettle")
                ? "#d8e2ec"
                : isGrate
                  ? "#2e333c"
                  : "#dce5ef"
          );
          mat.map = isGrate ? null : this.textures.brushedSteelMap;
          mat.normalMap = isGrate ? null : this.textures.brushedSteelNormal;
          const nSc = n.includes("chimney_pipe") || n.includes("stove_kettle") ? 0.24 : 0.34;
          mat.normalScale = new THREE.Vector2(nSc, nSc);
          mat.bumpMap = null;
          mat.roughnessMap = isGrate ? null : this.textures.brushedSteelRoughness;
          mat.metalness = n.includes("chimney_pipe") ? 0.94 : isGrate ? 0.90 : 0.90;
          mat.roughness = n.includes("chimney_pipe") ? 0.56 : n.includes("stove_kettle") ? 0.48 : isGrate ? 0.24 : 0.86;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = n.includes("chimney_pipe") ? 1.65 : n.includes("stove_kettle") ? 1.48 : isGrate ? 1.55 : 1.24;
          if (!n.includes("chimney_pipe")) {
            this.interiorEnvMats.push(mat);
          }
          if (n.includes("stove_body") || n.includes("chimney_pipe")) {
            mat.onBeforeCompile = (shader) => {
              shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nvarying vec3 vStoveLocalPos;")
                .replace("#include <begin_vertex>", "#include <begin_vertex>\nvStoveLocalPos = position;");
              shader.fragmentShader = shader.fragmentShader
                .replace("#include <common>", "#include <common>\nvarying vec3 vStoveLocalPos;")
                .replace(
                  "#include <color_fragment>",
                  `#include <color_fragment>
                  // Authentic 304 stainless straw-gold -> bronze -> violet heat-bluing along hot stove top plate & lower flue!
                  float heatBand = exp(-pow((vStoveLocalPos.y - 0.55) * 6.4, 2.0));
                  float flueBlue = exp(-pow((vStoveLocalPos.y - 0.68) * 3.8, 2.0)) * smoothstep(0.24, 0.04, length(vStoveLocalPos.xz));
                  vec3 strawTint = vec3(0.94, 0.72, 0.44);
                  vec3 blueTint  = vec3(0.56, 0.58, 0.92);
                  diffuseColor.rgb *= mix(vec3(1.0), strawTint, heatBand * 0.56);
                  diffuseColor.rgb *= mix(vec3(1.0), blueTint, flueBlue * 0.66);
                  `
                );
            };
            mat.customProgramCacheKey = () => "aaa-stove-heat-bluing-v15";
          }
          if (n.includes("chimney_pipe")) {
            mat.emissive = new THREE.Color("#c82604");
            mat.emissiveIntensity = 0.0;
            this.chimneyMat = mat;
          }
          mat.needsUpdate = true;
        } else if (n.includes("brass_plate")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.brassPlateMap;
          mat.metalness = 0.82;
          mat.roughness = 0.22;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 1.35;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("stove_soot_liner")) {
          // Deep woodsmoke-blackened rear firebox baffle wall (Visual P1-3: matte charcoal contrast behind bright flames!)
          mat.color.set("#110e0c");
          mat.emissive = new THREE.Color("#220701");
          mat.emissiveMap = null;
          mat.emissiveIntensity = 0.03;
          mat.metalness = 0.20;
          mat.roughness = 0.88;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 0.24;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("hearth_mat")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.hearthMatMap;
          mat.bumpMap = this.textures.hearthMatBump;
          mat.bumpScale = 0.015;
          mat.metalness = 0.08;
          mat.roughness = 0.84;
          mat.needsUpdate = true;
        } else if (n.includes("stove_glass")) {
          obj.material = this.stoveGlassShader;
          obj.castShadow = false;
          obj.renderOrder = 5;
          obj.userData.gtaoIgnore = true;
        }
        this.stoveSubMeshes[obj.name] = obj;
      } else if (hint === "charred_bed") {
        // Photoreal matte charcoal birch + glowing crimson-orange ember bed & deep alligator-char fissures visible through hex grate (Target 03!)
        const isCoalChunk = n.includes("charred_coals");
        obj.castShadow = false;
        mat.color.set("#ffffff");
        mat.map = this.textures.charredLogMap;
        mat.normalMap = this.textures.charredLogNormal;
        mat.normalScale = new THREE.Vector2(0.55, 0.55);
        mat.bumpMap = null;
        mat.emissive = new THREE.Color("#ffffff");
        mat.emissiveMap = this.textures.charredEmberCrackMap;
        mat.emissiveIntensity = 0.0;
        mat.metalness = 0.0;
        mat.roughness = 0.98;
        mat.envMapIntensity = 0.08;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uEmberPower = this.charredEmberUniforms.uEmberPower;
          shader.uniforms.uIsCoalChunk = { value: isCoalChunk ? 1.0 : 0.0 };
          shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vLogLocalPos;\nvarying vec3 vLogNormal;")
            .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLogLocalPos = position;\nvLogNormal = normalize(objectNormal);");
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nuniform float uEmberPower;\nuniform float uIsCoalChunk;\nvarying vec3 vLogLocalPos;\nvarying vec3 vLogNormal;")
            .replace(
              "#include <color_fragment>",
              `#include <color_fragment>
              diffuseColor.rgb *= 0.80;
              float ashDust = smoothstep(0.34, 0.86, vLogNormal.y) * smoothstep(0.048, 0.112, vLogLocalPos.y);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.34, 0.32), ashDust * 0.46);
              `
            )
            .replace(
              "#include <emissivemap_fragment>",
              `#include <emissivemap_fragment>
              // Target-03 incandescent 3D coal bed & strictly underside-focused ember fissures (upper charred birch stays matte charcoal + grey ash!)
              float crackVal = texture2D(emissiveMap, vEmissiveMapUv).r;
              float coreDist = length((vLogLocalPos - vec3(0.0, 0.038, 0.0)) / vec3(0.175, 0.082, 0.135));
              float coreHeat = smoothstep(1.18, 0.14, coreDist);
              float lowCoal  = smoothstep(0.060, 0.012, vLogLocalPos.y) * smoothstep(0.195, 0.032, length(vLogLocalPos.xz));
              float underside = smoothstep(0.12, -0.36, vLogNormal.y);
              float coalNoise = 0.5 + 0.5 * sin(vLogLocalPos.x * 58.0 + sin(vLogLocalPos.z * 44.0) * 2.2) * cos(vLogLocalPos.z * 60.0 - vLogLocalPos.x * 38.0);
              float chunkGlow = uIsCoalChunk * (0.60 + 0.40 * coalNoise) * smoothstep(0.21, 0.01, length(vLogLocalPos.xz)) * 1.58;
              float fissureGlow = crackVal * coreHeat * (0.20 + 0.80 * underside) * smoothstep(0.090, 0.020, vLogLocalPos.y) * 1.52;
              float bedGlow = lowCoal * (0.58 + 0.42 * coalNoise) * 1.44;
              float coalMask = clamp(max(chunkGlow, max(bedGlow, fissureGlow)), 0.0, 1.0);
              vec3 coalCol = mix(vec3(2.35, 0.22, 0.008), vec3(4.25, 1.78, 0.30), pow(coalMask, 1.15));
              totalEmissiveRadiance = coalCol * coalMask * uEmberPower;
              `
            );
        };
        mat.customProgramCacheKey = () => (isCoalChunk ? "aaa-charred-coals-v17" : "aaa-charred-logs-v17");
        mat.needsUpdate = true;
        this.charredBedMats.push(mat);
      } else if (hint === "kitchen") {
        if (n.includes("igt_table")) {
          mat.color.set("#c6cfd8");
          mat.map = this.textures.brushedSteelMap;
          mat.bumpMap = this.textures.brushedSteelBump;
          mat.bumpScale = 0.003;
          mat.roughnessMap = this.textures.igtRoughnessMap;
          mat.metalness = 0.78;
          mat.roughness = 0.56;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 0.82;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("hanging_skillet") || n.includes("skillet")) {
          // Oiled forged cast-iron skillets catching warm amber specular firelight rims (ZERO crushed pure black silhouettes!)
          mat.color.set("#d4dbe4");
          mat.map = this.textures.castIronMap;
          mat.bumpMap = this.textures.castIronBump;
          mat.bumpScale = 0.010;
          mat.metalness = 0.68;
          mat.roughness = 0.34;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 2.15;
          mat.emissive = new THREE.Color("#262a32");
          mat.emissiveIntensity = 0.16;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("titanium_mug")) {
          // Dark satin gunmetal camping titanium mug (ZERO neon cyan chrome reflection!)
          mat.color.set("#54585e");
          mat.map = null;
          mat.metalness = 0.72;
          mat.roughness = 0.42;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 0.75;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        }
      } else if (hint === "prop" || hint === "prop_ext") {
        // Explicit procedural PBR wiring for ALL hero props (separate tent_bag straps/buckles/snow!)
        if (n.includes("pump_body")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.pumpBodyMap;
          mat.bumpMap = this.textures.pumpBodyBump;
          mat.bumpScale = 0.008;
          mat.roughness = 0.44;
          mat.metalness = 0.14;
          mat.needsUpdate = true;
        } else if (n.includes("pump_lcd")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.pumpLcdMap;
          mat.emissive = new THREE.Color("#6ae4ff");
          mat.emissiveMap = this.textures.pumpLcdMap;
          mat.emissiveIntensity = 0.65;
          mat.roughness = 0.18;
          this.pumpLcdMat = mat;
          mat.needsUpdate = true;
        } else if (n.includes("pump_hose")) {
          mat.color.set("#363c44");
          mat.roughness = 0.42;
          mat.metalness = 0.08;
          mat.needsUpdate = true;
        } else if (n.includes("parka_sleeve")) {
          // Textured quilted stone-oatmeal down parka sleeves with stitched baffles & frosted cuffs (Target 01!)
          mat.color.set("#ffffff");
          mat.map = this.textures.parkaSleeveMap;
          mat.normalMap = this.textures.parkaSleeveNormal;
          mat.normalScale = new THREE.Vector2(0.95, 0.95);
          mat.roughness = 0.76;
          mat.metalness = 0.0;
          mat.needsUpdate = true;
        } else if (n.includes("glove_shell")) {
          mat.color.set("#222830");
          mat.normalMap = this.textures.gloveFabricNormal;
          mat.normalScale = new THREE.Vector2(0.65, 0.65);
          mat.roughness = 0.80;
          mat.metalness = 0.02;
          mat.needsUpdate = true;
        } else if (n.includes("glove_leather")) {
          mat.color.set("#442d1e");
          mat.normalMap = this.textures.leatherNormal;
          mat.normalScale = new THREE.Vector2(1.05, 1.05);
          mat.roughness = 0.58;
          mat.metalness = 0.04;
          mat.needsUpdate = true;
        } else if (n.includes("glove_cuff")) {
          mat.color.set("#363b42");
          mat.map = this.textures.woolBlanketMap;
          mat.roughness = 0.94;
          mat.metalness = 0.0;
          mat.needsUpdate = true;
        } else if (n.includes("tent_bag_straps")) {
          mat.color.set("#1c1f24");
          mat.map = null;
          mat.roughness = 0.76;
          mat.metalness = 0.04;
          mat.needsUpdate = true;
        } else if (n.includes("tent_bag_buckles")) {
          mat.color.set("#3c424b");
          mat.map = null;
          mat.roughness = 0.34;
          mat.metalness = 0.62;
          mat.needsUpdate = true;
        } else if (n.includes("tent_bag_snow")) {
          mat.color.set("#eef5fc");
          mat.map = this.textures.snowMap;
          mat.normalMap = this.textures.snowNormal;
          mat.normalScale = new THREE.Vector2(0.75, 0.75);
          mat.roughness = 0.84;
          mat.metalness = 0.0;
          mat.needsUpdate = true;
        } else if (n.includes("tent_bag_body") || n === "tent_bag") {
          mat.color.set("#ffffff");
          mat.map = this.textures.oliveCanvasMap;
          mat.normalMap = this.textures.oliveCanvasNormal;
          mat.normalScale = new THREE.Vector2(1.2, 1.2);
          mat.roughness = 0.86;
          this._patchExteriorSnowDusting(mat, 0.56);
          mat.needsUpdate = true;
        } else if (n.includes("shovel_snow_load")) {
          mat.color.set("#eef5fc");
          mat.map = this.textures.snowMap;
          mat.normalMap = this.textures.snowNormal;
          mat.normalScale = new THREE.Vector2(0.75, 0.75);
          mat.roughness = 0.72;
          mat.metalness = 0.0;
          mat.needsUpdate = true;
        } else if (n.includes("shovel_blade")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.shovelMetalMap;
          mat.normalMap = this.textures.shovelMetalNormal;
          mat.normalScale = new THREE.Vector2(0.55, 0.55);
          mat.metalness = 0.56;
          mat.roughness = 0.36;
          mat.needsUpdate = true;
        } else if (n.includes("shovel_edge")) {
          mat.color.set("#dce6f0");
          mat.map = this.textures.brushedSteelMap;
          mat.metalness = 0.86;
          mat.roughness = 0.20;
          mat.needsUpdate = true;
        } else if (n.includes("camp_thermos")) {
          mat.color.set("#cfd8e4");
          mat.map = this.textures.brushedSteelMap;
          mat.metalness = 0.88;
          mat.roughness = 0.28;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 1.25;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("shovel_shaft")) {
          // Textured brushed gunmetal-aluminum telescoping shaft (catches alpine skylight — ZERO flat black void!)
          mat.color.set("#cfd8e4");
          mat.map = this.textures.shovelMetalMap;
          mat.normalMap = this.textures.shovelMetalNormal;
          mat.normalScale = new THREE.Vector2(0.45, 0.45);
          mat.metalness = 0.48;
          mat.roughness = 0.36;
          mat.needsUpdate = true;
        } else if (n.includes("shovel_grip")) {
          // Stippled matte vulcanized charcoal rubber D-handle grip with readable edge highlights!
          mat.color.set("#d4dce6");
          mat.map = this.textures.shovelGripMap;
          mat.bumpMap = this.textures.shovelGripBump;
          mat.bumpScale = 0.012;
          mat.metalness = 0.06;
          mat.roughness = 0.70;
          mat.needsUpdate = true;
        } else if (n.includes("hanging_skillet") || n.includes("skillet")) {
          // Seasoned forged dark cast-iron skillets with warm oiled-iron rim reflection (ZERO crushed pure black silhouettes!)
          mat.color.set("#d4dbe4");
          mat.map = this.textures.castIronMap;
          mat.bumpMap = this.textures.castIronBump;
          mat.bumpScale = 0.010;
          mat.metalness = 0.68;
          mat.roughness = 0.34;
          mat.envMap = this.envInterior;
          mat.envMapIntensity = 2.15;
          mat.emissive = new THREE.Color("#262a32");
          mat.emissiveIntensity = 0.16;
          this.interiorEnvMats.push(mat);
          mat.needsUpdate = true;
        } else if (n.includes("storage_case")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.pelicanCaseMap;
          mat.roughness = 0.48;
          mat.metalness = 0.08;
          mat.emissive = new THREE.Color("#222c24");
          mat.emissiveIntensity = 0.0;
          if (hint === "prop_ext") {
            this._patchExteriorSnowDusting(mat, 0.56);
          }
          mat.needsUpdate = true;
          this.twilightCaseMats.push(mat);
        } else if (n.includes("pelican_snow")) {
          mat.color.set("#eef5fc");
          mat.map = this.textures.snowMap;
          mat.normalMap = this.textures.snowNormal;
          mat.normalScale = new THREE.Vector2(0.75, 0.75);
          mat.roughness = 0.84;
          mat.metalness = 0.0;
          mat.needsUpdate = true;
        } else if (n.includes("folded_blanket") || n.includes("cot_wool_throw")) {
          mat.color.set(n.includes("cot_wool_throw") ? "#a4664e" : "#ffffff");
          mat.map = this.textures.woolBlanketMap;
          mat.roughness = 0.94;
          mat.needsUpdate = true;
        } else if (n.includes("firewood_log")) {
          mat.color.set("#ffffff");
          mat.map = this.textures.birchWoodMap;
          mat.bumpMap = this.textures.birchWoodBump;
          mat.bumpScale = 0.018;
          mat.roughness = 0.86;
          this._patchExteriorSnowDusting(mat, 0.56);
          mat.needsUpdate = true;
          this.woodpileLogMeshes.push(obj);
        } else if (n.includes("firewood_runners")) {
          mat.color.set("#5c4430");
          mat.bumpMap = this.textures.birchWoodBump;
          mat.bumpScale = 0.014;
          mat.roughness = 0.90;
          mat.needsUpdate = true;
        } else if (n.includes("firewood_snow")) {
          mat.map = this.textures.snowMap;
          mat.bumpMap = this.textures.snowBump;
          mat.bumpScale = 0.020;
          mat.roughness = 0.78;
          mat.needsUpdate = true;
          this.woodpileSnowMesh = obj;
        }
      } else if (hint === "dog_walk") {
        // Watertight sculpted quadruped Bichon in heather-oatmeal cable-knit sweater (matches cozy & peeking heroes!)
        obj.castShadow = true;
        obj.receiveShadow = false;
        if (n.includes("face_features")) {
          mat.color.set("#0a0909");
          mat.roughness = 0.12;
          mat.metalness = 0.05;
          mat.emissive = new THREE.Color("#000000");
          mat.emissiveIntensity = 0.0;
        } else if (n.includes("sweater")) {
          mat.color.set("#e2dcd2");
          mat.map = this.textures.woolBlanketMap;
          mat.bumpMap = this.textures.woolBlanketBump || null;
          mat.bumpScale = 0.015;
          mat.roughness = 0.94;
          mat.metalness = 0.0;
          mat.emissive = new THREE.Color("#ffebd0");
          mat.emissiveMap = this.textures.woolBlanketMap;
          mat.emissiveIntensity = 0.04;
          this.dogMats.push(mat);
        } else {
          mat.color.set("#efeae0");
          mat.bumpMap = this.textures.woolBlanketBump || null;
          mat.bumpScale = 0.005;
          mat.roughness = 0.95;
          mat.metalness = 0.0;
          mat.emissive = new THREE.Color("#ffebd0");
          mat.emissiveIntensity = 0.03;
          this.dogMats.push(mat);
        }
        mat.needsUpdate = true;
      } else if (hint === "cabin") {
        if (n.includes("cabin_windows")) {
          mat.emissive = new THREE.Color("#ff962e");
          mat.emissiveIntensity = 1.65;
          mat.needsUpdate = true;
          this.cabinWinMats.push(mat);
        }
      } else if (hint === "meshy_dog" || hint === "meshy_dog_peek") {
        // Velvety matte wool-sheen MeshPhysicalMaterial (kills waxy plastic sweater!) + clamped crown bloom + glossy dark eyes/nose!
        const isPeek = hint === "meshy_dog_peek";
        obj.castShadow = !isPeek;
        obj.receiveShadow = !isPeek;
        const srcMat = obj.material;
        const pMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(isPeek ? "#fff4e8" : "#ffffff"),
          map: srcMat.map || null,
          normalMap: srcMat.normalMap || null,
          normalScale: new THREE.Vector2(isPeek ? 0.62 : 0.58, isPeek ? 0.62 : 0.58),
          roughness: 0.98,
          metalness: 0.0,
          envMapIntensity: 0.16,
          sheen: 0.85,
          sheenRoughness: 0.82,
          sheenColor: new THREE.Color("#f2e6d6"),
          emissive: new THREE.Color(isPeek ? "#ffe6c4" : "#ffe2bc"),
          emissiveMap: srcMat.map || null,
          emissiveIntensity: isPeek ? 0.028 : 0.018,
        });
        const eyeMinY = isPeek ? 0.34 : 0.13;
        pMat.onBeforeCompile = (shader) => {
          shader.uniforms.uTwilight = this.tentBacklitUniforms.uTwilight;
          shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vDogWorldPos;\nvarying vec3 vDogWorldNormal;\nvarying vec3 vDogLocalPos;")
            .replace(
              "#include <worldpos_vertex>",
              "#include <worldpos_vertex>\nvDogLocalPos = position;\nvDogWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvDogWorldNormal = normalize(mat3(modelMatrix) * objectNormal);"
            );
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nuniform float uTwilight;\nvarying vec3 vDogWorldPos;\nvarying vec3 vDogWorldNormal;\nvarying vec3 vDogLocalPos;")
            .replace(
              "#include <roughnessmap_fragment>",
              `#include <roughnessmap_fragment>
              // Automatic wet glossy catchlights on baked black button-eyes & nose!
              float darkFaceLum = dot(diffuseColor.rgb, vec3(0.333));
              float isEyeNose = step(${eyeMinY.toFixed(2)}, vDogLocalPos.y) * smoothstep(0.16, 0.06, darkFaceLum);
              roughnessFactor = mix(roughnessFactor, 0.14, isEyeNose);
              `
            );
          if (isPeek) {
            shader.fragmentShader = shader.fragmentShader.replace(
              "#include <emissivemap_fragment>",
              `#include <emissivemap_fragment>
              // Controlled velvety warm amber window-spill fur scatter with crown-bloom guard (NO blown-out white skull!)
              vec3 dV = normalize(cameraPosition - vDogWorldPos);
              vec3 dN = normalize(vDogWorldNormal);
              float dNdv = clamp(abs(dot(dN, dV)), 0.0, 1.0);
              vec3 toWindow = normalize(vec3(1.48, 0.88, 0.95) - vDogWorldPos);
              float winDot = dot(dN, toWindow);
              float winSide = smoothstep(-0.35, 0.68, winDot);
              float crownCap = smoothstep(0.70, 0.44, vDogLocalPos.y);
              float softRim = pow(1.0 - dNdv, 1.90) * (0.20 + 0.80 * winSide) * (0.14 + 0.22 * crownCap);
              float warmWrap = clamp(winDot * 0.50 + 0.45, 0.0, 1.0) * (0.07 + 0.08 * crownCap);
              totalEmissiveRadiance += vec3(1.18, 0.68, 0.24) * (softRim + warmWrap) * uTwilight * diffuseColor.rgb;
              `
            );
          }
        };
        pMat.customProgramCacheKey = () => (isPeek ? "aaa-dog-peek-velvet-v17" : "aaa-dog-cozy-velvet-v17");
        obj.material = pMat;
        if (!isPeek) this.dogMats.push(pMat);
      } else if (hint === "ramen") {
        // Glossy wet clearcoat culinary sheen on simmering ramen noodles/egg/broth (Target 04!)
        obj.castShadow = false;
        const srcMat = obj.material;
        const rMat = new THREE.MeshPhysicalMaterial({
          color: srcMat.color ? srcMat.color.clone() : new THREE.Color("#ffffff"),
          map: srcMat.map || null,
          normalMap: srcMat.normalMap || null,
          roughness: 0.24,
          metalness: 0.04,
          clearcoat: 0.88,
          clearcoatRoughness: 0.09,
          envMap: this.envInterior,
          envMapIntensity: 1.65,
        });
        this.interiorEnvMats.push(rMat);
        obj.material = rMat;
      } else if (hint === "spruce_snow") {
        if (mat.metalness !== undefined) mat.metalness = Math.min(0.05, mat.metalness);
        if (mat.roughness !== undefined) mat.roughness = Math.max(0.82, mat.roughness);
        mat.emissive = new THREE.Color("#0e1c36");
        mat.emissiveIntensity = 0.0;
        mat.needsUpdate = true;
        this.twilightTreeMats.push(mat);
      } else if (hint === "cot_bedding") {
        // Strip Meshy's glossy roughnessMap so quilted sleeping bags & pillows read as 100% soft matte fabric (ZERO waxy vinyl sheen!)
        obj.castShadow = false;
        mat.roughnessMap = null;
        if (mat.metalness !== undefined) mat.metalness = 0.0;
        if (mat.roughness !== undefined) mat.roughness = 0.96;
        mat.needsUpdate = true;
      } else if (hint === "meshy_matte") {
        // Preserve Meshy's photoreal 2K PBR maps while ensuring natural matte dielectric look
        if (mat.metalness !== undefined) mat.metalness = Math.min(0.08, mat.metalness);
        if (mat.roughness !== undefined) mat.roughness = Math.max(0.78, mat.roughness);
      }
    });
  }

  _assembleWorld() {
    this.worldColliders = [];
    this.swayTrees = [];

    // 1. Two-Room Inflatable Hot Tent (lock tent_floor top strictly to y = 0.034 so Nordic camp rug & AO decals NEVER sink!)
    this.tentModel = this.assets.tent_2room.clone(true);
    this._applyPBRUpgrades(this.tentModel, "tent");
    if (this.tentSubMeshes.tent_floor) {
      this.tentModel.updateMatrixWorld(true);
      const floorMaxY = new THREE.Box3().setFromObject(this.tentSubMeshes.tent_floor).max.y;
      if (Number.isFinite(floorMaxY) && Math.abs(floorMaxY - 0.034) > 0.002) {
        this.tentModel.position.y = 0.034 - floorMaxY;
      }
    }
    this.roofSnowBaseY = this.tentSubMeshes.roof_snow ? this.tentSubMeshes.roof_snow.position.y : 2.38;
    // Collect upper tent sub-meshes so unstaked Act 2 wind sway rocks the tent body WITHOUT tilting grounded floor/base-snow/stakes!
    this.swayTentSubMeshes = [];
    for (const [k, obj] of Object.entries(this.tentSubMeshes)) {
      const lk = k.toLowerCase();
      if (!lk.includes("tent_floor") && !lk.includes("stake_peg") && !lk.includes("tent_base_snow")) {
        this.swayTentSubMeshes.push(obj);
      }
    }
    this.tentGroup.add(this.tentModel);

    // Batched InstancedMesh 4-Segment Catenary 3D Braided Reflective Corner Guylines + Aluminum Tensioners (20 draws -> 2 draws!)
    this.dynamicGuylines = [];
    const guyCordGeo = new THREE.CylinderGeometry(0.0056, 0.0056, 1.0, 8);
    const guyCordMat = new THREE.MeshStandardMaterial({ color: "#687482", roughness: 0.48, metalness: 0.32 });
    const tensGeo = new THREE.BoxGeometry(0.015, 0.036, 0.011);
    const tensMat = new THREE.MeshStandardMaterial({ color: "#b2bcc8", roughness: 0.30, metalness: 0.85 });
    this._guySegInst = new THREE.InstancedMesh(guyCordGeo, guyCordMat, 16);
    this._guySegInst.castShadow = true;
    this._guySegInst.frustumCulled = false;
    this._guySegInst.visible = false;
    this.scene.add(this._guySegInst);
    this._guyTensInst = new THREE.InstancedMesh(tensGeo, tensMat, 4);
    this._guyTensInst.frustumCulled = false;
    this._guyTensInst.visible = false;
    this.scene.add(this._guyTensInst);
    const eaveAnchors = [
      { id: "fl", x: -1.48, y: 1.36, z: 2.22 },
      { id: "fr", x: 1.48, y: 1.36, z: 2.22 },
      { id: "bl", x: -1.48, y: 1.36, z: -2.22 },
      { id: "br", x: 1.48, y: 1.36, z: -2.22 },
    ];
    for (let i = 0; i < eaveAnchors.length; i++) {
      this.dynamicGuylines.push({ anchor: eaveAnchors[i], stake: CONFIG.tent.stakes[i] });
    }

    // Subtle pulsing Act 2 corner stake beacon rings (eliminates invisible stakes!)
    const ringGeo = new THREE.RingGeometry(0.14, 0.20, 20);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#ffa44c",
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (const st of CONFIG.tent.stakes) {
      const m = new THREE.Mesh(ringGeo, ringMat.clone());
      m.rotation.x = -Math.PI * 0.5;
      m.position.set(st.x, 0.04, st.z);
      m.userData = { x: st.x, z: st.z, gtaoIgnore: true };
      this.stakeBeaconGroup.add(m);
      this.stakeBeacons.push(m);
      // Grounded snow contact AO decal seated cleanly around each driven alpine stake collar!
      const stAo = this._makeContactShadowDecal(0.16, 0.16, 0.52);
      stAo.position.set(st.x, 0.02, st.z);
      stAo.visible = false;
      this.scene.add(stAo);
      this.aoDecals.push(stAo);
      this.stakeAoDecals.push(stAo);
    }
    ringMat.dispose();

    // Pulsing Act 2 Boston valve beacon ring (guiding player immediately to air-beam valve!)
    this.valveBeacon = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.24, 24),
      new THREE.MeshBasicMaterial({
        color: "#6ad8ff",
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.valveBeacon.rotation.x = -Math.PI * 0.5;
    this.valveBeacon.position.set(CONFIG.tent.valvePos.x, 0.04, CONFIG.tent.valvePos.z);
    this.valveBeacon.visible = false;
    this.valveBeacon.userData.gtaoIgnore = true;
    this.scene.add(this.valveBeacon);

    // 2. Tent Duffel Bag + Contact AO
    this.tentBagMesh = this.assets.tent_bag.clone(true);
    this._applyPBRUpgrades(this.tentBagMesh, "prop");
    this.tentBagMesh.position.set(1.95, 0.4, 2.85);
    this.tentBagMesh.rotation.y = -0.52;
    this.tentBagShadow = this._makeContactShadowDecal(0.62, 0.40, 0.48);
    this.tentBagMesh.add(this.tentBagShadow);
    this.tentBagShadow.position.y = 0.015;
    this.aoDecals.push(this.tentBagShadow);
    this.scene.add(this.tentBagMesh);
    this.worldColliders.push({ x: 1.95, z: 2.85, r: 0.52, condition: "bag_only" });

    // 3. World Backcountry Shovel angled naturally (~14 deg casual drift plant, NOT ramrod vertical signpost!)
    this.worldShovelMesh = this.assets.snow_shovel.clone(true);
    this._applyPBRUpgrades(this.worldShovelMesh, "prop");
    this.worldShovelMesh.position.set(-2.12, 0.36, 3.22);
    this.worldShovelMesh.rotation.order = "YXZ";
    this.worldShovelMesh.rotation.set(0.20, 0.58, -0.14);
    this.worldShovelAo = this._makeContactShadowDecal(0.26, 0.18, 0.62);
    this.worldShovelAo.position.set(-2.12, 0.02, 3.22);
    this.scene.add(this.worldShovelAo);
    this.aoDecals.push(this.worldShovelAo);
    this.scene.add(this.worldShovelMesh);
    this.worldColliders.push({ x: -2.12, z: 3.22, r: 0.20, condition: "world_shovel_only" });

    // 3B. Two Olive Expedition Pelican Cases with >=0.64m clear walkable flank corridors (Game P0: x=-2.74 clears 0.48m player & 0.46m dog!)
    this.pelicanCases = [];
    if (this.assets.expedition_pelican_case) {
      for (const [px, pz, pry] of [
        [-2.74, 1.38, 0.36],
        [2.78, -2.15, -0.68],
      ]) {
        const pc = this.assets.expedition_pelican_case.clone(true);
        this._applyPBRUpgrades(pc, "prop_ext");
        pc.position.set(px, 0.35, pz);
        pc.rotation.y = pry;
        pc.userData = { px, pz };
        const pcAo = this._makeContactShadowDecal(0.42, 0.28, 0.72);
        pcAo.position.y = 0.016;
        pc.add(pcAo);
        this.aoDecals.push(pcAo);
        this.scene.add(pc);
        this.pelicanCases.push(pc);
        this.worldColliders.push({ x: px, z: pz, r: 0.36 });
      }
    }

    // 4. Held Act 1 Snow Shovel Viewmodel WITH Textured Two-Handed Alpine Gloves (blade angled 40 deg toward camera clearly above AIM chip!)
    this.heldShovel = this.assets.snow_shovel.clone(true);
    this._applyPBRUpgrades(this.heldShovel, "prop");
    if (this.assets.shovel_gloves) {
      const gloves = this.assets.shovel_gloves.clone(true);
      this._applyPBRUpgrades(gloves, "prop");
      gloves.position.set(0, -0.008, 0);
      this.heldShovel.add(gloves);
    }
    this.heldShovel.scale.setScalar(0.46);
    this.heldShovel.position.set(0.18, -0.26, -0.78);
    this.heldShovel.rotation.set(0.56, Math.PI - 0.52, 0.28);
    this.viewmodelGroup.add(this.heldShovel);

    // 5. Held Act 2 Rubber Mallet Viewmodel!
    this.heldMallet = this.assets.rubber_mallet.clone(true);
    this._applyPBRUpgrades(this.heldMallet, "prop");
    this.heldMallet.scale.setScalar(0.85);
    this.heldMallet.position.set(0.34, -0.30, -0.46);
    this.heldMallet.rotation.set(0.45, -0.35, 0.25);
    this.heldMallet.visible = false;
    this.viewmodelGroup.add(this.heldMallet);

    // 6. Electric Air Pump relocated cleanly to Front-Right Corner (1.88, 3.16) -> clears front doorway 100% (Visual P0-5!)
    this.airPumpMesh = this.assets.air_pump.clone(true);
    this._applyPBRUpgrades(this.airPumpMesh, "prop");
    this.airPumpMesh.position.set(1.88, 0.012, 3.16);
    this.airPumpMesh.rotation.y = 0.0;
    this.pumpAo = this._makeContactShadowDecal(0.34, 0.26, 0.84);
    this.pumpAo.position.y = 0.008;
    this.airPumpMesh.add(this.pumpAo);
    this.aoDecals.push(this.pumpAo);
    const hoseAo = this._makeContactShadowDecal(0.12, 0.46, 0.78);
    hoseAo.position.set(-0.14, 0.006, -0.37);
    hoseAo.rotation.z = 0.36;
    this.airPumpMesh.add(hoseAo);
    this.aoDecals.push(hoseAo);
    this.scene.add(this.airPumpMesh);
    this.worldColliders.push({ x: 1.88, z: 3.16, r: 0.26, condition: "pump_only" });

    // 7. WOOD&BURN Brushed Stainless 3-Sided Stove + Sculpted Charred Logs/Coals + Raised Contact AO ABOVE hearth_mat!
    this.woodStove = this.assets.wood_stove.clone(true);
    this._applyPBRUpgrades(this.woodStove, "stove");
    this.woodStove.position.set(CONFIG.tent.stovePos.x, 0.032, CONFIG.tent.stovePos.z);
    this.woodStove.rotation.y = -0.72;
    // Place stove contact AO at local y=0.019 (world 0.051 > hearth_mat top 0.048!) + 4 crisp per-foot AO discs!
    const stoveAo = this._makeContactShadowDecal(0.42, 0.36, 0.56, true);
    stoveAo.position.y = 0.019;
    this.woodStove.add(stoveAo);
    this.aoDecals.push(stoveAo);
    for (const [fx, fz] of [[-0.24, -0.175], [0.24, -0.175], [-0.24, 0.175], [0.24, 0.175]]) {
      const footAo = this._makeContactShadowDecal(0.085, 0.085, 0.72, true);
      footAo.position.set(fx, 0.020, fz);
      this.woodStove.add(footAo);
      this.aoDecals.push(footAo);
    }
    this.interiorGroup.add(this.woodStove);

    this.charredBedMesh = this.assets.firewood_charred_bed.clone(true);
    this._applyPBRUpgrades(this.charredBedMesh, "charred_bed");
    this.charredBedMesh.position.set(0.0, 0.266, 0.008);
    this.woodStove.add(this.charredBedMesh);

    // Full-Depth 3D Volumetric Raymarched Firebox Box (strictly encloses all 6 retracted logs -> ZERO front-face depth slicing!)
    this.fireVolumeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.28, 0.29), this.fireShader);
    this.fireVolumeMesh.position.set(0.0, 0.408, 0.014);
    this.fireVolumeMesh.renderOrder = 3;
    this.fireVolumeMesh.userData.gtaoIgnore = true;
    this.woodStove.add(this.fireVolumeMesh);
    this.fgFlameMeshes = [];

    // 100% GPU whistling-kettle spout steam wisps rising off hot stove top plate (1 draw, ZERO CPU updates!)
    const kettleSeeds = new Float32Array(8 * 4);
    for (let i = 0; i < 8; i++) {
      kettleSeeds[i * 4] = i / 8;
      kettleSeeds[i * 4 + 1] = i * 2.1 + 0.3;
    }
    this.kettleSteamLayer = this._createBatchedBillboardLayer(8, this.textures.steamWisp || this.textures.softParticle, {
      renderOrder: 5,
      mode: 2,
      seeds: kettleSeeds,
    });
    this.woodStove.add(this.kettleSteamLayer.mesh);

    // 8. Brushed Stainless IGT Camp Kitchen + Wide Camp Ramen Skillet + Delicate Pinpoint Blue Gas Burner Ring!
    this.campKitchen = this.assets.camp_kitchen.clone(true);
    this._applyPBRUpgrades(this.campKitchen, "kitchen");
    this.campKitchen.position.set(CONFIG.tent.kitchenPos.x, 0.032, CONFIG.tent.kitchenPos.z);
    this.campKitchen.rotation.y = 0.08;
    const kitchenAo = this._makeContactShadowDecal(0.46, 0.36, 0.46, true);
    kitchenAo.position.y = 0.012;
    this.campKitchen.add(kitchenAo);
    this.aoDecals.push(kitchenAo);
    this.interiorGroup.add(this.campKitchen);

    this.ramenHeroMesh = this.assets.ramen_bowl_hero.clone(true);
    this._applyPBRUpgrades(this.ramenHeroMesh, "ramen");
    // Full-depth 3D sculptural ramen bowl (Visual P1-2: restores authentic bowl depth!) + glossy shimmering miso-broth meniscus!
    this.ramenHeroMesh.scale.set(0.94, 1.02, 0.94);
    this.ramenHeroMesh.position.set(0.0, 0.556, 0.0);
    this.ramenHeroMesh.rotation.y = 0.42;
    const brothMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#9e4410"),
      roughness: 0.04,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.72,
      envMap: this.envInterior,
      envMapIntensity: 2.05,
    });
    this.interiorEnvMats.push(brothMat);
    const brothMeniscus = new THREE.Mesh(new THREE.CircleGeometry(0.092, 24), brothMat);
    brothMeniscus.rotation.x = -Math.PI * 0.5;
    brothMeniscus.position.set(0.0, 0.046, 0.0);
    brothMeniscus.userData.gtaoIgnore = true;
    this.ramenHeroMesh.add(brothMeniscus);
    this.campKitchen.add(this.ramenHeroMesh);

    // Crisp 28-Jet Serrated Electric-Blue/Violet Camp-Stove Propane Burner Crown tightly hugging recessed burner ring (Target 04!)
    this.gasFlameMesh = new THREE.Group();
    const blueOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.10, 0.44, 1.95),
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cyanCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.42, 0.98, 2.20),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerGeos = [];
    const coreGeos = [];
    const ringG = new THREE.TorusGeometry(0.084, 0.0032, 6, 28);
    ringG.rotateX(Math.PI * 0.5);
    outerGeos.push(ringG);
    const jetBaseOuter = new THREE.ConeGeometry(0.0052, 0.032, 5);
    const jetBaseCore = new THREE.ConeGeometry(0.0028, 0.019, 5);
    const jetMat4 = new THREE.Matrix4();
    const jetPos = new THREE.Vector3();
    const jetEuler = new THREE.Euler();
    const jetQuat = new THREE.Quaternion();
    const jetScale = new THREE.Vector3(1, 1, 1);
    for (let j = 0; j < 28; j++) {
      const a = (j / 28) * Math.PI * 2;
      const gOut = jetBaseOuter.clone();
      jetPos.set(Math.cos(a) * 0.091, 0.011, Math.sin(a) * 0.091);
      jetEuler.set(Math.sin(a) * 0.88, 0, -Math.cos(a) * 0.88);
      jetQuat.setFromEuler(jetEuler);
      jetMat4.compose(jetPos, jetQuat, jetScale);
      gOut.applyMatrix4(jetMat4);
      outerGeos.push(gOut);
      const gCore = jetBaseCore.clone();
      jetPos.set(Math.cos(a) * 0.086, 0.009, Math.sin(a) * 0.086);
      jetEuler.set(Math.sin(a) * 0.80, 0, -Math.cos(a) * 0.80);
      jetQuat.setFromEuler(jetEuler);
      jetMat4.compose(jetPos, jetQuat, jetScale);
      gCore.applyMatrix4(jetMat4);
      coreGeos.push(gCore);
    }
    jetBaseOuter.dispose();
    jetBaseCore.dispose();
    const mergedOuter = mergeGeometries(outerGeos, false);
    const mergedCore = mergeGeometries(coreGeos, false);
    for (const g of outerGeos) g.dispose();
    for (const g of coreGeos) g.dispose();
    const outerMesh = new THREE.Mesh(mergedOuter, blueOuterMat);
    outerMesh.userData.gtaoIgnore = true;
    const coreMesh = new THREE.Mesh(mergedCore, cyanCoreMat);
    coreMesh.userData.gtaoIgnore = true;
    this.gasFlameMesh.add(outerMesh, coreMesh);
    this.gasFlameMesh.position.set(0.0, 0.546, 0.0);
    this.gasFlameMesh.visible = false;
    this.gasFlameMesh.userData.gtaoIgnore = true;
    this.campKitchen.add(this.gasFlameMesh);

    // 100% GPU Ramen Steam Wisps (1 draw, ZERO CPU updates!)
    const steamSeeds = new Float32Array(22 * 4);
    for (let i = 0; i < 22; i++) {
      steamSeeds[i * 4] = i / 22;
      steamSeeds[i * 4 + 1] = i * 1.9 + 0.4;
    }
    this.steamLayer = this._createBatchedBillboardLayer(22, this.textures.steamWisp || this.textures.cloudPuff, {
      renderOrder: 5,
      mode: 1,
      seeds: steamSeeds,
    });
    this.campKitchen.add(this.steamLayer.mesh);

    // 100% GPU 54-Puff Curling Chimney Woodsmoke Plume (1 draw, ZERO CPU updates!)
    const smokeSeeds = new Float32Array(54 * 4);
    for (let i = 0; i < 54; i++) {
      smokeSeeds[i * 4] = i / 54;
      smokeSeeds[i * 4 + 1] = i * 2.3 + 0.7;
    }
    this.smokeLayer = this._createBatchedBillboardLayer(54, this.textures.smokeWisp || this.textures.cloudPuff, {
      renderOrder: 5,
      useFog: false,
      mode: 3,
      seeds: smokeSeeds,
      originOffset: new THREE.Vector3(CONFIG.tent.stovePos.x, 0, CONFIG.tent.stovePos.z),
    });
    this.tentGroup.add(this.smokeLayer.mesh);

    // 9. Thick 14mm Plush Woven Alpine Wool Camp Rug (velvety wool sheen + beveled edge binding + 48 individual cord tassels!)
    const rugGroup = new THREE.Group();
    const rugMat = new THREE.MeshPhysicalMaterial({
      map: this.textures.cozyRugMap,
      bumpMap: this.textures.cozyRugBump,
      bumpScale: 0.016,
      roughness: 0.96,
      metalness: 0.0,
      sheen: 0.72,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color("#e8dcc8"),
      envMapIntensity: 0.22,
    });
    const rugBody = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.014, 3.56), rugMat);
    rugBody.position.set(0.0, 0.041, -0.05);
    rugBody.receiveShadow = true;
    rugBody.castShadow = false;
    rugGroup.add(rugBody);
    const fringeMat = new THREE.MeshStandardMaterial({ color: "#cbbca4", roughness: 0.95 });
    const tasselGeo = new THREE.CylinderGeometry(0.005, 0.004, 0.052, 5);
    tasselGeo.rotateX(Math.PI * 0.5);
    const tasselInst = new THREE.InstancedMesh(tasselGeo, fringeMat, 56);
    const tDum = new THREE.Object3D();
    let tIdx = 0;
    for (const fz of [-1.855, 1.755]) {
      for (let ti = 0; ti < 28; ti++) {
        const fx = -1.14 + (ti / 27) * 2.28;
        tDum.position.set(fx, 0.038, fz + Math.sin(ti * 3.1) * 0.005);
        tDum.rotation.set(0, Math.sin(ti * 2.7 + fz) * 0.16, 0);
        tDum.scale.set(1, 1, 0.88 + 0.22 * Math.abs(Math.sin(ti * 1.9)));
        tDum.updateMatrix();
        tasselInst.setMatrixAt(tIdx++, tDum.matrix);
      }
    }
    tasselInst.instanceMatrix.needsUpdate = true;
    tasselInst.receiveShadow = true;
    rugGroup.add(tasselInst);
    this.interiorGroup.add(rugGroup);

    // 10. Storage Rack + Grounded Contact AO
    const rack = this.assets.camp_storage_rack.clone(true);
    this._applyPBRUpgrades(rack, "prop");
    rack.position.set(CONFIG.tent.rackPos.x, 0.032, CONFIG.tent.rackPos.z);
    rack.rotation.y = Math.PI * 0.5;
    const rackAo = this._makeContactShadowDecal(0.36, 0.28, 0.44, true);
    rackAo.position.y = 0.012;
    rack.add(rackAo);
    this.aoDecals.push(rackAo);
    this.interiorGroup.add(rack);

    // 11. Two Visually Distinct Room 2 Expedition Camp Cots (positive scale + sculpted cloth-draped wool throw — ZERO BoxGeometry bricks!)
    for (const [idxCot, cx, cz, ry, bagTint] of [
      [0, CONFIG.tent.cotLeftPos.x, CONFIG.tent.cotLeftPos.z, Math.PI * 0.5 + 0.05, "#f2dec0"],
      [1, CONFIG.tent.cotRightPos.x, CONFIG.tent.cotRightPos.z, Math.PI * 0.5 - 0.08, "#96aa9e"],
    ]) {
      const cot = this.assets.camp_cot_bedding.clone(true);
      this._applyPBRUpgrades(cot, "cot_bedding");
      cot.traverse((o) => {
        if (o.isMesh && o.material && o.material.color) {
          o.material.color.multiply(new THREE.Color(bagTint));
        }
      });
      cot.position.set(cx, 0.032, cz);
      cot.rotation.y = ry;
      if (idxCot === 1 && this.assets.cot_wool_throw) {
        // Sculpted cloth-draped terracotta wool throw conforming organically over the right sleeping bag foot!
        const throwBlanket = this.assets.cot_wool_throw.clone(true);
        this._applyPBRUpgrades(throwBlanket, "prop");
        throwBlanket.position.set(-0.42, 0.02, 0.0);
        throwBlanket.rotation.y = 0.06;
        cot.add(throwBlanket);
      }
      const cotAo = this._makeContactShadowDecal(0.84, 0.44, 0.48, true);
      cotAo.position.y = 0.012;
      cot.add(cotAo);
      this.aoDecals.push(cotAo);
      this.interiorGroup.add(cot);
    }

    // 12. Warm Hanging & Gear-Rack Tungsten Brass Camp Lanterns + Physical Incandescent Filament Core + Warm Halos!
    this.lanternHaloSprites = [];
    const filamentGeo = new THREE.CapsuleGeometry(0.014, 0.044, 6, 10);
    const filamentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.45, 1.88, 0.96) });
    for (const [lx, ly, lz, sc] of [
      [-0.08, 1.92, 0.72, 1.0],
      [0.0, 1.66, -1.04, 1.05],
      [CONFIG.tent.rackPos.x + 0.04, 0.89, CONFIG.tent.rackPos.z + 0.14, 0.85],
    ]) {
      const lant = this.assets.camp_lantern.clone(true);
      this._applyPBRUpgrades(lant, "prop");
      lant.position.set(lx, ly, lz);
      lant.scale.setScalar(sc);
      const fil = new THREE.Mesh(filamentGeo, filamentMat);
      fil.position.set(0, 0.115, 0);
      fil.userData.gtaoIgnore = true;
      lant.add(fil);
      this.interiorGroup.add(lant);

      const haloMat = new THREE.SpriteMaterial({
        map: this.textures.softParticle,
        color: "#ffbe68",
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(lx, ly + 0.12 * sc, lz);
      halo.scale.setScalar(0.38 * sc);
      halo.renderOrder = 4;
      this.interiorGroup.add(halo);
      this.lanternHaloSprites.push(halo);
    }

    // 13. Triple-State Companion Dog Ensemble:
    //     - Peeking Hero (Meshy cleaned + warm oatmeal knit) at frosted window + shadowed snow paw-print trail!
    //     - Cozy Curled Hero (Meshy cleaned + warm oatmeal knit + grounded multi-lobe contact AO + real shadow casting!)
    //     - Articulated 4-Legged Walking/Trotting Pup (Blender pivoted legs/head/tail) for roaming & doorway entry!
    this.dogPeekingMesh = this.assets.companion_dog_peeking.clone(true);
    this._applyPBRUpgrades(this.dogPeekingMesh, "meshy_dog_peek");
    this.dogPeekingMesh.scale.setScalar(1.08);
    // Rest extended perpendicular front paws DEAD-FLUSH on the 0.35m window sill lip while both hind paws stay grounded on snow!
    this.dogPeekingMesh.position.set(0, 0.0, 0.145);
    const dogShadowProxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const peekProxy = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.34, 4, 8), dogShadowProxyMat);
    peekProxy.position.set(0, 0.30, 0);
    peekProxy.castShadow = true;
    peekProxy.receiveShadow = false;
    peekProxy.userData.gtaoIgnore = true;
    this.dogPeekingMesh.add(peekProxy);
    this.shadowProxies.push(peekProxy);
    const dogPeekAo = this._makeContactShadowDecal(0.30, 0.32, 0.62);
    dogPeekAo.position.y = 0.010;
    this.dogPeekingMesh.add(dogPeekAo);
    this.aoDecals.push(dogPeekAo);
    // Crisp cool-shadowed canine snow pawprints leading right up to the peering pup's hind feet (Target 05!)
    for (const [px, pz, pr] of [
      [-0.08, -0.22, 0.055],
      [0.09, -0.34, 0.055],
      [-0.06, -0.50, 0.058],
      [0.12, -0.66, 0.058],
      [-0.02, -0.84, 0.060],
    ]) {
      const pawDecal = this._makeContactShadowDecal(pr, pr * 1.18, 0.56);
      pawDecal.position.set(px, 0.012, pz);
      this.dogPeekingMesh.add(pawDecal);
      this.aoDecals.push(pawDecal);
    }
    this.dogGroup.add(this.dogPeekingMesh);

    this.dogCozyMesh = this.assets.companion_dog_cozy.clone(true);
    this._applyPBRUpgrades(this.dogCozyMesh, "meshy_dog");
    this.dogCozyMesh.scale.setScalar(1.16);
    this.dogCozyMesh.position.set(0, 0.0, 0);
    // Tight grounded contact AO anchoring curled torso AND outstretched front paws firmly onto the Nordic rug!
    const dogCozyAo = this._makeContactShadowDecal(0.28, 0.24, 0.84, true);
    dogCozyAo.position.set(0.0, 0.005, 0.01);
    this.dogCozyMesh.add(dogCozyAo);
    this.aoDecals.push(dogCozyAo);
    const dogCozyPawAo = this._makeContactShadowDecal(0.16, 0.12, 0.78, true);
    dogCozyPawAo.position.set(-0.04, 0.005, 0.16);
    this.dogCozyMesh.add(dogCozyPawAo);
    this.aoDecals.push(dogCozyPawAo);
    this.dogGroup.add(this.dogCozyMesh);

    this.dogWalkMesh = this.assets.companion_dog_walk.clone(true);
    this._applyPBRUpgrades(this.dogWalkMesh, "dog_walk");
    this.dogWalkMesh.scale.setScalar(1.02);
    this.dogWalkMesh.position.set(0, 0.0, 0);
    this.dogWalkMesh.visible = false;
    this.dogWalkParts = {};
    this.dogWalkMesh.traverse((obj) => {
      const nm = obj.name.toLowerCase();
      if (nm.includes("dog_leg_fl")) this.dogWalkParts.fl = obj;
      else if (nm.includes("dog_leg_fr")) this.dogWalkParts.fr = obj;
      else if (nm.includes("dog_leg_bl")) this.dogWalkParts.bl = obj;
      else if (nm.includes("dog_leg_br")) this.dogWalkParts.br = obj;
      else if (nm.includes("dog_tail")) this.dogWalkParts.tail = obj;
      else if (nm === "dog_head") this.dogWalkParts.head = obj;
      else if (nm.includes("dog_face_features")) this.dogWalkParts.face = obj;
    });
    this.dogGroup.add(this.dogWalkMesh);

    // 14. Snow-Dusted Split Birch Exterior Firewood Stack (14 individual hideable split logs!)
    this.woodpileLogMeshes = [];
    this.woodPile = this.assets.firewood_pile.clone(true);
    this._applyPBRUpgrades(this.woodPile, "prop");
    // Sort by name (firewood_log_00 bottom .. firewood_log_13 top) so taking logs pulls cleanly from the top!
    this.woodpileLogMeshes.sort((a, b) => a.name.localeCompare(b.name));
    this.woodPile.position.set(CONFIG.tent.firewoodPos.x, 0.3, CONFIG.tent.firewoodPos.z);
    this.woodPile.rotation.y = -0.35;
    const woodAo = this._makeContactShadowDecal(0.48, 0.38, 0.74);
    woodAo.position.y = 0.022;
    this.woodPile.add(woodAo);
    this.aoDecals.push(woodAo);
    this.scene.add(this.woodPile);
    this.worldColliders.push({ x: CONFIG.tent.firewoodPos.x, z: CONFIG.tent.firewoodPos.z, r: 0.42 });

    // 15. InstancedMesh Photoreal Meshy Alpine Forest Ring with LOD0 (<11.5m) + LOD1 (>=11.5m) sharing LOD0 materials!
    this._applyPBRUpgrades(this.assets.spruce_snow_a, "spruce_snow", false);
    this._applyPBRUpgrades(this.assets.spruce_snow_b, "spruce_snow", false);
    this._applyPBRUpgrades(this.assets.birch_bare, "meshy_matte", false);
    const shareLodMaterial = (lod0Root, lod1Root) => {
      if (!lod0Root || !lod1Root) return;
      let sharedMat = null;
      lod0Root.traverse((c) => {
        if (c.isMesh && !sharedMat) sharedMat = c.material;
      });
      if (!sharedMat) return;
      lod1Root.traverse((c) => {
        if (c.isMesh) {
          c.material = sharedMat;
          c.castShadow = false;
        }
      });
    };
    shareLodMaterial(this.assets.spruce_snow_a, this.assets.spruce_snow_a_lod1);
    shareLodMaterial(this.assets.spruce_snow_b, this.assets.spruce_snow_b_lod1);
    shareLodMaterial(this.assets.birch_bare, this.assets.birch_bare_lod1);
    for (const srcTree of [this.assets.spruce_snow_a, this.assets.spruce_snow_b, this.assets.birch_bare]) {
      srcTree.traverse((c) => {
        if (c.isMesh) c.castShadow = false;
      });
    }
    const shadowProxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    // Multi-tier scalloped 3-bough evergreen shadow proxy (soft organic tree shadows, ZERO crisp 7-sided cone triangles!)
    const buildScallopedSpruceProxy = () => {
      const tiers = [
        [1.28, 2.3, 1.95],
        [0.98, 2.2, 3.45],
        [0.64, 1.9, 4.75],
      ];
      const allPos = [];
      for (const [r, h, cy] of tiers) {
        const g = new THREE.ConeGeometry(r, h, 10, 1, false).toNonIndexed();
        const pa = g.attributes.position;
        for (let vi = 0; vi < pa.count; vi++) {
          let vx = pa.getX(vi), vy = pa.getY(vi), vz = pa.getZ(vi);
          if (vy < 0) {
            const ang = Math.atan2(vz, vx);
            const scall = 0.86 + 0.16 * Math.sin(ang * 5.0 + cy);
            vx *= scall;
            vz *= scall;
          }
          allPos.push(vx, vy + cy, vz);
        }
        g.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute("position", new THREE.Float32BufferAttribute(allPos, 3));
      merged.computeVertexNormals();
      return merged;
    };
    const spruceProxyGeo = buildScallopedSpruceProxy();
    const birchProxyGeo = new THREE.CylinderGeometry(0.24, 0.30, 5.6, 6);
    birchProxyGeo.translate(0, 2.8, 0);

    const rng = seededRand(404);
    const forestGroup = new THREE.Group();
    const blocksHeroVista = (tx, tz) => {
      // Keep Shot 02 & Shot 05 exterior camera lines clear
      if (tx > 2.2 && tx < 7.2 && tz > 2.2 && tz < 7.8) return true;
      // Narrow mountain vista notch strictly behind tent ridge so Title Screen right horizon is richly forested!
      if (tz < -8.0 && tx > -2.4 && tx < 1.2) return true;
      // Narrow corridor strictly along Shot 04 right-window sightline from (-0.90, 1.88) -> distant glowing cabin at (12.6, -4.6)!
      const rayDx = 12.6 - -0.90;
      const rayDz = -4.6 - 1.88;
      const rayLen = Math.hypot(rayDx, rayDz);
      const perp = Math.abs((tx + 0.90) * (-rayDz / rayLen) + (tz - 1.88) * (rayDx / rayLen));
      if (tx > 2.4 && tx < 12.4 && perp < 1.35) return true;
      return false;
    };
    // Avoid casting a hard foreground tree shadow across the Title Screen hero snow apron (moon at 8, 15, 11)
    const inTitleShadowCorridor = (tx, tz) => tx > 2.4 && tx < 12.2 && tz > 1.8 && tz < 12.0;

    const spruceAInst = [];
    const spruceBInst = [];
    const birchInst = [];
    const spruceProxyInst = [];
    const birchProxyInst = [];

    for (let i = 0; i < 56; i++) {
      const ang = (i / 56) * Math.PI * 2 + (rng() - 0.5) * 0.12;
      const rad = 7.6 + rng() * 6.8;
      const tx = Math.cos(ang) * rad;
      const tz = Math.sin(ang) * rad;
      if (blocksHeroVista(tx, tz)) continue;
      const sc = 0.84 + rng() * 0.56;
      const sx = sc * (0.90 + rng() * 0.20);
      const sz = sc * (0.90 + rng() * 0.20);
      const ty = this.snow.sampleHeight(tx, tz) - 0.26;
      const baseRx = (rng() - 0.5) * 0.04;
      const baseRy = rng() * Math.PI * 2;
      const baseRz = (rng() - 0.5) * 0.04;
      const rec = { x: tx, y: ty, z: tz, sx, sy: sc, sz, baseRx, baseRy, baseRz, phase: rng() * 6.28, amp: 0.014 + rng() * 0.012 };
      if (i % 2 === 0) spruceAInst.push(rec);
      else spruceBInst.push(rec);
      if (rad < 11.2 && !inTitleShadowCorridor(tx, tz)) spruceProxyInst.push(rec);
      this.worldColliders.push({ x: tx, z: tz, r: 0.52 * sc });
    }
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + 0.14 + (rng() - 0.5) * 0.14;
      const rad = 7.4 + rng() * 5.8;
      const tx = Math.cos(ang) * rad;
      const tz = Math.sin(ang) * rad;
      if (blocksHeroVista(tx, tz)) continue;
      const sc = 0.78 + rng() * 0.50;
      const ty = this.snow.sampleHeight(tx, tz) - 0.24;
      const baseRy = rng() * Math.PI * 2;
      const rec = { x: tx, y: ty, z: tz, sx: sc, sy: sc, sz: sc, baseRx: 0, baseRy, baseRz: 0, phase: rng() * 6.28, amp: 0.018 + rng() * 0.012 };
      birchInst.push(rec);
      if (rad < 11.2 && !inTitleShadowCorridor(tx, tz)) birchProxyInst.push(rec);
      this.worldColliders.push({ x: tx, z: tz, r: 0.34 * sc });
    }

    // 16. Hero Framing Snowy Spruces + Dense Far-Right Title Screen Horizon Fill (+10 spruces killing bare right horizon!)
    for (const [fx, fz, fsc] of [
      [3.9, -6.2, 0.94],
      [4.8, -9.2, 1.06],
      [8.2, -7.8, 1.04],
      [10.6, -8.6, 1.08],
      [5.6, -12.4, 1.14],
      [-5.6, -9.2, 1.10],
      [-8.4, -6.2, 1.06],
      [8.8, 2.8, 1.02],
      [9.4, -0.4, 0.96],
      [9.2, 6.8, 1.06],
      [10.8, 3.6, 1.12],
      [13.6, -1.2, 1.06],
      [-7.4, -10.8, 1.12],
      [11.8, 1.0, 1.16],
      [13.0, -1.6, 1.22],
      [12.4, 4.4, 1.14],
      [13.8, -4.6, 1.18],
      [11.2, 7.6, 1.12],
      [14.2, 1.8, 1.24],
      [-1.8, -12.2, 1.25],
      [0.6, -12.8, 1.30],
      [2.8, -13.2, 1.24],
      [5.2, -13.6, 1.28],
      [8.6, -12.4, 1.22],
      [11.0, -9.2, 1.18],
      // Dense far-right & right-rear Title Screen horizon timberline fill + 5 spruces framing distant cabin (13.2, -16.2)!
      [7.4, -15.4, 1.28],
      [9.6, -14.8, 1.32],
      [11.8, -13.6, 1.26],
      [13.6, -11.4, 1.24],
      [15.2, -8.2, 1.28],
      [15.6, -3.8, 1.30],
      [15.4, 0.4, 1.26],
      [14.6, 5.4, 1.22],
      [12.8, 8.2, 1.18],
      [15.8, -13.2, 1.34],
      [11.8, -9.8, 1.18],
      [13.2, -11.2, 1.24],
      [14.4, -10.8, 1.28],
      [12.4, -12.0, 1.26],
      [1.8, -14.6, 1.26],
      [3.6, -15.2, 1.30],
      [5.4, -15.8, 1.28],
      [7.2, -17.4, 1.32],
      [9.4, -17.8, 1.34],
      [5.2, -7.8, 0.98],
      [7.6, -9.4, 1.06],
      [9.8, -11.8, 1.14],
      [11.6, -13.2, 1.18],
      [15.4, -14.8, 1.24],
      // Close lower-right Title Screen hillside horizon gap cleanly (framing Shot 04 right-window cabin vista cleanly!)
      [6.2, -7.4, 1.15],
      [7.4, -8.4, 1.25],
      [9.6, -9.4, 1.22],
      [11.2, -10.2, 1.28],
      [8.6, 1.4, 1.06],
      [10.2, 1.6, 1.12],
      // Distant right-horizon spruce ridge backing Shot 04 cabin & Title twilight skyline (closes right-horizon baldness!)
      [17.5, -5.2, 1.30],
      [18.2, -1.8, 1.26],
      [17.8, 2.6, 1.24],
      [18.8, -13.6, 1.32],
      [14.8, -15.4, 1.28],
      [12.8, -16.8, 1.30],
      // Layered spruces flanking Shot 04 cabin tightly on both sides & filling rear/right horizon treeline cleanly!
      [9.4, -5.4, 1.12],
      [9.8, -4.3, 1.04],
      [10.8, -6.6, 1.18],
      [10.6, -2.2, 1.08],
      [11.0, -3.1, 1.06],
      [11.4, -1.6, 1.10],
      [11.8, -6.4, 1.16],
      [13.4, -7.4, 1.24],
      [13.6, -2.0, 1.20],
      [15.6, -6.4, 1.30],
      [16.0, -2.6, 1.28],
      [10.2, -2.8, 1.06],
      [14.8, -4.8, 1.26],
      [8.4, -4.2, 1.08],
      // Extra far-background pine treeline closing bare snow horizon shelf in Shot 01 / 02 / Title!
      [-12.2, -11.4, 1.32],
      [-9.8, -13.0, 1.28],
      [-6.2, -13.6, 1.30],
      [-3.4, -14.2, 1.26],
      [16.2, -9.8, 1.34],
      [16.8, -0.4, 1.30],
      [15.8, 4.2, 1.26],
    ]) {
      if (blocksHeroVista(fx, fz)) continue;
      const ty = this.snow.sampleHeight(fx, fz) - 0.26;
      const rec = { x: fx, y: ty, z: fz, sx: fsc, sy: fsc, sz: fsc, baseRx: 0, baseRy: fx * 1.1, baseRz: 0, phase: fx * 0.7, amp: 0.012 };
      if (fx > 5) spruceAInst.push(rec);
      else spruceBInst.push(rec);
      if (Math.hypot(fx, fz) < 11.2 && !inTitleShadowCorridor(fx, fz)) spruceProxyInst.push(rec);
      this.worldColliders.push({ x: fx, z: fz, r: 0.50 * fsc });
    }

    // 16B. Low Snow-Laden Edge Saplings softening the snowfield-to-timberline transition (lean 8-sapling budget keeps <8ms P99.9!)
    for (let si = 0; si < 8; si++) {
      const ang = (si / 8) * Math.PI * 2 + 0.28 + (rng() - 0.5) * 0.16;
      const rad = 5.9 + rng() * 2.2;
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      if (blocksHeroVista(sx, sz)) continue;
      // Keep camp clearing, front doorway approach & exterior dog route 100% open
      if (Math.abs(sx) < 4.3 && Math.abs(sz) < 4.8) continue;
      if (sx > -2.5 && sx < 3.6 && sz > 1.8 && sz < 7.2) continue;
      const sc = 0.36 + rng() * 0.18;
      const sy = this.snow.sampleHeight(sx, sz) - 0.14;
      const rec = { x: sx, y: sy, z: sz, sx: sc * 1.08, sy: sc, sz: sc * 1.08, baseRx: (rng() - 0.5) * 0.06, baseRy: rng() * Math.PI * 2, baseRz: (rng() - 0.5) * 0.06, phase: rng() * 6.28, amp: 0.022 };
      if (si % 2 === 0) spruceAInst.push(rec);
      else spruceBInst.push(rec);
    }

    this.instancedForest = [];
    this.forestSwayBuckets = [[], [], [], []];
    const buildInstancedTrees = (srcRoot, list, swayEnabled = true) => {
      if (!list.length || !srcRoot) return;
      srcRoot.updateMatrixWorld(true);
      const meshes = [];
      srcRoot.traverse((c) => {
        if (c.isMesh) {
          const g = c.geometry.clone();
          g.applyMatrix4(c.matrixWorld);
          meshes.push({ geo: g, mat: c.material });
        }
      });
      // Partition 360-deg forest into 4 spatial quadrants with pre-allocated reusable Float32Array buffers (ZERO 15Hz GC churn!)
      const quads = [[], [], [], []];
      for (const r of list) {
        const qi = (r.x >= 0 ? 1 : 0) | (r.z >= 0 ? 2 : 0);
        quads[qi].push(r);
      }
      const dummy = new THREE.Object3D();
      for (let qi = 0; qi < 4; qi++) {
        const qList = quads[qi];
        if (!qList.length) continue;
        const sharedBuf = new Float32Array(qList.length * 16);
        for (let idx = 0; idx < qList.length; idx++) {
          const r = qList[idx];
          dummy.position.set(r.x, r.y, r.z);
          dummy.rotation.set(r.baseRx, r.baseRy, r.baseRz);
          dummy.scale.set(r.sx, r.sy, r.sz);
          dummy.updateMatrix();
          dummy.matrix.toArray(sharedBuf, idx * 16);
        }
        const ims = [];
        for (const { geo, mat } of meshes) {
          const im = new THREE.InstancedMesh(geo, mat, qList.length);
          im.castShadow = false;
          im.receiveShadow = true;
          im.frustumCulled = true;
          im.instanceMatrix.array.set(sharedBuf);
          im.instanceMatrix.needsUpdate = true;
          im.computeBoundingSphere();
          if (im.boundingSphere) im.boundingSphere.radius += 1.2;
          im.userData.gtaoIgnore = true;
          forestGroup.add(im);
          ims.push(im);
          this.instancedForest.push({ mesh: im, list: qList, quad: qi });
        }
        if (swayEnabled) {
          this.forestSwayBuckets[qi].push({ list: qList, buf: sharedBuf, meshes: ims });
        }
      }
    };
    const splitLod = (arr) => {
      const near = [];
      const far = [];
      for (const r of arr) {
        if (Math.hypot(r.x, r.z) < 11.5) near.push(r);
        else far.push(r);
      }
      return [near, far];
    };
    const [spANear, spAFar] = splitLod(spruceAInst);
    const [spBNear, spBFar] = splitLod(spruceBInst);
    const [biNear, biFar] = splitLod(birchInst);
    buildInstancedTrees(this.assets.spruce_snow_a, spANear, true);
    buildInstancedTrees(this.assets.spruce_snow_a_lod1 || this.assets.spruce_snow_a, spAFar, true);
    buildInstancedTrees(this.assets.spruce_snow_b, spBNear, true);
    buildInstancedTrees(this.assets.spruce_snow_b_lod1 || this.assets.spruce_snow_b, spBFar, true);
    buildInstancedTrees(this.assets.birch_bare, biNear, true);
    buildInstancedTrees(this.assets.birch_bare_lod1 || this.assets.birch_bare, biFar, true);

    // 16C. 14 Gnarled Low Alpine Dwarf-Juniper Shrubs tucked organically along the treeline skirt (zero foreground clutter!)
    if (this.assets.alpine_shrub) {
      this._applyPBRUpgrades(this.assets.alpine_shrub, "spruce_snow", false);
      this.assets.alpine_shrub.traverse((c) => {
        if (c.isMesh) c.castShadow = false;
      });
      const shrubInst = [];
      for (let bi = 0; bi < 28; bi++) {
        const ang = (bi / 28) * Math.PI * 2 + 0.17 + (rng() - 0.5) * 0.22;
        const rad = 6.3 + rng() * 4.8;
        const bx = Math.cos(ang) * rad;
        const bz = Math.sin(ang) * rad;
        if (blocksHeroVista(bx, bz)) continue;
        if (Math.abs(bx) < 4.2 && Math.abs(bz) < 4.6) continue;
        // Keep front apron & right-window dog court cleanly uncluttered in Shots 02 & 05!
        if (bx > -2.2 && bx < 6.4 && bz > -0.4 && bz < 6.8) continue;
        const sc = 0.48 + rng() * 0.30;
        const by = this.snow.sampleHeight(bx, bz) - 0.04;
        shrubInst.push({
          x: bx, y: by, z: bz,
          sx: sc * (0.9 + rng() * 0.25), sy: sc * (0.82 + rng() * 0.24), sz: sc * (0.9 + rng() * 0.25),
          baseRx: (rng() - 0.5) * 0.08, baseRy: rng() * Math.PI * 2, baseRz: (rng() - 0.5) * 0.08,
          phase: rng() * 6.28, amp: 0.0,
        });
        if (shrubInst.length >= 14) break;
      }
      buildInstancedTrees(this.assets.alpine_shrub, shrubInst, false);
    }

    const buildInstancedProxies = (geo, list) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, shadowProxyMat, list.length);
      im.castShadow = true;
      im.receiveShadow = false;
      im.frustumCulled = false;
      const dummy = new THREE.Object3D();
      for (let idx = 0; idx < list.length; idx++) {
        const r = list[idx];
        dummy.position.set(r.x, r.y, r.z);
        dummy.rotation.set(r.baseRx, r.baseRy, r.baseRz);
        dummy.scale.set(r.sx, r.sy, r.sz);
        dummy.updateMatrix();
        im.setMatrixAt(idx, dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
      im.userData.gtaoIgnore = true;
      forestGroup.add(im);
      this.shadowProxies.push(im);
    };
    buildInstancedProxies(spruceProxyGeo, spruceProxyInst);
    buildInstancedProxies(birchProxyGeo, birchProxyInst);

    // Subtle Distant Alpine Cabin grounded cleanly inside snowfield basin at (14.2, -6.2) along right-window sightline!
    for (const [cx, cz, ry, sc] of [
      [14.2, -6.2, -1.14, 0.44],
    ]) {
      const cabin = this.assets.distant_cabin.clone(true);
      this._applyPBRUpgrades(cabin, "cabin");
      cabin.scale.setScalar(sc);
      const cy = this.snow.sampleHeight(cx, cz) - 0.16;
      cabin.position.set(cx, cy, cz);
      cabin.rotation.y = ry;
      if (this.cabinPorchLight) {
        this.cabinPorchLight.position.set(cx - 0.55, cy + 1.15, cz + 0.95);
      }
      forestGroup.add(cabin);
      this.worldColliders.push({ x: cx, z: cz, r: 2.2 * sc });
    }
    this.scene.add(forestGroup);

    this._syncExteriorPropGrounding();
  }

  /**
   * Dynamically re-grounds ALL exterior static props & pad pegs whenever snow deforms or flattens
   * (eliminates 20–36cm floating woodpile & buried shovel completely!).
   */
  _syncExteriorPropGrounding() {
    this.lastSnowVersion = this.snow.heightVersion;
    if (this.tentBagMesh) {
      // Sink slumped duffel deeper (-4.5cm) into snow hollow so pack rests heavily in the drift!
      this.tentBagMesh.position.y = this.snow.sampleHeight(1.95, 2.85) - 0.045;
    }
    if (this.worldShovelMesh) {
      // Plant upright shovel blade -7.5cm into snowdrift so blade tip anchors solidly & full shaft + D-handle tower cleanly!
      const shY = this.snow.sampleHeight(-2.12, 3.22);
      this.worldShovelMesh.position.y = shY - 0.075;
      if (this.worldShovelAo) this.worldShovelAo.position.y = shY + 0.014;
    }
    for (const pc of this.pelicanCases || []) {
      const px = pc.userData.px;
      const pz = pc.userData.pz;
      // Sample center + 4 corners & seat below lowest corner so sloped snow berms NEVER show floating gaps through windows!
      const minH = Math.min(
        this.snow.sampleHeight(px, pz),
        this.snow.sampleHeight(px - 0.30, pz - 0.22),
        this.snow.sampleHeight(px + 0.30, pz - 0.22),
        this.snow.sampleHeight(px - 0.30, pz + 0.22),
        this.snow.sampleHeight(px + 0.30, pz + 0.22)
      );
      pc.position.y = minH - 0.068;
    }
    if (this.airPumpMesh) {
      const pumpX = 1.88;
      const pumpZ = 3.16;
      const pumpY = this.snow.sampleHeight(pumpX, pumpZ) - 0.022;
      this.airPumpMesh.position.y = pumpY;
      // Dynamically conform low-poly corrugated air-hose via fast 16-segment snow LUT (<0.04ms CPU!)
      const midSnowY = this.snow.sampleHeight(1.74, 2.79);
      const hoseNeedUpdate =
        this._lastPumpHoseY === undefined ||
        Math.abs(pumpY - this._lastPumpHoseY) > 0.005 ||
        Math.abs(midSnowY - this._lastMidSnowY) > 0.005;
      if (hoseNeedUpdate) {
        this._lastPumpHoseY = pumpY;
        this._lastMidSnowY = midSnowY;
        const hoseObj = this.airPumpMesh.getObjectByName("pump_hose");
        if (hoseObj && hoseObj.geometry && hoseObj.geometry.attributes.position) {
          const pos = hoseObj.geometry.attributes.position;
          if (!this._hoseOrigY) {
            this._hoseOrigY = new Float32Array(pos.count);
            this._hoseCenterY = new Float32Array(pos.count);
            const nBuckets = 72;
            const bSum = new Float32Array(nBuckets);
            const bCnt = new Uint16Array(nBuckets);
            for (let vi = 0; vi < pos.count; vi++) {
              const yv = pos.getY(vi);
              this._hoseOrigY[vi] = yv;
              const u0 = Math.max(0, Math.min(0.9999, (-pos.getZ(vi) - 0.088) / (0.740 - 0.088)));
              const bi = Math.floor(u0 * nBuckets);
              bSum[bi] += yv;
              bCnt[bi]++;
            }
            for (let vi = 0; vi < pos.count; vi++) {
              const u0 = Math.max(0, Math.min(0.9999, (-pos.getZ(vi) - 0.088) / (0.740 - 0.088)));
              const bi = Math.floor(u0 * nBuckets);
              this._hoseCenterY[vi] = bCnt[bi] > 0 ? bSum[bi] / bCnt[bi] : this._hoseOrigY[vi];
            }
          }
          // 17-sample centerline snow height LUT along hose from pump to Boston valve (17 lookups instead of 10,387!)
          const lut = this._hoseSnowLut;
          for (let li = 0; li <= 16; li++) {
            const lu = li / 16;
            const wx = pumpX - 0.28 * lu;
            const wz = pumpZ - (0.088 + 0.652 * lu);
            lut[li] = this.snow.sampleHeight(wx, wz) - pumpY;
          }
          const valveWorldY = 0.250;
          const valveLocalTargetY = valveWorldY - pumpY;
          const hoseEmbedY = 0.013;
          for (let vi = 0; vi < pos.count; vi++) {
            const lz = pos.getZ(vi);
            const origY = this._hoseOrigY[vi];
            const origCtrY = this._hoseCenterY[vi];
            const dy = origY - origCtrY;
            const u = Math.max(0, Math.min(1, (-lz - 0.088) / (0.740 - 0.088)));
            const lf = u * 16;
            const li0 = Math.min(15, Math.floor(lf));
            const lt = lf - li0;
            const groundLocalY = lut[li0] + (lut[li0 + 1] - lut[li0]) * lt;
            const midW = Math.sin(Math.min(1, Math.max(0, (u - 0.04) / 0.84)) * Math.PI);
            const endW = Math.max(0, (u - 0.72) / 0.28);
            const newCtrY = groundLocalY + hoseEmbedY;
            const ctrShift = (newCtrY - origCtrY) * (midW * midW);
            const valveCorr = (valveLocalTargetY - 0.244) * (endW * endW);
            pos.setY(vi, origCtrY + ctrShift + dy + valveCorr);
          }
          pos.needsUpdate = true;
        }
      }
    }
    if (this.woodPile) {
      const wx = CONFIG.tent.firewoodPos.x;
      const wz = CONFIG.tent.firewoodPos.z;
      const minW = Math.min(
        this.snow.sampleHeight(wx, wz),
        this.snow.sampleHeight(wx - 0.34, wz - 0.24),
        this.snow.sampleHeight(wx + 0.34, wz + 0.24)
      );
      this.woodPile.position.y = minW - 0.032;
    }
    if (this.padPegs && this.padRopeInstMesh) {
      for (let i = 0; i < this.padPegs.length; i++) {
        const peg = this.padPegs[i];
        const { cx, cz } = peg.userData;
        const h = this.snow.sampleHeight(cx, cz);
        peg.position.set(cx, h + 0.12, cz);
        this._padPts[i].set(cx, h + 0.20, cz);
      }
      const subN = this.padRopeSubSegs || 6;
      let segIdx = 0;
      for (let side = 0; side < this._padPts.length; side++) {
        const a = this._padPts[side];
        const b = this._padPts[(side + 1) % this._padPts.length];
        for (let k = 0; k < subN; k++) {
          const u0 = k / subN;
          const u1 = (k + 1) / subN;
          const x0 = a.x + (b.x - a.x) * u0;
          const z0 = a.z + (b.z - a.z) * u0;
          const y0 = Math.max(this.snow.sampleHeight(x0, z0) + 0.016, a.y + (b.y - a.y) * u0 - 0.035 * Math.sin(Math.PI * u0));
          const x1 = a.x + (b.x - a.x) * u1;
          const z1 = a.z + (b.z - a.z) * u1;
          const y1 = Math.max(this.snow.sampleHeight(x1, z1) + 0.016, a.y + (b.y - a.y) * u1 - 0.035 * Math.sin(Math.PI * u1));
          this._tmpV1.set(x1 - x0, y1 - y0, z1 - z0);
          const len = this._tmpV1.length();
          this._tmpV2.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
          this._tmpQuat.setFromUnitVectors(this._tmpUp, this._tmpV1.normalize());
          this._tmpScale.set(1, len, 1);
          this._tmpMat4.compose(this._tmpV2, this._tmpQuat, this._tmpScale);
          this.padRopeInstMesh.setMatrixAt(segIdx++, this._tmpMat4);
        }
      }
      this.padRopeInstMesh.instanceMatrix.needsUpdate = true;
    }
    const tentOffY = this.tentModel ? this.tentModel.position.y : 0;
    for (let i = 0; i < CONFIG.tent.stakes.length; i++) {
      const st = CONFIG.tent.stakes[i];
      const sh = this.snow.sampleHeight(st.x, st.z);
      this.stakeGroundY[i] = sh - tentOffY;
      if (this.stakeBeacons[i]) {
        this.stakeBeacons[i].position.y = sh + 0.03;
      }
      if (this.stakeAoDecals[i]) {
        this.stakeAoDecals[i].position.y = sh + 0.014;
      }
    }
    if (this.valveBeacon) {
      this.valveBeacon.position.y = this.snow.sampleHeight(CONFIG.tent.valvePos.x, CONFIG.tent.valvePos.z) + 0.04;
    }
  }

  spawnSnowFling(ev) {
    // 1. Single-draw instanced irregular angular snow chunks
    for (let i = 0; i < 10; i++) {
      const c = this.snowClumps[this.clumpCursor];
      this.clumpCursor = (this.clumpCursor + 1) % this.snowClumps.length;
      c.active = true;
      c.x = ev.x + (Math.random() - 0.5) * 0.36;
      c.y = ev.y + Math.random() * 0.14;
      c.z = ev.z + (Math.random() - 0.5) * 0.36;
      c.sx = 0.55 + Math.random() * 0.9;
      c.sy = 0.45 + Math.random() * 0.7;
      c.sz = 0.55 + Math.random() * 0.9;
      c.rx = Math.random() * 6;
      c.ry = Math.random() * 6;
      c.rz = Math.random() * 6;
      c.vx = ev.vx + (Math.random() - 0.5) * 1.1;
      c.vy = ev.vy + Math.random() * 0.9;
      c.vz = ev.vz + (Math.random() - 0.5) * 1.1;
      c.life = 0;
      c.maxLife = 0.55 + Math.random() * 0.28;
    }
    this._clumpActive = true;
    if (this.snowClumpInstMesh) this.snowClumpInstMesh.visible = true;
    // 2. Billowing powdery snow-dust spray mist!
    for (let i = 0; i < 24; i++) {
      const s = this.sprayState[this.sprayCursor];
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayState.length;
      s.x = ev.x + (Math.random() - 0.5) * 0.45;
      s.y = ev.y + Math.random() * 0.18;
      s.z = ev.z + (Math.random() - 0.5) * 0.45;
      s.vx = ev.vx * (0.6 + Math.random() * 0.65) + (Math.random() - 0.5) * 1.4;
      s.vy = ev.vy * (0.45 + Math.random() * 0.55);
      s.vz = ev.vz * (0.6 + Math.random() * 0.65) + (Math.random() - 0.5) * 1.4;
      s.life = 0;
      s.maxLife = 0.45 + Math.random() * 0.35;
    }
  }

  spawnStakeIce(ev) {
    // Crisp snow/ice powder burst when mallet drives snow stake (NO welding sparks!)
    for (let i = 0; i < 16; i++) {
      const s = this.sprayState[this.sprayCursor];
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayState.length;
      const a = Math.random() * Math.PI * 2;
      const spd = 0.55 + Math.random() * 1.3;
      s.x = ev.x;
      s.y = ev.y;
      s.z = ev.z;
      s.vx = Math.cos(a) * spd;
      s.vy = 0.9 + Math.random() * 1.2;
      s.vz = Math.sin(a) * spd;
      s.life = 0;
      s.maxLife = 0.36 + Math.random() * 0.22;
    }
  }

  spawnBreathPuff(ev) {
    for (let i = 0; i < 3; i++) {
      const b = this.breathState[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % this.breathState.length;
      b.x = ev.x + (Math.random() - 0.5) * 0.06;
      b.y = ev.y + (Math.random() - 0.5) * 0.04;
      b.z = ev.z + (Math.random() - 0.5) * 0.06;
      b.vx = (ev.vx || 0) + (Math.random() - 0.5) * 0.12;
      b.vy = 0.16 + Math.random() * 0.08;
      b.vz = (ev.vz || 0) + (Math.random() - 0.5) * 0.12;
      b.life = 0;
    }
  }

  spawnSmokeHaze(ev) {
    for (let i = 0; i < 5; i++) {
      const b = this.breathState[this.breathCursor];
      this.breathCursor = (this.breathCursor + 1) % this.breathState.length;
      b.x = ev.x + (Math.random() - 0.5) * 0.25;
      b.y = ev.y + Math.random() * 0.12;
      b.z = ev.z + (Math.random() - 0.5) * 0.25;
      b.vx = (Math.random() - 0.5) * 0.25;
      b.vy = 0.30 + Math.random() * 0.15;
      b.vz = (Math.random() - 0.5) * 0.25;
      b.life = 0;
    }
  }

  setCameraPreset(presetId) {
    if (!presetId) {
      this.cameraOverride = null;
      this.cameraPresetId = null;
      this.camera.fov = this.userFov;
      this.camera.updateProjectionMatrix();
      return true;
    }
    const preset = CONFIG.cameraPresets[presetId];
    if (!preset) return false;
    this.cameraOverride = preset;
    this.cameraPresetId = presetId;
    this.camera.fov = preset.fov;
    this.camera.position.set(...preset.pos);
    this.camera.lookAt(...preset.target);
    this.camera.updateProjectionMatrix();
    return true;
  }

  setClayMode(enabled) {
    const flag = Boolean(enabled);
    if (flag === this.clayMode) return;
    this.clayMode = flag;

    if (flag) {
      this.savedMaterials.clear();
      this.scene.traverse((obj) => {
        if (obj.isSprite) {
          obj.visible = false;
          return;
        }
        if (!obj.isMesh) return;
        if (
          obj === this.skyMesh ||
          obj === this.shovelAimRing ||
          obj === this.valveBeacon ||
          obj === this.fireVolumeMesh ||
          this.fgFlameMeshes.includes(obj) ||
          this.batchedBillboards.includes(obj) ||
          this.shadowProxies.includes(obj) ||
          this.aoDecals.includes(obj) ||
          this.stakeBeacons.includes(obj)
        ) {
          obj.visible = false;
          return;
        }
        this.savedMaterials.set(obj, obj.material);
        const lname = obj.name.toLowerCase();
        // Keep transparent TPU/glass panes semi-transparent in clay mode so interior silhouettes inspect cleanly!
        obj.material =
          lname.includes("tpu_windows") || lname.includes("tpu_door") || lname.includes("stove_glass")
            ? this.clayGlassMat
            : this.clayMat;
      });
      this.particlesGroup.visible = false;
      this.viewmodelGroup.visible = false;
      if (this.viewmodelPass) this.viewmodelPass.enabled = false;
      this.stakeBeaconGroup.visible = false;
      this.scene.background = this.clayBg;
      this._savedFog = this.scene.fog;
      this.scene.fog = null;
      this.scene.environment = null;
      this.clayKey.intensity = 2.4;
      this.clayFill.intensity = 1.1;
      this.sunLight.intensity = 0.0;
      this.hemiLight.intensity = 0.0;
      this.rimLight.intensity = 0.0;
      this.lanternShadowSpot.intensity = 0.0;
      this.lanternShadowSpot.shadow.autoUpdate = false;
      this.stoveHearthSpot.intensity = 0.0;
      this.stoveHearthSpot.shadow.autoUpdate = false;
      this.lanternLight1.intensity = 0.0;
      this.lanternLight2.intensity = 0.0;
      this.ceilingWarmLight.intensity = 0.0;
      this.interiorBounceLight.intensity = 0.0;
      if (this.windowMoonFillL) this.windowMoonFillL.intensity = 0.0;
      if (this.windowMoonFillR) this.windowMoonFillR.intensity = 0.0;
      this.stoveLight.intensity = 0.0;
      this.stoveBounceLight.intensity = 0.0;
      this.burnerLight.intensity = 0.0;
      this.spillRightLight.intensity = 0.0;
      this.spillRightLight.shadow.autoUpdate = false;
      this.spillFrontLight.intensity = 0.0;
      this.dogRimLight.intensity = 0.0;
      if (this.cabinPorchLight) this.cabinPorchLight.intensity = 0.0;
    } else {
      for (const [obj, mat] of this.savedMaterials.entries()) {
        obj.material = mat;
      }
      this.savedMaterials.clear();
      this.skyMesh.visible = true;
      for (const d of this.aoDecals) {
        if (!this.stakeAoDecals?.includes(d)) d.visible = true;
      }
      for (const p of this.shadowProxies) p.visible = true;
      if (this.fireVolumeMesh) this.fireVolumeMesh.visible = true;
      for (const fm of this.fgFlameMeshes) fm.visible = true;
      for (const lh of this.lanternHaloSprites) lh.visible = true;
      for (const bb of this.batchedBillboards) bb.visible = true;
      this.particlesGroup.visible = true;
      this.stakeBeaconGroup.visible = true;
      this.scene.background = null;
      this.scene.fog = this._savedFog || new THREE.FogExp2("#c2cedb", 0.058);
      this.clayKey.intensity = 0.0;
      this.clayFill.intensity = 0.0;
      this.activeEnv = ""; // force immediate env refresh!
      this.sunShadowDirty = true;
      this.interiorShadowDirty = true;
      this._spillShadowDirty = true;
    }
  }

  update(dt, sim, interpAlpha = 1.0) {
    if (!this.loaded || this.contextLost) return;
    if (!sim.paused && !sim.hypothermiaFailed && !sim.expeditionSummaryOpen) {
      this.renderClock += dt;
    }
    const t = sim.time;
    const isTitlePreview = !sim.started && !this.cameraOverride;
    const tw = isTitlePreview ? 0.96 : sim.weather.timeOfDay;
    const tentUp = isTitlePreview || sim.tent.stage === "inflated" ? 1.0 : 0.0;
    const fireInt = isTitlePreview ? 0.88 : sim.stove.fireIntensity;
    const emberInt = isTitlePreview ? 0.95 : Math.max(fireInt, sim.stove.emberGlow || 0);
    const motionScale = this.reduceMotion ? 0.0 : 1.0;

    // Dynamically re-ground exterior props & pegs after ANY snow deformation!
    if (this.snow.heightVersion !== this.lastSnowVersion) {
      this._syncExteriorPropGrounding();
    }

    // Sync visible exterior birch woodpile stack count AND hide top snow cushion immediately once top logs harvested (ZERO floating snow!)
    if (this.woodpileLogMeshes.length > 0 && sim.world) {
      const remain = isTitlePreview ? 14 : sim.world.woodpileLogs;
      for (let i = 0; i < this.woodpileLogMeshes.length; i++) {
        this.woodpileLogMeshes[i].visible = i < remain;
      }
      if (this.woodpileSnowMesh) {
        this.woodpileSnowMesh.visible = remain >= 14;
      }
    }

    for (const ev of sim.drainEvents()) {
      if (ev.type === "snow_fling") this.spawnSnowFling(ev);
      else if (ev.type === "stake_ice") this.spawnStakeIce(ev);
      else if (ev.type === "wood_chips") this.spawnStakeIce(ev);
      else if (ev.type === "shovel_miss") this._aimRingMissFlash = 1.0;
      else if (ev.type === "breath_puff") this.spawnBreathPuff(ev);
      else if (ev.type === "smoke_haze") this.spawnSmokeHaze(ev);
    }
    if (this._aimRingMissFlash > 0) {
      this._aimRingMissFlash = Math.max(0, this._aimRingMissFlash - dt * 4.2);
    }

    this.skyMat.uniforms.uTwilight.value = tw;
    this.skyMat.uniforms.uTime.value = t;

    const interiorGlow = tentUp * Math.min(1.0, (0.34 + 0.66 * tw) * (emberInt > 0.05 ? 1.0 : 0.45));

    // Smooth continuous interiorViewBlend (0..1) across doorway -> ZERO jarring fog/light pop!
    const presetInterior =
      this.cameraPresetId === "03_woodburn_stove_macro" ||
      this.cameraPresetId === "crop_stove_grate" ||
      this.cameraPresetId === "04_cozy_interior_night";
    const interiorViewBlend = presetInterior
      ? 1.0
      : this.cameraOverride || isTitlePreview
        ? 0.0
        : (sim.player.insideBlend ?? (sim.player.insideTent ? 1.0 : 0.0));
    const viewingInterior = interiorViewBlend > 0.04;

    if (!this.clayMode) {
      const wantEnv = tw > 0.45 ? "night" : "day";
      if (wantEnv !== this.activeEnv) {
        this.activeEnv = wantEnv;
        this.scene.environment = wantEnv === "night" ? this.envNight : this.envDay;
        if (this.viewmodelScene) this.viewmodelScene.environment = this.scene.environment;
      }
      this.scene.environmentIntensity = 0.76 * (1 - tw) + 0.20 * tw;
      if (this.viewmodelScene) this.viewmodelScene.environmentIntensity = this.scene.environmentIntensity;

      this.scene.fog.color.copy(this._dayFog).lerp(this._nightFog, tw);
      const act1FogBoost = !isTitlePreview && sim.act === 1 ? 0.084 : 0.068;
      const extFog = act1FogBoost * (1 - tw) + 0.042 * tw;
      this.scene.fog.density = extFog * (1 - interiorViewBlend) + 0.015 * interiorViewBlend;

      this.hemiLight.color.copy(this._dayHemiSky).lerp(this._nightHemiSky, tw);
      this.hemiLight.groundColor.copy(this._dayHemiGnd).lerp(this._nightHemiGnd, tw);
      // Deepen exterior night illumination when viewing from inside (Target 04 pitch-dark blue storm vs warm amber hearth chiaroscuro!)
      const intNightDarken = 1.0 - interiorViewBlend * tw * 0.62;
      this.hemiLight.intensity = (0.78 * (1 - tw) + 0.28 * tw) * intNightDarken;

      this.sunLight.color.copy(this._daySun).lerp(this._nightMoon, tw);
      this.sunLight.position.copy(this._daySunPos).lerp(this._nightMoonPos, tw);
      this.sunLight.intensity = (0.82 * (1 - tw) + 0.30 * tw) * intNightDarken;
      this.rimLight.intensity = (0.24 * (1 - tw) + 0.14 * tw) * intNightDarken;

      // On-demand directional shadow refresh ONLY when shadow-casting geometry changes (snow.mesh.castShadow is false!)
      const sSnap = this._sunSnap;
      const curLogs = sim.world ? sim.world.woodpileLogs : 14;
      const curStakeSum = sim.tent.stakeHits ? sim.tent.stakeHits.reduce((a, b) => a + b, 0) : 0;
      const dogExterior = sim.dog.state !== "cozy_inside";
      const dogMovedExt = dogExterior && Math.hypot(sim.dog.x - sSnap.dogX, sim.dog.z - sSnap.dogZ) > 0.14;
      const stageChangedNow = sim.tent.stage !== sSnap.stage;
      const sunChanged =
        Math.abs(tw - sSnap.tw) > 0.05 ||
        stageChangedNow ||
        Math.abs((sim.tent.inflationFrac ?? 0) - sSnap.infl) > 0.10 ||
        curLogs !== sSnap.logs ||
        curStakeSum !== sSnap.stakeSum ||
        dogMovedExt ||
        Math.abs(sim.tent.doorZip - sSnap.doorZip) > 0.10;
      if (sunChanged) {
        this.sunShadowDirty = true;
        // Defer 2K shadow map rebuild by 1 frame on stage transitions so it NEVER collides with flattenPadForTent() on the same CPU frame!
        if (stageChangedNow) {
          this._deferSunShadowFrame = true;
          sSnap.stage = sim.tent.stage;
        }
      }
      this._sunShadowUpdatedThisFrame = false;
      if (this._deferSunShadowFrame) {
        this._deferSunShadowFrame = false;
      } else if (this.sunShadowDirty && (this.renderClock - this._lastSunRefreshAt >= 0.50 || stageChangedNow)) {
        this.sunLight.shadow.needsUpdate = true;
        this._sunShadowUpdatedThisFrame = true;
        this.sunShadowDirty = false;
        this._lastSunRefreshAt = this.renderClock;
        sSnap.tw = tw;
        sSnap.stage = sim.tent.stage;
        sSnap.infl = sim.tent.inflationFrac ?? 0;
        sSnap.logs = curLogs;
        sSnap.stakeSum = curStakeSum;
        sSnap.dogX = sim.dog.x;
        sSnap.dogZ = sim.dog.z;
        sSnap.doorZip = sim.tent.doorZip;
      }

      const flicker = 1.0 + (0.06 * Math.sin(t * 16.5) + 0.035 * Math.cos(t * 27.4)) * motionScale;
      const lanternScale = tentUp * (0.64 + 1.38 * tw);

      // On-demand interior shadow updates ONLY when interior dynamic state changes (ignore dog roaming OUTSIDE tent & stagger away from sunShadow!)
      const snap = this._shadowSnap;
      const dogInsideOrEntering = sim.dog.state === "entering" || sim.dog.state === "cozy_inside";
      const dynChanged =
        (dogInsideOrEntering && Math.hypot(sim.dog.x - snap.dogX, sim.dog.z - snap.dogZ) > 0.06) ||
        Math.abs(sim.tent.doorZip - snap.doorZip) > 0.05 ||
        Math.abs((sim.tent.inflationFrac ?? 1) - snap.infl) > 0.08 ||
        Boolean(sim.stove.lit) !== snap.lit ||
        viewingInterior !== snap.inside;
      if (dynChanged) {
        this.interiorShadowDirty = true;
      }
      const canRefreshShadow =
        !this._sunShadowUpdatedThisFrame &&
        this.interiorShadowDirty &&
        (this.renderClock - this._lastShadowRefreshAt >= 0.22 || viewingInterior !== snap.inside);
      const wantLanternShadow = viewingInterior && lanternScale > 0.2;
      this.lanternShadowSpot.intensity = interiorViewBlend * lanternScale * 1.44;
      this.lanternShadowSpot.shadow.autoUpdate = false;

      const wantStoveShadow = viewingInterior && (fireInt > 0.08 || (sim.stove.emberGlow || 0) > 0.08);
      this.stoveHearthSpot.intensity = interiorViewBlend * tentUp * (fireInt * 1.30 + (sim.stove.emberGlow || 0) * 0.34) * flicker;
      this.stoveHearthSpot.shadow.autoUpdate = false;

      this._intShadowUpdatedThisFrame = false;
      if (canRefreshShadow && (wantLanternShadow || wantStoveShadow)) {
        if (wantLanternShadow) this.lanternShadowSpot.shadow.needsUpdate = true;
        if (wantStoveShadow) this.stoveHearthSpot.shadow.needsUpdate = true;
        this._intShadowUpdatedThisFrame = true;
        this.interiorShadowDirty = false;
        this._lastShadowRefreshAt = this.renderClock;
        snap.dogX = sim.dog.x;
        snap.dogZ = sim.dog.z;
        snap.doorZip = sim.tent.doorZip;
        snap.infl = sim.tent.inflationFrac ?? 1;
        snap.lit = Boolean(sim.stove.lit);
        snap.inside = viewingInterior;
      }

      this.lanternLight1.intensity = lanternScale * (0.86 + 0.02 * Math.sin(t * 4.2) * motionScale);
      this.lanternLight2.intensity = lanternScale * 0.30;
      const haloOp = tentUp * Math.min(0.32, 0.14 + 0.18 * tw) * (0.96 + 0.04 * flicker);
      for (const lh of this.lanternHaloSprites) {
        lh.material.opacity = haloOp;
      }
      // Deep velvety nocturnal sanctuary chiaroscuro inside tent + cool blue window moonlight bounce (Target 04 contrast!)
      this.ceilingWarmLight.intensity = tentUp * (0.20 + 0.30 * tw) * (0.68 + 0.32 * emberInt) * (0.30 + 0.70 * interiorViewBlend);
      this.interiorBounceLight.intensity = tentUp * (0.03 + 0.045 * tw) * (0.68 + 0.32 * emberInt);
      if (this.windowMoonFillL) this.windowMoonFillL.intensity = interiorViewBlend * tentUp * tw * 0.56;
      if (this.windowMoonFillR) this.windowMoonFillR.intensity = interiorViewBlend * tentUp * tw * 0.64;
      this.stoveLight.intensity = tentUp * (fireInt * 1.48 + (sim.stove.emberGlow || 0) * 0.34) * flicker;
      this.stoveBounceLight.intensity = tentUp * (fireInt * 0.42 + (sim.stove.emberGlow || 0) * 0.16) * flicker;
      // Strictly simulation-driven gas burner (ZERO cameraPreset visual cheats — Game P1-15!)
      const showGasBurner = isTitlePreview || Boolean(sim.kitchen.burnerOn);
      this.burnerLight.intensity = showGasBurner ? 0.38 * (0.94 + 0.06 * Math.sin(t * 32) * motionScale) : 0.0;

      // Shadow-casting Target-05 golden SpotLight snow pool outside right window (strictly exterior-gated + staggered so ZERO interior frame spikes!)
      const spillBase = tentUp * Math.max(0, tw - 0.14) * (0.68 + 0.32 * emberInt);
      this.spillRightLight.intensity = spillBase * 8.6 * flicker;
      const spSnap = this._spillSnap;
      const spillMoved =
        Math.abs(tw - spSnap.tw) > 0.06 ||
        sim.tent.stage !== spSnap.stage ||
        Math.hypot(sim.dog.x - spSnap.dogX, sim.dog.z - spSnap.dogZ) > 0.06;
      if (spillMoved) this._spillShadowDirty = true;
      this._spillShadowUpdatedThisFrame = false;
      if (
        interiorViewBlend < 0.75 &&
        !this._sunShadowUpdatedThisFrame &&
        !this._intShadowUpdatedThisFrame &&
        this._spillShadowDirty &&
        spillBase > 0.04 &&
        this.renderClock - this._lastSpillShadowAt >= 0.55
      ) {
        this.spillRightLight.shadow.needsUpdate = true;
        this._spillShadowUpdatedThisFrame = true;
        this._spillShadowDirty = false;
        this._lastSpillShadowAt = this.renderClock;
        spSnap.dogX = sim.dog.x;
        spSnap.dogZ = sim.dog.z;
        spSnap.tw = tw;
        spSnap.stage = sim.tent.stage;
      }
      this.spillFrontLight.intensity = spillBase * 13.8 * (0.82 + 0.24 * (1 - sim.tent.doorZip));
      this.dogRimLight.color.set("#ffba58");
      this.dogRimLight.distance = 1.85;
      this.dogRimLight.position.set(2.36, 0.84, 1.44);
      this.dogRimLight.intensity = tentUp * Math.max(0, tw - 0.12) * 0.36 * flicker;
      if (this.cabinPorchLight) {
        this.cabinPorchLight.intensity = 0.95 * Math.pow(tw, 1.4);
      }

      // Dynamic exterior vs interior PMREM on stainless chimney (ZERO needsUpdate -> 0.0ms uniform swap, NO HLSL recompile stall!)
      if (this.chimneyMat) {
        const wantChimEnv = viewingInterior ? this.envInterior : this.scene.environment;
        if (this.chimneyMat.envMap !== wantChimEnv) {
          this.chimneyMat.envMap = wantChimEnv;
          this.chimneyMat.envMapIntensity = viewingInterior ? 1.14 : 1.05;
        }
      }
      if (this.pumpLcdMat) {
        this.pumpLcdMat.emissiveIntensity = 0.55 + 0.80 * tw;
      }

      // Restrained localized backlit lantern tent translucency + organic frost/snow load uniform!
      this.tentBacklitUniforms.uBacklitGlow.value =
        tentUp * Math.max(0, tw - 0.16) * (0.76 + 0.42 * emberInt) * (0.96 + 0.04 * flicker);
      this.tentBacklitUniforms.uRoofSnowLoad.value = isTitlePreview ? 0.62 : Math.max(0.24, sim.tent.roofSnowLoad);
      this.tentBacklitUniforms.uTwilight.value = tw;

      // Subtle neutral moonlit snow bounce (ZERO glowing blue roof!), pale frosted stone air-beams, cases & snowy twilight spruces!
      for (const sm of this.moonlitSnowMats) sm.emissiveIntensity = 0.03 * tw;
      for (const tm of this.twilightTreeMats) tm.emissiveIntensity = 0.16 * tw;
      for (const bm of this.twilightBeamMats) bm.emissiveIntensity = 0.16 * tw;
      for (const cm of this.twilightCaseMats) cm.emissiveIntensity = 0.16 * tw;

      // Focused crimson-orange underside & ash-pocket ember bed
      this.charredEmberUniforms.uEmberPower.value = (0.02 + emberInt * 1.15) * flicker;

      if (this.chimneyMat) {
        const ohFrac = Math.max(0, Math.min(1, (sim.stove.overheat || 0) / 100));
        this.chimneyMat.emissiveIntensity = (ohFrac * 0.56 + (sim.stove.overfire ? 0.12 : 0.0)) * flicker;
      }

      const dogLift = 0.025 + Math.max(0, tw - 0.15) * 0.045;
      for (const dm of this.dogMats) dm.emissiveIntensity = dogLift;

      // Restrained soft warm amber cabin windows nestled behind misty pine horizon (ZERO flat bright yellow stickers!)
      for (const cm of this.cabinWinMats) cm.emissiveIntensity = 0.08 + Math.pow(tw, 1.4) * 0.68;
    }

    this.tpuShader.uniforms.uTime.value = t;
    this.tpuShader.uniforms.uFrost.value = isTitlePreview ? 0.34 : sim.tent.windowFrost;
    this.tpuShader.uniforms.uInteriorGlow.value = interiorGlow;
    this.tpuShader.uniforms.uWind.value = sim.tent.windFlutter;
    this.tpuShader.uniforms.uTwilight.value = tw;
    this.tpuShader.uniforms.uMotionScale.value = motionScale;

    this.fireShader.uniforms.uTime.value = t;
    this.fireShader.uniforms.uIntensity.value = fireInt;
    this.fireShader.uniforms.uDamper.value = sim.stove.damper;
    for (const fm of this.fgFlameMeshes) {
      fm.visible = !this.clayMode && fireInt > 0.04;
      fm.material.uniforms.uTime.value = t;
      fm.material.uniforms.uIntensity.value = fireInt;
      fm.material.uniforms.uDamper.value = sim.stove.damper;
    }
    this.stoveGlassShader.uniforms.uTime.value = t;
    this.stoveGlassShader.uniforms.uFireIntensity.value = fireInt;

    // Live air-pump LCD readout (0.0 -> 7.0 PSI) only while pump is visible!
    if (this.textures.updatePumpLcd && (isTitlePreview || this.airPumpMesh?.visible)) {
      this.textures.updatePumpLcd(isTitlePreview ? 7.0 : sim.tent.psi);
    }

    // Staggered 1-quadrant-per-tick ZERO-allocation wind sway across InstancedMesh forest (Game P0-1: kills 15Hz 15ms burst & GC!)
    const swayAmt = sim.weather.windStrength * motionScale;
    if (swayAmt > 0.001 && interiorViewBlend < 0.98 && this.renderClock - this._lastTreeSwayAt >= 0.033) {
      this._lastTreeSwayAt = this.renderClock;
      const bucket = this.forestSwayBuckets[(this._treeSwayQuad++) & 3];
      for (let bi = 0; bi < bucket.length; bi++) {
        const entry = bucket[bi];
        const list = entry.list;
        const mats = entry.buf;
        for (let idx = 0; idx < list.length; idx++) {
          const r = list[idx];
          const s = Math.sin(t * 1.9 + r.phase) * r.amp * swayAmt;
          this._tmpV1.set(r.x, r.y, r.z);
          this._tmpEuler.set(r.baseRx + s * 0.65, r.baseRy, r.baseRz + s);
          this._tmpQuat.setFromEuler(this._tmpEuler);
          this._tmpScale.set(r.sx, r.sy, r.sz);
          this._tmpMat4.compose(this._tmpV1, this._tmpQuat, this._tmpScale);
          this._tmpMat4.toArray(mats, idx * 16);
        }
        const meshes = entry.meshes;
        for (let mi = 0; mi < meshes.length; mi++) {
          meshes[mi].instanceMatrix.array.set(mats);
          meshes[mi].instanceMatrix.needsUpdate = true;
        }
      }
    }

    this.padOutline.visible = !isTitlePreview && sim.act === 1 && !this.cameraOverride && !this.clayMode;
    this.shovelAimRing.visible =
      !isTitlePreview &&
      sim.act === 1 &&
      !this.cameraOverride &&
      !this.clayMode &&
      !sim.pad.cleared &&
      Boolean(sim.player.shovelAim.hasHit) &&
      sim.pad.clearance < CONFIG.physics.padPassRatio;
    if (this.shovelAimRing.visible) {
      this._updateShovelAimRingTerrain(sim.player.shovelAim.x, sim.player.shovelAim.z);
      this.aimRingMat.uniforms.uTime.value = t * motionScale;
      this.aimRingMat.uniforms.uValid.value = sim.player.shovelAim.valid ? 1.0 : 0.0;
      if (this.aimRingMat.uniforms.uMissFlash) {
        this.aimRingMat.uniforms.uMissFlash.value = this._aimRingMissFlash;
      }
    }

    if (this.valveBeacon) {
      const showValve = !isTitlePreview && !this.clayMode && !this.cameraOverride && sim.act === 2 && sim.tent.psi < CONFIG.physics.targetPsi;
      this.valveBeacon.visible = showValve;
      if (showValve) {
        this.valveBeacon.scale.setScalar(1.0 + 0.18 * Math.sin(t * 5.0) * motionScale);
      }
    }

    this.tentBagMesh.visible = !isTitlePreview && sim.tent.stage === "bag";
    this.airPumpMesh.visible = !isTitlePreview && Boolean(sim.tent.pumpConnected);

    const zipInterp = sim.tent.prevDoorZip + (sim.tent.doorZip - sim.tent.prevDoorZip) * interpAlpha;
    const inflInterp =
      (sim.tent.prevInflationFrac ?? sim.tent.inflationFrac) +
      (sim.tent.inflationFrac - (sim.tent.prevInflationFrac ?? sim.tent.inflationFrac)) * interpAlpha;

    // Interior sightline quadrant culling: when sealed inside opaque rear-west canvas wall, hide occluded rear-west forest quadrant!
    const hideRearWestForest = !this.clayMode && interiorViewBlend > 0.92;
    for (let fi = 0; fi < this.instancedForest.length; fi++) {
      const entry = this.instancedForest[fi];
      entry.mesh.visible = !(hideRearWestForest && entry.quad === 0);
    }

    if (!isTitlePreview && sim.tent.stage === "bag") {
      this.tentGroup.visible = false;
      this.interiorGroup.visible = false;
      this.stakeBeaconGroup.visible = false;
      for (const stAo of this.stakeAoDecals || []) stAo.visible = false;
      if (this._guySegInst) this._guySegInst.visible = false;
      if (this._guyTensInst) this._guyTensInst.visible = false;
      this._lastGuyKey = "";
    } else {
      this.tentGroup.visible = true;
      const frac = isTitlePreview ? 1.0 : Math.max(0.05, inflInterp);
      const easeY = 0.12 + 0.88 * Math.pow(frac, 0.70);
      const bowX = 1.0 + 0.08 * Math.sin(frac * Math.PI);
      const flutter = Math.sin(t * 9.5) * 0.011 * sim.tent.windFlutter * (1.15 - frac) * motionScale;
      const unstaked = isTitlePreview ? 0 : (4 - sim.tent.stakesCount) / 4;
      const swayZ = Math.sin(t * 2.8) * 0.016 * sim.weather.windStrength * unstaked * frac * motionScale;
      this.tentGroup.rotation.z = 0;
      for (const sm of this.swayTentSubMeshes) {
        sm.rotation.z = swayZ;
      }
      this.tentGroup.scale.set(bowX + flutter, easeY, 1.0 - flutter * 0.5);
      this.interiorGroup.visible = isTitlePreview || sim.tent.stage === "inflated";

      if (this.tentSubMeshes.tpu_door) {
        const zClosed = isTitlePreview ? 1.0 : zipInterp;
        this.tentSubMeshes.tpu_door.visible = zClosed > 0.06;
        this.tentSubMeshes.tpu_door.scale.y = Math.max(0.05, zClosed);
      }
      if (this.tentSubMeshes.roof_snow) {
        // Keep subtle feathered ridge snow visible down to roofSnowLoad > 0.04 (so Shot 05 retains frosted ridge crest!)
        this.tentSubMeshes.roof_snow.visible =
          (isTitlePreview || sim.tent.stage === "inflated") && sim.tent.roofSnowLoad > 0.04;
        this.tentSubMeshes.roof_snow.position.y = this.roofSnowBaseY ?? 2.38;
      }

      const showBeacons = !isTitlePreview && !this.clayMode && !this.cameraOverride && sim.act === 2 && sim.tent.stage === "inflated";
      this.stakeBeaconGroup.visible = showBeacons;
      const tentOffY = this.tentModel ? this.tentModel.position.y : 0;
      let drivenMask = 0;
      for (let i = 0; i < CONFIG.tent.stakes.length; i++) {
        const cid = CONFIG.tent.stakes[i].id;
        const peg = this.tentSubMeshes[`stake_peg_${cid}`];
        const hits = isTitlePreview ? 2 : sim.tent.stakeHits[i];
        const driven = isTitlePreview || sim.tent.stakesDriven[i];
        if (driven) drivenMask |= 1 << i;
        // Expose 8-10cm of galvanized angled aluminum snow stake head clearly above snowline (Target 02/05!)
        const pegOff = hits >= 2 ? -0.17 : hits === 1 ? -0.09 : -0.02;
        if (peg) {
          peg.visible = isTitlePreview || sim.tent.stage === "inflated";
          const gnd = this.stakeGroundY[i] ?? 0;
          peg.position.y = gnd + pegOff;
        }
        if (this.stakeAoDecals[i]) {
          this.stakeAoDecals[i].visible = !this.clayMode && (isTitlePreview || sim.tent.stage === "inflated");
        }
        if (this.stakeBeacons[i]) {
          this.stakeBeacons[i].visible = showBeacons && !driven;
          const pulse = 1.0 + 0.22 * Math.sin(t * 4.5 + i) * motionScale;
          this.stakeBeacons[i].scale.setScalar(pulse);
        }
      }
      // Recompute batched instanced guyline matrices ONLY when inflation, driven state, flutter, or snow changes!
      const anyGuyVisible = drivenMask !== 0 && (isTitlePreview || sim.tent.stage === "inflated");
      if (this._guySegInst) this._guySegInst.visible = anyGuyVisible;
      if (this._guyTensInst) this._guyTensInst.visible = anyGuyVisible;
      if (anyGuyVisible) {
        const guyKey = `${drivenMask}|${Math.round(inflInterp * 500)}|${Math.round(flutter * 2000)}|${this.snow.heightVersion}`;
        if (guyKey !== this._lastGuyKey) {
          this._lastGuyKey = guyKey;
          for (let i = 0; i < this.dynamicGuylines.length; i++) {
            const gl = this.dynamicGuylines[i];
            const showGuy = Boolean(drivenMask & (1 << i));
            if (!showGuy) {
              this._tmpMat4.makeScale(0, 0, 0);
              for (let s = 0; s < 4; s++) this._guySegInst.setMatrixAt(i * 4 + s, this._tmpMat4);
              this._guyTensInst.setMatrixAt(i, this._tmpMat4);
              continue;
            }
            const hits = isTitlePreview ? 2 : sim.tent.stakeHits[i];
            const pegOff = hits >= 2 ? -0.17 : hits === 1 ? -0.09 : -0.02;
            const ax = gl.anchor.x * (bowX + flutter);
            const ay = (gl.anchor.y + tentOffY) * easeY;
            const az = gl.anchor.z * (1.0 - flutter * 0.5);
            const st = gl.stake;
            const sh = this.snow.sampleHeight(st.x, st.z);
            const outX = st.x - gl.anchor.x;
            const outZ = st.z - gl.anchor.z;
            const outL = Math.hypot(outX, outZ) || 1;
            const collarDist = 0.135;
            const bx = st.x + (outX / outL) * collarDist * Math.sin(0.593);
            const by = Math.max(sh + 0.04, sh + pegOff + collarDist * Math.cos(0.593));
            const bz = st.z + (outZ / outL) * collarDist * Math.sin(0.593);
            const sagDepth = 0.045;
            let tensQuat = null;
            for (let s = 0; s < 4; s++) {
              const u0 = s / 4;
              const u1 = (s + 1) / 4;
              const p0x = ax + (bx - ax) * u0;
              const p0y = ay + (by - ay) * u0 - Math.sin(u0 * Math.PI) * sagDepth;
              const p0z = az + (bz - az) * u0;
              const p1x = ax + (bx - ax) * u1;
              const p1y = ay + (by - ay) * u1 - Math.sin(u1 * Math.PI) * sagDepth;
              const p1z = az + (bz - az) * u1;
              this._tmpV1.set(p1x - p0x, p1y - p0y, p1z - p0z);
              const segLen = this._tmpV1.length();
              this._tmpV2.set((p0x + p1x) * 0.5, (p0y + p1y) * 0.5, (p0z + p1z) * 0.5);
              this._tmpQuat.setFromUnitVectors(this._tmpUp, this._tmpV1.normalize());
              this._tmpScale.set(1, segLen, 1);
              this._tmpMat4.compose(this._tmpV2, this._tmpQuat, this._tmpScale);
              this._guySegInst.setMatrixAt(i * 4 + s, this._tmpMat4);
              if (s === 2) tensQuat = this._tmpQuat.clone();
            }
            const ut = 0.65;
            this._tmpV2.set(
              ax + (bx - ax) * ut,
              ay + (by - ay) * ut - Math.sin(ut * Math.PI) * sagDepth,
              az + (bz - az) * ut
            );
            this._tmpScale.set(1, 1, 1);
            this._tmpMat4.compose(this._tmpV2, tensQuat || this._tmpQuat, this._tmpScale);
            this._guyTensInst.setMatrixAt(i, this._tmpMat4);
          }
          this._guySegInst.instanceMatrix.needsUpdate = true;
          this._guyTensInst.instanceMatrix.needsUpdate = true;
        }
      }
    }

    if (this.gasFlameMesh) {
      // Strictly simulation-driven gas burner flame (ZERO cameraPreset cheats — Game P1-15!)
      const showGasFlame = (isTitlePreview || Boolean(sim.kitchen.burnerOn)) && !this.clayMode;
      this.gasFlameMesh.visible = showGasFlame;
      const pulse = 0.96 + 0.05 * Math.sin(t * 28.0) * motionScale;
      this.gasFlameMesh.scale.set(pulse, 0.94 + 0.08 * Math.cos(t * 36.0) * motionScale, pulse);
    }

    // Viewmodels: Ergonomic lower-right Snow Shovel (Act 1 + Shot 01 FP view) OR Rubber Mallet (Act 2 Staking)!
    const isAct1BeautyPreset = this.cameraPresetId === "01_whiteout_shovel";
    const showHeldShovel = !isTitlePreview && sim.act === 1 && (!this.cameraOverride || isAct1BeautyPreset) && !this.clayMode;
    const showHeldMallet =
      !isTitlePreview &&
      sim.act === 2 &&
      sim.tent.stage === "inflated" &&
      sim.tent.stakesCount < 4 &&
      !this.cameraOverride &&
      !this.clayMode;
    this.viewmodelGroup.visible = showHeldShovel || showHeldMallet;
    if (this.viewmodelPass) this.viewmodelPass.enabled = this.viewmodelGroup.visible && !this.clayMode;
    this.heldShovel.visible = showHeldShovel;
    this.heldMallet.visible = showHeldMallet;
    // Hide planted exterior shovel on Title Screen so shaft NEVER tangents behind left subtitle copy!
    const showWorldShovel = !isTitlePreview && (!showHeldShovel || (Boolean(this.cameraOverride) && !isAct1BeautyPreset));
    this.worldShovelMesh.visible = showWorldShovel;
    if (this.worldShovelAo) this.worldShovelAo.visible = showWorldShovel && !this.clayMode;

    const p = sim.player;
    const iBob = (p.prevBobPhase ?? p.bobPhase) + (p.bobPhase - (p.prevBobPhase ?? p.bobPhase)) * interpAlpha;
    const iShovel = (p.prevShovelSwing ?? p.shovelSwing) + (p.shovelSwing - (p.prevShovelSwing ?? p.shovelSwing)) * interpAlpha;
    const iMallet = (p.prevMalletSwing ?? p.malletSwing) + (p.malletSwing - (p.prevMalletSwing ?? p.malletSwing)) * interpAlpha;

    if (showHeldShovel) {
      // Genuine simulation shovel swing (ZERO cameraPreset fake swing override — Game P1-15!)
      const swing = Math.sin(iShovel * Math.PI);
      const bob = Math.sin(iBob) * 0.012 * motionScale;
      // Framed cleanly inward so right gloved hand & D-grip NEVER clip right viewport edge!
      this.heldShovel.scale.setScalar(0.64);
      this.heldShovel.rotation.order = "YXZ";
      this.heldShovel.position.set(-0.04 - swing * 0.08, -0.34 + bob - swing * 0.06, -1.08 - swing * 0.14);
      this.heldShovel.rotation.set(-0.50 - swing * 0.24, Math.PI + 0.44 - swing * 0.14, -0.05 + swing * 0.09);
    } else if (showHeldMallet) {
      const mSwing = Math.sin(iMallet * Math.PI);
      const bob = Math.sin(iBob) * 0.012 * motionScale;
      this.heldMallet.position.set(0.34 - mSwing * 0.10, -0.30 + bob - mSwing * 0.14, -0.46 - mSwing * 0.16);
      this.heldMallet.rotation.set(0.45 + mSwing * 0.95, -0.35, 0.25 - mSwing * 0.20);
    }
    if (this.viewmodelGroup.visible) {
      if (Math.abs(this.viewmodelCamera.fov - this.camera.fov) > 0.01) {
        this.viewmodelCamera.fov = this.camera.fov;
        this.viewmodelCamera.updateProjectionMatrix();
      }
      this.vmHemiLight.color.copy(this.hemiLight.color);
      this.vmHemiLight.groundColor.copy(this.hemiLight.groundColor);
      this.vmHemiLight.intensity = this.hemiLight.intensity;
      this.vmKeyLight.color.copy(this.sunLight.color);
      this.vmKeyLight.intensity = this.sunLight.intensity * 1.15;
    }

    // Triple-State Companion Dog Ensemble: Articulated 4-legged walking trot + Meshy peeking + Meshy cozy hearth!
    if (isTitlePreview) {
      const dw = CONFIG.tent.dogWindowOutsidePos;
      this.dogGroup.position.set(dw.x, this.snow.sampleHeight(dw.x, dw.z), dw.z);
      this.dogGroup.rotation.set(0, -Math.PI * 0.5, 0);
      this.dogPeekingMesh.visible = true;
      this.dogCozyMesh.visible = false;
      this.dogWalkMesh.visible = false;
      this.dogPeekingMesh.rotation.z = Math.sin(t * 2.1) * 0.025 * motionScale;
    } else {
      const dx = sim.dog.prevX + (sim.dog.x - sim.dog.prevX) * interpAlpha;
      const dy = sim.dog.prevY + (sim.dog.y - sim.dog.prevY) * interpAlpha;
      const dz = sim.dog.prevZ + (sim.dog.z - sim.dog.prevZ) * interpAlpha;
      const dYaw = lerpAngle(sim.dog.prevYaw, sim.dog.yaw, interpAlpha);
      const dHop = (sim.dog.prevHopOffset ?? sim.dog.hopOffset) + (sim.dog.hopOffset - (sim.dog.prevHopOffset ?? sim.dog.hopOffset)) * interpAlpha;
      const isPeeking = sim.dog.state === "peeking_window" || sim.dog.rearUpFrac > 0.35;
      const isCozy = sim.dog.state === "cozy_inside";
      const isWalking = !isPeeking && !isCozy;
      const isMoving = sim.dog.speed > 0.10;
      // Distance-driven canine stride phase (eliminates foot-skating when slowed by obstacles!)
      const trotPhase = sim.dog.gaitPhase || 0;
      const trotBounce = isMoving ? Math.abs(Math.sin(trotPhase)) * 0.030 * motionScale : 0;

      this.dogGroup.position.set(dx, dy + dHop + trotBounce, dz);
      this.dogGroup.rotation.set(0, dYaw, isMoving ? Math.cos(trotPhase) * 0.035 * motionScale : 0);

      this.dogPeekingMesh.visible = isPeeking;
      this.dogCozyMesh.visible = isCozy;
      this.dogWalkMesh.visible = isWalking;

      if (isPeeking) {
        const rearScale = 1.18 * (0.86 + 0.14 * Math.max(0.2, sim.dog.rearUpFrac));
        const breathe = 1.0 + Math.sin(t * 2.8) * 0.014 * motionScale;
        const peekShiver = sim.dog.shivering ? Math.sin(t * 36.0) * 0.012 * motionScale : 0;
        this.dogPeekingMesh.scale.set(1.18, rearScale * breathe, 1.18);
        this.dogPeekingMesh.rotation.z = Math.sin(t * 2.2) * 0.022 * motionScale + peekShiver;
      } else if (isWalking) {
        // Real diagonal-pair 4-legged canine trot + happy head bob + wagging fluffy tail!
        const stride = isMoving ? Math.sin(trotPhase) * 0.46 : 0;
        const parts = this.dogWalkParts;
        if (parts.fl) parts.fl.rotation.x = stride;
        if (parts.br) parts.br.rotation.x = stride * 0.92;
        if (parts.fr) parts.fr.rotation.x = -stride;
        if (parts.bl) parts.bl.rotation.x = -stride * 0.92;
        if (parts.tail) parts.tail.rotation.y = Math.sin(sim.dog.tailPhase) * 0.42;
        const headNod = (isMoving ? Math.sin(trotPhase * 2.0) * 0.05 : Math.sin(t * 2.4) * 0.03) * motionScale;
        if (parts.head) parts.head.rotation.x = headNod;
        if (parts.face) parts.face.rotation.x = headNod;
      } else {
        const breathe = 1.0 + Math.sin(t * 2.6) * 0.016 * motionScale;
        const curlSquash = 1.0 - 0.06 * sim.dog.curlFrac;
        const dogShiver = sim.dog.shivering ? Math.sin(t * 38.0) * 0.018 * motionScale : 0;
        this.dogCozyMesh.scale.set(1.16 * (1.0 + 0.04 * sim.dog.curlFrac), 1.16 * curlSquash * breathe, 1.16);
        this.dogCozyMesh.rotation.z = dogShiver;
      }
    }

    if (!this.clayMode) {
      const particleDt = sim.paused || sim.expeditionSummaryOpen ? 0.0 : dt;
      this._updateParticles(particleDt, sim, isTitlePreview, tw, fireInt, interiorViewBlend, tentUp);
    }

    // Camera Transform: Rule-of-Thirds Title Vista (tent cleanly on RIGHT, zero tagline touch!)
    if (!this.cameraOverride) {
      if (isTitlePreview) {
        if (Math.abs(this.camera.fov - 44) > 0.01) {
          this.camera.fov = 44;
          this.camera.updateProjectionMatrix();
        }
        // Frame Title Screen so glowing tent, chimney plume & peeking pup anchor right-two-thirds with ZERO foreground guyline bisection!
        const ang = 0.44 + Math.sin(t * 0.11 * motionScale) * 0.05;
        const rad = 7.85;
        this.camera.position.set(Math.sin(ang) * rad, 1.44 + Math.sin(t * 0.18 * motionScale) * 0.04, Math.cos(ang) * rad);
        this.camera.lookAt(-1.68, 1.08, 0.22);
      } else {
        if (Math.abs(this.camera.fov - this.userFov) > 0.01) {
          this.camera.fov = this.userFov;
          this.camera.updateProjectionMatrix();
        }
        const ix = p.prevX + (p.x - p.prevX) * interpAlpha;
        const iy = p.prevY + (p.y - p.prevY) * interpAlpha;
        const iz = p.prevZ + (p.z - p.prevZ) * interpAlpha;
        const iYaw = lerpAngle(p.prevYaw, p.yaw, interpAlpha);
        const iPitch = p.prevPitch + (p.pitch - p.prevPitch) * interpAlpha;
        const iEye = p.prevEyeHeight + (p.eyeHeight - p.prevEyeHeight) * interpAlpha;
        const iRecoil = p.prevRecoilPitch + (p.recoilPitch - p.prevRecoilPitch) * interpAlpha;

        const speedFrac = Math.min(1, Math.hypot(p.vx, p.vz) / 3.0);
        const bobY = Math.sin(iBob * 2) * 0.018 * speedFrac * motionScale;
        // Drive camera shiver from paused-safe sim.time so modal overlays NEVER vibrate!
        const shiverT = sim.time;
        const shiverX = p.shiverAmount > 0 ? Math.sin(shiverT * 36) * 0.004 * p.shiverAmount * motionScale : 0;
        const shiverY = p.shiverAmount > 0 ? Math.cos(shiverT * 42) * 0.003 * p.shiverAmount * motionScale : 0;

        this.camera.position.set(ix + shiverX, iy + iEye + bobY + shiverY, iz);
        this.camera.rotation.order = "YXZ";
        this.camera.rotation.y = iYaw;
        this.camera.rotation.x = iPitch + iRecoil;
        this.camera.rotation.z = Math.sin(iBob) * 0.007 * speedFrac * motionScale;
      }
    }

    // Update volumetric fire raymarcher local camera position AFTER final camera transform!
    if (this.fireVolumeMesh && fireInt > 0.01) {
      this.fireVolumeMesh.updateWorldMatrix(true, false);
      this._tmpV1.copy(this.camera.position);
      this.fireVolumeMesh.worldToLocal(this._tmpV1);
      this.fireShader.uniforms.uLocalCam.value.copy(this._tmpV1);
    }

    // Advance snow normal slices using monotonic real clock so post-context-restore rebuilds finish even while Paused!
    this.snow.update(performance.now() * 0.001);

    if (this.clayMode) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
  }

  _updateParticles(dt, sim, isTitlePreview, tw, fireInt, interiorViewBlend = 0.0, tentUp = 1.0) {
    const t = sim.time;

    // 1. 100% GPU Snowfall Uniforms (true low-motion 0.06x calm drift when Reduce Motion is enabled!)
    const snowScale = this.reduceMotion ? 0.06 : 1.0;
    if (dt > 0) this.effectClock += dt * snowScale;
    const et = this.effectClock;
    this.gpuSnowMat.uniforms.uTime.value = et;
    this.gpuSnowMat.uniforms.uWind.value = sim.weather.windStrength * (this.reduceMotion ? 0.0 : 1.0);
    this.gpuSnowMat.uniforms.uWindAngle.value = sim.weather.windAngle;
    this.gpuSnowMat.uniforms.uTwilight.value = tw;
    this.gpuSnowMat.uniforms.uNearMin.value = isTitlePreview ? 1.55 : 0.45;
    this.gpuSnowMat.uniforms.uTentUp.value = tentUp;
    this.gpuSnowMat.uniforms.uTitleSafeZone.value = isTitlePreview ? 1.0 : 0.0;
    // Smoothly interpolated snow particle budget across doorway (Game P2-8: zero pop through open tent doorway!)
    if (this.snowParticles?.geometry) {
      const enclosedFrac = interiorViewBlend * Math.min(1.0, Math.max(0.0, sim.tent.doorZip));
      const drawCount = Math.round(5500 + 11000 * (1.0 - enclosedFrac));
      this.snowParticles.geometry.setDrawRange(0, drawCount);
    }

    // 1B. 100% GPU Blowing Blizzard Spindrift Mist Layer (ZERO CPU loops, ZERO VBO uploads!)
    const windAng = sim.weather.windAngle;
    const windX = Math.cos(windAng);
    const windZ = Math.sin(windAng);
    const extVis = Math.max(0, 1.0 - interiorViewBlend);
    const showSpindrift = !this.reduceMotion && extVis > 0.02 && sim.weather.windStrength > 0.25;
    const spinAlpha = showSpindrift
      ? Math.min(0.36, sim.weather.windStrength * 0.38 * (1.0 - tw * 0.62)) * extVis
      : 0.0;
    if (this.spindriftLayer) {
      const sl = this.spindriftLayer;
      sl.mesh.visible = !this.clayMode && spinAlpha > 0.005;
      if (sl.mesh.visible) {
        sl.mat.uniforms.uTime.value = et;
        sl.mat.uniforms.uWind.value = sim.weather.windStrength;
        sl.mat.uniforms.uWindDir.value.set(windX, windZ);
        sl.mat.uniforms.uAlpha.value = spinAlpha;
        sl.mat.uniforms.uTwilight.value = tw;
        sl.mat.uniforms.uTentUp.value = tentUp;
        if (this.scene.fog) {
          sl.mat.uniforms.uFogColor.value.copy(this.scene.fog.color);
          sl.mat.uniforms.uFogDensity.value = this.scene.fog.density;
        }
      }
    }

    // 5. 100% GPU Delicate Translucent Curled Culinary Ramen Steam Wisps (ZERO CPU loops, ZERO VBO uploads!)
    const steaming = isTitlePreview || sim.kitchen.burnerOn || (sim.kitchen.ramenReady && sim.kitchen.sipsTaken < 3);
    if (this.steamLayer) {
      const stl = this.steamLayer;
      stl.mesh.visible = !this.clayMode && steaming;
      if (stl.mesh.visible) {
        stl.mat.uniforms.uTime.value = et;
        stl.mat.uniforms.uAlpha.value = 1.0;
      }
    }

    // 5B. 100% GPU Whistling Camp Kettle Spout Steam Wisps on WOOD&BURN Stove Top!
    const kettleSteaming = isTitlePreview || (sim.tent.stage === "inflated" && (sim.stove.lit || sim.stove.tempC > 85));
    if (this.kettleSteamLayer) {
      const ktl = this.kettleSteamLayer;
      ktl.mesh.visible = !this.clayMode && kettleSteaming;
      if (ktl.mesh.visible) {
        ktl.mat.uniforms.uTime.value = et;
        ktl.mat.uniforms.uAlpha.value = 1.0;
      }
    }

    // 5C. 100% GPU S-Curve Wind-Sheared Chimney Woodsmoke Plume (strictly simulation-driven — ZERO cameraPreset smoke cheats!)
    const chimneySmoking = isTitlePreview || (sim.tent.stage === "inflated" && (sim.stove.lit || sim.stove.tempC > 65));
    if (this.smokeLayer) {
      const sml = this.smokeLayer;
      sml.mesh.visible = !this.clayMode && chimneySmoking;
      if (sml.mesh.visible) {
        sml.mat.uniforms.uTime.value = et;
        sml.mat.uniforms.uWind.value = Math.max(0.55, sim.weather.windStrength);
        sml.mat.uniforms.uWindDir.value.set(windX, windZ);
        sml.mat.uniforms.uTwilight.value = tw;
        sml.mat.uniforms.uFireInt.value = fireInt;
        sml.mat.uniforms.uAlpha.value = 1.0;
      }
    }

    if (dt <= 0) return; // Cleanly freeze ballistic particle velocities & uploads while Paused!

    // 2. Single-draw InstancedMesh Irregular Jagged Snow Chunks (0 uploads when idle!)
    if (this._clumpActive && this.snowClumpInstMesh) {
      let anyAlive = false;
      for (let i = 0; i < this.snowClumps.length; i++) {
        const c = this.snowClumps[i];
        if (!c.active) {
          this._tmpMat4.makeScale(0, 0, 0);
          this.snowClumpInstMesh.setMatrixAt(i, this._tmpMat4);
          continue;
        }
        c.life += dt;
        c.vy -= 9.8 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.rx += 5.0 * dt;
        c.rz += 3.5 * dt;
        if (c.life >= c.maxLife || c.y <= this.snow.sampleHeight(c.x, c.z)) {
          c.active = false;
          this._tmpMat4.makeScale(0, 0, 0);
          this.snowClumpInstMesh.setMatrixAt(i, this._tmpMat4);
          continue;
        }
        anyAlive = true;
        this._tmpV1.set(c.x, c.y, c.z);
        this._tmpEuler.set(c.rx, c.ry, c.rz);
        this._tmpQuat.setFromEuler(this._tmpEuler);
        this._tmpScale.set(c.sx, c.sy, c.sz);
        this._tmpMat4.compose(this._tmpV1, this._tmpQuat, this._tmpScale);
        this.snowClumpInstMesh.setMatrixAt(i, this._tmpMat4);
      }
      this.snowClumpInstMesh.instanceMatrix.needsUpdate = true;
      this._clumpActive = anyAlive;
      this.snowClumpInstMesh.visible = anyAlive;
    }

    // 3. Powdery Snow-Dust Spray Mist (dirty-flagged upload — ZERO idle GPU buffer uploads!)
    const spArr = this.sprayPoints.geometry.attributes.position.array;
    let sprayActive = false;
    for (let i = 0; i < this.sprayState.length; i++) {
      const s = this.sprayState[i];
      if (s.life < s.maxLife) {
        sprayActive = true;
        s.life += dt;
        s.vy -= 4.2 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        spArr[i * 3] = s.x;
        spArr[i * 3 + 1] = s.y;
        spArr[i * 3 + 2] = s.z;
      } else if (spArr[i * 3 + 1] !== -99) {
        spArr[i * 3 + 1] = -99;
        sprayActive = true;
      }
    }
    if (sprayActive || this._sprayHadActive) {
      this.sprayPoints.geometry.attributes.position.needsUpdate = true;
      this._sprayHadActive = sprayActive;
    }

    // 4. Crisp Swirling Additive Firebox Ember Sparks (50 active dancing heat streaks inside roaring firebox!)
    const emberSpawns = (isTitlePreview || sim.stove.lit) ? (Math.random() < 0.55 + fireInt * 0.45 ? (fireInt > 0.55 ? 2 : 1) : 0) : 0;
    for (let es = 0; es < emberSpawns; es++) {
      const e = this.emberState[this.emberCursor];
      this.emberCursor = (this.emberCursor + 1) % this.emberState.length;
      e.x = CONFIG.tent.stovePos.x + (Math.random() - 0.5) * 0.28;
      e.y = 0.31 + Math.random() * 0.06;
      e.z = CONFIG.tent.stovePos.z + (Math.random() - 0.5) * 0.19;
      e.vx = (Math.random() - 0.5) * 0.24;
      e.vy = 0.34 + Math.random() * 0.38;
      e.vz = (Math.random() - 0.5) * 0.24;
      e.swirl = Math.random() * 6.28;
      e.life = 0;
      e.maxLife = 0.44 + Math.random() * 0.40;
    }
    const emArr = this.emberPoints.geometry.attributes.position.array;
    const heatArr = this.emberPoints.geometry.attributes.aHeat.array;
    let emberActive = false;
    for (let i = 0; i < this.emberState.length; i++) {
      const e = this.emberState[i];
      if (e.life < e.maxLife) {
        emberActive = true;
        e.life += dt;
        const sw = Math.sin(e.life * 16.0 + e.swirl) * 0.14;
        e.x += (e.vx + sw) * dt;
        e.y += e.vy * dt;
        e.z += (e.vz + Math.cos(e.life * 14.0 + e.swirl) * 0.12) * dt;
        emArr[i * 3] = e.x;
        emArr[i * 3 + 1] = e.y;
        emArr[i * 3 + 2] = e.z;
        const lifeFrac = Math.max(0, Math.min(1, e.life / e.maxLife));
        heatArr[i] = Math.sin(lifeFrac * Math.PI) * Math.max(0.25, 1.0 - lifeFrac * 0.7);
      } else if (emArr[i * 3 + 1] !== -99 || heatArr[i] !== 0) {
        emArr[i * 3 + 1] = -99;
        heatArr[i] = 0;
        emberActive = true;
      }
    }
    if (emberActive || this._emberHadActive) {
      this.emberPoints.geometry.attributes.position.needsUpdate = true;
      this.emberPoints.geometry.attributes.aHeat.needsUpdate = true;
      this._emberHadActive = emberActive;
    }

    // 6. Cold Breath Exhalation + Choked-Damper Smoke Haze (dirty-flagged!)
    const bArr = this.breathPoints.geometry.attributes.position.array;
    let breathActive = false;
    for (let i = 0; i < this.breathState.length; i++) {
      const b = this.breathState[i];
      if (b.life < 1.35) {
        breathActive = true;
        b.life += dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        bArr[i * 3] = b.x;
        bArr[i * 3 + 1] = b.y;
        bArr[i * 3 + 2] = b.z;
      } else if (bArr[i * 3 + 1] !== -99) {
        bArr[i * 3 + 1] = -99;
        breathActive = true;
      }
    }
    if (breathActive || this._breathHadActive) {
      this.breathPoints.geometry.attributes.position.needsUpdate = true;
      this._breathHadActive = breathActive;
    }
  }
}
