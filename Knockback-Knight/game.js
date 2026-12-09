// DOM references and rendering context
const canvas = document.getElementById('gameCanvas');
if (!canvas) {
  throw new Error('Game canvas element #gameCanvas not found.');
}
const ctx = canvas.getContext('2d');
if (!ctx) {
  throw new Error('2D rendering context is unavailable.');
}
const musicBtn = document.getElementById('music-btn') || document.getElementById('musicBtn');
const restartBtn = document.getElementById('restart-btn') || document.getElementById('restartBtn');
const levelDisplay = document.getElementById('level-display') || document.getElementById('level');
const scoreDisplay = document.getElementById('score-display') || document.getElementById('score');
const timerDisplay = document.getElementById('timer-display') || document.getElementById('time');

// Gameplay tuning constants
const BASH_COOLDOWN_MS = 450;
const BASH_EFFECT_DURATION_MS = 150;
const BASH_RANGE = 75;
const BASH_HALF_ARC = Math.PI * 0.45; // Wide forward arc (~162 deg)
const BASH_FORCE = 14;
const KNOCKBACK_FRICTION = 0.88;
const PARTICLE_DURATION_MS = 400;
const SPARK_COLORS = ['#ffe066', '#ff922b', '#ff6b6b', '#e599f7', '#ffffff'];
const MAX_HP = 3;
const INVULN_DURATION_SEC = 1;
const PLAYER_BOUNCE_FORCE = 8;
const DASH_DURATION_SEC = 0.15;
const DASH_COOLDOWN_SEC = 2.0;
const DASH_SPEED_MULTIPLIER = 3;
const MAX_LEVEL = 5;
const LEVEL_CLEAR_DELAY_SEC = 1;
const COUNTDOWN_STEP_SEC = 0.6;
const COUNTDOWN_STEPS = ['3', '2', '1', 'GO!'];
const COUNTDOWN_TOTAL_SEC = COUNTDOWN_STEP_SEC * COUNTDOWN_STEPS.length;
const MUSIC_STEP_SEC = 0.21;
const MUSIC_GAIN_LEVEL = 0.14;

const ENEMY_TYPES = {
  normal: {
    radius: 16,
    speed: 1.5,
    knockbackMult: 1,
    bodyColor: '#5f1d7a',
    rimColor: '#f03e3e',
    hornColor: '#e599f7',
    eyeColor: '#ffe066',
    browColor: '#2b0938'
  },
  brute: {
    radius: 22,
    speed: 1.3,
    knockbackMult: 0.65,
    bodyColor: '#2b2d42',
    rimColor: '#8d99ae',
    hornColor: '#ced4da',
    eyeColor: '#ff4d6d',
    browColor: '#11131d'
  },
  rusher: {
    radius: 15,
    speed: 2.3,
    knockbackMult: 1.05,
    bodyColor: '#f76707',
    rimColor: '#ffe066',
    hornColor: '#fff3bf',
    eyeColor: '#ffffff',
    browColor: '#7c2d12'
  }
};

const keys = new Set();
let currentLevel = 1;
let gameState = 'start'; // "start" | "countdown" | "playing" | "won" | "lost"
let elapsedTime = 0;
let countdownTimer = 0;
let lastCountdownStep = -1;
let levelTransitionTimer = 0;
// Mutable arena state
let warningFlashTimer = 0;
let hazards = [];
let enemies = [];
let particles = [];
let score = 0;
let lastBashTime = -Infinity;
let bashEffectEndTime = 0;
let bashEffectAngle = 0;
let dashTimer = 0;
let dashCooldownTimer = 0;
let dashDirX = 1;
let dashDirY = 0;
let dashTrail = [];
let lastFrameTime = performance.now();

let audioCtx = null;
let musicGain = null;
let musicSchedulerId = null;
let nextMusicNoteTime = 0;
let musicStepIndex = 0;
let musicEnabled = true;

// 32-step medieval-arcade chiptune motif in D Dorian / D minor
const MUSIC_MELODY = [
  587.33, 0, 698.46, 880.0, 783.99, 698.46, 659.25, 587.33,
  523.25, 0, 659.25, 783.99, 698.46, 659.25, 587.33, 523.25,
  587.33, 659.25, 698.46, 880.0, 987.77, 880.0, 783.99, 698.46,
  880.0, 0, 783.99, 659.25, 587.33, 0, 587.33, 0
];

const MUSIC_BASS = [
  146.83, 146.83, 220.0, 146.83, 146.83, 146.83, 220.0, 146.83,
  130.81, 130.81, 196.0, 130.81, 130.81, 130.81, 196.0, 130.81,
  116.54, 116.54, 174.61, 116.54, 130.81, 130.81, 196.0, 130.81,
  110.0, 110.0, 164.81, 110.0, 146.83, 146.83, 220.0, 146.83
];

function startMusicScheduler() {
  if (!audioCtx || musicSchedulerId !== null) return;
  nextMusicNoteTime = Math.max(audioCtx.currentTime + 0.04, nextMusicNoteTime);
  musicSchedulerId = window.setInterval(scheduleMusicNotes, 50);
}

function scheduleMusicNotes() {
  if (!audioCtx || audioCtx.state !== 'running' || !musicEnabled || !musicGain) return;

  const now = audioCtx.currentTime;
  if (nextMusicNoteTime < now - 0.1) {
    nextMusicNoteTime = now + 0.04;
  }

  const lookahead = now + 0.14;
  while (nextMusicNoteTime < lookahead) {
    playMusicStep(nextMusicNoteTime, musicStepIndex);
    nextMusicNoteTime += MUSIC_STEP_SEC;
    musicStepIndex = (musicStepIndex + 1) % MUSIC_MELODY.length;
  }
}

function playMusicStep(stepTime, stepIdx) {
  const melodyFreq = MUSIC_MELODY[stepIdx];
  const bassFreq = MUSIC_BASS[stepIdx];

  if (melodyFreq > 0) {
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(melodyFreq, stepTime);

    amp.gain.setValueAtTime(0.0001, stepTime);
    amp.gain.linearRampToValueAtTime(0.22, stepTime + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, stepTime + MUSIC_STEP_SEC * 0.88);

    osc.connect(amp);
    amp.connect(musicGain);
    osc.start(stepTime);
    osc.stop(stepTime + MUSIC_STEP_SEC);
  }

  if (bassFreq > 0) {
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(bassFreq, stepTime);

    amp.gain.setValueAtTime(0.0001, stepTime);
    amp.gain.linearRampToValueAtTime(0.45, stepTime + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, stepTime + MUSIC_STEP_SEC * 0.85);

    osc.connect(amp);
    amp.connect(musicGain);
    osc.start(stepTime);
    osc.stop(stepTime + MUSIC_STEP_SEC);
  }
}

