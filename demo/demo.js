// liquid-glass-webgl 沙盒：Apple HIG 2026 风格多背景、预设、面板管理、滑杆与场景分享。
import { createLiquidGlass } from '../liquid-glass-webgl.js';
import { initAppearance, makeSeg, makeSlider, makeSwitch, showToast } from './hig.js';

// ── 背景一：极光壁纸（静）——Apple 式深邃丝绸光影 + 高对比折射光带，
// 避免中央过曝，使浅色/深色/清透玻璃的倒像、色散与磨砂清晰立体。
const WALLPAPER_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);

  // 深邃冷暖基底：海军蓝到靛青，搭配柔和的珊瑚与钴蓝光晕（用 mix 避免过曝）
  vec3 col = mix(vec3(0.05, 0.07, 0.14), vec3(0.09, 0.14, 0.28), smoothstep(0.0, 1.0, uv.y));
  col = mix(col, vec3(0.86, 0.30, 0.42), 0.62 * exp(-2.4 * dot(p - vec2(-0.52, 0.30), p - vec2(-0.52, 0.30))));
  col = mix(col, vec3(0.14, 0.44, 0.96), 0.68 * exp(-2.1 * dot(p - vec2(0.46, 0.24), p - vec2(0.46, 0.24))));
  col = mix(col, vec3(0.48, 0.18, 0.78), 0.56 * exp(-2.6 * dot(p - vec2(0.02, -0.34), p - vec2(0.02, -0.34))));
  col = mix(col, vec3(0.06, 0.64, 0.68), 0.48 * exp(-3.0 * dot(p - vec2(-0.52, -0.36), p - vec2(-0.52, -0.36))));

  // 雕塑感丝绸折带：明暗边缘提供强折射参照，同时保持层次不过白
  float w1 = p.y - 0.15 * sin(p.x * 2.8 + 0.5) - 0.06 * cos(p.x * 5.6 - 0.6);
  float silk1 = 1.0 - smoothstep(0.0, 0.24, abs(w1 - 0.09));
  float edge1 = 1.0 - smoothstep(0.004, 0.022, abs(w1 - 0.09));
  col = mix(col, vec3(0.98, 0.58, 0.36), silk1 * 0.58);
  col = mix(col, vec3(1.00, 0.90, 0.74), edge1 * 0.78);

  float w2 = p.y + 0.16 * sin(p.x * 2.5 - 0.8) + 0.05 * sin(p.x * 6.8);
  float silk2 = 1.0 - smoothstep(0.0, 0.22, abs(w2 + 0.11));
  float edge2 = 1.0 - smoothstep(0.004, 0.020, abs(w2 + 0.11));
  col = mix(col, vec3(0.18, 0.64, 1.00), silk2 * 0.56);
  col = mix(col, vec3(0.76, 0.93, 1.00), edge2 * 0.74);

  // 精细暗纹与光环：让倒像弯折与低档磨砂清晰可见
  float w3 = p.y - 0.12 * cos(p.x * 3.6 - 0.3) + 0.04;
  float ridge3 = 1.0 - smoothstep(0.002, 0.011, abs(w3));
  col = mix(col, vec3(0.95, 0.74, 0.98), ridge3 * 0.45);

  float r = length(p - vec2(-0.14, 0.01));
  float ringLine = (1.0 - smoothstep(0.0025, 0.0075, abs(fract(r * 6.5) - 0.5) / 6.5))
                 * (1.0 - smoothstep(0.14, 0.58, r)) * smoothstep(0.04, 0.10, r);
  col = mix(col, vec3(0.96, 0.98, 1.00), ringLine * 0.42);

  // 暖橙红与明黄高饱和几何圆点：突出色散与边缘拉色
  vec2 cA = p - vec2(-0.34, -0.07);
  vec2 cB = p - vec2(0.16, 0.16);
  vec2 cC = p - vec2(-0.04, -0.22);
  col = mix(col, vec3(0.98, 0.28, 0.30), (1.0 - smoothstep(0.078, 0.084, length(cA))) * 0.94);
  col = mix(col, vec3(1.00, 0.80, 0.24), (1.0 - smoothstep(0.052, 0.058, length(cB))) * 0.94);
  col = mix(col, vec3(0.18, 0.86, 0.56), (1.0 - smoothstep(0.044, 0.050, length(cC))) * 0.90);

  // 电影感柔和暗角
  col *= 0.80 + 0.20 * (1.0 - smoothstep(0.18, 1.30, length(p)));
  outColor = vec4(col, 1.0);
}`;

// ── 背景二：测试卡（静）——3×3 平色/图案区 + 底部光谱条，确定性折射校验 ──
const TESTCARD_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p = frag / uRes;

  float specH = 0.04;
  float bodyY = (p.y - specH) / (1.0 - specH);
  int col3 = int(min(p.x * 3.0, 2.999));
  int row3 = int(min(bodyY * 3.0, 2.999));
  vec2 zf = vec2(fract(p.x * 3.0), fract(bodyY * 3.0));
  vec2 zpx = zf * vec2(uRes.x / 3.0, uRes.y * (1.0 - specH) / 3.0);
  vec3 col;

  if (p.y < specH) {
    col = 0.55 + 0.45 * cos(6.2831 * (p.x + vec3(0.0, 0.33, 0.67)));
  } else if (row3 == 2) {
    if (col3 == 0) {
      col = vec3(1.0);
    } else if (col3 == 1) {
      col = vec3(0.03, 0.04, 0.07);
      vec2 g = abs(fract(zpx / 48.0 - 0.5) - 0.5) * 48.0;
      float thin = 1.0 - smoothstep(0.35, 1.1, min(g.x, g.y));
      vec2 G = abs(fract(zpx / 240.0 - 0.5) - 0.5) * 240.0;
      float thick = 1.0 - smoothstep(0.7, 2.4, min(G.x, G.y));
      col = mix(col, vec3(0.90, 0.94, 1.0), thin * 0.5 + thick * 0.95);
    } else {
      col = vec3(0.07, 0.08, 0.12);
      vec2 c1 = zpx - vec2(uRes.x / 6.0, uRes.y * 0.26);
      float r1 = length(c1);
      float rings = (1.0 - smoothstep(0.3, 1.2, abs(fract(r1 / 20.0) - 0.5) * 20.0))
                  * step(r1, uRes.y * 0.17);
      col = mix(col, vec3(1.0, 0.88, 0.35), rings * 0.9);
      vec3 rc[3] = vec3[3](vec3(0.95, 0.20, 0.24), vec3(0.20, 0.90, 0.45), vec3(0.25, 0.50, 0.98));
      for (int i = 0; i < 3; i++) {
        vec2 cc = vec2(uRes.x / 6.0 + (float(i) - 1.0) * uRes.y * 0.13, uRes.y * 0.12);
        float d = length(zpx - cc);
        col = mix(col, rc[i], 1.0 - smoothstep(uRes.y * 0.052, uRes.y * 0.055, d));
      }
    }
  } else if (row3 == 1) {
    if (col3 == 0) {
      col = vec3(0.0);
    } else if (col3 == 1) {
      col = vec3(0.45);
    } else {
      col = vec3(0.85, 0.13, 0.16);
    }
  } else {
    if (col3 == 0) {
      col = mix(vec3(0.05), vec3(0.92), step(0.5, fract((zpx.x + zpx.y) / 46.0)));
    } else if (col3 == 1) {
      col = vec3(zf.x);
    } else {
      vec2 q = floor(zpx / 6.0);
      col = mod(q.x + q.y, 2.0) < 0.5 ? vec3(0.08) : vec3(0.92);
    }
  }

  outColor = vec4(col, 1.0);
}`;

