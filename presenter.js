// CPU display path for the toys' little-endian 0x00RRGGBB framebuffer.
export const FB_WIDTH = 320;
export const FB_HEIGHT = 240;

const PIXELS = FB_WIDTH * FB_HEIGHT;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const HOT_KNEE = 186;
const GRAIN_BIAS = 3;

// web/src/renderer.js uses (Bayer >> 1) - 3 for all three channels.
// Four spare bits per 5-bit channel let the VI accumulate all three
// weighted sums in parallel without a carry. Bits 23..29 hold
// R + 2G + B as a depth substitute. The toy ABI only exposes colour.
const RGB_MASK = (1 << 23) - 1;
const EDGE_THRESHOLD = 16; // about 33 levels on an 8-bit luma scale
const phaseBase = BAYER.map(value => (value >> 1) * 3 * 256);
const channel5 = new Int32Array(8 * 3 * 256);
for (let phase = 0; phase < 8; phase++) {
  const base = phase * 3 * 256;
  for (let i = 0; i < 256; i++) {
    const q = Math.max(0, Math.min(255, i + phase - 3)) >> 3;
    channel5[base + i] = q | (q << 23);
    channel5[base + 256 + i] = (q << 9) | (q << 24);
    channel5[base + 512 + i] = (q << 18) | (q << 23);
  }
}

// One table row per exposure. A channel reaches 31*16, plus up to 34
// half-steps of halation and 0..6 of biased grain. Saturate before gain.
const LEVELS = 544; // 31*16 + 34 + 6 + 1, rounded up to a multiple of 32
const tint = new Uint8ClampedArray(32 * 3 * LEVELS);
for (let loss = 0; loss < 32; loss++) {
  const gain = (256 - loss) / 256;
  for (let v = 0; v < LEVELS; v++) {
    const c = Math.max(0, Math.min(255, (v - GRAIN_BIAS) * 255 / (31 * 16)));
    // Mix in the slow-motion toe and cool lift only in the shadows and
    // midtones. Deep blacks and the warm end of the ramp stay neutral.
    const mix = 0.5 * Math.max(0, Math.min(1, c / 64, (192 - c) / 128));
    const i = loss * 3 * LEVELS + v;
    tint[i] = (c - 8 * mix) * gain;
    tint[i + LEVELS] = (c + (((c - 4) >> 4) - 4) * mix) * gain;
    tint[i + 2 * LEVELS] = (c + (((c - 2) >> 4) - 2) * mix) * gain;
  }
}

const exposure = new Uint16Array(PIXELS);
for (let y = 0; y < FB_HEIGHT; y++) {
  for (let x = 0; x < FB_WIDTH; x++) {
    // Half the normal lens falloff in shaders_fx.asm to leave room for
    // the range's breath vignette. Keep the scan locked to the source.
    const falloff = Math.max(0, ((x - 160) ** 2 >> 10) + ((y - 120) ** 2 >> 9) - 6);
    const loss = (falloff >> 1) + (y & 1) * 8;
    exposure[y * FB_WIDTH + x] = loss * 3 * LEVELS + GRAIN_BIAS;
  }
}

function sampleScene(xrgbBytes, scene, hot) {
  // Read the original frame throughout. Reusing filtered neighbours
  // would drag one-pixel details to the right.
  for (let y = 0; y < FB_HEIGHT; y++) {
    const row = (y & 3) << 2;
    const start = y * FB_WIDTH;
    let left = xrgbBytes[start * 4 + 2] + xrgbBytes[start * 4 + 1];
    for (let x = 0, p = start; x < FB_WIDTH; x++, p++) {
      const i = p * 4;
      const base = phaseBase[row | (x & 3)];
      const r = xrgbBytes[i + 2], g = xrgbBytes[i + 1], b = xrgbBytes[i];
      scene[p] = channel5[base + r] + channel5[base + 256 + g] + channel5[base + 512 + b];

      // fx_hot_knee on the 1:2:1 horizontal average of (R+G)/2.
      // Pure red eyes cannot trigger a yellow halo.
      const center = r + g;
      const right = x === FB_WIDTH - 1 ? center : xrgbBytes[i + 6] + xrgbBytes[i + 5];
      hot[p + 2 * FB_WIDTH] = ((left + 2 * center + right + 4) >> 3) - HOT_KNEE;
      left = center;
    }
  }
}