function updateMusicButton() {
  if (!musicBtn) return;
  musicBtn.textContent = musicEnabled ? 'Music: ON' : 'Music: OFF';
  musicBtn.classList.toggle('muted', !musicEnabled);
  musicBtn.setAttribute('aria-pressed', String(musicEnabled));
}

function toggleMusic() {
  musicEnabled = !musicEnabled;
  updateMusicButton();
  initAudio();

  if (audioCtx && musicGain) {
    musicGain.gain.setTargetAtTime(
      musicEnabled ? MUSIC_GAIN_LEVEL : 0,
      audioCtx.currentTime,
      0.02
    );
    if (musicEnabled) {
      nextMusicNoteTime = audioCtx.currentTime + 0.04;
    }
  }
}

/** Initialize or resume the Web Audio API context and background music scheduler. */
function initAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
      musicGain = audioCtx.createGain();
      musicGain.gain.value = musicEnabled ? MUSIC_GAIN_LEVEL : 0;
      musicGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    startMusicScheduler();
    return audioCtx;
  } catch {
    return null;
  }
}

/** Play a synthesized oscillator tone with an exponential frequency ramp. */
function playTone({ type = 'sine', startFreq, endFreq, duration = 0.15, gain = 0.15, delay = 0 }) {
  const ctxAudio = initAudio();
  if (!ctxAudio) return;

  const safeDuration = Math.max(0.02, duration);
  const safeGain = Math.max(0.001, gain);
  const startTime = ctxAudio.currentTime + Math.max(0, delay);
  const osc = ctxAudio.createOscillator();
  const amp = ctxAudio.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
  if (endFreq && endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + safeDuration);
  }

  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(safeGain, startTime + Math.min(0.01, safeDuration * 0.5));
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + safeDuration);

  osc.connect(amp);
  amp.connect(ctxAudio.destination);

  osc.start(startTime);
  osc.stop(startTime + safeDuration + 0.02);
}

/** Play a filtered white-noise sweep for whoosh/bash sound effects. */
function playNoiseSweep({ startFreq = 900, endFreq = 220, duration = 0.11, gain = 0.14 }) {
  const ctxAudio = initAudio();
  if (!ctxAudio) return;

  const sampleCount = Math.max(1, Math.floor(ctxAudio.sampleRate * duration));
  const buffer = ctxAudio.createBuffer(1, sampleCount, ctxAudio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const source = ctxAudio.createBufferSource();
  source.buffer = buffer;

  const filter = ctxAudio.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(startFreq, ctxAudio.currentTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), ctxAudio.currentTime + duration);

  const amp = ctxAudio.createGain();
  amp.gain.setValueAtTime(gain, ctxAudio.currentTime);
  amp.gain.exponentialRampToValueAtTime(0.0001, ctxAudio.currentTime + duration);

  source.connect(filter);
  filter.connect(amp);
  amp.connect(ctxAudio.destination);

  source.start();
  source.stop(ctxAudio.currentTime + duration + 0.01);
}

/** Play a sequential note arpeggio using triangle-wave tones. */
function playArpeggio(notes, stepSec = 0.09, durationSec = 0.22, gain = 0.13) {
  notes.forEach((freq, index) => {
    playTone({
      type: 'triangle',
      startFreq: freq,
      endFreq: freq,
      duration: durationSec,
      gain,
      delay: index * stepSec
    });
  });
}

function playBashSound() {
  playNoiseSweep({ startFreq: 950, endFreq: 240, duration: 0.11, gain: 0.14 });
  playTone({ type: 'triangle', startFreq: 230, endFreq: 78, duration: 0.13, gain: 0.19 });
}

function playBashHitSound() {
  playTone({ type: 'sine', startFreq: 135, endFreq: 44, duration: 0.12, gain: 0.22 });
  playTone({ type: 'square', startFreq: 587.33, endFreq: 440, duration: 0.09, gain: 0.08 });
  playTone({ type: 'triangle', startFreq: 880, endFreq: 659.25, duration: 0.11, gain: 0.1 });
}

function playDashSound() {
  playNoiseSweep({ startFreq: 680, endFreq: 170, duration: 0.13, gain: 0.11 });
  playTone({ type: 'sine', startFreq: 280, endFreq: 120, duration: 0.11, gain: 0.08 });
}

function playCountdownCue(stepIndex) {
  if (stepIndex < 3) {
    const freqs = [440, 493.88, 523.25];
    playTone({
      type: 'triangle',
      startFreq: freqs[stepIndex],
      endFreq: freqs[stepIndex],
      duration: 0.12,
      gain: 0.16
    });
  } else {
    playTone({ type: 'triangle', startFreq: 880, endFreq: 880, duration: 0.22, gain: 0.16 });
    playTone({ type: 'sine', startFreq: 1318.51, endFreq: 1318.51, duration: 0.24, gain: 0.14, delay: 0.04 });
  }
}

function playHazardDefeatSound() {
  playTone({ type: 'sawtooth', startFreq: 260, endFreq: 680, duration: 0.12, gain: 0.1 });
  playTone({ type: 'sine', startFreq: 880, endFreq: 1046.5, duration: 0.16, gain: 0.12, delay: 0.05 });
}

function playDamageSound() {
  playTone({ type: 'sawtooth', startFreq: 165, endFreq: 55, duration: 0.2, gain: 0.16 });
  playTone({ type: 'square', startFreq: 110, endFreq: 48, duration: 0.16, gain: 0.08 });
}

function playLevelClearSound() {
  playArpeggio([523.25, 659.25, 783.99], 0.085, 0.2);
}

function playVictorySound() {
  playArpeggio([523.25, 659.25, 783.99, 1046.5], 0.095, 0.28, 0.15);
}

const player = {
  x: 400,
  y: 250,
  vx: 0,
  vy: 0,
  radius: 18,
  speed: 4,
  facing: 0, // Radians; 0 points right
  hp: MAX_HP,
  invulnTimer: 0
};

