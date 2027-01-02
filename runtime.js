// Wasm toy runtime + sample-exact IMA-ADPCM (.hbank) WebAudio player.
import { createPresenter, FB_WIDTH, FB_HEIGHT } from './presenter.js?v=c3ac45ea';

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
            // The first gesture or even a hamster tap can precede iframe readiness.
            if (this.desiredPlay) this.unlock();
            else ev.target.pauseVideo();
          },
          onStateChange: (ev) => {
            // Double-guarantee infinite looping when the embed hits ENDED (0).
            if (ev.data === 0 && this.desiredPlay) {
              try {
                ev.target.seekTo(0, true);
                ev.target.playVideo();
              } catch {}
            } else if (ev.data === 1 && !this.desiredPlay) {
              // A queued autoplay must not undo the attention pause.
              ev.target.pauseVideo();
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
    // Wasm publishes the complete loop state every tick. Only post changes to
    // the iframe. Blocked autoplay is retried directly in a gesture handler.
    if (playing === this.desiredPlay && (!playing || nextVol === this.desiredVolume)) return;
    this.desiredPlay = playing;
    if (playing) this.desiredVolume = nextVol;
    if (!this.ready || !this.player) return;
    try {
      if (playing) {
        this.player.setVolume(this.desiredVolume);
        this.player.unMute();
        this.player.playVideo();
      } else {
        this.player.pauseVideo();
      }
    } catch {}
  }

  currentTimeMs() {
    if (!this.ready || !this.player || !this.desiredPlay) return null;
    try {
      if (this.player.getPlayerState?.() !== 1) return null;
      const t = this.player.getCurrentTime?.();
      return Number.isFinite(t) && t >= 0 ? t * 1000 : null;
    } catch { return null; }
  }
}

class ToyAudio {
  constructor(ytMusic = null) {
    this.ytMusic = ytMusic;
    this.bankMap = null;
    this.ctx = null;
    this.master = null;
    this.buffers = new Map();
    this.bankDecoded = false;
    this.streamRaw = new Map();      // id -> ArrayBuffer for external streaming loops (e.g. hell_bgm.m4a)
    this.streamDecoding = new Set(); // id currently decoding via decodeAudioData
    this.loopBounds = new Map();     // id -> { start, end } AAC priming-trimmed loop bounds (sec)
    this.loops = new Map();          // id -> { src, gainNode }
    this.pendingLoops = new Map();   // id -> { gain, pitch } before unlock or decode
    this.activeSfx = new Set();
    this.pendingSfx = null;
    this.interacted = false;
    this.unlocked = false;
  }

  loadBank(bankMap) {
    this.bankMap = bankMap;
    this._decodeBuffers();
    if (this.unlocked) this._flushPending();
  }

  loadStreamLoop(id, arrayBuffer) {
    this.streamRaw.set(id, arrayBuffer);
    this._decodeStreamLoops();
  }

  _decodeBuffers() {
    if (!this.ctx || !this.bankMap || this.bankDecoded) return;
    this.bankDecoded = true;
    for (const [id, entry] of this.bankMap.entries()) {
      const ab = this.ctx.createBuffer(entry.channels, entry.numSamples, entry.sampleRate);
      for (let c = 0; c < entry.channels; c++) {
        ab.copyToChannel(entry.pcm[c], c);
      }
      this.buffers.set(id, ab);
    }
  }

  _computeLoopBounds(ab) {
    // Trim any tiny AAC encoder priming/trailing silence so WebAudio loops cleanly on Beat 1.
    const sr = ab.sampleRate;
    const len = ab.length;
    const scan = Math.min(len, Math.floor(sr * 0.25));
    const ch0 = ab.getChannelData(0);
    const ch1 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : ch0;
    const thr = 2e-4;
    let startIdx = 0;
    for (let i = 0; i < scan; i++) {
      if (Math.abs(ch0[i]) > thr || Math.abs(ch1[i]) > thr) {
        startIdx = i;
        break;
      }
    }
    let endIdx = len;
    for (let i = len - 1; i >= Math.max(startIdx + 1, len - scan); i--) {
      if (Math.abs(ch0[i]) > thr || Math.abs(ch1[i]) > thr) {
        endIdx = i + 1;
        break;
      }
    }
    if (endIdx <= startIdx + sr * 0.1) return { start: 0, end: ab.duration };
    return { start: startIdx / sr, end: endIdx / sr };
  }

