import { createLiquidGlass } from '../liquid-glass-webgl.js';

const canvas = document.querySelector('canvas');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false });
const out = document.getElementById('results');
const lines = [];
const w = 384, h = 256;
const background = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 color;
void main() {
  vec2 p = gl_FragCoord.xy;
  float grid = mod(floor(p.x / 3.0) + floor(p.y / 3.0), 2.0);
  color = vec4(vec2(p.x / uRes.x, p.y / uRes.y), grid, 1.0);
}`;
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const animatedBackground = background.replace('out vec4 color;', 'uniform float uTime; out vec4 color;')
  .replace('grid, 1.0', 'grid * abs(sin(uTime)), 1.0');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function pixels() {
  const result = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, result);
  assert(gl.getError() === gl.NO_ERROR, 'WebGL 错误');
  return result;
}

function equal(a, b) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

async function run() {
  assert(gl, '需要 WebGL2');
  const counts = {};
  for (const key of ['drawArrays', 'texImage2D', 'texSubImage2D', 'generateMipmap', 'createTexture', 'deleteTexture']) {
    const fn = gl[key].bind(gl);
    counts[key] = 0;
    gl[key] = (...args) => { counts[key]++; return fn(...args); };
  }
  async function test(name, fn, opts = {}) {
    const glass = createLiquidGlass(canvas, { background, ...opts });
    try {
      await fn(glass);
      assert(gl.getError() === gl.NO_ERROR, 'WebGL 错误');
      lines.push('✓ ' + name);
    } finally { glass.dispose(); }
  }

  await test('外部小图 → 着色器背景，尺寸与像素完整恢复', g => {
    g.rects.length = 0;
    g.render(0, w, h);
    const original = pixels();
    const img = document.createElement('canvas');
    img.width = 16;
    img.height = 9;
    const ctx = img.getContext('2d');
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 16, 9);
    g.setBackground(img, { version: 1 });
    g.render(0, w, h);
    assert(pixels()[0] === 255, '外部背景上传失败');
    const uploads = counts.texImage2D + counts.texSubImage2D;
    g.setBackground(img, { version: 1 });
    assert(counts.texImage2D + counts.texSubImage2D === uploads, '相同内容版本重复上传');
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 16, 9);
    const subs = counts.texSubImage2D;
    g.setBackground(img);
    g.render(0, w, h);
    assert(pixels()[2] === 255 && counts.texSubImage2D === subs + 1, '可变 canvas 更新失败');
    g.setBackground(null);
    g.render(0, w, h);
    assert(equal(original, pixels()), '回退后图像尺寸或像素不一致');
  });

  await test('细纹随磨砂衰减，横线、纵线和斜线均无周期性残影', g => {
    Object.assign(g.rect, { x: w / 2, y: h / 2, w: 336, h: 216, radius: 16 });
    Object.assign(g.params, { tint: 0, dist: 0, disp: 0 });
    // 各通道的空间频率分别约为 0.47、0.30、0.15 周期/像素。
    // σ·频率 ≥ 0.88 时，连续高斯的剩余振幅低于一个 8 位色阶。
    for (const [sigma, channel] of [
      [2, 0], [3, 1], [3.5, 1], [4, 1], [6, 2], [8, 2], [16, 2], [24, 1], [32, 0],
    ]) {
      g.params.blur = sigma;
      g.render(0, w, h);
      const frame = pixels();
      let low = 255, high = 0;
      for (let y = 80; y < 176; y++) {
        for (let x = 100; x < 284; x++) {
          const value = frame[4 * (y * w + x) + channel];
          low = Math.min(low, value);
          high = Math.max(high, value);
        }
      }
      assert(low >= 126 && high <= 129, 'σ=' + sigma + ' 仍有明暗条纹，像素范围 ' + low + '–' + high);
    }
  }, { background: `#version 300 es
    precision highp float;
    out vec4 color;
    void main() {
      vec2 p = gl_FragCoord.xy;
      vec3 phase = vec3(0.47 * p.x, 0.30 * p.y, dot(p, vec2(0.12, 0.09)));
      color = vec4(0.5 + 0.46 * cos(6.2831853 * phase), 1.0);
    }` });

  await test('连续波纹按给定 σ 衰减，低对比渐变保留原图的色阶宽度', g => {
    Object.assign(g.rect, { x: w / 2, y: h / 2, w: 356, h: 228, radius: 16 });
    Object.assign(g.params, { tint: 0, dist: 0, disp: 0 });
    for (const sigma of [0.5, 1.5, 3, 3.5, 3.75, 4, 8, 15.75, 16, 16.25, 24]) {
      g.params.blur = sigma;
      g.render(0, w, h);
      const frame = pixels();
      const omega = 2 * Math.PI / 64, amplitude = 100 * Math.exp(-0.5 * (sigma * omega) ** 2);
      for (let x = 82; x < 302; x++) {
        const i = 4 * (128 * w + x);
        const expected = 128 + amplitude * Math.cos((x + 0.5) * omega);
        assert(Math.abs(frame[i] - expected) <= 2, '波纹的衰减偏离高斯 σ=' + sigma);
        // G 每 24 像素增加一色阶；卷积后的阶梯边界应留在原位置附近。
        if (sigma <= 16 && x % 24 >= 2 && x % 24 <= 21) {
          assert(frame[i + 1] === 100 + Math.floor(x / 24), '磨砂在渐变上引入额外分段，σ=' + sigma);
        }
      }
    }
  }, { background: `#version 300 es
    precision highp float;
    out vec4 color;
    void main() {
      float x = gl_FragCoord.x;
      color = vec4((128.0 + 100.0 * cos(x * 6.2831853 / 64.0)) / 255.0,
                   (100.0 + floor(x / 24.0)) / 255.0, 0.0, 1.0);
    }` });

  await test('改变磨砂时，对折线两侧的折射位置保持标定', g => {
    Object.assign(g.rect, { x: 170.25, y: 128.5, w: 170, h: 112, radius: 38 });
    g.params.tint = 0;
    const sigmas = [1.5, 2.5, 3.5, 4, 16];
    // 3791f02 的 RG 坡度记录折射位置，容许两级 RGBA8 舍入误差。
    const samples = [
      [87, 128, 76, 123], [92, 128, 73, 128], [101, 128, 70, 128], [109, 128, 72, 128],
      [118, 128, 77, 128], [106, 87, 76, 97], [97, 95, 73, 104], [169, 116, 113, 114],
    ];
    for (const sigma of sigmas) {
      g.params.blur = sigma;
      g.render(0, w, h);
      const frame = pixels();
      for (const [x, y, r, green] of samples) {
        const offset = (y * w + x) * 4;
        const ok = Math.abs(frame[offset] - r) <= 2 && Math.abs(frame[offset + 1] - green) <= 2;
        assert(ok, '磨砂 σ=' + sigma + ' 在 (' + x + ',' + y + ') 超出像素容差');
      }
    }
  });

  await test('封面式细曲线平移一个像素后，玻璃中央和弯折处的亮度一致', g => {
    const art = document.createElement('canvas');
    art.width = w;
    art.height = h;
    const ctx = art.getContext('2d');
    ctx.fillStyle = '#ffdf98';
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#214458';
    for (let y = 60; y <= 190; y += 7) {
      ctx.beginPath();
      for (let x = 0; x <= w; x++) ctx.lineTo(x, y + 3 * Math.sin(x / 24 + y / 64));
      ctx.stroke();
    }
    const original = ctx.getImageData(0, 0, w, h);
    Object.assign(g.rect, { x: 192, y: 128, w: 290, h: 86, radius: 42 });
    Object.assign(g.params, { tint: 0, blur: 3 });
    g.setBackground(art);
    g.render(0, w, h);
    const before = pixels();
    ctx.putImageData(original, 1, 1);
    g.rect.x++;
    g.rect.y--;
    g.setBackground(art);
    g.render(0, w, h);
    const after = pixels();
    for (let y = 86; y < 170; y++) {
      for (let x = 99; x < 285; x++) {
        const i = 4 * (y * w + x), j = 4 * ((y - 1) * w + x + 1);
        for (let ch = 0; ch < 3; ch++) {
          assert(Math.abs(before[i + ch] - after[j + ch]) <= 1, '移动后细线亮度改变于 ' + x + ',' + y);
        }
      }
    }
  });

  await test('采样距离归零时曲率与色散不移动背景，微小距离连续过渡', g => {
    Object.assign(g.rect, { x: 174, y: 126, w: 260, h: 174, radius: 24 });
    Object.assign(g.params, { blur: 0.5, dist: 0, bend: 1, disp: 0, tint: 0 });
    g.render(0, w, h);
    const reference = pixels();
    for (const fold of [1, 1.01, 2.6, 5]) {
      Object.assign(g.params, { fold, bend: 10, disp: 4, dist: 0 });
      g.render(0, w, h);
      assert(equal(reference, pixels()), '零距离仍随曲率移动，fold=' + fold);
      g.params.dist = 0.01;
      g.render(0, w, h);
      assert(pixels().every((v, i) => Math.abs(v - reference[i]) <= 3), '接近零距离时画面跳变');
    }
  });

  await test('动态背景仅在可见采样需要较粗纹理时生成 mipmap', g => {
    const source = document.createElement('canvas');
    source.width = w;
    source.height = h;
    const ctx = source.getContext('2d');
    const panel = { x: 140, y: 136, w: 80, h: 70, blur: 1, tint: 0 };
    g.rects.length = 0;
    const start = counts.generateMipmap;
    for (const color of ['red', 'lime', 'blue']) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      g.setBackground(source);
      g.render(0, w, h);
    }
    assert(pixels()[2] === 255, '仅显示背景时未呈现最新帧');
    assert(counts.generateMipmap === start, '仅铺底时仍在为每帧生成 mipmap');
    g.rects.push(panel);
    g.render(0, w, h);
    assert(counts.generateMipmap === start, '基级采样仍生成 mipmap');
    panel.blur = 4;
    g.render(0, w, h);
    g.render(0, w, h);
    assert(counts.generateMipmap === start, '同分辨率的原生磨砂仍生成 mipmap');
    assert(pixels()[4 * (136 * w + 140) + 2] === 255, '提升纹理过滤后画面异常');
    panel.blur = 0.5;
    source.width = w * 3;
    source.height = h * 3;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, source.width, source.height);
    g.setBackground(source);
    g.render(0, w, h);
    assert(counts.generateMipmap === start + 1, '高分辨率外部背景遗漏了预滤波');
    source.width = w / 2;
    source.height = h / 2;
    ctx.fillStyle = 'lime';
    ctx.fillRect(0, 0, source.width, source.height);
    g.setBackground(source);
    g.render(0, w, h);
    assert(counts.generateMipmap === start + 1 && pixels()[1] === 255, '外部纹理变小时读取了旧级别');
    panel.rim = panel.envProj = 1;
    g.render(0, w, h);
    assert(counts.generateMipmap === start + 2, '遗漏了环境投影的预滤波');
  });

  await test('外部图像横纵缩放不同时，磨砂仍按画布像素计量', g => {
    Object.assign(g.rect, { x: w / 2, y: h / 2, w: 310, h: 190, radius: 20 });
    Object.assign(g.params, { dist: 0, tint: 0 });
    const stripes = document.createElement('canvas');
    for (const horizontal of [true, false]) {
      const reference = [];
      for (const scale of [1, 4]) {
        stripes.width = horizontal ? w * scale : w;
        stripes.height = horizontal ? h : h * scale;
        const ctx = stripes.getContext('2d');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, stripes.width, stripes.height);
        ctx.fillStyle = '#fff';
        for (let k = 0; k < (horizontal ? h : w); k += 16) {
          if (horizontal) ctx.fillRect(0, k, stripes.width, 8);
          else ctx.fillRect(k, 0, 8, stripes.height);
        }
        g.setBackground(stripes);
        for (const [i, sigma] of [1.5, 4, 16].entries()) {
          g.params.blur = sigma;
          g.render(0, w, h);
          const frame = pixels();
          if (scale === 1) reference[i] = frame;
          else assert(frame.every((v, j) => Math.abs(v - reference[i][j]) <= 1),
            '垂直于条纹的磨砂随图像尺寸改变，σ=' + sigma);
        }
      }
    }
  });

  await test('外部图像轻微非等比缩小与单轴缩小时均不出现摩尔纹', g => {
    Object.assign(g.params, { dist: 0, disp: 0, tint: 0, blur: 0.5 });
    const src = document.createElement('canvas');
    for (const [sw, sh, period, cw, ch] of [
      [768, 512, 1, 384, 257],
      [768, 512, 2, 192, 129],
      [384, 512, 1, 384, 257],
    ]) {
      src.width = sw;
      src.height = sh;
      const ctx = src.getContext('2d'), img = ctx.createImageData(sw, sh);
      for (let y = 0; y < sh; y++) {
        const v = (Math.floor(y / period) & 1) ? 255 : 0;
        for (let x = 0; x < sw; x++) {
          const i = 4 * (y * sw + x);
          img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      Object.assign(g.rect, { x: cw / 2, y: ch / 2, w: Math.round(cw * 0.6), h: Math.round(ch * 0.7), radius: 10 });
      g.setBackground(src);
      g.render(0, cw, ch);
      const frame = pixels();
      let low = 255, high = 0;
      const cx = Math.floor(cw / 2), padY = Math.ceil(ch * 0.25);
      for (let y = padY; y < ch - padY; y++) {
        const v = frame[4 * (y * cw + cx)];
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
      assert(high - low <= 8, '缩小重采样出现摩尔纹 ' + sw + '×' + sh + '→' + cw + '×' + ch + '，范围 ' + low + '–' + high);
    }
  });

  await test('嵌套依赖切换与增量重绘保持缩小背景和磨砂亮度', g => {
    const sw = 256, sh = 144;
    const art = document.createElement('canvas');
    const ctx = art.getContext('2d');
    const lower = { x: 81, y: 72, w: 32, h: 32, radius: 8, dist: 80 };
    const upper = { x: 160, y: 72, w: 80, h: 80, radius: 16, dist: 0 };
    Object.assign(g.params, { tint: 0, blur: 3 });
    g.rects.splice(0, 1, lower, upper);
    for (const scaleY of [4, 1]) {
      art.width = 4 * sw;
      art.height = scaleY * sh;
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, art.width, art.height);
      ctx.fillStyle = 'white';
      for (let x = 0; x < art.width; x += 4) ctx.fillRect(x, 0, 1, art.height);
      g.setBackground(art);
      const reference = new Map();
      g.nested = false;
      for (const x of [81, 82, 83]) {
        lower.x = x;
        g.render(0, sw, sh);
        reference.set(x, pixels());
      }
      g.nested = true;
      for (const x of [81, 82, 83, 81]) {
        lower.x = x;
        g.render(0, sw, sh);
        const nested = pixels();
        assert(Math.abs(nested[4 * (72 * sw + 160)] - 64) <= 1, '上层中央的细纹缩小后偏离平均亮度，x=' + x);
        const flat = reference.get(x);
        assert(nested.every((v, i) => Math.abs(v - flat[i]) <= 1), '嵌套改变了未重叠玻璃的轮廓或亮度，x=' + x);
      }
      assert(Math.abs(reference.get(81)[0] - 64) <= 1, '画布铺底的缩小过滤与磨砂输入不一致');
    }
  });

  await test('单轴缩图时，嵌套切换保持远离下层玻璃的环境反光', g => {
    const sw = 513, sh = 271;
    const art = document.createElement('canvas'), ctx = art.getContext('2d');
    Object.assign(g.params, { tint: 0, blur: 3, rim: 2, envProj: 1 });
    g.rects.splice(0, 1, { x: 82, y: 72, w: 32, h: 32, radius: 8, dist: 80 },
      { x: 160, y: 72, w: 80, h: 80, radius: 16, dist: 0 });
    const rightEdge = nested => {
      g.nested = nested;
      g.render(0, sw, sh);
      const region = new Uint8Array(40 * 88 * 4);
      gl.readPixels(160, 28, 40, 88, gl.RGBA, gl.UNSIGNED_BYTE, region);
      return region;
    };
    for (const [sx, sy] of [[4, 1], [1, 4]]) {
      art.width = sx * sw;
      art.height = sy * sh;
      for (let y = 0; y < sh; y += 3) {
        ctx.fillStyle = y % 6 ? '#151515' : '#eeeeee';
        ctx.fillRect(0, y * sy, art.width, 3 * sy);
      }
      g.setBackground(art);
      const flat = rightEdge(false);
      assert(rightEdge(true).every((v, i) => Math.abs(v - flat[i]) <= 1), '环境反光随嵌套切换跳变，缩放=' + sx + '×' + sy);
    }
  });

  await test('小面板只重采样局部背景，同一帧内的多面板共享结果', g => {
    const stageW = 640, stageH = 384;
    const src = document.createElement('canvas');
    src.width = 400;
    src.height = 320;
    const ctx = src.getContext('2d');
    const panel = { x: 220, y: 170, w: 68, h: 42, dist: 9, blur: 4, tint: 0 };
    g.rects.splice(0, 1, panel, { ...panel, x: 295, y: 150 });
    const areas = [];
    const draw = gl.drawArrays;
    gl.drawArrays = (...args) => {
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      if (gl.getUniformLocation(program, 'uCount')) {
        const [, , vw, vh] = gl.getParameter(gl.VIEWPORT);
        areas.push(vw * vh);
      }
      return draw(...args);
    };
    try {
      for (const [i, color] of ['red', 'lime', 'blue'].entries()) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, src.width, src.height);
        const frame = typeof VideoFrame === 'function' ? new VideoFrame(src, { timestamp: 16667 * i }) : src;
        try {
          g.setBackground(frame);
          g.render(0, stageW, stageH);
          const sample = new Uint8Array(4);
          gl.readPixels(panel.x, panel.y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
          assert(sample[i] > 245 && sample[(i + 1) % 3] < 10, '玻璃采样到旧视频帧');
        } finally {
          if (frame !== src) frame.close();
        }
      }
      assert(areas.length === 3, '一帧中多块玻璃重复重采样背景');
      assert(areas.every(n => n < stageW * stageH / 2), '只有小玻璃仍在重采样整张画布');
      for (const x of [565, 350, 52, 450]) {
        panel.x = x;
        g.render(0, stageW, stageH);
      }
      assert(areas.length <= 4, '在同一张静态图片上拖动时反复重采样');
      areas.length = 0;
      Object.assign(panel, { x: 60, y: 48 });
      Object.assign(g.rects[1], { x: 1220, y: 672 });
      g.setBackground(src);
      g.render(0, 1280, 720);
      assert(areas.reduce((sum, n) => sum + n, 0) < 1280 * 720 / 3, '远处分离面板之间的空白区域仍在重采样');
      areas.length = 0;
      g.rects.push({ ...panel, x: 94, y: 61 });
      g.setBackground(src);
      g.render(0, 1280, 720);
      assert(areas.length === 2, '局部重叠的一组和远处的面板应各重采样一次');
      assert(areas.reduce((sum, n) => sum + n, 0) < 1280 * 720 / 3, '合并后重复重采样中间空白');
    } finally { gl.drawArrays = draw; }
  });

  await test('局部预滤波与全屏参考在奇偶尺寸、贴边拖动及不同磨砂下对齐', g => {
    const src = document.createElement('canvas');
    src.width = 373;
    src.height = 203;
    const ctx = src.getContext('2d'), input = ctx.createImageData(src.width, src.height);
    for (let i = 0; i < input.data.length; i += 4) {
      const x = i / 4 % src.width, y = Math.floor(i / (4 * src.width));
      input.data.set([(x * 31 + y * 13) % 256, (x ^ y) % 7 < 3 ? 246 : 8, (y * 5) % 256, 255], i);
    }
    ctx.putImageData(input, 0, 0);
    const lens = { x: 180.5, y: 110.25, w: 84, h: 50, dist: 16, tint: 0, radius: 12 };
    g.rects.splice(0, 1, lens);
    for (const [sw, sh] of [[512, 320], [511, 319], [512, 317]]) {
      for (const [sigma, x, y] of [[0.5, 190.25, 100], [1.5, 4.75, 71], [3.5, sw - 8, 111.5], [16, 194.25, sh - 14]]) {
        Object.assign(lens, { blur: sigma, x, y });
        g.setBackground(src);
        g.render(0, sw, sh);
        const local = pixels();
        // 角落面板以全屏范围取样，外形只覆盖左下角四个像素宽的区域。
        g.rects.push({ x: 2, y: 2, w: 4, h: 4, dist: 2 * Math.max(sw, sh), blur: sigma });
        g.setBackground(src);
        g.render(0, sw, sh);
        const reference = pixels();
        g.rects.length = 1;
        const left = Math.max(0, Math.floor(x - lens.w / 2 - 2)), right = Math.min(sw, Math.ceil(x + lens.w / 2 + 2));
        const bottom = Math.max(0, Math.floor(y - lens.h / 2 - 2)), top = Math.min(sh, Math.ceil(y + lens.h / 2 + 2));
        for (let row = bottom; row < top; row++) {
          for (let i = 4 * (sw * row + left); i < 4 * (sw * row + right); i++) {
            assert(Math.abs(local[i] - reference[i]) <= 1, '局部 mip 偏离参考，画布 ' + sw + '×' + sh + '，σ=' + sigma);
          }
        }
      }
    }
  });

  await test('多面板磨砂复用，嵌套目标按需分配，下层改动传向上层', g => {
    const first = { x: 88, y: 112, w: 64, h: 50, blur: 2.5, dist: 12 };
    const second = { ...first, x: 275, blur: 4 };
    g.rects.splice(0, 1, first, second);
    g.nested = true;
    const created = counts.createTexture;
    g.render(0, w, h);
    assert(counts.createTexture - created === 3, '分离面板应分配两张局部结果与一张临时纹理');
    const draws = counts.drawArrays;
    g.params.tint = -1;
    g.render(0, w, h);
    assert(counts.drawArrays - draws === 3, '改玻色应仅铺底一次、合成两块玻璃');
    const beforeOverlap = counts.createTexture;
    second.x = first.x + 17;
    g.render(0, w, h);
    assert(counts.createTexture === beforeOverlap + 1, '两块重叠玻璃仅需一张层间纹理');
    const old = pixels();
    const oldDraws = counts.drawArrays;
    second.tint = 0.25;
    g.render(0, w, h);
    assert(counts.drawArrays - oldDraws === 2, '仅改顶层玻色应复用下层合成与磨砂');
    first.tint = 0.8;
    first.y -= 8;
    g.render(0, w, h);
    const moved = pixels();
    assert(!equal(old, moved), '下层改变未呈现');
    g.nested = false;
    g.render(0, w, h);
    g.nested = true;
    g.render(0, w, h);
    assert(equal(moved, pixels()), '缓存命中与清空重绘不一致');
  });

  await test('四层嵌套重排、移动和移除与重新分配后的画面一致', g => {
    g.nested = true;
    g.rects.length = 0;
    for (let i = 0; i < 4; i++) {
      g.rects.push({ x: 140 + i * 22, y: 135 - i * 11, w: 96, h: 78,
        radius: 13 + 2 * i, blur: 1.5 + i, tint: 0.3 * i, dist: 16 });
    }
    g.render(0, w, h);
    for (const edit of [
      () => { g.rects[0].tint = -1; },
      () => { g.rects.reverse(); },
      () => { g.rects[2].x -= 61.5; },
      () => { g.rects.splice(1, 1); },
    ]) {
      edit();
      g.render(0, w, h);
      const cached = pixels();
      g.render(0, w - 1, h);
      g.render(0, w, h);
      assert(equal(cached, pixels()), '层间合成或磨砂读到旧版本');
    }
  });

  await test('同一动态背景上的小面板复用大面板的磨砂，合成保留数组顺序', g => {
    const outer = { x: 184, y: 128, w: 200, h: 120, dist: 24, blur: 3.25, tint: 0.6 };
    const button = { x: 150, y: 133, w: 62, h: 42, dist: 6, blur: 3.25, tint: -0.5,
      radius: 10, bevel: 100, rim: 2, envProj: 1 };
    const badge = { x: 225, y: 152, w: 48, h: 36, dist: 9, blur: 3.25, tint: 0, radius: 8 };
    const draw = gl.drawArrays;
    let passes = 0;
    gl.drawArrays = (...args) => {
      if (gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), 'uTapCount')) passes++;
      return draw(...args);
    };
    const render = (rects, time) => {
      g.rects.splice(0, g.rects.length, ...rects);
      passes = 0;
      g.render(time, w, h);
      return passes;
    };
    try {
      for (const [i, stack] of [[outer, button, badge], [button, badge, outer]].entries()) {
        const time = 350 + 250 * i;
        assert(render(stack, time) === 2, '同一帧的同一块背景重复卷积');
        const frame = pixels(), top = stack.at(-1);
        render([top], time);
        const solo = pixels();
        for (let y = top.y - 8; y <= top.y + 8; y++) {
          const start = 4 * (y * w + top.x - 12), end = start + 4 * 24;
          assert(frame.subarray(start, end).every((v, j) => Math.abs(v - solo[start + j]) <= 1), '复用磨砂改变了顶层玻璃');
        }
      }
      const stack = [outer, button, badge];
      assert(render(stack, 900) === 2, '下一帧没有共享磨砂');
      button.blur = 5;
      assert(render(stack, 1000) === 4, '不同 σ 错误地共享了磨砂');
      button.blur = 3.25;
      badge.x = 368;
      assert(render(stack, 1100) === 4, '采样范围移出大面板仍在复用');
      badge.x = 205;
      g.nested = true;
      assert(render(stack, 1200) === 6, '不同嵌套背景错误地共享了磨砂');
    } finally { gl.drawArrays = draw; }
  }, { background: animatedBackground });

  await test('局部重叠的磨砂合并卷积，拖动时复用纹理容量', g => {
    const left = { x: 136.5, y: 118, w: 128, h: 74, dist: 12, blur: 8.25, tint: -0.45, radius: 18 };
    const right = { ...left, x: 195.5, y: 137.5, tint: 0.6 };
    g.rects.splice(0, 1, left, right);
    const draw = gl.drawArrays;
    let passes, fragments;
    gl.drawArrays = (...args) => {
      if (gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), 'uTapCount')) {
        const [, , width, height] = gl.getParameter(gl.VIEWPORT);
        passes++;
        fragments += width * height;
      }
      return draw(...args);
    };
    const render = () => {
      passes = fragments = 0;
      g.render(700, w, h);
    };
    try {
      // 两个 σ 经 Float32 量化后给出相同核，独立卷积可作为全画面的像素参考。
      right.blur += 1e-9;
      render();
      const reference = pixels(), separate = fragments;
      assert(passes === 4, '两个不同的 σ 应分别卷积');
      right.blur = left.blur;
      render();
      assert(passes === 2 && fragments < separate, '局部重叠仍重复卷积');
      assert(pixels().every((v, i) => Math.abs(v - reference[i]) <= 1), '合并区域改变了磨砂画面');

      const allocations = counts.texImage2D;
      for (let i = 0; i < 12; i++) {
        right.x++;
        render();
        assert(passes === 2, '拖动时未共享磨砂');
      }
      assert(counts.texImage2D - allocations <= 2, '逐像素拖动导致频繁分配纹理');
      left.x = 46; right.x = w - 46;
      render();
      assert(passes === 4, '相隔的采样区域应独立卷积');
      left.x = 136; right.x = 196;
      g.nested = true;
      render();
      assert(passes === 4, '上层读到下层时应独立卷积');
      g.nested = false;
      Object.assign(left, { x: w / 2, y: h / 2, w: 190, h: 10, dist: 0 });
      Object.assign(right, { x: w / 2, y: h / 2, w: 10, h: 170, dist: 0 });
      render();
      assert(passes === 4, '细长面板交叉时应跳过更昂贵的外包矩形');
    } finally { gl.drawArrays = draw; }
  }, { background: animatedBackground });

  await test('小幅拖动复用磨砂，离屏面板跳过卷积', g => {
    Object.assign(g.rect, { x: 150, y: 128, w: 88, h: 60, blur: 3.5, dist: 18 });
    g.render(0, w, h);
    const start = counts.drawArrays;
    for (let i = 0; i < 8; i++) {
      g.rect.x++;
      g.render(0, w, h);
    }
    assert(counts.drawArrays - start === 16, '连续小幅拖动重复卷积');
    const moved = pixels();
    g.render(0, w - 1, h);
    g.render(0, w, h);
    assert(pixels().every((v, i) => Math.abs(v - moved[i]) <= 1), '缓存与冷绘制的像素不一致');
    g.rect.x = -500;
    const offscreen = counts.drawArrays;
    g.render(0, w, h);
    assert(counts.drawArrays === offscreen + 1, '离屏面板仍在绘制');
  });

  await test('深色玻色匹配五组 macOS 样本', g => {
    const swatch = document.createElement('canvas');
    swatch.width = swatch.height = 1;
    const ctx = swatch.getContext('2d');
    g.params.tint = -1;
    const center = ((h / 2) * w + w / 2) * 4;
    for (const [input, target] of [
      [[255,255,255], [176,176,176]], [[0,0,0], [12,12,12]], [[115,115,115], [99,99,99]],
      [[217,34,41], [229,0,23]], [[49,229,115], [0,182,58]],
    ]) {
      ctx.fillStyle = 'rgb(' + input.join(',') + ')';
      ctx.fillRect(0, 0, 1, 1);
      g.setBackground(swatch);
      g.render(0, w, h);
      const frame = pixels();
      assert(target.every((v, i) => Math.abs(frame[center + i] - v) <= 1), '玻色偏离样本 ' + input);
    }
  });

  {
    const overlay = document.createElement('canvas');
    const glass = createLiquidGlass(overlay, { background, transparent: true });
    try {
      Object.assign(glass.rect, { x: 100, y: 100, w: 80, h: 70 });
      glass.render(0, 200, 200);
      const ctx = overlay.getContext('webgl2');
      const rgba = new Uint8Array(4);
      for (const [x, y, alpha] of [[100,100,255], [5,5,0], [61,66,0]]) {
        ctx.readPixels(x, y, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, rgba);
        assert(rgba[3] === alpha, '透明画布覆盖范围错误');
      }
      lines.push('✓ 透明画布保留玻璃外的零 alpha');
    } finally { glass.dispose(); }
  }

  await test('独立面板改变玻色不使远处重叠组重新卷积', g => {
    g.nested = true;
    g.rects.splice(0, 1, ...[70, 267, 285].map(x => ({
      x, y: 124, w: 50, h: 42, dist: 8, blur: 2, bevel: 10,
    })));
    g.render(0, w, h);
    const before = counts.drawArrays;
    g.rects[0].tint = -1;
    g.render(0, w, h);
    assert(counts.drawArrays - before <= 3, '独立面板改变时重算了远处的下层');
    const cached = pixels();
    g.render(0, w - 1, h);
    g.render(0, w, h);
    assert(equal(cached, pixels()), '独立面板合成与冷绘制不一致');
  });

  await test('两组独立叠放共享层间纹理，局部更新只影响相交组', g => {
    g.nested = true;
    const [a, c, b, d] = [54, 295, 76, 317].map(x => ({
      x, y: 120, w: 48, h: 46, radius: 12, dist: 9, blur: 2, bevel: 8,
    }));
    g.rects.splice(0, 1, a, c, b, d);
    const created = counts.createTexture;
    g.render(0, w, h);
    assert(counts.createTexture - created === 6, '两对叠放应共享一张层间纹理');
    const before = pixels();
    const draws = counts.drawArrays;
    a.tint = -1;
    g.render(0, w, h);
    assert(counts.drawArrays - draws <= 6, '修改左侧玻色导致远处玻璃重复卷积或合成');
    const edited = pixels();
    assert(!equal(before, edited), '下层变色未生效');
    for (let y = 0; y < h; y++) {
      const start = 4 * (y * w + w / 2), end = 4 * (y + 1) * w;
      assert(equal(before.subarray(start, end), edited.subarray(start, end)), '右侧像素受左侧更新影响');
    }
    for (const edit of [() => { a.x += 11.5; }, () => { c.x = a.x + 5; }, () => { g.rects.reverse(); }]) {
      edit();
      g.render(0, w, h);
      const warm = pixels();
      g.render(0, w - 1, h);
      g.render(0, w, h);
      assert(equal(warm, pixels()), '移动、组间合并或重排后画面与冷绘制不同');
    }
  });

  await test('仅上层采样足迹决定依赖，叠放解除时归还全屏纹理', g => {
    g.nested = true;
    const strong = { x: 88, y: 122, w: 52, h: 64, dist: 105, bevel: 28, blur: 2 };
    const weak = { x: 201, y: 122, w: 50, h: 60, dist: 4, bevel: 8, blur: 1 };
    g.rects.splice(0, 1, strong, weak);
    const cold = counts.createTexture;
    g.render(0, w, h);
    assert(counts.createTexture - cold === 3, '下层大位移导致无关上层分配全屏纹理');
    const separate = pixels();
    g.nested = false;
    g.render(0, w, h);
    assert(equal(separate, pixels()), '无光学依赖的玻璃与平面合成不同');
    g.nested = true;
    g.rects.reverse();
    const previous = counts.createTexture;
    g.render(0, w, h);
    assert(counts.createTexture === previous + 1, '上层大位移的采样路径被错误排除');
    const released = counts.deleteTexture;
    strong.x = weak.x + 320;
    g.render(0, w, h);
    assert(counts.deleteTexture > released, '空闲的全屏层间纹理未释放');
  });

  await test('先绘的玻璃不会读到随后才出现的远处面板', g => {
    g.nested = true;
    const rect = { x: 54, y: 128, w: 52, h: 64, radius: 8, dist: 4, bevel: 8, blur: 1, tint: 0 };
    g.rects.splice(0, 1, { ...rect, x: 48 }, { ...rect, dist: 158, fold: 3, bevel: 18 });
    g.render(0, w, h);
    const before = pixels();
    g.rects.push({ ...rect, x: 170, w: 76, tint: -1 }, { ...rect, x: 182, tint: 1 });
    g.render(0, w, h);
    const after = pixels();
    for (let y = 90; y < 170; y++) {
      const left = 4 * (y * w + 25), right = 4 * (y * w + 85);
      assert(equal(before.subarray(left, right), after.subarray(left, right)), '下层提前看到了后绘玻璃');
    }
  });

  await test('静态场景零重复绘制，直接修改原对象与显式失效均可唤醒', async g => {
    const r = { x: 80, y: 90, w: 40, h: 46 };
    g.rects.splice(0, 1, r);
    g.start();
    await nextFrame();
    await nextFrame();
    const draws = counts.drawArrays;
    await nextFrame();
    await nextFrame();
    assert(counts.drawArrays === draws, '静止时重复绘制');
    r.x++;
    await nextFrame();
    assert(counts.drawArrays > draws, '旧引用修改未唤醒');
    g.stop();
    g.start({ onDemand: true });
    await nextFrame();
    const demandDraws = counts.drawArrays;
    g.params.tint = -1;
    g.invalidate();
    g.invalidate();
    await nextFrame();
    assert(counts.drawArrays === demandDraws + 2, '显式失效应合并为一次铺底与一次合成');
    canvas.style.width = '400px';
    for (let i = 0; i < 6; i++) await nextFrame();
    assert(canvas.width === Math.round(400 * Math.min(devicePixelRatio, 2)), '休眠时调整 CSS 宽度未生效');
    canvas.style.removeProperty('width');
  });

  await test('启用按需调度时，uTime 动画仍逐帧绘制', async g => {
    g.start({ onDemand: true });
    await nextFrame();
    const draws = counts.drawArrays;
    await nextFrame();
    await nextFrame();
    assert(counts.drawArrays > draws, '动画背景停止');
  }, { background: animatedBackground });

  await test('动态背景上的玻璃滑出画布时，两趟磨砂只覆盖可见采样区', g => {
    const sw = 768, sh = 384;
    Object.assign(g.rect, { x: 380, y: 190, w: 280, h: 110, radius: 32, dist: 18, blur: 3 });
    const draw = gl.drawArrays;
    let area = 0;
    gl.drawArrays = (...args) => {
      if (gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), 'uTapCount')) {
        const [, , vw, vh] = gl.getParameter(gl.VIEWPORT);
        area += vw * vh;
      }
      return draw(...args);
    };
    try {
      g.render(0, sw, sh);
      const centered = area, allocations = counts.texImage2D;
      for (let i = 0; i < 8; i++) {
        area = 0;
        g.rect.x = -136 + i;
        g.render(300 + 100 * i, sw, sh);
        assert(area > 0 && area < centered / 4, '玻璃只露一条边时仍按整块面板卷积');
      }
      assert(counts.texImage2D === allocations, '逐像素拖动时重新分配了磨砂纹理');
    } finally { gl.drawArrays = draw; }
  }, { background: animatedBackground });

  await test('宽核贴边磨砂的横趟完整覆盖纵趟抽头，且离屏重采样与磨砂关闭混合', g => {
    const sw = 512, sh = 512;
    const draw = gl.drawArrays;
    let horiz = null;
    gl.drawArrays = (...args) => {
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const tapLoc = gl.getUniformLocation(program, 'uTapCount');
      if (tapLoc || gl.getUniformLocation(program, 'uCount')) {
        assert(!gl.isEnabled(gl.BLEND), '离屏重采样或磨砂阶段仍开启混合');
      }
      if (tapLoc) {
        const [, vy, , vh] = gl.getParameter(gl.VIEWPORT);
        const [stepX, stepY] = gl.getUniform(program, gl.getUniformLocation(program, 'uStep'));
        const [, oy] = gl.getUniform(program, gl.getUniformLocation(program, 'uOffset'));
        if (stepX > 0) {
          horiz = { y: vy, h: vh, oy };
        } else if (stepY > 0 && horiz) {
          const count = gl.getUniform(program, tapLoc);
          const [maxTap] = gl.getUniform(program, gl.getUniformLocation(program, 'uTaps[' + (count - 1) + ']'));
          const [, resH] = gl.getUniform(program, gl.getUniformLocation(program, 'uRes'));
          const [, maxV] = gl.getUniform(program, gl.getUniformLocation(program, 'uMaxUV'));
          const reach = stepY * maxTap;
          if (horiz.oy + horiz.y > 0) {
            assert(vy + 0.5 + oy - reach >= horiz.y + 0.5, '纵趟向下越过横趟写入范围');
          }
          assert(Math.abs(maxV * resH - (horiz.y + horiz.h - 0.5)) <= 1e-3, '纵趟 uMaxUV.y 未对齐横趟写入上界');
          if (horiz.oy + horiz.y + horiz.h < sh) {
            assert(vy + vh - 0.5 + oy + reach <= horiz.y + horiz.h - 0.5, '纵趟向上越过横趟写入范围');
          }
          horiz = null;
        }
      }
      return draw(...args);
    };
    try {
      for (const sigma of [32.1, 64.1]) {
        for (const y of [480, 32]) {
          Object.assign(g.rect, { x: 256, y, w: 100, h: 100, dist: 0, blur: sigma, tint: 0 });
          g.render(100 * sigma + y, sw, sh);
        }
      }
      const img = document.createElement('canvas');
      img.width = 300;
      img.height = 200;
      g.setBackground(img);
      Object.assign(g.rect, { x: 256, y: 256, w: 100, h: 100, blur: 4 });
      g.render(0, sw, sh);
    } finally { gl.drawArrays = draw; }
  }, { background: animatedBackground });

  {
    const overlay = document.createElement('canvas');
    const g = createLiquidGlass(overlay, { transparent: true, background: animatedBackground });
    const ctx = overlay.getContext('webgl2'), sw = 641, sh = 381;
    const draw = ctx.drawArrays.bind(ctx);
    let full = false, area = 0;
    ctx.drawArrays = (...args) => {
      if (ctx.getUniformLocation(ctx.getParameter(ctx.CURRENT_PROGRAM), 'uTime')) {
        const [, , vw, vh] = ctx.getParameter(ctx.VIEWPORT);
        area += vw * vh;
        if (full) ctx.viewport(0, 0, sw, sh);
      }
      return draw(...args);
    };
    const frame = (now, reference) => {
      full = reference;
      g.render(now, sw, sh);
      const rgba = new Uint8Array(sw * sh * 4);
      ctx.readPixels(0, 0, sw, sh, ctx.RGBA, ctx.UNSIGNED_BYTE, rgba);
      return rgba;
    };
    try {
      Object.assign(g.rect, { x: 70, y: 88, w: 66, h: 46, radius: 16, blur: 3, dist: 12 });
      g.rects.push({ ...g.rect, x: 547, y: 295 });
      for (const [n, edit] of [
        () => {}, () => { g.rect.x = -19; }, () => { g.rects[1].blur = 24; },
        () => { Object.assign(g.rect, { x: 200, rim: 2, envProj: 1, bevel: 115 }); },
      ].entries()) {
        edit();
        area = 0;
        const time = 230 + n * 420;
        const local = frame(time, false);
        if (n < 2) assert(area > 0 && area < sw * sh / 2, '透明叠层为远离玻璃的像素执行了背景着色器');
        assert(equal(local, frame(time, true)), '动画裁剪漏掉当前帧的折射、磨砂或环境取色');
      }
      assert(ctx.getError() === ctx.NO_ERROR, '透明动画背景产生 WebGL 错误');
      lines.push('✓ 透明动画背景按玻璃取样范围绘制，移动、宽核和环境反光与全屏参考一致');
    } finally { g.dispose(); }
  }

  {
    const overlay = document.createElement('canvas');
    const g = createLiquidGlass(overlay, { transparent: true, background: `#version 300 es
      precision highp float;
      uniform float uTime;
      out vec4 color;
      void main() {
        if (uTime > 0.5) discard;
        color = vec4(0.2, 0.6, 0.9, 1.0);
      }` });
    try {
      Object.assign(g.rect, { x: 60, y: 72, w: 48, h: 42, radius: 12, tint: 0, dist: 0 });
      g.render(0, 600, 144);
      g.rect.x = 540;
      g.render(1000, 600, 144);
      const ctx = overlay.getContext('webgl2'), color = new Uint8Array(4);
      ctx.readPixels(540, 72, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, color);
      assert(color[0] === 51 && color[1] === 153 && ctx.getError() === ctx.NO_ERROR, 'discard 丢失先前画在玻璃外的背景像素');
      lines.push('✓ 透明动画着色器使用 discard 时保留玻璃外的历史像素');
    } finally { g.dispose(); }
  }

  for (const transparent of [false, true]) {
    const surface = document.createElement('canvas');
    surface.style.cssText = 'width:192px;height:120px';
    document.body.appendChild(surface);
    const g = createLiquidGlass(surface, { transparent, background: `#version 300 es
      precision highp float;
      uniform float uTime;
      out vec4 color;
      void main() {
        if (uTime > 1.5) discard;
        color = uTime < 0.5 ? vec4(1, 0, 0, 1) : vec4(0, 1, 0, 1);
      }` });
    const ctx = surface.getContext('webgl2');
    try {
      Object.assign(g.rect, { x: 80, y: 60, w: 72, h: 58, radius: 10, tint: 0, dist: 0 });
      g.render(0, 192, 120);
      g.rect.x = -150;
      g.render(1000, 192, 120);
      g.rect.x = 80;
      g.render(2000, 192, 120);
      const color = new Uint8Array(4);
      ctx.readPixels(80, 60, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, color);
      assert(equal(color, [0, 255, 0, 255]), '重新移入的玻璃丢失离屏期间的绿色帧，transparent=' + transparent);

      let historyFrames = 0;
      const draw = ctx.drawArrays.bind(ctx);
      ctx.drawArrays = (...args) => {
        if (ctx.getParameter(ctx.FRAMEBUFFER_BINDING)) historyFrames++;
        return draw(...args);
      };
      g.rect.x = -150;
      g.start({ onDemand: true });
      await nextFrame();
      const first = historyFrames;
      await nextFrame();
      await nextFrame();
      assert(first > 0 && historyFrames >= first + 2, '离屏时按需调度停止了历史背景更新');
      assert(ctx.getError() === ctx.NO_ERROR, '离屏历史动画产生 WebGL 错误');
      lines.push('✓ ' + (transparent ? '透明' : '不透明') + '画布保留所有玻璃离屏期间的 discard 动画历史');
    } finally { g.dispose(); surface.remove(); }
  }

  await test('无可见玻璃时动画直接上屏，玻璃移回后恢复当前帧折射', g => {
    const r = g.rect;
    Object.assign(r, { x: -200, y: 120, w: 88, h: 60, blur: 3.5, dist: 18 });
    const first = counts.drawArrays;
    g.render(0, w, h);
    const dark = pixels();
    g.render(1300, w, h);
    const lit = pixels();
    assert(!equal(dark, lit), '空画布背景动画停止');
    assert(counts.drawArrays === first + 2, '空画布动画仍有离屏绘制或铺底拷贝');
    r.x = w / 2;
    g.render(1300, w, h);
    const withGlass = pixels();
    assert(!equal(lit, withGlass), '玻璃移回后没有参与折射');
    g.render(1300, w - 1, h);
    g.render(1300, w, h);
    assert(equal(withGlass, pixels()), '玻璃移回后使用了旧背景帧');
  }, { background: animatedBackground });

  {
    const overlay = document.createElement('canvas');
    overlay.style.cssText = 'width:120px;height:96px';
    document.body.appendChild(overlay);
    const g = createLiquidGlass(overlay, { transparent: true, background: animatedBackground });
    const ctx = overlay.getContext('webgl2');
    let draws = 0, clears = 0;
    for (const name of ['drawArrays', 'clear']) {
      const fn = ctx[name].bind(ctx);
      ctx[name] = (...args) => { if (name === 'clear') clears++; else draws++; return fn(...args); };
    }
    try {
      Object.assign(g.rect, { x: -200, y: 50, w: 40, h: 30 });
      g.start({ onDemand: true });
      for (let i = 0; i < 4; i++) await nextFrame();
      assert(draws === 0 && clears === 1, '透明画布在玻璃移出后继续绘制或清屏');
      g.rect.x = 60;
      g.invalidate();
      await nextFrame();
      const visibleDraws = draws;
      await nextFrame();
      assert(visibleDraws > 0 && draws > visibleDraws, '玻璃移回后动画未重新启动');
      lines.push('✓ 空透明叠层在按需模式休眠，玻璃移回时唤醒动画');
    } finally { g.dispose(); overlay.remove(); }
  }

  await test('WebGL 上下文恢复后保留外部背景、面板和玻色', async g => {
    const ext = gl.getExtension('WEBGL_lose_context');
    assert(ext, '需要 WEBGL_lose_context 扩展运行恢复测试');
    const img = document.createElement('canvas');
    img.width = img.height = 32;
    const ctx = img.getContext('2d');
    ctx.fillStyle = '#46ae92';
    ctx.fillRect(0, 0, 32, 32);
    g.setBackground(img);
    g.params.tint = -0.6;
    g.render(0, w, h);
    const saved = pixels();
    const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }));
    ext.loseContext();
    await lost;
    await new Promise(resolve => setTimeout(resolve, 60));
    ext.restoreContext();
    await restored;
    g.render(0, w, h);
    assert(equal(saved, pixels()), '上下文恢复的输出不一致');
  });
}

window.regression = run().then(() => {
  out.textContent = lines.join('\n');
  return lines;
}).catch(err => {
  out.textContent = [...lines, '✗ ' + err.stack].join('\n');
  throw err;
});