const LEVEL_CONFIGS = {
  1: {
    hazards: [
      { x: 60, y: 150, width: 80, height: 200 },
      { x: 660, y: 150, width: 80, height: 200 }
    ],
    enemies: [
      { x: 400, y: 70, type: 'normal', speed: 1.5 },
      { x: 240, y: 420, type: 'normal', speed: 1.5 },
      { x: 560, y: 420, type: 'normal', speed: 1.5 }
    ]
  },
  2: {
    hazards: [
      { x: 110, y: 65, width: 120, height: 65 },
      { x: 110, y: 370, width: 120, height: 65 },
      { x: 570, y: 65, width: 120, height: 65 },
      { x: 570, y: 370, width: 120, height: 65 }
    ],
    enemies: [
      { x: 400, y: 65, type: 'normal', speed: 1.8 },
      { x: 400, y: 435, type: 'normal', speed: 1.8 },
      { x: 55, y: 250, type: 'normal', speed: 1.8 },
      { x: 745, y: 250, type: 'normal', speed: 1.8 },
      { x: 280, y: 395, type: 'normal', speed: 1.8 }
    ]
  },
  3: {
    hazards: [
      { x: 50, y: 140, width: 70, height: 220 },
      { x: 680, y: 140, width: 70, height: 220 },
      { x: 370, y: 30, width: 60, height: 70, vx: 0, vy: 2.3 }
    ],
    enemies: [
      { x: 210, y: 80, type: 'normal', speed: 1.7 },
      { x: 590, y: 80, type: 'normal', speed: 1.7 },
      { x: 210, y: 420, type: 'normal', speed: 1.7 },
      { x: 590, y: 420, type: 'normal', speed: 1.7 },
      { x: 175, y: 250, type: 'normal', speed: 1.7 },
      { x: 625, y: 250, type: 'normal', speed: 1.7 }
    ]
  },
  4: {
    hazards: [
      { x: 370, y: 75, width: 60, height: 100 },
      { x: 370, y: 325, width: 60, height: 100 },
      { x: 140, y: 220, width: 140, height: 60 },
      { x: 520, y: 220, width: 140, height: 60 }
    ],
    enemies: [
      { x: 210, y: 110, type: 'normal', speed: 1.8 },
      { x: 590, y: 110, type: 'normal', speed: 1.8 },
      { x: 210, y: 390, type: 'normal', speed: 1.8 },
      { x: 590, y: 390, type: 'normal', speed: 1.8 },
      { x: 400, y: 40, type: 'normal', speed: 1.8 },
      { x: 70, y: 250, type: 'brute' },
      { x: 730, y: 250, type: 'brute' }
    ]
  },
  5: {
    hazards: [
      { x: 110, y: 55, width: 110, height: 60 },
      { x: 110, y: 385, width: 110, height: 60 },
      { x: 580, y: 55, width: 110, height: 60 },
      { x: 580, y: 385, width: 110, height: 60 },
      { x: 265, y: 30, width: 55, height: 65, vx: 0, vy: 2.4 },
      { x: 480, y: 405, width: 55, height: 65, vx: 0, vy: -2.4 }
    ],
    enemies: [
      { x: 400, y: 55, type: 'normal', speed: 1.85 },
      { x: 400, y: 445, type: 'normal', speed: 1.85 },
      { x: 55, y: 250, type: 'normal', speed: 1.85 },
      { x: 745, y: 250, type: 'normal', speed: 1.85 },
      { x: 200, y: 250, type: 'brute' },
      { x: 600, y: 250, type: 'brute' },
      { x: 350, y: 100, type: 'rusher' },
      { x: 450, y: 400, type: 'rusher' }
    ]
  }
};

/** Build an enemy instance from ENEMY_TYPES preset defaults and optional speed override. */
function createEnemy(x, y, type = 'normal', speedOverride) {
  const preset = ENEMY_TYPES[type] || ENEMY_TYPES.normal;
  return {
    x,
    y,
    type,
    radius: preset.radius,
    speed: speedOverride ?? preset.speed,
    knockbackMult: preset.knockbackMult,
    bodyColor: preset.bodyColor,
    rimColor: preset.rimColor,
    hornColor: preset.hornColor,
    eyeColor: preset.eyeColor,
    browColor: preset.browColor,
    vx: 0,
    vy: 0,
    alive: true
  };
}

function updateLevelDisplay() {
  if (levelDisplay) {
    levelDisplay.textContent = String(currentLevel);
  }
}

function startCountdown() {
  countdownTimer = COUNTDOWN_TOTAL_SEC;
  lastCountdownStep = -1;
  lastFrameTime = performance.now();
  keys.clear();
  gameState = 'countdown';
}

/** Load hazards and enemy wave for a level (1-5) and enter countdown or start state. */
function loadLevel(levelNum, nextState = 'countdown') {
  const config = LEVEL_CONFIGS[levelNum] || LEVEL_CONFIGS[1];
  currentLevel = levelNum;
  updateLevelDisplay();

  player.x = 400;
  player.y = 250;
  player.vx = 0;
  player.vy = 0;
  player.facing = 0;
  player.invulnTimer = 0;
  warningFlashTimer = 0;
  lastBashTime = -Infinity;
  bashEffectEndTime = 0;
  dashTimer = 0;
  dashCooldownTimer = 0;
  dashTrail = [];
  levelTransitionTimer = 0;
  keys.clear();

  hazards = config.hazards.map((hazard) => ({
    ...hazard,
    vx: hazard.vx ?? 0,
    vy: hazard.vy ?? 0
  }));

  enemies = config.enemies.map((spec) =>
    createEnemy(spec.x, spec.y, spec.type, spec.speed)
  );

  if (nextState === 'countdown') {
    startCountdown();
  } else {
    gameState = nextState;
  }
}

function updateScoreDisplay() {
  if (scoreDisplay) {
    scoreDisplay.textContent = String(score);
  }
}

function formatTime(seconds) {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function updateTimerDisplay() {
  if (timerDisplay) {
    timerDisplay.textContent = formatTime(elapsedTime);
  }
}

function spawnHazardBurst(x, y) {
  const now = performance.now();
  const count = 14;

  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const speed = 2.2 + Math.random() * 3.5;

    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 2.2 + Math.random() * 2.3,
      color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
      createdAt: now,
      duration: PARTICLE_DURATION_MS
    });
  }
}