  _decodeStreamLoops() {
    if (!this.ctx) return;
    for (const [id, raw] of [...this.streamRaw.entries()]) {
      if (this.buffers.has(id) || this.streamDecoding.has(id)) continue;
      this.streamDecoding.add(id);
      const copy = raw.slice(0);
      this.ctx.decodeAudioData(copy).then((ab) => {
        this.streamDecoding.delete(id);
        this.streamRaw.delete(id);
        this.buffers.set(id, ab);
        this.loopBounds.set(id, this._computeLoopBounds(ab));
        if (this.unlocked) this._flushPending();
      }).catch((err) => {
        this.streamDecoding.delete(id);
        console.error('Stream loop decode failed for id ' + id + ':', err);
      });
    }
  }

  _flushPending() {
    if (!this.unlocked || !this.ctx || this.buffers.size === 0) return;
    for (const [id, cfg] of [...this.pendingLoops.entries()]) {
      if (this.buffers.has(id)) {
        this.pendingLoops.delete(id);
        this.setLoop(id, cfg.gain, cfg.pitch);
      }
    }
    const pending = this.pendingSfx;
    this.pendingSfx = null;
    if (pending && performance.now() - pending.at < 300) {
      for (const sound of pending.sounds) this.playSfx(...sound);
    }
  }

