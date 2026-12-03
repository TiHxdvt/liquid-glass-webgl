// liquid-glass-webgl 调参沙盒：macOS 检查器、画报/山海/流光多背景、材质样块、拖图与场景分享。
import { createLiquidGlass } from '../liquid-glass-webgl.js';
import { initAppearance, makeSeg, makeSlider, makeSwitch, showToast } from './hig.js';

// ── 动态着色器一：流光（uTime 逐帧动画）—— 克制的丝绸光影折带 ──
const SILK_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float t = uTime * 0.24;

  // 低饱和深石青基底
  vec3 col = mix(vec3(0.06, 0.09, 0.14), vec3(0.11, 0.16, 0.25), smoothstep(0.0, 1.0, uv.y));

  // 三层柔和丝绸光带（自然呼吸、无刺眼荧光，带细腻折光脊线凸显折射）
  float f1 = p.y - 0.16 * sin(p.x * 2.2 + t) - 0.065 * cos(p.x * 4.4 - t * 0.7);
  float b1 = exp(-10.0 * f1 * f1);
  float r1 = exp(-260.0 * (f1 - 0.025) * (f1 - 0.025));
  col = mix(col, vec3(0.24, 0.46, 0.74), b1 * 0.68);
  col = mix(col, vec3(0.90, 0.94, 0.99), r1 * 0.72);

  float f2 = p.y + 0.13 + 0.15 * sin(p.x * 1.9 - t * 0.85 + 1.2) + 0.05 * sin(p.x * 5.2 + t);
  float b2 = exp(-12.0 * f2 * f2);
  float r2 = exp(-290.0 * (f2 + 0.022) * (f2 + 0.022));
  col = mix(col, vec3(0.78, 0.56, 0.40), b2 * 0.56);
  col = mix(col, vec3(0.98, 0.91, 0.82), r2 * 0.68);

  float f3 = p.y - 0.21 + 0.11 * cos(p.x * 2.7 + t * 0.6);
  float b3 = exp(-16.0 * f3 * f3);
  float r3 = exp(-340.0 * f3 * f3);
  col = mix(col, vec3(0.16, 0.46, 0.52), b3 * 0.52);
  col = mix(col, vec3(0.74, 0.90, 0.92), r3 * 0.44);

  // 细腻柔和暗角
  col *= 0.86 + 0.14 * (1.0 - smoothstep(0.25, 1.35, length(p)));
  outColor = vec4(col, 1.0);
}`;

// ── 着色器二：1/2/4 px 细纹与棋盘靶标（静）—— 暗室画框排布，内部严格逐设备像素 ──
const FINE_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;

  vec3 bg = mix(vec3(0.085, 0.092, 0.108), vec3(0.118, 0.126, 0.146), uv.y);
  float unit = min(uRes.x, uRes.y);
  float padX = max(28.0, uRes.x * 0.055);
  float padY = max(28.0, uRes.y * 0.095);
  float gap = max(12.0, unit * 0.022);
  float rightPad = uRes.x > uRes.y * 1.15 ? max(padX, uRes.x * 0.225) : padX;
  float areaW = max(120.0, uRes.x - padX - rightPad);
  float areaH = max(120.0, uRes.y - padY * 2.0);
  float cellW = (areaW - gap * 2.0) / 3.0;
  float cellH = (areaH - gap) / 2.0;
  float rad = clamp(unit * 0.016, 6.0, 16.0);

  vec3 col = bg;
  for (int c = 0; c < 3; c++) {
    for (int r = 0; r < 2; r++) {
      vec2 center = vec2(
        padX + cellW * 0.5 + float(c) * (cellW + gap),
        padY + cellH * 0.5 + float(r) * (cellH + gap)
      );
      float d = sdBox(frag - center, vec2(cellW, cellH) * 0.5, rad);
      if (d < 1.5) {
        vec2 cell = floor(frag / exp2(float(c)));
        float pat = mod(cell.x + (r == 0 ? cell.y : 0.0), 2.0);
        vec3 tile = mix(vec3(0.105, 0.112, 0.126), vec3(0.905, 0.900, 0.888), pat);
        float inside = 1.0 - smoothstep(-0.75, 0.75, d);
        float rim = exp(-abs(d) * 1.5) * 0.20;
        col = mix(col, tile, inside) + vec3(rim);
      }
    }
  }
  outColor = vec4(col, 1.0);
}`;