function resetGame() {
  score = 0;
  elapsedTime = 0;
  player.hp = MAX_HP;
  lastFrameTime = performance.now();
  particles = [];
  musicStepIndex = 0;
  if (audioCtx) {
    nextMusicNoteTime = audioCtx.currentTime + 0.04;
  }
  updateScoreDisplay();
  updateTimerDisplay();
  loadLevel(1);
}

/** Return true when two circular entities overlap. */
function circleCollide(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const minDist = a.radius + b.radius;
  return dx * dx + dy * dy < minDist * minDist;
}

/** Return true when a circular entity intersects an axis-aligned rectangle. */
function circleRectCollide(circle, rect) {
  const closestX = Math.max(rect.x, Math.min(circle.x, rect.x + rect.width));
  const closestY = Math.max(rect.y, Math.min(circle.y, rect.y + rect.height));
  const dx = circle.x - closestX;
  const dy = circle.y - closestY;
  return dx * dx + dy * dy < circle.radius * circle.radius;
}

/** Wrap any angle in radians into the [-PI, PI] range. */
function normalizeAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

/** Trigger a shield bash in the specified facing angle and knock back enemies in range. */
function triggerBash(angle) {
  if (gameState !== 'playing' || levelTransitionTimer > 0) return;

  const now = performance.now();
  if (now - lastBashTime < BASH_COOLDOWN_MS) return;

  lastBashTime = now;
  player.facing = angle;
  bashEffectAngle = angle;
  bashEffectEndTime = now + BASH_EFFECT_DURATION_MS;
  playBashSound();

  let hitCount = 0;
  for (const enemy of enemies) {
    if (!enemy.alive) continue;

    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    const dist = Math.hypot(dx, dy);

    if (dist > BASH_RANGE + enemy.radius) continue;

    const angleToEnemy = dist > 0 ? Math.atan2(dy, dx) : angle;
    const angleDiff = Math.abs(normalizeAngle(angleToEnemy - angle));

    if (angleDiff <= BASH_HALF_ARC) {
      const nx = dist > 0 ? dx / dist : Math.cos(angle);
      const ny = dist > 0 ? dy / dist : Math.sin(angle);
      const force = BASH_FORCE * (enemy.knockbackMult ?? 1);
      enemy.vx = nx * force;
      enemy.vy = ny * force;
      hitCount += 1;
    }
  }

  if (hitCount > 0) {
    playBashHitSound();
  }
}

function getMovementVector() {
  let dx = 0;
  let dy = 0;

  if (keys.has('w') || keys.has('arrowup')) dy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dy += 1;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;

  if (dx === 0 && dy === 0) return null;

  const length = Math.hypot(dx, dy);
  return { x: dx / length, y: dy / length };
}

/** Trigger a short invulnerable dash in the active movement or facing direction. */
function triggerDash() {
  if (gameState !== 'playing' || levelTransitionTimer > 0) return;
  if (dashTimer > 0 || dashCooldownTimer > 0) return;

  const move = getMovementVector();
  if (move) {
    dashDirX = move.x;
    dashDirY = move.y;
    player.facing = Math.atan2(move.y, move.x);
  } else {
    dashDirX = Math.cos(player.facing);
    dashDirY = Math.sin(player.facing);
  }

  dashTimer = DASH_DURATION_SEC;
  dashCooldownTimer = DASH_COOLDOWN_SEC;
  playDashSound();
}

function startGameFromPrompt() {
  initAudio();
  startCountdown();
}

function handleKeyDown(event) {
  initAudio();
  const key = event.key.toLowerCase();

  if (key === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    toggleMusic();
    return;
  }

  if (key === 'r' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    resetGame();
    return;
  }

  if (gameState === 'start') {
    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      startGameFromPrompt();
    }
    return;
  }

  if (event.code === 'Space' || event.key === ' ') {
    event.preventDefault();
    if (gameState === 'playing' && levelTransitionTimer <= 0) {
      triggerBash(player.facing);
    }
    return;
  }

  if (event.key === 'Shift' && !event.repeat) {
    if (gameState === 'playing' && levelTransitionTimer <= 0) {
      triggerDash();
    }
    return;
  }

  if (gameState !== 'playing' || levelTransitionTimer > 0) return;

  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
    event.preventDefault();
  }
  keys.add(key);
}

function handleKeyUp(event) {
  keys.delete(event.key.toLowerCase());
}

function handleCanvasMouseDown(event) {
  if (event.button !== 0) return;

  initAudio();

  if (gameState === 'start') {
    startGameFromPrompt();
    return;
  }

  if (gameState !== 'playing' || levelTransitionTimer > 0) return;

  const rect = canvas.getBoundingClientRect();
  const contentWidth = canvas.clientWidth || rect.width || canvas.width;
  const contentHeight = canvas.clientHeight || rect.height || canvas.height;
  const mouseX = ((event.clientX - rect.left - canvas.clientLeft) / contentWidth) * canvas.width;
  const mouseY = ((event.clientY - rect.top - canvas.clientTop) / contentHeight) * canvas.height;
  const angle = Math.atan2(mouseY - player.y, mouseX - player.x);

  triggerBash(angle);
}

/** Apply 1 point of damage to the player and bounce away from the damage source. */
function damagePlayer(sourceX, sourceY) {
  player.hp = Math.max(0, player.hp - 1);
  player.invulnTimer = INVULN_DURATION_SEC;
  warningFlashTimer = 16;
  playDamageSound();

  const dx = player.x - sourceX;
  const dy = player.y - sourceY;
  const dist = Math.hypot(dx, dy);
  const nx = dist > 0 ? dx / dist : Math.cos(player.facing + Math.PI);
  const ny = dist > 0 ? dy / dist : Math.sin(player.facing + Math.PI);

  player.vx = nx * PLAYER_BOUNCE_FORCE;
  player.vy = ny * PLAYER_BOUNCE_FORCE;

  if (player.hp <= 0) {
    gameState = 'lost';
    keys.clear();
  }
}