  ensureUnlocked(gesture = false) {
    if (gesture) this.interacted = true;
    // Keep autoplay where the browser permits it. Where it requires a
    // gesture, a touch pointerdown can still precede user activation.
    const activated = navigator.userActivation?.hasBeenActive !== false;
    if (activated) this.ytMusic?.unlock();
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
          this._decodeStreamLoops();
          this._flushPending();
        }
      });
    }
    this._decodeBuffers();
    this._decodeStreamLoops();
    if (this.ctx.state === 'running') {
      this.unlocked = true;
      this._flushPending();
    } else if (activated && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted')) {
      this.ctx.resume().then(() => {
        if (this.ctx && this.ctx.state === 'running') {
          this.unlocked = true;
          this._decodeBuffers();
          this._decodeStreamLoops();
          this._flushPending();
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
      const bounds = this.loopBounds.get(id);
      if (bounds) {
        src.loopStart = bounds.start;
        src.loopEnd = bounds.end;
      }
      src.playbackRate.value = Math.max(0.25, Math.min(3.0, pitch || 1.0));
      const g = this.ctx.createGain();
      g.gain.value = Math.max(0, Math.min(2.0, gain));
      src.connect(g);
      g.connect(this.master);
      src.start(0, bounds ? bounds.start : 0);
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
    this.pendingSfx = null;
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
    let pending = null;
    for (let i = 0; i < count; i++) {
      const off = i * 5;
      const op = cmds[off] | 0;
      const id = cmds[off + 1] | 0;
      const gain = cmds[off + 2];
      const pitch = cmds[off + 3];
      const pan = cmds[off + 4];
      if (op === 1) {
        if (this.unlocked && this.bankMap) {
          this.playSfx(id, gain, pitch, pan);
        } else if (this.interacted && this.ctx) {
          // A first FIRE press can precede touchend. Keep only the last
          // audible tick, so unlocking never replays an entire burst.
          pending ??= { at: performance.now(), sounds: [] };
          pending.sounds.push([id, gain, pitch, pan]);
          this.pendingSfx = pending;
        }
      } else if (op === 2) this.setLoop(id, gain, pitch);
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

// A mouse, a key and several fingers may own the same Wasm action. Only
// publish its two edges, even when owners lift in a different order.
function createInput(wasm) {
  const buttons = new Map();
  const keys = new Map();
  function edge(map, code, owner, down) {
    if (down) {
      if (!map.has(code)) map.set(code, new Set());
      const owners = map.get(code);
      const first = owners.size === 0;
      owners.add(owner);
      return first;
    }
    const owners = map.get(code);
    if (!owners?.delete(owner) || owners.size) return false;
    map.delete(code);
    return true;
  }
  return {
    button(code, owner, down, x = 0.5, y = 0.5) {
      if (!edge(buttons, code, owner, down)) return;
      if (down) wasm.on_pointer_down(code, x, y);
      else wasm.on_pointer_up(code);
    },
    key(code, owner, down) {
      if (edge(keys, code, owner, down)) wasm.on_key(code, Number(down));
    },
    clear() {
      for (const code of buttons.keys()) wasm.on_pointer_up(code);
      for (const code of keys.keys()) wasm.on_key(code, 0);
      buttons.clear();
      keys.clear();
    },
  };
}

const TAP_RADIUS = 9; // CSS pixels, independent of device pixel ratio
const TAP_MS = 280;
const TURN_GAIN = 1.6;

function bindTouch(canvas, controls, wasm, input, cursor) {
  const fingers = new Map();
  const jump = controls?.querySelector('#jump');
  const ads = controls?.querySelector('#ads');
  const fire = controls?.querySelector('#fire');
  const breath = controls?.querySelector('#breath');
  const reload = controls?.querySelector('#reload');
  const interact = controls?.querySelector('#interact');
  let look = null;
  let latched = false;
  let hellMode = false;
  let prompt = 0;
  let switchId = -2;
  let reloading = false;
  let recovering = false;

  function latch(on) {
    latched = on;
    ads.setAttribute('aria-pressed', String(on));
    input.button(2, 'ads', on);
  }

  function press(button, id, down) {
    if (button === ads) {
      if (hellMode) {
        // In Breached/Hell mode RMB fires Cheek-Blast (momentary, not ADS toggle).
        input.button(2, id, down);
        button.classList.toggle('held', down || [...fingers.values()].some(f => f.button === button));
        return;
      }
      if (down) latch(!latched);
      return;
    }
    if (button === jump) input.key(KEY_MAP.Space, id, down);
    // BREATH also pulls up the sights in RangeNormal so two thumbs can steady
    // and fire. In Breached/Hell mode it maps cleanly to Shift (Dash / Slam).
    if (button === fire) input.button(0, id, down);
    if (button === breath) {
      if (!hellMode) input.button(2, id, down);
      input.key(KEY_MAP.ShiftLeft, id, down);
    }
    if (button === reload) input.key(KEY_MAP.KeyR, id, down);
    if (button === interact) input.key(KEY_MAP.KeyE, id, down);
    button.classList.toggle('held', down || [...fingers.values()].some(f => f.button === button));
  }

  window.addEventListener('pointerdown', e => {
    const button = e.target.closest?.('#controls button');
    if (e.pointerType !== 'touch' && !button) return;
    e.preventDefault();
    if (controls) document.body.classList.add('touch-range');
    if (!button && look) {
      look.tap = false; // a pinch or a second finger can never become a tap
      return;
    }
    if (!controls && !e.isPrimary) return;
    if (button === ads && [...fingers.values()].some(f => f.button === ads)) return;
    if (button === fire && reloading) return;

    const finger = {
      button, x: e.clientX, y: e.clientY, start: e.timeStamp,
      tap: !controls && e.target === canvas,
      dragging: !!controls && !button,
    };
    fingers.set(e.pointerId, finger);
    e.target.setPointerCapture(e.pointerId);
    if (button) press(button, e.pointerId, true);
    else look = finger;
  });

  function move(finger, e) {
    // A FIRE drag can aim while the other thumb holds BREATH. A dedicated
    // look finger always takes priority over drift on the trigger.
    if (finger !== look && finger.button !== fire) return;
    const dx = e.clientX - finger.x;
    const dy = e.clientY - finger.y;
    if (!dx && !dy) return;
    if (!finger.dragging && Math.hypot(dx, dy) < TAP_RADIUS) return;
    finger.tap = false;
    finger.dragging = true;
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (look && finger !== look) return;
    if (controls) {
      const scale = TURN_GAIN * FB_WIDTH / Math.max(1, canvas.clientWidth);
      wasm.on_pointer_move(0.5, 0.5, dx * scale, dy * scale);
    } else {
      // Integrate a virtual hover position. Lifting and re-gripping at a
      // different spot should not jump the camera to the new fingertip.
      cursor.x = Math.max(0, Math.min(1, cursor.x + dx / Math.max(1, canvas.clientWidth)));
      cursor.y = Math.max(0, Math.min(1, cursor.y + dy / Math.max(1, canvas.clientHeight)));
      wasm.on_pointer_move(cursor.x, cursor.y, 0, 0);
    }
  }

  window.addEventListener('pointermove', e => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    // A fast out-and-back drag may be coalesced into one event.
    if (!finger.dragging) {
      for (const sample of e.getCoalescedEvents?.() ?? []) move(finger, sample);
    }
    move(finger, e);
  });

  function finish(id, up) {
    const finger = fingers.get(id);
    if (!finger) return;
    fingers.delete(id);
    if (up) move(finger, up);
    if (finger === look) look = null;
    if (finger.button) {
      press(finger.button, id, false);
      if (!up && finger.button === ads && !hellMode) latch(false);
    } else if (up && finger.tap && up.timeStamp - finger.start <= TAP_MS) {
      const rect = canvas.getBoundingClientRect();
      const x = (up.clientX - rect.left) / rect.width;
      const y = (up.clientY - rect.top) / rect.height;
      if (x < 0 || y < 0 || x > 1 || y > 1) return;
      input.button(0, id, true, x, y);
      input.button(0, id, false);
      // Backrooms hit testing also moves the hover cursor. Preserve the view.
      wasm.on_pointer_move(cursor.x, cursor.y, 0, 0);
    }
  }
  window.addEventListener('pointerup', e => finish(e.pointerId, e));
  window.addEventListener('pointercancel', e => finish(e.pointerId));
  window.addEventListener('lostpointercapture', e => finish(e.pointerId));

  function cancel() {
    for (const id of fingers.keys()) finish(id);
    if (latched) latch(false);
  }

  function update() {
    if (!controls || !document.body.classList.contains('touch-range')) return;
    // The range drops touch inputs only once the guard tackle locks in
    // (NOT during the live 1.0s guard takedown grace window on slot 33).
    const inGrace = wasm.debug_state(33) > 0;
    if ((latched || fingers.size) && wasm.debug_state(22) && !inGrace) cancel();
    const nextHell = wasm.debug_state(31) >= 1;
    if (nextHell !== hellMode) {
      hellMode = nextHell;
      document.body.classList.toggle('hell-mode', hellMode);
      if (hellMode && latched) latch(false);
      if (ads) {
        ads.firstChild.textContent = hellMode ? 'BLAST' : 'ADS';
        ads.querySelector('span').textContent = hellMode ? 'CHEEK BLAST' : 'AIM';
      }
      if (breath) {
        breath.firstChild.textContent = hellMode ? 'DASH' : 'BREATH';
        breath.querySelector('span').textContent = hellMode ? 'SLIDE / SLAM' : 'HOLD';
      }
    }
    const loading = !hellMode && wasm.debug_state(15) > 0;
    if (loading !== reloading) {
      reloading = loading;
      reload.querySelector('span').textContent = loading ? 'RELOADING' : 'RELOAD';
      // R clears the trigger in Wasm. A finger left on it cannot keep
      // the button latched or swallow a fresh press after reloading.
      if (loading) {
        for (const [id, finger] of fingers) if (finger.button === fire) finish(id);
      }
    }
    const tired = !hellMode && breath.classList.contains('held') && !wasm.debug_state(16);
    if (tired !== recovering) {
      recovering = tired;
      if (!hellMode) breath.querySelector('span').textContent = tired ? 'RECOVERING' : 'HOLD';
    }
    const next = wasm.debug_state(30);
    const target = next === 2 ? wasm.debug_state(29) : -2;
    if (next === prompt && target === switchId) return;
    prompt = next;
    switchId = target;
    reload.classList.toggle('suggested', prompt === 1);
    interact.classList.toggle('suggested', prompt === 2);
    interact.querySelector('span').textContent =
      target === -2 ? 'SWITCH' : target === -1 ? 'NEW TARGET' : `${target}m`;
  }

  return { cancel, update };
}

export async function bootToy({
  wasmUrl,
  hbankUrl,
  streamLoops = null,
  pointerLock = false,
  rawPresent = false,
  youtubeMusicId = null,
  youtubeVolume = 50,
}) {
  const canvas = document.getElementById('screen');
  const view = document.getElementById('view');
  const controls = document.getElementById('controls');
  if (controls && navigator.maxTouchPoints > 0) {
    document.body.classList.add('touch-range');
  }
  const presenter = createPresenter(canvas, { rawPresent });
  const ytMusic = youtubeMusicId ? new HiddenYouTubeLoop(youtubeMusicId, youtubeVolume) : null;
  const audio = new ToyAudio(ytMusic);
  // Try unlocking WebAudio immediately on page load so link-navigated pages
  // start BGM without waiting for an extra click inside the canvas.
  audio.ensureUnlocked();

  // Register before the first fetch. Some browsers activate media only on
  // touchend, and the user may already have touched while Wasm was loading.
  const unlock = () => audio.ensureUnlocked(true);
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('wheel', unlock, { passive: true });
  window.addEventListener('touchstart', e => {
    if (e.cancelable) e.preventDefault(); // suppress compatibility mouse clicks
    unlock();
  }, { passive: false });
  window.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
  window.addEventListener('contextmenu', e => {
    if (e.target === canvas || e.pointerType === 'touch' || e.target.closest?.('#controls')) {
      e.preventDefault();
    }
  });

  // Fetch Wasm, audio bank, and optional streaming BGM loops in parallel,
  // booting Wasm immediately without blocking first render on audio decode.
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

  if (streamLoops) {
    for (const [idKey, url] of Object.entries(streamLoops)) {
      const id = Number(idKey);
      fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error('Stream loop load failed (' + id + '): ' + r.status);
          return r.arrayBuffer();
        })
        .then((buf) => {
          audio.loadStreamLoop(id, buf);
          audio.ensureUnlocked();
        })
        .catch((err) => console.error(err));
    }
  }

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
    // A fractional grid track can round up in clientHeight, crossing the
    // safe-area boundary on a squat viewport.
    const bounds = view.getBoundingClientRect();
    const vw = Math.floor(bounds.width);
    const vh = Math.floor(bounds.height);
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
  new ResizeObserver(layoutCanvas).observe(view);
  layoutCanvas();

  const input = createInput(wasm);
  const cursor = { x: 0.5, y: 0.5 };
  const touch = bindTouch(canvas, controls, wasm, input, cursor);
  window.addEventListener('resize', touch.cancel);
  const normPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const nx = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5;
    const ny = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0.5;
    return [nx, ny];
  };

  const handleMove = (e) => {
    if (e.pointerType === 'touch') return;
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      wasm.on_pointer_move(0.5, 0.5, e.movementX || 0, e.movementY || 0);
    } else {
      const [nx, ny] = normPos(e);
      const dx = pointerLock ? (nx - cursor.x) * FB_WIDTH : (e.movementX || 0);
      const dy = pointerLock ? (ny - cursor.y) * FB_HEIGHT : (e.movementY || 0);
      cursor.x = nx;
      cursor.y = ny;
      wasm.on_pointer_move(nx, ny, dx, dy);
    }
  };
  window.addEventListener('pointermove', handleMove);

  // Track mouse buttons via mousedown/mouseup because Pointer Events suppress
  // pointerdown/pointerup for chorded presses (e.g. LMB fire while holding RMB ADS).
  const pressButton = (btn, e) => {
    if (e.sourceCapabilities?.firesTouchEvents) return;
    e.preventDefault();
    audio.ensureUnlocked();
    const wasLocked = document.pointerLockElement === canvas;
    if (pointerLock && !wasLocked && canvas.requestPointerLock) {
      try { canvas.requestPointerLock()?.catch(() => {}); } catch {}
    }
    const [nx, ny] = normPos(e);
    cursor.x = nx;
    cursor.y = ny;
    input.button(btn, e.pointerType || 'mouse', true, nx, ny);
  };

  canvas.addEventListener('mousedown', (e) => pressButton(e.button, e));
  window.addEventListener('mouseup', e => {
    if (!e.sourceCapabilities?.firesTouchEvents) input.button(e.button, 'mouse', false);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') pressButton(e.button, e);
  });
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'pen') input.button(e.button, 'pen', false);
  });

  window.addEventListener('keydown', (e) => {
    unlock();
    const code = KEY_MAP[e.code];
    if (code) {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      input.key(code, e.code, true);
    }
  });

  window.addEventListener('keyup', (e) => {
    const code = KEY_MAP[e.code];
    if (code) input.key(code, e.code, false);
  });

  const releaseAll = () => {
    touch.cancel();
    input.clear();
  };
  window.addEventListener('blur', releaseAll);
  window.addEventListener('pagehide', releaseAll);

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
    if (wasm.sync_music_time_ms && ytMusic) {
      const ytMs = ytMusic.currentTimeMs();
      if (ytMs !== null) wasm.sync_music_time_ms(ytMs);
    }
    wasm.render();
    const fbPtr = wasm.fb_ptr();
    const bytes = new Uint8Array(wasm.memory.buffer, fbPtr, FB_WIDTH * FB_HEIGHT * 4);
    presenter.presentBytes(bytes);
    touch.update();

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
      releaseAll();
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
