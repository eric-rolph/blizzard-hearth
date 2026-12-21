import { CONFIG } from "./config.js";

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function makeSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Deterministic 60 Hz Simulation Engine — Round 4 AAA Overhaul.
 * - Full 2-room walkable tent (>=0.90m open central aisle past kitchen & stove to both cots!)
 * - Real dog obstacle-avoidance against walls, interior furniture & exterior props across ALL states
 * - Unrolled tent collider inside 4-pass loop + safe Z-axis doorway closure ejection
 * - Full state interpolation (player XYZ/yaw/pitch/eyeHeight/recoil + dog XYZ/yaw + doorZip)
 * - True coupled 2-node thermal exchange (stove <-> tent air <-> snow-insulated wind walls + door)
 * - Proximity-gated damper with real smoke haze/cough & overfire burn trade-offs
 * - 3D ray-cone gaze targeting, smooth ramen warmth regen buff, mallet & shovel swing states
 */
export class BlizzardSim {
  constructor(snowField, audio) {
    this.snow = snowField;
    this.audio = audio;
    this.events = [];
    this.worldColliders = [];
    this.reduceMotion = false;
    this._pushOut = { x: 0, z: 0 };
    // Reusable zero-allocation hot-path scratch objects (kills 60Hz/165Hz GC churn -> smooth frame pacing!)
    this._consumed = { interact: false, click: false, space: false };
    this._colOut = { x: 0, z: 0, doorPushed: false };
    this._aimOut = { x: 0, y: 0, z: 0, valid: false, hasHit: false, reason: "" };
    this._bestCand = { id: "", x: 0, y: 0, z: 0, dist: 0, dot: 0, score: -99, key: "", label: "", passive: false };
    this._objSummary = { actLabel: "", title: "", sub: "", progress: undefined };
    this._hintOut = { key: "", label: "", passive: false };
    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const sp = CONFIG.tent.stovePos;
    const kp = CONFIG.tent.kitchenPos;
    const rp = CONFIG.tent.rackPos;
    const cl = CONFIG.tent.cotLeftPos;
    const cr = CONFIG.tent.cotRightPos;
    this._interiorBoxes = [
      [sp.x - 0.38, hw, sp.z - 0.38, sp.z + 0.38],
      [-hw, kp.x + 0.38, kp.z - 0.28, kp.z + 0.28],
      [-hw, rp.x + 0.24, rp.z - 0.30, rp.z + 0.30],
      [-hw, cl.x + 0.38, -hl, cl.z + 0.84],
      [cr.x - 0.38, hw, -hl, cr.z + 0.84],
    ];
    const gwt = 0.04;
    this._gazeWallsOpen = [
      [-hw - gwt, -hw + gwt, -hl, hl],
      [hw - gwt, hw + gwt, -hl, hl],
      [-hw, hw, -hl - gwt, -hl + gwt],
      [-hw, -0.58, hl - gwt, hl + gwt],
      [0.58, hw, hl - gwt, hl + gwt],
    ];
    this._gazeWallsClosed = [
      ...this._gazeWallsOpen,
      [-0.58, 0.58, hl - gwt, hl + gwt],
    ];
    const awt = 0.06;
    this._auditWallBoxesOpen = [
      [-hw - awt, -hw + awt, -hl, hl],
      [hw - awt, hw + awt, -hl, hl],
      [-hw, hw, -hl - awt, -hl + awt],
      [-hw, -0.56, hl - awt, hl + awt],
      [0.56, hw, hl - awt, hl + awt],
    ];
    this._auditWallBoxesClosed = [
      ...this._auditWallBoxesOpen,
      [-0.56, 0.56, hl - awt, hl + awt],
    ];
    this.reset();
  }

  setWorldColliders(list) {
    this.worldColliders = list || [];
  }

  reset() {
    this._rng = makeSeededRng(1337);
    this.snow.reset();
    this.time = 0;
    this.freeRoamElapsed = 0;
    this.act = 1;
    this.sanctuaryComplete = false;
    this.expeditionSummaryOpen = false;
    this.hypothermiaFailed = false;
    this.started = false;
    this.paused = false;
    this.peakInteriorTempC = CONFIG.physics.ambientDayC;
    this.world = {
      woodpileLogs: 14,
      splitProgress: 0,
      chopCooldown: 0,
      edgeWarnCooldown: 0,
    };
    this.reduceMotion = Boolean(this.reduceMotion);
    this.seed = 1337;

    const startX = -2.35;
    const startZ = 3.95;
    const startY = this.snow.sampleHeight(startX, startZ);

    this.player = {
      x: startX,
      y: startY,
      z: startZ,
      prevX: startX,
      prevY: startY,
      prevZ: startZ,
      vx: 0,
      vz: 0,
      yaw: -0.45,
      pitch: -0.22,
      prevYaw: -0.45,
      prevPitch: -0.22,
      eyeHeight: CONFIG.player.eyeHeightOutdoor,
      prevEyeHeight: CONFIG.player.eyeHeightOutdoor,
      stamina: CONFIG.player.maxStamina,
      warmth: 84,
      comfort: 30,
      warmthBuffTimer: 0,
      carriedLogs: 1, // Enough for 1 ignition; exterior woodpile trip needed to restock!
      stepDist: 0,
      shovelSwing: 0,
      prevShovelSwing: 0,
      shovelCooldown: 0,
      malletSwing: 0,
      prevMalletSwing: 0,
      malletCooldown: 0,
      sipCooldown: 0,
      shovelAim: { x: 0, y: 0, z: 0, valid: false, hasHit: false, reason: "" },
      recoilPitch: 0,
      prevRecoilPitch: 0,
      bobPhase: 0,
      prevBobPhase: 0,
      shiverAmount: 0,
      insideTent: false,
      insideBlend: 0.0,
      breathTimer: 1.8,
      coughTimer: 0,
    };

    this.weather = {
      timeOfDay: 0.0,
      targetTimeOfDay: 0.0,
      ambientTempC: CONFIG.physics.ambientDayC,
      windStrength: 0.65,
      windAngle: 0.42,
      gustTimer: 3.5,
      gustPulse: 0,
      stormPhase: 0,
    };

    this.pad = {
      clearance: this.snow.getPadClearance(),
      cleared: false,
      scoopsCount: 0,
      totalSnowCarved: 0,
    };

    this.tent = {
      stage: "bag", // bag | unrolled | inflated
      psi: 0.0,
      inflationFrac: 0.0,
      prevInflationFrac: 0.0,
      isPumping: false,
      pumpConnected: false,
      stakeHits: [0, 0, 0, 0],
      stakesDriven: [false, false, false, false],
      stakesCount: 0,
      doorZip: 0.0,
      prevDoorZip: 0.0,
      doorTargetZip: 0.0,
      windFlutter: 0.0,
      roofSnowLoad: 0.56,
      interiorTempC: CONFIG.physics.ambientDayC,
      windowFrost: 0.96,
    };

    this.stove = {
      fuel: 0.0,
      lit: false,
      damper: 0.68,
      fireIntensity: 0.0,
      emberGlow: 0.0,
      tempC: CONFIG.physics.ambientDayC,
      logsLoaded: 0,
      smokeWarning: false,
      overfire: false,
      overheat: 0.0,
      overheatWarned: false,
      lowFuelWarned: false,
      damperTickCd: 0,
      damperReachToastCd: 0,
    };

    this.kitchen = {
      burnerOn: false,
      cookProgress: 0.0,
      ramenReady: false,
      sipsTaken: 0,
      totalSipsTaken: 0,
      gasFuel: 100.0,
      spareCanisters: 2,
      carriedCanister: false,
    };

    const dogStartX = 3.55;
    const dogStartZ = 3.35;
    const dogStartY = this.snow.sampleHeight(dogStartX, dogStartZ);
    this.dog = {
      state: "roaming", // roaming | approaching_window | peeking_window | entering | cozy_inside
      x: dogStartX,
      y: dogStartY,
      z: dogStartZ,
      prevX: dogStartX,
      prevY: dogStartY,
      prevZ: dogStartZ,
      yaw: -2.1,
      prevYaw: -2.1,
      speed: 0,
      rearUpFrac: 0.0,
      curlFrac: 0.0,
      tailPhase: 0,
      gaitPhase: 0,
      stepDist: 0,
      whimperTimer: 2.0,
      sighTimer: 5.5,
      roamAngle: 0.7,
      navWaypoints: [],
      doorCrossingX: null,
      wallViolations: 0,
      propViolations: 0,
      petsCount: 0,
      hopOffset: 0,
      prevHopOffset: 0,
      stuckTimer: 0,
      stuckNotified: false,
      shivering: false,
      sillTargetZ: CONFIG.tent.dogWindowOutsidePos.z,
    };

    this.activeTarget = null;
    this.interactionHint = null;
    this.toast = { text: "", timer: 0 };
    this.lastToastText = "";
    this.events.length = 0;
  }

  /**
   * Zero-latency render-frame mouse look: clamped against focus spikes, updates yaw/pitch & prev together.
   */
  applyMouseLook(dx, dy) {
    if (!this.started || this.paused || this.hypothermiaFailed) return;
    const p = this.player;
    const cdx = Math.max(-120, Math.min(120, dx || 0));
    const cdy = Math.max(-120, Math.min(120, dy || 0));
    if (cdx) {
      p.yaw = wrapAngle(p.yaw - cdx * 0.0024);
      p.prevYaw = p.yaw;
    }
    if (cdy) {
      p.pitch = Math.max(-1.28, Math.min(1.05, p.pitch - cdy * 0.0022));
      p.prevPitch = p.pitch;
    }
  }

  pushToast(text, duration = 3.2) {
    this.toast.text = text;
    this.toast.timer = duration;
    this.lastToastText = text;
  }

  emitEvent(type, payload = {}) {
    this.events.push({ type, ...payload });
  }

  drainEvents() {
    if (this.events.length === 0) return [];
    const copy = this.events.slice();
    this.events.length = 0;
    return copy;
  }

  stepTitleIdle(dt) {
    this.time += dt;
    this.weather.stormPhase += dt;
    this.weather.windStrength = 0.52 + 0.16 * Math.sin(this.weather.stormPhase * 0.6);
    this.dog.tailPhase += dt * 6.0;
  }

  _getInteriorBoxes() {
    return this._interiorBoxes;
  }