// ── 着色器三：中性影棚柔光灰幕（静）—— 严格消色中性灰 + 无色带抖动，检视玻色与轮廓 ──
const FLAT_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 center = vec2(uRes.x > uRes.y * 1.15 ? 0.41 : 0.5, 0.56);
  vec2 aspect = vec2(uRes.x / min(uRes.x, uRes.y), uRes.y / min(uRes.x, uRes.y));
  float dist = length((uv - center) * aspect);

  float dome = exp(-dist * dist * 1.15);
  float sweep = smoothstep(0.0, 1.0, uv.y);
  float lum = mix(0.34, 0.44, sweep) + 0.14 * dome;

  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  lum += (n - 0.5) / 255.0;
  outColor = vec4(vec3(lum), 1.0);
}`;

// ── 高分 Canvas 2D 画报背景（瑞士/苹果编辑排印风，自适应明暗）──
function roundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function paintEditorial(ctx, w, h, dark, thumb = false) {
  ctx.save();
  const unit = Math.min(w, h);

  // 纸面 / 暗室基底
  const baseGrad = ctx.createLinearGradient(0, 0, w, h);
  if (dark) {
    baseGrad.addColorStop(0, '#171A21');
    baseGrad.addColorStop(0.55, '#12141A');
    baseGrad.addColorStop(1, '#0E1015');
  } else {
    baseGrad.addColorStop(0, '#F3F1EB');
    baseGrad.addColorStop(0.55, '#ECE9E1');
    baseGrad.addColorStop(1, '#E5E1D7');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // 细微建筑网格线（仅全尺寸舞台绘制）
  const margin = Math.round(unit * (thumb ? 0.08 : 0.055));
  const ink = dark ? '#F2EFE9' : '#16171B';
  const muted = dark ? 'rgba(242, 239, 233, 0.44)' : 'rgba(22, 23, 27, 0.42)';
  const rule = dark ? 'rgba(255, 255, 255, 0.075)' : 'rgba(20, 22, 28, 0.075)';

  if (!thumb) {
    ctx.strokeStyle = rule;
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    const cols = 12;
    for (let i = 1; i < cols; i++) {
      const gx = Math.round((w / cols) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, margin);
      ctx.lineTo(gx, h - margin);
      ctx.stroke();
    }
    ctx.strokeRect(margin + 0.5, margin + 0.5, w - margin * 2, h - margin * 2);

    // 边角排印注记（避开左上导航胶囊与右侧检查器）
    const metaSize = Math.max(11, Math.round(unit * 0.0155));
    ctx.fillStyle = muted;
    ctx.font = `500 ${metaSize}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('FIG. 01 · OPTICAL SPECIMEN', margin + unit * 0.02, h - margin - unit * 0.022);
    ctx.fillText('FOLD · FROST · DISPERSION', margin + unit * 0.36, h - margin - unit * 0.022);
  }

  // 主构图区（桌面稍偏左平衡右侧检查器；竖屏上移避开底部抽屉）
  const wide = w > h * 1.05;
  const contentW = wide ? w * (thumb ? 0.86 : 0.72) : w * 0.86;
  const contentH = wide ? h * (thumb ? 0.78 : 0.74) : h * (thumb ? 0.78 : 0.40);
  const originX = wide ? (thumb ? (w - contentW) * 0.5 : Math.max(margin + unit * 0.035, (w * 0.78 - contentW) * 0.5)) : (w - contentW) * 0.5;
  const originY = wide ? (h - contentH) * 0.52 : (thumb ? (h - contentH) * 0.5 : h * 0.09);

  // 左侧建筑风彩色版画（4:5 比例，带层次感弧形山丘与海面波光）
  const plateW = Math.min(contentW * (wide ? 0.48 : 0.48), contentH * 0.86);
  const plateH = Math.min(contentH * 0.94, plateW * 1.22);
  const plateX = originX;
  const plateY = originY + (contentH - plateH) * 0.5;
  const plateR = Math.max(3, Math.round(unit * (thumb ? 0.04 : 0.018)));

  ctx.save();
  if (!thumb) {
    ctx.shadowColor = dark ? 'rgba(0, 0, 0, 0.50)' : 'rgba(20, 24, 34, 0.14)';
    ctx.shadowBlur = unit * 0.042;
    ctx.shadowOffsetY = unit * 0.014;
  }
  roundedRectPath(ctx, plateX, plateY, plateW, plateH, plateR);
  ctx.fillStyle = dark ? '#182C50' : '#1E437D';
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, plateX, plateY, plateW, plateH, plateR);
  ctx.clip();

  // 版画天空层次（深钴蓝 → 天青 → 暖霞）
  const sky = ctx.createLinearGradient(plateX, plateY, plateX, plateY + plateH * 0.74);
  if (dark) {
    sky.addColorStop(0, '#102446');
    sky.addColorStop(0.50, '#214A88');
    sky.addColorStop(0.84, '#6B88AD');
    sky.addColorStop(1, '#BC977C');
  } else {
    sky.addColorStop(0, '#1A3D73');
    sky.addColorStop(0.48, '#356DB5');
    sky.addColorStop(0.80, '#9FBEDB');
    sky.addColorStop(1, '#EDD6BC');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(plateX, plateY, plateW, plateH);

  // 朱砂暖日圆盘 + 柔和空气晕
  const sunX = plateX + plateW * 0.65;
  const sunY = plateY + plateH * 0.34;
  const sunR = plateW * 0.205;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, sunR * 0.5, sunX, sunY, sunR * 2.5);
  sunGlow.addColorStop(0, dark ? 'rgba(234, 126, 78, 0.44)' : 'rgba(248, 152, 98, 0.48)');
  sunGlow.addColorStop(0.5, dark ? 'rgba(220, 110, 74, 0.12)' : 'rgba(246, 178, 130, 0.16)');
  sunGlow.addColorStop(1, 'rgba(245, 138, 86, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(plateX, plateY, plateW, plateH);

  const sunGrad = ctx.createLinearGradient(sunX, sunY - sunR, sunX, sunY + sunR);
  sunGrad.addColorStop(0, dark ? '#E86E42' : '#EC6B42');
  sunGrad.addColorStop(1, dark ? '#CC462B' : '#D6482B');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.fill();

  // 柔和曲面山峦（双层渐变，有真实受光面与背光面）
  const hillBack = ctx.createLinearGradient(plateX, plateY + plateH * 0.52, plateX, plateY + plateH * 0.78);
  hillBack.addColorStop(0, dark ? '#2B4C50' : '#2E625D');
  hillBack.addColorStop(1, dark ? '#182C33' : '#1E4140');
  ctx.fillStyle = hillBack;
  ctx.beginPath();
  ctx.moveTo(plateX, plateY + plateH * 0.61);
  ctx.bezierCurveTo(
    plateX + plateW * 0.28, plateY + plateH * 0.49,
    plateX + plateW * 0.62, plateY + plateH * 0.57,
    plateX + plateW, plateY + plateH * 0.65
  );
  ctx.lineTo(plateX + plateW, plateY + plateH);
  ctx.lineTo(plateX, plateY + plateH);
  ctx.closePath();
  ctx.fill();

  const hillFront = ctx.createLinearGradient(plateX + plateW * 0.2, plateY + plateH * 0.58, plateX + plateW * 0.85, plateY + plateH * 0.78);
  hillFront.addColorStop(0, dark ? '#917A66' : '#E9D6BE');
  hillFront.addColorStop(1, dark ? '#594A3E' : '#C3A687');
  ctx.fillStyle = hillFront;
  ctx.beginPath();
  ctx.moveTo(plateX, plateY + plateH * 0.73);
  ctx.bezierCurveTo(
    plateX + plateW * 0.34, plateY + plateH * 0.62,
    plateX + plateW * 0.68, plateY + plateH * 0.58,
    plateX + plateW, plateY + plateH * 0.71
  );
  ctx.lineTo(plateX + plateW, plateY + plateH);
  ctx.lineTo(plateX, plateY + plateH);
  ctx.closePath();
  ctx.fill();

  // 下部深海与细腻渐密光纹（提供极佳的折射弯折标尺）
  const waveTop = plateY + plateH * 0.75;
  const seaGrad = ctx.createLinearGradient(plateX, waveTop, plateX, plateY + plateH);
  seaGrad.addColorStop(0, dark ? '#182D44' : '#234563');
  seaGrad.addColorStop(1, dark ? '#0D1724' : '#13273A');
  ctx.fillStyle = seaGrad;
  ctx.fillRect(plateX, waveTop, plateW, plateY + plateH - waveTop);

  // 落日在海面的暖光倒影
  const refl = ctx.createRadialGradient(sunX, waveTop, 0, sunX, waveTop + plateH * 0.14, plateW * 0.42);
  refl.addColorStop(0, dark ? 'rgba(234, 152, 108, 0.30)' : 'rgba(255, 224, 186, 0.38)');
  refl.addColorStop(1, 'rgba(255, 224, 186, 0)');
  ctx.fillStyle = refl;
  ctx.fillRect(plateX, waveTop, plateW, plateY + plateH - waveTop);

  const lines = thumb ? 7 : 18;
  for (let i = 1; i <= lines; i++) {
    const p = i / (lines + 1);
    const ly = waveTop + Math.pow(p, 1.15) * (plateY + plateH - waveTop);
    ctx.strokeStyle = dark
      ? `rgba(235, 210, 178, ${0.46 - p * 0.16})`
      : `rgba(248, 236, 218, ${0.62 - p * 0.18})`;
    ctx.lineWidth = Math.max(1, plateH * (0.0028 + p * 0.0024));
    ctx.beginPath();
    ctx.moveTo(plateX, ly);
    ctx.lineTo(plateX + plateW, ly);
    ctx.stroke();
  }
  ctx.restore();

  // 右侧瑞士排印与光学样标区
  const colX = plateX + plateW + contentW * 0.065;
  const colW = Math.max(40, originX + contentW - colX);
  const titleSize = Math.round(Math.min(colW * 0.30, unit * (thumb ? 0.22 : 0.135)));

  if (!thumb) {
    ctx.fillStyle = muted;
    ctx.font = `600 ${Math.max(11, Math.round(unit * 0.0155))}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.fillText('01 / REFRACTION', colX, plateY + titleSize * 0.28);
  }

  // 大号衬线标题（玻璃跨过字母边缘时折返与色散清晰立体）
  ctx.fillStyle = ink;
  ctx.textBaseline = 'alphabetic';
  ctx.font = `italic 500 ${titleSize}px "New York", "Iowan Old Style", Georgia, serif`;
  ctx.fillText('Liquid', colX - titleSize * 0.03, plateY + titleSize * 1.24);
  ctx.font = `600 ${titleSize}px "New York", "Iowan Old Style", Georgia, serif`;
  ctx.fillText('Optics', colX - titleSize * 0.03, plateY + titleSize * 2.18);

  const ruleY = plateY + titleSize * 2.52;
  ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(22, 23, 27, 0.16)';
  ctx.lineWidth = Math.max(1, unit * 0.0016);
  ctx.beginPath();
  ctx.moveTo(colX, ruleY);
  ctx.lineTo(colX + colW * 0.92, ruleY);
  ctx.stroke();

  if (!thumb) {
    const bodySize = Math.max(13, Math.round(unit * 0.022));
    ctx.fillStyle = dark ? 'rgba(242, 239, 233, 0.78)' : 'rgba(22, 23, 27, 0.74)';
    ctx.font = `500 ${bodySize}px -apple-system, "SF Pro Text", "PingFang SC", sans-serif`;
    const rows = [
      ['01', '圆角距离场对折映射'],
      ['02', '全分辨率分离高斯磨砂'],
      ['03', '浅深双模透过率标定'],
    ];
    let ry = ruleY + bodySize * 1.75;
    for (const [idx, text] of rows) {
      ctx.fillStyle = muted;
      ctx.font = `500 ${Math.round(bodySize * 0.86)}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(idx, colX, ry);
      ctx.fillStyle = dark ? 'rgba(242, 239, 233, 0.82)' : 'rgba(22, 23, 27, 0.78)';
      ctx.font = `500 ${bodySize}px -apple-system, "SF Pro Text", "PingFang SC", sans-serif`;
      ctx.fillText(text, colX + bodySize * 2.1, ry);
      ry += bodySize * 1.62;
    }
  }

  // 克制的博物馆色卡条 + 细线标尺
  const swatches = ['#1D447F', '#DF5836', '#D49A3A', '#2A6754', dark ? '#D8D3C8' : '#1D2027'];
  const swTop = Math.min(plateY + plateH - unit * 0.13, ruleY + (thumb ? unit * 0.10 : unit * 0.175));
  const swH = Math.max(6, Math.round(unit * (thumb ? 0.075 : 0.044)));
  const swGap = Math.max(2, Math.round(unit * 0.01));
  const swW = (colW * 0.92 - swGap * (swatches.length - 1)) / swatches.length;
  swatches.forEach((hex, i) => {
    roundedRectPath(ctx, colX + i * (swW + swGap), swTop, swW, swH, Math.max(2, swH * 0.16));
    ctx.fillStyle = hex;
    ctx.fill();
  });

  if (!thumb) {
    // 精密等距光学细线组（拖动玻璃经过时展示线性磨砂衰减）
    const barTop = swTop + swH + unit * 0.032;
    const barH = Math.max(18, Math.round(unit * 0.042));
    ctx.fillStyle = dark ? 'rgba(242, 239, 233, 0.78)' : 'rgba(22, 23, 27, 0.80)';
    let bx = colX;
    const maxBx = colX + colW * 0.92;
    let step = 0;
    while (bx < maxBx) {
      const bw = step % 4 === 0 ? Math.max(2, unit * 0.004) : Math.max(1, unit * 0.0018);
      ctx.fillRect(Math.round(bx), barTop, bw, barH);
      bx += bw + Math.max(3, unit * 0.0065);
      step++;
    }
  }

  ctx.restore();
}

