import { BlizzardAudioEngine } from "./audio.js";
import { CONFIG } from "./config.js";
import { BlizzardHUD } from "./hud.js";
import { BlizzardSim } from "./physics.js";
import { BlizzardRenderer } from "./renderer.js";
import { DeformableSnowField } from "./snowfield.js";
import { createProceduralTexturePack } from "./textures.js";

class BlizzardHearthApp {
  constructor() {
    this.canvas = document.getElementById("game-canvas");
    this.debugMode = window.location.search.includes("debug=1");
    this.automatedCapture = window.location.search.includes("capture=1") || Boolean(navigator.webdriver);
    this.textures = createProceduralTexturePack();
    this.snow = new DeformableSnowField(this.textures);
    this.audio = new BlizzardAudioEngine();
    this.sim = new BlizzardSim(this.snow, this.audio);
    this.renderer = new BlizzardRenderer(this.canvas, this.snow, this.textures);
    this.hud = new BlizzardHUD();

    this.keys = new Set();
    this.mouseDown = false;
    this.pendingInteractUntil = 0;
    this.pendingClickUntil = 0;
    this.pendingSpaceUntil = 0;
    this.dragMoved = false;
    this.mouseDownX = 0;
    this.mouseDownY = 0;
    this.lastClientX = 0;
    this.lastClientY = 0;
    this.mouseDownLocked = false;
    this._mouseDownAtMs = 0;
    this.lockAcquireClick = false;
    this._pointerLockAutoAttempted = false;
    this._pointerLockFallback = false;
    this._plCooldownUntilMs = 0;
    this.lastLockExitPauseMs = 0;
    this.titleSettingsOpen = false;
    this.lastInputMode = "keyboard";
    this._prevGpButtonsBuf = new Uint8Array(20);
    this._prevGpButtons = null;
    this._gpNavState = { dirY: 0, dirX: 0, nextYAt: 0, nextXAt: 0 };
    this._inputOut = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      moveX: 0,
      moveZ: 0,
      turnLeft: false,
      turnRight: false,
      pitchUp: false,
      pitchDown: false,
      lookSens: 1.0,
      invertY: false,
      sprint: false,
      shovel: false,
      spacePressed: false,
      primaryClick: false,
      interactHeld: false,
      interactPressed: false,
      damperDown: false,
      damperUp: false,
    };
    this.mouseSensitivity = 1.0;
    this.invertY = false;
    this.graphicsQuality = "high";
    this.reduceMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    this.wasPointerLocked = false;
    this.wasHypothermia = false;
    this.hypoShownAtMs = 0;
    this.wasSummary = false;
    this.wasContextLost = false;
    this.accumulator = 0;
    this.lastFrameMs = performance.now();
    this.fps = 60;
    this.frameCount = 0;
    // Exact full-session 1ms latency histogram [0..500ms] covering ALL gameplay frames Acts 1-4 (ZERO ring-buffer truncation!)
    this.frameHist = new Uint32Array(501);
    this.frameHistTotal = 0;
    this.gameplayMaxFrameMs = 0;
    this.gameplayMaxCpuFrameMs = 0;
    this.spikeLog = [];
    this.spikeCount = 0;
    this.perfCooldownUntilMs = performance.now() + 180;
    this.loadError = null;
    this.booting = false;
    this.disposed = false;
    this._rafId = null;
    this._abortCtrl = new AbortController();
    this._userSetReduceMotion = false;