// ── 背景三：漂移光斑（动）——声明 uTime 逐帧动画 ──
const BLOBS_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 col = mix(vec3(0.07, 0.08, 0.12), vec3(0.11, 0.13, 0.19), q.y + 0.5);
  vec2 c1 = vec2(0.55 * sin(uTime * 0.31), 0.30 * cos(uTime * 0.23));
  vec2 c2 = vec2(-0.62 + 0.25 * cos(uTime * 0.19), 0.25 * sin(uTime * 0.27) - 0.10);
  vec2 c3 = vec2(0.55 + 0.20 * sin(uTime * 0.41), -0.28 + 0.18 * cos(uTime * 0.33));
  col += vec3(0.95, 0.32, 0.28) * 0.60 * exp(-3.2 * dot(q - c1, q - c1));
  col += vec3(0.25, 0.52, 0.95) * 0.60 * exp(-3.2 * dot(q - c2, q - c2));
  col += vec3(0.22, 0.85, 0.52) * 0.55 * exp(-3.6 * dot(q - c3, q - c3));
  outColor = vec4(col, 1.0);
}`;

// ── 背景四：中性灰微渐变（静）──
const FLAT_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;
void main() {
  float t = gl_FragCoord.y / uRes.y;
  outColor = vec4(vec3(0.42, 0.43, 0.45) + 0.06 * t, 1.0);
}`;

