// Crisp 320x240 XRGB8888 software framebuffer presenter (shared aesthetic with hamster-saucer-asm).
// Prefers WebGL2 GL_NEAREST fullscreen triangle blit; falls back to Canvas 2D ImageData.

export const FB_WIDTH = 320;
export const FB_HEIGHT = 240;

const VERT_SRC = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 oColor;
void main() {
  vec4 c = texture(uTex, vUv);
  oColor = vec4(c.bgr, 1.0);
}`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('Shader compile failed: ' + log);
  }
  return s;
}

function createWebGL2Presenter(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'default',
  });
  if (!gl) return null;

  let program = null;
  let texture = null;
  let vao = null;
  let hasFrame = false;
  let lastBytes = null;

  function initResources() {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('Program link failed: ' + gl.getProgramInfoLog(program));
    }
    vao = gl.createVertexArray();
    texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, FB_WIDTH, FB_HEIGHT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uTex'), 0);
    gl.bindVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  try {
    initResources();
  } catch (err) {
    console.warn(err);
    return null;
  }

  canvas.style.imageRendering = 'auto';
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    program = texture = vao = null;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      initResources();
      resize();
      if (lastBytes) presentBytes(lastBytes);
    } catch (err) {
      console.warn(err);
    }
  });

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const pw = Math.max(FB_WIDTH, Math.round((rect.width || FB_WIDTH) * dpr));
    const ph = Math.max(FB_HEIGHT, Math.round((rect.height || FB_HEIGHT) * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      if (program && !gl.isContextLost()) {
        gl.viewport(0, 0, pw, ph);
        if (hasFrame) gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
  }

  function presentBytes(xrgbBytes) {
    lastBytes = xrgbBytes;
    if (!program || gl.isContextLost()) return;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FB_WIDTH, FB_HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, xrgbBytes);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    hasFrame = true;
  }

  return { kind: 'webgl2', resize, presentBytes };
}

function create2DPresenter(canvas) {
  canvas.width = FB_WIDTH;
  canvas.height = FB_HEIGHT;
  canvas.style.imageRendering = 'pixelated';
  const ctx = canvas.getContext('2d', { alpha: false });
  const img = ctx.createImageData(FB_WIDTH, FB_HEIGHT);
  const dst = img.data;
  return {
    kind: '2d',
    resize() {},
    presentBytes(xrgbBytes) {
      for (let i = 0; i < xrgbBytes.length; i += 4) {
        dst[i] = xrgbBytes[i + 2];
        dst[i + 1] = xrgbBytes[i + 1];
        dst[i + 2] = xrgbBytes[i];
        dst[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    },
  };
}

export function createPresenter(canvas) {
  return createWebGL2Presenter(canvas) || create2DPresenter(canvas);
}