function updatePlayer(dt) {
  const frameScale = dt * 60;

  if (player.invulnTimer > 0) {
    player.invulnTimer = Math.max(0, player.invulnTimer - dt);
  }
  if (dashCooldownTimer > 0) {
    dashCooldownTimer = Math.max(0, dashCooldownTimer - dt);
  }

  if (dashTimer > 0) {
    dashTrail.push({
      x: player.x,
      y: player.y,
      facing: player.facing,
      alpha: 0.55
    });

    const dashStep = player.speed * DASH_SPEED_MULTIPLIER * frameScale;
    player.x += dashDirX * dashStep;
    player.y += dashDirY * dashStep;
    dashTimer = Math.max(0, dashTimer - dt);
  } else {
    const move = getMovementVector();
    if (move) {
      player.x += move.x * player.speed * frameScale;
      player.y += move.y * player.speed * frameScale;
      player.facing = Math.atan2(move.y, move.x);
    }
  }

  player.x += player.vx * frameScale;
  player.y += player.vy * frameScale;
  const bounceDamping = Math.pow(0.82, frameScale);
  player.vx *= bounceDamping;
  player.vy *= bounceDamping;

  if (Math.abs(player.vx) < 0.05) player.vx = 0;
  if (Math.abs(player.vy) < 0.05) player.vy = 0;

  player.x = Math.max(player.radius, Math.min(canvas.width - player.radius, player.x));
  player.y = Math.max(player.radius, Math.min(canvas.height - player.radius, player.y));
}

function checkPlayerDamage() {
  if (dashTimer > 0) return;

  const hitHazard = hazards.find((hazard) => circleRectCollide(player, hazard));
  if (hitHazard) {
    if (warningFlashTimer <= 0) {
      warningFlashTimer = 16;
    }
    if (player.invulnTimer <= 0) {
      damagePlayer(hitHazard.x + hitHazard.width / 2, hitHazard.y + hitHazard.height / 2);
      return;
    }
  }

  if (player.invulnTimer <= 0) {
    const hitEnemy = enemies.find((enemy) => enemy.alive && circleCollide(player, enemy));
    if (hitEnemy) {
      damagePlayer(hitEnemy.x, hitEnemy.y);
    }
  }
}

function updateHazards(dt) {
  const frameScale = dt * 60;
  for (const hazard of hazards) {
    const vx = hazard.vx || 0;
    const vy = hazard.vy || 0;
    if (vx === 0 && vy === 0) continue;

    hazard.x += vx * frameScale;
    hazard.y += vy * frameScale;

    const minX = hazard.minX ?? 0;
    const maxX = hazard.maxX ?? canvas.width;
    const minY = hazard.minY ?? 0;
    const maxY = hazard.maxY ?? canvas.height;

    if (hazard.x <= minX) {
      hazard.x = minX;
      hazard.vx = Math.abs(vx);
    } else if (hazard.x + hazard.width >= maxX) {
      hazard.x = maxX - hazard.width;
      hazard.vx = -Math.abs(vx);
    }

    if (hazard.y <= minY) {
      hazard.y = minY;
      hazard.vy = Math.abs(vy);
    } else if (hazard.y + hazard.height >= maxY) {
      hazard.y = maxY - hazard.height;
      hazard.vy = -Math.abs(vy);
    }
  }
}