function resolve(scene, hot, dst, state) {
  for (let y = 0; y < FB_HEIGHT; y++) {
    for (let x = 0, p = y * FB_WIDTH; x < FB_WIDTH; x++, p++) {
      const center = scene[p];
      const c = center & RGB_MASK;
      let sum = c << 4;
      if (x > 0 && x < FB_WIDTH - 1 && y > 0 && y < FB_HEIGHT - 1) {
        const l = scene[p - 1], r = scene[p + 1];
        const up = scene[p - FB_WIDTH], down = scene[p + FB_WIDTH];
        const dx = Math.abs((l >>> 23) - (r >>> 23));
        const dy = Math.abs((up >>> 23) - (down >>> 23));
        const twiceY = (center >>> 23) * 2;

        // fx_vi: 7/8 centre + 1/8 horizontal, or 3/4 centre + 1/4 cross
        // at a silhouette. Skip a pair when the centre lies well outside
        // both neighbours' luma range (one-pixel strokes and glints).
        if (Math.abs((l >>> 23) + (r >>> 23) - twiceY) < dx + 2 * EDGE_THRESHOLD) {
          sum += (l & RGB_MASK) + (r & RGB_MASK) - 2 * c;
        }
        if (Math.max(dx, dy) >= EDGE_THRESHOLD
            && Math.abs((up >>> 23) + (down >>> 23) - twiceY) < dy + 2 * EDGE_THRESHOLD) {
          sum += (up & RGB_MASK) + (down & RGB_MASK) - 2 * c;
        }
      }

      // Match the five vertical PAVGB taps and half-strength blue bloom.
      const near = (hot[p + FB_WIDTH] + hot[p + 3 * FB_WIDTH] + 1) >> 1;
      const far = (hot[p] + hot[p + 4 * FB_WIDTH] + 1) >> 1;
      const glow = (((near + far + 1) >> 1) + hot[p + 2 * FB_WIDTH] + 1) >> 3;

      // Triangular monochrome grain, about +/-1.5 display levels. Only
      // the grain moves between frames, never the Bayer matrix.
      state = (Math.imul(state, 1664525) + 1013904223) | 0;
      const grain = (state >>> 30) - ((state >>> 28) & 3);
      const blueBase = exposure[p] + grain + glow;
      const warmBase = blueBase + glow;
      dst[p] = 0xff000000 | tint[warmBase + (sum & 511)]
        | (tint[warmBase + LEVELS + ((sum >> 9) & 511)] << 8)
        | (tint[blueBase + 2 * LEVELS + (sum >> 18)] << 16);
    }
  }
  return state;
}

export function createPresenter(canvas, { rawPresent = false } = {}) {
  canvas.width = FB_WIDTH;
  canvas.height = FB_HEIGHT;
  canvas.style.imageRendering = 'pixelated';
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const image = ctx.createImageData(FB_WIDTH, FB_HEIGHT);
  const dst = new Uint32Array(image.data.buffer, image.data.byteOffset, PIXELS);
  if (rawPresent) {
    // Engine already ran hamster-saucer-asm's depth-aware VI scene pass,
    // composited crisp HUD on top, and applied 1/8·6/8·1/8 fx_vi_hud.
    // Perform a pure 1:1 nearest blit with zero extra Bayer/scanlines/grain.
    function presentBytes(xrgbBytes) {
      for (let p = 0; p < PIXELS; p++) {
        const i = p * 4;
        dst[p] = 0xff000000 | xrgbBytes[i + 2] | (xrgbBytes[i + 1] << 8) | (xrgbBytes[i] << 16);
      }
      ctx.putImageData(image, 0, 0);
    }
    return { kind: '2d', resize() {}, presentBytes };
  }

  const scene = new Int32Array(PIXELS);
  const hot = new Uint8ClampedArray(PIXELS + 4 * FB_WIDTH); // two black rows at each end
  let noise = 0x4c4f4f4d;

  function presentBytes(xrgbBytes) {
    sampleScene(xrgbBytes, scene, hot);
    noise = resolve(scene, hot, dst, noise);
    ctx.putImageData(image, 0, 0);
  }

  // runtime.js supplies the CSS dimensions. A fixed backing store keeps
  // pixels crisp across resizes without clearing it or reallocating.
  return { kind: '2d', resize() {}, presentBytes };
}