    this._loadSavedSettings();
    this._bindInputs();
    this._boot();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._abortCtrl.abort();
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.audio.dispose();
    this.renderer.dispose();
  }

  _loadSavedSettings() {
    let saved = null;
    try {
      const raw = window.localStorage?.getItem("blizzard_hearth_settings_v1");
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }
    if (saved && typeof saved === "object") {
      if (Number.isFinite(saved.mouseSensitivity)) this.mouseSensitivity = Math.max(0.4, Math.min(2.2, saved.mouseSensitivity));
      if (Number.isFinite(saved.masterVolume)) this.audio.setMasterVolume(saved.masterVolume);
      if (Number.isFinite(saved.userFov)) this.renderer.setUserFov(saved.userFov);
      if (typeof saved.invertY === "boolean") this.invertY = saved.invertY;
      if (saved.graphicsQuality === "medium" || saved.graphicsQuality === "high") {
        this.graphicsQuality = saved.graphicsQuality;
      }
      if (typeof saved.reduceMotion === "boolean") {
        this.reduceMotion = saved.reduceMotion;
        this._userSetReduceMotion = true;
      }
    }
    this.renderer.setGraphicsQuality(this.graphicsQuality);
    this.renderer.setReduceMotion(this.reduceMotion);
    this.sim.reduceMotion = this.reduceMotion;
    document.body.classList.toggle("reduce-motion", this.reduceMotion);
    this._syncSettingsUI();
  }

  _saveSettings() {
    try {
      window.localStorage?.setItem(
        "blizzard_hearth_settings_v1",
        JSON.stringify({
          mouseSensitivity: this.mouseSensitivity,
          masterVolume: this.audio.masterVolume,
          userFov: this.renderer.userFov,
          invertY: this.invertY,
          reduceMotion: this.reduceMotion,
          graphicsQuality: this.graphicsQuality,
        })
      );
    } catch {
      // Ignore storage quota/privacy restrictions
    }
  }

  _syncSettingsUI() {
    const sensEl = document.getElementById("sens-slider");
    const sensVal = document.getElementById("sens-val");
    if (sensEl) {
      sensEl.value = this.mouseSensitivity.toFixed(1);
      sensEl.setAttribute("aria-valuetext", `${this.mouseSensitivity.toFixed(1)}x`);
    }
    if (sensVal) sensVal.textContent = `${this.mouseSensitivity.toFixed(1)}×`;

    const volEl = document.getElementById("vol-slider");
    const volVal = document.getElementById("vol-val");
    const volPct = Math.round(this.audio.masterVolume * 100);
    if (volEl) {
      volEl.value = this.audio.masterVolume.toFixed(2);
      volEl.setAttribute("aria-valuetext", `${volPct}%`);
    }
    if (volVal) volVal.textContent = `${volPct}%`;

    const fovEl = document.getElementById("fov-slider");
    const fovVal = document.getElementById("fov-val");
    const fovDeg = Math.round(this.renderer.userFov);
    if (fovEl) {
      fovEl.value = String(fovDeg);
      fovEl.setAttribute("aria-valuetext", `${fovDeg} degrees`);
    }
    if (fovVal) fovVal.textContent = `${fovDeg}°`;

    const invEl = document.getElementById("invert-y-toggle");
    if (invEl) invEl.checked = this.invertY;

    const motEl = document.getElementById("reduce-motion-toggle");
    if (motEl) motEl.checked = this.reduceMotion;

    const gfxEl = document.getElementById("graphics-quality-select");
    if (gfxEl) gfxEl.value = this.graphicsQuality;
  }

  _startGame() {
    if (this.sim.started || this.renderer.contextLost) return;
    if (this.loadError) {
      this._boot();
      return;
    }
    if (!this.renderer.loaded) return;
    this.audio.init();
    this.audio.setPaused(false);
    this.audio.setHypothermiaDuck(false);
    this.audio.setSummaryDuck(false);
    // Zero expedition clock, phases, snow normal throttle & full-session latency histogram cleanly! (Game P2-7)
    this.sim.time = 0;
    this.sim.weather.stormPhase = 0;
    this.sim.dog.tailPhase = 0;
    this.snow.lastNormalUpdate = 0;
    this.frameHist.fill(0);
    this.frameHistTotal = 0;
    this.gameplayMaxFrameMs = 0;
    this.gameplayMaxCpuFrameMs = 0;
    this.maxCpuSpike = null;
    this.spikeLog = [];
    this.spikeCount = 0;
    this._pointerLockAutoAttempted = false;
    this._pointerLockFallback = false;
    this._plCooldownUntilMs = 0;
    this.titleSettingsOpen = false;
    this.sim.started = true;
    this.sim.paused = false;
    this.wasHypothermia = false;
    this.wasSummary = false;
    this.pendingInteractUntil = 0;
    this.pendingClickUntil = 0;
    this.pendingSpaceUntil = 0;
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 220;
    this.hud.hideTitle();
    this.hud.setPaused(false, this.audio.muted, false);
    this.hud.setHypothermia(false);
    this.hud.setSummary(false, this.sim);
    this.canvas.focus();
    this._requestPointerLockSafe();
  }

  _requestPointerLockSafe() {
    if (this.automatedCapture || !this.canvas.requestPointerLock) return;
    try {
      const pl = this.canvas.requestPointerLock();
      if (pl && typeof pl.catch === "function") pl.catch(() => {});
    } catch {
      // Graceful fallback when not inside user gesture
    }
  }

  _restartGame() {
    if (this.renderer.contextLost || !this.renderer.loaded) return;
    this.audio.resetOneShots();
    this.audio.resetContinuousState();
    this.sim.reset();
    this.sim.reduceMotion = this.reduceMotion;
    this.renderer.setReduceMotion(this.reduceMotion);
    this.renderer.resetDynamicPools();
    this.hud.reset();
    this.snow.lastNormalUpdate = 0;
    this.frameHist.fill(0);
    this.frameHistTotal = 0;
    this.gameplayMaxFrameMs = 0;
    this.gameplayMaxCpuFrameMs = 0;
    this.maxCpuSpike = null;
    this.spikeLog = [];
    this.spikeCount = 0;
    this._pointerLockAutoAttempted = false;
    this._pointerLockFallback = false;
    this._plCooldownUntilMs = 0;
    this.titleSettingsOpen = false;
    this.sim.started = true;
    this.sim.paused = false;
    this.wasHypothermia = false;
    this.hypoShownAtMs = 0;
    this.wasSummary = false;
    this.accumulator = 0;
    this.keys.clear();
    this.mouseDown = false;
    this.pendingInteractUntil = 0;
    this.pendingClickUntil = 0;
    this.pendingSpaceUntil = 0;
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 220;
    this.audio.init();
    this.audio.setPaused(false);
    this.audio.setHypothermiaDuck(false);
    this.audio.setSummaryDuck(false);
    this.hud.hideTitle();
    this.hud.setPaused(false, this.audio.muted, false);
    this.hud.setHypothermia(false);
    this.hud.setSummary(false, this.sim);
    this.canvas.focus();
    this._requestPointerLockSafe();
  }

  _openTitleSettings() {
    if (this.renderer.contextLost || this.sim.started || this.titleSettingsOpen) return;
    this.titleSettingsOpen = true;
    this.hud.setPaused(true, this.audio.muted, true);
  }

  _closeTitleSettings(fromGamepad = false) {
    if (!this.titleSettingsOpen) return;
    this.titleSettingsOpen = false;
    this.hud.setPaused(false, this.audio.muted, true);
    const focusTarget = fromGamepad
      ? document.getElementById("btn-start")
      : document.getElementById("btn-title-settings") || document.getElementById("btn-start");
    if (focusTarget) focusTarget.focus();
  }

  _setPaused(paused, requestLockOnResume = false, fromGamepad = false) {
    if (this.renderer.contextLost || !this.sim.started || this.sim.hypothermiaFailed || this.sim.expeditionSummaryOpen) return;
    const next = Boolean(paused);
    if (this.sim.paused === next) return;
    this.sim.paused = next;
    this.audio.setPaused(next);
    this.hud.setPaused(next, this.audio.muted, false);
    this.keys.clear();
    this.mouseDown = false;
    this.pendingInteractUntil = 0;
    this.pendingClickUntil = 0;
    this.pendingSpaceUntil = 0;
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 220;
    if (next && document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    } else if (!next) {
      this._pointerLockAutoAttempted = false;
      this._pointerLockFallback = false;
      this._plCooldownUntilMs = performance.now() - this.lastLockExitPauseMs < 1350 ? this.lastLockExitPauseMs + 1350 : 0;
      this.canvas.focus();
      if (!this.automatedCapture && !fromGamepad && requestLockOnResume && this.canvas.requestPointerLock) {
        try {
          const pl = this.canvas.requestPointerLock();
          if (pl && typeof pl.catch === "function") {
            pl.catch(() => {
              this._plCooldownUntilMs = Math.max(this._plCooldownUntilMs, performance.now() + 1350);
              if (!this.sim.paused && document.pointerLockElement !== this.canvas) {
                this.sim.pushToast("Click viewport to lock mouse look.", 2.2);
              }
            });
          }
        } catch {
          this._plCooldownUntilMs = Math.max(this._plCooldownUntilMs, performance.now() + 1350);
          this.sim.pushToast("Click viewport to lock mouse look.", 2.2);
        }
      } else if (!this.automatedCapture && !fromGamepad && document.pointerLockElement !== this.canvas) {
        this.sim.pushToast("Click viewport to lock mouse look.", 2.2);
      }
    }
  }

  _closeSummary(fromGamepad = false) {
    if (this.renderer.contextLost || !this.sim.expeditionSummaryOpen) return;
    this.sim.expeditionSummaryOpen = false;
    this.wasSummary = false;
    this._pointerLockAutoAttempted = false;
    this._pointerLockFallback = false;
    this.hud.setSummary(false, this.sim);
    this.audio.setSummaryDuck(false);
    if (!this.sim.paused) this.audio.setPaused(false);
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 180;
    this.canvas.focus();
    if (!fromGamepad) this._requestPointerLockSafe();
  }

  _togglePause(fromGamepad = false) {
    const resuming = this.sim.paused;
    this._setPaused(!resuming, resuming && !fromGamepad, fromGamepad);
  }

  _toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    if (this.titleSettingsOpen) {
      this.hud.setPaused(true, this.audio.muted, true);
    } else {
      this.hud.setPaused(this.sim.paused, this.audio.muted, false);
    }
  }

  _setInputMode(mode) {
    if (this.lastInputMode === mode) return;
    this.lastInputMode = mode;
    this.hud.setInputMode(mode);
  }

  _bindInputs() {
    const sig = this._abortCtrl.signal;
    const on = (el, ev, fn) => {
      if (el) el.addEventListener(ev, fn, { signal: sig });
    };
    on(document.getElementById("btn-start"), "click", () => {
      if (!this.renderer.contextLost) this._startGame();
    });
    on(document.getElementById("btn-title-settings"), "click", () => {
      if (!this.renderer.contextLost) this._openTitleSettings();
    });
    on(document.getElementById("btn-resume"), "click", () => {
      if (this.renderer.contextLost) return;
      if (!this.sim.started && this.titleSettingsOpen) this._closeTitleSettings();
      else this._setPaused(false, true);
    });
    on(document.getElementById("btn-mute-pause"), "click", () => {
      if (!this.renderer.contextLost) this._toggleMute();
    });
    on(document.getElementById("btn-restart-pause"), "click", () => {
      if (!this.renderer.contextLost) this._restartGame();
    });
    on(document.getElementById("btn-retry-hypo"), "click", () => {
      if (this.renderer.contextLost) return;
      if (this.sim.hypothermiaFailed && performance.now() - this.hypoShownAtMs <= 350) return;
      this._restartGame();
    });
    on(document.getElementById("btn-summary-continue"), "click", () => {
      if (!this.renderer.contextLost) this._closeSummary();
    });
    on(document.getElementById("btn-summary-replay"), "click", () => {
      if (!this.renderer.contextLost) this._restartGame();
    });

    const sensEl = document.getElementById("sens-slider");
    const sensValEl = document.getElementById("sens-val");
    on(sensEl, "input", (e) => {
      const v = parseFloat(e.target.value);
      this.mouseSensitivity = Number.isFinite(v) ? v : 1.0;
      if (sensEl) sensEl.setAttribute("aria-valuetext", `${this.mouseSensitivity.toFixed(1)}x`);
      if (sensValEl) sensValEl.textContent = `${this.mouseSensitivity.toFixed(1)}×`;
      this._saveSettings();
    });
    const volEl = document.getElementById("vol-slider");
    const volValEl = document.getElementById("vol-val");
    on(volEl, "input", (e) => {
      const v = parseFloat(e.target.value);
      this.audio.setMasterVolume(v);
      const pct = Math.round(this.audio.masterVolume * 100);
      if (volEl) volEl.setAttribute("aria-valuetext", `${pct}%`);
      if (volValEl) volValEl.textContent = `${pct}%`;
      this._saveSettings();
    });
    const fovEl = document.getElementById("fov-slider");
    const fovValEl = document.getElementById("fov-val");
    on(fovEl, "input", (e) => {
      const v = parseFloat(e.target.value) || 56;
      this.renderer.setUserFov(v);
      const deg = Math.round(v);
      if (fovEl) fovEl.setAttribute("aria-valuetext", `${deg} degrees`);
      if (fovValEl) fovValEl.textContent = `${deg}°`;
      this._saveSettings();
    });
    on(document.getElementById("invert-y-toggle"), "change", (e) => {
      this.invertY = Boolean(e.target.checked);
      this._saveSettings();
    });
    on(document.getElementById("reduce-motion-toggle"), "change", (e) => {
      this._userSetReduceMotion = true;
      this.reduceMotion = Boolean(e.target.checked);
      this.renderer.setReduceMotion(this.reduceMotion);
      this.sim.reduceMotion = this.reduceMotion;
      document.body.classList.toggle("reduce-motion", this.reduceMotion);
      this._saveSettings();
    });
    on(document.getElementById("graphics-quality-select"), "change", (e) => {
      const val = e.target.value === "medium" ? "medium" : "high";
      this.graphicsQuality = val;
      this.renderer.setGraphicsQuality(val);
      this._saveSettings();
    });

    // Live OS prefers-reduced-motion media listener!
    const mql = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (mql && typeof mql.addEventListener === "function") {
      mql.addEventListener("change", (ev) => {
        if (this._userSetReduceMotion) return;
        this.reduceMotion = Boolean(ev.matches);
        this.renderer.setReduceMotion(this.reduceMotion);
        this.sim.reduceMotion = this.reduceMotion;
        document.body.classList.toggle("reduce-motion", this.reduceMotion);
        this._syncSettingsUI();
      }, { signal: sig });
    }

    // Auto-pause & suspend audio cleanly when browser tab hides (even in Hypothermia/Summary!)
    on(document, "visibilitychange", () => {
      this.perfCooldownUntilMs = performance.now() + 140;
      this.audio.setTabHidden(document.hidden);
      if (document.hidden && this.sim.started && !this.sim.paused && !this.sim.hypothermiaFailed) {
        this._setPaused(true);
      }
    });
    on(window, "resize", () => {
      this.lastFrameMs = performance.now();
      this.perfCooldownUntilMs = this.lastFrameMs + 550;
    });
    on(document, "pointerlockchange", () => {
      const isLocked = document.pointerLockElement === this.canvas;
      if (isLocked) {
        this._pointerLockFallback = false;
        this._plCooldownUntilMs = 0;
      } else if (this.wasPointerLocked && this.sim.started && !this.sim.paused && !this.sim.hypothermiaFailed && !this.sim.expeditionSummaryOpen) {
        this.lastLockExitPauseMs = performance.now();
        this._setPaused(true);
      }
      this.wasPointerLocked = isLocked;
    });
    on(document, "pointerlockerror", () => {
      // Enable unlocked-LMB fallback cleanly without deadlocking after Chrome's 1.25s ESC cooldown!
      if (performance.now() < this._plCooldownUntilMs) {
        this._pointerLockAutoAttempted = false;
      } else {
        this._pointerLockFallback = true;
      }
    });

    on(window, "keydown", (e) => {
      // Strictly freeze keyboard & audio resume while WebGL graphics context is lost!
      if (this.renderer.contextLost) return;
      this._setInputMode("keyboard");
      // Cyclic Tab/Shift+Tab focus trap inside open Pause, Hypothermia, or Expedition Summary modals!
      if (e.code === "Tab" && this.hud.trapModalTab(e)) {
        return;
      }
      if (
        this.sim.started &&
        !this.sim.paused &&
        !this.audio.paused &&
        !this.audio.tabHidden &&
        this.audio.ctx &&
        this.audio.ctx.state === "suspended"
      ) {
        this.audio.ensureRunning();
      }
      const inActiveGameplay =
        this.sim.started && !this.sim.paused && !this.sim.hypothermiaFailed && !this.sim.expeditionSummaryOpen;
      const inFormControl =
        e.target instanceof HTMLElement && Boolean(e.target.closest("input, button, select, textarea"));
      // NEVER block native arrow/space keyboard accessibility on sliders, checkboxes, or buttons inside modals!
      if (
        inActiveGameplay &&
        !inFormControl &&
        ["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"].includes(e.code)
      ) {
        e.preventDefault();
      }
      // Allow M mute toggle ANYWHERE except when typing/selecting inside text/select/input controls (Game P2-8!)
      const inTextOrSelect =
        e.target instanceof HTMLElement && Boolean(e.target.closest("input, select, textarea"));
      if (!e.repeat && !inTextOrSelect && (this.sim.started || this.titleSettingsOpen) && e.code === "KeyM") {
        this._toggleMute();
        return;
      }
      const onButton = e.target instanceof HTMLButtonElement;
      if (!this.sim.started) {
        if (this.titleSettingsOpen) {
          if (!e.repeat && e.code === "Escape") {
            e.preventDefault();
            this._closeTitleSettings();
          }
          return;
        }
        if (!e.repeat && !onButton && (e.code === "Enter" || e.code === "Space") && this.renderer.loaded) {
          e.preventDefault();
          this._startGame();
        }
        return;
      }
      if (this.sim.hypothermiaFailed) {
        // Unconditionally block Space/Enter during repeat OR 350ms collapse grace EVEN when #btn-retry-hypo has focus!
        if (e.code === "Enter" || e.code === "Space") {
          if (e.repeat || performance.now() - this.hypoShownAtMs <= 350) {
            e.preventDefault();
            return;
          }
          if (!onButton) {
            e.preventDefault();
            this._restartGame();
          }
        }
        return;
      }
      if (this.sim.expeditionSummaryOpen) {
        if (!e.repeat && (e.code === "Escape" || (!onButton && e.code === "Enter"))) {
          e.preventDefault();
          this._closeSummary();
        }
        return;
      }
      if (!e.repeat) {
        if (e.code === "Escape") {
          // Guard double-ESC pointerlockchange race (when ESC exits pointer lock & fires keydown inside 240ms)
          if (this.sim.paused && performance.now() - this.lastLockExitPauseMs < 240) {
            return;
          }
          this._togglePause();
          return;
        }
        if (this.sim.paused) return;
        const bufMs = performance.now() + 100;
        if (e.code === "KeyE") this.pendingInteractUntil = bufMs;
        if (e.code === "Space") this.pendingSpaceUntil = bufMs;
        if (this.debugMode && e.code === "KeyC") this.renderer.setClayMode(!this.renderer.clayMode);
        if (this.debugMode && e.code === "KeyH") this.hud.setHidden(!this.hud.hidden);
      }
      if (!this.sim.paused) this.keys.add(e.code);
    });

    on(window, "keyup", (e) => {
      this.keys.delete(e.code);
    });

    on(window, "blur", () => {
      this.keys.clear();
      this.mouseDown = false;
      if (!this.automatedCapture && this.sim.started && !this.sim.paused && !this.sim.hypothermiaFailed && !this.sim.expeditionSummaryOpen) {
        this._setPaused(true);
      }
    });

    on(this.canvas, "contextmenu", (e) => e.preventDefault());

    on(this.canvas, "mousedown", (e) => {
      if (this.renderer.contextLost || !this.sim.started || this.sim.paused || this.sim.hypothermiaFailed || this.sim.expeditionSummaryOpen) return;
      this._setInputMode("keyboard");
      this.audio.init();
      this.dragMoved = false;
      this.mouseDownX = e.clientX;
      this.mouseDownY = e.clientY;
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      this.lockAcquireClick = false;
      const now = performance.now();
      if (e.button === 0) {
        this.mouseDown = true;
        this._mouseDownAtMs = now;
        this.mouseDownLocked = document.pointerLockElement === this.canvas;
        if (this.mouseDownLocked) {
          // Immediate zero-latency FPS LMB scoop/mallet (with 100ms input buffer!) when Pointer Lock is active!
          this.pendingClickUntil = now + 100;
        } else if (
          !this.automatedCapture &&
          !this._pointerLockFallback &&
          !this._pointerLockAutoAttempted &&
          now >= this._plCooldownUntilMs &&
          this.canvas.requestPointerLock
        ) {
          // Attempt Pointer Lock once cooldown clears; if rejected cleanly fall back to unlocked LMB without eating subsequent clicks!
          this.lockAcquireClick = true;
          this._pointerLockAutoAttempted = true;
          try {
            const pl = this.canvas.requestPointerLock();
            if (pl && typeof pl.catch === "function") {
              pl.catch(() => {
                if (performance.now() < this._plCooldownUntilMs) {
                  this._pointerLockAutoAttempted = false;
                } else {
                  this._pointerLockFallback = true;
                }
              });
            }
          } catch {
            this._pointerLockFallback = true;
          }
        }
      }
    });

    on(window, "mouseup", (e) => {
      if (this.renderer.contextLost) {
        this.mouseDown = false;
        this.lockAcquireClick = false;
        return;
      }
      if (e.button === 0) {
        const wasDown = this.mouseDown;
        const wasLockAcquire = this.lockAcquireClick;
        const heldMs = performance.now() - this._mouseDownAtMs;
        this.mouseDown = false;
        this.lockAcquireClick = false;
        // Clean unlocked tap (<=6px travel, <170ms hold) when NOT acquiring lock triggers scoop/mallet; longer holds shovel continuously; drag ONLY rotates camera!
        if (
          wasDown &&
          !this.mouseDownLocked &&
          !wasLockAcquire &&
          !this.dragMoved &&
          heldMs < 170 &&
          this.sim.started &&
          !this.sim.paused &&
          !this.sim.hypothermiaFailed &&
          !this.sim.expeditionSummaryOpen
        ) {
          this.pendingClickUntil = performance.now() + 100;
        }
      }
    });

    on(window, "mousemove", (e) => {
      if (this.renderer.contextLost || !this.sim.started || this.sim.paused || this.sim.hypothermiaFailed || this.sim.expeditionSummaryOpen) return;
      const locked = document.pointerLockElement === this.canvas;
      if (locked || (this.mouseDown && (e.buttons & 1) === 1)) {
        let rawDx;
        let rawDy;
        if (locked) {
          rawDx = e.movementX;
          rawDy = e.movementY;
        } else {
          // Strict CSS-pixel delta in unlocked drag mode (zero HiDPI physical-vs-CSS scale mismatch!)
          rawDx = e.clientX - this.lastClientX;
          rawDy = e.clientY - this.lastClientY;
          const travel = Math.hypot(e.clientX - this.mouseDownX, e.clientY - this.mouseDownY);
          if (travel > 6 || Math.abs(rawDx) + Math.abs(rawDy) > 6) {
            this.dragMoved = true;
          }
        }
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
        const dy = this.invertY ? -rawDy : rawDy;
        this.sim.applyMouseLook(rawDx * this.mouseSensitivity, dy * this.mouseSensitivity);
      }
    });
  }

  async _boot() {
    if (this.booting) return;
    this.booting = true;
    this.loadError = null;
    const btn = document.getElementById("btn-start");
    if (btn) {
      btn.textContent = "LOADING SANCTUARY...";
      btn.disabled = true;
    }
    try {
      const colliders = await this.renderer.loadAssets();
      if (this.disposed) return;
      this.sim.setWorldColliders(colliders);
      this.lastFrameMs = performance.now();
      if (btn) {
        btn.textContent = "ENTER THE STORM";
        btn.disabled = false;
        if (!this.sim.started) btn.focus();
      }
      this._rafId = requestAnimationFrame((now) => this._loop(now));
    } catch (err) {
      this.loadError = String(err);
      if (btn) {
        btn.textContent = "LOAD ERROR — RETRY";
        btn.disabled = false;
      }
    } finally {
      this.booting = false;
    }
  }

  _pollGamepadEdges(rawDt) {
    if (this.renderer.contextLost) return null;
    const pads = navigator.getGamepads ? navigator.getGamepads() : null;
    let gp = null;
    if (pads) {
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p && p.connected) {
          gp = p;
          break;
        }
      }
    }
    if (!gp) {
      // Clear stale button snapshot & nav repeat timers on disconnect so reconnecting never drops the first button edge!
      this._prevGpButtons = null;
      this._gpNavState.dirY = 0;
      this._gpNavState.dirX = 0;
      return null;
    }
    const inActiveGameplay =
      this.sim.started && !this.sim.paused && !this.sim.hypothermiaFailed && !this.sim.expeditionSummaryOpen;
    // Detect active gamepad input (sticks or buttons) to switch HUD glyphs dynamically to [X] / A/RT / LB/RB!
    const rawLx = gp.axes[0] || 0;
    const rawLy = gp.axes[1] || 0;
    const rawRx = gp.axes[2] || 0;
    const rawRy = gp.axes[3] || 0;
    const lMagCheck = Math.hypot(rawLx, rawLy);
    const rMag = Math.hypot(rawRx, rawRy);
    let anyBtnPressed = false;
    const btnLen = Math.min(this._prevGpButtonsBuf.length, gp.buttons.length);
    for (let i = 0; i < btnLen; i++) {
      if (gp.buttons[i]?.pressed) {
        anyBtnPressed = true;
        break;
      }
    }
    if (anyBtnPressed || lMagCheck > 0.20 || rMag > 0.20) {
      this._setInputMode("gamepad");
    }
    // Radial rescaled right-stick deadzone with smooth quadratic response curve!
    if (rMag > 0.16 && inActiveGameplay) {
      const norm = Math.min(1, (rMag - 0.16) / 0.84);
      const curved = Math.pow(norm, 1.6);
      const rx = (rawRx / rMag) * curved;
      const ry = (rawRy / rMag) * curved;
      const lookScale = 440 * rawDt * this.mouseSensitivity;
      this.sim.applyMouseLook(rx * lookScale, (this.invertY ? -ry : ry) * lookScale);
    }
    const prev = this._prevGpButtons;
    const pressed = (idx) => Boolean(gp.buttons[idx]?.pressed);
    const edge = (idx) => pressed(idx) && !(prev && prev[idx]);
    const now = performance.now();
    // Helper: D-pad focus & value adjustment inside visible Pause / Summary / Title modals!
    const stepModalFocus = (overlayId, dir) => {
      const root = document.getElementById(overlayId);
      if (!root) return;
      const items = Array.from(root.querySelectorAll("button, input, select")).filter(
        (el) => !el.disabled && el.offsetParent !== null
      );
      if (items.length === 0) return;
      const curIdx = items.indexOf(document.activeElement);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + dir + items.length) % items.length;
      items[nextIdx].focus();
    };
    const adjustFocusedControl = (dir) => {
      const el = document.activeElement;
      if (!el) return false;
      if (el instanceof HTMLInputElement && el.type === "range") {
        const step = parseFloat(el.step) || 0.1;
        const min = parseFloat(el.min);
        const max = parseFloat(el.max);
        const next = Math.max(min, Math.min(max, (parseFloat(el.value) || 0) + dir * step));
        el.value = String(Number(next.toFixed(2)));
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      if (el instanceof HTMLInputElement && el.type === "checkbox") {
        el.checked = !el.checked;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      if (el instanceof HTMLSelectElement) {
        const idx = (el.selectedIndex + dir + el.options.length) % el.options.length;
        el.selectedIndex = idx;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      return false;
    };

    // Left-Stick + D-Pad unified modal navigation with 350ms initial hold delay and 100ms repeat cadence (Game P1-14!)
    const nav = this._gpNavState;
    const rawDirY = (pressed(12) || rawLy < -0.55) ? -1 : (pressed(13) || rawLy > 0.55) ? 1 : 0;
    const rawDirX = (pressed(14) || rawLx < -0.55) ? -1 : (pressed(15) || rawLx > 0.55) ? 1 : 0;
    let navStepY = 0;
    let navStepX = 0;
    if (!inActiveGameplay) {
      if (rawDirY !== 0) {
        if (rawDirY !== nav.dirY) {
          nav.dirY = rawDirY;
          nav.nextYAt = now + 350;
          navStepY = rawDirY;
        } else if (now >= nav.nextYAt) {
          nav.nextYAt = now + 100;
          navStepY = rawDirY;
        }
      } else {
        nav.dirY = 0;
      }
      if (rawDirX !== 0) {
        if (rawDirX !== nav.dirX) {
          nav.dirX = rawDirX;
          nav.nextXAt = now + 350;
          navStepX = rawDirX;
        } else if (now >= nav.nextXAt) {
          nav.nextXAt = now + 100;
          navStepX = rawDirX;
        }
      } else {
        nav.dirX = 0;
      }
    } else {
      nav.dirY = 0;
      nav.dirX = 0;
    }

    // Modal & title navigation via D-pad OR Left Stick, A (0), B (1), Y (3), Back/Select (8), Start (9) — NO single-tap X wipe!
    if (!this.sim.started) {
      if (this.titleSettingsOpen) {
        if (navStepY !== 0) stepModalFocus("pause-overlay", navStepY);
        else if (navStepX !== 0) adjustFocusedControl(navStepX);
        else if (edge(1) || edge(9)) this._closeTitleSettings(true);
        else if (edge(3) || edge(8)) this._toggleMute();
        else if (edge(0)) {
          const act = document.activeElement;
          if (act instanceof HTMLButtonElement && act.id === "btn-mute-pause") this._toggleMute();
          else if (act instanceof HTMLInputElement && act.type === "range") {
            // Stay in settings when pressing A on range slider
          } else if (act instanceof HTMLInputElement && act.type === "checkbox") adjustFocusedControl(1);
          else if (act instanceof HTMLSelectElement) adjustFocusedControl(1);
          else this._closeTitleSettings(true);
        }
      } else {
        if (navStepX < 0 || navStepY < 0) stepModalFocus("title-overlay", -1);
        else if (navStepX > 0 || navStepY > 0) stepModalFocus("title-overlay", 1);
        else if (edge(0)) {
          const act = document.activeElement;
          if (act instanceof HTMLButtonElement && act.id === "btn-title-settings") this._openTitleSettings();
          else if (this.renderer.loaded) this._startGame();
        } else if (edge(9) && this.renderer.loaded) {
          this._startGame();
        }
      }
    } else if (this.sim.hypothermiaFailed) {
      if (edge(8)) this._toggleMute();
      else if ((edge(0) || edge(9)) && now - this.hypoShownAtMs > 350) this._restartGame();
    } else if (this.sim.expeditionSummaryOpen) {
      if (edge(8)) this._toggleMute();
      else if (navStepY !== 0) stepModalFocus("summary-overlay", navStepY);
      else if (edge(1) || edge(9)) this._closeSummary(true);
      else if (edge(0)) {
        const act = document.activeElement;
        if (act instanceof HTMLButtonElement && act.id === "btn-summary-replay") this._restartGame();
        else this._closeSummary(true);
      }
    } else {
      if (edge(9)) this._togglePause(true);
      else if (this.sim.paused) {
        if (navStepY !== 0) stepModalFocus("pause-overlay", navStepY);
        else if (navStepX !== 0) adjustFocusedControl(navStepX);
        else if (edge(1)) this._setPaused(false, false, true);
        else if (edge(3) || edge(8)) this._toggleMute();
        else if (edge(0)) {
          const act = document.activeElement;
          if (act instanceof HTMLButtonElement && act.id === "btn-restart-pause") this._restartGame();
          else if (act instanceof HTMLButtonElement && act.id === "btn-mute-pause") this._toggleMute();
          else if (act instanceof HTMLInputElement && act.type === "range") {
            // Do NOT unpause when pressing A on a focused range slider (use D-pad/Stick Left/Right to tune, B/Start to resume!)
          } else if (act instanceof HTMLInputElement && act.type === "checkbox") adjustFocusedControl(1);
          else if (act instanceof HTMLSelectElement) adjustFocusedControl(1);
          else this._setPaused(false, false, true);
        }
      } else if (inActiveGameplay) {
        if (edge(8)) this._toggleMute();
        if (edge(0) || edge(7)) this.pendingSpaceUntil = now + 100;
        if (edge(2)) this.pendingInteractUntil = now + 100;
      }
    }
    this._prevGpButtonsBuf.fill(0);
    for (let i = 0; i < btnLen; i++) {
      this._prevGpButtonsBuf[i] = gp.buttons[i]?.pressed ? 1 : 0;
    }
    this._prevGpButtons = this._prevGpButtonsBuf;
    return gp;
  }

  _collectInput(consumeEdges, gp = null) {
    const now = performance.now();
    const hasSpace = now <= this.pendingSpaceUntil;
    const hasClick = now <= this.pendingClickUntil;
    const hasInteract = now <= this.pendingInteractUntil;
    // Continuous radial-deadzoned analog left stick (supports smooth partial-tilt walking!)
    let moveX = 0;
    let moveZ = 0;
    if (gp) {
      const lx = gp.axes[0] || 0;
      const ly = gp.axes[1] || 0;
      const lMag = Math.hypot(lx, ly);
      if (lMag > 0.16) {
        const sc = Math.min(1, (lMag - 0.16) / 0.84);
        moveX = (lx / lMag) * sc;
        moveZ = (-ly / lMag) * sc;
      }
    }
    const unlockedHoldShovel =
      this.mouseDown &&
      !this.mouseDownLocked &&
      !this.lockAcquireClick &&
      !this.dragMoved &&
      now - this._mouseDownAtMs >= 170;
    const out = this._inputOut;
    out.forward = this.keys.has("KeyW") || this.keys.has("ArrowUp");
    out.backward = this.keys.has("KeyS") || this.keys.has("ArrowDown");
    out.left = this.keys.has("KeyA");
    out.right = this.keys.has("KeyD");
    out.moveX = moveX;
    out.moveZ = moveZ;
    out.turnLeft = this.keys.has("ArrowLeft") || this.keys.has("KeyQ");
    out.turnRight = this.keys.has("ArrowRight") || this.keys.has("KeyZ");
    out.pitchUp = this.keys.has("KeyR") || this.keys.has("PageUp");
    out.pitchDown = this.keys.has("KeyF") || this.keys.has("PageDown");
    out.lookSens = this.mouseSensitivity;
    out.invertY = this.invertY;
    out.sprint = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || Boolean(gp?.buttons[10]?.pressed);
    out.shovel =
      this.keys.has("Space") ||
      (this.mouseDown && this.mouseDownLocked) ||
      unlockedHoldShovel ||
      Boolean(gp?.buttons[0]?.pressed) ||
      Boolean(gp?.buttons[7]?.pressed);
    out.spacePressed = consumeEdges ? hasSpace : false;
    out.primaryClick = consumeEdges ? hasClick : false;
    out.interactHeld = this.keys.has("KeyE") || Boolean(gp?.buttons[2]?.pressed);
    out.interactPressed = consumeEdges ? hasInteract : false;
    out.damperDown = this.keys.has("BracketLeft") || Boolean(gp?.buttons[4]?.pressed);
    out.damperUp = this.keys.has("BracketRight") || Boolean(gp?.buttons[5]?.pressed);
    return out;
  }

  _loop(nowMs) {
    if (this.disposed) return;
    const dtMs = Math.max(1.0, nowMs - this.lastFrameMs);
    const rawDt = Math.min(0.08, dtMs / 1000);
    this.lastFrameMs = nowMs;
    this.fps = this.fps * 0.9 + (1 / rawDt) * 0.1;
    this.frameCount++;
    const activeGameplayFrame =
      this.sim.started &&
      !this.sim.paused &&
      !this.sim.hypothermiaFailed &&
      !this.sim.expeditionSummaryOpen &&
      !this.renderer.captureFreeze &&
      !this.renderer.contextLost &&
      !this.wasContextLost &&
      !this.renderer.justRestored &&
      !document.hidden;
    if (!activeGameplayFrame) {
      this.perfCooldownUntilMs = Math.max(this.perfCooldownUntilMs, nowMs + (this.renderer.captureFreeze ? 250 : 180));
    } else if (nowMs >= this.perfCooldownUntilMs) {
      const bucket = Math.min(500, Math.max(0, Math.round(dtMs)));
      this.frameHist[bucket]++;
      this.frameHistTotal++;
      if (dtMs > this.gameplayMaxFrameMs) this.gameplayMaxFrameMs = dtMs;
      if (dtMs > 50) {
        this.spikeCount++;
        if (this.spikeLog.length < 12) {
          this.spikeLog.push({
            ms: Number(dtMs.toFixed(1)),
            t: Number(this.sim.time.toFixed(2)),
            act: this.sim.act,
            stage: this.sim.tent.stage,
            stakes: this.sim.tent.stakesCount,
            inTent: this.sim.player.insideTent,
            prevSimMs: Number((this._lastSimMs || 0).toFixed(1)),
            prevAudMs: Number((this._lastAudMs || 0).toFixed(1)),
            prevRenderMs: Number((this._lastRenderCpuMs || 0).toFixed(1)),
            prevHudMs: Number((this._lastHudMs || 0).toFixed(1)),
            sunSh: Boolean(this.renderer._sunShadowUpdatedThisFrame),
            intSh: Boolean(this.renderer._intShadowUpdatedThisFrame),
            spillSh: Boolean(this.renderer._spillShadowUpdatedThisFrame),
          });
        }
      }
    }

    // Freeze simulation, audio & pointer lock cleanly on WebGL context loss (even sub-frame loss+restore resets perf timers!)
    if (this.renderer.contextLost) {
      if (!this.wasContextLost) {
        this.wasContextLost = true;
        this.keys.clear();
        this.mouseDown = false;
        this.audio.setPaused(true);
        if (document.pointerLockElement === this.canvas) {
          document.exitPointerLock?.();
        }
        const msg = "Graphics context interrupted — pausing safely until GPU restores.";
        this.hud.showSystemWarning(msg);
      }
      this._rafId = requestAnimationFrame((next) => this._loop(next));
      return;
    } else if (this.wasContextLost || this.renderer.justRestored) {
      // Canvas webglcontextrestored listener already invoked renderer.handleContextRestored(); clear timers cleanly!
      this.wasContextLost = false;
      this.renderer.justRestored = false;
      this.lastFrameMs = performance.now();
      this.perfCooldownUntilMs = performance.now() + 140;
      this.hud.clearSystemWarning();
      if (!this.sim.paused) this.audio.setPaused(false);
    }

    const gp = this._pollGamepadEdges(rawDt);
    const tSim0 = performance.now();
    const fixedDt = CONFIG.physics.fixedDt;
    if (!this.sim.started) {
      this.sim.stepTitleIdle(rawDt);
    } else if (!this.sim.paused && !this.sim.expeditionSummaryOpen && !this.renderer.captureFreeze) {
      this.accumulator = Math.min(fixedDt * 4, this.accumulator + rawDt);
      let steps = 0;
      while (this.accumulator >= fixedDt && steps < 4) {
        // Genuine 100ms consumed-action input buffer: keep pending edges alive until ACTUALLY consumed or expired!
        const consumed = this.sim.step(fixedDt, this._collectInput(true, gp));
        if (consumed?.interact) this.pendingInteractUntil = 0;
        if (consumed?.click) this.pendingClickUntil = 0;
        if (consumed?.space) this.pendingSpaceUntil = 0;
        this.accumulator -= fixedDt;
        steps++;
      }
      // Auto-release Pointer Lock & smoothly duck audio on hypothermia collapse!
      if (this.sim.hypothermiaFailed && !this.wasHypothermia) {
        this.wasHypothermia = true;
        this.hypoShownAtMs = performance.now();
        this.keys.clear();
        this.mouseDown = false;
        this.audio.setHypothermiaDuck(true);
        if (document.pointerLockElement === this.canvas) {
          document.exitPointerLock?.();
        }
      }
      // Open Expedition Summary modal cleanly, softly duck ambient loops while keeping AudioContext running so playSanctuaryChord() rings out in full! (Game P1-2)
      if (this.sim.expeditionSummaryOpen && !this.wasSummary) {
        this.wasSummary = true;
        this.keys.clear();
        this.mouseDown = false;
        this.audio.setSummaryDuck(true);
        this.hud.setSummary(true, this.sim);
        if (document.pointerLockElement === this.canvas) {
          document.exitPointerLock?.();
        }
      }
    }
    this._lastSimMs = performance.now() - tSim0;

    const alpha =
      this.sim.started && !this.sim.paused && !this.sim.expeditionSummaryOpen && !this.renderer.captureFreeze
        ? this.accumulator / fixedDt
        : 1.0;
    const tAud0 = performance.now();
    const simFrozen = this.sim.paused || this.sim.expeditionSummaryOpen || this.renderer.captureFreeze;
    if (!simFrozen) {
      this.audio.update(rawDt, this.sim);
    }
    this._lastAudMs = performance.now() - tAud0;
    const tR0 = performance.now();
    this.renderer.update(rawDt, this.sim, alpha);
    const tR1 = performance.now();
    this.hud.update(this.sim);
    this._lastRenderCpuMs = tR1 - tR0;
    this._lastHudMs = performance.now() - tR1;
    if (activeGameplayFrame && nowMs >= this.perfCooldownUntilMs) {
      const cpuTotal = (this._lastSimMs || 0) + (this._lastAudMs || 0) + this._lastRenderCpuMs + this._lastHudMs;
      if (cpuTotal > this.gameplayMaxCpuFrameMs) {
        this.gameplayMaxCpuFrameMs = cpuTotal;
        this.maxCpuSpike = {
          cpuMs: Number(cpuTotal.toFixed(1)),
          simMs: Number((this._lastSimMs || 0).toFixed(1)),
          audMs: Number((this._lastAudMs || 0).toFixed(1)),
          renderMs: Number((this._lastRenderCpuMs || 0).toFixed(1)),
          hudMs: Number((this._lastHudMs || 0).toFixed(1)),
          t: Number(this.sim.time.toFixed(2)),
          act: this.sim.act,
          stage: this.sim.tent.stage,
          inTent: this.sim.player.insideTent,
          sunSh: Boolean(this.renderer._sunShadowUpdatedThisFrame),
          intSh: Boolean(this.renderer._intShadowUpdatedThisFrame),
          spillSh: Boolean(this.renderer._spillShadowUpdatedThisFrame),
        };
      }
    }
    this._rafId = requestAnimationFrame((next) => this._loop(next));
  }

  _computePercentileFrameMs(pct) {
    if (this.frameHistTotal === 0) return Number((1000 / Math.max(1, this.fps)).toFixed(1));
    const target = Math.ceil(this.frameHistTotal * pct);
    let acc = 0;
    for (let b = 0; b < this.frameHist.length; b++) {
      acc += this.frameHist[b];
      if (acc >= target) return b;
    }
    return 500;
  }

  checkSnowParity() {
    // Verify 100% CPU/GPU vertex Y parity WITHOUT mutating snow.lastNormalUpdate into the future!
    const savedLastUpdate = this.snow.lastNormalUpdate;
    const monoNow = performance.now() * 0.001;
    this.snow.update(monoNow + 1.0, true);
    this.snow.lastNormalUpdate = Math.min(savedLastUpdate, monoNow);
    const pos = this.snow.geometry.attributes.position;
    let maxErr = 0;
    let mismatchCount = 0;
    for (let i = 0; i < pos.count; i++) {
      const want = this.snow.baseTerrain[i] + this.snow.snowDepth[i];
      const err = Math.abs(pos.getY(i) - want);
      if (err > maxErr) maxErr = err;
      if (err > 1e-4) mismatchCount++;
    }
    return { maxErr: Number(maxErr.toFixed(6)), mismatchCount, totalVerts: pos.count };
  }

  getTelemetry() {
    const gpP99 = this._computePercentileFrameMs(0.99);
    const gpP999 = this._computePercentileFrameMs(0.999);
    const gpMax = Number(this.gameplayMaxFrameMs.toFixed(1));
    const gpMaxCpu = Number(this.gameplayMaxCpuFrameMs.toFixed(1));
    return {
      ...this.sim.getTelemetry(),
      fps: Number(this.fps.toFixed(1)),
      p99FrameMs: gpP99,
      maxFrameMs: gpMax,
      gameplayP99FrameMs: gpP99,
      gameplayP999FrameMs: gpP999,
      gameplayMaxFrameMs: gpMax,
      gameplayMaxCpuFrameMs: gpMaxCpu,
      maxCpuSpike: this.maxCpuSpike || null,
      frameHistTotal: this.frameHistTotal,
      spikeCount: this.spikeCount,
      spikeLog: this.spikeLog,
      frameCount: this.frameCount,
      loaded: this.renderer.loaded,
      loadError: this.loadError,
      clayMode: this.renderer.clayMode,
      cameraFov: Number(this.renderer.camera.fov.toFixed(1)),
      snowMass: Number(this.snow.getTotalSnowMass().toFixed(4)),
      blizzardAddedMass: Number((this.snow.blizzardAddedMass || 0).toFixed(4)),
      airPumpVisible: Boolean(this.renderer.airPumpMesh?.visible),
      shovelAimProjected: this.renderer.getProjectedPoint(this.sim.player.shovelAim),
      rendererInfo: {
        geometries: this.renderer.renderer.info.memory.geometries,
        textures: this.renderer.renderer.info.memory.textures,
        programs: this.renderer.renderer.info.programs ? this.renderer.renderer.info.programs.length : 0,
        calls: this.renderer._lastSceneCalls || this.renderer.renderer.info.render.calls,
        triangles: this.renderer._lastSceneTris || this.renderer.renderer.info.render.triangles,
      },
    };
  }

  setCameraPreset(presetId) {
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 550;
    return this.renderer.setCameraPreset(presetId);
  }

  setClayMode(enabled) {
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 550;
    this.renderer.setClayMode(enabled);
  }

  setHudHidden(hidden) {
    this.hud.setHidden(hidden);
  }

  setCaptureFreeze(flag) {
    this.lastFrameMs = performance.now();
    this.perfCooldownUntilMs = this.lastFrameMs + 250;
    this.renderer.captureFreeze = Boolean(flag);
  }
}

const appInstance = new BlizzardHearthApp();
if (appInstance.debugMode || appInstance.automatedCapture) {
  window.app = appInstance;
}
