// Zero-UI Wasm Toy Runtime + Sample-Exact IMA-ADPCM (.hbank) WebAudio Player.
import { createPresenter, FB_WIDTH, FB_HEIGHT } from './presenter.js?v=209dc417';

const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
  50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
  253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
  3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

export function decodeAdpcmChannel(bytes, offset, numSamples) {
  const out = new Float32Array(numSamples);
  if (numSamples === 0) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  let pred = view.getInt16(0, true);
  let index = bytes[offset + 2];
  if (index > 88) index = 88;
  out[0] = pred / 32768.0;
  let pos = offset + 4;
  let low = true;
  for (let i = 1; i < numSamples; i++) {
    const byte = bytes[pos];
    const nibble = low ? (byte & 0x0f) : ((byte >> 4) & 0x0f);
    if (!low) pos++;
    low = !low;
    const step = STEP_TABLE[index];
    let delta = step >> 3;
    if (nibble & 4) delta += step;
    if (nibble & 2) delta += step >> 1;
    if (nibble & 1) delta += step >> 2;
    pred += (nibble & 8) ? -delta : delta;
    if (pred > 32767) pred = 32767;
    else if (pred < -32768) pred = -32768;
    index += INDEX_TABLE[nibble];
    if (index < 0) index = 0;
    else if (index > 88) index = 88;
    out[i] = pred / 32768.0;
  }
  return out;
}

export function parseHbank(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'HBK1') throw new Error('Invalid HBK1 magic: ' + magic);
  const count = view.getUint32(4, true);
  const entries = new Map();
  let dir = 8;
  for (let i = 0; i < count; i++) {
    const id = view.getUint32(dir, true);
    const sampleRate = view.getUint32(dir + 4, true);
    const channels = view.getUint32(dir + 8, true);
    const numSamples = view.getUint32(dir + 12, true);
    const dataOffset = view.getUint32(dir + 16, true);
    const dataBytes = view.getUint32(dir + 20, true);
    dir += 24;
    const perChBytes = 4 + Math.ceil(Math.max(0, numSamples - 1) / 2);
    const pcm = [];
    for (let c = 0; c < channels; c++) {
      pcm.push(decodeAdpcmChannel(bytes, dataOffset + c * perChBytes, numSamples));
    }
    entries.set(id, { id, sampleRate, channels, numSamples, pcm, dataBytes });
  }
  return entries;
}

class HiddenYouTubeLoop {
  constructor(videoId, baseVolume = 50) {
    this.videoId = videoId;
    this.baseVolume = Math.max(0, Math.min(100, baseVolume));
    this.player = null;
    this.ready = false;
    this.desiredPlay = true;
    this.desiredVolume = this.baseVolume;
    this.started = false;
    this._mount();
  }

  _mount() {
    if (typeof document === 'undefined') return;
    const host = document.createElement('div');
    host.id = 'yt-bgm-host';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;width:200px;height:200px;opacity:0;pointer-events:none;overflow:hidden;';
    const target = document.createElement('div');
    host.appendChild(target);
    document.body.appendChild(host);

    const initPlayer = () => {
      if (this.player || !window.YT?.Player) return;
      const origin = location.protocol.startsWith('http') ? location.origin : undefined;
      this.player = new window.YT.Player(target, {
        width: '200',
        height: '200',
        videoId: this.videoId,
        playerVars: {
          autoplay: 1,
          loop: 1,
          playlist: this.videoId,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          ...(origin ? { origin } : {}),
        },
        events: {
          onReady: (ev) => {
            this.ready = true;
            try {
              ev.target.setVolume(this.desiredVolume);
              ev.target.unMute();
              if (this.desiredPlay) ev.target.playVideo();
            } catch {}
          },
          onStateChange: (ev) => {
            // Double-guarantee infinite looping when the embed hits ENDED (0).
            if (ev.data === 0 && this.desiredPlay) {
              try {
                ev.target.seekTo(0, true);
                ev.target.playVideo();
              } catch {}
            } else if (ev.data === 1) {
              this.started = true;
            }
          },
        },
      });
    };

    if (window.YT?.Player) {
      initPlayer();
      return;
    }
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try { prevReady?.(); } catch {}
      initPlayer();
    };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      document.head.appendChild(s);
    }
  }

  unlock() {
    if (!this.ready || !this.player || !this.desiredPlay) return;
    try {
      this.player.setVolume(this.desiredVolume);
      this.player.unMute();
      const st = this.player.getPlayerState?.();
      if (st !== 1 && st !== 3) this.player.playVideo();
    } catch {}
  }

  setDesired(playing, gain = 0.41) {
    const nextVol = Math.max(0, Math.min(100, Math.round((gain / 0.41) * this.baseVolume)));
    const changed = playing !== this.desiredPlay;
    this.desiredPlay = playing;
    this.desiredVolume = playing ? nextVol : this.desiredVolume;
    if (!this.ready || !this.player) return;
    try {
      if (playing) {
        this.player.setVolume(this.desiredVolume);
        this.player.unMute();
        const st = this.player.getPlayerState?.();
        if (changed || (!this.started && st !== 1 && st !== 3)) {
          this.player.playVideo();
        }
      } else if (changed) {
        this.player.pauseVideo();
      }
    } catch {}
  }
}

