// Coral Coast Courier — every tuning number and colour in one place.
// The playfield is a fixed 1280x720 logical area; the renderer scales it to
// the window, so no rule below depends on the screen size.

export const FIELD = { width: 1280, height: 720 };

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Mission clock, seconds. */
export const MISSION_TIME = 180;

export const PLANE = {
  /** Top speed at full throttle, world units per second. */
  maxSpeed: 95,
  /** Speed at idle throttle. */
  minSpeed: 38,
  /** How fast speed chases its throttle target. */
  accel: 14,
  /** Max bank, radians. */
  maxBank: 0.95,
  /** How fast bank chases its target. */
  bankRate: 2.6,
  /** Max pitch, radians. */
  maxPitch: 0.55,
  /** How fast pitch chases its target. */
  pitchRate: 2.2,
  /** Turn rate per unit of bank, scaled by speed. */
  turnFactor: 0.011,
  /** Takeoff rotation speed and the speed the plane lifts at. */
  rotateSpeed: 46,
  /** Crash when speed is below this on a hard terrain hit is the same as any hit. */
  crashClearance: 2.5,
};

export const LIVES = 3;

export const RINGS = {
  count: 12,
  /** First ring's z, and the spacing between rings along the course. */
  firstZ: 230,
  spacing: 195,
  radius: 13,
  points: 100,
};

export const RUNWAY = {
  /** Destination strip: z range and half-width, in world units. */
  z0: 2540,
  z1: 2790,
  halfWidth: 13,
  /** Start strip (takeoff) z range. */
  startZ0: -70,
  startZ1: 210,
  landingBonus: 500,
  /** Land slower than this and lined up and it counts. */
  maxLandSpeed: 62,
};

export const BALLOONS = { count: 6, hitRadius: 11 };

export const SCORE = { ring: 100, land: 500, timePerSecond: 5 };

export const PALETTE = {
  skyTop: '#2f6fd0',
  skyMid: '#7fb2e8',
  skyHorizon: '#cfe6f5',
  sea: '#2e7fa8',
  seaDeep: '#1f5f86',
  sand: '#d9c48a',
  grass: '#5da24a',
  grassDark: '#4a8a3c',
  forest: '#3d7a35',
  rock: '#8a7f74',
  rockDark: '#6e6459',
  snow: '#e8eef2',
  runway: '#5d6167',
  runwayLine: '#f2f2e8',
  ringNext: '#ffd23e',
  ringPassed: '#7ee081',
  ringFar: '#ff9d5c',
  balloon: ['#e5534b', '#f2c94c', '#4fc3f7', '#e87ab0'],
  cloud: '#ffffff',
  panel: '#101820',
  panelEdge: '#2e4256',
  text: '#eef1f5',
  muted: '#9fb2c3',
  warn: '#ff5a4e',
  gold: '#f2c94c',
  planeBody: '#e8e4da',
  planeAccent: '#d84a35',
  planeWing: '#f4f1e8',
  planeGlass: '#1d3a52',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best score is kept between visits (this browser only). */
export const BEST_KEY = 'coral-coast-courier.best';