function drawHazards() {
  for (const hazard of hazards) {
    ctx.save();

    // Glowing red/orange base
    ctx.shadowColor = 'rgba(255, 72, 32, 0.7)';
    ctx.shadowBlur = 16;

    const gradient = ctx.createLinearGradient(
      hazard.x,
      hazard.y,
      hazard.x + hazard.width,
      hazard.y + hazard.height
    );
    gradient.addColorStop(0, '#c92a2a');
    gradient.addColorStop(0.5, '#ff5722');
    gradient.addColorStop(1, '#b81d13');

    ctx.fillStyle = gradient;
    ctx.fillRect(hazard.x, hazard.y, hazard.width, hazard.height);

    // Clip interior for warning stripes and spike triangles
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.rect(hazard.x, hazard.y, hazard.width, hazard.height);
    ctx.clip();

    // Diagonal hazard warning stripes
    ctx.strokeStyle = 'rgba(35, 5, 5, 0.35)';
    ctx.lineWidth = 8;
    for (let offset = -hazard.height; offset < hazard.width + hazard.height; offset += 22) {
      ctx.beginPath();
      ctx.moveTo(hazard.x + offset, hazard.y);
      ctx.lineTo(hazard.x + offset - hazard.height, hazard.y + hazard.height);
      ctx.stroke();
    }

    // Spike triangles along the longer edges
    ctx.fillStyle = '#ffd8a8';
    const spikeSpan = 20;
    const spikeDepth = 10;
    if (hazard.height >= hazard.width) {
      for (let y = hazard.y; y < hazard.y + hazard.height; y += spikeSpan) {
        ctx.beginPath();
        ctx.moveTo(hazard.x, y);
        ctx.lineTo(hazard.x + spikeDepth, y + spikeSpan / 2);
        ctx.lineTo(hazard.x, y + spikeSpan);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(hazard.x + hazard.width, y);
        ctx.lineTo(hazard.x + hazard.width - spikeDepth, y + spikeSpan / 2);
        ctx.lineTo(hazard.x + hazard.width, y + spikeSpan);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      for (let x = hazard.x; x < hazard.x + hazard.width; x += spikeSpan) {
        ctx.beginPath();
        ctx.moveTo(x, hazard.y);
        ctx.lineTo(x + spikeSpan / 2, hazard.y + spikeDepth);
        ctx.lineTo(x + spikeSpan, hazard.y);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(x, hazard.y + hazard.height);
        ctx.lineTo(x + spikeSpan / 2, hazard.y + hazard.height - spikeDepth);
        ctx.lineTo(x + spikeSpan, hazard.y + hazard.height);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.restore();

    // Dark outer border
    ctx.save();
    ctx.strokeStyle = '#3b0909';
    ctx.lineWidth = 3;
    ctx.strokeRect(hazard.x, hazard.y, hazard.width, hazard.height);
    ctx.restore();
  }
}

function drawWarningBorder() {
  if (warningFlashTimer <= 0) return;

  const alpha = (warningFlashTimer / 16) * 0.85;
  ctx.save();
  ctx.strokeStyle = `rgba(255, 59, 59, ${alpha.toFixed(3)})`;
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  ctx.restore();
}

function updateDashTrail(dt) {
  for (const ghost of dashTrail) {
    ghost.alpha -= dt * 4.5;
  }
  dashTrail = dashTrail.filter((ghost) => ghost.alpha > 0);
}

function drawDashTrail() {
  for (const ghost of dashTrail) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, ghost.alpha * 0.55);
    ctx.translate(ghost.x, ghost.y);
    ctx.rotate(ghost.facing);

    ctx.beginPath();
    ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
    ctx.fillStyle = '#74c0fc';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(3, 0, player.radius + 3, -0.65, 0.65);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#a5d8ff';
    ctx.stroke();

    ctx.restore();
  }
}

function drawPlayer() {
  const isBlinking = player.invulnTimer > 0 && Math.floor(player.invulnTimer * 14) % 2 === 0;

  ctx.save();
  if (dashTimer > 0) {
    ctx.shadowColor = 'rgba(116, 192, 252, 0.85)';
    ctx.shadowBlur = 14;
  } else if (isBlinking) {
    ctx.globalAlpha = 0.4;
  }

  // Subtle ground shadow (in world space, unrotated)
  ctx.beginPath();
  ctx.arc(player.x, player.y + 4, player.radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fill();

  ctx.translate(player.x, player.y);
  ctx.rotate(player.facing);

  // Armored body
  ctx.beginPath();
  ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
  ctx.fillStyle = '#5c7cfa';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#dbe4ff';
  ctx.stroke();

  // Helmet crown
  ctx.beginPath();
  ctx.arc(-1, 0, player.radius * 0.55, 0, Math.PI * 2);
  ctx.fillStyle = '#3b5bdb';
  ctx.fill();

  // Visor indicator pointing in facing direction
  ctx.fillStyle = '#edf2ff';
  ctx.fillRect(4, -5, 7, 10);

  // Front shield arc
  ctx.beginPath();
  ctx.arc(3, 0, player.radius + 3, -0.65, 0.65);
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#fcc419';
  ctx.stroke();

  ctx.restore();
}

function drawBashEffect() {
  const now = performance.now();
  if (now >= bashEffectEndTime) return;

  const progress = Math.min(1, Math.max(0, 1 - (bashEffectEndTime - now) / BASH_EFFECT_DURATION_MS));
  const alpha = 1 - progress;
  const startRadius = player.radius + 6;
  const waveRadius = startRadius + progress * (BASH_RANGE - startRadius);

  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(bashEffectAngle);

  // Translucent shockwave sweep
  ctx.beginPath();
  ctx.arc(0, 0, waveRadius, -BASH_HALF_ARC, BASH_HALF_ARC);
  ctx.arc(0, 0, startRadius, BASH_HALF_ARC, -BASH_HALF_ARC, true);
  ctx.closePath();
  ctx.fillStyle = `rgba(255, 212, 59, ${(alpha * 0.28).toFixed(3)})`;
  ctx.fill();

  // Outer golden shockwave arc
  ctx.beginPath();
  ctx.arc(0, 0, waveRadius, -BASH_HALF_ARC, BASH_HALF_ARC);
  ctx.lineWidth = 6 * (1 - progress * 0.45);
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(255, 224, 102, ${(alpha * 0.95).toFixed(3)})`;
  ctx.stroke();

  // Inner bright highlight arc
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(startRadius, waveRadius - 10), -BASH_HALF_ARC * 0.8, BASH_HALF_ARC * 0.8);
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`;
  ctx.stroke();

  ctx.restore();
}

function updateEnemies(dt) {
  const frameScale = dt * 60;
  const friction = Math.pow(KNOCKBACK_FRICTION, frameScale);

  for (const enemy of enemies) {
    if (!enemy.alive) continue;

    const dx = player.x - enemy.x;
    const dy = player.y - enemy.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 1) {
      enemy.x += (dx / dist) * enemy.speed * frameScale;
      enemy.y += (dy / dist) * enemy.speed * frameScale;
    }

    enemy.x += enemy.vx * frameScale;
    enemy.y += enemy.vy * frameScale;
    enemy.vx *= friction;
    enemy.vy *= friction;

    if (Math.abs(enemy.vx) < 0.05) enemy.vx = 0;
    if (Math.abs(enemy.vy) < 0.05) enemy.vy = 0;
  }

  // Soft circle-vs-circle separation so living enemies do not stack into one dot
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i];
    if (!a.alive) continue;

    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j];
      if (!b.alive) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = a.radius + b.radius + 2;

      if (dist < minDist) {
        const push = (minDist - dist) * 0.35;
        const nx = dist > 0 ? dx / dist : Math.cos(i + j);
        const ny = dist > 0 ? dy / dist : Math.sin(i + j);

        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }

  for (const enemy of enemies) {
    if (!enemy.alive) continue;

    enemy.x = Math.max(enemy.radius, Math.min(canvas.width - enemy.radius, enemy.x));
    enemy.y = Math.max(enemy.radius, Math.min(canvas.height - enemy.radius, enemy.y));

    if (hazards.some((hazard) => circleRectCollide(enemy, hazard))) {
      enemy.alive = false;
      score += 100;
      updateScoreDisplay();
      spawnHazardBurst(enemy.x, enemy.y);
      playHazardDefeatSound();
    }
  }

  enemies = enemies.filter((enemy) => enemy.alive);
}

function updateParticles(now, dt) {
  const frameScale = dt * 60;
  const damping = Math.pow(0.93, frameScale);

  for (const particle of particles) {
    particle.x += particle.vx * frameScale;
    particle.y += particle.vy * frameScale;
    particle.vx *= damping;
    particle.vy *= damping;
  }

  particles = particles.filter((particle) => now - particle.createdAt < particle.duration);
}

function drawParticles(now) {
  for (const particle of particles) {
    const progress = (now - particle.createdAt) / particle.duration;
    const alpha = Math.max(0, 1 - progress);
    const radius = particle.radius * (1 - progress * 0.4);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = particle.color;
    ctx.fill();
    ctx.restore();
  }
}