class ToyAudio {
  constructor(ytMusic = null) {
    this.ytMusic = ytMusic;
    this.bankMap = null;
    this.ctx = null;
    this.master = null;
    this.buffers = new Map();
    this.loops = new Map();        // id -> { src, gainNode }
    this.pendingLoops = new Map(); // id -> { gain, pitch } before unlock or bank load
    this.activeSfx = new Set();
    this.unlocked = false;
  }

  loadBank(bankMap) {
    this.bankMap = bankMap;
    this._decodeBuffers();
    if (this.unlocked) this._flushPendingLoops();
  }

  _decodeBuffers() {
    if (!this.ctx || !this.bankMap || this.buffers.size > 0) return;
    for (const [id, entry] of this.bankMap.entries()) {
      const ab = this.ctx.createBuffer(entry.channels, entry.numSamples, entry.sampleRate);
      for (let c = 0; c < entry.channels; c++) {
        ab.copyToChannel(entry.pcm[c], c);
      }
      this.buffers.set(id, ab);
    }
  }

  _flushPendingLoops() {
    if (!this.unlocked || !this.ctx || this.buffers.size === 0) return;
    for (const [id, cfg] of [...this.pendingLoops.entries()]) {
      if (this.buffers.has(id)) {
        this.pendingLoops.delete(id);
        this.setLoop(id, cfg.gain, cfg.pitch);
      }
    }
  }