// ── 高分 Canvas 2D 山海背景（macOS 风格自然光影山海，自适应明暗）──
function paintCoastal(ctx, w, h, dark, thumb = false) {
  ctx.save();
  // 大气渐变天空
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.66);
  if (dark) {
    sky.addColorStop(0, '#0B1526');
    sky.addColorStop(0.45, '#1D2F4C');
    sky.addColorStop(0.78, '#534D66');
    sky.addColorStop(1, '#BC7C5D');
  } else {
    sky.addColorStop(0, '#4474AA');
    sky.addColorStop(0.44, '#8CB6D8');
    sky.addColorStop(0.78, '#DCE2E4');
    sky.addColorStop(1, '#F3DEC3');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 地平线柔光日晕
  const sunX = w * 0.36, sunY = h * 0.56;
  const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, Math.max(w, h) * 0.45);
  halo.addColorStop(0, dark ? 'rgba(238, 166, 118, 0.42)' : 'rgba(255, 245, 224, 0.78)');
  halo.addColorStop(0.45, dark ? 'rgba(204, 120, 92, 0.14)' : 'rgba(248, 214, 174, 0.25)');
  halo.addColorStop(1, 'rgba(255, 220, 180, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // 三层空气透视山峦剪影
  function ridge(baseY, amp, freq1, phase1, freq2, phase2, color) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    const steps = thumb ? 48 : 180;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = t * w;
      const y = baseY * h
        - amp * h * (0.55 * Math.sin(t * freq1 + phase1) + 0.30 * Math.sin(t * freq2 + phase2) + 0.15 * Math.cos(t * freq2 * 2.1 - phase1));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  ridge(0.55, 0.10, 4.2, 0.6, 9.4, 2.1, dark ? '#2B3852' : '#85A3BE');
  ridge(0.60, 0.085, 5.1, 2.4, 11.2, 0.5, dark ? '#1D293E' : '#577794');
  ridge(0.64, 0.065, 3.6, 4.1, 8.8, 1.8, dark ? '#141D2E' : '#314F67');

  // 海平面与自然柔和波光倒影
  const seaY = Math.round(h * 0.64);
  const sea = ctx.createLinearGradient(0, seaY, 0, h);
  if (dark) {
    sea.addColorStop(0, '#3C394A');
    sea.addColorStop(0.28, '#1B2A3E');
    sea.addColorStop(1, '#0C1522');
  } else {
    sea.addColorStop(0, '#8BA6B8');
    sea.addColorStop(0.26, '#39627C');
    sea.addColorStop(1, '#1A364B');
  }
  ctx.fillStyle = sea;
  ctx.fillRect(0, seaY, w, h - seaY);

  // 水面柔光通道（日光/暮光倒影）
  const waterGlow = ctx.createRadialGradient(sunX, seaY, 0, sunX, seaY + (h - seaY) * 0.35, w * 0.34);
  waterGlow.addColorStop(0, dark ? 'rgba(228, 152, 112, 0.28)' : 'rgba(255, 240, 214, 0.42)');
  waterGlow.addColorStop(1, 'rgba(255, 230, 196, 0)');
  ctx.fillStyle = waterGlow;
  ctx.fillRect(0, seaY, w, h - seaY);

  // 分段式柔和海浪反光（避免机械满屏直线感）
  const waveCount = thumb ? 10 : 38;
  for (let i = 0; i < waveCount; i++) {
    const p = i / waveCount;
    const y = seaY + Math.pow(p, 1.38) * (h - seaY);
    const segCount = thumb ? 3 : 7;
    for (let k = 0; k < segCount; k++) {
      const hash = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const cx = (k + 0.15 + frac * 0.7) / segCount * w;
      const len = w * (0.06 + 0.11 * p) * (0.65 + frac * 0.7);
      const distSun = Math.abs(cx - sunX) / (w * 0.42);
      const nearSun = Math.max(0, 1 - distSun);
      const alpha = (0.08 + nearSun * 0.24) * (1 - p * 0.35);
      ctx.beginPath();
      ctx.moveTo(cx - len * 0.5, y);
      ctx.quadraticCurveTo(cx, y + (1 + p * 3.2) * (frac > 0.5 ? 1 : -1), cx + len * 0.5, y);
      ctx.strokeStyle = nearSun > 0.25
        ? (dark ? `rgba(238, 186, 148, ${alpha})` : `rgba(255, 246, 228, ${alpha * 1.25})`)
        : (dark ? `rgba(10, 18, 30, ${0.22 + 0.18 * p})` : `rgba(22, 48, 68, ${0.16 + 0.18 * p})`);
      ctx.lineWidth = Math.max(0.8, (thumb ? 0.9 : 1.1) + p * (thumb ? 0.9 : 2.2));
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ── 高分 Canvas 2D 光学测试卡（蔡司/布劳恩精密实验室标定卡，自适应明暗）──
function paintTestCard(ctx, w, h, dark, thumb = false) {
  ctx.save();
  const unit = Math.min(w, h);
  const bg = dark ? '#121419' : '#ECEAE4';
  const cardBg = dark ? '#181B22' : '#F6F4EF';
  const wellDark = '#13161D';
  const ink = dark ? '#ECE9E2' : '#181A1F';
  const muted = dark ? 'rgba(236, 233, 226, 0.46)' : 'rgba(24, 26, 31, 0.44)';
  const hairline = dark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(20, 22, 28, 0.12)';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const wide = w > h * 1.05;
  const padX = Math.round(w * (thumb ? 0.06 : 0.05));
  const padY = Math.round(h * (thumb ? 0.08 : (wide ? 0.085 : 0.08)));
  const rightPad = wide && !thumb ? Math.max(padX, Math.round(w * 0.225)) : padX;
  const areaX = padX;
  const areaY = padY;
  const areaW = Math.max(80, w - padX - rightPad);
  const areaH = wide || thumb ? Math.max(60, h - padY * 2) : Math.max(80, h * 0.41);
  const gap = Math.max(thumb ? 3 : 10, Math.round(unit * (thumb ? 0.025 : 0.018)));
  const rad = Math.max(thumb ? 2 : 8, Math.round(unit * (thumb ? 0.03 : 0.014)));

  function card(x, y, cw, ch, fill = cardBg) {
    roundedRectPath(ctx, x, y, cw, ch, rad);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = hairline;
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    ctx.stroke();
  }

  function label(text, x, y, lightText = false) {
    if (thumb) return;
    const sz = Math.max(10, Math.round(unit * 0.013));
    ctx.fillStyle = lightText ? 'rgba(240, 242, 248, 0.52)' : muted;
    ctx.font = `500 ${sz}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.textBaseline = 'top';
    ctx.fillText(text, x, y);
  }

  const row1H = areaH * 0.62;
  const row2Y = areaY + row1H + gap;
  const row2H = areaH - row1H - gap;

  // 上排左（56%）：精密坐标折射网格（暗底亮线，检视直边弯折与对折线）
  const gridW = areaW * 0.56 - gap * 0.5;
  card(areaX, areaY, gridW, row1H, wellDark);
  ctx.save();
  roundedRectPath(ctx, areaX, areaY, gridW, row1H, rad);
  ctx.clip();
  const step = Math.max(thumb ? 6 : 24, Math.round(unit * (thumb ? 0.12 : 0.044)));
  const cxG = areaX + gridW * 0.5, cyG = areaY + row1H * 0.5;
  ctx.strokeStyle = 'rgba(220, 230, 245, 0.15)';
  ctx.lineWidth = Math.max(1, unit * 0.0011);
  for (let dx = 0; dx < gridW; dx += step) {
    for (const s of (dx === 0 ? [0] : [-1, 1])) {
      const gx = Math.round(cxG + s * dx) + 0.5;
      ctx.beginPath(); ctx.moveTo(gx, areaY); ctx.lineTo(gx, areaY + row1H); ctx.stroke();
    }
  }
  for (let dy = 0; dy < row1H; dy += step) {
    for (const s of (dy === 0 ? [0] : [-1, 1])) {
      const gy = Math.round(cyG + s * dy) + 0.5;
      ctx.beginPath(); ctx.moveTo(areaX, gy); ctx.lineTo(areaX + gridW, gy); ctx.stroke();
    }
  }
  // 主十字准线与中心同心参考圆
  ctx.strokeStyle = 'rgba(235, 242, 255, 0.42)';
  ctx.lineWidth = Math.max(1, unit * 0.0016);
  ctx.beginPath();
  ctx.moveTo(cxG, areaY); ctx.lineTo(cxG, areaY + row1H);
  ctx.moveTo(areaX, cyG); ctx.lineTo(areaX + gridW, cyG);
  ctx.stroke();

  const maxR = Math.min(gridW, row1H) * 0.38;
  ctx.strokeStyle = 'rgba(236, 198, 120, 0.72)';
  ctx.lineWidth = Math.max(1, unit * 0.0018);
  for (const k of [0.35, 0.68, 1.0]) {
    ctx.beginPath();
    ctx.arc(cxG, cyG, maxR * k, 0, Math.PI * 2);
    ctx.stroke();
  }
  label('GRID · REFRACTION', areaX + unit * 0.016, areaY + unit * 0.014, true);
  ctx.restore();

  // 上排右（44%）：拆分为上下两块——上：45° 对折标定斜纹；下：精细 6px 棋盘
  const rightX = areaX + gridW + gap;
  const rightW = areaW - gridW - gap;
  const subH = (row1H - gap) * 0.5;

  card(rightX, areaY, rightW, subH, wellDark);
  ctx.save();
  roundedRectPath(ctx, rightX, areaY, rightW, subH, rad);
  ctx.clip();
  const stripeW = Math.max(thumb ? 4 : 14, Math.round(unit * (thumb ? 0.07 : 0.024)));
  ctx.fillStyle = '#EAE6DE';
  for (let s = -subH; s < rightW + subH; s += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(rightX + s, areaY + subH);
    ctx.lineTo(rightX + s + stripeW, areaY + subH);
    ctx.lineTo(rightX + s + stripeW + subH, areaY);
    ctx.lineTo(rightX + s + subH, areaY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const chkY = areaY + subH + gap;
  card(rightX, chkY, rightW, subH, wellDark);
  ctx.save();
  roundedRectPath(ctx, rightX, chkY, rightW, subH, rad);
  ctx.clip();
  const q = Math.max(thumb ? 3 : 8, Math.round(unit * (thumb ? 0.05 : 0.014)));
  ctx.fillStyle = '#EAE6DE';
  for (let y = 0; y < subH; y += q) {
    for (let x = 0; x < rightW; x += q) {
      if (((Math.floor(x / q) + Math.floor(y / q)) & 1) === 0) {
        ctx.fillRect(rightX + x, chkY + y, q, q);
      }
    }
  }
  ctx.restore();

  // 下排（左：ColorChecker 标定色块，含白/灰/黑/红/绿/蓝/琥珀；右：连续灰阶与色散标尺）
  const swCardW = areaW * 0.56 - gap * 0.5;
  card(areaX, row2Y, swCardW, row2H);
  const swPad = Math.max(thumb ? 3 : 12, Math.round(unit * 0.016));
  const swTop = row2Y + (thumb ? swPad : swPad * 1.9);
  const swH = Math.max(4, row2H - (swTop - row2Y) - swPad);
  const swatches = [
    ['#FFFFFF', 'WHT'], ['#737373', '45%'], ['#000000', 'BLK'],
    ['#D92229', 'RED'], ['#31E573', 'GRN'], ['#2663D8', 'BLU'], ['#E5AC32', 'AMB'],
  ];
  const swGap = Math.max(thumb ? 2 : 6, Math.round(unit * 0.009));
  const swW = (swCardW - swPad * 2 - swGap * (swatches.length - 1)) / swatches.length;
  label('TRANSMITTANCE · COLORCHECKER', areaX + swPad, row2Y + swPad * 0.65);
  swatches.forEach(([hex, tag], i) => {
    const sx = areaX + swPad + i * (swW + swGap);
    roundedRectPath(ctx, sx, swTop, swW, swH, Math.max(2, rad * 0.45));
    ctx.fillStyle = hex;
    ctx.fill();
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.24)';
    ctx.lineWidth = Math.max(0.75, unit * 0.001);
    ctx.stroke();
    if (!thumb && swW > 28) {
      const sz = Math.max(9, Math.round(unit * 0.0115));
      ctx.fillStyle = i === 0 || i === 4 || i === 6 ? 'rgba(20,22,28,0.65)' : 'rgba(255,255,255,0.68)';
      ctx.font = `600 ${sz}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textBaseline = 'bottom';
      ctx.fillText(tag, sx + 6, swTop + swH - 5);
    }
  });

  // 下排右：连续灰阶 + 平滑光学光谱带
  const rampX = areaX + swCardW + gap;
  const rampW = areaW - swCardW - gap;
  card(rampX, row2Y, rampW, row2H);
  label('LUMA RAMP · SPECTRUM', rampX + swPad, row2Y + swPad * 0.65);
  const innerW = rampW - swPad * 2;
  const lumaH = Math.max(4, swH * 0.62);
  const specH = Math.max(3, swH - lumaH - Math.max(thumb ? 2 : 6, swGap * 0.8));

  ctx.save();
  roundedRectPath(ctx, rampX + swPad, swTop, innerW, lumaH, Math.max(2, rad * 0.4));
  const luma = ctx.createLinearGradient(rampX + swPad, 0, rampX + swPad + innerW, 0);
  luma.addColorStop(0, '#090A0D');
  luma.addColorStop(0.5, '#7A7C80');
  luma.addColorStop(1, '#F8F7F4');
  ctx.fillStyle = luma;
  ctx.fill();
  ctx.restore();

  const specY = swTop + lumaH + Math.max(thumb ? 2 : 6, swGap * 0.8);
  ctx.save();
  roundedRectPath(ctx, rampX + swPad, specY, innerW, specH, Math.max(2, rad * 0.35));
  const spec = ctx.createLinearGradient(rampX + swPad, 0, rampX + swPad + innerW, 0);
  spec.addColorStop(0.00, '#D93B3B');
  spec.addColorStop(0.22, '#E5A836');
  spec.addColorStop(0.46, '#2EB86A');
  spec.addColorStop(0.72, '#2B8AE0');
  spec.addColorStop(1.00, '#7B5AE0');
  ctx.fillStyle = spec;
  ctx.fill();
  ctx.restore();

  // 轻微标尺角标
  if (!thumb) {
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 1;
    const mk = 8;
    for (const [mx, my] of [[areaX - 10, areaY - 10], [areaX + areaW + 10, areaY + areaH + 10]]) {
      ctx.beginPath();
      ctx.moveTo(mx - mk, my); ctx.lineTo(mx + mk, my);
      ctx.moveTo(mx, my - mk); ctx.lineTo(mx, my + mk);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ── 缩略图微缩绘制（让场景背景画廊零外部图片、离线即现真实预览）──
function paintThumb(canvas, kind, dark) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  if (kind === '画报') { paintEditorial(ctx, w, h, dark, true); return; }
  if (kind === '山海') { paintCoastal(ctx, w, h, dark, true); return; }
  if (kind === '测试卡') { paintTestCard(ctx, w, h, dark, true); return; }
  if (kind === '流光') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#101828');
    g.addColorStop(0.5, '#1D3354');
    g.addColorStop(1, '#121A26');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(130, 178, 232, 0.65)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(-10, h * 0.38);
    ctx.bezierCurveTo(w * 0.35, h * 0.15, w * 0.65, h * 0.62, w + 10, h * 0.35);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(232, 188, 152, 0.55)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(-10, h * 0.72);
    ctx.bezierCurveTo(w * 0.4, h * 0.92, w * 0.65, h * 0.44, w + 10, h * 0.68);
    ctx.stroke();
    return;
  }
  if (kind === '细纹') {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1C1F26');
    bg.addColorStop(1, '#14161B');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const pad = 9, gap = 5;
    const cw = (w - pad * 2 - gap * 2) / 3, ch = (h - pad * 2 - gap) / 2;
    const steps = [2, 4, 7];
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 2; r++) {
        const x0 = pad + c * (cw + gap), y0 = pad + r * (ch + gap);
        ctx.save();
        roundedRectPath(ctx, x0, y0, cw, ch, 3);
        ctx.clip();
        ctx.fillStyle = '#E6E4DF';
        ctx.fillRect(x0, y0, cw, ch);
        ctx.fillStyle = '#1B1D21';
        const s = steps[c];
        if (r === 0) {
          for (let x = 0; x < cw; x += s * 2) ctx.fillRect(x0 + x, y0, s, ch);
        } else {
          for (let y = 0; y < ch; y += s) {
            for (let x = 0; x < cw; x += s) {
              if (((Math.floor(x / s) + Math.floor(y / s)) & 1) === 0) ctx.fillRect(x0 + x, y0 + y, s, s);
            }
          }
        }
        ctx.restore();
      }
    }
    return;
  }
  // 纯灰（影棚穹顶柔光缩略）
  const g = ctx.createRadialGradient(w * 0.5, h * 0.4, 2, w * 0.5, h * 0.45, w * 0.72);
  g.addColorStop(0, '#969696');
  g.addColorStop(0.55, '#6F6F6F');
  g.addColorStop(1, '#4F4F4F');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

const BGS = [
  { id: '画报', type: 'canvas', paint: paintEditorial },
  { id: '山海', type: 'canvas', paint: paintCoastal },
  { id: '流光', type: 'shader', frag: SILK_FRAG },
  { id: '测试卡', type: 'canvas', paint: paintTestCard },
  { id: '细纹', type: 'shader', frag: FINE_FRAG },
  { id: '纯灰', type: 'shader', frag: FLAT_FRAG },
];

const BG_ALIASES = {
  '极光壁纸': '画报',
  '光斑动画': '流光',
  '细纹测试': '细纹',
};

const canvas = document.getElementById('stage');
const toastEl = document.getElementById('toast');
const patternNote = document.getElementById('pattern-note');
const inspectorEl = document.getElementById('panel');
const showBtn = document.getElementById('showInspector');
const collapseBtn = document.getElementById('collapse');
const photoInput = document.getElementById('photoInput');
const photoLabel = document.getElementById('photoLabel');
const photoClear = document.getElementById('photoClear');
const statusText = document.getElementById('statusText');

const offscreen = document.createElement('canvas');
const offCtx = offscreen.getContext('2d', { alpha: false });

let lab = null;
let activeBg = BGS[0].id;
let customPhoto = null;
let customPhotoName = '';
let photoUploadId = 0;
let currentShaderFrag = null;
const bgCards = new Map();

function sceneSize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return [Math.max(1, Math.round(canvas.clientWidth * dpr)), Math.max(1, Math.round(canvas.clientHeight * dpr))];
}