// ── 背景五：1/2/4 px 细纹与棋盘测试（静）──
const FINE_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;
void main() {
  float col = min(floor(gl_FragCoord.x * 3.0 / uRes.x), 2.0);
  vec2 cell = floor(gl_FragCoord.xy / exp2(col));
  float pattern = mod(cell.x + (gl_FragCoord.y < 0.5 * uRes.y ? cell.y : 0.0), 2.0);
  outColor = vec4(vec3(mix(0.08, 0.92, pattern)), 1.0);
}`;

const BGS = [
  ['极光壁纸', '壁纸', WALLPAPER_FRAG],
  ['测试卡', '测试', TESTCARD_FRAG],
  ['光斑动画', '光斑', BLOBS_FRAG],
  ['纯灰', '纯灰', FLAT_FRAG],
  ['细纹测试', '细纹', FINE_FRAG],
];

const canvas = document.getElementById('stage');
const toastEl = document.getElementById('toast');
const patternNote = document.getElementById('pattern-note');
const inspectorEl = document.getElementById('panel');
const toggleBtn = document.getElementById('toggleInspector');
const collapseBtn = document.getElementById('collapse');

initAppearance(document.getElementById('appearanceGroup'));

let lab;
let activeBg = BGS[0][0];

function setBg(name) {
  const entry = BGS.find(([full]) => full === name) || BGS[0];
  activeBg = entry[0];
  const savedParams = lab ? { ...lab.params } : null;
  const savedRects = lab ? lab.rects.map(r => ({ ...r })) : null;
  const savedNested = lab ? lab.nested : true;
  if (lab) lab.dispose();
  lab = createLiquidGlass(canvas, { background: entry[2], nested: savedNested });
  if (savedParams) {
    Object.assign(lab.params, savedParams);
    lab.rects.length = 0;
    lab.rects.push(...savedRects);
  }
  patternNote.hidden = activeBg !== '细纹测试';
  if (!document.hidden) lab.start({ onDemand: true });
}
setBg(BGS[0][0]);

function sceneSize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return [Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr)];
}

// 计算避开右侧浮动检查器的可视化舞台中心，保证首屏两块玻璃居中美观。
function safeStageRect() {
  const [w, h] = sceneSize();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const desktopOpen = window.innerWidth > 680 && !document.body.classList.contains('panel-hidden');
  const rightInset = desktopOpen ? 336 * dpr : 0;
  return { w, h, cx: (w - rightInset) * 0.5, cy: h * 0.5, spanX: Math.max(240, w - rightInset), spanY: h };
}

function resetDefaultPanels() {
  const { cx, cy, spanX, spanY } = safeStageRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.min(380, Math.round(spanX * 0.36));
  const ph = Math.min(176, Math.round(spanY * 0.24));
  const circle = Math.min(206, Math.round(Math.min(spanX, spanY) * 0.26));
  lab.rects.length = 0;
  lab.rects.push({ x: cx - 54 * dpr, y: cy + 36 * dpr, w: pw, h: ph });
  lab.rects.push({ x: cx + 76 * dpr, y: cy - 42 * dpr, w: circle, h: circle, radius: Math.round(circle / 2) });
}
resetDefaultPanels();

// ── 光学参数滑块（Apple HIG 瞬态玻璃滑块）──
const SLIDERS = [
  ['bevel', '边缘环宽', 4, 100, 1, ' px'],
  ['dist', '采样距离', 0, 120, 1, ' px'],
  ['fold', '倒像陡度', 1, 4, 0.05, ''],
  ['bend', '软弯倍率', 1, 6, 0.1, '×'],
  ['blur', '玻璃下磨砂', 0, 16, 0.5, ' px'],
  ['tint', '玻色', -1, 1, 0.05, ''],
  ['disp', '色散', 0, 4, 0.05, ''],
  ['radius', '圆角', 0, 120, 1, ' px'],
];

const slidersEl = document.getElementById('sliders');
const sliderCtrls = new Map();

function formatOptic(val, unit) {
  return String(val) + unit;
}

for (const [key, label, min, max, step, unit] of SLIDERS) {
  const row = document.createElement('div');
  row.className = 'li slider-li';
  const top = document.createElement('div');
  top.className = 'slider-top';
  const name = document.createElement('span');
  name.className = 'slider-name';
  name.textContent = label;
  const valEl = document.createElement('span');
  valEl.className = 'slider-val';
  top.append(name, valEl);
  const track = document.createElement('div');
  row.append(top, track);
  slidersEl.appendChild(row);

  const ctrl = makeSlider(track, {
    min, max, step, value: lab.params[key], label,
    onInput: v => {
      lab.params[key] = v;
      valEl.textContent = formatOptic(v, unit);
      syncPresets();
      lab.invalidate();
    },
  });
  valEl.textContent = formatOptic(lab.params[key], unit);
  sliderCtrls.set(key, { ctrl, valEl, unit });
}

function syncSliders() {
  for (const [key, { ctrl, valEl, unit }] of sliderCtrls) {
    ctrl.set(lab.params[key]);
    valEl.textContent = formatOptic(lab.params[key], unit);
  }
}

// ── 预设（单着色高亮当前匹配预设）──
const DEFAULTS = { ...lab.params };
const PRESETS = {
  '默认': DEFAULTS,
  '清透': { ...DEFAULTS, blur: 0.5, tint: 0, disp: 0.3 },
  '重磨砂': { ...DEFAULTS, blur: 16 },
  '深色玻璃': { ...DEFAULTS, blur: 8, tint: -1 },
  '强折射': { ...DEFAULTS, dist: 110, fold: 3.2, bevel: 30, blur: 1 },
  '超色散': { ...DEFAULTS, disp: 2.5, blur: 2 },
};

const presetsEl = document.getElementById('presets');
const presetButtons = [];
for (const [name, p] of Object.entries(PRESETS)) {
  const btn = document.createElement('button');
  btn.className = 'btn gray small chip-btn';
  btn.textContent = name;
  btn.addEventListener('click', () => {
    Object.assign(lab.params, p);
    syncSliders();
    syncToggles();
    syncPresets();
    lab.invalidate();
  });
  presetsEl.appendChild(btn);
  presetButtons.push([name, p, btn]);
}

function syncPresets() {
  for (const [, p, btn] of presetButtons) {
    const match = Object.keys(p).every(k => Math.abs((lab.params[k] ?? 0) - p[k]) < 1e-6);
    btn.setAttribute('aria-pressed', String(match));
  }
}
syncPresets();

// ── 背景分段控件（Apple Segmented Control）──
const bgSegEl = document.getElementById('bgSeg');
for (const [full, short] of BGS) {
  const btn = document.createElement('button');
  btn.dataset.v = full;
  btn.textContent = short;
  btn.title = full;
  if (full === activeBg) btn.setAttribute('aria-selected', 'true');
  bgSegEl.appendChild(btn);
}
const bgSeg = makeSeg(bgSegEl, name => setBg(name));

// ── 渲染开关（Apple Inset Grouped Switch）──
const togglesEl = document.getElementById('toggles');
const toggleDefs = [
  ['嵌套折射', '重叠玻璃相互折射下层', () => lab.nested, v => { lab.nested = v; }],
  ['环境投影', '边缘采集周围色彩与高光', () => !!lab.params.envProj, v => { lab.params.envProj = v ? 1 : 0; syncPresets(); lab.invalidate(); }],
  ['对折光带', '点亮边缘折返线用于定位', () => !!lab.params.rim, v => { lab.params.rim = v ? 2 : 0; syncPresets(); lab.invalidate(); }],
];
const switchCtrls = [];
for (const [title, sub, getter, setter] of toggleDefs) {
  const row = document.createElement('div');
  row.className = 'li';
  const meta = document.createElement('div');
  meta.className = 'toggle-meta';
  meta.innerHTML = `<b>${title}</b><span>${sub}</span>`;
  const btn = document.createElement('button');
  btn.setAttribute('aria-label', title);
  const sw = makeSwitch(btn, getter(), setter);
  row.append(meta, btn);
  togglesEl.appendChild(row);
  switchCtrls.push([sw, getter]);
}
function syncToggles() {
  for (const [sw, getter] of switchCtrls) sw.set(getter());
}

// ── 底部悬浮工具条：添加/排布玻璃面板 ──
const dockEl = document.getElementById('dock');
function addRect(extra) {
  const { cx, cy, spanX, spanY } = safeStageRect();
  const x = cx + (Math.random() - 0.5) * spanX * 0.36;
  const y = cy + (Math.random() - 0.5) * spanY * 0.36;
  lab.rects.push({ x, y, w: 340, h: 160, ...extra });
}
const dockActions = [
  ['i-rect', '方玻璃', () => addRect({})],
  ['i-circle', '圆玻璃', () => addRect({ w: 200, h: 200, radius: 100 })],
  ['i-layers', '双组叠放', () => {
    const { cx, cy, spanX, spanY } = safeStageRect();
    const pw = Math.min(230, spanX * 0.28), ph = Math.min(144, spanY * 0.24);
    lab.rects.length = 0;
    const horizontal = spanX >= spanY;
    for (const offset of [-0.24, 0.24]) {
      const gx = horizontal ? cx + offset * spanX : cx;
      const gy = horizontal ? cy : cy + offset * spanY;
      for (const side of [-1, 1]) {
        lab.rects.push({ x: gx + side * pw * 0.16, y: gy - side * ph * 0.18, w: pw, h: ph });
      }
    }
    lab.nested = true;
    syncToggles();
  }],
  ['i-reset', '重置', () => resetDefaultPanels()],
];
for (const [iconId, label, fn] of dockActions) {
  const btn = document.createElement('button');
  btn.className = 'tb-btn';
  btn.innerHTML = `<svg class="i"><use href="#${iconId}"/></svg><span>${label}</span>`;
  btn.title = label;
  btn.addEventListener('click', () => {
    fn();
    lab.invalidate();
  });
  dockEl.appendChild(btn);
}

// ── 复制参数与场景分享（Liquid Glass Toast 反馈）──
document.getElementById('copy').addEventListener('click', async () => {
  const data = {
    nested: lab.nested,
    params: { ...lab.params },
    rects: lab.rects.map(r => ({ ...r })),
  };
  try {
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    showToast(toastEl, '已复制光学参数 JSON');
  } catch {
    showToast(toastEl, '复制失败，请检查剪贴板权限');
  }
});

document.getElementById('share').addEventListener('click', async () => {
  const [w, h] = sceneSize();
  const state = {
    bg: activeBg,
    nested: lab.nested,
    params: lab.params,
    rects: lab.rects.map(r => ({ ...r, x: r.x / w, y: r.y / h, w: r.w / w, h: r.h / h })),
  };
  const url = new URL(location.href);
  url.hash = 'scene=' + encodeURIComponent(JSON.stringify(state));
  try {
    await navigator.clipboard.writeText(url.href);
    showToast(toastEl, '已复制场景分享链接');
  } catch {
    showToast(toastEl, '复制失败，请检查剪贴板权限');
  }
});

function restoreScene() {
  if (!location.hash.startsWith('#scene=')) return;
  try {
    const data = JSON.parse(decodeURIComponent(location.hash.slice(7)));
    const bg = BGS.find(([name]) => name === data.bg);
    if (!bg || !Array.isArray(data.rects) || typeof data.nested !== 'boolean'
        || !data.params || typeof data.params !== 'object') throw new TypeError('scene');
    const [w, h] = sceneSize();
    const limits = [...SLIDERS, ['rim', '', 0, 2], ['envProj', '', 0, 1]];
    function optics(obj) {
      const values = {};
      for (const [key, , min, max] of limits) {
        if (obj[key] === undefined) continue;
        if (!Number.isFinite(obj[key]) || obj[key] < min || obj[key] > max) throw new RangeError(key);
        values[key] = obj[key];
      }
      return values;
    }
    const params = optics(data.params);
    const rects = data.rects.map(r => {
      if (!r || typeof r !== 'object') throw new TypeError('rect');
      const rect = { ...optics(r), x: r.x * w, y: r.y * h, w: r.w * w, h: r.h * h };
      if (![r.x, r.y, r.w, r.h, rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
          || rect.w <= 0 || rect.h <= 0) throw new RangeError('rect');
      return rect;
    });
    setBg(bg[0]);
    bgSeg.select(bg[0]);
    lab.nested = data.nested;
    Object.assign(lab.params, DEFAULTS, params);
    lab.rects.length = 0;
    for (const rect of rects) lab.rects.push(rect);
    syncSliders();
    syncToggles();
    syncPresets();
    lab.invalidate();
  } catch {
    showToast(toastEl, '场景链接无效');
  }
}
restoreScene();
window.addEventListener('hashchange', restoreScene);

// ── 窗口尺寸与 DPR 变化时等比保持面板中心位置 ──
let previousSize = sceneSize();
function resizeScene() {
  const [w, h] = sceneSize();
  const [oldW, oldH] = previousSize;
  if (!w || !h || (w === oldW && h === oldH)) return;
  previousSize = [w, h];
  if (oldW && oldH) {
    for (const rect of lab.rects) { rect.x *= w / oldW; rect.y *= h / oldH; }
  }
  lab.invalidate();
}
new ResizeObserver(resizeScene).observe(canvas);
window.addEventListener('resize', resizeScene);
let dprQuery;
function watchDpr() {
  dprQuery?.removeEventListener('change', watchDpr);
  dprQuery = window.matchMedia?.('(resolution: ' + window.devicePixelRatio + 'dppx)');
  dprQuery?.addEventListener('change', watchDpr);
  resizeScene();
}
watchDpr();

// ── 检查器展开/收起 ──
function setPanelOpen(open) {
  document.body.classList.toggle('panel-hidden', !open);
  inspectorEl.setAttribute('aria-hidden', String(!open));
  toggleBtn.setAttribute('aria-expanded', String(open));
  toggleBtn.setAttribute('aria-pressed', String(open));
  if (open) requestAnimationFrame(() => bgSeg.place());
}
setPanelOpen(true);
toggleBtn.addEventListener('click', () => setPanelOpen(document.body.classList.contains('panel-hidden')));
collapseBtn.addEventListener('click', () => { setPanelOpen(false); toggleBtn.focus(); });

// ── 拖拽移动玻璃面板 ──
let dragging = null;
canvas.addEventListener('pointerdown', e => {
  if (dragging || e.button !== 0) return;
  const pt = toStage(e);
  const rect = hitPanel(pt.x, pt.y);
  if (!rect) return;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  dragging = { rect, dx: rect.x - pt.x, dy: rect.y - pt.y, id: e.pointerId };
});
canvas.addEventListener('pointermove', e => {
  if (dragging?.id !== e.pointerId) return;
  const pt = toStage(e);
  dragging.rect.x = pt.x + dragging.dx;
  dragging.rect.y = pt.y + dragging.dy;
  lab.invalidate();
});
function endDrag(e) {
  if (dragging?.id === e.pointerId) dragging = null;
}
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(ev, endDrag);

function toStage(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) * canvas.width / r.width,
    y: (r.bottom - e.clientY) * canvas.height / r.height,
  };
}

function hitPanel(x, y) {
  return lab.rects.findLast(r => {
    const radius = Math.max(0, Math.min(r.radius ?? lab.params.radius, Math.min(r.w, r.h) / 2 - 1));
    const dx = Math.abs(x - r.x) - r.w / 2 + radius;
    const dy = Math.abs(y - r.y) - r.h / 2 + radius;
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) <= radius && dx <= radius && dy <= radius;
  });
}

// ── FPS 状态胶囊 ──
const fpsEl = document.getElementById('fps');
const fpsPill = document.getElementById('fpsPill');
setInterval(() => {
  const live = lab.fps > 0;
  const label = live ? Math.round(lab.fps) + ' fps' : '按需绘制';
  fpsPill.classList.toggle('live', live);
  if (fpsEl.textContent !== label) fpsEl.textContent = label;
}, 500);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) lab.stop();
  else lab.start({ onDemand: true });
});