function drawEnemies() {
  for (const enemy of enemies) {
    if (!enemy.alive) continue;

    // Ground shadow
    ctx.beginPath();
    ctx.arc(enemy.x, enemy.y + 4, enemy.radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();

    const angleToPlayer = Math.atan2(player.y - enemy.y, player.x - enemy.x);

    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(angleToPlayer);

    // Horns angled slightly forward
    ctx.fillStyle = enemy.hornColor;
    ctx.beginPath();
    ctx.moveTo(2, -enemy.radius + 3);
    ctx.lineTo(enemy.radius - 3, -enemy.radius - 6);
    ctx.lineTo(enemy.radius - 7, -enemy.radius + 7);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(2, enemy.radius - 3);
    ctx.lineTo(enemy.radius - 3, enemy.radius + 6);
    ctx.lineTo(enemy.radius - 7, enemy.radius - 7);
    ctx.closePath();
    ctx.fill();

    // Enemy body with distinct rim
    ctx.beginPath();
    ctx.arc(0, 0, enemy.radius, 0, Math.PI * 2);
    ctx.fillStyle = enemy.bodyColor;
    ctx.fill();
    ctx.lineWidth = enemy.type === 'brute' ? 3.5 : 2.5;
    ctx.strokeStyle = enemy.rimColor;
    ctx.stroke();

    // Inner armor ring for Brutes, speed core for Rushers
    if (enemy.type === 'brute') {
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius * 0.58, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#6c757d';
      ctx.stroke();
    } else if (enemy.type === 'rusher') {
      ctx.beginPath();
      ctx.arc(-2, 0, enemy.radius * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 243, 191, 0.35)';
      ctx.fill();
    }

    // Angry glowing eyes facing the player
    const eyeOffsetX = enemy.radius * 0.38;
    const eyeOffsetY = enemy.radius * 0.31;
    ctx.fillStyle = enemy.eyeColor;
    ctx.beginPath();
    ctx.arc(eyeOffsetX, -eyeOffsetY, 3, 0, Math.PI * 2);
    ctx.arc(eyeOffsetX, eyeOffsetY, 3, 0, Math.PI * 2);
    ctx.fill();

    // Angled brow lines for angry expression
    ctx.strokeStyle = enemy.browColor;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(eyeOffsetX - 3, -eyeOffsetY - 3);
    ctx.lineTo(eyeOffsetX + 3, -eyeOffsetY + 1);
    ctx.moveTo(eyeOffsetX - 3, eyeOffsetY + 3);
    ctx.lineTo(eyeOffsetX + 3, eyeOffsetY - 1);
    ctx.stroke();

    ctx.restore();
  }
}

function drawHeart(x, y, size, filled) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, size * 0.35);
  ctx.bezierCurveTo(-size * 0.65, -size * 0.35, -size * 1.1, size * 0.45, 0, size * 1.15);
  ctx.bezierCurveTo(size * 1.1, size * 0.45, size * 0.65, -size * 0.35, 0, size * 0.35);
  ctx.closePath();

  if (filled) {
    ctx.fillStyle = '#ff4d6d';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffccd5';
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(38, 43, 61, 0.7)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#4c5678';
    ctx.stroke();
  }

  ctx.restore();
}

function drawRoundedRectPath(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawHealthHUD() {
  ctx.save();
  ctx.fillStyle = 'rgba(18, 20, 28, 0.72)';
  ctx.strokeStyle = '#2b3042';
  ctx.lineWidth = 1;
  drawRoundedRectPath(12, 12, 92, 32, 8);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  for (let i = 0; i < MAX_HP; i++) {
    drawHeart(30 + i * 28, 21, 10, i < player.hp);
  }

  // Dash Ready / Cooldown bar right below the HP hearts
  const barX = 12;
  const barY = 50;
  const barW = 92;
  const barH = 18;
  const isReady = dashCooldownTimer <= 0;
  const fillRatio = isReady ? 1 : Math.max(0, 1 - dashCooldownTimer / DASH_COOLDOWN_SEC);

  ctx.save();
  ctx.fillStyle = 'rgba(18, 20, 28, 0.78)';
  ctx.strokeStyle = isReady ? '#4dabf7' : '#2b3042';
  ctx.lineWidth = 1;
  drawRoundedRectPath(barX, barY, barW, barH, 6);
  ctx.fill();
  ctx.stroke();

  const innerPad = 2;
  const fillW = Math.max(0, (barW - innerPad * 2) * fillRatio);
  if (fillW > 0) {
    ctx.fillStyle = isReady ? 'rgba(77, 171, 247, 0.85)' : 'rgba(59, 91, 219, 0.65)';
    drawRoundedRectPath(barX + innerPad, barY + innerPad, fillW, barH - innerPad * 2, 4);
    ctx.fill();
  }

  ctx.fillStyle = isReady ? '#edf2ff' : '#bac8ff';
  ctx.font = '700 10px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const dashText = isReady ? 'DASH READY' : `DASH ${dashCooldownTimer.toFixed(1)}s`;
  ctx.fillText(dashText, barX + barW / 2, barY + barH / 2 + 0.5);
  ctx.restore();
}

function drawOverlay(title, titleColor, subtitle) {
  ctx.save();
  ctx.fillStyle = 'rgba(10, 12, 18, 0.74)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = titleColor;
  ctx.font = '700 40px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(title, canvas.width / 2, canvas.height / 2 - 22);

  ctx.fillStyle = '#e6e9f2';
  ctx.font = '500 18px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(subtitle, canvas.width / 2, canvas.height / 2 + 24);
  ctx.restore();
}

function drawStartOverlay(now) {
  ctx.save();
  ctx.fillStyle = 'rgba(10, 12, 18, 0.78)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Title
  ctx.fillStyle = '#fcc419';
  ctx.font = '700 46px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Knockback Knight', canvas.width / 2, canvas.height / 2 - 96);

  // Controls card
  ctx.fillStyle = 'rgba(26, 29, 40, 0.92)';
  ctx.strokeStyle = '#38405a';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(canvas.width / 2 - 220, canvas.height / 2 - 44, 440, 146, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#dbe4ff';
  ctx.font = '500 16px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('WASD / Arrow Keys to Move', canvas.width / 2, canvas.height / 2 - 22);
  ctx.fillText('Space / Left-Click to Shield Bash', canvas.width / 2, canvas.height / 2 + 5);
  ctx.fillText('Shift to Dash / Dodge Roll', canvas.width / 2, canvas.height / 2 + 32);
  ctx.fillText('M to Toggle Music   •   R to Restart', canvas.width / 2, canvas.height / 2 + 59);
  ctx.fillStyle = '#adb5bd';
  ctx.font = '500 14px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Knock enemies into hazards across 5 levels!', canvas.width / 2, canvas.height / 2 + 86);

  // Pulsing start prompt
  const pulseAlpha = 0.65 + 0.35 * Math.sin(now * 0.005);
  ctx.fillStyle = `rgba(230, 233, 242, ${pulseAlpha.toFixed(3)})`;
  ctx.font = '600 20px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Press Space or Click to Start', canvas.width / 2, canvas.height / 2 + 132);

  ctx.restore();
}