function isDark() {
  return document.documentElement.dataset.appearance === 'dark';
}

function paintCanvasBackground() {
  const [w, h] = sceneSize();
  if (offscreen.width !== w) offscreen.width = w;
  if (offscreen.height !== h) offscreen.height = h;
  if (customPhoto) {
    const iw = customPhoto.naturalWidth, ih = customPhoto.naturalHeight;
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale, dh = ih * scale;
    offCtx.fillStyle = isDark() ? '#111318' : '#ECE9E2';
    offCtx.fillRect(0, 0, w, h);
    offCtx.drawImage(customPhoto, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else {
    const entry = BGS.find(b => b.id === activeBg);
    if (!entry || entry.type !== 'canvas') return;
    entry.paint(offCtx, w, h, isDark(), false);
  }
  lab?.setBackground(offscreen);
}

function ensureLab(frag) {
  if (lab && currentShaderFrag === frag) return;
  const savedParams = lab ? { ...lab.params } : null;
  const savedRects = lab ? lab.rects.map(r => ({ ...r })) : null;
  const savedNested = lab ? lab.nested : true;
  if (lab) lab.dispose();
  currentShaderFrag = frag;
  lab = createLiquidGlass(canvas, frag ? { background: frag, nested: savedNested } : { nested: savedNested });
  if (savedParams) {
    Object.assign(lab.params, savedParams);
    lab.rects.length = 0;
    lab.rects.push(...savedRects);
  }
  if (!document.hidden) lab.start({ onDemand: true });
}

function syncBgCards() {
  for (const [id, { btn }] of bgCards) {
    btn.setAttribute('aria-pressed', String(!customPhoto && id === activeBg));
  }
}

function refreshThumbs() {
  const dark = isDark();
  for (const [id, { thumb }] of bgCards) {
    if (id === '画报' || id === '山海' || id === '测试卡') paintThumb(thumb, id, dark);
  }
}

function setBg(name) {
  const resolved = BG_ALIASES[name] || name;
  const entry = BGS.find(b => b.id === resolved) || BGS[0];
  activeBg = entry.id;
  customPhoto = null;
  customPhotoName = '';
  photoInput.value = '';
  photoLabel.textContent = '导入本地图片…';
  photoClear.hidden = true;

  if (entry.type === 'shader') {
    ensureLab(entry.frag);
    lab.setBackground(null);
  } else {
    ensureLab(null);
    paintCanvasBackground();
  }
  patternNote.hidden = activeBg !== '细纹';
  syncBgCards();
  lab.invalidate();
}

const appearance = initAppearance(null, () => {
  refreshThumbs();
  if (lab && !customPhoto && BGS.find(b => b.id === activeBg)?.type === 'canvas') {
    paintCanvasBackground();
    lab.invalidate();
  }
});

setBg(BGS[0].id);

// 计算避开右侧检查器（或移动端底部抽屉）的视觉舞台中心
function safeStageRect() {
  const [w, h] = sceneSize();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const mobile = window.innerWidth <= 680;
  const open = !document.body.classList.contains('panel-hidden');
  const rightInset = !mobile && open ? 304 * dpr : 0;
  const bottomInset = mobile && open ? h * 0.52 : 0;
  return {
    w, h, dpr,
    cx: (w - rightInset) * 0.5,
    cy: bottomInset + (h - bottomInset) * 0.5,
    spanX: Math.max(240 * dpr, w - rightInset),
    spanY: Math.max(240 * dpr, h - bottomInset),
  };
}

function resetDefaultPanels() {
  const { cx, cy, spanX, spanY, dpr } = safeStageRect();
  const compact = window.innerWidth <= 680;
  const pw = Math.min(Math.round(330 * dpr), Math.round(spanX * (compact ? 0.56 : 0.34)));
  const ph = Math.min(Math.round(172 * dpr), Math.round(spanY * 0.30));
  const circle = Math.min(Math.round(166 * dpr), Math.round(Math.min(spanX, spanY) * (compact ? 0.34 : 0.27)));
  lab.rects.length = 0;
  // 让主玻璃自信跨过画报彩色版画右缘与大号衬线字，圆玻璃微叠右下展现嵌套折射
  const ox = compact ? 24 * dpr : 58 * dpr;
  const oy = compact ? 16 * dpr : 12 * dpr;
  lab.rects.push({ x: cx - ox, y: cy + oy, w: pw, h: ph });
  lab.rects.push({ x: cx + (compact ? 64 : 104) * dpr, y: cy - (compact ? 34 : 58) * dpr, w: circle, h: circle, radius: Math.round(circle / 2) });
}
resetDefaultPanels();

// ── 检查器顶部页签（光学 / 场景）──
const paneOptics = document.getElementById('pane-optics');
const paneStage = document.getElementById('pane-stage');
let appearanceSeg;
const inspTab = makeSeg(document.getElementById('inspTab'), tab => {
  const optics = tab === 'optics';
  paneOptics.hidden = !optics;
  paneStage.hidden = optics;
  if (!optics) requestAnimationFrame(() => appearanceSeg?.place());
});

// ── 光学参数滑块（macOS 紧凑行 + 玻色双极中点 + 双击名称重置）──
const DEFAULTS = { ...lab.params };
const SLIDERS = [
  ['blur', '磨砂', 0, 16, 0.5, ' px'],
  ['tint', '玻色', -1, 1, 0.05, '', 0],
  ['dist', '采样距离', 0, 120, 1, ' px'],
  ['bevel', '边缘环宽', 4, 100, 1, ' px'],
  ['fold', '倒像陡度', 1, 4, 0.05, ''],
  ['bend', '软弯倍率', 1, 6, 0.1, '×'],
  ['disp', '色散', 0, 4, 0.05, ''],
  ['radius', '圆角', 0, 120, 1, ' px'],
];

const slidersEl = document.getElementById('sliders');
const sliderCtrls = new Map();

function formatOptic(key, val, unit) {
  if (key === 'tint') {
    if (Math.abs(val) < 1e-6) return '0 透明';
    return (val > 0 ? '+' : '−') + Math.abs(val) + (val > 0 ? ' 浅' : ' 深');
  }
  return String(val) + unit;
}

for (const [key, label, min, max, step, unit, center] of SLIDERS) {
  const row = document.createElement('div');
  row.className = 'param-row';
  const top = document.createElement('div');
  top.className = 'param-top';
  const name = document.createElement('span');
  name.className = 'param-name';
  name.textContent = label;
  name.title = '双击恢复默认';
  const valEl = document.createElement('span');
  valEl.className = 'param-val';
  top.append(name, valEl);
  const track = document.createElement('div');
  row.append(top, track);
  slidersEl.appendChild(row);

  function applyVal(v) {
    lab.params[key] = v;
    valEl.textContent = formatOptic(key, v, unit);
    name.classList.toggle('modified', Math.abs(v - DEFAULTS[key]) > 1e-6);
    syncPresets();
    lab.invalidate();
  }

  const ctrl = makeSlider(track, {
    min, max, step, value: lab.params[key], label, center,
    onInput: applyVal,
  });
  name.addEventListener('dblclick', () => {
    ctrl.set(DEFAULTS[key]);
    applyVal(DEFAULTS[key]);
  });
  valEl.textContent = formatOptic(key, lab.params[key], unit);
  sliderCtrls.set(key, { ctrl, valEl, name, unit });
}

function syncSliders() {
  for (const [key, { ctrl, valEl, name, unit }] of sliderCtrls) {
    const v = lab.params[key];
    ctrl.set(v);
    valEl.textContent = formatOptic(key, v, unit);
    name.classList.toggle('modified', Math.abs(v - DEFAULTS[key]) > 1e-6);
  }
}

// ── 材质预设样块（3×2 微缩玻璃质感）──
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
  btn.className = 'swatch';
  btn.dataset.preset = name;
  btn.innerHTML = `<i class="swatch-chip" aria-hidden="true"></i><span>${name}</span>`;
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

// ── 渲染选项（干净单行 macOS 开关）──
const togglesEl = document.getElementById('toggles');
const toggleDefs = [
  ['嵌套折射', () => lab.nested, v => { lab.nested = v; }],
  ['环境投影', () => !!lab.params.envProj, v => { lab.params.envProj = v ? 1 : 0; syncPresets(); lab.invalidate(); }],
  ['对折光带', () => !!lab.params.rim, v => { lab.params.rim = v ? 2 : 0; syncPresets(); lab.invalidate(); }],
];
const switchCtrls = [];
for (const [title, getter, setter] of toggleDefs) {
  const row = document.createElement('div');
  row.className = 'toggle-row';
  const label = document.createElement('span');
  label.textContent = title;
  const btn = document.createElement('button');
  btn.setAttribute('aria-label', title);
  const sw = makeSwitch(btn, getter(), setter);
  row.append(label, btn);
  togglesEl.appendChild(row);
  switchCtrls.push([sw, getter]);
}
function syncToggles() {
  for (const [sw, getter] of switchCtrls) sw.set(getter());
}

// ── 场景页签：视觉背景画廊（2×3 缩略图）──
const bgGrid = document.getElementById('bgGrid');
for (const bg of BGS) {
  const btn = document.createElement('button');
  btn.className = 'bg-card';
  const thumb = document.createElement('canvas');
  thumb.className = 'bg-thumb';
  thumb.width = 160;
  thumb.height = 100;
  paintThumb(thumb, bg.id, isDark());
  const caption = document.createElement('span');
  caption.textContent = bg.id;
  btn.append(thumb, caption);
  btn.addEventListener('click', () => setBg(bg.id));
  bgGrid.appendChild(btn);
  bgCards.set(bg.id, { btn, thumb });
}
syncBgCards();

// ── 本地图片导入与全局拖放 ──
async function usePhotoFile(file) {
  if (!file) return;
  const token = ++photoUploadId;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) throw new Error('empty');
    if (token !== photoUploadId) return;
    customPhoto = img;
    customPhotoName = file.name;
    ensureLab(null);
    paintCanvasBackground();
    patternNote.hidden = true;
    photoLabel.textContent = file.name;
    photoClear.hidden = false;
    syncBgCards();
    lab.invalidate();
    showToast(toastEl, '已替换为本地背景：' + file.name);
  } catch {
    if (token === photoUploadId) showToast(toastEl, '无法读取这张图片');
  } finally {
    URL.revokeObjectURL(url);
  }
}