  _circleIntersectsBox(x, z, r, minX, maxX, minZ, maxZ) {
    const cx = Math.max(minX, Math.min(maxX, x));
    const cz = Math.max(minZ, Math.min(maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    return dx * dx + dz * dz < r * r;
  }

  step(dt, input) {
    const consumed = this._consumed;
    consumed.interact = false;
    consumed.click = false;
    consumed.space = false;
    if (!this.started || this.paused || this.hypothermiaFailed) return consumed;
    this.time += dt;
    if (this.toast.timer > 0) this.toast.timer = Math.max(0, this.toast.timer - dt);

    // Save previous poses for buttery 60Hz -> 165Hz full-state interpolation
    const p = this.player;
    p.prevX = p.x;
    p.prevY = p.y;
    p.prevZ = p.z;
    p.prevYaw = p.yaw;
    p.prevPitch = p.pitch;
    p.prevEyeHeight = p.eyeHeight;
    p.prevRecoilPitch = p.recoilPitch;
    p.prevBobPhase = p.bobPhase;
    p.prevShovelSwing = p.shovelSwing;
    p.prevMalletSwing = p.malletSwing;

    const d = this.dog;
    d.prevX = d.x;
    d.prevY = d.y;
    d.prevZ = d.z;
    d.prevYaw = d.yaw;
    d.prevHopOffset = d.hopOffset;

    this.tent.prevDoorZip = this.tent.doorZip;
    this.tent.prevInflationFrac = this.tent.inflationFrac;

    this._stepWeather(dt);
    this._stepPlayer(dt, input);
    this._stepInteractions(dt, input, consumed);
    this._stepTentAndThermal(dt);
    this._stepDog(dt);
    this._stepActs();
    return consumed;
  }

  _syncPadClearance() {
    if (this.act !== 1 || this.pad.cleared) return;
    this.pad.clearance = this.snow.getPadClearance();
    if (this.pad.clearance >= CONFIG.physics.padPassRatio) {
      this.pad.cleared = true;
      this.pushToast("Tent pad cleared! Approach the green duffel bag & press [E] to unroll.", 3.8);
    }
  }

  _stepWeather(dt) {
    const w = this.weather;
    w.stormPhase += dt;
    w.gustTimer -= dt;
    if (w.gustTimer <= 0) {
      w.gustTimer = 4.2 + Math.sin(this.time * 1.7) * 1.6 + 2.0;
      w.gustPulse = 1.0;
    }
    w.gustPulse = Math.max(0, w.gustPulse - dt * 0.42);
    w.windStrength = 0.48 + 0.22 * Math.sin(w.stormPhase * 0.65) + 0.30 * w.gustPulse;
    w.windAngle = 0.42 + 0.16 * Math.sin(w.stormPhase * 0.23);

    if (this.act === 1) w.targetTimeOfDay = 0.02 + Math.min(0.06, this.pad.clearance * 0.06);
    else if (this.act === 2) w.targetTimeOfDay = 0.08 + 0.14 * this.tent.inflationFrac + 0.03 * this.tent.stakesCount;
    else if (this.act === 3) w.targetTimeOfDay = this.stove.lit ? 0.56 : 0.34;
    else if (!this.sanctuaryComplete) w.targetTimeOfDay = 0.96;
    else {
      // Extended Free Roam living alpine weather: gentle storm squalls & slow blue-hour -> alpine pre-dawn progression
      this.freeRoamElapsed = (this.freeRoamElapsed || 0) + dt;
      const squall = Math.max(0, Math.sin(this.freeRoamElapsed * 0.14)) * 0.32;
      w.windStrength = Math.min(1.18, w.windStrength + squall);
      const dawnArc = Math.min(0.18, this.freeRoamElapsed / 420.0);
      w.targetTimeOfDay = 0.96 - dawnArc;
    }

    w.timeOfDay += (w.targetTimeOfDay - w.timeOfDay) * Math.min(1, dt * 0.42);
    w.ambientTempC =
      CONFIG.physics.ambientDayC * (1 - w.timeOfDay) + CONFIG.physics.ambientNightC * w.timeOfDay;

    // Smooth rolling micro-tile snow accumulation (unrolled tent canvas shelters pad from blizzard drift!)
    if (Math.floor(this.time * 2.0) !== Math.floor((this.time - dt) * 2.0)) {
      this.snow.accumulateBlizzard(0.5, w.windStrength * 0.24, this.tent.stage !== "bag");
      this._syncPadClearance();
    }
  }

  _stepPlayer(dt, input) {
    const p = this.player;
    const sens = input.lookSens || 1.0;
    const turnInput = (input.turnLeft ? 1 : 0) - (input.turnRight ? 1 : 0);
    if (Math.abs(turnInput) > 1e-4) p.yaw = wrapAngle(p.yaw + turnInput * 2.15 * sens * dt);

    // Keyboard R/F pitch up/down stay literal (invertY applies ONLY to mouse & gamepad stick look — Game P2-3!)
    const pitchInput = (input.pitchUp ? 1 : 0) - (input.pitchDown ? 1 : 0);
    if (Math.abs(pitchInput) > 1e-4) {
      p.pitch = Math.max(-1.28, Math.min(1.05, p.pitch + pitchInput * 1.45 * sens * dt));
    }

    const digitalFwd = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
    const digitalStrafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const fwd = Math.max(-1, Math.min(1, digitalFwd + (input.moveZ || 0)));
    const strafe = Math.max(-1, Math.min(1, digitalStrafe + (input.moveX || 0)));
    let mx = 0;
    let mz = 0;
    const mag = Math.hypot(fwd, strafe);
    if (mag > 1e-4) {
      const clampScale = mag > 1 ? 1 / mag : 1;
      const sf = fwd * clampScale;
      const ss = strafe * clampScale;
      const sinY = Math.sin(p.yaw);
      const cosY = Math.cos(p.yaw);
      mx = -sinY * sf + cosY * ss;
      mz = -cosY * sf - sinY * ss;
    }

    const depthHere = this.snow.sampleSnowDepth(p.x, p.z);
    const coldPenalty = p.warmth < 15 ? 0.65 : p.warmth < 38 ? 0.85 : 1.0;
    const sprinting = input.sprint && p.stamina > 8 && (fwd !== 0 || strafe !== 0);
    let speed = (sprinting ? CONFIG.player.sprintSpeed : CONFIG.player.walkSpeed) * coldPenalty;
    if (!p.insideTent && depthHere > 0.22) {
      speed *= CONFIG.player.deepSnowSlowdown + 0.38 * (1 - Math.min(1, depthHere / 0.55));
    }
    // Soft diegetic deep-drift slowdown near clearing edge instead of hard invisible wall feel
    if (this.world.edgeWarnCooldown > 0) this.world.edgeWarnCooldown -= dt;
    const edgeR = Math.hypot(p.x, p.z);
    const maxR = CONFIG.world.clearingRadius - 0.6;
    if (edgeR > maxR - 1.35) {
      const edgeT = Math.min(1, (edgeR - (maxR - 1.35)) / 1.35);
      speed *= 1 - 0.52 * edgeT;
      if (edgeR > maxR - 0.35 && this.world.edgeWarnCooldown <= 0) {
        this.world.edgeWarnCooldown = 7.0;
        this.pushToast("Waist-deep blizzard drifts beyond the spruce clearing — stay near camp.", 3.0);
      }
    }

    const accel = 11.5;
    p.vx += (mx * speed - p.vx) * Math.min(1, accel * dt);
    p.vz += (mz * speed - p.vz) * Math.min(1, accel * dt);

    const oldX = p.x;
    const oldZ = p.z;
    const resolved = this._resolveCollision(oldX, oldZ, oldX + p.vx * dt, oldZ + p.vz * dt, dt);
    const moved = Math.hypot(resolved.x - oldX, resolved.z - oldZ);
    p.x = resolved.x;
    p.z = resolved.z;
    // Project velocity onto resolved displacement so pushing into walls never builds phantom inertia!
    p.vx = (resolved.x - oldX) / Math.max(dt, 1e-4);
    p.vz = (resolved.z - oldZ) / Math.max(dt, 1e-4);

    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const inside =
      this.tent.stage === "inflated" &&
      Math.abs(p.x) < hw - 0.08 &&
      Math.abs(p.z) < hl;
    p.insideTent = inside;

    // Continuous doorway blend [0..1] for pop-free spatial audio crossfade AND smooth eye-height ramp!
    // Lock strictly to 0.0 outside / 1.0 inside whenever the TPU storm door is zipped tight (>0.85)!
    if (!inside && this.tent.doorZip > 0.85) {
      p.insideBlend = 0.0;
    } else if (inside && this.tent.doorZip > 0.85) {
      p.insideBlend = 1.0;
    } else if (this.tent.stage === "inflated" && Math.abs(p.x) < hw + 0.25 && p.z > -hl - 0.25 && p.z < hl + 0.65) {
      const xIn = Math.max(0, Math.min(1, (hw + 0.20 - Math.abs(p.x)) / 0.45));
      const zIn = Math.max(0, Math.min(1, (hl + 0.35 - p.z) / 0.72));
      const zBack = Math.max(0, Math.min(1, (p.z + hl + 0.20) / 0.45));
      p.insideBlend = xIn * zIn * zBack;
    } else {
      p.insideBlend = 0.0;
    }

    const targetEye =
      CONFIG.player.eyeHeightOutdoor * (1 - p.insideBlend) +
      CONFIG.player.eyeHeightIndoor * p.insideBlend;
    p.eyeHeight += (targetEye - p.eyeHeight) * Math.min(1, dt * 8.5);

    const groundY = inside ? 0.042 : this.snow.sampleHeight(p.x, p.z);
    p.y += (groundY - p.y) * Math.min(1, dt * 14);

    p.stepDist += moved;
    if (moved > 0.002) p.bobPhase += moved * 3.1;
    if (p.stepDist >= 0.62) {
      p.stepDist = 0;
      const onTentFloor = this.tent.stage === "inflated" && Math.abs(p.x) < hw && Math.abs(p.z) < hl;
      if (!onTentFloor) {
        this.snow.stampFootprint(p.x, p.z, 0.23, 0.15);
        this._syncPadClearance();
      }
      this.audio.playFootstep(depthHere, inside);
    }

    const comfortBonus = p.comfort > 70 ? 1.25 : 1.0;
    const inhalingSmoke = Boolean(this.stove.smokeWarning && inside);
    if (inhalingSmoke) {
      // Choked indoor woodsmoke genuinely halts stamina recovery and drains stamina until draft is opened!
      const smokeDrain = sprinting && moved > 0.01 * dt ? 26.0 : 12.0;
      p.stamina = Math.max(0, p.stamina - smokeDrain * dt);
    } else if (sprinting && moved > 0.01 * dt) {
      p.stamina = Math.max(0, p.stamina - 18.0 * dt);
    } else {
      p.stamina = Math.max(0, Math.min(CONFIG.player.maxStamina, p.stamina + (inside ? 24 : 13) * comfortBonus * dt));
    }

    // Physical survival warmth: infrared stove radiation (independent of door zip) vs. real open-door convective cold draft!
    const envTemp = inside ? this.tent.interiorTempC : this.weather.ambientTempC - this.weather.windStrength * 5.8;
    const distStove = Math.hypot(p.x - CONFIG.tent.stovePos.x, p.z - CONFIG.tent.stovePos.z);
    const rawRadiant =
      inside && this.stove.tempC > 75
        ? ((this.stove.tempC - 75) / 260) * (1.25 / Math.max(0.55, distStove * distStove)) * 2.25
        : 0;
    const radiantWarmth = Math.min(4.0, rawRadiant);

    let warmthDelta = radiantWarmth;
    const hasHotRamenBuff = p.warmthBuffTimer > 0;
    if (hasHotRamenBuff) {
      p.warmthBuffTimer = Math.max(0, p.warmthBuffTimer - dt);
      // Indoors: restorative hot meal warmth (+4.2/s); outdoors: mild core heat (+0.08/s) + 50% cold resistance (NEVER heals in -14C..-24C blizzard!)
      warmthDelta += inside ? 4.2 : 0.08;
    }
    if (envTemp < 5.0) {
      // Calibrated blizzard survival urgency (~150s outdoor exposure; sealed tent cuts chill 2.8x; exertion/ramen can NEVER heal in blizzard!)
      const draftFactor = inside ? 0.008 + (1 - this.tent.doorZip) * 0.012 : 0.024;
      const buffResist = hasHotRamenBuff ? (inside ? 0.35 : 0.50) : 1.0;
      warmthDelta -= (5.0 - envTemp) * draftFactor * buffResist;
    } else {
      warmthDelta += (envTemp - 5.0) * 0.48;
      p.comfort = Math.min(100, p.comfort + (envTemp > 14 ? 4.4 : 1.5) * dt);
    }
    // Choked damper indoor woodsmoke has real comfort/stamina/cough penalties and suppresses stove warmth gain,
    // WITHOUT triggering a contradictory "HYPOTHERMIA COLLAPSE" fail inside a +18C lit tent! (Game P1)
    if (this.stove.smokeWarning && inside) {
      p.comfort = Math.max(10, p.comfort - 8.5 * dt);
      warmthDelta = Math.min(warmthDelta, 0.0);
      p.coughTimer -= dt;
      if (p.coughTimer <= 0) {
        p.coughTimer = 3.2;
        this.audio.playSmokeCough();
        this.emitEvent("smoke_haze", {
          x: CONFIG.tent.stovePos.x,
          y: 0.56,
          z: CONFIG.tent.stovePos.z,
        });
      }
    }

    p.warmth = Math.max(0, Math.min(CONFIG.player.maxWarmth, p.warmth + warmthDelta * dt));
    if (p.warmth <= 0.05) {
      this.hypothermiaFailed = true;
      this.pushToast("HYPOTHERMIA COLLAPSE — Pitch & seal the shelter before freezing.", 6.0);
    }

    p.shiverAmount = p.warmth < 45 ? Math.min(1, (45 - p.warmth) / 36) : 0;

    if (envTemp < 3.0) {
      p.breathTimer -= dt;
      if (p.breathTimer <= 0) {
        p.breathTimer = 2.4 + this._rng() * 1.1;
        if (p.shiverAmount > 0.25) this.audio.playShiverBreath(p.shiverAmount);
        this.emitEvent("breath_puff", {
          x: p.x - Math.sin(p.yaw) * 0.36,
          y: p.y + p.eyeHeight - 0.14,
          z: p.z - Math.cos(p.yaw) * 0.36,
          vx: -Math.sin(p.yaw) * 0.45,
          vz: -Math.cos(p.yaw) * 0.45,
        });
      }
    }

    p.recoilPitch += (0 - p.recoilPitch) * Math.min(1, dt * 11);
    if (p.shovelCooldown > 0) p.shovelCooldown = Math.max(0, p.shovelCooldown - dt);
    if (p.malletCooldown > 0) p.malletCooldown = Math.max(0, p.malletCooldown - dt);
    if (p.sipCooldown > 0) p.sipCooldown = Math.max(0, p.sipCooldown - dt);
    if (this.world.chopCooldown > 0) this.world.chopCooldown = Math.max(0, this.world.chopCooldown - dt);
    if (p.shovelSwing > 0) p.shovelSwing = Math.max(0, p.shovelSwing - dt * 3.6);
    if (p.malletSwing > 0) p.malletSwing = Math.max(0, p.malletSwing - dt * 4.4);
  }

  _pushCircleOutAABB(x, z, r, minX, maxX, minZ, maxZ) {
    const out = this._pushOut;
    const cx = Math.max(minX, Math.min(maxX, x));
    const cz = Math.max(minZ, Math.min(maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) {
      out.x = x;
      out.z = z;
      return out;
    }
    const d = Math.sqrt(d2);
    if (d > 1e-5) {
      out.x = cx + (dx / d) * r;
      out.z = cz + (dz / d) * r;
      return out;
    }
    const penL = Math.abs(x - minX);
    const penR = Math.abs(maxX - x);
    const penB = Math.abs(z - minZ);
    const penF = Math.abs(maxZ - z);
    const m = Math.min(penL, penR, penB, penF);
    if (m === penL) { out.x = minX - r; out.z = z; }
    else if (m === penR) { out.x = maxX + r; out.z = z; }
    else if (m === penB) { out.x = x; out.z = minZ - r; }
    else { out.x = x; out.z = maxZ + r; }
    return out;
  }

  _resolveCollision(oldX, oldZ, nx, nz, dt = 1 / 60) {
    const pRad = 0.24;
    let x = nx;
    let z = nz;

    const maxR = CONFIG.world.clearingRadius - 0.6;
    const interiorBoxes = this._getInteriorBoxes();
    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const wt = 0.08;
    let doorPushed = false;

    // Smooth progressive doorway pushout strictly when door is CLOSING (doorTargetZip >= 0.5 -> NEVER fights player walking through an OPENING door!)
    if (
      this.tent.stage === "inflated" &&
      this.tent.doorTargetZip >= 0.5 &&
      this.tent.doorZip > 0.18 &&
      this.tent.doorZip < 0.62 &&
      Math.abs(x) < 0.56 &&
      Math.abs(z - hl) < wt + pRad
    ) {
      const sideSign = oldZ < hl ? -1 : 1;
      const targetZ = hl + sideSign * (wt + pRad);
      // Prevent sprinting further into the closing zipper slab while smoothly gliding clear before zip=0.62
      if (sideSign < 0 && z > oldZ) z = Math.min(z, oldZ);
      else if (sideSign > 0 && z < oldZ) z = Math.max(z, oldZ);
      const maxStep = Math.max(0.018, 6.4 * dt);
      const diff = targetZ - z;
      z += Math.sign(diff) * Math.min(Math.abs(diff), maxStep);
      doorPushed = true;
    }

    for (let iter = 0; iter < 6; iter++) {
      // 1. Exterior circle colliders
      for (const c of this.worldColliders) {
        if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
        if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
        if (c.condition === "world_shovel_only" && this.act === 1) continue;
        const dx = x - c.x;
        const dz = z - c.z;
        const minD = pRad + c.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD * minD) {
          if (d2 > 1e-6) {
            const d = Math.sqrt(d2);
            x = c.x + (dx / d) * minD;
            z = c.z + (dz / d) * minD;
          } else {
            x = c.x + minD;
          }
        }
      }

      // 1A. Clearing perimeter clamp AFTER exterior circle colliders (Game P2-4: no tree can ever push player outside maxR!)
      const rLoop = Math.hypot(x, z);
      if (rLoop > maxR) {
        x = (x / rLoop) * maxR;
        z = (z / rLoop) * maxR;
      }

      // 1B. Companion dog solid body collider (ACTIVE IN ALL STATES — lateral tie-breaker near closed door prevents Z-lock!)
      if (this.dog) {
        let ddx = x - this.dog.x;
        const ddz = z - this.dog.z;
        const minDogD = pRad + (this.dog.state === "entering" ? 0.12 : 0.16);
        const dd2 = ddx * ddx + ddz * ddz;
        if (dd2 < minDogD * minDogD) {
          if (
            this.tent.stage === "inflated" &&
            this.tent.doorZip >= 0.62 &&
            Math.abs(x) < 0.65 &&
            Math.abs(z - hl) < wt + pRad + 0.25 &&
            Math.abs(ddx) < 0.12
          ) {
            ddx = (x >= this.dog.x ? 1 : -1) * 0.26;
          }
          const nd2 = ddx * ddx + ddz * ddz;
          if (nd2 > 1e-6) {
            const dd = Math.sqrt(nd2);
            x = this.dog.x + (ddx / dd) * minDogD;
            z = this.dog.z + (ddz / dd) * minDogD;
          } else {
            x = this.dog.x + minDogD;
          }
        }
      }

      // 2. Unrolled tent footprint INSIDE loop so exterior props can NEVER push player onto pad!
      if (this.tent.stage === "unrolled") {
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, -hw, hw, -hl, hl));
      }

      if (this.tent.stage === "inflated") {
        // 3. Interior furniture boxes FIRST
        for (const [minX, maxX, minZ, maxZ] of interiorBoxes) {
          ({ x, z } = this._pushCircleOutAABB(x, z, pRad, minX, maxX, minZ, maxZ));
        }
        // 4. Solid tent perimeter walls LAST so walls ALWAYS win!
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, -hw - wt, -hw + wt, -hl, hl));
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, hw - wt, hw + wt, -hl, hl));
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, -hw, hw, -hl - wt, -hl + wt));
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, -hw, -0.56, hl - wt, hl + wt));
        ({ x, z } = this._pushCircleOutAABB(x, z, pRad, 0.56, hw, hl - wt, hl + wt));
        // Solid sealed storm door slab via AABB pushout + anti-tunnel side guard when zipper >= 0.62
        if (this.tent.doorZip >= 0.62) {
          const preZ = z;
          if (Math.abs(x) < 0.58 && ((oldZ < hl && z > hl - wt - pRad) || (oldZ >= hl && z < hl + wt + pRad))) {
            z = oldZ < hl ? hl - wt - pRad : hl + wt + pRad;
            doorPushed = true;
          }
          ({ x, z } = this._pushCircleOutAABB(x, z, pRad, -0.58, 0.58, hl - wt, hl + wt));
          if (Math.abs(z - preZ) > 1e-4) doorPushed = true;
        }
      }
    }

    this._colOut.x = x;
    this._colOut.z = z;
    this._colOut.doorPushed = doorPushed;
    return this._colOut;
  }

  /**
   * True 3D camera ray-to-snowfield intersection: places shovel aim ring strictly under the center reticle (zero-alloc!).
   */
  _computeShovelAimPoint() {
    const p = this.player;
    const out = this._aimOut;
    const cosP = Math.cos(p.pitch);
    const fx = -Math.sin(p.yaw) * cosP;
    const fy = Math.sin(p.pitch);
    const fz = -Math.cos(p.yaw) * cosP;
    const eyeY = p.y + p.eyeHeight;

    if (fy > -0.10) {
      out.x = p.x + fx * 1.8;
      out.z = p.z + fz * 1.8;
      out.y = this.snow.sampleHeight(out.x, out.z);
      out.valid = false;
      out.hasHit = false;
      out.reason = "Look down toward the pegged snow pad";
      return out;
    }

    // Raymarch exact camera look ray against deformable snow heightfield (reach 0.45m..3.45m)
    let hitT = null;
    let prevT = 0.45;
    for (let t = 0.45; t <= 3.45; t += 0.08) {
      const rx = p.x + fx * t;
      const ry = eyeY + fy * t;
      const rz = p.z + fz * t;
      const sh = this.snow.sampleHeight(rx, rz);
      if (ry <= sh) {
        // One binary bisection step for sub-2cm surface lock
        const midT = (prevT + t) * 0.5;
        const mry = eyeY + fy * midT;
        const msh = this.snow.sampleHeight(p.x + fx * midT, p.z + fz * midT);
        hitT = mry <= msh ? midT : t;
        break;
      }
      prevT = t;
    }

    if (hitT === null) {
      out.x = p.x + fx * 2.6;
      out.z = p.z + fz * 2.6;
      out.y = this.snow.sampleHeight(out.x, out.z);
      out.valid = false;
      out.hasHit = false;
      out.reason = "Step closer or look down at snow pad";
      return out;
    }

    const aimX = p.x + fx * hitT;
    const aimZ = p.z + fz * hitT;
    const aimY = this.snow.sampleHeight(aimX, aimZ);
    const pb = CONFIG.world.padBounds;
    const inPad = aimX >= pb.minX - 0.50 && aimX <= pb.maxX + 0.50 && aimZ >= pb.minZ - 0.50 && aimZ <= pb.maxZ + 0.50;
    const depth = this.snow.sampleSnowDepth(aimX, aimZ);
    let reason = "";
    const hasStamina = p.stamina >= 6;
    const hasSnow = depth > CONFIG.world.clearedTargetDepth + 0.02;
    if (!inPad) reason = "Aim inside the pegged snow pad";
    else if (!hasStamina) reason = "Catching breath...";
    else if (!hasSnow) reason = "Spot cleared — aim at deeper drift";
    out.x = aimX;
    out.y = aimY;
    out.z = aimZ;
    out.valid = inPad && hasStamina && hasSnow && !this.pad.cleared;
    out.hasHit = true;
    out.reason = reason;
    return out;
  }

  _segmentHitsAABB(x0, z0, x1, z1, minX, maxX, minZ, maxZ) {
    let tmin = 0.0;
    let tmax = 1.0;
    const dx = x1 - x0;
    if (Math.abs(dx) < 1e-6) {
      if (x0 < minX || x0 > maxX) return false;
    } else {
      let t1 = (minX - x0) / dx;
      let t2 = (maxX - x0) / dx;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
    const dz = z1 - z0;
    if (Math.abs(dz) < 1e-6) {
      if (z0 < minZ || z0 > maxZ) return false;
    } else {
      let t1 = (minZ - z0) / dz;
      let t2 = (maxZ - z0) / dz;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
    return tmin > 0.02 && tmin < 0.96;
  }

  _isGazeBlockedByTentWall(x0, z0, x1, z1, includeClosedDoor = true) {
    if (this.tent.stage !== "inflated") return false;
    const walls = includeClosedDoor && this.tent.doorZip > 0.50 ? this._gazeWallsClosed : this._gazeWallsOpen;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (this._segmentHitsAABB(x0, z0, x1, z1, w[0], w[1], w[2], w[3])) return true;
    }
    return false;
  }

  /**
   * Strict Tight 3D Gaze Cone Interactable Selector (minDot 0.86-0.92 + true 2D wall-segment occlusion -> ZERO off-screen/through-wall hijack!).
   */
  _selectBestInteractable() {
    const p = this.player;
    const cosP = Math.cos(p.pitch);
    const fx = -Math.sin(p.yaw) * cosP;
    const fy = Math.sin(p.pitch);
    const fz = -Math.cos(p.yaw) * cosP;
    const eyeY = p.y + p.eyeHeight;
    let hasBest = false;
    const best = this._bestCand;
    best.score = -1e9;

    const addCand = (id, x, y, z, maxDist, key, label, priorityBonus = 0, minDot = 0.88, passive = false, checkWall = true) => {
      const dx = x - p.x;
      const dy = y - eyeY;
      const dz = z - p.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > maxDist) return;
      const dist3 = Math.hypot(dx, dy, dz) || 1;
      // Strict tight 3D view-ray dot product — off-screen or peripheral props NEVER hijack [E]!
      const dot3 = (dx * fx + dy * fy + dz * fz) / dist3;
      if (dot3 < minDot) return;
      if (checkWall && this._isGazeBlockedByTentWall(p.x, p.z, x, z)) return;
      const score = (1 - horizDist / maxDist) * 0.36 + ((dot3 + 1) * 0.5) * 0.64 + priorityBonus;
      if (!hasBest || score > best.score) {
        hasBest = true;
        best.id = id;
        best.x = x;
        best.y = y;
        best.z = z;
        best.dist = horizDist;
        best.dot = dot3;
        best.score = score;
        best.key = key;
        best.label = label;
        best.passive = passive;
      }
    };

    if (this.act === 1) {
      if (this.pad.cleared || this.pad.clearance >= CONFIG.physics.padPassRatio) {
        // Above-snow gaze height matching grounded olive tent duffel (never underground beneath 0.44m snowpack!)
        const bagY = this.snow.sampleHeight(1.95, 2.85) + 0.20;
        addCand("unroll_tent", 1.95, bagY, 2.85, 2.80, "E", "Unroll 2-Room Tent on Cleared Pad", 0.30, 0.84);
      }
    } else if (this.act === 2) {
      if (this.tent.psi < CONFIG.physics.targetPsi) {
        const pumpLbl = `Pump Air-Beams (${this.tent.psi.toFixed(1)} / 7.0 PSI)`;
        // Allow pumping from BOTH the Boston valve AND the relocated front-right electric air pump (1.88, 3.16)!
        addCand("pump_valve", CONFIG.tent.valvePos.x, 0.30, CONFIG.tent.valvePos.z, 2.35, "HOLD E", pumpLbl, 0.28, 0.86);
        addCand("pump_valve", 1.88, 0.22, 3.16, 2.35, "HOLD E", pumpLbl, 0.26, 0.86);
      } else if (this.tent.stakesCount < 4) {
        for (let i = 0; i < CONFIG.tent.stakes.length; i++) {
          if (this.tent.stakesDriven[i]) continue;
          const st = CONFIG.tent.stakes[i];
          const hits = this.tent.stakeHits[i];
          const shortLbl = st.label.replace(" Guyline Stake", " Stake");
          const stakeY = this.snow.sampleHeight(st.x, st.z) + 0.16;
          const stakeDot = Math.hypot(st.x - p.x, st.z - p.z) < 1.35 ? 0.78 : 0.85;
          addCand(
            `stake_${i}`,
            st.x,
            stakeY,
            st.z,
            2.25,
            "E / SPACE / CLICK",
            `Hammer ${shortLbl} (${hits}/2 · ${this.tent.stakesCount}/4)`,
            0.26,
            stakeDot
          );
        }
      }
    }

    // Once tent is inflated, keep door & woodpile accessible, while gating stove ignition on Act 3 (4 stakes anchored!)
    if (this.tent.stage === "inflated") {
      if (p.insideTent) {
        if (this.act < 3) {
          addCand("stove_locked", CONFIG.tent.stovePos.x, 0.44, CONFIG.tent.stovePos.z, 1.45, "INFO", `Anchor 4 Corner Stakes First (${this.tent.stakesCount}/4)`, 0.06, 0.91, true);
        } else if (!this.stove.lit) {
          const hasLogs = p.carriedLogs > 0;
          const lbl = hasLogs
            ? `Load Birch (${p.carriedLogs}) & Ignite Stove`
            : "Gather Split Birch Firewood Outside";
          addCand("stove", CONFIG.tent.stovePos.x, 0.44, CONFIG.tent.stovePos.z, 1.55, hasLogs ? "E" : "INFO", lbl, 0.16, 0.91, !hasLogs);
        } else {
          const canAddLog = p.carriedLogs > 0 && this.stove.fuel < 95;
          const fuelLbl =
            this.stove.fuel >= 95
              ? `Stove Full (${Math.round(this.stove.fuel)}%) · Tune Damper`
              : p.carriedLogs > 0
                ? `Add Birch Log (${p.carriedLogs} left · ${Math.round(this.stove.fuel)}%)`
                : `Stove Lit (${Math.round(this.stove.fuel)}%) · Tune Damper`;
          addCand("stove", CONFIG.tent.stovePos.x, 0.44, CONFIG.tent.stovePos.z, 1.42, canAddLog ? "E / [ ]" : "[ ]", fuelLbl, 0.04, 0.92, !canAddLog);
        }

        if (this.act >= 4) {
          const needCanister = this.kitchen.gasFuel <= 2;
          if (needCanister && !this.kitchen.carriedCanister && this.kitchen.spareCanisters > 0) {
            addCand(
              "rack_canister",
              CONFIG.tent.rackPos.x,
              0.72,
              CONFIG.tent.rackPos.z,
              1.60,
              "E",
              `Grab Spare Isobutane Canister (${this.kitchen.spareCanisters} left)`,
              0.24,
              0.90
            );
          }
          if (!this.kitchen.burnerOn && !this.kitchen.ramenReady) {
            const kLbl = needCanister
              ? this.kitchen.carriedCanister
                ? "Swap Isobutane Canister & Ignite Burner"
                : this.kitchen.spareCanisters > 0
                  ? "Grab Spare Canister from Storage Rack"
                  : "Restock Isobutane from Exterior Gear Case"
              : "Ignite Gas Burner & Simmer Ramen";
            const kPassive = needCanister && !this.kitchen.carriedCanister;
            addCand("kitchen", CONFIG.tent.kitchenPos.x, 0.58, CONFIG.tent.kitchenPos.z, 1.45, kPassive ? "INFO" : "E", kLbl, 0.22, 0.92, kPassive);
          } else if (this.kitchen.burnerOn) {
            addCand(
              "kitchen",
              CONFIG.tent.kitchenPos.x,
              0.58,
              CONFIG.tent.kitchenPos.z,
              1.45,
              "COOK",
              `Simmering Ramen (${Math.round(this.kitchen.cookProgress)}%)`,
              0.14,
              0.92,
              true
            );
          } else if (this.kitchen.ramenReady && this.kitchen.sipsTaken < 1) {
            addCand("kitchen", CONFIG.tent.kitchenPos.x, 0.58, CONFIG.tent.kitchenPos.z, 1.45, "E", "Sip Hot Ramen & Warm Mug", 0.24, 0.92);
          } else if (this.kitchen.ramenReady && this.kitchen.sipsTaken < 3) {
            addCand("kitchen", CONFIG.tent.kitchenPos.x, 0.58, CONFIG.tent.kitchenPos.z, 1.30, "E", "Take Another Warm Sip", 0.02, 0.92);
          } else if (this.kitchen.ramenReady && this.kitchen.sipsTaken >= 3) {
            const kLbl = needCanister
              ? this.kitchen.carriedCanister
                ? "Swap Canister & Simmer Fresh Ramen"
                : this.kitchen.spareCanisters > 0
                  ? "Grab Spare Canister from Storage Rack"
                  : "Restock Isobutane from Exterior Gear Case"
              : "Simmer Fresh Pot of Ramen";
            const kPassive = needCanister && !this.kitchen.carriedCanister;
            addCand("kitchen", CONFIG.tent.kitchenPos.x, 0.58, CONFIG.tent.kitchenPos.z, 1.35, kPassive ? "INFO" : "E", kLbl, 0.04, 0.92, kPassive);
          }
        }

        if (this.dog.state === "cozy_inside") {
          addCand("dog_pet", this.dog.x, 0.30, this.dog.z, 1.50, "E", "Pet Pup", 0.12, 0.91);
        }

        if (this.sanctuaryComplete) {
          for (const [cid, cpos] of [["rest_cot", CONFIG.tent.cotLeftPos], ["rest_cot", CONFIG.tent.cotRightPos]]) {
            addCand(cid, cpos.x, 0.42, cpos.z, 1.55, "E", "Rest on Expedition Cot", 0.10, 0.91);
          }
        }
      }

      // True ray-occluded frontal doorway line-of-sight with zero 4cm deadband (Game P2-1!)
      const dp = CONFIG.tent.doorPos;
      const hwD = CONFIG.tent.halfW;
      const hlD = CONFIG.tent.halfL;
      const doorBlockedByWall =
        this._segmentHitsAABB(p.x, p.z, dp.x, dp.z, -hwD, -0.58, hlD - 0.04, hlD + 0.04) ||
        this._segmentHitsAABB(p.x, p.z, dp.x, dp.z, 0.58, hwD, hlD - 0.04, hlD + 0.04) ||
        this._segmentHitsAABB(p.x, p.z, dp.x, dp.z, -hwD - 0.04, -hwD + 0.04, -hlD, hlD) ||
        this._segmentHitsAABB(p.x, p.z, dp.x, dp.z, hwD - 0.04, hwD + 0.04, -hlD, hlD);
      const canSeeDoor = (p.insideTent || p.z >= hlD - 0.05) && !doorBlockedByWall;
      if (canSeeDoor) {
        if (this.dog.state === "peeking_window") {
          addCand(
            "dog_welcome",
            CONFIG.tent.doorPos.x,
            0.95,
            CONFIG.tent.doorPos.z,
            1.95,
            "E",
            this.tent.doorZip > 0.3
              ? "Unzip Door & Welcome Pup Inside"
              : "Call Sweatered Pup to the Hearth",
            0.34,
            0.86,
            false,
            false
          );
        }

        const closing = this.tent.doorTargetZip < 0.5;
        const sealUrgent =
          (this.act === 3 && this.stove.lit && closing) ||
          (this.act === 4 && this.dog.state === "cozy_inside" && closing && !this.sanctuaryComplete);
        addCand(
          "door",
          CONFIG.tent.doorPos.x,
          0.95,
          CONFIG.tent.doorPos.z,
          1.60,
          "E",
          sealUrgent ? "Zip Door Tight to Seal Sanctuary" : closing ? "Zip Shut TPU Storm Door" : "Unzip TPU Storm Door",
          sealUrgent ? 0.34 : 0.10,
          0.86,
          false,
          false
        );
      }
    }

    // Exterior firewood pile is always accessible outdoors (Acts 1–4 & Free Roam so players can stock up early!)
    if (!p.insideTent) {
      const isEmptyStack = this.world.woodpileLogs <= 0;
      const isFullHands = !isEmptyStack && p.carriedLogs >= 5;
      const stackLbl = isEmptyStack
        ? `Split Fresh Birch Rounds (${this.world.splitProgress}/3)`
        : isFullHands
          ? "Hands Full (5/5 Birch Logs)"
          : `Gather Split Birch (${p.carriedLogs}/5 · Stack ${this.world.woodpileLogs})`;
      const woodY = this.snow.sampleHeight(CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z) + 0.25;
      addCand(
        "firewood_pile",
        CONFIG.tent.firewoodPos.x,
        woodY,
        CONFIG.tent.firewoodPos.z,
        2.15,
        isFullHands ? "INFO" : "E",
        stackLbl,
        0.16,
        0.88,
        isFullHands
      );
      // Free Roam infinite-sustainability isobutane restock from West Exterior Expedition Gear Case (-2.74, 1.38) (Game P2-4!)
      if (this.act >= 4 && this.kitchen.spareCanisters <= 0 && !this.kitchen.carriedCanister) {
        const caseY = this.snow.sampleHeight(-2.74, 1.38) + 0.24;
        addCand(
          "pelican_canister",
          -2.74,
          caseY,
          1.38,
          2.10,
          "E",
          "Restock Isobutane Canisters from Gear Case",
          0.18,
          0.86
        );
      }
    }

    return hasBest ? best : null;
  }

  _stepInteractions(dt, input, consumed = this._consumed) {
    const p = this.player;
    this.tent.isPumping = false;

    // Proximity-gated damper tuning (strictly arm's reach <1.50m beside WOOD&BURN stove — NEVER from Room 2!)
    if (this.stove.damperTickCd > 0) this.stove.damperTickCd -= dt;
    if (this.stove.damperReachToastCd > 0) this.stove.damperReachToastCd -= dt;
    const distStove = Math.hypot(p.x - CONFIG.tent.stovePos.x, p.z - CONFIG.tent.stovePos.z);
    if (this.stove.lit && p.insideTent && distStove < 1.50) {
      let movedDamper = false;
      if (input.damperUp && this.stove.damper < 1.0) {
        this.stove.damper = Math.min(1.0, this.stove.damper + 0.55 * dt);
        movedDamper = true;
      }
      if (input.damperDown && this.stove.damper > 0.15) {
        this.stove.damper = Math.max(0.15, this.stove.damper - 0.55 * dt);
        movedDamper = true;
      }
      if (movedDamper && this.stove.damperTickCd <= 0) {
        this.stove.damperTickCd = 0.16;
        this.audio.playDamperClink(this, CONFIG.tent.stovePos.x, CONFIG.tent.stovePos.z, "stove");
      }
    } else if (this.stove.lit && (input.damperUp || input.damperDown) && this.stove.damperReachToastCd <= 0) {
      this.stove.damperReachToastCd = 2.6;
      this.pushToast("Step beside the WOOD&BURN stove to adjust the draft damper [ / ].", 2.4);
    }

    if (this.act === 1) {
      const aim = this._computeShovelAimPoint();
      p.shovelAim = aim;
      if ((input.shovel || input.spacePressed || input.primaryClick) && p.shovelCooldown <= 0 && p.stamina >= 6 && aim.valid) {
        consumed.click = true;
        consumed.space = true;
        const coldDelay = p.warmth < 35 ? 0.44 : 0.30;
        p.shovelCooldown = coldDelay;
        p.shovelSwing = 1.0;
        p.recoilPitch = this.reduceMotion ? 0.0 : -0.055;
        p.stamina = Math.max(0, p.stamina - 5.6);
        // Subtle realistic exertion warmth (+0.10 -> slows chill slightly, NEVER out-heals an alpine blizzard!)
        p.warmth = Math.min(CONFIG.player.maxWarmth, p.warmth + 0.10);

        const rightX = Math.cos(p.yaw);
        const rightZ = -Math.sin(p.yaw);
        const outLen = Math.hypot(aim.x, aim.z) || 1;
        let tx = rightX * 0.65 + (aim.x / outLen) * 0.35;
        let tz = rightZ * 0.65 + (aim.z / outLen) * 0.35;
        const tLen = Math.hypot(tx, tz) || 1;
        tx /= tLen;
        tz /= tLen;

        const { volume, berm } = this.snow.carveShovel(aim.x, aim.z, tx, tz, 1.12, 0.39);
        this.pad.scoopsCount++;
        this.pad.totalSnowCarved += volume;
        this._syncPadClearance();
        // Exact ballistic arc matched 1:1 to real berm landing distance & audio thud delay (ZERO short landing!)
        const vy = 3.15;
        const flightTime = (2 * vy) / 9.8; // ~0.64s
        const vHoriz = Math.min(7.8, Math.max(1.8, berm.dist / flightTime));
        this.audio.playShovelDig(this, aim.x, aim.z, berm.bx, berm.bz, flightTime);
        this.emitEvent("snow_fling", {
          x: aim.x,
          y: this.snow.sampleHeight(aim.x, aim.z) + 0.12,
          z: aim.z,
          vx: berm.dirX * vHoriz,
          vy,
          vz: berm.dirZ * vHoriz,
        });
        if (Math.hypot(this.dog.x - aim.x, this.dog.z - aim.z) < 2.6) {
          this.dog.hopOffset = 0.22;
        }
      } else if (!aim.valid && !this.pad.cleared && p.shovelCooldown <= 0 && (input.primaryClick || input.spacePressed)) {
        // Tactile feedback when clicking cleared or out-of-bounds snow (suppressed once pad is cleared — Game P2-2!)
        consumed.click = true;
        consumed.space = true;
        p.shovelCooldown = 0.24;
        this.emitEvent("shovel_miss", { x: aim.x, z: aim.z });
        if (typeof this.audio.playShovelMiss === "function") {
          this.audio.playShovelMiss(this, aim.x, aim.z);
        }
      }
    } else {
      p.shovelAim.valid = false;
      p.shovelAim.hasHit = false;
    }

    const best = this._selectBestInteractable();
    this.activeTarget = best;

    const hint = this._hintOut;
    if (this.act === 1 && !best && !this.pad.cleared) {
      if (p.shovelAim.valid) {
        hint.key = "SPACE / CLICK";
        hint.label = `Shovel Snow Pad (${Math.round(this.pad.clearance * 100)}%)`;
        hint.passive = false;
      } else {
        hint.key = "AIM";
        hint.label = p.shovelAim.reason || "Aim inside the pegged snow pad";
        hint.passive = true;
      }
      this.interactionHint = hint;
      return;
    }

    if (best) {
      hint.key = best.key;
      hint.label = best.label;
      hint.passive = Boolean(best.passive);
      this.interactionHint = hint;
    } else {
      this.interactionHint = null;
      return;
    }

    if (best.id === "unroll_tent" && input.interactPressed) {
      consumed.interact = true;
      this.snow.flattenPadForTent();
      if (Math.abs(p.x) < CONFIG.tent.halfW + 0.55 && Math.abs(p.z) < CONFIG.tent.halfL + 0.55) {
        p.x = 1.25;
        p.z = 3.36;
      }
      this.tent.stage = "unrolled";
      this.tent.pumpConnected = true;
      // Immediately resolve newly spawned front-right air pump (1.88, 3.16), unrolled tent, dog & ground height so player NEVER overlaps!
      const resolved = this._resolveCollision(p.x, p.z, p.x, p.z, CONFIG.physics.fixedDt);
      p.x = p.prevX = resolved.x;
      p.z = p.prevZ = resolved.z;
      p.y = p.prevY = this.snow.sampleHeight(p.x, p.z);
      this.act = 2;
      this.audio.playCanvasUnroll(this, 0, 0);
      this.pushToast("Tent unrolled! Hold [E] at the Boston valve to inflate air-beams to 7.0 PSI.", 3.8);
      return;
    }

    if (best.id === "pump_valve" && input.interactHeld) {
      consumed.interact = true;
      this.tent.isPumping = true;
      this.tent.psi = Math.min(CONFIG.physics.targetPsi, this.tent.psi + 2.25 * dt);
      this.tent.inflationFrac = this.tent.psi / CONFIG.physics.targetPsi;
      if (this.tent.psi >= CONFIG.physics.targetPsi) {
        this.tent.stage = "inflated";
        this.tent.inflationFrac = 1.0;
        this.audio.playValveHiss(this, CONFIG.tent.valvePos.x, CONFIG.tent.valvePos.z);
        this.pushToast("Air-beams locked at 7.0 PSI! Hammer each corner stake twice [E].", 4.0);
      }
      return;
    }

    if (best.id.startsWith("stake_") && (input.interactPressed || input.primaryClick || input.spacePressed || input.shovel) && p.malletCooldown <= 0) {
      consumed.interact = true;
      consumed.click = true;
      consumed.space = true;
      if (p.stamina < 4.0) {
        this.pushToast("Too winded to swing the mallet — catch your breath for a moment.", 2.2);
        return;
      }
      const idx = parseInt(best.id.split("_")[1], 10);
      const st = CONFIG.tent.stakes[idx];
      p.malletCooldown = 0.28;
      p.stamina = Math.max(0, p.stamina - 4.0);
      this.tent.stakeHits[idx]++;
      p.malletSwing = 1.0;
      p.recoilPitch = this.reduceMotion ? 0.0 : -0.04;
      p.warmth = Math.min(CONFIG.player.maxWarmth, p.warmth + 0.10);
      this.audio.playStakeHammer(this, st.x, st.z);
      this.emitEvent("stake_ice", { x: st.x, y: this.snow.sampleHeight(st.x, st.z) + 0.14, z: st.z });
      if (this.tent.stakeHits[idx] >= 2) {
        this.tent.stakesDriven[idx] = true;
        this.tent.stakesCount = this.tent.stakesDriven.filter(Boolean).length;
        if (this.tent.stakesCount === 4) {
          this.act = 3;
          this.pushToast("Shelter anchored! Step inside through the TPU door to ignite the WOOD&BURN stove [E].", 4.0);
        }
      }
      return;
    }

    if (best.id === "stove_locked" && input.interactPressed) {
      consumed.interact = true;
      this.pushToast(`Drive all 4 corner snow stakes first (${this.tent.stakesCount}/4 anchored).`, 3.0);
      return;
    }

    if (best.id === "stove" && input.interactPressed) {
      consumed.interact = true;
      if (!this.stove.lit) {
        if (p.carriedLogs < 1) {
          this.pushToast("Out of birch logs! Gather dry firewood from the exterior stack first.", 3.2);
          return;
        }
        this.stove.lit = true;
        this.tent.pumpConnected = false;
        this.stove.fuel = 34;
        this.stove.lowFuelWarned = false;
        this.stove.logsLoaded = 1;
        p.carriedLogs = Math.max(0, p.carriedLogs - 1);
        this.stove.fireIntensity = 0.72;
        this.stove.tempC = Math.max(this.stove.tempC, 165);
        p.recoilPitch = this.reduceMotion ? 0.0 : 0.025;
        this.audio.playIgnitionWhoosh(this, CONFIG.tent.stovePos.x, CONFIG.tent.stovePos.z, "stove");
        this.pushToast(
          this.tent.doorZip >= 0.85
            ? "WOOD&BURN stove relit — warm glow rebuilding inside the sealed tent."
            : "WOOD&BURN stove roaring! Zip shut the TPU storm door [E] to seal in the heat.",
          4.2
        );
      } else if (this.stove.fuel >= 95) {
        this.pushToast(`Firebox already full (${Math.round(this.stove.fuel)}%) — save your split birch for later.`, 2.4);
      } else if (p.carriedLogs > 0) {
        p.carriedLogs--;
        this.stove.fuel = Math.min(100, this.stove.fuel + 36);
        this.stove.logsLoaded++;
        this.audio.playWoodGather(this, CONFIG.tent.stovePos.x, CONFIG.tent.stovePos.z, true);
        this.pushToast(`Added split birch log (${p.carriedLogs} left · Fuel ${Math.round(this.stove.fuel)}%).`, 2.4);
      } else {
        this.pushToast("No logs in hand — gather split birch from the exterior woodpile.", 2.6);
      }
      return;
    }

    if (best.id === "firewood_pile" && input.interactPressed) {
      if (this.world.woodpileLogs <= 0 && this.world.chopCooldown > 0) return;
      consumed.interact = true;
      if (this.world.woodpileLogs <= 0) {
        if (p.stamina < 8) {
          this.pushToast("Too winded to split fresh birch rounds — catch your breath first.", 2.4);
          return;
        }
        this.world.chopCooldown = 0.45;
        p.stamina = Math.max(0, p.stamina - 8);
        p.recoilPitch = this.reduceMotion ? 0.0 : -0.048;
        this.world.splitProgress++;
        this.emitEvent("wood_chips", {
          x: CONFIG.tent.firewoodPos.x,
          y: this.snow.sampleHeight(CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z) + 0.24,
          z: CONFIG.tent.firewoodPos.z,
        });
        if (typeof this.audio.playWoodChop === "function") {
          this.audio.playWoodChop(this, CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z);
        } else {
          this.audio.playWoodGather(this, CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z, false);
        }
        if (this.world.splitProgress >= 3) {
          this.world.splitProgress = 0;
          this.world.woodpileLogs = 14;
          this.pushToast("Split fresh dry birch rounds — exterior woodpile restocked (14 logs).", 2.6);
        } else {
          this.pushToast(`Splitting birch rounds (${this.world.splitProgress}/3 chops)...`, 1.8);
        }
      } else if (p.carriedLogs < 5) {
        const take = Math.min(3, 5 - p.carriedLogs, this.world.woodpileLogs);
        p.carriedLogs += take;
        this.world.woodpileLogs -= take;
        this.audio.playWoodGather(this, CONFIG.tent.firewoodPos.x, CONFIG.tent.firewoodPos.z, false);
        this.pushToast(`Gathered ${take} split birch logs (${p.carriedLogs}/5 · Stack ${this.world.woodpileLogs} left).`, 2.4);
      } else {
        this.pushToast("Hands full (5/5 birch logs).", 2.0);
      }
      return;
    }

    if (best.id === "pelican_canister" && input.interactPressed) {
      consumed.interact = true;
      this.kitchen.spareCanisters = 2;
      this.kitchen.carriedCanister = true;
      this.audio.playDamperClink(this, -2.74, 1.38, "rack");
      this.pushToast("Restocked fresh isobutane canisters from the exterior gear case.", 3.2);
      return;
    }

    if (best.id === "rack_canister" && input.interactPressed) {
      consumed.interact = true;
      if (this.kitchen.spareCanisters > 0 && !this.kitchen.carriedCanister) {
        this.kitchen.spareCanisters--;
        this.kitchen.carriedCanister = true;
        this.audio.playDamperClink(this, CONFIG.tent.rackPos.x, CONFIG.tent.rackPos.z, "rack");
        this.pushToast(`Grabbed spare isobutane canister (${this.kitchen.spareCanisters} left on rack) — swap at IGT table [E].`, 3.2);
      }
      return;
    }

    if (best.id === "kitchen" && input.interactPressed) {
      if (this.kitchen.ramenReady && this.kitchen.sipsTaken < 3 && p.sipCooldown > 0) return;
      consumed.interact = true;
      if (!this.kitchen.burnerOn && !this.kitchen.ramenReady) {
        if (this.kitchen.gasFuel <= 2) {
          if (!this.kitchen.carriedCanister) {
            this.pushToast(
              this.kitchen.spareCanisters > 0
                ? "Isobutane empty! Grab a spare canister from the Room 1 storage rack [E]."
                : "No spare isobutane canisters remaining on the expedition rack.",
              3.2
            );
            return;
          }
          this.kitchen.carriedCanister = false;
          this.kitchen.gasFuel = 100;
          this.pushToast("Swapped fresh isobutane canister — IGT gas burner lit!", 3.0);
        } else {
          this.pushToast("IGT gas burner lit — ramen simmering on the stainless grate.", 3.2);
        }
        this.kitchen.burnerOn = true;
        this.audio.playIgnitionWhoosh(this, CONFIG.tent.kitchenPos.x, CONFIG.tent.kitchenPos.z, "kitchen");
      } else if (this.kitchen.ramenReady && this.kitchen.sipsTaken < 3) {
        p.sipCooldown = 1.2;
        this.kitchen.sipsTaken++;
        this.kitchen.totalSipsTaken++;
        p.warmthBuffTimer = Math.min(40.0, p.warmthBuffTimer + 22.0);
        p.comfort = 100;
        this.audio.playWarmSip();
        this.pushToast("Steaming ramen & hot titanium mug — soothing warmth & cold resistance active.", 3.0);
      } else if (this.kitchen.ramenReady && this.kitchen.sipsTaken >= 3) {
        if (this.kitchen.gasFuel <= 2) {
          if (!this.kitchen.carriedCanister) {
            this.pushToast(
              this.kitchen.spareCanisters > 0
                ? "Isobutane empty! Grab a spare canister from the Room 1 storage rack [E]."
                : "No spare isobutane canisters remaining on the expedition rack.",
              3.2
            );
            return;
          }
          this.kitchen.carriedCanister = false;
          this.kitchen.gasFuel = 100;
        }
        this.kitchen.ramenReady = false;
        this.kitchen.cookProgress = 0;
        this.kitchen.sipsTaken = 0;
        this.kitchen.burnerOn = true;
        this.audio.playIgnitionWhoosh(this, CONFIG.tent.kitchenPos.x, CONFIG.tent.kitchenPos.z, "kitchen");
        this.pushToast("Fresh pot of alpine ramen simmering on the IGT burner.", 3.0);
      }
      return;
    }

    if (best.id === "dog_welcome" && input.interactPressed) {
      consumed.interact = true;
      const wasClosed = this.tent.doorZip > 0.25 || this.tent.doorTargetZip > 0.25;
      this.tent.doorTargetZip = 0.0;
      if (wasClosed) this.audio.playZipper(this, false);
      this.dog.state = "entering";
      this.dog.stuckTimer = 0;
      this.dog.stuckNotified = false;
      this.dog.navWaypoints = [
        { x: 2.32, z: 1.56 },
        { x: 2.32, z: 2.98 },
        { x: 0.0, z: 2.98 },
        { x: 0.0, z: 1.82 },
        { x: 0.14, z: 0.55 },
        { x: 0.22, z: -0.14 },
        { x: CONFIG.tent.dogInsideRugPos.x, z: CONFIG.tent.dogInsideRugPos.z },
      ];
      this.audio.playDogYip(this, true, true);
      this.pushToast("Your pup bounds through the doorway down the central aisle to the hearth!", 3.6);
      return;
    }

    if (best.id === "dog_pet" && input.interactPressed) {
      consumed.interact = true;
      this.dog.petsCount++;
      this.dog.hopOffset = 0.14;
      p.comfort = 100;
      this.audio.playDogYip(this, true, false);
      this.pushToast("Good pup! Curled up happily in the warm hearth glow.", 2.4);
      return;
    }

    if (best.id === "rest_cot" && input.interactPressed) {
      consumed.interact = true;
      this.expeditionSummaryOpen = true;
      this.audio.playSanctuaryChord();
      return;
    }

    if (best.id === "door" && input.interactPressed) {
      consumed.interact = true;
      const closing = this.tent.doorTargetZip < 0.5;
      this.tent.doorTargetZip = closing ? 1.0 : 0.0;
      this.audio.playZipper(this, closing);
      this.pushToast(closing ? "TPU storm door zipped tight — blizzard muffled outside." : "TPU storm door unzipped.", 2.4);
    }
  }

  _stepTentAndThermal(dt) {
    const t = this.tent;
    const s = this.stove;
    t.doorZip += (t.doorTargetZip - t.doorZip) * Math.min(1, dt * 5.0);

    const stability = t.inflationFrac * 0.55 + (t.stakesCount / 4) * 0.45;
    t.windFlutter = this.weather.windStrength * (1.28 - 0.88 * stability);

    if (s.lit) {
      const wasSmoke = s.smokeWarning;
      const wasOverfire = s.overfire;
      const overfireMult = s.damper > 0.90 ? 1.40 : 1.0;
      const burnRate = (0.26 + 1.12 * s.damper) * overfireMult * dt;
      s.fuel = Math.max(0, s.fuel - burnRate);
      s.smokeWarning = s.damper < 0.22 && s.fuel > 6;
      s.overfire = s.damper > 0.90 && s.fuel > 12;
      if (s.overfire) {
        s.overheat = Math.min(100, s.overheat + 12.0 * dt);
      } else {
        s.overheat = Math.max(0, s.overheat - 8.0 * dt);
      }
      if (!wasSmoke && s.smokeWarning) {
        this.pushToast("Damper choked (<22%) — pungent woodsmoke seeping in! Open damper with ].", 3.6);
      } else if (!wasOverfire && s.overfire) {
        this.pushToast("Overfire (>90% draft)! Chimney glowing hot & burning birch 40% faster — throttle with [.", 3.6);
      } else if (s.overheat >= 80 && !s.overheatWarned) {
        s.overheatWarned = true;
        this.pushToast("Flue pipe overheating! Pull damper back with [ before soot flares.", 3.6);
      } else if (s.overheat < 55) {
        s.overheatWarned = false;
      }
      if (s.overheat >= 98) {
        // Emergency thermal draft relief: chimney flare vents excess heat, plays metallic flue pop & kicks damper down
        s.overheat = 72;
        s.damper = 0.72;
        s.fuel = Math.max(0, s.fuel - 5.0);
        if (typeof this.audio.playFluePop === "function") {
          this.audio.playFluePop(this, CONFIG.tent.stovePos.x, CONFIG.tent.stovePos.z);
        }
        this.emitEvent("smoke_haze", { x: CONFIG.tent.stovePos.x, y: 0.72, z: CONFIG.tent.stovePos.z });
        this.pushToast("Flue overpressure pop! Dampened draft back to 72% — keep damper under 90%.", 3.6);
      }
      if (s.fuel < 18 && s.fuel > 0.5 && !s.lowFuelWarned) {
        s.lowFuelWarned = true;
        this.pushToast("Stove fuel low (<18%) — stoke with split birch or gather logs outside.", 3.6);
      } else if (s.fuel >= 25) {
        s.lowFuelWarned = false;
      }
      if (s.fuel <= 0.1) {
        s.lit = false;
        s.fireIntensity = 0;
        s.emberGlow = Math.max(s.emberGlow, 0.55); // Residual glowing ash coal bed cools slowly!
        s.smokeWarning = false;
        s.overfire = false;
        this.pushToast("The WOOD&BURN fire burned down to glowing embers — add birch logs to relight.", 3.6);
      } else if (s.fuel <= 12) {
        // Authentic glowing coal-bed phase before burnout!
        const coalFrac = s.fuel / 12;
        s.emberGlow = 0.45 + 0.55 * coalFrac;
        const targetFire = (0.20 + 0.50 * s.damper) * coalFrac;
        s.fireIntensity += (targetFire - s.fireIntensity) * Math.min(1, dt * 2.2);
      } else {
        s.emberGlow = Math.min(1.0, s.emberGlow + dt * 0.45);
        const targetFire = Math.min(1.0, 0.28 + 0.72 * s.damper);
        s.fireIntensity += (targetFire - s.fireIntensity) * Math.min(1, dt * 2.2);
      }
    } else {
      s.fireIntensity = Math.max(0, s.fireIntensity - dt * 0.45);
      s.emberGlow = Math.max(0, s.emberGlow - dt * 0.04); // ~14s warm coal glow after burnout
      s.smokeWarning = false;
      s.overfire = false;
      s.overheat = Math.max(0, s.overheat - 10.0 * dt);
      if (s.overheat < 55) s.overheatWarned = false;
    }

    // TRUE COUPLED Bidirectional Two-Node Thermal Mass Model (Node 1 Stove/Coals <-> Node 2 Tent Air <-> Wind/Snow/Door)
    // Algebra verified (ambient=-18.5°C, wind=0.65, snow=0.40 -> uaWall=0.373):
    //   Default damper=0.68 -> stove~279°C -> T_eq = +19.8°C (cleanly reaches +16°C without damper stall!)
    //   High damper=1.00    -> stove~345°C -> T_eq = +28.8°C (fast warm-up + overfire burn!)
    //   Low damper=0.25     -> stove~161°C -> T_eq = +4.9°C  (choked slow burn, frost returns!)
    //   Open door (zip=0)   -> uaDoor=1.15 -> T_eq = -7.8°C  (honest brutal freezing draft!)
    //   Burnout inertia     -> flueLoss=0.09 -> stove cools over ~22-28s with glowing coal bed!
    const uaStove = 0.058;
    const uaWall = 0.34 + 0.075 * this.weather.windStrength - 0.04 * t.roofSnowLoad;
    const uaDoor = (1 - t.doorZip) * (0.95 + 0.42 * this.weather.windStrength);

    const qStoveToAir = (s.tempC - t.interiorTempC) * uaStove;
    const effectiveBurn = Math.max(s.fireIntensity, s.emberGlow * 0.16);
    const stoveCombustion = effectiveBurn * (CONFIG.physics.stoveMaxTempC - this.weather.ambientTempC) * 0.135;
    const stoveFlueLoss = (s.tempC - this.weather.ambientTempC) * 0.110;
    s.tempC += (stoveCombustion - stoveFlueLoss - qStoveToAir * 0.25) * dt;
    s.tempC = Math.max(this.weather.ambientTempC, Math.min(348, s.tempC));

    if (t.stage === "inflated") {
      const qBurner = this.kitchen.burnerOn ? 1.4 : 0.0;
      const qOut = (t.interiorTempC - this.weather.ambientTempC) * (uaWall + uaDoor);
      const thermalInertia = 2.4;
      t.interiorTempC += ((qStoveToAir + qBurner - qOut) / thermalInertia) * dt;
      t.interiorTempC = Math.max(this.weather.ambientTempC, t.interiorTempC);
      if (t.interiorTempC > this.peakInteriorTempC) this.peakInteriorTempC = t.interiorTempC;

      const targetFrost =
        t.interiorTempC <= 4.0
          ? 0.96
          : Math.max(0.22, 0.96 - ((t.interiorTempC - 4.0) / 18.0) * 0.74);
      const meltSpeed = targetFrost < t.windowFrost ? 1.15 : 0.45;
      t.windowFrost += (targetFrost - t.windowFrost) * Math.min(1, dt * meltSpeed);

      const meltRate = s.tempC > 120 ? 0.042 * s.fireIntensity : 0;
      t.roofSnowLoad = Math.max(0.08, Math.min(1.0, t.roofSnowLoad + (0.004 * this.weather.windStrength - meltRate) * dt));
    } else {
      // Keep pre-inflation tent air temp cleanly synced with live ambient blizzard temperature (Game P2)
      t.interiorTempC = this.weather.ambientTempC;
    }

    if (this.kitchen.burnerOn && !this.kitchen.ramenReady) {
      const cookRate = this.sanctuaryComplete ? 10.0 : 18.5;
      this.kitchen.gasFuel = Math.max(0, this.kitchen.gasFuel - (this.sanctuaryComplete ? 2.6 : 4.2) * dt);
      if (this.kitchen.gasFuel <= 0.05) {
        this.kitchen.burnerOn = false;
        this.pushToast(
          this.kitchen.spareCanisters > 0
            ? "Isobutane canister empty — grab a spare canister from the storage rack [E]."
            : "Isobutane canister empty — no spare canisters remaining.",
          3.4
        );
      } else {
        this.kitchen.cookProgress = Math.min(100, this.kitchen.cookProgress + cookRate * dt);
        if (this.kitchen.cookProgress >= 100) {
          this.kitchen.ramenReady = true;
          this.kitchen.burnerOn = false;
          if (typeof this.audio.playRamenReady === "function") {
            this.audio.playRamenReady(this);
          }
          this.pushToast("Steaming ramen ready! Look at the IGT table and press [E].", 3.4);
        }
      }
    }
  }

  _buildExteriorRoute(sx, sz, tx, tz) {
    // Explicit 4-quadrant perimeter router around tent + woodpile + relocated shovel (-2.12, 3.22) + air pump (0.74, 3.26):
    // NEVER cuts a straight chord across the tent from rear (-0.5, -2.80) or side flanks!
    const polyLen = (arr) => {
      let sum = 0;
      let cx = sx;
      let cz = sz;
      for (const pt of arr) {
        sum += Math.hypot(pt.x - cx, pt.z - cz);
        cx = pt.x;
        cz = pt.z;
      }
      return sum;
    };
    const goal = { x: tx, z: tz };
    const NW = { x: -3.35, z: -3.15 };
    const SW = { x: -3.35, z: 3.75 };
    const SE = { x: 2.60, z: 3.75 };
    const NE = { x: 3.65, z: -3.05 };
    const E_MID = { x: 3.65, z: 0.30 };

    // 1. East-Front (already on the right-window flank clear of the woodpile)
    if (sx >= 1.85 && sz >= -0.20) {
      return sx < 2.25 && sz < 0.70 ? [{ x: 2.40, z: 1.00 }, goal] : [goal];
    }
    // 2. East-Rear (south/rear of woodpile -> route wide east at x=3.65 past woodpile)
    if (sx >= 1.85 && sz < -0.20) {
      return [{ x: 3.65, z: Math.min(sz, -1.95) }, E_MID, goal];
    }
    // 3. Rear of tent (sz <= -2.45, sx < 1.85): CW along back wall -> NE -> E_MID vs CCW -> NW -> SW -> SE
    if (sz <= -2.45) {
      const safeRearZ = Math.min(sz, -3.15);
      const routeBack = [{ x: Math.max(sx, -3.20), z: safeRearZ }, NE, E_MID, goal];
      const routeFront = [NW, SW, SE, goal];
      return polyLen(routeBack) <= polyLen(routeFront) ? routeBack : routeFront;
    }
    // 4. Front of tent (sz >= 2.45, sx < 1.85): stay on z >= 3.75 clearing relocated shovel (-2.12, 3.22) & pump (0.74, 3.26)
    if (sz >= 2.45) {
      const safeFrontZ = Math.max(sz, 3.75);
      const routeFront = [{ x: sx, z: safeFrontZ }, SE, goal];
      const routeBack = [SW, NW, NE, E_MID, goal];
      return polyLen(routeFront) <= polyLen(routeBack) ? routeFront : routeBack;
    }
    // 5. West flank (-2.45 < sz < 2.45, sx < 1.85): push cleanly west to x=-3.35 before wrapping front or back
    const safeWestX = Math.min(sx, -3.35);
    const routeFront = [{ x: safeWestX, z: Math.max(sz, 0.20) }, SW, SE, goal];
    const routeBack = [{ x: safeWestX, z: Math.min(sz, -0.20) }, NW, NE, E_MID, goal];
    return polyLen(routeFront) <= polyLen(routeBack) ? routeFront : routeBack;
  }

  _resolveDogClosedDoorConstraint(pushOut) {
    const d = this.dog;
    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const wt = 0.07;
    const dogRad = 0.23;
    const interiorBoxes = this._getInteriorBoxes();
    let nx = d.x;
    let nz = pushOut ? Math.max(d.z, hl + 0.30) : Math.min(d.z, hl - 0.30);

    const maxR = CONFIG.world.clearingRadius - 0.6;
    // 4-pass multi-constraint solver: simultaneous >=0.36m player separation + props/furniture + tent walls + sealed door! (Game P1-6!)
    for (let iter = 0; iter < 4; iter++) {
      let pdx = nx - this.player.x;
      let pdz = nz - this.player.z;
      const pd2 = pdx * pdx + pdz * pdz;
      if (pd2 < 0.365 * 0.365) {
        if (Math.abs(pdx) < 0.14) {
          pdx = (nx >= this.player.x ? 1 : -1) * 0.28;
        }
        // Keep separation strictly inside the valid half-space (exterior +Z if pushOut, interior -Z if !pushOut)
        if (pushOut && pdz < 0.08) pdz = Math.max(0.08, pdz);
        if (!pushOut && pdz > -0.08) pdz = Math.min(-0.08, pdz);
        const nd = Math.hypot(pdx, pdz) || 1;
        nx = this.player.x + (pdx / nd) * 0.365;
        nz = this.player.z + (pdz / nd) * 0.365;
      }
      if (pushOut) {
        for (const c of this.worldColliders) {
          if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
          if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
          if (c.condition === "world_shovel_only" && this.act === 1) continue;
          const cdx = nx - c.x;
          const cdz = nz - c.z;
          const minD = dogRad + c.r;
          const d2 = cdx * cdx + cdz * cdz;
          if (d2 < minD * minD) {
            const cd = Math.sqrt(d2) || 1;
            nx = c.x + (cdx / cd) * minD;
            nz = c.z + (cdz / cd) * minD;
          }
        }
        const rDog = Math.hypot(nx, nz);
        if (rDog > maxR) {
          nx = (nx / rDog) * maxR;
          nz = (nz / rDog) * maxR;
        }
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hl, hl));
        if (Math.abs(nx) < 0.58) nz = Math.max(nz, hl + 0.30);
        // If clamping Z to hl + 0.30 re-compressed player distance below 0.36m, shift tangentially along +/-X!
        const remDz = nz - this.player.z;
        const remDx = nx - this.player.x;
        if (remDx * remDx + remDz * remDz < 0.36 * 0.36) {
          const sideX = remDx >= 0 ? 1 : -1;
          const needDx = Math.sqrt(Math.max(0, 0.368 * 0.368 - remDz * remDz));
          nx = this.player.x + sideX * Math.max(needDx, 0.368);
        }
      } else {
        for (const [minX, maxX, minZ, maxZ] of interiorBoxes) {
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, minX, maxX, minZ, maxZ));
        }
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw - wt, -hw + wt, -hl, hl));
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, hw - wt, hw + wt, -hl, hl));
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hl - wt, -hl + wt));
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, -0.56, hl - wt, hl + wt));
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, 0.56, hw, hl - wt, hl + wt));
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -0.58, 0.58, hl - wt, hl + wt));
        if (Math.abs(nx) < 0.58) nz = Math.min(nz, hl - 0.30);
        const remDz = nz - this.player.z;
        const remDx = nx - this.player.x;
        if (remDx * remDx + remDz * remDz < 0.36 * 0.36) {
          const sideX = remDx >= 0 ? 1 : -1;
          const needDx = Math.sqrt(Math.max(0, 0.368 * 0.368 - remDz * remDz));
          nx = Math.max(-hw + wt + dogRad, Math.min(hw - wt - dogRad, this.player.x + sideX * Math.max(needDx, 0.368)));
        }
      }
    }
    d.x = nx;
    d.z = nz;
    d.y = pushOut ? this.snow.sampleHeight(d.x, d.z) : 0.042;
    d.speed = 0;
  }

  _stepDog(dt) {
    const d = this.dog;
    d.tailPhase += dt * (d.state === "cozy_inside" || d.state === "peeking_window" ? 11.5 : 6.4);
    if (d.hopOffset > 0) d.hopOffset = Math.max(0, d.hopOffset - dt * 1.4);

    if (d.state === "roaming") {
      d.roamAngle += dt * 0.34;
      const rad = this.tent.stage === "inflated" ? 4.35 : 4.55;
      const tx = Math.cos(d.roamAngle) * rad;
      const tz = Math.sin(d.roamAngle) * rad + 0.5;
      this._steerDogToward(tx, tz, 1.50, dt, true);
      d.rearUpFrac = Math.max(0, d.rearUpFrac - dt * 3.0);
      d.curlFrac = 0;

      // Sizzling ramen aroma draws the pup to the frosted right window!
      if (this.act >= 4 && (this.kitchen.burnerOn || this.kitchen.ramenReady)) {
        d.state = "approaching_window";
        d.stuckTimer = 0;
        d.navWaypoints = this._buildExteriorRoute(
          d.x,
          d.z,
          CONFIG.tent.dogWindowOutsidePos.x,
          CONFIG.tent.dogWindowOutsidePos.z
        );
      }
    } else if (d.state === "approaching_window") {
      if (d.navWaypoints.length > 0) {
        const wp = d.navWaypoints[0];
        const isLast = d.navWaypoints.length === 1;
        let targetX = wp.x;
        let targetZ = wp.z;
        if (isLast) {
          const dw = CONFIG.tent.dogWindowOutsidePos;
          const pDistToSill = Math.hypot(dw.x - this.player.x, d.sillTargetZ - this.player.z);
          if (pDistToSill < 0.54) {
            // Dynamically choose an unblocked spot along the right TPU window sill so standing outside NEVER soft-locks Act 4!
            const sillZs = [0.60, 1.08, 1.56];
            let bestZ = d.sillTargetZ;
            let bestD = pDistToSill;
            for (const sz of sillZs) {
              const distP = Math.hypot(dw.x - this.player.x, sz - this.player.z);
              if (distP > bestD + 0.08) {
                bestD = distP;
                bestZ = sz;
              }
            }
            d.sillTargetZ = bestZ;
          }
          targetX = dw.x;
          targetZ = d.sillTargetZ;
          wp.x = targetX;
          wp.z = targetZ;
          // If player stands squarely on the exact chosen sill spot, gently nudge player +X outward so pup reaches window!
          const toGoalP = Math.hypot(targetX - this.player.x, targetZ - this.player.z);
          if (toGoalP < 0.44 && Math.hypot(this.player.vx, this.player.vz) < 0.8) {
            const nudged = this._resolveCollision(this.player.x, this.player.z, this.player.x + Math.min(0.14, 1.2 * dt), this.player.z, dt);
            this.player.x = nudged.x;
            this.player.z = nudged.z;
          }
        }
        const prevX = d.x;
        const prevZ = d.z;
        const dist = this._steerDogToward(targetX, targetZ, 2.05, dt, true);
        const movedNow = Math.hypot(d.x - prevX, d.z - prevZ);
        if (movedNow < 0.05 * dt) d.stuckTimer += dt;
        else d.stuckTimer = Math.max(0, d.stuckTimer - dt * 2.0);
        if (dist < (isLast ? 0.06 : 0.24) || (isLast && d.stuckTimer > 1.8 && dist < 0.36)) {
          d.navWaypoints.shift();
          d.stuckTimer = 0;
        } else if (!isLast && d.stuckTimer > 1.8) {
          // Push an outward radial sidestep waypoint away from tent origin before rebuilding route -> NEVER stalls on any prop!
          const rLen = Math.hypot(d.x, d.z) || 1;
          const escWp = { x: d.x + (d.x / rLen) * 1.15, z: d.z + (d.z / rLen) * 1.15 };
          d.navWaypoints = [
            escWp,
            ...this._buildExteriorRoute(
              escWp.x,
              escWp.z,
              CONFIG.tent.dogWindowOutsidePos.x,
              d.sillTargetZ
            ),
          ];
          d.stuckTimer = 0;
        }
      } else {
        d.state = "peeking_window";
        d.speed = 0;
        d.stuckTimer = 0;
        // Stamp 3 grounded canine pawprints in the snow trailing right up to the peering pup's hind paws!
        const dw = CONFIG.tent.dogWindowOutsidePos;
        const sz = d.sillTargetZ ?? dw.z;
        this.snow.stampFootprint(dw.x + 0.14, sz + 0.08, 0.12, 0.06);
        this.snow.stampFootprint(dw.x + 0.34, sz + 0.24, 0.12, 0.06);
        this.snow.stampFootprint(dw.x + 0.56, sz + 0.42, 0.12, 0.06);
        this.audio.playDogYip(this, false, true);
        this.pushToast("Your sweatered pup is peeking through the frosted window! Unzip door [E] to welcome them.", 4.2);
      }
    } else if (d.state === "peeking_window") {
      // Collision-safe sill repositioning: drops rearUpFrac & steers via full collision solver if player approaches!
      const dw = CONFIG.tent.dogWindowOutsidePos;
      let tx = dw.x;
      // Restore centered hero window perch (1.08) cleanly once player steps >0.90m clear of the center sill! (Game P1)
      if (d.sillTargetZ !== undefined && Math.abs(d.sillTargetZ - dw.z) > 0.05) {
        if (Math.hypot(dw.x - this.player.x, dw.z - this.player.z) > 0.90) {
          d.sillTargetZ = dw.z;
        }
      }
      let tz = d.sillTargetZ ?? dw.z;
      const pDistToSill = Math.hypot(tx - this.player.x, tz - this.player.z);
      if (pDistToSill < 0.44) {
        const sillZs = [0.60, 1.08, 1.56];
        let bestZ = tz;
        let bestD = pDistToSill;
        for (const sz of sillZs) {
          const distP = Math.hypot(tx - this.player.x, sz - this.player.z);
          if (distP > bestD + 0.08) {
            bestD = distP;
            bestZ = sz;
          }
        }
        d.sillTargetZ = bestZ;
        tz = bestZ;
        // If even the best sill target is still blocked by a stationary player, gently nudge player +X outward so pup settles cleanly!
        const finalDistP = Math.hypot(tx - this.player.x, tz - this.player.z);
        if (finalDistP < 0.40 && Math.hypot(this.player.vx, this.player.vz) < 0.8) {
          const nudged = this._resolveCollision(this.player.x, this.player.z, this.player.x + Math.min(0.14, 1.2 * dt), this.player.z, dt);
          this.player.x = nudged.x;
          this.player.z = nudged.z;
        }
      }
      const sillErr = Math.hypot(tx - d.x, tz - d.z);
      if (sillErr > 0.045) {
        d.rearUpFrac = Math.max(0.0, d.rearUpFrac - dt * 5.0);
        this._steerDogToward(tx, tz, 1.85, dt, true);
      } else {
        d.x = tx;
        d.z = tz;
        d.speed = 0;
        d.rearUpFrac = Math.min(1.0, d.rearUpFrac + dt * 2.8);
        d.yaw = wrapAngle(d.yaw + wrapAngle(-Math.PI * 0.5 - d.yaw) * Math.min(1, dt * 8.5));
        d.y = this.snow.sampleHeight(d.x, d.z);
      }
      d.shivering = (this.weather.ambientTempC - this.weather.windStrength * 5.0) < -17.0;
      d.whimperTimer -= dt;
      if (d.whimperTimer <= 0) {
        d.whimperTimer = 6.5;
        this.audio.playDogYip(this, false, true);
      }
    } else if (d.state === "entering") {
      d.rearUpFrac = Math.max(0, d.rearUpFrac - dt * 5.2);
      const hlDoor = CONFIG.tent.halfL;
      const DOOR_BLOCK_ZIP = 0.50;
      // Smooth velocity-capped AND collision-resolved progressive doorway pushout while zipper closes (0.18 < doorZip < 0.50)!
      if (
        this.tent.doorTargetZip >= 0.5 &&
        this.tent.doorZip > 0.18 &&
        this.tent.doorZip < DOOR_BLOCK_ZIP &&
        Math.abs(d.x) < 0.78 &&
        Math.abs(d.z - hlDoor) < 0.30
      ) {
        const pushOut = d.z >= hlDoor;
        const targetZ = pushOut ? hlDoor + 0.30 : hlDoor - 0.30;
        const maxStep = Math.min(0.095, 5.2 * dt);
        const diff = targetZ - d.z;
        let nx = d.x;
        let nz = d.z + Math.sign(diff) * Math.min(Math.abs(diff), maxStep);
        const dogRad = 0.23;
        const hw = CONFIG.tent.halfW;
        const wt = 0.07;
        const interiorBoxes = this._getInteriorBoxes();
        // 4-pass player + prop + ALL tent walls & jambs solver (NEVER clamp displacement AFTER solver — Game P1-5!)
        for (let iter = 0; iter < 4; iter++) {
          let pdx = nx - this.player.x;
          let pdz = nz - this.player.z;
          const pd2 = pdx * pdx + pdz * pdz;
          if (pd2 < 0.36 * 0.36) {
            if (Math.abs(pdx) < 0.12) pdx = (nx >= this.player.x ? 1 : -1) * 0.26;
            if (pushOut && pdz < 0.06) pdz = 0.06;
            if (!pushOut && pdz > -0.06) pdz = -0.06;
            const nd = Math.hypot(pdx, pdz) || 1;
            nx = this.player.x + (pdx / nd) * 0.36;
            nz = this.player.z + (pdz / nd) * 0.36;
          }
          if (pushOut) {
            for (const c of this.worldColliders) {
              if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
              if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
              if (c.condition === "world_shovel_only" && this.act === 1) continue;
              const cdx = nx - c.x;
              const cdz = nz - c.z;
              const minD = dogRad + c.r;
              const d2 = cdx * cdx + cdz * cdz;
              if (d2 < minD * minD) {
                const cd = Math.sqrt(d2) || 1;
                nx = c.x + (cdx / cd) * minD;
                nz = c.z + (cdz / cd) * minD;
              }
            }
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hlDoor, hlDoor));
          } else {
            for (const [minX, maxX, minZ, maxZ] of interiorBoxes) {
              ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, minX, maxX, minZ, maxZ));
            }
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw - wt, -hw + wt, -hlDoor, hlDoor));
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, hw - wt, hw + wt, -hlDoor, hlDoor));
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hlDoor - wt, -hlDoor + wt));
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, -0.56, hlDoor - wt, hlDoor + wt));
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, 0.56, hw, hlDoor - wt, hlDoor + wt));
          }
        }
        d.x = nx;
        d.z = nz;
        d.y = Math.abs(d.x) < CONFIG.tent.halfW - 0.08 && Math.abs(d.z) < hlDoor ? 0.042 : this.snow.sampleHeight(d.x, d.z);
      } else if (this.tent.doorZip >= DOOR_BLOCK_ZIP && Math.abs(d.x) < 0.78 && Math.abs(d.z - hlDoor) < 0.30) {
        // Hard 4-pass closed-door clearance strictly aligned with doorCrossingX (d.z >= hlDoor)!
        this._resolveDogClosedDoorConstraint(d.z >= hlDoor);
      }
      // Drop smoothly back to 4 paws before beginning trot (NEVER bypass end-of-function invariant audit!)
      if (d.rearUpFrac > 0.20) {
        d.speed = 0;
      } else if (d.navWaypoints.length > 0) {
        const wp = d.navWaypoints[0];
        const crossingDoorNext = wp.z < hlDoor && d.z >= hlDoor;
        if (crossingDoorNext && (this.tent.doorZip >= DOOR_BLOCK_ZIP || (this.tent.doorTargetZip >= 0.5 && this.tent.doorZip > 0.18))) {
          // Wait cleanly outside closing/closed door (smoothly pushed out above, hard-locked >= 0.50!)
          d.stuckTimer = 0;
          if (this.tent.doorZip >= DOOR_BLOCK_ZIP) {
            this._resolveDogClosedDoorConstraint(true);
          } else {
            d.speed = 0;
          }
          d.whimperTimer -= dt;
          if (d.whimperTimer <= 0) {
            d.whimperTimer = 3.0;
            this.audio.playDogYip(this, false, true);
          }
        } else {
          const prevX = d.x;
          const prevZ = d.z;
          let targetX = wp.x;
          let targetZ = wp.z;
          const isFinalWp = d.navWaypoints.length === 1;
          const playerOnFinal = isFinalWp && Math.hypot(wp.x - this.player.x, wp.z - this.player.z) < 0.48;
          if (playerOnFinal) {
            // Open central hearth rug spots strictly >=0.28m clear of rotated stove wings AND both cots!
            const candidates = [
              { x: 0.44, z: -0.16 },
              { x: 0.06, z: -0.22 },
              { x: -0.22, z: -0.20 },
              { x: 0.24, z: -0.30 },
            ];
            candidates.sort(
              (a, b) =>
                Math.hypot(b.x - this.player.x, b.z - this.player.z) -
                Math.hypot(a.x - this.player.x, a.z - this.player.z)
            );
            targetX = candidates[0].x;
            targetZ = candidates[0].z;
          }
          const dist = this._steerDogToward(targetX, targetZ, 2.40, dt, false);
          if (prevZ >= hlDoor && d.z < hlDoor && d.doorCrossingX === null) {
            d.doorCrossingX = Number(d.x.toFixed(3));
          }

          // Track stuck timer cleanly (all squeeze/sidestep forces run strictly BEFORE the 4-pass collision solver!)
          const movedNow = Math.hypot(d.x - prevX, d.z - prevZ);
          if (movedNow < 0.06 * dt) {
            d.stuckTimer += dt;
            if (d.stuckTimer > 1.25 && !d.stuckNotified) {
              d.stuckNotified = true;
              this.pushToast("Your pup squeezes past your boots toward the warm hearth!", 2.6);
            }
          } else {
            d.stuckTimer = Math.max(0, d.stuckTimer - dt * 1.8);
          }

          // NEVER skip doorway alignment waypoints via playerBlocksWp, unless player camps right on top & pup already crossed!
          const isDoorAlignWp = Math.abs(wp.x) < 0.15 && Math.abs(wp.z - hlDoor) < 0.90;
          const playerBlocksWp =
            !isFinalWp &&
            !isDoorAlignWp &&
            Math.hypot(wp.x - this.player.x, wp.z - this.player.z) < 0.55;
          const doorAlignDone = isDoorAlignWp && d.z < wp.z + 0.18 && Math.abs(d.x) < 0.34;
          const wpTol = isDoorAlignWp ? 0.18 : isFinalWp ? 0.10 : 0.24;
          if (dist < wpTol || doorAlignDone || (playerBlocksWp && dist < 0.65)) {
            d.navWaypoints.shift();
            d.stuckTimer = 0;
          }
        }
      } else {
        d.state = "cozy_inside";
        d.speed = 0;
        d.stuckTimer = 0;
        this.player.comfort = Math.min(100, this.player.comfort + 25);
        if (this.tent.doorZip < 0.85) {
          this.pushToast("Pup is safely inside! Zip the storm door shut [E] to seal the warm sanctuary.", 4.2);
        }
      }
    } else if (d.state === "cozy_inside") {
      d.rearUpFrac = 0;
      d.curlFrac = Math.min(1.0, d.curlFrac + dt * 2.2);
      d.yaw = wrapAngle(d.yaw + wrapAngle(0.58 - d.yaw) * Math.min(1, dt * 6.0));
      d.y = 0.042;
      d.speed = 0;
      d.shivering = this.tent.interiorTempC < 8.0;
      d.sighTimer -= dt;
      if (d.sighTimer <= 0) {
        d.sighTimer = d.shivering ? 6.5 : (9.0 + this._rng() * 4.0);
        if (d.shivering) this.audio.playDogYip(this, false, false);
        else this.audio.playDogCozySigh(this);
      }
    }

    // FULL-STATE STRICT UNIFORM-RADIUS (r = 0.20m) INVARIANT AUDIT across ALL 5 dog states (ZERO forgiveness margins!)
    const auditR = 0.20;
    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const wt = 0.06;
    if (this.tent.stage === "unrolled") {
      if (this._circleIntersectsBox(d.x, d.z, auditR, -hw, hw, -hl, hl)) {
        d.wallViolations++;
      }
    } else if (this.tent.stage === "inflated") {
      if (d.state === "roaming" || d.state === "approaching_window" || d.state === "peeking_window") {
        if (this._circleIntersectsBox(d.x, d.z, auditR, -hw, hw, -hl, hl)) {
          d.wallViolations++;
        }
      } else if (d.state === "entering" || d.state === "cozy_inside") {
        const wallBoxes = this.tent.doorZip > 0.50 ? this._auditWallBoxesClosed : this._auditWallBoxesOpen;
        let wallHit = false;
        for (let wi = 0; wi < wallBoxes.length; wi++) {
          const wb = wallBoxes[wi];
          if (this._circleIntersectsBox(d.x, d.z, auditR, wb[0], wb[1], wb[2], wb[3])) {
            wallHit = true;
            break;
          }
        }
        if (wallHit) d.wallViolations++;
        for (let bi = 0; bi < this._interiorBoxes.length; bi++) {
          const ib = this._interiorBoxes[bi];
          if (this._circleIntersectsBox(d.x, d.z, auditR, ib[0], ib[1], ib[2], ib[3])) {
            d.propViolations++;
            break;
          }
        }
      }
    }
    // Strict audit of exterior solid props (trees, firewood, bag, pump) during exterior states!
    if (d.state === "roaming" || d.state === "approaching_window" || d.state === "peeking_window" || d.state === "entering") {
      for (const c of this.worldColliders) {
        if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
        if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
        if (c.condition === "world_shovel_only" && this.act === 1) continue;
        const minAudit = Math.max(0.05, auditR + c.r - 0.005);
        const dx = d.x - c.x;
        const dz = d.z - c.z;
        if (dx * dx + dz * dz < minAudit * minAudit) {
          d.propViolations++;
          break;
        }
      }
    }
  }

  _steerDogToward(tx, tz, maxSpeed, dt, keepOutsideTent) {
    const d = this.dog;
    let dx = tx - d.x;
    let dz = tz - d.z;
    const dist = Math.hypot(dx, dz);
    const hw = CONFIG.tent.halfW;
    const hl = CONFIG.tent.halfL;
    const inSqueezeCorridor =
      d.state === "entering" && d.z < hl + 1.05 && d.z > -0.35 && Math.abs(d.x) < 0.65;
    const nearWindowGoal =
      (d.state === "approaching_window" || d.state === "peeking_window") &&
      Math.hypot(d.x - CONFIG.tent.dogWindowOutsidePos.x, d.z - (d.sillTargetZ ?? CONFIG.tent.dogWindowOutsidePos.z)) < 1.25;

    let nx = d.x;
    let nz = d.z;
    let dirX = 0;
    let dirZ = 0;
    const hasTravel = dist >= 0.035;
    if (hasTravel) {
      dirX = dx / dist;
      dirZ = dz / dist;

      // 1. Tangential sidestep steering AWAY from standing player BEFORE collision solver!
      const toPx = this.player.x - d.x;
      const toPz = this.player.z - d.z;
      const pDist = Math.hypot(toPx, toPz);
      if (pDist < 1.05 && pDist > 1e-4) {
        const ahead = (toPx * dirX + toPz * dirZ) / pDist;
        if (ahead > 0.18 || d.stuckTimer > 0.6) {
          const sideSign = inSqueezeCorridor
            ? (this.player.x >= 0.08 ? -1 : 1)
            : ((dirX * toPz - dirZ * toPx) >= 0 ? -1 : 1);
          const perpX = -dirZ * sideSign;
          const perpZ = dirX * sideSign;
          const steerW = inSqueezeCorridor ? 0.72 + Math.min(0.45, d.stuckTimer * 0.35) : 0.88;
          dirX += perpX * steerW;
          dirZ += perpZ * steerW;
        }
      }

      // 2. Tangential obstacle avoidance AWAY from exterior worldColliders (woodpile, trees, bag, pump, shovel)!
      for (const c of this.worldColliders) {
        if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
        if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
        if (c.condition === "world_shovel_only" && this.act === 1) continue;
        const toCx = c.x - d.x;
        const toCz = c.z - d.z;
        const cDist = Math.hypot(toCx, toCz);
        const avoidR = c.r + 0.85;
        if (cDist < avoidR && cDist > 1e-4) {
          const aheadC = (toCx * dirX + toCz * dirZ) / cDist;
          if (aheadC > 0.0) {
            const cross = dirX * toCz - dirZ * toCx;
            const outDot = -dirZ * c.x + dirX * c.z;
            let side = Math.abs(cross) > 0.18 ? (cross > 0 ? -1 : 1) : (outDot >= 0 ? 1 : -1);
            if (keepOutsideTent && ((Math.abs(d.x) > 1.55 && Math.abs(d.x) < 3.45 && Math.abs(d.z) < 3.4) || (Math.abs(d.z) > 2.2 && Math.abs(d.z) < 3.6 && Math.abs(d.x) < 3.2))) {
              side = outDot >= 0 ? 1 : -1;
            }
            const w = (1 - cDist / avoidR) * 1.45;
            dirX += -dirZ * side * w;
            dirZ += dirX * side * w;
          }
        }
      }

      // 3. Pre-collision stuck recovery bias (NEVER post-collision -> ZERO wall teleporting!)
      if (d.stuckTimer > 0.9) {
        const side = this.player.x >= d.x ? -1 : 1;
        const zAdv = Math.sign(tz - d.z) || -1;
        dirX += side * 0.55;
        dirZ += zAdv * 0.65;
      }

      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;

      const step = Math.min(dist, maxSpeed * dt);
      nx = d.x + dirX * step;
      nz = d.z + dirZ * step;
    }

    const dogRad = keepOutsideTent ? 0.22 : 0.23;
    const wt = 0.07;
    const interiorBoxes = this._getInteriorBoxes();

    // Solid physical player-dog separation (ALWAYS >= 0.36m — ZERO ghosting through player boots!)
    // When player stands squarely in the 0.94m aisle while pup squeezes past, gently nudge player sideways into open side!
    const sepRad = inSqueezeCorridor ? 0.36 : nearWindowGoal ? 0.36 : d.state === "entering" ? 0.38 : 0.44;
    if (inSqueezeCorridor) {
      const distToP = Math.hypot(nx - this.player.x, nz - this.player.z);
      const playerSlow = Math.hypot(this.player.vx, this.player.vz) < 1.2;
      if (distToP < sepRad + 0.18 && playerSlow) {
        // Nudge standing/slow player smoothly toward open side of central aisle (NEVER overwrite prevX/prevZ -> zero camera stutter!)
        const nudgeDir = this.player.x >= 0.10 ? 1 : -1;
        const nudgeStep = Math.min(0.16, 1.15 * dt) * nudgeDir;
        const nudged = this._resolveCollision(this.player.x, this.player.z, this.player.x + nudgeStep, this.player.z, dt);
        this.player.x = nudged.x;
        this.player.z = nudged.z;
      }
    }

    // 4-pass multi-constraint solver matching player collision robustness (tent walls ALWAYS win!)
    for (let iter = 0; iter < 4; iter++) {
      // 1. Solid separation from player (never collapses below 0.36m!)
      const pdx = nx - this.player.x;
      const pdz = nz - this.player.z;
      const pd = Math.hypot(pdx, pdz);
      if (pd < sepRad && pd > 1e-4) {
        if (inSqueezeCorridor) {
          const sideX = this.player.x >= 0.10 ? -1 : 1;
          nx = Math.max(-0.28, Math.min(0.56, this.player.x + sideX * sepRad));
          const remDx = nx - this.player.x;
          const remDz = nz - this.player.z;
          const remD = Math.hypot(remDx, remDz);
          if (remD < sepRad && remD > 1e-4) {
            nx = this.player.x + (remDx / remD) * sepRad;
            nz = this.player.z + (remDz / remD) * sepRad;
          }
        } else {
          nx = this.player.x + (pdx / pd) * sepRad;
          nz = this.player.z + (pdz / pd) * sepRad;
        }
      }

      // 2. Exterior obstacle avoidance (trees, woodpile, cabins, bag, pump) + clearing perimeter clamp (Game P2-5!)
      const maxR = CONFIG.world.clearingRadius - 0.6;
      for (const c of this.worldColliders) {
        if (c.condition === "bag_only" && this.tent.stage !== "bag") continue;
        if (c.condition === "pump_only" && !this.tent.pumpConnected) continue;
        if (c.condition === "world_shovel_only" && this.act === 1) continue;
        const cdx = nx - c.x;
        const cdz = nz - c.z;
        const minD = dogRad + c.r;
        const d2 = cdx * cdx + cdz * cdz;
        if (d2 < minD * minD) {
          if (d2 > 1e-6) {
            const cd = Math.sqrt(d2);
            nx = c.x + (cdx / cd) * minD;
            nz = c.z + (cdz / cd) * minD;
          } else {
            nx = c.x + minD;
          }
        }
      }
      const rDogLoop = Math.hypot(nx, nz);
      if (rDogLoop > maxR) {
        nx = (nx / rDogLoop) * maxR;
        nz = (nz / rDogLoop) * maxR;
      }

      // 3. Unrolled tent pad exclusion
      if (this.tent.stage === "unrolled") {
        ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad + 0.04, -hw, hw, -hl, hl));
      }

      // 4. Inflated tent envelope, closed TPU door & interior furniture (walls LAST so walls ALWAYS win!)
      if (this.tent.stage === "inflated") {
        if (keepOutsideTent) {
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hl, hl));
        } else {
          for (const [minX, maxX, minZ, maxZ] of interiorBoxes) {
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, minX, maxX, minZ, maxZ));
          }
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw - wt, -hw + wt, -hl, hl));
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, hw - wt, hw + wt, -hl, hl));
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, hw, -hl - wt, -hl + wt));
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -hw, -0.56, hl - wt, hl + wt));
          ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, 0.56, hw, hl - wt, hl + wt));
          if (this.tent.doorZip > 0.50) {
            ({ x: nx, z: nz } = this._pushCircleOutAABB(nx, nz, dogRad, -0.58, 0.58, hl - wt, hl + wt));
          }
        }
      }
    }

    const actualStep = Math.hypot(nx - d.x, nz - d.z);
    d.x = nx;
    d.z = nz;
    d.speed = hasTravel ? actualStep / Math.max(dt, 1e-4) : 0;
    if (hasTravel) {
      d.gaitPhase = (d.gaitPhase || 0) + actualStep * 9.0;
      const targetYaw = Math.atan2(dirX, dirZ);
      d.yaw = wrapAngle(d.yaw + wrapAngle(targetYaw - d.yaw) * Math.min(1, dt * 8.2));
    }

    // Align dog interior floor threshold strictly to hl (Game P2-5: matches player insideTent -> zero 14cm dip at threshold!)
    const inside =
      Math.abs(d.x) < hw - 0.08 &&
      Math.abs(d.z) < hl &&
      this.tent.stage === "inflated";
    d.y = inside ? 0.042 : this.snow.sampleHeight(d.x, d.z);
    d.stepDist += actualStep;
    if (d.stepDist > 0.34) {
      d.stepDist = 0;
      if (!inside) this.snow.stampFootprint(d.x, d.z, 0.11, 0.07);
      if (d.speed > 0.35) this.audio.playDogPawstep(this, inside);
    }
    return Math.hypot(tx - d.x, tz - d.z);
  }

  _stepActs() {
    if (
      this.act === 3 &&
      this.stove.lit &&
      this.tent.doorZip >= 0.85 &&
      this.tent.interiorTempC >= 12.0 &&
      this.tent.windowFrost <= 0.72
    ) {
      this.act = 4;
      this.pushToast("Blue-hour twilight settles! Cook steaming ramen [E] & watch the frosted side window.", 4.5);
    }
    if (
      !this.sanctuaryComplete &&
      this.act === 4 &&
      this.player.insideTent &&
      this.stove.lit &&
      (this.kitchen.totalSipsTaken ?? this.kitchen.sipsTaken) >= 1 &&
      this.dog.state === "cozy_inside" &&
      this.tent.doorZip >= 0.85 &&
      this.tent.interiorTempC >= CONFIG.physics.cozyTargetTempC
    ) {
      this.sanctuaryComplete = true;
      this.audio.playSanctuaryChord();
      this.pushToast("Rest on a Room 2 expedition cot [E] anytime to view your Expedition Summary.", 4.5);
    }
  }

  _fmtTempC(v) {
    const rounded = Math.round(v * 10) / 10;
    const safe = Object.is(rounded, -0) ? 0 : rounded;
    return `${safe >= 0 ? "+" : ""}${safe.toFixed(1)}°C`;
  }

  getObjectiveSummary() {
    const out = this._objSummary;
    out.progress = undefined;
    if (this.act === 1) {
      const pct = Math.round(this.pad.clearance * 100);
      if (!this.pad.cleared && this.pad.clearance < CONFIG.physics.padPassRatio) {
        out.actLabel = "ACT I · THE WHITEOUT";
        out.title = `Shovel a flat tent pad (${pct}% / 82%)`;
        out.sub = "Aim at deep drifts inside the pegged rope and press SPACE or Click.";
        out.progress = Math.min(1, this.pad.clearance / CONFIG.physics.padPassRatio);
        return out;
      }
      out.actLabel = "ACT I · PAD READY";
      out.title = "Unroll 2-room inflatable tent [E]";
      out.sub = "Approach the olive duffel bag to spread the tent onto your cleared pad.";
      return out;
    }
    if (this.act === 2) {
      if (this.tent.psi < CONFIG.physics.targetPsi) {
        out.actLabel = "ACT II · PRESSURIZE SHELTER";
        out.title = `Inflate air-beams (${this.tent.psi.toFixed(1)} / 7.0 PSI)`;
        out.sub = "Hold [E] at the Boston valve or electric air pump to raise the arches.";
        out.progress = Math.min(1, this.tent.psi / CONFIG.physics.targetPsi);
        return out;
      }
      out.actLabel = "ACT II · ANCHOR AGAINST GUSTS";
      out.title = `Hammer 4 corner snow stakes (${this.tent.stakesCount} / 4)`;
      out.sub = "Follow the pulsing corner guyline pegs and tap [E] twice to drive each stake.";
      out.progress = Math.min(1, this.tent.stakesCount / 4);
      return out;
    }
    if (this.act === 3) {
      if (!this.stove.lit) {
        out.actLabel = "ACT III · FIRST FLAME";
        out.title = "Enter tent & ignite WOOD&BURN stove [E]";
        out.sub = "Step through the TPU doorway and strike fire in the stainless wood stove.";
        return out;
      }
      if (this.tent.doorZip < 0.85) {
        out.actLabel = "ACT III · SEAL THE HEAT";
        out.title = "Zip shut the clear TPU storm door [E]";
        out.sub = `Cold drafts vent stove heat (${this._fmtTempC(this.tent.interiorTempC)}). Zip shut to trap warmth.`;
        return out;
      }
      out.actLabel = "ACT III · THERMAL ENVELOPE";
      out.title = `Warm interior to +12°C (Now ${this._fmtTempC(this.tent.interiorTempC)})`;
      out.sub = "Tune draft damper [ / ] beside the stove as frost melts from the TPU panes.";
      return out;
    }
    if (!this.sanctuaryComplete) {
      let title = "";
      let sub = "Warm tungsten hearth inside vs. deep indigo alpine blizzard outside.";
      if (!this.stove.lit) {
        title = this.player.carriedLogs > 0 ? "Relight WOOD&BURN stove [E]" : "Gather split birch outside [E]";
        sub = "The fire burned down to embers — load dry birch logs to restore sanctuary warmth.";
      } else if (this.dog.state === "entering" && this.dog.z >= CONFIG.tent.halfL && this.tent.doorZip > 0.45) {
        title = "Unzip TPU storm door to let pup inside [E]";
        sub = "Your pup is waiting right outside the zipped doorway — unzip [E] to welcome them in.";
      } else if ((this.kitchen.totalSipsTaken ?? this.kitchen.sipsTaken) < 1) {
        title = this.kitchen.ramenReady
          ? "Sip hot ramen at IGT table [E]"
          : this.kitchen.burnerOn
            ? `Simmering ramen (${Math.round(this.kitchen.cookProgress)}%)`
            : "Cook ramen at IGT table [E]";
        sub = this.kitchen.ramenReady
          ? "Enjoy a steaming sip of alpine ramen to trigger warmth & cold resistance."
          : "Sizzling broth aroma draws your sweatered pup toward the frosted right window.";
      } else if (this.dog.state === "roaming" || this.dog.state === "approaching_window") {
        title = "Watch the frosted right window for pup";
        sub = "Your pup is trotting around the tent toward the warm stove glow.";
      } else if (this.dog.state === "peeking_window") {
        title = "Welcome sweatered pup at the door [E]";
        sub = "Step to the TPU doorway and unzip [E] to call your pup onto the hearth rug.";
      } else if (this.dog.state === "entering") {
        title = "Let your pup settle by the hearth";
        sub = "Keep the doorway clear as your pup trots down the aisle to the stove.";
      } else if (!this.player.insideTent) {
        title = "Step inside tent & seal door [E]";
        sub = "Come in out of the blizzard and zip the storm door tight behind you.";
      } else if (this.tent.doorZip < 0.85) {
        title = "Zip storm door behind pup [E]";
        sub = "Seal out the blizzard wind to lock in cozy +16°C sanctuary warmth.";
      } else if (this.tent.interiorTempC < CONFIG.physics.cozyTargetTempC) {
        title = `Warm sanctuary to +16°C (${this._fmtTempC(this.tent.interiorTempC)})`;
        sub = "Keep the WOOD&BURN stove stoked with split birch & damper tuned [ / ].";
      } else {
        title = "Keep the hearth roaring & door sealed";
      }
      out.actLabel = "ACT IV · TWILIGHT SANCTUARY";
      out.title = title;
      out.sub = sub;
      return out;
    }
    if (!this.stove.lit) {
      out.actLabel = "SANCTUARY · FIRE OUT";
      out.title = this.player.carriedLogs > 0 ? "Hearth Burned Out · Relight Stove [E]" : "Hearth Burned Out · Gather Birch Outside [E]";
      out.sub = "Interior temperature is dropping — stoke the WOOD&BURN stove to restore sanctuary warmth.";
      return out;
    }
    out.actLabel = "SANCTUARY ACHIEVED";
    out.title = "Cozy Blizzard Hearth · Free Roam";
    out.sub = "Rest at a Room 2 cot [E] for Expedition Summary, tend the birch fire, or pet your pup.";
    return out;
  }

  getTelemetry() {
    return {
      time: Number(this.time.toFixed(3)),
      act: this.act,
      sanctuaryComplete: this.sanctuaryComplete,
      expeditionSummaryOpen: this.expeditionSummaryOpen,
      hypothermiaFailed: this.hypothermiaFailed,
      started: this.started,
      paused: this.paused,
      peakInteriorTempC: Number(this.peakInteriorTempC.toFixed(1)),
      player: {
        x: Number(this.player.x.toFixed(3)),
        y: Number(this.player.y.toFixed(3)),
        z: Number(this.player.z.toFixed(3)),
        yaw: Number(this.player.yaw.toFixed(3)),
        pitch: Number(this.player.pitch.toFixed(3)),
        eyeHeight: Number(this.player.eyeHeight.toFixed(3)),
        stamina: Number(this.player.stamina.toFixed(1)),
        warmth: Number(this.player.warmth.toFixed(1)),
        comfort: Number(this.player.comfort.toFixed(1)),
        warmthBuffTimer: Number(this.player.warmthBuffTimer.toFixed(1)),
        carriedLogs: this.player.carriedLogs,
        insideTent: this.player.insideTent,
        insideBlend: Number(this.player.insideBlend.toFixed(3)),
      },
      pad: {
        clearance: Number(this.pad.clearance.toFixed(3)),
        cleared: this.pad.cleared,
        scoopsCount: this.pad.scoopsCount,
        totalSnowCarved: Number(this.pad.totalSnowCarved.toFixed(3)),
      },
      tent: {
        stage: this.tent.stage,
        psi: Number(this.tent.psi.toFixed(2)),
        inflationFrac: Number(this.tent.inflationFrac.toFixed(3)),
        pumpConnected: this.tent.pumpConnected,
        stakesCount: this.tent.stakesCount,
        stakeHits: this.tent.stakeHits.slice(),
        doorZip: Number(this.tent.doorZip.toFixed(3)),
        interiorTempC: Number(this.tent.interiorTempC.toFixed(1)),
        windowFrost: Number(this.tent.windowFrost.toFixed(3)),
        roofSnowLoad: Number(this.tent.roofSnowLoad.toFixed(3)),
      },
      stove: {
        lit: this.stove.lit,
        fuel: Number(this.stove.fuel.toFixed(1)),
        damper: Number(this.stove.damper.toFixed(2)),
        fireIntensity: Number(this.stove.fireIntensity.toFixed(3)),
        emberGlow: Number(this.stove.emberGlow.toFixed(3)),
        tempC: Number(this.stove.tempC.toFixed(1)),
        smokeWarning: this.stove.smokeWarning,
        overfire: this.stove.overfire,
        overheat: Number((this.stove.overheat || 0).toFixed(1)),
      },
      kitchen: {
        burnerOn: this.kitchen.burnerOn,
        cookProgress: Number(this.kitchen.cookProgress.toFixed(1)),
        ramenReady: this.kitchen.ramenReady,
        sipsTaken: this.kitchen.sipsTaken,
        totalSipsTaken: this.kitchen.totalSipsTaken,
        gasFuel: Number((this.kitchen.gasFuel ?? 100).toFixed(1)),
        spareCanisters: this.kitchen.spareCanisters ?? 0,
        carriedCanister: Boolean(this.kitchen.carriedCanister),
      },
      dog: {
        state: this.dog.state,
        x: Number(this.dog.x.toFixed(3)),
        y: Number(this.dog.y.toFixed(3)),
        z: Number(this.dog.z.toFixed(3)),
        yaw: Number(this.dog.yaw.toFixed(3)),
        rearUpFrac: Number(this.dog.rearUpFrac.toFixed(3)),
        curlFrac: Number(this.dog.curlFrac.toFixed(3)),
        doorCrossingX: this.dog.doorCrossingX,
        wallViolations: this.dog.wallViolations,
        propViolations: this.dog.propViolations,
        shivering: Boolean(this.dog.shivering),
        sillTargetZ: Number((this.dog.sillTargetZ ?? CONFIG.tent.dogWindowOutsidePos.z).toFixed(3)),
      },
      weather: {
        timeOfDay: Number(this.weather.timeOfDay.toFixed(3)),
        ambientTempC: Number(this.weather.ambientTempC.toFixed(1)),
        windStrength: Number(this.weather.windStrength.toFixed(3)),
      },
      woodpileLogs: this.world.woodpileLogs,
      splitProgress: this.world.splitProgress,
      activeTarget: this.activeTarget ? this.activeTarget.id : null,
      audio: this.audio.getTelemetry(),
    };
  }
}
