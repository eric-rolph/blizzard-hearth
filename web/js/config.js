export const CONFIG = {
  world: {
    size: 28,
    snowGridRes: 224,
    baseSnowDepth: 0.44,
    clearedTargetDepth: 0.11,
    clearingRadius: 10.6,
    padBounds: { minX: -2.05, maxX: 2.05, minZ: -2.55, maxZ: 2.55 },
  },
  tent: {
    pos: { x: 0, y: 0, z: 0 },
    halfW: 1.66,
    halfL: 2.30,
    doorPos: { x: 0, y: 0.85, z: 2.30 },
    valvePos: { x: 1.60, y: 0.25, z: 2.42 },
    // Wide >=0.94m central walkway between IGT kitchen (x=-0.68, maxX=-0.30) and WOOD&BURN stove (x=+1.02, minX=+0.74)!
    stovePos: { x: 1.02, y: 0.0, z: 0.56 },
    kitchenPos: { x: -0.68, y: 0.0, z: 0.78 },
    rackPos: { x: -1.30, y: 0.0, z: 0.36 },
    cotLeftPos: { x: -0.96, y: 0.0, z: -1.32 },
    cotRightPos: { x: 0.96, y: 0.0, z: -1.32 },
    firewoodPos: { x: 2.76, y: 0.0, z: -1.05 },
    // Clear of BOTH exterior audit (halfW+auditR=1.86) AND entering wall audit (halfW+wt+auditR=1.92) -> ZERO violations on welcome!
    dogWindowOutsidePos: { x: 1.94, y: 0.0, z: 1.08 },
    // Warm hearth rug spot safely >= 0.85m clear of the rotated WOOD&BURN stove wings while keeping central aisle open!
    dogInsideRugPos: { x: 0.44, y: 0.0, z: -0.16 },
    stakes: [
      { id: "fl", mesh: "guyline_fl", x: -2.55, z: 2.85, label: "Front-Left Guyline Stake" },
      { id: "fr", mesh: "guyline_fr", x: 2.55, z: 2.85, label: "Front-Right Guyline Stake" },
      { id: "bl", mesh: "guyline_bl", x: -2.55, z: -2.85, label: "Back-Left Guyline Stake" },
      { id: "br", mesh: "guyline_br", x: 2.55, z: -2.85, label: "Back-Right Guyline Stake" },
    ],
  },
  player: {
    eyeHeightOutdoor: 1.56,
    eyeHeightIndoor: 1.28,
    walkSpeed: 3.1,
    sprintSpeed: 4.7,
    deepSnowSlowdown: 0.62,
    maxStamina: 100,
    maxWarmth: 100,
  },
  physics: {
    fixedDt: 1 / 60,
    targetPsi: 7.0,
    padPassRatio: 0.82,
    stoveIgnitionTempC: 185,
    stoveMaxTempC: 340,
    ambientDayC: -14.0,
    ambientNightC: -18.5,
    cozyTargetTempC: 16.0,
  },
  cameraPresets: {
    "01_whiteout_shovel": {
      pos: [2.85, 1.56, 5.15],
      target: [-0.35, 0.35, 0.15],
      fov: 48,
    },
    "02_tent_inflation_exterior": {
      pos: [4.75, 1.80, 5.65],
      target: [0.06, 1.04, 0.02],
      fov: 44,
    },
    "03_woodburn_stove_macro": {
      pos: [0.48, 0.45, 1.09],
      target: [1.02, 0.41, 0.56],
      fov: 35,
    },
    "04_cozy_interior_night": {
      pos: [-0.90, 1.18, 1.88],
      target: [0.34, 0.72, -0.78],
      fov: 56,
    },
    "05_twilight_glow_dog": {
      pos: [4.45, 1.16, 5.05],
      target: [0.42, 1.18, 0.10],
      fov: 46,
    },
    crop_stove_grate: {
      pos: [0.58, 0.44, 0.99],
      target: [1.02, 0.38, 0.56],
      fov: 32,
    },
    crop_dog_window: {
      pos: [3.16, 0.78, 1.96],
      target: [1.84, 0.56, 1.08],
      fov: 35,
    },
    crop_valve_pump: {
      pos: [2.72, 0.58, 3.92],
      target: [1.74, 0.18, 2.78],
      fov: 40,
    },
  },
};
