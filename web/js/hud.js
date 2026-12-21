/**
 * Minimalist AAA Expedition Alpine HUD & Editorial Overlays (Round 7 Studio Overhaul):
 * - Strictly hidden on Title Screen (`display:none` in CSS + `inert` on dismissed title & inactive canvas)
 * - Passive `[AIM]` / `stove_locked` prompts keep reticle unlocked & muted slate (never fake-active amber!)
 * - Alert `.is-danger` pulsing trim on SMOKE! / OVERFIRE / LOW FUEL stove states
 * - Frost vignette responds accurately to real `envTemp` + `warmth`
 * - Deduplicates redundant Toast banners when Objective or live `[E]` prompt already states the exact callout
 */
export class BlizzardHUD {
  constructor() {
    this.els = {
      hudRoot: document.getElementById("hud-root"),
      canvas: document.getElementById("game-canvas"),
      titleOverlay: document.getElementById("title-overlay"),
      pauseOverlay: document.getElementById("pause-overlay"),
      pauseEyebrow: document.getElementById("pause-eyebrow"),
      hypoOverlay: document.getElementById("hypo-overlay"),
      summaryOverlay: document.getElementById("summary-overlay"),
      summaryStats: document.getElementById("summary-stats"),
      btnStart: document.getElementById("btn-start"),
      btnTitleSettings: document.getElementById("btn-title-settings"),
      btnResume: document.getElementById("btn-resume"),
      btnRestartPause: document.getElementById("btn-restart-pause"),
      btnRetryHypo: document.getElementById("btn-retry-hypo"),
      btnSummaryContinue: document.getElementById("btn-summary-continue"),
      btnMutePause: document.getElementById("btn-mute-pause"),
      reticle: document.getElementById("center-reticle"),
      actBadge: document.getElementById("act-badge"),
      objTitle: document.getElementById("obj-title"),
      objSub: document.getElementById("obj-sub"),
      objProgTrack: document.getElementById("obj-prog-track"),
      objProgFill: document.getElementById("obj-prog-fill"),
      meterWarmth: document.getElementById("meter-warmth"),
      trackWarmth: document.getElementById("track-warmth"),
      valWarmth: document.getElementById("val-warmth"),
      meterStamina: document.getElementById("meter-stamina"),
      trackStamina: document.getElementById("track-stamina"),
      valStamina: document.getElementById("val-stamina"),
      telemetryBar: document.querySelector(".telemetry-bar"),
      valTentTemp: document.getElementById("val-tent-temp"),
      valStorm: document.getElementById("val-storm"),
      pillExtra: document.getElementById("pill-extra"),
      icoExtra: document.getElementById("ico-extra"),
      valExtraLabel: document.getElementById("val-extra-label"),
      valExtra: document.getElementById("val-extra"),
      valMeta: document.getElementById("val-meta"),
      promptBox: document.getElementById("interact-prompt"),
      promptKey: document.getElementById("prompt-key"),
      promptText: document.getElementById("prompt-text"),
      toastBox: document.getElementById("toast-banner"),
      systemWarning: document.getElementById("system-warning"),
      frostVignette: document.getElementById("frost-vignette"),
      warmVignette: document.getElementById("warm-vignette"),
      smokeVignette: document.getElementById("smoke-vignette"),
      sanctuaryBadge: document.getElementById("sanctuary-badge"),
      srAnnouncer: document.getElementById("sr-announcer"),
      valBuff: document.getElementById("val-buff"),
    };
    this.hidden = true;
    this.inputMode = "keyboard";
    this._lastMuted = false;
    this._isTitleSettings = false;
    this.els.hudRoot.style.display = "none";
    this._cache = {};
  }

  _announce(msg) {
    if (!this.els.srAnnouncer || !msg || this._cache.srMsg === msg) return;
    this._cache.srMsg = msg;
    this.els.srAnnouncer.textContent = msg;
  }

  _syncModalInputLabels() {
    const isGp = this.inputMode === "gamepad";
    if (this.els.btnMutePause) {
      const keyLbl = isGp ? "BACK" : "M";
      this.els.btnMutePause.textContent = this._lastMuted ? `AUDIO: MUTED (${keyLbl})` : `AUDIO: ON (${keyLbl})`;
    }
    if (this.els.btnRetryHypo) {
      this.els.btnRetryHypo.textContent = isGp ? "TRY AGAIN (A / START)" : "TRY AGAIN (ENTER)";
    }
  }