photoInput.addEventListener('change', () => usePhotoFile(photoInput.files[0]));
photoClear.addEventListener('click', () => {
  photoUploadId++;
  setBg(activeBg);
  showToast(toastEl, '已恢复预设背景');
});

let dragDepth = 0;
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('file-dragover');
});
window.addEventListener('dragover', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  if (dragDepth > 0 && --dragDepth === 0) document.body.classList.remove('file-dragover');
});
window.addEventListener('drop', e => {
  dragDepth = 0;
  document.body.classList.remove('file-dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    e.preventDefault();
    usePhotoFile(file);
  }
});

// ── 场景页签：面板排布操作（2×2 单色操作块）──
const panelActionsEl = document.getElementById('panelActions');
function addRect(extra) {
  const { cx, cy, spanX, spanY, dpr } = safeStageRect();
  const x = cx + (Math.random() - 0.5) * spanX * 0.34;
  const y = cy + (Math.random() - 0.5) * spanY * 0.34;
  lab.rects.push({ x, y, w: Math.round(280 * dpr), h: Math.round(148 * dpr), ...extra });
}
const panelActionDefs = [
  ['i-rect', '方玻璃', () => addRect({})],
  ['i-circle', '圆玻璃', () => {
    const { dpr } = safeStageRect();
    const d = Math.round(168 * dpr);
    addRect({ w: d, h: d, radius: Math.round(d / 2) });
  }],
  ['i-layers', '双组叠放', () => {
    const { cx, cy, spanX, spanY, dpr } = safeStageRect();
    const pw = Math.min(Math.round(220 * dpr), spanX * 0.28), ph = Math.min(Math.round(138 * dpr), spanY * 0.26);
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
  ['i-reset', '恢复默认', () => resetDefaultPanels()],
];
for (const [iconId, label, fn] of panelActionDefs) {
  const btn = document.createElement('button');
  btn.className = 'act-tile';
  btn.innerHTML = `<svg class="i"><use href="#${iconId}"/></svg><span>${label}</span>`;
  btn.addEventListener('click', () => {
    fn();
    lab.invalidate();
    updateStatus();
  });
  panelActionsEl.appendChild(btn);
}

// ── 场景页签：界面外观分段（浅色 / 深色 / 自动）──
const apSegEl = document.getElementById('appearanceSeg');
for (const btn of apSegEl.querySelectorAll('button')) {
  btn.setAttribute('aria-selected', String(btn.dataset.v === appearance.mode));
}
appearanceSeg = makeSeg(apSegEl, mode => appearance.set(mode));

// ── 复制参数与场景分享 ──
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
  if (url.pathname.endsWith('/demo.html')) url.searchParams.set('view', 'sandbox');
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
    const mappedBg = BG_ALIASES[data.bg] || data.bg;
    const bg = BGS.find(b => b.id === mappedBg);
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
    setBg(bg.id);
    lab.nested = data.nested;
    Object.assign(lab.params, DEFAULTS, params);
    lab.rects.length = 0;
    for (const rect of rects) lab.rects.push(rect);
    syncSliders();
    syncToggles();
    syncPresets();
    lab.invalidate();
    updateStatus();
  } catch {
    showToast(toastEl, '场景链接无效');
  }
}
restoreScene();
window.addEventListener('hashchange', restoreScene);