function drawCountdownOverlay() {
  const elapsed = Math.max(0, COUNTDOWN_TOTAL_SEC - countdownTimer);
  const stepIndex = Math.min(COUNTDOWN_STEPS.length - 1, Math.floor(elapsed / COUNTDOWN_STEP_SEC));
  const stepProgress = (elapsed % COUNTDOWN_STEP_SEC) / COUNTDOWN_STEP_SEC;
  const label = COUNTDOWN_STEPS[stepIndex];
  const isGo = label === 'GO!';

  // Pop-in scale and smooth fade near the end of each step
  const easeOut = 1 - Math.pow(1 - Math.min(1, stepProgress * 2.2), 3);
  const scale = 1.5 - 0.5 * easeOut;
  const alpha = stepProgress > 0.78 ? Math.max(0, 1 - (stepProgress - 0.78) / 0.22) : 1;

  ctx.save();
  ctx.fillStyle = 'rgba(10, 12, 18, 0.38)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Level header above countdown text
  ctx.fillStyle = '#dbe4ff';
  ctx.font = '600 20px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Level ${currentLevel}`, canvas.width / 2, canvas.height / 2 - 72);

  // Animated 3 - 2 - 1 - GO!
  ctx.translate(canvas.width / 2, canvas.height / 2 + 6);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;

  ctx.font = '800 76px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(18, 20, 28, 0.9)';
  ctx.strokeText(label, 0, 0);

  ctx.fillStyle = isGo ? '#51cf66' : '#fcc419';
  ctx.fillText(label, 0, 0);

  ctx.restore();
}

function drawLevelClearBanner() {
  ctx.save();
  ctx.fillStyle = 'rgba(18, 20, 28, 0.84)';
  ctx.fillRect(0, canvas.height / 2 - 52, canvas.width, 104);

  ctx.strokeStyle = '#fcc419';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, canvas.height / 2 - 52);
  ctx.lineTo(canvas.width, canvas.height / 2 - 52);
  ctx.moveTo(0, canvas.height / 2 + 52);
  ctx.lineTo(canvas.width, canvas.height / 2 + 52);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#fcc419';
  ctx.font = '700 36px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Level Clear!', canvas.width / 2, canvas.height / 2 - 12);

  ctx.fillStyle = '#e6e9f2';
  ctx.font = '500 16px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Advancing to Level ${currentLevel + 1} (+1 HP)...`, canvas.width / 2, canvas.height / 2 + 24);
  ctx.restore();
}

/** Main animation frame loop handling countdowns, combat updates, and canvas rendering. */
function gameLoop(now = performance.now()) {
  const dt = Math.min((now - lastFrameTime) / 1000, 0.1);
  lastFrameTime = now;

  if (gameState === 'countdown') {
    const elapsed = Math.max(0, COUNTDOWN_TOTAL_SEC - countdownTimer);
    const currentStep = Math.min(COUNTDOWN_STEPS.length - 1, Math.floor(elapsed / COUNTDOWN_STEP_SEC));

    if (currentStep !== lastCountdownStep) {
      lastCountdownStep = currentStep;
      playCountdownCue(currentStep);
    }

    countdownTimer -= dt;
    if (countdownTimer <= 0) {
      countdownTimer = 0;
      gameState = 'playing';
    }
  } else if (gameState === 'playing') {
    if (levelTransitionTimer > 0) {
      levelTransitionTimer -= dt;
      if (levelTransitionTimer <= 0) {
        player.hp = Math.min(MAX_HP, player.hp + 1);
        loadLevel(currentLevel + 1);
      }
    } else {
      elapsedTime += dt;
      updateTimerDisplay();
      updateHazards(dt);
      updatePlayer(dt);
      updateEnemies(dt);

      if (enemies.length === 0) {
        if (currentLevel < MAX_LEVEL) {
          levelTransitionTimer = LEVEL_CLEAR_DELAY_SEC;
          keys.clear();
          playLevelClearSound();
        } else {
          gameState = 'won';
          keys.clear();
          playVictorySound();
        }
      } else {
        checkPlayerDamage();
      }
    }
  }

  if (warningFlashTimer > 0) {
    warningFlashTimer = Math.max(0, warningFlashTimer - dt * 60);
  }

  updateParticles(now, dt);
  updateDashTrail(dt);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawHazards();
  drawEnemies();
  drawParticles(now);
  drawDashTrail();
  drawPlayer();
  drawBashEffect();
  drawHealthHUD();
  drawWarningBorder();

  if (gameState === 'start') {
    drawStartOverlay(now);
  } else if (gameState === 'countdown') {
    drawCountdownOverlay();
  } else if (gameState === 'playing' && levelTransitionTimer > 0) {
    drawLevelClearBanner();
  } else if (gameState === 'lost') {
    drawOverlay('Game Over!', '#ff6b6b', 'Click Restart or press R to try again');
  } else if (gameState === 'won') {
    drawOverlay(
      `Victory! Final Score: ${score}`,
      '#51cf66',
      'Press R or Click Restart to play again'
    );
  }

  requestAnimationFrame(gameLoop);
}

window.addEventListener('keydown', handleKeyDown);
window.addEventListener('keyup', handleKeyUp);
window.addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    keys.clear();
  }
});
canvas.addEventListener('mousedown', handleCanvasMouseDown);
if (musicBtn) {
  musicBtn.addEventListener('click', () => {
    toggleMusic();
    musicBtn.blur();
  });
}
if (restartBtn) {
  restartBtn.addEventListener('click', () => {
    initAudio();
    resetGame();
    restartBtn.blur();
  });
}

updateMusicButton();
updateScoreDisplay();
updateTimerDisplay();
loadLevel(1, 'start');
requestAnimationFrame(gameLoop);