  ensureUnlocked() {
    this.ytMusic?.unlock();
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.85;
      this.master.connect(this.ctx.destination);
      this.ctx.addEventListener?.('statechange', () => {
        if (this.ctx && this.ctx.state === 'running') {
          this.unlocked = true;
          this._decodeBuffers();
          this._flushPendingLoops();
        }
      });
    }
    this._decodeBuffers();
    if (this.ctx.state === 'running') {
      this.unlocked = true;
      this._flushPendingLoops();
    } else if (this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => {
        if (this.ctx && this.ctx.state === 'running') {
          this.unlocked = true;
          this._flushPendingLoops();
        }
      }).catch(() => {});
    }
  }

  playSfx(id, gain, pitch, pan) {
    if (!this.unlocked || !this.ctx) return;
    const buf = this.buffers.get(id);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.25, Math.min(3.0, pitch || 1.0));
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, Math.min(2.0, gain));
    src.connect(g);
    if (typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan || 0));
      g.connect(p);
      p.connect(this.master);
    } else {
      g.connect(this.master);
    }
    this.activeSfx.add(src);
    src.onended = () => this.activeSfx.delete(src);
    src.start();
  }

  setLoop(id, gain, pitch) {
    if (id === 0 && this.ytMusic) {
      this.ytMusic.setDesired(gain > 0.001, gain);
      return;
    }
    if (!this.unlocked || !this.ctx || !this.buffers.has(id)) {
      this.pendingLoops.set(id, { gain, pitch });
      return;
    }
    let state = this.loops.get(id);
    if (!state) {
      const buf = this.buffers.get(id);
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = Math.max(0.25, Math.min(3.0, pitch || 1.0));
      const g = this.ctx.createGain();
      g.gain.value = Math.max(0, Math.min(2.0, gain));
      src.connect(g);
      g.connect(this.master);
      src.start();
      state = { src, gainNode: g };
      this.loops.set(id, state);
    } else {
      const now = this.ctx.currentTime;
      state.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(2.0, gain)), now, 0.03);
      state.src.playbackRate.setTargetAtTime(Math.max(0.25, Math.min(3.0, pitch || 1.0)), now, 0.03);
    }
  }

  stopLoop(id) {
    if (id === 0 && this.ytMusic) {
      this.ytMusic.setDesired(false, 0);
      return;
    }
    this.pendingLoops.delete(id);
    const state = this.loops.get(id);
    if (state) {
      try { state.src.stop(); } catch {}
      this.loops.delete(id);
    }
  }

  stopAllSfx() {
    for (const src of this.activeSfx) {
      try { src.stop(); } catch {}
    }
    this.activeSfx.clear();
  }

  drain(wasm) {
    const count = wasm.audio_cmd_count();
    if (count <= 0) return;
    const ptr = wasm.audio_cmd_ptr();
    const cmds = new Float32Array(wasm.memory.buffer, ptr, count * 5);
    for (let i = 0; i < count; i++) {
      const off = i * 5;
      const op = cmds[off] | 0;
      const id = cmds[off + 1] | 0;
      const gain = cmds[off + 2];
      const pitch = cmds[off + 3];
      const pan = cmds[off + 4];
      if (op === 1) this.playSfx(id, gain, pitch, pan);
      else if (op === 2) this.setLoop(id, gain, pitch);
      else if (op === 3) this.stopLoop(id);
      else if (op === 4) this.stopAllSfx();
    }
  }
}

const KEY_MAP = {
  KeyW: 1, ArrowUp: 1,
  KeyA: 2, ArrowLeft: 2,
  KeyS: 3, ArrowDown: 3,
  KeyD: 4, ArrowRight: 4,
  ShiftLeft: 5, ShiftRight: 5,
  KeyR: 6,
  KeyT: 7,
  Space: 8,
  KeyE: 9,
};

