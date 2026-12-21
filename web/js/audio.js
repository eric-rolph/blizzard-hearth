import { CONFIG } from "./config.js";

/**
 * AAA Procedural 3D Spatial Winter ASMR WebAudio Engine (Round 5 Studio Overhaul):
 * - True WebAudio 3D HRTF AudioListener + PannerNode spatialization (with StereoPanner fallback)
 * - Pop-free multiplicative AM zipper coil (strictly positive gain envelope, ZERO bipolar click!)
 * - Clean Pause freeze + live `ctx.state` telemetry + Hypothermia audio duck + user Volume slider
 * - Karplus-Strong plucked acoustic folk guitar sanctuary chord + boiling ramen bubble pops +
 *   dog pawsteps + pressurized rubber air-beam inflation creak + spatialized snow-berm landing thud!
 */
export class BlizzardAudioEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;
    this.paused = false;
    this.tabHidden = false;
    this.masterVolume = 0.80;
    this.hypoDucked = false;
    this.summaryDucked = false;
    this.activeOneShotNodes = 0;
    this.activeOneShots = new Set();
    this.pannerAllocations = 0;
    this.stereoPannerAllocations = 0;
    this.pannerContentionCount = 0;
    this.lastWoodRoute = "none";
    this.lastClinkRoute = "none";
    this.lastPawRoute = "none";
    this._suspendTimer = null;
    this.dynamicPanners = [];
    this.sleetPanners = [];
    this._dynPannerCursor = 0;
    this.buffers = [];
    this.pluckBuffers = [];
    this.crackleCooldown = 0.25;
    this.emberTickCooldown = 0.85;
    this.sleetCooldown = 0.14;
    this.bubbleCooldown = 0.32;
    this.creakCooldown = 0.45;
    this._paramAccum = 1.0;
    this._paramCache = Object.create(null);
    this.lastTelemetry = {
      initialized: false,
      ctxState: "uninitialized",
      muted: false,
      paused: false,
      hypoDucked: false,
      summaryDucked: false,
      muffleFactor: 0,
      muffleCutoffHz: 3200,
      actualFilterHz: 3200,
      exteriorOccHz: 18000,
      firePan: 0,
      windPan: 0,
      masterGainValue: 0,
      actualAudioGain: 0,
      firePresence: 0,
      activeOneShotNodes: 0,
    };
  }

  ensureRunning() {
    if (!this.initialized || !this.ctx || this.paused || this.tabHidden) return;
    if (this.ctx.state === "suspended") {
      this._syncCtxSuspension();
    }
  }

  init() {
    if (this.initialized) {
      this.ensureRunning();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    const t = this.ctx.currentTime;

    // Compact seamless crossfaded pink-noise loops (fast zero-stutter init!)
    this.buffers = [
      this._createCrossfadedPinkBuffer(2.4, 11),
      this._createCrossfadedPinkBuffer(2.8, 29),
      this._createCrossfadedPinkBuffer(3.2, 47),
      this._createCrossfadedPinkBuffer(3.6, 73),
    ];

    // Master soft-limiting DynamicsCompressorNode prevents harsh clipping during overlapping storm/fire/mallet bursts!
    this.masterLimiter = this.ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.setValueAtTime(-6.0, t);
    this.masterLimiter.knee.setValueAtTime(10.0, t);
    this.masterLimiter.ratio.setValueAtTime(6.0, t);
    this.masterLimiter.attack.setValueAtTime(0.004, t);
    this.masterLimiter.release.setValueAtTime(0.12, t);
    this.masterLimiter.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this._effectiveMasterGain(), t);
    this.masterGain.connect(this.masterLimiter);

    // Dedicated one-shot bus so Restart cancels active tail echoes cleanly & Summary sanctuary chord rings at full clarity!
    this.oneShotBus = this.ctx.createGain();
    this.oneShotBus.gain.setValueAtTime(1.0, t);
    this.oneShotBus.connect(this.masterGain);

    // Dedicated ambient loop bus ducked smoothly during Expedition Summary while keeping AudioContext running (Game P1-2!)
    this.ambientBus = this.ctx.createGain();
    this.ambientBus.gain.setValueAtTime(this.summaryDucked ? 0.22 : 1.0, t);
    this.ambientBus.connect(this.masterGain);

    // Exterior blizzard bus -> acoustic tent canvas muffle LPF (3200 Hz open <-> 220 Hz sealed inside)
    this.tentMuffleFilter = this.ctx.createBiquadFilter();
    this.tentMuffleFilter.type = "lowpass";
    this.tentMuffleFilter.frequency.setValueAtTime(3200, t);
    this.tentMuffleFilter.Q.setValueAtTime(0.72, t);
    this.tentMuffleFilter.connect(this.ambientBus);

    // Interior hearth/kitchen bus -> inverse exterior occlusion LPF (18kHz inside <-> 380Hz outside zipped)
    this.exteriorOccFilter = this.ctx.createBiquadFilter();
    this.exteriorOccFilter.type = "lowpass";
    this.exteriorOccFilter.frequency.setValueAtTime(18000, t);
    this.exteriorOccFilter.Q.setValueAtTime(0.65, t);
    this.exteriorOccFilter.connect(this.ambientBus);

    // Dedicated TPU window voice bus for exterior peeking pup (warm 1080Hz through TPU <-> 3200Hz open)
    this.windowVoiceFilter = this.ctx.createBiquadFilter();
    this.windowVoiceFilter.type = "lowpass";
    this.windowVoiceFilter.frequency.setValueAtTime(1400, t);
    this.windowVoiceFilter.Q.setValueAtTime(0.7, t);
    this.windowVoiceFilter.connect(this.ambientBus);

    // Lightweight stereo alpine-clearing / warm-tent short diffuse reverb bus (L<->R cross-feedback for rich stereo tail!)
    this.reverbSend = this.ctx.createGain();
    this.reverbSend.gain.setValueAtTime(0.14, t);
    this.reverbDelayL = this.ctx.createDelay(0.25);
    this.reverbDelayL.delayTime.setValueAtTime(0.068, t);
    this.reverbDelayR = this.ctx.createDelay(0.25);
    this.reverbDelayR.delayTime.setValueAtTime(0.094, t);
    this.reverbDamp = this.ctx.createBiquadFilter();
    this.reverbDamp.type = "lowpass";
    this.reverbDamp.frequency.setValueAtTime(1650, t);
    this.reverbFbL = this.ctx.createGain();
    this.reverbFbL.gain.setValueAtTime(0.22, t);
    this.reverbFbR = this.ctx.createGain();
    this.reverbFbR.gain.setValueAtTime(0.22, t);
    this.reverbMerger = this.ctx.createChannelMerger(2);
    this.reverbWet = this.ctx.createGain();
    this.reverbWet.gain.setValueAtTime(0.18, t);
    this.reverbSend.connect(this.reverbDamp);
    this.reverbDamp.connect(this.reverbDelayL);
    this.reverbDamp.connect(this.reverbDelayR);
    this.reverbDelayL.connect(this.reverbMerger, 0, 0);
    this.reverbDelayR.connect(this.reverbMerger, 0, 1);
    this.reverbDelayL.connect(this.reverbFbL);
    this.reverbFbL.connect(this.reverbDelayR);
    this.reverbDelayR.connect(this.reverbFbR);
    this.reverbFbR.connect(this.reverbDelayL);
    this.reverbMerger.connect(this.reverbWet);
    this.reverbWet.connect(this.masterGain);
    this.oneShotBus.connect(this.reverbSend);
    // Gate interior ambient fire/simmer reverb through ambientReverbGate so Expedition Summary ducks BOTH dry & wet reverb! (Game P1)
    this.ambientReverbGate = this.ctx.createGain();
    this.ambientReverbGate.gain.setValueAtTime(this.summaryDucked ? 0.22 : 1.0, t);
    this.exteriorOccFilter.connect(this.ambientReverbGate);
    this.ambientReverbGate.connect(this.reverbSend);

    // Persistent 3D HRTF panners + 10-slot lease-tracked dynamic panner pool + 4 static sleet/chord StereoPanners (ZERO runtime panner allocations!)
    this.dogExtPanner = this._make3DPanner(3.5, 0.45, 3.3, 1.4, 12.0);
    this.dogExtPanner.connect(this.windowVoiceFilter);
    this.dogRoamPanner = this._make3DPanner(3.5, 0.25, 3.3, 1.4, 12.0);
    this.dogRoamPanner.connect(this.tentMuffleFilter);
    this.dogIntPanner = this._make3DPanner(0.2, 0.35, -0.1, 1.4, 11.0);
    this.dogIntPanner.connect(this.exteriorOccFilter);
    this.woodpilePanner = this._make3DPanner(CONFIG.tent.firewoodPos.x, 0.35, CONFIG.tent.firewoodPos.z, 1.4, 11.0);
    this.woodpilePanner.connect(this.tentMuffleFilter);
    this.rackPanner = this._make3DPanner(CONFIG.tent.rackPos.x, 0.72, CONFIG.tent.rackPos.z, 1.3, 9.0);
    this.rackPanner.connect(this.exteriorOccFilter);
    this.doorPanner = this._make3DPanner(CONFIG.tent.doorPos.x, 1.0, CONFIG.tent.doorPos.z, 1.4, 11.0);
    this.doorPanner.connect(this.oneShotBus);
    this.sleetPanners = [];
    for (const panVal of [-0.62, -0.22, 0.22, 0.62]) {
      const sp = this._makePanner();
      if (sp.pan) sp.pan.value = panVal;
      sp.connect(this.oneShotBus);
      this.sleetPanners.push(sp);
    }
    this.dynamicPanners = [];
    for (let i = 0; i < 10; i++) {
      const dp = this._make3DPanner(0, 0.5, 0, 1.4, 12.0);
      dp._busyUntil = 0;
      dp.connect(this.oneShotBus);
      this.dynamicPanners.push(dp);
    }

    // Pre-bake 4 Karplus-Strong folk guitar strings cleanly during audio.init() (<4ms once on Start -> ZERO Act 1 setTimeout spikes!)
    const pluckFreqs = [146.83, 220.0, 329.63, 369.99];
    for (let pi = 0; pi < pluckFreqs.length; pi++) {
      this.pluckBuffers[pi] = this._makePluckBuffer(pluckFreqs[pi], 2.2, 0.9962);
    }

    // 1. Exterior Blizzard Wind Loop
    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = this.buffers[0];
    this.windSource.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.setValueAtTime(420, t);
    this.windFilter.Q.setValueAtTime(1.15, t);
    this.windGain = this.ctx.createGain();
    this.windGain.gain.setValueAtTime(0.22, t);
    this.windPanner = this._makePanner();
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.windPanner);
    this.windPanner.connect(this.tentMuffleFilter);
    this.windSource.start();

    // 2. Interior Canvas Thrum Loop
    this.canvasThrumSrc = this.ctx.createBufferSource();
    this.canvasThrumSrc.buffer = this.buffers[1];
    this.canvasThrumSrc.loop = true;
    this.canvasThrumFilter = this.ctx.createBiquadFilter();
    this.canvasThrumFilter.type = "lowpass";
    this.canvasThrumFilter.frequency.setValueAtTime(145, t);
    this.canvasThrumGain = this.ctx.createGain();
    this.canvasThrumGain.gain.setValueAtTime(0.0001, t);
    this.canvasThrumSrc.connect(this.canvasThrumFilter);
    this.canvasThrumFilter.connect(this.canvasThrumGain);
    this.canvasThrumGain.connect(this.ambientBus);
    this.canvasThrumSrc.start();

    // 3. WOOD&BURN Stove Fire Loop (true 3D HRTF PannerNode routed through exteriorOccFilter!)
    this.fireSource = this.ctx.createBufferSource();
    this.fireSource.buffer = this.buffers[2];
    this.fireSource.loop = true;
    this.fireFilter = this.ctx.createBiquadFilter();
    this.fireFilter.type = "lowpass";
    this.fireFilter.frequency.setValueAtTime(270, t);
    this.fireGain = this.ctx.createGain();
    this.fireGain.gain.setValueAtTime(0.0001, t);
    this.firePanner = this._make3DPanner(CONFIG.tent.stovePos.x, 0.45, CONFIG.tent.stovePos.z, 1.4, 11.0);
    this.fireSource.connect(this.fireFilter);
    this.fireFilter.connect(this.fireGain);
    this.fireGain.connect(this.firePanner);
    this.firePanner.connect(this.exteriorOccFilter);
    this.fireSource.start();

    // 4. Electric Air-Pump Loop (true 3D HRTF PannerNode at Boston valve!)
    this.pumpAirSrc = this.ctx.createBufferSource();
    this.pumpAirSrc.buffer = this.buffers[1];
    this.pumpAirSrc.loop = true;
    this.pumpAirFilter = this.ctx.createBiquadFilter();
    this.pumpAirFilter.type = "bandpass";
    this.pumpAirFilter.frequency.setValueAtTime(1150, t);
    this.pumpAirFilter.Q.setValueAtTime(1.4, t);
    this.pumpAirGain = this.ctx.createGain();
    this.pumpAirGain.gain.setValueAtTime(0.0001, t);

    this.pumpMotorOsc = this.ctx.createOscillator();
    this.pumpMotorOsc.type = "sine";
    this.pumpMotorOsc.frequency.setValueAtTime(76, t);
    this.pumpMotorFilter = this.ctx.createBiquadFilter();
    this.pumpMotorFilter.type = "lowpass";
    this.pumpMotorFilter.frequency.setValueAtTime(190, t);
    this.pumpMotorGain = this.ctx.createGain();
    this.pumpMotorGain.gain.setValueAtTime(0.0001, t);

    this.pumpPanner = this._make3DPanner(CONFIG.tent.valvePos.x, 0.28, CONFIG.tent.valvePos.z, 1.5, 9.5);
    this.pumpAirSrc.connect(this.pumpAirFilter);
    this.pumpAirFilter.connect(this.pumpAirGain);
    this.pumpAirGain.connect(this.pumpPanner);
    this.pumpMotorOsc.connect(this.pumpMotorFilter);
    this.pumpMotorFilter.connect(this.pumpMotorGain);
    this.pumpMotorGain.connect(this.pumpPanner);
    this.pumpPanner.connect(this.tentMuffleFilter);
    this.pumpAirSrc.start();
    this.pumpMotorOsc.start();

    // 5. IGT Ramen Gas Simmer Loop (true 3D HRTF PannerNode routed through exteriorOccFilter!)
    this.simmerSource = this.ctx.createBufferSource();
    this.simmerSource.buffer = this.buffers[3];
    this.simmerSource.loop = true;
    this.simmerFilter = this.ctx.createBiquadFilter();
    this.simmerFilter.type = "bandpass";
    this.simmerFilter.frequency.setValueAtTime(1950, t);
    this.simmerFilter.Q.setValueAtTime(1.6, t);
    this.simmerGain = this.ctx.createGain();
    this.simmerGain.gain.setValueAtTime(0.0001, t);
    this.simmerPanner = this._make3DPanner(CONFIG.tent.kitchenPos.x, 0.65, CONFIG.tent.kitchenPos.z, 1.3, 8.5);
    this.simmerSource.connect(this.simmerFilter);
    this.simmerFilter.connect(this.simmerGain);
    this.simmerGain.connect(this.simmerPanner);
    this.simmerPanner.connect(this.exteriorOccFilter);
    this.simmerSource.start();

    // 6. Subtle Tonal Tent-Guyline Wind Whistle in Heavy Alpine Gusts!
    this.whistleOsc = this.ctx.createOscillator();
    this.whistleOsc.type = "sine";
    this.whistleOsc.frequency.setValueAtTime(420, t);
    this.whistleFilter = this.ctx.createBiquadFilter();
    this.whistleFilter.type = "bandpass";
    this.whistleFilter.frequency.setValueAtTime(540, t);
    this.whistleFilter.Q.setValueAtTime(6.0, t);
    this.whistleGain = this.ctx.createGain();
    this.whistleGain.gain.setValueAtTime(0.0001, t);
    this.whistleOsc.connect(this.whistleFilter);
    this.whistleFilter.connect(this.whistleGain);
    this.whistleGain.connect(this.tentMuffleFilter);
    this.whistleOsc.start();

    // Set constant world-up listener orientation ONCE at init (eliminates 495 AudioParam timeline insertions/sec!)
    const L = this.ctx.listener;
    if (L && L.upX) {
      L.upX.setValueAtTime(0, t);
      L.upY.setValueAtTime(1, t);
      L.upZ.setValueAtTime(0, t);
    }
    this._paramAccum = 1.0;
    this._paramCache = Object.create(null);

    this.initialized = true;
    if (this.ctx.state === "suspended" && !this.paused && !this.tabHidden) {
      this._syncCtxSuspension();
    }
  }

  _createCrossfadedPinkBuffer(seconds, seed) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const fade = Math.floor(sr * 0.25);
    const raw = new Float32Array(len + fade);
    let s = seed >>> 0;
    const rand = () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return (s / 4294967296) * 2 - 1;
    };
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < raw.length; i++) {
      const white = rand();
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      if (i < fade) {
        const w = i / fade;
        out[i] = raw[i] * w + raw[len + i] * (1 - w);
      } else {
        out[i] = raw[i];
      }
    }
    return buf;
  }

  _makePanner() {
    if (this.ctx && typeof this.ctx.createStereoPanner === "function") {
      this.stereoPannerAllocations++;
      return this.ctx.createStereoPanner();
    }
    return this.ctx.createGain();
  }

  _make3DPanner(tx, ty, tz, refDist = 1.4, maxDist = 11.0) {
    if (this.ctx && typeof this.ctx.createPanner === "function") {
      this.pannerAllocations++;
      const p3 = this.ctx.createPanner();
      p3.panningModel = "HRTF";
      p3.distanceModel = "inverse";
      p3.refDistance = refDist;
      p3.maxDistance = maxDist;
      p3.rolloffFactor = 1.1;
      if (p3.positionX) {
        p3.positionX.value = tx;
        p3.positionY.value = ty;
        p3.positionZ.value = tz;
      } else if (p3.setPosition) {
        p3.setPosition(tx, ty, tz);
      }
      p3._is3D = true;
      return p3;
    }
    return this._makePanner();
  }

  _cleanupOnEnd(src, nodes, extraSources = []) {
    if (!src) return;
    const list = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
    const extras = Array.isArray(extraSources) ? extraSources.filter(Boolean) : [];
    const trackedCount = 1 + list.length;
    this.activeOneShotNodes += trackedCount;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeOneShots.delete(entry);
      this.activeOneShotNodes = Math.max(0, this.activeOneShotNodes - trackedCount);
      try {
        src.disconnect();
      } catch {
        // already disconnected
      }
      for (const n of list) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
    };
    const entry = { src, extras, cleanup };
    this.activeOneShots.add(entry);
    src.onended = cleanup;
  }

  resetOneShots() {
    for (const entry of Array.from(this.activeOneShots)) {
      try {
        entry.src.stop();
      } catch {
        // already stopped
      }
      for (const ex of entry.extras || []) {
        try {
          ex.stop();
        } catch {
          // already stopped
        }
      }
      entry.cleanup();
    }
    for (const dp of this.dynamicPanners || []) {
      dp._busyUntil = 0;
    }
  }

  resetContinuousState() {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    const snapGain = (node, val) => {
      if (!node || !node.gain) return;
      node.gain.cancelScheduledValues(t);
      node.gain.value = val;
      node.gain.setValueAtTime(val, t);
    };
    const snapFreq = (node, hz) => {
      if (!node || !node.frequency) return;
      node.frequency.cancelScheduledValues(t);
      node.frequency.value = hz;
      node.frequency.setValueAtTime(hz, t);
    };
    snapGain(this.fireGain, 0.0001);
    snapGain(this.simmerGain, 0.0001);
    snapGain(this.pumpAirGain, 0.0001);
    snapGain(this.pumpMotorGain, 0.0001);
    snapGain(this.canvasThrumGain, 0.0001);
    snapGain(this.whistleGain, 0.0001);
    snapFreq(this.tentMuffleFilter, 3200);
    snapFreq(this.exteriorOccFilter, 18000);
    snapFreq(this.windowVoiceFilter, 1400);
    // Flush stale diffuse reverb tail cleanly on restart then restore smoothly over 180ms!
    if (this.reverbWet && this.reverbWet.gain) {
      this.reverbWet.gain.cancelScheduledValues(t);
      this.reverbWet.gain.value = 0.0001;
      this.reverbWet.gain.setValueAtTime(0.0001, t);
      this.reverbWet.gain.linearRampToValueAtTime(0.18, t + 0.18);
    }
    this._paramAccum = 1.0;
    this._paramCache = Object.create(null);
    this.crackleCooldown = 0.25;
    this.emberTickCooldown = 0.85;
    this.sleetCooldown = 0.14;
    this.bubbleCooldown = 0.32;
    this.creakCooldown = 0.45;
  }

  _setPan(node, value) {
    if (node && node.pan && this.ctx) {
      node.pan.setTargetAtTime(Math.max(-0.9, Math.min(0.9, value)), this.ctx.currentTime, 0.06);
    }
  }

  _relativePan(state, tx, tz) {
    if (!state || !state.player) return 0;
    const dx = tx - state.player.x;
    const dz = tz - state.player.z;
    const len = Math.hypot(dx, dz) || 1;
    const rx = Math.cos(state.player.yaw);
    const rz = -Math.sin(state.player.yaw);
    return (dx * rx + dz * rz) / len;
  }

  _spatialGain(state, tx, tz, refDist = 1.4, maxDist = 11.0) {
    if (!state || !state.player) return 1.0;
    const d = Math.hypot(tx - state.player.x, tz - state.player.z);
    if (d >= maxDist) return 0.06;
    return Math.min(1.0, refDist / Math.max(refDist, d));
  }

  _effectiveMasterGain() {
    if (this.muted) return 0.0;
    return this.hypoDucked ? this.masterVolume * 0.16 : this.masterVolume;
  }

  _applyMasterGain(tc = 0.028) {
    if (!this.initialized || !this.ctx || !this.masterGain) return;
    // Never jump suspended masterGain above 0.0001 while paused/hidden (prevents click/POP on resume!)
    if (this.paused || this.tabHidden) return;
    const t = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(t);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, t);
    this.masterGain.gain.setTargetAtTime(this._effectiveMasterGain(), t, tc);
  }

  _setTargetIfChanged(key, param, value, t, tc, eps = 0.002) {
    if (!param) return;
    const prev = this._paramCache[key];
    if (prev !== undefined && Math.abs(prev - value) <= eps) return;
    this._paramCache[key] = value;
    param.setTargetAtTime(value, t, tc);
  }

  _updateListener(state, t) {
    if (!this.ctx || !this.ctx.listener || !state || !state.player) return;
    const L = this.ctx.listener;
    const p = state.player;
    const fx = -Math.sin(p.yaw) * Math.cos(p.pitch);
    const fy = Math.sin(p.pitch);
    const fz = -Math.cos(p.yaw) * Math.cos(p.pitch);
    if (L.positionX) {
      this._setTargetIfChanged("lx", L.positionX, p.x, t, 0.03, 0.005);
      this._setTargetIfChanged("ly", L.positionY, p.y + p.eyeHeight, t, 0.03, 0.005);
      this._setTargetIfChanged("lz", L.positionZ, p.z, t, 0.03, 0.005);
      this._setTargetIfChanged("fx", L.forwardX, fx, t, 0.03, 0.005);
      this._setTargetIfChanged("fy", L.forwardY, fy, t, 0.03, 0.005);
      this._setTargetIfChanged("fz", L.forwardZ, fz, t, 0.03, 0.005);
    } else if (typeof L.setPosition === "function" && typeof L.setOrientation === "function") {
      L.setPosition(p.x, p.y + p.eyeHeight, p.z);
      L.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  _acquireDynamicPanner(tx, ty, tz, endTime = null) {
    if (!this.dynamicPanners || this.dynamicPanners.length === 0) return this.oneShotBus;
    const now = this.ctx ? this.ctx.currentTime : 0;
    const n = this.dynamicPanners.length;
    let chosen = null;
    for (let i = 0; i < n; i++) {
      const idx = (this._dynPannerCursor + i) % n;
      const cand = this.dynamicPanners[idx];
      if ((cand._busyUntil || 0) <= now + 0.002) {
        chosen = cand;
        this._dynPannerCursor = (idx + 1) % n;
        break;
      }
    }
    if (!chosen) {
      this.pannerContentionCount++;
      let earliest = this.dynamicPanners[0];
      for (let i = 1; i < n; i++) {
        if ((this.dynamicPanners[i]._busyUntil || 0) < (earliest._busyUntil || 0)) {
          earliest = this.dynamicPanners[i];
        }
      }
      chosen = earliest;
    }
    chosen._busyUntil = Number.isFinite(endTime) ? Math.max(now + 0.05, endTime) : now + 0.35;
    if (chosen.positionX) {
      chosen.positionX.cancelScheduledValues(now);
      chosen.positionY.cancelScheduledValues(now);
      chosen.positionZ.cancelScheduledValues(now);
      chosen.positionX.setValueAtTime(tx, now);
      chosen.positionY.setValueAtTime(ty, now);
      chosen.positionZ.setValueAtTime(tz, now);
    } else if (chosen.setPosition) {
      chosen.setPosition(tx, ty, tz);
    }
    return chosen;
  }

  _connectSpatial(node, state, tx, tz, bus = this.oneShotBus, ty = 0.5, endSrc = null, extraNodes = [], endTime = null, extraSources = []) {
    if (bus === this.oneShotBus && this.dynamicPanners.length > 0 && this.dynamicPanners[0]._is3D) {
      const p3 = this._acquireDynamicPanner(tx, ty, tz, endTime);
      node.connect(p3);
      if (endSrc) this._cleanupOnEnd(endSrc, [...extraNodes, node], extraSources);
      return;
    }
    const pan = this._makePanner();
    if (pan.pan && state) {
      pan.pan.value = Math.max(-0.88, Math.min(0.88, this._relativePan(state, tx, tz)));
    }
    const atten = this.ctx.createGain();
    atten.gain.value = state ? this._spatialGain(state, tx, tz, 1.5, 10.5) : 1.0;
    node.connect(atten);
    atten.connect(pan);
    pan.connect(bus);
    if (endSrc) this._cleanupOnEnd(endSrc, [...extraNodes, node, atten, pan], extraSources);
  }

  _syncCtxSuspension() {
    if (!this.initialized || !this.ctx) return;
    if (this._suspendTimer) {
      clearTimeout(this._suspendTimer);
      this._suspendTimer = null;
    }
    if (this.paused || this.tabHidden) {
      // Smooth 15ms clickless masterGain fade-out BEFORE AudioContext.suspend()!
      if (this.masterGain && this.ctx.state === "running") {
        const t = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(t);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, t);
        this.masterGain.gain.linearRampToValueAtTime(0.0001, t + 0.015);
        this._suspendTimer = setTimeout(() => {
          this._suspendTimer = null;
          if ((this.paused || this.tabHidden) && this.ctx && this.ctx.state === "running") {
            if (this.masterGain) {
              const nowT = this.ctx.currentTime;
              this.masterGain.gain.cancelScheduledValues(nowT);
              this.masterGain.gain.value = 0.0001;
              this.masterGain.gain.setValueAtTime(0.0001, nowT);
            }
            this.ctx.suspend().catch(() => {});
          }
        }, 28);
      } else {
        this.ctx.suspend().catch(() => {});
      }
    } else {
      this.ctx.resume().then(() => {
        if (!this.paused && !this.tabHidden && this.ctx && this.masterGain) {
          const t = this.ctx.currentTime;
          const target = this._effectiveMasterGain();
          this.masterGain.gain.cancelScheduledValues(t);
          if (target <= 0.0001) {
            this.masterGain.gain.value = 0.0;
            this.masterGain.gain.setValueAtTime(0.0, t);
          } else {
            // Anchor ramp at current gain value so rapid pause->resume (<28ms) NEVER pops down to 0.0001!
            const startGain = Math.max(0.0001, this.masterGain.gain.value);
            this.masterGain.gain.setValueAtTime(startGain, t);
            this.masterGain.gain.linearRampToValueAtTime(target, t + 0.018);
          }
        }
      }).catch(() => {});
    }
  }

  dispose() {
    if (this._suspendTimer) {
      clearTimeout(this._suspendTimer);
      this._suspendTimer = null;
    }
    this.resetOneShots();
    for (const s of [this.windSource, this.canvasThrumSrc, this.fireSource, this.pumpAirSrc, this.pumpMotorOsc, this.simmerSource, this.whistleOsc]) {
      if (s) {
        try { s.stop(); } catch {}
        try { s.disconnect(); } catch {}
      }
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      ctx.close().catch(() => {});
    }
    this.buffers = [];
    this.pluckBuffers = [];
    this.dynamicPanners = [];
    this.sleetPanners = [];
    this.initialized = false;
  }

  setPaused(flag) {
    this.paused = Boolean(flag);
    this.lastTelemetry.paused = this.paused;
    this._syncCtxSuspension();
  }

  setTabHidden(flag) {
    this.tabHidden = Boolean(flag);
    this._syncCtxSuspension();
  }

  setMuted(flag) {
    this.muted = Boolean(flag);
    this.lastTelemetry.muted = this.muted;
    const target = this._effectiveMasterGain();
    if (this.initialized && this.ctx && this.masterGain) {
      // Keep suspended masterGain strictly silent (0.0001) while paused/hidden -> ZERO pop on resume!
      if (!this.paused && !this.tabHidden) {
        const t = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(t);
        if (this.ctx.state === "running") {
          this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, t);
          this.masterGain.gain.linearRampToValueAtTime(target, t + 0.015);
        } else {
          this.masterGain.gain.value = target;
          this.masterGain.gain.setValueAtTime(target, t);
        }
      }
    }
    this.lastTelemetry.masterGainValue = Number(target.toFixed(3));
    this.lastTelemetry.actualAudioGain = this.masterGain ? Number(this.masterGain.gain.value.toFixed(4)) : 0;
  }

  setMasterVolume(vol) {
    // Strictly preserve 0.0 (NEVER falsy-zero coerce!) — keep masterGain clamped at 0.0001 while paused/hidden (clickless resume!)
    const v = Number(vol);
    this.masterVolume = Number.isFinite(v) ? Math.max(0.0, Math.min(1.0, v)) : 0.80;
    const target = this._effectiveMasterGain();
    if (this.initialized && this.ctx && this.masterGain && !this.paused && !this.tabHidden) {
      const t = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(t);
      if (this.ctx.state === "running") {
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, t);
        this.masterGain.gain.linearRampToValueAtTime(target, t + 0.015);
      } else {
        this.masterGain.gain.value = target;
        this.masterGain.gain.setValueAtTime(target, t);
      }
    }
    this.lastTelemetry.masterGainValue = Number(target.toFixed(3));
    this.lastTelemetry.actualAudioGain = this.masterGain ? Number(this.masterGain.gain.value.toFixed(4)) : 0;
  }

  setHypothermiaDuck(flag) {
    this.hypoDucked = Boolean(flag);
    this.lastTelemetry.hypoDucked = this.hypoDucked;
    this._applyMasterGain(0.14);
  }

  setSummaryDuck(flag) {
    this.summaryDucked = Boolean(flag);
    this.lastTelemetry.summaryDucked = this.summaryDucked;
    if (this.initialized && this.ctx) {
      const t = this.ctx.currentTime;
      const target = this.summaryDucked ? 0.22 : 1.0;
      for (const bus of [this.ambientBus, this.ambientReverbGate]) {
        if (!bus) continue;
        bus.gain.cancelScheduledValues(t);
        if (this.ctx.state === "running") {
          bus.gain.setValueAtTime(bus.gain.value, t);
          bus.gain.setTargetAtTime(target, t, 0.08);
        } else {
          bus.gain.value = target;
          bus.gain.setValueAtTime(target, t);
        }
      }
    }
  }

  _canPlayOneShot() {
    return Boolean(
      this.initialized &&
      this.ctx &&
      this.ctx.state === "running" &&
      !this.muted &&
      !this.paused &&
      !this.tabHidden
    );
  }

  update(dt, state) {
    if (this.paused || this.tabHidden) return;

    // Continuous doorway blend [0..1] (ZERO boolean discontinuity pops at doorway!)
    const inBlend = state.player ? (state.player.insideBlend ?? (state.player.insideTent ? 1 : 0)) : 0;
    const muffleFactor = inBlend * (0.38 + 0.62 * state.tent.doorZip);
    const cutoff = 3200 * (1 - muffleFactor) + 220 * muffleFactor;

    // Inverse exterior occlusion for interior fire/simmer when player walks outside a zipped tent!
    const outOcclusion = (1 - inBlend) * (0.35 + 0.65 * state.tent.doorZip);
    const extOccHz = 18000 * (1 - outOcclusion) + 380 * outOcclusion;

    const sp = CONFIG.tent.stovePos;
    const kp = CONFIG.tent.kitchenPos;
    const vp = CONFIG.tent.valvePos;
    const fireSpatial = this._spatialGain(state, sp.x, sp.z, 1.5, 9.5) * (0.42 + 0.58 * inBlend);
    const firePresence = state.stove.fireIntensity * fireSpatial;
    const firePan = this._relativePan(state, sp.x, sp.z);
    // Physically exact stereo dot product between upwind source (-cos(windAngle), -sin(windAngle)) and player right (cos(yaw), -sin(yaw))!
    const windRelPan = state.player ? -Math.cos(state.weather.windAngle + state.player.yaw) * 0.52 : 0;

    if (this.initialized && this.ctx) {
      const gust = state.weather.windStrength;
      const pumpOn = state.tent.isPumping ? 1 : 0;
      const simSpatial = this._spatialGain(state, kp.x, kp.z, 1.3, 6.5) * (0.28 + 0.72 * inBlend);

      // Throttle continuous AudioParam timeline updates cleanly to 30Hz with epsilon-dirty checks
      // (eliminates 5,280/sec AudioParamTimeline mutex stalls while preserving silky 33ms spatial/muffle ramps!)
      this._paramAccum += Math.max(0, dt);
      if (this._paramAccum >= 0.033) {
        this._paramAccum = 0;
        const t = this.ctx.currentTime;
        this._updateListener(state, t);
        this._setTargetIfChanged("mufHz", this.tentMuffleFilter.frequency, cutoff, t, 0.09, 4.0);
        this._setTargetIfChanged("occHz", this.exteriorOccFilter.frequency, extOccHz, t, 0.09, 12.0);
        if (this.windowVoiceFilter) {
          const winHz = 3200 * (1 - muffleFactor) + 1080 * muffleFactor;
          this._setTargetIfChanged("winHz", this.windowVoiceFilter.frequency, winHz, t, 0.09, 6.0);
        }

        const windLevel = (0.15 + 0.24 * gust) * (1 - 0.54 * muffleFactor);
        this._setTargetIfChanged("windG", this.windGain.gain, windLevel, t, 0.11, 0.002);
        this._setTargetIfChanged("windHz", this.windFilter.frequency, 340 + 460 * gust, t, 0.14, 3.0);
        if (this.windPanner && this.windPanner.pan) {
          this._setTargetIfChanged("windPan", this.windPanner.pan, Math.max(-0.9, Math.min(0.9, windRelPan)), t, 0.06, 0.01);
        }

        // Update persistent 3D dog HRTF panners (window, roaming exterior & interior) without per-frame allocations!
        if (state.dog) {
          const dx = state.dog.x;
          const dy = (state.dog.y || 0) + 0.35;
          const dz = state.dog.z;
          if (this.dogExtPanner && this.dogExtPanner.positionX) {
            this._setTargetIfChanged("dex", this.dogExtPanner.positionX, dx, t, 0.04, 0.01);
            this._setTargetIfChanged("dey", this.dogExtPanner.positionY, dy, t, 0.04, 0.01);
            this._setTargetIfChanged("dez", this.dogExtPanner.positionZ, dz, t, 0.04, 0.01);
          } else if (this.dogExtPanner && this.dogExtPanner.setPosition) {
            this.dogExtPanner.setPosition(dx, dy, dz);
          }
          if (this.dogRoamPanner && this.dogRoamPanner.positionX) {
            this._setTargetIfChanged("drx", this.dogRoamPanner.positionX, dx, t, 0.04, 0.01);
            this._setTargetIfChanged("dry", this.dogRoamPanner.positionY, (state.dog.y || 0) + 0.25, t, 0.04, 0.01);
            this._setTargetIfChanged("drz", this.dogRoamPanner.positionZ, dz, t, 0.04, 0.01);
          } else if (this.dogRoamPanner && this.dogRoamPanner.setPosition) {
            this.dogRoamPanner.setPosition(dx, (state.dog.y || 0) + 0.25, dz);
          }
          if (this.dogIntPanner && this.dogIntPanner.positionX) {
            this._setTargetIfChanged("dix", this.dogIntPanner.positionX, dx, t, 0.04, 0.01);
            this._setTargetIfChanged("diy", this.dogIntPanner.positionY, dy, t, 0.04, 0.01);
            this._setTargetIfChanged("diz", this.dogIntPanner.positionZ, dz, t, 0.04, 0.01);
          } else if (this.dogIntPanner && this.dogIntPanner.setPosition) {
            this.dogIntPanner.setPosition(dx, dy, dz);
          }
        }

        if (this.reverbDamp && this.reverbWet) {
          this._setTargetIfChanged("revHz", this.reverbDamp.frequency, 2200 * (1 - inBlend) + 880 * inBlend, t, 0.14, 8.0);
          this._setTargetIfChanged("revG", this.reverbWet.gain, 0.18 * (1 - inBlend) + 0.09 * inBlend, t, 0.14, 0.002);
        }

        if (this.whistleGain && this.whistleOsc) {
          const guyActive = state.tent.stage === "inflated" && state.tent.stakesCount >= 2 ? 1.0 : 0.35;
          const whistleAmt = Math.max(0, gust - 0.68) * 0.036 * guyActive * (1 - 0.45 * muffleFactor);
          this._setTargetIfChanged("whG", this.whistleGain.gain, whistleAmt + 0.0001, t, 0.18, 0.0005);
          this._setTargetIfChanged("whHz", this.whistleOsc.frequency, 380 + gust * 290, t, 0.22, 4.0);
        }

        this._setTargetIfChanged("thrumG", this.canvasThrumGain.gain, inBlend * (0.12 + 0.18 * gust) + 0.0001, t, 0.12, 0.002);

        const fireBaseGain = this.firePanner._is3D
          ? state.stove.fireIntensity * (0.45 + 0.55 * inBlend) * 0.28
          : firePresence * 0.24;
        this._setTargetIfChanged("fireG", this.fireGain.gain, fireBaseGain + 0.0001, t, 0.12, 0.002);
        this._setTargetIfChanged("fireHz", this.fireFilter.frequency, 160 + state.stove.damper * 320, t, 0.12, 3.0);
        if (!this.firePanner._is3D && this.firePanner.pan) {
          this._setTargetIfChanged("firePan", this.firePanner.pan, Math.max(-0.9, Math.min(0.9, firePan)), t, 0.06, 0.01);
        }

        const pumpAtten = this.pumpPanner._is3D ? 1.0 : this._spatialGain(state, vp.x, vp.z, 1.6, 8.0);
        this._setTargetIfChanged("pAirG", this.pumpAirGain.gain, pumpOn ? 0.16 * pumpAtten : 0.0001, t, 0.05, 0.002);
        this._setTargetIfChanged("pAirHz", this.pumpAirFilter.frequency, 950 + (state.tent.psi / 7.0) * 1400, t, 0.08, 8.0);
        this._setTargetIfChanged("pMotG", this.pumpMotorGain.gain, pumpOn ? 0.08 * pumpAtten : 0.0001, t, 0.05, 0.001);
        this._setTargetIfChanged("pMotHz", this.pumpMotorOsc.frequency, 72 + (state.tent.psi / 7.0) * 58, t, 0.08, 1.0);
        if (!this.pumpPanner._is3D && this.pumpPanner.pan) {
          this._setTargetIfChanged("pPan", this.pumpPanner.pan, Math.max(-0.9, Math.min(0.9, this._relativePan(state, vp.x, vp.z))), t, 0.06, 0.01);
        }

        const simBase = this.simmerPanner._is3D ? (0.35 + 0.65 * inBlend) : simSpatial;
        const cooking = state.kitchen.burnerOn ? 0.09 * simBase : 0.0001;
        this._setTargetIfChanged("simG", this.simmerGain.gain, cooking, t, 0.12, 0.001);
        if (!this.simmerPanner._is3D && this.simmerPanner.pan) {
          this._setTargetIfChanged("simPan", this.simmerPanner.pan, Math.max(-0.9, Math.min(0.9, this._relativePan(state, kp.x, kp.z))), t, 0.06, 0.01);
        }
      }

      if (this._canPlayOneShot() && !this.summaryDucked) {
        if (inBlend > 0.45 && gust > 0.35) {
          this.sleetCooldown -= dt;
          if (this.sleetCooldown <= 0) {
            this.sleetCooldown = 0.10 + Math.random() * 0.24;
            this._playSleetTick(inBlend);
          }
        }
        if (firePresence > 0.08) {
          this.crackleCooldown -= dt;
          if (this.crackleCooldown <= 0) {
            this.crackleCooldown = 0.16 + Math.random() * (0.70 / Math.max(0.25, state.stove.fireIntensity));
            this.playFireCrackle(state, state.stove.fireIntensity * (0.55 + 0.45 * inBlend));
          }
        } else if (!state.stove.lit && (state.stove.emberGlow || 0) > 0.12) {
          this.emberTickCooldown -= dt;
          if (this.emberTickCooldown <= 0) {
            this.emberTickCooldown = 0.75 + Math.random() * 1.15;
            this.playFireCrackle(state, 0.28 * state.stove.emberGlow * (0.45 + 0.55 * inBlend));
          }
        }
        if (pumpOn) {
          this.creakCooldown -= dt;
          if (this.creakCooldown <= 0) {
            this.creakCooldown = 0.42 + Math.random() * 0.36;
            this._playBeamCreak(state, state.tent.psi / 7.0);
          }
        }
        if (state.kitchen.burnerOn && simSpatial > 0.12) {
          this.bubbleCooldown -= dt;
          if (this.bubbleCooldown <= 0) {
            this.bubbleCooldown = 0.14 + Math.random() * 0.28;
            this._playRamenBubble(state);
          }
        }
      }
    }

    // Mutate persistent telemetry object in-place (ZERO per-RAF object allocations -> smooth frame pacing!)
    const lt = this.lastTelemetry;
    lt.initialized = this.initialized;
    lt.ctxState = this.ctx ? this.ctx.state : "uninitialized";
    lt.muted = this.muted;
    lt.paused = this.paused;
    lt.hypoDucked = this.hypoDucked;
    lt.summaryDucked = this.summaryDucked;
    lt.muffleFactor = Math.round(muffleFactor * 1000) / 1000;
    lt.muffleCutoffHz = Math.round(cutoff);
    lt.actualFilterHz = this.tentMuffleFilter ? Math.round(this.tentMuffleFilter.frequency.value) : Math.round(cutoff);
    lt.exteriorOccHz = this.exteriorOccFilter ? Math.round(this.exteriorOccFilter.frequency.value) : Math.round(extOccHz);
    lt.firePan = Math.round(firePan * 1000) / 1000;
    lt.windPan = Math.round(windRelPan * 1000) / 1000;
    lt.masterGainValue = Math.round(this._effectiveMasterGain() * 1000) / 1000;
    lt.actualAudioGain = this.masterGain ? Math.round(this.masterGain.gain.value * 10000) / 10000 : 0;
    lt.firePresence = Math.round(firePresence * 1000) / 1000;
    lt.activeOneShotNodes = this.activeOneShotNodes;
  }

  _playSleetTick(scale = 1.0) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[0];
    const hp = this.ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = 4200 + Math.random() * 2400;
    hp.Q.value = 3.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0008, t);
    g.gain.exponentialRampToValueAtTime(0.022 * scale, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 0.022);
    // Reuse pre-allocated 4-slot static sleet StereoPanners (Game P1-11: ZERO runtime panner allocations!)
    const panDest = this.sleetPanners.length > 0
      ? this.sleetPanners[Math.floor(Math.random() * this.sleetPanners.length)]
      : this.oneShotBus;
    src.connect(hp);
    hp.connect(g);
    g.connect(panDest);
    this._cleanupOnEnd(src, [hp, g]);
    src.start(t, Math.random() * 1.9, 0.03);
  }

  playFootstep(snowDepth, insideTent) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[1];
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    if (insideTent) {
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(240 + Math.random() * 85, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
    } else {
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(700 + Math.random() * 440 + snowDepth * 420, t);
      filter.Q.setValueAtTime(1.2, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.17, t + 0.022);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    }
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.oneShotBus);
    this._cleanupOnEnd(src, [filter, gain]);
    src.start(t, Math.random() * 2.2, 0.18);
  }

  _playBeamCreak(state, frac) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(160 + frac * 110, t);
    osc.frequency.exponentialRampToValueAtTime(110 + frac * 65, t + 0.24);
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 380 + frac * 220;
    bp.Q.value = 5.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0008, t);
    g.gain.linearRampToValueAtTime(0.042, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.26);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.pumpPanner || this.tentMuffleFilter);
    this._cleanupOnEnd(osc, [bp, g]);
    osc.start(t);
    osc.stop(t + 0.28);
  }

  _playRamenBubble(state) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    const f0 = 360 + Math.random() * 280;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * 2.1, t + 0.042);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0006, t);
    g.gain.linearRampToValueAtTime(0.024, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.048);
    osc.connect(g);
    // Reuse persistent 3D simmerPanner (zero per-bubble HRTF PannerNode churn!)
    g.connect(this.simmerPanner || this.exteriorOccFilter);
    this._cleanupOnEnd(osc, [g]);
    osc.start(t);
    osc.stop(t + 0.052);
  }

  playDogPawstep(state, inside) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[1];
    const bp = this.ctx.createBiquadFilter();
    bp.type = inside ? "lowpass" : "bandpass";
    bp.frequency.value = inside ? 310 : 1250 + Math.random() * 450;
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(inside ? 0.048 : 0.068, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.065);
    src.connect(bp);
    bp.connect(g);
    // Route distant roaming exterior dog pawsteps through 3D HRTF dogRoamPanner -> tentMuffleFilter (Game P1-8!)
    const dw = CONFIG.tent.dogWindowOutsidePos;
    const nearWindow = !inside && state?.dog && Math.hypot(state.dog.x - dw.x, state.dog.z - dw.z) <= 1.5;
    this.lastPawRoute = inside ? "interior" : nearWindow ? "window" : "roam_3d";
    const targetPanner = inside
      ? (this.dogIntPanner || this.exteriorOccFilter)
      : nearWindow
        ? (this.dogExtPanner || this.tentMuffleFilter)
        : (this.dogRoamPanner || this.tentMuffleFilter);
    g.connect(targetPanner);
    this._cleanupOnEnd(src, [bp, g]);
    src.start(t, Math.random() * 2.1, 0.08);
  }

  playShovelMiss(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[1];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1650, t);
    bp.frequency.exponentialRampToValueAtTime(920, t + 0.09);
    bp.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(0.085, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.10);
    src.connect(bp);
    bp.connect(g);
    this._connectSpatial(g, state, tx, tz, this.oneShotBus, 0.12, src, [bp], t + 0.12);
    src.start(t, Math.random() * 2.0, 0.11);
  }

  playShovelDig(state, tx, tz, bx = tx, bz = tz, flightDelay = 0.42) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[2];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(520, t);
    bp.frequency.exponentialRampToValueAtTime(1450, t + 0.12);
    bp.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.30, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    src.connect(bp);
    bp.connect(g);
    this._connectSpatial(g, state, tx, tz, this.oneShotBus, 0.15, src, [bp], t + 0.27);
    src.start(t, Math.random() * 2.4, 0.26);

    // Delayed soft snow-clump landing thud synchronized to ballistic flightDelay at actual berm (bx, bz)!
    const dly = Math.max(0.18, Math.min(0.85, flightDelay));
    const thud = this.ctx.createBufferSource();
    thud.buffer = this.buffers[0];
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 340;
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.001, t + dly);
    tg.gain.linearRampToValueAtTime(0.12, t + dly + 0.03);
    tg.gain.exponentialRampToValueAtTime(0.001, t + dly + 0.15);
    thud.connect(lp);
    lp.connect(tg);
    this._connectSpatial(tg, state, bx, bz, this.oneShotBus, 0.20, thud, [lp], t + dly + 0.17);
    thud.start(t + dly, Math.random() * 1.8, 0.16);
  }

  playStakeHammer(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    // Share ONE spatial connection via _connectSpatial (supports both 3D HRTF pool & StereoPanner fallback — Game P2-6!)
    const mix = this.ctx.createGain();
    mix.gain.setValueAtTime(1.0, t);

    // 1. Heavy rubber mallet thump
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.10);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(0.28, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(g);
    g.connect(mix);

    // 2. Crisp aluminum stake ping
    const ping = this.ctx.createOscillator();
    ping.type = "triangle";
    ping.frequency.setValueAtTime(1180 + Math.random() * 140, t);
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.0005, t);
    pg.gain.linearRampToValueAtTime(0.075, t + 0.003);
    pg.gain.exponentialRampToValueAtTime(0.0005, t + 0.085);
    ping.connect(pg);
    pg.connect(mix);

    // 3. Packed-snow crunch layer!
    const cr = this.ctx.createBufferSource();
    cr.buffer = this.buffers[1];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1350, t);
    bp.Q.value = 1.4;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.001, t);
    cg.gain.linearRampToValueAtTime(0.16, t + 0.015);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    cr.connect(bp);
    bp.connect(cg);
    cg.connect(mix);

    this._connectSpatial(mix, state, tx, tz, this.oneShotBus, 0.25, cr, [osc, g, ping, pg, bp, cg], t + 0.16, [osc, ping]);
    osc.start(t);
    osc.stop(t + 0.13);
    ping.start(t);
    ping.stop(t + 0.09);
    cr.start(t, Math.random() * 2.1, 0.15);
  }

  playWoodGather(state, tx, tz, isIndoor = false) {
    if (!this._canPlayOneShot()) return;
    const indoorRoute = Boolean(isIndoor) || (tx < 1.8 && Math.abs(tz) < 2.2);
    this.lastWoodRoute = indoorRoute ? "indoor" : "exterior";
    const dest = indoorRoute
      ? (this.firePanner || this.exteriorOccFilter)
      : (this.woodpilePanner || this.tentMuffleFilter);
    const t = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const start = t + i * 0.09;
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers[3];
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(420 + i * 165, start);
      bp.Q.value = 4.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.24, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.085);
      src.connect(bp);
      bp.connect(g);
      g.connect(dest);
      this._cleanupOnEnd(src, [bp, g]);
      src.start(start, Math.random() * 2.5, 0.10);
    }
  }

  playWoodChop(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const dest = this.woodpilePanner || this.tentMuffleFilter;
    // Deep axe impact body + crisp split-birch crack
    const th = this.ctx.createOscillator();
    th.type = "triangle";
    th.frequency.setValueAtTime(195, t);
    th.frequency.exponentialRampToValueAtTime(62, t + 0.09);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.0005, t);
    tg.gain.linearRampToValueAtTime(0.26, t + 0.004);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    th.connect(tg);
    tg.connect(dest);

    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[2];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1480, t);
    bp.Q.value = 2.4;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.0005, t);
    cg.gain.linearRampToValueAtTime(0.28, t + 0.005);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    src.connect(bp);
    bp.connect(cg);
    cg.connect(dest);

    this._cleanupOnEnd(src, [th, tg, bp, cg], [th]);
    th.start(t);
    th.stop(t + 0.12);
    src.start(t, Math.random() * 2.1, 0.14);
  }

  playFluePop(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const dest = this.firePanner || this.exteriorOccFilter;
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(58, t + 0.16);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0005, t);
    og.gain.linearRampToValueAtTime(0.28, t + 0.005);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(og);
    og.connect(dest);

    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.buffers[3];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(920, t);
    bp.Q.value = 1.6;
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.0005, t);
    hg.gain.linearRampToValueAtTime(0.22, t + 0.012);
    hg.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    hiss.connect(bp);
    bp.connect(hg);
    hg.connect(dest);

    this._cleanupOnEnd(hiss, [osc, og, bp, hg], [osc]);
    osc.start(t);
    osc.stop(t + 0.19);
    hiss.start(t, Math.random() * 2.0, 0.26);
  }

  playDamperClink(state, tx, tz, route = null) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const isRack = route ? route === "rack" : (typeof tx === "number" && tx < 0);
    this.lastClinkRoute = isRack ? "rack" : "stove";
    const dest = isRack
      ? (this.rackPanner || this.exteriorOccFilter)
      : (this.firePanner || this.exteriorOccFilter);
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1540 + Math.random() * 140, t);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);
    osc.connect(g);
    g.connect(dest);
    this._cleanupOnEnd(osc, [g]);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playCanvasUnroll(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[0];
    const lp = this.ctx.createBiquadFilter();
    lp.type = "bandpass";
    lp.frequency.setValueAtTime(320, t);
    lp.frequency.linearRampToValueAtTime(680, t + 0.35);
    lp.Q.value = 0.85;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.26, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    src.connect(lp);
    lp.connect(g);
    this._connectSpatial(g, state, tx, tz, this.oneShotBus, 0.25, src, [lp], t + 0.51);
    src.start(t, Math.random() * 1.8, 0.50);
  }

  playValveHiss(state, tx, tz) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[1];
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(2200, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.pumpPanner || this.tentMuffleFilter);
    this._cleanupOnEnd(src, [hp, g]);
    src.start(t, Math.random() * 2.0, 0.34);
  }

  /**
   * Pop-free multiplicative AM nylon-coil zipper (dedicated AM node keeps envelope strictly positive!).
   */
  playZipper(state, closing) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[2];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(closing ? 2100 : 3900, t);
    bp.frequency.exponentialRampToValueAtTime(closing ? 4300 : 1850, t + 0.34);
    bp.Q.value = 4.5;

    // Dedicated AM stage: gain = 1.0 + 0.35 * sin(2pi*f*t) strictly in [0.65..1.35] -> ZERO zero-crossing click!
    const amNode = this.ctx.createGain();
    amNode.gain.setValueAtTime(1.0, t);
    const lfo = this.ctx.createOscillator();
    lfo.frequency.setValueAtTime(closing ? 130 : 165, t);
    lfo.frequency.linearRampToValueAtTime(closing ? 185 : 115, t + 0.34);
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.value = 0.35;
    lfo.connect(lfoDepth);
    lfoDepth.connect(amNode.gain);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0008, t);
    env.gain.linearRampToValueAtTime(0.14, t + 0.03);
    env.gain.setValueAtTime(0.12, t + 0.28);
    env.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);

    src.connect(bp);
    bp.connect(amNode);
    amNode.connect(env);
    env.connect(this.doorPanner || this.oneShotBus);
    this._cleanupOnEnd(src, [bp, amNode, lfo, lfoDepth, env], [lfo]);
    src.start(t, Math.random() * 2.2, 0.38);
    lfo.start(t);
    lfo.stop(t + 0.38);
  }

  playIgnitionWhoosh(state, tx, tz, route = null) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[3];
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(110, t);
    lp.frequency.exponentialRampToValueAtTime(920, t + 0.16);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.62);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.66);
    src.connect(lp);
    lp.connect(g);
    const isKitchen = route ? route === "kitchen" : (typeof tx === "number" && tx < 0);
    g.connect(isKitchen ? (this.simmerPanner || this.exteriorOccFilter) : (this.firePanner || this.exteriorOccFilter));
    this._cleanupOnEnd(src, [lp, g]);
    src.start(t, Math.random() * 2.4, 0.70);
  }

  playFireCrackle(state, intensity) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[0];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(2100 + Math.random() * 3400, t);
    bp.Q.setValueAtTime(4.8, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.11 * intensity, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.036);
    src.connect(bp);
    bp.connect(g);
    // Reuse persistent 3D firePanner (already connected to exteriorOccFilter -> ZERO per-crackle HRTF churn!)
    g.connect(this.firePanner || this.exteriorOccFilter);
    this._cleanupOnEnd(src, [bp, g]);
    src.start(t, Math.random() * 1.9, 0.045);
  }

  /**
   * Dual-Formant + Breath-Noise + Vibrato Companion Dog Vocalization (reuses persistent 3D dog panners!).
   */
  playDogYip(state, excited = false, isExterior = false) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const count = excited ? 2 : 1;
    // Route exterior peeking pup through persistent dogExtPanner -> windowVoiceFilter (1080Hz)
    const targetPanner = isExterior ? (this.dogExtPanner || this.windowVoiceFilter) : (this.dogIntPanner || this.exteriorOccFilter);

    for (let i = 0; i < count; i++) {
      const s = t + i * 0.16;
      const dur = excited ? 0.12 : 0.24;

      // Soft glottal pulse + subtle vibrato
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      const baseF = excited ? 410 + i * 55 : 310;
      osc.frequency.setValueAtTime(baseF, s);
      osc.frequency.exponentialRampToValueAtTime(excited ? baseF * 1.48 : baseF * 1.24, s + dur * 0.42);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.86, s + dur);

      const vib = this.ctx.createOscillator();
      vib.frequency.value = 18;
      const vibG = this.ctx.createGain();
      vibG.gain.value = 14;
      vib.connect(vibG);
      vibG.connect(osc.frequency);

      // Dual vocal-tract formant resonators (F1 warm throat + F2 soft muzzle)
      const f1 = this.ctx.createBiquadFilter();
      f1.type = "bandpass";
      f1.frequency.setValueAtTime(excited ? 880 : 640, s);
      f1.Q.value = 3.2;

      const f2 = this.ctx.createBiquadFilter();
      f2.type = "bandpass";
      f2.frequency.setValueAtTime(excited ? 2050 : 1580, s);
      f2.Q.value = 4.0;

      // Airy nose/breath puff layer
      const breath = this.ctx.createBufferSource();
      breath.buffer = this.buffers[1];
      const bBp = this.ctx.createBiquadFilter();
      bBp.type = "bandpass";
      bBp.frequency.value = 1450;
      bBp.Q.value = 1.6;
      const bGain = this.ctx.createGain();
      bGain.gain.setValueAtTime(0.001, s);
      bGain.gain.linearRampToValueAtTime(0.055, s + 0.02);
      bGain.gain.exponentialRampToValueAtTime(0.001, s + dur);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, s);
      env.gain.linearRampToValueAtTime(excited ? 0.14 : 0.095, s + 0.025);
      env.gain.exponentialRampToValueAtTime(0.001, s + dur);

      osc.connect(f1);
      osc.connect(f2);
      f1.connect(env);
      f2.connect(env);
      breath.connect(bBp);
      bBp.connect(bGain);
      bGain.connect(env);
      env.connect(targetPanner);
      this._cleanupOnEnd(osc, [vib, vibG, f1, f2, breath, bBp, bGain, env], [vib, breath]);

      osc.start(s);
      osc.stop(s + dur + 0.02);
      vib.start(s);
      vib.stop(s + dur + 0.02);
      breath.start(s, Math.random() * 2.1, dur + 0.02);
    }
  }

  playDogCozySigh(state) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[0];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(620, t);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.42);
    bp.Q.value = 2.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.dogIntPanner || this.exteriorOccFilter);
    this._cleanupOnEnd(src, [bp, g]);
    src.start(t, Math.random() * 1.8, 0.48);
  }

  playShiverBreath(amount) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[2];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(980, t);
    bp.frequency.exponentialRampToValueAtTime(640, t + 0.35);
    bp.Q.value = 1.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.055 * amount, t + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.oneShotBus);
    this._cleanupOnEnd(src, [bp, g]);
    src.start(t, Math.random() * 2.4, 0.38);
  }

  playSmokeCough() {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    // Realistic 2-burst dual-formant dry woodsmoke cough!
    for (let i = 0; i < 2; i++) {
      const s = t + i * 0.16;
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers[1];
      const f1 = this.ctx.createBiquadFilter();
      f1.type = "bandpass";
      f1.frequency.setValueAtTime(480 - i * 45, s);
      f1.frequency.exponentialRampToValueAtTime(310, s + 0.13);
      f1.Q.value = 3.0;
      const f2 = this.ctx.createBiquadFilter();
      f2.type = "bandpass";
      f2.frequency.setValueAtTime(1280, s);
      f2.Q.value = 2.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.13 : 0.10, s + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.15);
      src.connect(f1);
      src.connect(f2);
      f1.connect(g);
      f2.connect(g);
      g.connect(this.oneShotBus);
      this._cleanupOnEnd(src, [f1, f2, g]);
      src.start(s, Math.random() * 2.0, 0.17);
    }
  }

  playRamenReady(state) {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    // Route directly through persistent 3D simmerPanner (Game P2-6: ZERO throwaway StereoPanner allocations!)
    const dest = this.simmerPanner || this.exteriorOccFilter || this.oneShotBus;
    [0, 0.12].forEach((offset, i) => {
      const s = t + offset;
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(i === 0 ? 1840 : 2320, s);
      osc.frequency.exponentialRampToValueAtTime(i === 0 ? 1480 : 1960, s + 0.16);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0004, s);
      g.gain.linearRampToValueAtTime(0.055, s + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0004, s + 0.22);
      osc.connect(g);
      g.connect(dest);
      this._cleanupOnEnd(osc, [g]);
      osc.start(s);
      osc.stop(s + 0.24);
    });
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.buffers[0];
    const hp = this.ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(3400, t + 0.04);
    hp.Q.value = 1.6;
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.0005, t + 0.04);
    hg.gain.linearRampToValueAtTime(0.065, t + 0.10);
    hg.gain.exponentialRampToValueAtTime(0.0005, t + 0.42);
    hiss.connect(hp);
    hp.connect(hg);
    hg.connect(dest);
    this._cleanupOnEnd(hiss, [hp, hg]);
    // Keep offset + duration strictly inside 2.40s buffers[0] (1.85 + 0.44 = 2.29s -> ZERO click truncation!)
    hiss.start(t + 0.04, Math.random() * 1.85, 0.44);
  }

  playWarmSip() {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[2];
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(1650, t + 0.14);
    bp.frequency.exponentialRampToValueAtTime(750, t + 0.34);
    bp.Q.value = 2.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.oneShotBus);
    this._cleanupOnEnd(src, [bp, g]);
    src.start(t, Math.random() * 2.4, 0.38);

    const clink = this.ctx.createOscillator();
    clink.type = "sine";
    clink.frequency.setValueAtTime(2420, t + 0.38);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.0004, t + 0.38);
    cg.gain.linearRampToValueAtTime(0.04, t + 0.384);
    cg.gain.exponentialRampToValueAtTime(0.0004, t + 0.56);
    clink.connect(cg);
    cg.connect(this.oneShotBus);
    this._cleanupOnEnd(clink, [cg]);
    clink.start(t + 0.38);
    clink.stop(t + 0.58);
  }

  /**
   * Karplus-Strong physical string-resonance acoustic folk guitar chord (open Dsus2)!
   */
  _makePluckBuffer(freq, duration = 2.1, decay = 0.9965) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const period = Math.max(8, Math.round(sr / freq));
    const ring = new Float32Array(period);
    // Deterministic seeded LCG excitation for consistent acoustic folk guitar timbre (Game P2-6!)
    let seed = (Math.round(freq * 100) ^ 0x51a7b3) >>> 0;
    for (let i = 0; i < period; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      ring[i] = ((seed / 4294967296) * 2 - 1) * 0.65;
    }
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const cur = ring[idx];
      const next = ring[(idx + 1) % period];
      const avg = 0.5 * (cur + next) * decay;
      out[i] = cur * Math.min(1, i / 120);
      ring[idx] = avg;
      idx = (idx + 1) % period;
    }
    return buf;
  }

  playSanctuaryChord() {
    if (!this._canPlayOneShot()) return;
    const t = this.ctx.currentTime;
    const notes = [146.83, 220.0, 329.63, 369.99];
    notes.forEach((freq, i) => {
      const s = t + i * 0.115;
      const src = this.ctx.createBufferSource();
      src.buffer = this.pluckBuffers[i] || this._makePluckBuffer(freq, 2.2, 0.9962);
      const body = this.ctx.createBiquadFilter();
      body.type = "lowpass";
      body.frequency.setValueAtTime(2400, s);
      body.frequency.exponentialRampToValueAtTime(680, s + 1.8);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, s);
      g.gain.exponentialRampToValueAtTime(0.0006, s + 2.15);
      // Reuse pre-allocated stereo panners (ZERO runtime StereoPanner allocations — Game P1-11!)
      const panDest = this.sleetPanners[i % Math.max(1, this.sleetPanners.length)] || this.oneShotBus;
      src.connect(body);
      body.connect(g);
      g.connect(panDest);
      this._cleanupOnEnd(src, [body, g]);
      src.start(s);
    });
  }

  getTelemetry() {
    const L = this.ctx && this.ctx.listener ? this.ctx.listener : null;
    const fp = this.firePanner;
    return {
      ...this.lastTelemetry,
      initialized: this.initialized,
      ctxState: this.ctx ? this.ctx.state : "uninitialized",
      muted: this.muted,
      paused: this.paused,
      hypoDucked: this.hypoDucked,
      summaryDucked: this.summaryDucked,
      masterGainValue: Number(this._effectiveMasterGain().toFixed(3)),
      actualAudioGain: this.masterGain ? Number(this.masterGain.gain.value.toFixed(4)) : 0,
      ambientBusGain: this.ambientBus ? Number(this.ambientBus.gain.value.toFixed(4)) : 1,
      ambientReverbGain: this.ambientReverbGate ? Number(this.ambientReverbGate.gain.value.toFixed(4)) : 1,
      fireLoopGain: this.fireGain ? Number(this.fireGain.gain.value.toFixed(4)) : 0,
      canvasThrumGain: this.canvasThrumGain ? Number(this.canvasThrumGain.gain.value.toFixed(4)) : 0,
      actualFilterHz: this.tentMuffleFilter ? Math.round(this.tentMuffleFilter.frequency.value) : this.lastTelemetry.actualFilterHz,
      exteriorOccHz: this.exteriorOccFilter ? Math.round(this.exteriorOccFilter.frequency.value) : this.lastTelemetry.exteriorOccHz,
      activeOneShotNodes: this.activeOneShotNodes,
      pannerAllocations: this.pannerAllocations,
      stereoPannerAllocations: this.stereoPannerAllocations,
      pannerContentionCount: this.pannerContentionCount,
      lastWoodRoute: this.lastWoodRoute,
      lastClinkRoute: this.lastClinkRoute,
      lastPawRoute: this.lastPawRoute,
      listenerPos: L && L.positionX ? [Number(L.positionX.value.toFixed(2)), Number(L.positionY.value.toFixed(2)), Number(L.positionZ.value.toFixed(2))] : null,
      listenerForward: L && L.forwardX ? [Number(L.forwardX.value.toFixed(2)), Number(L.forwardY.value.toFixed(2)), Number(L.forwardZ.value.toFixed(2))] : null,
      firePannerPos: fp && fp.positionX ? [Number(fp.positionX.value.toFixed(2)), Number(fp.positionY.value.toFixed(2)), Number(fp.positionZ.value.toFixed(2))] : null,
    };
  }
}