  setInputMode(mode) {
    const next = mode === "gamepad" ? "gamepad" : "keyboard";
    if (this.inputMode === next) return;
    this.inputMode = next;
    delete this._cache.objTitle;
    delete this._cache.objSub;
    delete this._cache.toastText;
    delete this._cache.pKey;
    delete this._cache.pText;
    this._syncModalInputLabels();
  }

  _remapGlyphs(text) {
    const raw = String(text ?? "");
    if (this.inputMode !== "gamepad") return raw;
    return raw
      .replace(/\[HOLD E\]/g, "[HOLD X]")
      .replace(/\[E\]/g, "[X]")
      .replace(/\[SPACE \/ CLICK\]/g, "[A / RT]")
      .replace(/\[SPACE\]/g, "[A / RT]")
      .replace(/\bSPACE or Click\b/g, "A or RT")
      .replace(/\[\s*\/\s*\]/g, "[LB / RB]")
      .replace(/\[\s+\]/g, "[LB / RB]")
      .replace(/\bwith \]\b|\bwith \](?=[.,!?;:\s]|$)/g, "with [RB]")
      .replace(/\bwith \[\b|\bwith \[(?=[.,!?;:\s]|$)/g, "with [LB]");
  }

  _remapPromptKey(key) {
    const raw = String(key ?? "");
    if (this.inputMode !== "gamepad") return raw;
    if (raw === "E") return "X";
    if (raw === "HOLD E") return "HOLD X";
    if (raw === "E / SPACE / CLICK") return "X / A / RT";
    if (raw === "SPACE / CLICK" || raw === "SPACE") return "A / RT";
    if (raw === "[ / ]" || raw === "[ ]") return "LB / RB";
    if (raw === "E / [ ]") return "X / LB RB";
    return raw;
  }

  _setText(key, el, val) {
    if (!el || this._cache[key] === val) return;
    this._cache[key] = val;
    el.textContent = val;
  }

  setHidden(hide) {
    this.hidden = Boolean(hide);
    this.els.hudRoot.style.display = this.hidden ? "none" : "block";
  }

  showSystemWarning(msg) {
    if (!this.els.systemWarning) return;
    this._setText("sysWarnText", this.els.systemWarning, msg);
    this.els.systemWarning.classList.add("is-visible");
  }

  clearSystemWarning() {
    if (!this.els.systemWarning) return;
    this.els.systemWarning.classList.remove("is-visible");
  }

  reset() {
    this._cache = {};
    this.clearSystemWarning();
    if (this.els.toastBox) this.els.toastBox.classList.remove("is-visible", "is-top-flush");
    if (this.els.promptBox) this.els.promptBox.classList.remove("is-visible", "is-passive");
    if (this.els.reticle) this.els.reticle.classList.remove("is-locked", "is-freeroam-hidden");
    if (this.els.sanctuaryBadge) this.els.sanctuaryBadge.classList.remove("is-visible", "is-cooling");
    if (this.els.pillExtra) this.els.pillExtra.classList.remove("is-danger");
    if (this.els.telemetryBar) this.els.telemetryBar.classList.remove("is-quiet");
    if (this.els.valBuff) {
      this.els.valBuff.textContent = "";
      this.els.valBuff.classList.remove("is-active");
    }
    if (this.els.objProgTrack) this.els.objProgTrack.classList.remove("is-visible");
    if (this.els.objProgFill) this.els.objProgFill.style.width = "0%";
    if (this.els.frostVignette) this.els.frostVignette.style.opacity = "0";
    if (this.els.warmVignette) this.els.warmVignette.style.opacity = "0";
    if (this.els.smokeVignette) this.els.smokeVignette.style.opacity = "0";
  }

  _fmtTempC(v) {
    const rounded = Math.round(v * 10) / 10;
    const safe = Object.is(rounded, -0) ? 0 : rounded;
    return `${safe >= 0 ? "+" : ""}${safe.toFixed(1)}°C`;
  }

  _setObjTitle(val) {
    const mapped = this._remapGlyphs(val);
    if (!this.els.objTitle || this._cache.objTitle === mapped) return;
    this._cache.objTitle = mapped;
    // Bind last word + key badge inside a single white-space:nowrap span so `[E]` / `[X]` NEVER orphan-wraps onto a lone line!
    const m = mapped.match(/^(.*\s)?(\S+)\s(\[[^\]]+\])$/);
    if (m) {
      this.els.objTitle.textContent = "";
      if (m[1]) this.els.objTitle.appendChild(document.createTextNode(m[1]));
      const grp = document.createElement("span");
      grp.className = "obj-nowrap";
      grp.appendChild(document.createTextNode(`${m[2]}\u00A0`));
      const badge = document.createElement("span");
      badge.className = "obj-key";
      badge.textContent = m[3];
      grp.appendChild(badge);
      this.els.objTitle.appendChild(grp);
    } else {
      this.els.objTitle.textContent = mapped;
    }
  }

  _setToastText(val) {
    const mapped = this._remapGlyphs(val);
    if (!this.els.toastBox || this._cache.toastText === mapped) return;
    this._cache.toastText = mapped;
    this.els.toastBox.textContent = "";
    // Format inline key tokens cleanly with matching .obj-key chips, bonding trailing punctuation so `press [E].` NEVER has a stray space!
    const re = /(\[(?:E|X|HOLD E|HOLD X|SPACE|A\s*\/\s*RT|LB\s*\/\s*RB|LB|RB|\s?\/\s?)\])([.,!?;:])?/g;
    let lastIdx = 0;
    let match;
    while ((match = re.exec(mapped)) !== null) {
      if (match.index > lastIdx) {
        this.els.toastBox.appendChild(document.createTextNode(mapped.slice(lastIdx, match.index)));
      }
      const token = match[1];
      const punct = match[2] || "";
      const badge = document.createElement("span");
      badge.className = "obj-key toast-key";
      badge.textContent = token;
      if (punct) {
        const grp = document.createElement("span");
        grp.className = "obj-nowrap";
        grp.appendChild(badge);
        grp.appendChild(document.createTextNode(punct));
        this.els.toastBox.appendChild(grp);
      } else {
        this.els.toastBox.appendChild(badge);
      }
      lastIdx = re.lastIndex;
    }
    if (lastIdx < mapped.length) {
      this.els.toastBox.appendChild(document.createTextNode(mapped.slice(lastIdx)));
    }
  }

  hideTitle() {
    this.els.titleOverlay.classList.add("is-hidden");
    this.els.titleOverlay.setAttribute("inert", "");
    this.setHidden(false);
    this._syncBackgroundInert();
  }

  _syncBackgroundInert() {
    const titleOpen = !this.els.titleOverlay.classList.contains("is-hidden");
    const pauseOpen = this.els.pauseOverlay.classList.contains("is-visible");
    const hypoOpen = this.els.hypoOverlay.classList.contains("is-visible");
    const summaryOpen = Boolean(this.els.summaryOverlay && this.els.summaryOverlay.classList.contains("is-visible"));
    const anyModal = titleOpen || pauseOpen || hypoOpen || summaryOpen;
    if (titleOpen) {
      if (pauseOpen || hypoOpen || summaryOpen) {
        this.els.titleOverlay.setAttribute("inert", "");
      } else {
        this.els.titleOverlay.removeAttribute("inert");
      }
    }
    if (anyModal) {
      this.els.hudRoot.setAttribute("inert", "");
      if (this.els.canvas) this.els.canvas.setAttribute("inert", "");
    } else {
      this.els.hudRoot.removeAttribute("inert");
      if (this.els.canvas) this.els.canvas.removeAttribute("inert");
    }
  }

  trapModalTab(e) {
    if (e.code !== "Tab") return false;
    const activeModal = [this.els.pauseOverlay, this.els.hypoOverlay, this.els.summaryOverlay].find(
      (ov) => ov && ov.classList.contains("is-visible")
    );
    if (!activeModal) return false;
    const focusables = Array.from(
      activeModal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')
    ).filter((el) => !el.disabled && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden");
    if (focusables.length === 0) return false;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const cur = document.activeElement;
    if (e.shiftKey) {
      if (cur === first || !activeModal.contains(cur)) {
        e.preventDefault();
        last.focus();
        return true;
      }
    } else if (cur === last || !activeModal.contains(cur)) {
      e.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }

  setPaused(paused, muted = false, isTitleSettings = false) {
    const vis = Boolean(paused);
    const titleMode = Boolean(isTitleSettings);
    this._isTitleSettings = vis && titleMode;
    const wasVis = this.els.pauseOverlay.classList.contains("is-visible");
    if (this.els.pauseEyebrow) {
      this.els.pauseEyebrow.textContent = titleMode ? "EXPEDITION SETTINGS" : "EXPEDITION PAUSED";
    }
    if (this.els.btnResume) {
      this.els.btnResume.textContent = titleMode ? "CLOSE" : "RESUME";
    }
    if (this.els.btnRestartPause) {
      this.els.btnRestartPause.style.display = titleMode ? "none" : "";
      this.els.btnRestartPause.disabled = titleMode;
    }
    this.els.pauseOverlay.classList.toggle("is-visible", vis);
    if (vis) {
      this.els.pauseOverlay.removeAttribute("inert");
      this._syncBackgroundInert();
      if (!wasVis && this.els.btnResume) {
        void this.els.pauseOverlay.offsetWidth;
        this.els.btnResume.focus();
      }
    } else {
      this.els.pauseOverlay.setAttribute("inert", "");
      this._syncBackgroundInert();
    }
    this._lastMuted = Boolean(muted);
    this._syncModalInputLabels();
  }

  setHypothermia(failed) {
    const vis = Boolean(failed);
    const wasVis = this.els.hypoOverlay.classList.contains("is-visible");
    this.els.hypoOverlay.classList.toggle("is-visible", vis);
    if (vis) {
      this.els.hypoOverlay.removeAttribute("inert");
      this._syncBackgroundInert();
      if (!wasVis && this.els.btnRetryHypo) {
        void this.els.hypoOverlay.offsetWidth;
        this.els.btnRetryHypo.focus();
      }
    } else {
      this.els.hypoOverlay.setAttribute("inert", "");
      this._syncBackgroundInert();
    }
  }

  setSummary(open, sim = null) {
    if (!this.els.summaryOverlay) return;
    const vis = Boolean(open);
    const wasVis = this.els.summaryOverlay.classList.contains("is-visible");
    this.els.summaryOverlay.classList.toggle("is-visible", vis);
    if (vis) {
      this.els.summaryOverlay.removeAttribute("inert");
      this._syncBackgroundInert();
      if (sim && this.els.summaryStats) {
        const totalSecs = Math.max(0, Math.round(sim.time));
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        const totalSips = sim.kitchen.totalSipsTaken ?? sim.kitchen.sipsTaken;
        const rows = [
          ["SNOW CARVED", `${sim.pad.totalSnowCarved.toFixed(1)} m³ (${sim.pad.scoopsCount} scoops)`],
          ["PEAK HEARTH TEMP", this._fmtTempC(sim.peakInteriorTempC)],
          ["WARM RAMEN SIPS", String(totalSips)],
          ["PUP PETS", String(sim.dog.petsCount)],
          ["EXPEDITION TIME", `${mins}m ${secs}s`],
        ];
        this.els.summaryStats.textContent = "";
        for (const [label, value] of rows) {
          const row = document.createElement("div");
          const sp = document.createElement("span");
          sp.textContent = label;
          const st = document.createElement("strong");
          st.textContent = value;
          row.appendChild(sp);
          row.appendChild(st);
          this.els.summaryStats.appendChild(row);
        }
      }
      if (!wasVis && this.els.btnSummaryContinue) {
        void this.els.summaryOverlay.offsetWidth;
        this.els.btnSummaryContinue.focus();
      }
    } else {
      this.els.summaryOverlay.setAttribute("inert", "");
      this._syncBackgroundInert();
    }
  }

  update(sim) {
    if (!sim.started) return;
    // Always sync Hypothermia Collapse modal even if HUD was toggled hidden with debug H!
    if (this._cache.hypoFailed !== sim.hypothermiaFailed) {
      this._cache.hypoFailed = sim.hypothermiaFailed;
      this.setHypothermia(sim.hypothermiaFailed);
    }
    if (this.hidden) return;

    const obj = sim.getObjectiveSummary();
    const actText = sim.sanctuaryComplete && sim.stove.lit ? "FREE ROAM · HEARTH LIT" : obj.actLabel;
    this._setText("actBadge", this.els.actBadge, actText);
    this._setObjTitle(obj.title);
    this._setText("objSub", this.els.objSub, this._remapGlyphs(obj.sub));
    // Announce discrete objective milestone transitions ONLY (zero per-second countdown or progress spam — Game P1-13!)
    const objPhaseKey = `${obj.actLabel}|${obj.title.replace(/\([^)]*\)/g, "").trim()}`;
    if (this._cache.objPhaseKey !== objPhaseKey) {
      this._cache.objPhaseKey = objPhaseKey;
      this._announce(`${obj.actLabel}: ${this._remapGlyphs(obj.title)}`);
    }
    if (this.els.objProgTrack && this.els.objProgFill) {
      const hasProg = typeof obj.progress === "number" && Number.isFinite(obj.progress);
      if (this._cache.hasProg !== hasProg) {
        this._cache.hasProg = hasProg;
        this.els.objProgTrack.classList.toggle("is-visible", hasProg);
      }
      if (hasProg) {
        const pPct = Math.max(0, Math.min(100, Math.round(obj.progress * 100)));
        if (this._cache.objProgPct !== pPct) {
          this._cache.objProgPct = pPct;
          this.els.objProgFill.style.width = `${pPct}%`;
        }
      }
    }

    const wPct = Math.round(sim.player.warmth);
    const sPct = Math.round(sim.player.stamina);
    if (this._cache.wPct !== wPct) {
      this._cache.wPct = wPct;
      this.els.meterWarmth.style.width = `${wPct}%`;
      this.els.valWarmth.textContent = `${wPct}%`;
      if (this.els.trackWarmth) {
        this.els.trackWarmth.setAttribute("aria-valuenow", String(wPct));
        this.els.trackWarmth.setAttribute("aria-valuetext", `${wPct}% core warmth`);
      }
    }
    if (this._cache.sPct !== sPct) {
      this._cache.sPct = sPct;
      this.els.meterStamina.style.width = `${sPct}%`;
      this.els.valStamina.textContent = `${sPct}%`;
      if (this.els.trackStamina) {
        this.els.trackStamina.setAttribute("aria-valuenow", String(sPct));
        this.els.trackStamina.setAttribute("aria-valuetext", `${sPct}% stamina`);
      }
    }

    const tentT = sim.tent.stage === "inflated" ? this._fmtTempC(sim.tent.interiorTempC) : "UNPITCHED";
    this._setText("tentT", this.els.valTentTemp, tentT);

    const kmh = Math.round(18 + sim.weather.windStrength * 36);
    this._setText("storm", this.els.valStorm, `${sim.weather.ambientTempC.toFixed(0)}°C · ${kmh} km/h`);

    let extraLbl = "SCOOPS";
    let extraVal = `${sim.pad.scoopsCount} · ${sim.pad.totalSnowCarved.toFixed(1)} m³`;
    let extraDanger = false;
    if (sim.act === 2) {
      extraLbl = "BEAMS";
      extraVal = `${sim.tent.psi.toFixed(1)} PSI · ${sim.tent.stakesCount}/4`;
    } else if (sim.act >= 3) {
      const fireOut = !sim.stove.lit;
      const lowFuel = sim.stove.lit && sim.stove.fuel < 18;
      const ohVal = Math.round(sim.stove.overheat || 0);
      const highOh = sim.stove.lit && ohVal >= 75;
      extraDanger = Boolean(sim.stove.smokeWarning || sim.stove.overfire || highOh || lowFuel || fireOut);
      extraLbl = sim.stove.smokeWarning
        ? "SMOKE!"
        : highOh
          ? `OVERHEAT ${ohVal}%`
          : sim.stove.overfire
            ? (ohVal >= 40 ? `OVERFIRE ${ohVal}%` : "OVERFIRE!")
            : fireOut
              ? "FIRE OUT"
              : lowFuel
                ? "LOW FUEL"
                : ohVal >= 40
                  ? `STOVE · OH ${ohVal}%`
                  : "STOVE";
      extraVal = sim.stove.lit
        ? `${Math.round(sim.stove.tempC)}°C · FUEL ${Math.round(sim.stove.fuel)}% · AIR ${Math.round(sim.stove.damper * 100)}%`
        : sim.stove.emberGlow > 0.05
          ? `COALS ${Math.round(sim.stove.tempC)}°C`
          : "COLD";
    }
    this._setText("extraLbl", this.els.valExtraLabel, extraLbl);
    this._setText("extraVal", this.els.valExtra, extraVal);
    if (this.els.icoExtra) {
      const icoKind = sim.act === 1 ? "shovel" : sim.act === 2 ? "beams" : "stove";
      if (this._cache.icoKind !== icoKind) {
        this._cache.icoKind = icoKind;
        const p = this.els.icoExtra.querySelector("path");
        if (p) {
          p.setAttribute(
            "d",
            icoKind === "shovel"
              ? "M6.4 1.5h3.2v2.4H8.6v5.2h3.4v3.4c0 1.2-.9 2-2.2 2H6.2c-1.3 0-2.2-.8-2.2-2V9.1h3.4V3.9H6.4V1.5z"
              : icoKind === "beams"
                ? "M2 13V9a6 6 0 0 1 12 0v4h-2V9a4 4 0 0 0-8 0v4H2z"
                : "M8.5 1.8c0 2.4-3.3 3.9-3.3 7.2a3.5 3.5 0 0 0 7 0c0-2.4-1.5-4.1-2.3-5.2-.1 1.2-.8 1.8-1.4 1.8.6-1.2.6-2.5 0-3.8z"
          );
        }
      }
    }
    if (this.els.pillExtra && this._cache.extraDanger !== extraDanger) {
      this._cache.extraDanger = extraDanger;
      this.els.pillExtra.classList.toggle("is-danger", extraDanger);
    }

    // Gently auto-dim compact telemetry strip in cozy Free Roam ONLY when vitals are full & hearth is lit and safe!
    const quietRoam = Boolean(sim.sanctuaryComplete && sim.stove.lit && wPct >= 96 && sPct >= 96 && !extraDanger);
    if (this.els.telemetryBar && this._cache.quietRoam !== quietRoam) {
      this._cache.quietRoam = quietRoam;
      this.els.telemetryBar.classList.toggle("is-quiet", quietRoam);
    }

    const buffSecs = Math.ceil(sim.player.warmthBuffTimer || 0);
    if (this.els.valBuff && this._cache.buffSecs !== buffSecs) {
      const wasActive = (this._cache.buffSecs || 0) > 0;
      const nowActive = buffSecs > 0;
      this._cache.buffSecs = buffSecs;
      this.els.valBuff.textContent = nowActive ? `+${buffSecs}s` : "";
      this.els.valBuff.classList.toggle("is-active", nowActive);
      if (nowActive && !wasActive) this._announce("Warmth buff active.");
      else if (!nowActive && wasActive) this._announce("Warmth buff ended.");
    }

    const gasTag =
      sim.act >= 4 && (sim.kitchen.burnerOn || sim.kitchen.gasFuel < 96 || sim.kitchen.carriedCanister)
        ? sim.kitchen.carriedCanister
          ? ` · GAS ${Math.round(sim.kitchen.gasFuel)}% +C`
          : ` · GAS ${Math.round(sim.kitchen.gasFuel)}%`
        : "";
    const kitStr =
      sim.act === 1 && !sim.pad.cleared
        ? `SHOVEL READY${sim.audio.muted ? " · MUTE" : ""}`
        : `LOGS ${sim.player.carriedLogs}/5${gasTag}${sim.audio.muted ? " · MUTE" : ""}`;
    this._setText("meta", this.els.valMeta, kitStr);

    const hasHint = Boolean(sim.interactionHint);
    const isPassive = Boolean(sim.interactionHint?.passive);
    const isActionable = hasHint && !isPassive;
    const hideReticle = Boolean(sim.sanctuaryComplete && (!isActionable || sim.activeTarget?.id === "dog_pet"));
    if (hasHint) {
      this._setText("pKey", this.els.promptKey, this._remapPromptKey(sim.interactionHint.key));
      this._setText("pText", this.els.promptText, this._remapGlyphs(sim.interactionHint.label));
    }
    if (
      this._cache.hasHint !== hasHint ||
      this._cache.isPassive !== isPassive ||
      this._cache.hideReticle !== hideReticle
    ) {
      this._cache.hasHint = hasHint;
      this._cache.isPassive = isPassive;
      this._cache.hideReticle = hideReticle;
      this.els.promptBox.classList.toggle("is-visible", hasHint);
      this.els.promptBox.classList.toggle("is-passive", isPassive);
      this.els.reticle.classList.toggle("is-locked", isActionable && !hideReticle);
      this.els.reticle.classList.toggle("is-freeroam-hidden", hideReticle);
    }

    // Targeted per-object Toast deduplication (NEVER suppresses unrelated cross-target gameplay notifications!)
    let showToast = sim.toast.timer > 0 && Boolean(sim.toast.text);
    if (showToast) {
      const tLow = sim.toast.text.toLowerCase();
      if (hasHint && sim.activeTarget) {
        const tid = sim.activeTarget.id;
        if (
          (tid === "kitchen" && (tLow.includes("ramen ready") || tLow.includes("ramen simmering") || tLow.includes("swap at igt"))) ||
          (tid === "unroll_tent" && tLow.includes("pad cleared")) ||
          (tid === "pump_valve" && tLow.includes("tent unrolled")) ||
          (tid.startsWith("stake_") && tLow.includes("hammer each corner stake")) ||
          (tid === "stove" && (tLow.includes("ignite the wood&burn") || tLow.includes("stove fuel low"))) ||
          (tid === "door" && (tLow.includes("zip the storm door") || tLow.includes("zip shut"))) ||
          (tid === "dog_welcome" && tLow.includes("peeking through")) ||
          (tid === "rest_cot" && tLow.includes("expedition summary"))
        ) {
          showToast = false;
        }
      }
      if (showToast && obj.title) {
        const objLow = obj.title.toLowerCase();
        const keyWords = objLow.replace(/\[[^\]]+\]/g, "").trim();
        if (keyWords.length >= 10 && tLow.includes(keyWords.slice(0, 14))) {
          showToast = false;
        } else if (tLow.includes("ramen ready") && objLow.includes("sip hot ramen")) {
          // Objective card already instructs "Sip hot ramen [E]" — avoid duplicate top-right banner clutter!
          showToast = false;
        }
      }
      if (showToast && sim.sanctuaryComplete && tLow.includes("expedition summary")) {
        // Obj sub already notes resting at cot for Expedition Summary -> avoid redundant top-center banner clutter!
        showToast = false;
      }
    }
    if (showToast) this._setToastText(sim.toast.text);
    if (this._cache.showToast !== showToast) {
      this._cache.showToast = showToast;
      this.els.toastBox.classList.toggle("is-visible", showToast);
    }
    if (this._cache.toastTopFlush !== !sim.sanctuaryComplete) {
      this._cache.toastTopFlush = !sim.sanctuaryComplete;
      this.els.toastBox.classList.toggle("is-top-flush", !sim.sanctuaryComplete);
    }

    // Drive frost vignette from real ambient/interior temperature AND warmth (NEVER vanishes inside -18°C unheated tent!)
    const envTemp = sim.player.insideTent ? sim.tent.interiorTempC : sim.weather.ambientTempC;
    const coldEnvFactor = envTemp < 6.0 ? Math.min(1.0, (6.0 - envTemp) / 20.0) : 0.0;
    const frostAlpha = Math.max(0, Math.min(0.68, ((76 - sim.player.warmth) / 62) * (0.45 + 0.55 * coldEnvFactor)));
    const fStr = frostAlpha.toFixed(2);
    if (this._cache.fStr !== fStr) {
      this._cache.fStr = fStr;
      this.els.frostVignette.style.opacity = fStr;
    }

    const warmAlpha =
      sim.player.insideTent && sim.stove.lit && sim.tent.interiorTempC > 6.0
        ? Math.min(0.28, sim.stove.fireIntensity * 0.24)
        : 0.0;
    const wStr = warmAlpha.toFixed(2);
    if (this._cache.wStr !== wStr) {
      this._cache.wStr = wStr;
      this.els.warmVignette.style.opacity = wStr;
    }

    const smokeAlpha = sim.player.insideTent && sim.stove.smokeWarning ? 0.62 : 0.0;
    const smStr = smokeAlpha.toFixed(2);
    if (this.els.smokeVignette && this._cache.smStr !== smStr) {
      this._cache.smStr = smStr;
      this.els.smokeVignette.style.opacity = smStr;
    }

    if (this._cache.sanc !== sim.sanctuaryComplete) {
      this._cache.sanc = sim.sanctuaryComplete;
      this.els.sanctuaryBadge.classList.toggle("is-visible", sim.sanctuaryComplete);
    }
    if (sim.sanctuaryComplete) {
      const cooling = sim.tent.interiorTempC < 10.0 || sim.tent.doorZip < 0.80 || !sim.stove.lit;
      if (this._cache.cooling !== cooling) {
        this._cache.cooling = cooling;
        this._setText("sancTxt", this.els.sanctuaryBadge, cooling ? "HEARTH COOLING" : "SANCTUARY SEALED");
        this.els.sanctuaryBadge.classList.toggle("is-cooling", cooling);
      }
    }
  }
}