// ── 窗口尺寸与 DPR 变化时等比保持面板中心并重绘 Canvas 背景 ──
let previousSize = sceneSize();
function resizeScene() {
  const [w, h] = sceneSize();
  const [oldW, oldH] = previousSize;
  if (!w || !h || (w === oldW && h === oldH)) return;
  previousSize = [w, h];
  if (oldW && oldH) {
    for (const rect of lab.rects) { rect.x *= w / oldW; rect.y *= h / oldH; }
  }
  if (customPhoto || BGS.find(b => b.id === activeBg)?.type === 'canvas') {
    paintCanvasBackground();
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

// ── 检查器展开 / 收起 ──
function setPanelOpen(open) {
  document.body.classList.toggle('panel-hidden', !open);
  inspectorEl.setAttribute('aria-hidden', String(!open));
  showBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    requestAnimationFrame(() => {
      inspTab.place();
      if (!paneStage.hidden) appearanceSeg.place();
    });
  }
}
setPanelOpen(true);
showBtn.addEventListener('click', () => setPanelOpen(true));
collapseBtn.addEventListener('click', () => { setPanelOpen(false); showBtn.focus(); });

// ── 键盘快捷键：按住 Space 临时隐藏玻璃对照原图，按 I 切换检查器 ──
let stashedRects = null;
function restoreStashed() {
  if (!stashedRects) return;
  lab.rects.push(...stashedRects);
  stashedRects = null;
  lab.invalidate();
}
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'Space' && tag !== 'BUTTON' && document.activeElement?.getAttribute('role') !== 'slider') {
    e.preventDefault();
    if (!stashedRects && lab.rects.length) {
      stashedRects = lab.rects.splice(0, lab.rects.length);
      lab.invalidate();
    }
  } else if (e.key === 'i' || e.key === 'I') {
    setPanelOpen(document.body.classList.contains('panel-hidden'));
  }
});
window.addEventListener('keyup', e => { if (e.code === 'Space') restoreStashed(); });
window.addEventListener('blur', restoreStashed);

// ── 拖拽移动玻璃面板 ──
let dragging = null;
canvas.addEventListener('pointerdown', e => {
  if (dragging || e.button !== 0 || stashedRects) return;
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

// ── 底栏低调帧率与面板数状态 ──
function updateStatus() {
  const count = (stashedRects ?? lab.rects).length;
  const live = lab.fps > 0;
  const label = (live ? Math.round(lab.fps) + ' fps' : '按需') + ' · ' + count + ' 块';
  if (statusText.textContent !== label) statusText.textContent = label;
}
updateStatus();
setInterval(updateStatus, 500);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) lab.stop();
  else lab.start({ onDemand: true });
});