export async function bootToy({
  wasmUrl,
  hbankUrl,
  pointerLock = false,
  youtubeMusicId = null,
  youtubeVolume = 50,
}) {
  const canvas = document.getElementById('screen');
  const presenter = createPresenter(canvas);
  const ytMusic = youtubeMusicId ? new HiddenYouTubeLoop(youtubeMusicId, youtubeVolume) : null;
  const audio = new ToyAudio(ytMusic);
  // Try unlocking WebAudio immediately on page load so link-navigated pages
  // start BGM without waiting for an extra click inside the canvas.
  audio.ensureUnlocked();

  // Fetch Wasm and audio bank in parallel, but boot Wasm immediately without
  // blocking first render on the audio download/decode.
  const bankPromise = fetch(hbankUrl)
    .then((r) => {
      if (!r.ok) throw new Error('Audio bank load failed: ' + r.status);
      return r.arrayBuffer();
    })
    .then((buf) => {
      audio.loadBank(parseHbank(buf));
      audio.ensureUnlocked();
    })
    .catch((err) => console.error(err));

  const wasmResp = await fetch(wasmUrl);
  if (!wasmResp.ok) throw new Error('Wasm load failed: ' + wasmResp.status);
  const wasmBuf = await wasmResp.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(wasmBuf, {});
  const wasm = instance.exports;
  void bankPromise;

  const seed = ((Date.now() & 0xffff_ffff) ^ ((Math.random() * 0xffff_ffff) >>> 0)) >>> 0;
  wasm.init(seed || 1);
  audio.drain(wasm);
  wasm.render();

  const layoutCanvas = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let cw = vw;
    let ch = Math.floor(vw * 3 / 4);
    if (ch > vh) {
      ch = vh;
      cw = Math.floor(vh * 4 / 3);
    }
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    presenter.resize();
  };
  window.addEventListener('resize', layoutCanvas);
  layoutCanvas();

  let lastX = 0.5;
  let lastY = 0.5;
  const normPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const nx = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5;
    const ny = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0.5;
    return [nx, ny];
  };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const handleMove = (e) => {
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      wasm.on_pointer_move(0.5, 0.5, e.movementX || 0, e.movementY || 0);
    } else {
      const [nx, ny] = normPos(e);
      const dx = pointerLock ? (nx - lastX) * FB_WIDTH : (e.movementX || 0);
      const dy = pointerLock ? (ny - lastY) * FB_HEIGHT : (e.movementY || 0);
      lastX = nx;
      lastY = ny;
      wasm.on_pointer_move(nx, ny, dx, dy);
    }
  };
  window.addEventListener('pointermove', handleMove);
  const unlockOnce = () => audio.ensureUnlocked();
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('touchstart', unlockOnce, { passive: true });
  window.addEventListener('wheel', unlockOnce, { passive: true });

  // Track mouse buttons via mousedown/mouseup because Pointer Events suppress
  // pointerdown/pointerup for chorded presses (e.g. LMB fire while holding RMB ADS).
  const heldButtons = new Set();
  const pressButton = (btn, e) => {
    e.preventDefault();
    audio.ensureUnlocked();
    const wasLocked = document.pointerLockElement === canvas;
    if (pointerLock && !wasLocked && canvas.requestPointerLock) {
      try { canvas.requestPointerLock(); } catch {}
    }
    const [nx, ny] = normPos(e);
    lastX = nx;
    lastY = ny;
    if (!heldButtons.has(btn)) {
      heldButtons.add(btn);
      wasm.on_pointer_down(btn >>> 0, nx, ny);
    }
  };
  const releaseButton = (btn) => {
    if (heldButtons.delete(btn)) {
      wasm.on_pointer_up(btn >>> 0);
    }
  };

  canvas.addEventListener('mousedown', (e) => pressButton(e.button, e));
  window.addEventListener('mouseup', (e) => releaseButton(e.button));
  // Keep touch / pen support via pointer events without duplicating mouse events.
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') pressButton(e.button, e);
  });
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') releaseButton(e.button);
  });

  window.addEventListener('keydown', (e) => {
    audio.ensureUnlocked();
    const code = KEY_MAP[e.code];
    if (code) {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      wasm.on_key(code, 1);
    }
  });

  window.addEventListener('keyup', (e) => {
    const code = KEY_MAP[e.code];
    if (code) wasm.on_key(code, 0);
  });

  window.addEventListener('blur', () => {
    for (let k = 1; k <= 9; k++) wasm.on_key(k, 0);
    for (const btn of [...heldButtons]) releaseButton(btn);
  });

  let prev = performance.now();
  let acc = 0;
  let rafId = 0;
  const STEP = 1000 / 60;

  function frame(now) {
    rafId = 0;
    if (document.hidden) return;
    const dt = Math.min(100, Math.max(0, now - prev));
    prev = now;
    acc += dt;
    let steps = 0;
    while (acc >= STEP && steps < 4) {
      wasm.tick(STEP);
      audio.drain(wasm);
      acc -= STEP;
      steps++;
    }
    wasm.render();
    const fbPtr = wasm.fb_ptr();
    const bytes = new Uint8Array(wasm.memory.buffer, fbPtr, FB_WIDTH * FB_HEIGHT * 4);
    presenter.presentBytes(bytes);

    const hint = wasm.cursor_hint();
    if (document.pointerLockElement === canvas) {
      canvas.style.cursor = 'none';
    } else if (hint === 1) {
      canvas.style.cursor = 'pointer';
    } else if (hint === 2) {
      canvas.style.cursor = 'crosshair';
    } else {
      canvas.style.cursor = 'default';
    }
    rafId = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    } else if (!rafId) {
      prev = performance.now();
      acc = 0;
      rafId = requestAnimationFrame(frame);
    }
  });
  if (!document.hidden) rafId = requestAnimationFrame(frame);
}
