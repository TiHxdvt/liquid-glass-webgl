// liquid-glass-webgl — WebGL2 液态玻璃
// SPDX-License-Identifier: MIT
//
// 圆角矩形的有符号距离决定轮廓和对折深度。屏幕空间采样映射在边缘形成倒像，
// RGB 三通道的位移差产生色散。全分辨率分离高斯控制磨砂，RGSS 根据映射斜率覆盖采样足迹。

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const GLASS_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uBg;
uniform vec4 uBgRect;      // 背景纹理覆盖的画布区域，单位为设备像素
uniform float uBgLod;      // 一个画布像素对应的背景 mip 级别
uniform vec4 uRect;        // 中心 xy + 半宽高（设备像素）
uniform float uRadius;
uniform float uBevel;      // 边缘环宽 px（折叠位移场的作用范围）
uniform float uDist;       // 采样距离 px：边缘最大位移——玻璃拖入色块时「异色被拉进来」的那段距离
uniform float uFold;       // 倒像陡度：位移衰减幂次，>1 时场内出现对折点（倒像）
uniform vec4 uFoldShape;   // 折线深度、极小采样深度、外臂半轴、内臂弯曲长度
uniform float uInnerScale; // 软弯倍率的倒数
uniform float uDisp;       // 色散
uniform float uRim;        // 边缘反光强度
uniform float uTint;       // 玻色：0=纯透明，+1=浅色模式透过率，−1=深色模式透过率（绝对值=强度）
uniform float uEnvProj;    // 环境投影（0/1）：快靠近的元素投影到玻璃上，默认关
uniform float uPremult;    // 合成模式：1=预乘混合（单目标叠画多块玻璃），0=不透明写（逐层合成）
uniform vec4 uSoftRect;    // 磨砂纹理在绘制缓冲中的原点和尺寸
uniform sampler2D uSoft;   // 预模糊纹（分离高斯，见 BLUR_FRAG）——磨砂的唯一采样源

out vec4 outColor;

const float R0 = 0.04;     // ((η−1)/(η+1))² 正入射反射率

// 旋转网格超采样（RGSS）4 点：像素足迹的覆盖率采样位置（±0.375/±0.125）
const vec2 RGSS[4] = vec2[4](
  vec2(-0.125, -0.375), vec2(0.375, -0.125),
  vec2(-0.375, 0.125), vec2(0.125, 0.375));

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}

// 直边和圆弧使用解析法线；在中轴、切点和小半径处保留 1.2px 中心差分的过渡。
vec2 rectNormal(vec2 p, vec2 b, float r) {
  const float e = 0.6;
  vec2 q = abs(p) - b + r;
  vec2 n;
  if (q.y < -e && q.x > q.y + 2.0 * e && abs(p.x) > e) {
    n = vec2(sign(p.x), 0.0);
  } else if (q.x < -e && q.y > q.x + 2.0 * e && abs(p.y) > e) {
    n = vec2(0.0, sign(p.y));
  } else if (min(q.x, q.y) > e && dot(q, q) > 64.0 && min(abs(p.x), abs(p.y)) > e) {
    n = normalize(q) * sign(p);
  } else {
    n = vec2(
      sdRoundRect(p + vec2(e, 0), b, r) - sdRoundRect(p - vec2(e, 0), b, r),
      sdRoundRect(p + vec2(0, e), b, r) - sdRoundRect(p - vec2(0, e), b, r)) / (2.0 * e);
  }
  return normalize(n + vec2(1e-6 / (2.0 * e)));
}

vec3 sampleSoft(vec2 pixel) {
  return textureLod(uSoft, (pixel - uSoftRect.xy) / uSoftRect.zw, 0.0).rgb;
}

// 显式 LOD 避免 scissor 边界导数导致红黑接缝。轮廓和反光共用画布坐标。
vec3 sampleBackdrop(vec2 pixel, float bias) {
  return textureLod(uBg, (pixel - uBgRect.xy) / uBgRect.zw, uBgLod + bias).rgb;
}

// 彩度向亮度两侧不对称扩张——玻色两模式共用的第二步骨架（系数是各自
// 透过率表的响应，见下方标定表）
vec3 chromaExpand(vec3 c, float hi, float lo) {
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 dev = c - vec3(lum);
  return vec3(lum) + dev * mix(vec3(lo), vec3(hi), step(0.0, dev));
}

// 返回沿法线的采样位移和采样深度对显示深度的导数。磨砂不改变折点。
vec2 foldMap(float depth) {
  if (uDist == 0.0) return vec2(0.0, 1.0);
  float d0 = uFoldShape.x;
  float sMin = uFoldShape.y;
  if (d0 > 0.0 && depth < d0) {
    // 外臂是四分之一椭圆。端点的有限斜率限定 RGSS 的采样足迹。
    float span = uFoldShape.z;
    float du = max(d0, 1e-3);
    float u = clamp((d0 - depth) / du, 0.0, 1.0);
    float arc = sqrt(1.0 - min(u * u, 0.999));
    return vec2(sMin + span * (1.0 - arc) - depth, -span * u / (du * arc));
  }

  // w²/(w+ε) 使位移和斜率在环的内边界平滑衔接平面。
  float bevel = max(uBevel, 1.0);
  float w = 1.0 - clamp(depth / bevel, 0.0, 1.0);
  const float eps = 0.004;
  float wr = w * w / (w + eps);
  float shift = uDist * pow(wr, uFold);
  float wrSlope = w * (w + 2.0 * eps) / ((w + eps) * (w + eps));
  float slope = 1.0 - uDist * uFold * pow(max(wr, 1e-5), uFold - 1.0) * wrSlope / bevel;
  if (d0 == 0.0) return vec2(shift, slope);

  // 内臂在折点处缩放曲率，远离折点时恢复原始映射。
  float scale = uInnerScale;
  float x = depth + shift - sMin;
  float u = x / uFoldShape.w;
  float th = tanh(u);
  float mapped = sMin + x * (scale + (1.0 - scale) * th);
  float derivative = scale + (1.0 - scale) * (th + u * (1.0 - th * th));
  return vec2(mapped - depth, slope * derivative);
}

vec3 refractColor(vec2 frag, vec2 inward, float shift, float sPrime) {
  // 沿同一法向分离 RGB 采样点，蓝通道的位移最大。
  float disp = uDisp * 0.02;
  vec2 spR = frag + inward * shift * (1.0 - disp);
  vec2 spG = frag + inward * shift;
  vec2 spB = frag + inward * shift * (1.0 + disp);

  // 玻璃下磨砂：σ=blur px 的预模糊纹（分离高斯，见 BLUR_FRAG），均匀作用于
  // 折射后的画面（散射无方向性），全程线性、无档位切换。不做放大区锐化
  // 补偿：放大导致的模糊是成像物理（对折线附近应更模糊），补偿会使该区域
  // 保留过强局部对比。
  // 位移重采样锯齿的成因是相邻像素源侧采样点相隔 |s′| px，属欠采样。
  // 对策是按采样足迹做覆盖率超采样而非以模糊近似抗锯齿：每个像素的足迹
  //（源侧被 |s′| 拉伸的矩形）用 RGSS 4 点旋转网格取样，等价盒式超采样，
  // 曲线边缘无阶梯。|s′−1| 较小的平坦区退化为单次采样。
  float fp = clamp(sPrime, -6.0, 6.0);   // 足迹拉伸（极值钳幅，外缘交轮廓光管）
  bool split = uDisp >= 0.001 && shift != 0.0;           // 色散开=三通道分采样；关=同点一次取样
  vec3 col;
  if (abs(fp - 1.0) > 0.2) {
    col = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 d = RGSS[i];
      // 显示偏移 d → 源侧偏移：切向 1:1，法向按 s′ 拉伸（足迹形状）
      vec2 off = d + inward * ((fp - 1.0) * dot(d, inward));
      col += split
        ? vec3(sampleSoft(spR + off).r,
               sampleSoft(spG + off).g,
               sampleSoft(spB + off).b)
        : sampleSoft(spG + off);
    }
    col *= 0.25;
  } else {
    col = split
      ? vec3(sampleSoft(spR).r,
             sampleSoft(spG).g,
             sampleSoft(spB).b)
      : sampleSoft(spG);
  }
  return col;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 rel = frag - uRect.xy;
  float rad = min(uRadius, min(uRect.z, uRect.w) - 1.0);
  float sd = sdRoundRect(rel, uRect.zw, rad);

  // ±0.5 设备像素形成轮廓覆盖带；体外提前退出以避免轮廓指数溢出。
  const float fth = 0.5;
  if (sd > fth) {
    // 预乘模式：底上已有画面（下层玻璃/背景），体外无增量可加
    outColor = uPremult > 0.5 ? vec4(0.0) : vec4(sampleBackdrop(frag, 0.0), 1.0);
    return;
  }

  float depth = -sd;
  vec2 mapping = foldMap(depth);
  float sPrime = mapping.y;
  bool warped = mapping.x != 0.0 || abs(sPrime - 1.0) > 0.2;
  vec2 n2d = vec2(0.0);
  if (warped || (uRim != 0.0 && uEnvProj != 0.0)) {
    // 加宽方向场的圆角以平滑中轴，折点深度仍取真实轮廓的 SDF。
    float radDir = min(rad + uBevel, min(uRect.z, uRect.w) - 0.5);
    n2d = rectNormal(rel, uRect.zw, radDir);
  }
  vec3 col = warped ? refractColor(frag, -n2d, mapping.x, sPrime) : sampleSoft(frag);

  // 玻色透过率（玻璃自色）。uTint：0 纯透明，+1 浅色模式，−1 深色模式；绝对值是强度。
  // 浅色（标定表）：白 254→228、黑 0→38、红(242,51,61)→(255,33,45)、
  //   绿(49,229,115)→(0,227,80)。两步：①灰阶响应 0.748·c+38/255（压高提低）；
  //   ②彩度向亮度两侧不对称扩张——亮侧 ×1.36、暗侧 ×2.09（彩底更鲜、暗通道下沉）。
  // 深色灰阶由黑、中灰和白确定；以主通道领先次大通道的差值校正红绿样本。
  // 等通道灰色的色差权重为零，浅色模式沿用独立的透过率标定。
  vec3 tinted;
  if (uTint < 0.0) {
    vec3 grayCurve = vec3(0.047) + pow(max(col, vec3(0.0)), vec3(0.8)) * 0.643;
    tinted = chromaExpand(grayCurve, 1.8, 2.25);
    float red = max(col.r - max(col.g, col.b), 0.0);
    float green = max(col.g - max(col.r, col.b), 0.0);
    tinted += red * vec3(0.0620, -0.0131, 0.0500) + green * vec3(0.0, -0.1031, -0.0874);
  } else {
    tinted = chromaExpand(col * 0.748 + vec3(38.0 / 255.0), 1.36, 2.09);
  }
  col = mix(col, tinted, clamp(abs(uTint), 0.0, 1.0));

  if (uRim != 0.0) {
    vec3 sheen = vec3(0.25);
    if (uEnvProj != 0.0) {
      sheen += sampleBackdrop(frag + n2d * (uBevel + 12.0), 1.5) * uEnvProj;
    }
    float win = exp(-2.0 * max(depth, 0.0) / 11.0);
    float rimLine = exp(-max(depth, 0.0) / 1.6);
    float slope = abs(sPrime);
    float fres = R0 + (1.0 - R0) * pow(1.0 - 1.0 / sqrt(1.0 + slope * slope), 5.0);
    col += sheen * (fres * uRim * 0.85) * win;
    col += mix(sheen, vec3(1.0), 0.5) * rimLine * uRim * 0.5 * win;
    col += sheen * exp(-abs(sPrime) * 14.0) * uRim * 0.4;
  }

  // 方向性轮廓使用真实半径；折射的加宽半径会改变角部亮边的方向。
  vec2 nRim = rectNormal(rel, uRect.zw, rad);
  float maskB = atan(abs(nRim.x), abs(nRim.y)) / 1.5708;
  float maskW = 1.0 - maskB;
  float edgeLift = exp(-max(depth, 0.0) / 1.0);
  col += (1.0 - col) * edgeLift * maskW * 0.85;      // 白缘
  col *= 1.0 - edgeLift * maskB * 0.40;              // 黑缘

  float aa = 1.0 - smoothstep(-fth, fth, sd);
  if (uPremult > 0.5) {
    // 预乘 over：玻璃体不透明（aa→1 时 alpha=1），轮廓过渡带按覆盖度渐变
    outColor = vec4(col * aa, aa);
  } else if (aa < 1.0) {
    outColor = vec4(mix(sampleBackdrop(frag, 0.0), col, aa), 1.0);
  } else {
    outColor = vec4(col, 1.0);
  }
}`;

// 原生网格上的卷积用一次线性查找合并相邻纹素的权重。
const MAX_KERNEL_SIGMA = 16;
const MAX_KERNEL_TAPS = Math.ceil(3 * MAX_KERNEL_SIGMA);
const BLUR_FRAG = `#version 300 es
precision highp float;
uniform highp sampler2D uBg;
uniform vec2 uRes;
uniform vec2 uOffset;
uniform vec2 uMaxUV;     // 临时纹理可比已写入的区域大
uniform vec2 uStep;      // 当前轴的采样步长，单位为画布像素
uniform float uLod;
uniform float uCenter;
uniform int uTapCount;
uniform vec2 uTaps[${MAX_KERNEL_TAPS}]; // 正半轴位置、归一化权重
out vec4 outColor;
void main() {
  vec2 pixel = gl_FragCoord.xy + uOffset;
  vec3 color = textureLod(uBg, min(pixel / uRes, uMaxUV), uLod).rgb * uCenter;
  for (int i = 0; i < uTapCount; i++) {
    vec2 tap = uTaps[i];
    vec2 d = uStep * tap.x;
    color += tap.y * (textureLod(uBg, min((pixel + d) / uRes, uMaxUV), uLod).rgb
                    + textureLod(uBg, min((pixel - d) / uRes, uMaxUV), uLod).rgb);
  }
  outColor = vec4(color, 1.0);
}`;

function kernelStep(sigma) {
  let step = 2 ** Math.max(0, Math.ceil(Math.log2(sigma / MAX_KERNEL_SIGMA)));
  while (sigma / step > MAX_KERNEL_SIGMA) step *= 2;
  return step;
}

// 在每个区间对线性重建的信号做两点 Gauss–Legendre 积分，支持域在 ±3σ 截断。
function gaussianKernel(sigma) {
  const step = kernelStep(sigma);
  const width = sigma / step;
  const radius = Math.ceil(3 * width);
  const weights = new Float64Array(radius + 1);
  const delta = Math.sqrt(1 / 12);
  const nodes = [0.5 - delta, 0.5 + delta];
  let halfMass = 0;
  for (let k = 0; k < radius; k++) {
    const span = Math.min(1, 3 * width - k);
    for (const node of nodes) {
      const t = span * node;
      const mass = span * Math.exp(-0.5 * ((k + t) / width) ** 2);
      weights[k] += mass * (1 - t);
      weights[k + 1] += mass * t;
      halfMass += mass;
    }
  }
  // 步长大于一时，两点之间隔有其他纹素，硬件线性插值无法合并这对权重。
  const group = step === 1 ? 2 : 1;
  const taps = new Float32Array(2 * Math.ceil(radius / group));
  for (let i = 0; i < taps.length; i += 2) {
    const k = 1 + i / 2 * group;
    const second = group === 2 ? (weights[k + 1] ?? 0) : 0;
    const sum = weights[k] + second;
    // 固定子纹素相位，同一像素在不同尺寸的临时纹理中使用相同的插值位置。
    taps[i] = k + Math.round(256 * second / sum) / 256;
    taps[i + 1] = sum / (2 * halfMass);
  }
  return { sigma, step, center: weights[0] / halfMass, taps };
}

// 铺底拷贝：把源纹理原样铺进目标（每像素一次采样）。玻璃 pass 只画包围盒，
// 目标的其余部分由这一趟负责——玻璃着色器不处理无关像素。
const BLIT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform vec2 uRes;
out vec4 outColor;
void main() {
  outColor = textureLod(uBg, gl_FragCoord.xy / uRes, 0.0);
}`;

// 将外部源重采样到画布网格。共同缩小的级别由 mip 提供，剩余缩小量沿长轴积分。
const RESAMPLE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform vec2 uOrigin;  // 工作纹理左下角在画布中的位置
uniform vec2 uStep;
uniform float uLod;
uniform int uCount;
out vec4 outColor;
void main() {
  vec2 uv = (gl_FragCoord.xy + uOrigin) / uRes;
  if (uCount == 1) {
    outColor = vec4(textureLod(uBg, uv, uLod).rgb, 1.0);
    return;
  }
  vec2 start = uv - 0.5 * float(uCount - 1) * uStep;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < uCount; i++) {
    sum += textureLod(uBg, start + float(i) * uStep, uLod).rgb;
  }
  outColor = vec4(sum / float(uCount), 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('shader 编译失败: ' + log);
  }
  return sh;
}

function program(gl, fragSrc) {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  let fs, handle;
  try {
    fs = compile(gl, gl.FRAGMENT_SHADER, fragSrc);
    handle = gl.createProgram();
    gl.attachShader(handle, vs);
    gl.attachShader(handle, fs);
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
    const uniforms = {};
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(handle, i);
      uniforms[name] = gl.getUniformLocation(handle, name);
    }
    return { handle, uniforms };
  } catch (err) {
    if (handle) gl.deleteProgram(handle);
    throw err;
  } finally {
    gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
  }
}

const DEFAULTS = {
  radius: 55, bevel: 25, dist: 50, fold: 2.6, bend: 3,
  blur: 1, tint: 1, disp: 0.5, rim: 0, envProj: 0,
};
/** @typedef {typeof DEFAULTS} GlassParams */
/** @typedef {{ x: number, y: number, w: number, h: number } & Partial<GlassParams>} GlassRect */
/** @typedef {{ background?: string, transparent?: boolean, nested?: boolean }} GlassOptions */
/** @typedef {{ preflipped?: boolean, version?: number | string }} BackgroundOptions */

const OPTICS = Object.keys(DEFAULTS);
const GEOMETRY = ['x', 'y', 'w', 'h'];
const DRAG_MARGIN = 16;

function foldShape(p) {
  const bevel = Math.max(p.bevel, 1);
  const fold = Math.max(p.fold, 1);
  const exponent = Math.max(fold - 1, 0.001);
  const ratio = Math.min(1, bevel / Math.max(p.dist * fold, 0.001));
  const t0 = 1 - Math.pow(ratio, 1 / exponent);
  const depth = t0 * bevel;
  // 折点刚出现时连续引入内臂曲率，避免从单调映射切入倒像时跳变。
  const strength = Math.max(0, Math.min(1, p.dist * fold / bevel - 1));
  const k = 1 + (Math.min(10, Math.max(1, p.bend)) - 1) * strength;
  const min = depth + p.dist * Math.pow(1 - t0, fold);
  return { depth, min, span: Math.max(p.dist - min, 0.5),
    length: Math.max(bevel * (1 - t0) * k / exponent, 0.5), scale: 1 / k };
}

function deflection(p) {
  return Math.abs(p.dist) * (1 + Math.abs(p.disp) * 0.02);
}

function frostSampleReach(p) {
  return deflection(p) + 6;  // 包含 RGSS 足迹和线性过滤边界，单位为画布像素。
}

function dependReach(p) {
  const frost = deflection(p) + 5 * Math.max(p.blur, 0.5) + 8;
  return p.rim && p.envProj ? Math.max(frost, Math.abs(p.bevel) + 20) : frost;
}

function samples(reader, writer) {
  return Math.abs(reader.x - writer.x) < (reader.w + writer.w) / 2 + reader.reach
    && Math.abs(reader.y - writer.y) < (reader.h + writer.h) / 2 + reader.reach;
}

function sourceSize(src) {
  // image/video 的元素布局尺寸可以与上传的原始图像尺寸不同。
  return [src.videoWidth ?? src.naturalWidth ?? src.displayWidth ?? src.width,
    src.videoHeight ?? src.naturalHeight ?? src.displayHeight ?? src.height];
}

/**
 * @typedef {{
 *   readonly params: GlassParams,
 *   readonly rects: GlassRect[],
 *   readonly rect: GlassRect | undefined,
 *   readonly fps: number,
 *   nested: boolean,
 *   setBackground(source: TexImageSource | null, options?: BackgroundOptions): void,
 *   invalidate(): void,
 *   render(now?: number, width?: number, height?: number): void,
 *   start(options?: { onDemand?: boolean }): void,
 *   stop(): void,
 *   dispose(): void
 * }} LiquidGlass
 */

/**
 * 创建 WebGL2 液态玻璃。坐标和磨砂标准差均使用设备像素，原点位于画布左下。
 * @param {HTMLCanvasElement} canvas
 * @param {GlassOptions} [opts]
 * @returns {LiquidGlass}
 */
export function createLiquidGlass(canvas, opts = {}) {
  const { transparent = false, background } = opts;
  // discard 可能保留上一帧的像素，宏拼接也可能生成该关键字。
  const retainsHistory = !!background && /\bdiscard\b|##/.test(background.replace(/\\\r?\n/g, ''));
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: !!transparent, depth: false });
  if (!gl) throw new Error('需要 WebGL2');
  if (gl.getContextAttributes()?.alpha !== !!transparent) {
    throw new Error('transparent 必须与画布已有 WebGL 上下文的 alpha 属性一致');
  }
  const params = { ...DEFAULTS };
  /** @type {GlassRect[]} */
  const rects = [{ x: 0, y: 0, w: 360, h: 160 }];
  const panels = [];
  const programs = {};
  const layers = [];
  const softCache = new Map();
  let cachePixels = 0;
  let vao, bg, scratch, alignedBg;
  let layout;
  let external = null;
  let flipCanvas = null;
  let nested = !!opts.nested;
  let serial = 0;
  let width = 0, height = 0;
  let placed = false, bgDirty = true, dirty = true;
  let lost = false, disposed = false;
  let running = false, onDemand = false, raf = null;
  let frames = 0, fps = 0, fpsStart = performance.now(), lastDraw = -Infinity;
  let cssWidth, cssHeight;

  function target() {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w: 0, h: 0 };
  }

  // 修改基级尺寸后，旧的 mip 层不再构成完整纹理。新链在首次采样时生成。
  function setSize(t, w, h) {
    if (t.mipRevision !== undefined) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      t.mipRevision = undefined;
    }
    t.w = w;
    t.h = h;
  }

  function allocate(t, w, h) {
    if (t.w === w && t.h === h) return;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    setSize(t, w, h);
  }

  function release(t) {
    if (t && !lost) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
  }

  function releaseLayers() {
    for (const layer of layers) release(layer);
    layers.length = 0;
  }

  function clearBuffers() {
    releaseLayers();
    layout = null;
    for (const t of softCache.values()) release(t);
    softCache.clear();
    cachePixels = 0;
    release(scratch);
    scratch = null;
    release(alignedBg);
    alignedBg = null;
  }

  function releaseGPU() {
    clearBuffers();
    release(bg);
    bg = null;
    for (const key of Object.keys(programs)) {
      if (!lost) gl.deleteProgram(programs[key].handle);
      delete programs[key];
    }
    if (vao && !lost) gl.deleteVertexArray(vao);
    vao = null;
  }

  function initGPU() {
    try {
      if (background) programs.bg = program(gl, background);
      programs.blit = program(gl, BLIT_FRAG);
      programs.glass = program(gl, GLASS_FRAG);
      programs.blur = program(gl, BLUR_FRAG);
      vao = gl.createVertexArray();
      bg = target();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } catch (err) {
      releaseGPU();
      throw err;
    }
  }
  initGPU();

  function queueFrame() {
    if (running && !lost && !disposed && raf === null) raf = requestAnimationFrame(frame);
  }

  function invalidate() {
    dirty = true;
    queueFrame();
  }

  function resize(targetW, targetH) {
    let w, h;
    if (targetW > 0 && targetH > 0) {
      w = Math.round(targetW);
      h = Math.round(targetH);
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.round((cssWidth ?? canvas.clientWidth) * dpr);
      h = Math.round((cssHeight ?? canvas.clientHeight) * dpr);
    }
    if (w <= 0 || h <= 0) return false;
    if (w === width && h === height && canvas.width === w && canvas.height === h) return true;
    width = w;
    height = h;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    clearBuffers();
    bgDirty = dirty = true;
    if (!placed) {
      placed = true;
      for (const r of rects) {
        if (!r.x && !r.y) { r.x = w / 2; r.y = h / 2; }
      }
    }
    return true;
  }

  function upload(src, preflipped) {
    const [w, h] = sourceSize(src);
    if (!(w > 0 && h > 0)) throw new Error('背景图像尚无可上传的像素');
    // UNPACK_FLIP_Y_WEBGL 对 ImageBitmap 无效，借助 2D 画布保留默认翻转语义。
    if (!preflipped && typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) {
      flipCanvas ??= document.createElement('canvas');
      if (flipCanvas.width !== w) flipCanvas.width = w;
      if (flipCanvas.height !== h) flipCanvas.height = h;
      const ctx = flipCanvas.getContext('2d');
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(src, 0, 0);
      src = flipCanvas;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bg.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !preflipped);
    try {
      if (w === bg.w && h === bg.h) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
        setSize(bg, w, h);
      }
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }
    bg.contentRevision = ++serial;
    return src;
  }

  function setBackground(src, options) {
    if (disposed) return;
    const { preflipped = false, version } = options ?? {};
    if (!src) {
      external = null;
      bgDirty = true;
    } else {
      const [w, h] = sourceSize(src);
      if (!(w > 0 && h > 0) || ('videoWidth' in src && src.readyState < 2)) return;
      if (version !== undefined && external?.src === src && external.version === version
          && external.preflipped === preflipped && external.w === w && external.h === h) return;
      const replay = lost ? src : upload(src, preflipped);
      external = { src, preflipped, version, w, h, replay };
    }
    if (alignedBg && (!external || !needsResampling(bg))) {
      release(alignedBg);
      alignedBg = null;
    }
    invalidate();
  }

  function bindTarget(fbo, srcTex) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
  }

  function drawRegion(x = 0, y = 0, w = width, h = height) {
    gl.viewport(x, y, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawPatches(area, originX = 0, originY = 0) {
    if (!area.patches) {
      drawRegion(area.x - originX, area.y - originY, area.w, area.h);
      return;
    }
    for (const patch of area.patches) {
      drawRegion(patch.x - originX, patch.y - originY, patch.w, patch.h);
    }
  }

  function drawBackground(now, dst) {
    if (dst) allocate(dst, width, height);
    bindTarget(dst?.fbo ?? null, null);
    if (programs.bg) {
      const { handle, uniforms } = programs.bg;
      gl.useProgram(handle);
      if (uniforms.uRes) gl.uniform2f(uniforms.uRes, width, height);
      if (uniforms.uTime) gl.uniform1f(uniforms.uTime, now * 0.001);
      // 透明叠层只读玻璃周围的当帧背景。局部视口保留全画布 gl_FragCoord 和 uRes。
      if (dst && transparent && !retainsHistory && uniforms.uTime) drawPatches(backgroundArea());
      else drawRegion();
    } else {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (dst) {
      dst.contentRevision = ++serial;
      bgDirty = false;
    }
  }

  function blit(src, dst) {
    bindTarget(dst, src.tex);
    if (src.w > width || src.h > height) {
      useResample(src, 0, 0);
    } else {
      const { handle, uniforms } = programs.blit;
      gl.useProgram(handle);
      gl.uniform1i(uniforms.uBg, 0);
      gl.uniform2f(uniforms.uRes, width, height);
    }
    drawRegion();
  }

  function prepareMips(src, footprint) {
    if (src.mipRevision === src.contentRevision || (src.w === 1 && src.h === 1)) return;
    if (footprint <= 1) return;
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    src.mipRevision = src.contentRevision;
  }

  function needsResampling(src) {
    if (src.w === 1 && src.h === 1) return false;
    const scale = src.w / width;
    // 等比缩小 2 的整数次幂时，已有 mip 的纹素中心恰好落在画布网格上。
    return scale < 1 || src.h !== height * scale || !Number.isInteger(Math.log2(scale));
  }

  function useResample(src, x, y) {
    const sx = src.w / width, sy = src.h / height;
    const common = Math.max(1, Math.min(sx, sy));
    const count = Math.max(1, Math.round(Math.max(sx, sy) / common));
    // 共同缩小量由 mip 提供，剩余的长轴足迹用等距采样积分。
    prepareMips(src, common);
    const { handle, uniforms: u } = programs.resample ??= program(gl, RESAMPLE_FRAG);
    gl.useProgram(handle);
    gl.uniform1i(u.uBg, 0);
    gl.uniform2f(u.uRes, width, height);
    gl.uniform2f(u.uOrigin, x, y);
    gl.uniform2f(u.uStep, sx > sy ? 1 / (count * width) : 0, sy > sx ? 1 / (count * height) : 0);
    gl.uniform1f(u.uLod, Math.log2(common));
    gl.uniform1i(u.uCount, count);
  }

  function softBox(panel, reach) {
    const w = Math.ceil(panel.w + 2 * reach + 2), h = Math.ceil(panel.h + 2 * reach + 2);
    const left = Math.floor(panel.x - w / 2), bottom = Math.floor(panel.y - h / 2);
    const x = Math.max(0, left), y = Math.max(0, bottom);
    // 纹理容量随面板大小确定，画布交集只限定本帧写入范围。
    return { x, y, w: Math.min(width, left + w) - x, h: Math.min(height, bottom + h) - y,
      storageW: Math.min(width, w), storageH: Math.min(height, h) };
  }

  function contains(outer, inner) {
    return outer.x <= inner.x && outer.y <= inner.y
      && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;
  }

  function unionBox(a, b) {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }

  function paddedBox(area, pad) {
    const x = Math.max(0, area.x - pad), y = Math.max(0, area.y - pad);
    return { x, y, w: Math.min(width, area.x + area.w + pad) - x, h: Math.min(height, area.y + area.h + pad) - y };
  }

  function backgroundArea() {
    if (layout.backgroundArea) return layout.backgroundArea;
    let left = width, bottom = height, right = 0, top = 0, step = 1;
    const byFrostGroup = new Map();
    const maxCell = 2 ** Math.floor(Math.log2(Math.max(width, height)));
    for (const panel of layout.visible) {
      if (layout.levels.length > 1 && panel.below.length) continue;
      const sigma = Math.max(panel.p.blur, 0.5);
      const reflection = panel.p.rim && panel.p.envProj;
      // 反光在 LOD 1.5 插值，裁剪原点需要与第 2 级 mip 的四像素网格对齐。
      const cell = Math.min(maxCell, Math.max(kernelStep(sigma), reflection ? 4 : 1));
      // 两趟高斯各延伸 3σ。额外 mip 单元覆盖缩小过滤和粗级别的线性插值。
      const pad = Math.ceil(3 * sigma) + 3 * cell + 1;
      const reach = frostSampleReach(panel.p) + DRAG_MARGIN + pad;
      const patch = softBox(panel, transparent || reflection ? Math.max(reach, panel.reach) : reach);
      // 同组只准备一块背景。包含核边带的外包矩形也覆盖共享磨砂的四角。
      const owner = baseFrostGroup(panel)?.panel ?? panel;
      const previous = byFrostGroup.get(owner);
      byFrostGroup.set(owner, previous ? unionBox(previous, patch) : patch);
      const { x, y, w, h } = patch;
      left = Math.min(left, x);
      bottom = Math.min(bottom, y);
      right = Math.max(right, x + w);
      top = Math.max(top, y + h);
      step = Math.max(step, cell);
    }
    // 对齐原点与尺寸，小幅移动只平移工作区。在画布边界钳制后仍覆盖全部采样点。
    const grid = Math.max(DRAG_MARGIN, step);
    const fit = (lo, hi, extent) => {
      const size = Math.min(extent, (Math.ceil((hi - lo) / grid) + 1) * grid);
      return [Math.max(0, Math.min(extent - size, Math.floor(lo / grid) * grid)), size];
    };
    const [x, w] = fit(left, right, width), [y, h] = fit(bottom, top, height);
    // 两个远端面板的外包矩形可能接近全屏。空白超过一半时，分别写入同一张纹理。
    const patches = [...byFrostGroup.values()];
    const sparse = patches.length > 1 && 2 * patches.reduce((sum, p) => sum + p.w * p.h, 0) < w * h;
    layout.backgroundArea = { x, y, w, h, step, patches: sparse ? patches : null };
    return layout.backgroundArea;
  }

  function canvasAlignedSource(src) {
    if (src !== bg || !external || !needsResampling(src)) return src;
    let area = backgroundArea();
    if (alignedBg?.sourceRevision === src.contentRevision) {
      const prev = alignedBg.area;
      if (prev === area) return alignedBg;
      if (!prev.patches) {
        const full = prev.w === width && prev.h === height;
        if (full || (contains(prev, area) && prev.step >= area.step)) return alignedBg;
      }
      // 同一张静态图被拖出已准备的范围时，完整缓存一次供后续移动复用。
      area = { x: 0, y: 0, w: width, h: height, step: area.step };
    }
    alignedBg ??= target();
    // 不整除的轴保留全轴纹理尺寸，保证每一级 mip 的纹素中心与全屏参考对齐。
    const cropX = width % area.step === 0, cropY = height % area.step === 0;
    alignedBg.x = cropX ? area.x : 0;
    alignedBg.y = cropY ? area.y : 0;
    allocate(alignedBg, cropX ? area.w : width, cropY ? area.h : height);
    bindTarget(alignedBg.fbo, src.tex);
    useResample(src, alignedBg.x, alignedBg.y);
    drawPatches(area, alignedBg.x, alignedBg.y);
    alignedBg.area = area;
    alignedBg.sourceRevision = src.contentRevision;
    alignedBg.contentRevision = ++serial;
    return alignedBg;
  }

  function layerAt(i) {
    const layer = layers[i] ??= target();
    allocate(layer, width, height);
    return layer;
  }

  // 快照只比较参与绘制的数值，同时支持外部持有 rect 引用并直接修改。
  function syncPanels() {
    let changed = panels.length !== rects.length;
    if (changed) layout = null;
    while (panels.length > rects.length) {
      const slot = removeCached(panels.pop());
      release(slot);
    }
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const panel = panels[i] ??= { p: {} };
      const p = panel.p;
      let update = !panel.shape;
      let moved = !panel.box;
      const shapeChanged = !panel.shape || p.dist !== (r.dist ?? params.dist)
        || p.bevel !== (r.bevel ?? params.bevel) || p.fold !== (r.fold ?? params.fold)
        || p.bend !== (r.bend ?? params.bend);
      for (const key of GEOMETRY) {
        if (panel[key] !== r[key]) { panel[key] = r[key]; moved = true; }
      }
      for (const key of OPTICS) {
        const value = r[key] ?? params[key];
        if (p[key] === value) continue;
        p[key] = value;
        update = true;
        if (layout && (key === 'blur' || key === 'dist' || key === 'disp')) layout.frostGroups = null;
      }
      if (moved) {
        panel.box = [Math.floor(panel.x - panel.w / 2 - 2), Math.floor(panel.y - panel.h / 2 - 2),
          Math.ceil(panel.w + 4), Math.ceil(panel.h + 4)];
        layout = null;
        update = true;
      }
      if (shapeChanged) panel.shape = foldShape(p);
      if (update) {
        const reach = dependReach(p);
        if (panel.reach !== reach) layout = null;
        else if (layout) layout.backgroundArea = null;
        panel.reach = reach;
        panel.revision = ++serial;
        changed = true;
      }
    }
    return changed;
  }

  function removeCached(panel) {
    const t = softCache.get(panel);
    if (t) {
      softCache.delete(panel);
      cachePixels -= t.w * t.h;
    }
    return t;
  }

  // 最终磨砂结果按面板缓存，合计至多占一张画布。淘汰时复用纹理对象。
  function reserveSoft(panel, w, h) {
    let t = removeCached(panel);
    while (cachePixels + w * h > width * height && softCache.size) {
      const oldest = removeCached(softCache.keys().next().value);
      if (t) release(oldest);
      else t = oldest;
    }
    t ??= target();
    allocate(t, w, h);
    softCache.set(panel, t);
    cachePixels += w * h;
    return t;
  }

  // 同一背景和 σ 的卷积只取决于画布坐标。每个 σ 从最大的可见采样区域开始合并。
  function planBaseFrost() {
    const largest = new Map(), requests = [];
    for (const panel of layout.visible) {
      if (layout.levels.length > 1 && panel.below.length) continue;
      const sigma = Math.max(panel.p.blur, 0.5);
      const area = softBox(panel, frostSampleReach(panel.p));
      const request = { panel, area, sigma };
      requests.push(request);
      const previous = largest.get(sigma);
      if (!previous || area.w * area.h > previous.area.w * previous.area.h) largest.set(sigma, request);
    }
    const groups = new Map();
    for (const request of requests) {
      const group = largest.get(request.sigma);
      if (group === request) continue;
      const a = group.area, b = request.area;
      if (!contains(a, b)) {
        const joined = unionBox(a, b);
        // 外包面积小于两者之和才合并。此时两轴均相交，横趟的上下边带也不会增加。
        if (joined.w * joined.h >= a.w * a.h + b.w * b.h) continue;
        group.area = joined;
        group.expanded = true;
      }
      groups.set(group.panel, group);
      groups.set(request.panel, group);
    }
    return groups;
  }

  function baseFrostGroup(panel) {
    if (layout.visible.length < 2) return;
    layout.frostGroups ??= planBaseFrost();
    return layout.frostGroups.get(panel);
  }

  // 部分重叠时，面板相对移动会改变并集尺寸。分档保留容量，绘制仍只覆盖实际区域。
  function sharedExtent(size, previous, limit) {
    if (previous >= size && previous - size <= 2 * DRAG_MARGIN) return previous;
    return Math.min(limit, Math.ceil(size / DRAG_MARGIN) * DRAG_MARGIN);
  }

  function blurSource(src, revision, panel) {
    const group = src === bg ? baseFrostGroup(panel) : null;
    if (group) panel = group.panel;
    const { p } = panel;
    const sigma = Math.max(p.blur, 0.5);
    const reach = frostSampleReach(p);
    // 玻璃采样足迹含色散和 RGSS；裁到画布后可与已卷积的区域做包含判断。
    const needed = group?.area ?? softBox(panel, reach);
    const cached = softCache.get(panel);
    if (cached && cached.revision === revision && cached.sigma === sigma && contains(cached.area, needed)) {
      softCache.delete(panel);
      softCache.set(panel, cached);
      return cached;
    }
    // 稳定背景的额外边带允许小幅拖动。连续更新的输入无需为旧版本保留余量。
    const margin = animated() || (cached && cached.revision !== revision) ? 0 : DRAG_MARGIN;
    let area = needed;
    if (margin) area = group?.expanded ? paddedBox(needed, margin) : softBox(panel, reach + margin);
    const w = area.storageW ?? sharedExtent(area.w, cached?.w, width);
    const h = area.storageH ?? sharedExtent(area.h, cached?.h, height);
    const x = Math.min(area.x, width - w), y = Math.min(area.y, height - h);

    if (panel.kernel?.sigma !== sigma) panel.kernel = gaussianKernel(sigma);
    const { step, center, taps } = panel.kernel;
    // 纵向卷积需要横趟在上下各多覆盖核的最大偏移，加一像素覆盖线性插值足迹。
    const pad = Math.ceil(step * taps[taps.length - 2]) + 1;
    const sh = Math.min(height, h + 2 * pad);
    const sy = Math.max(0, Math.min(height - sh, y - pad));
    const firstRow = Math.max(0, area.y - pad);
    const lastRow = Math.min(height, area.y + area.h + pad);
    const result = reserveSoft(panel, w, h);
    src = canvasAlignedSource(src);
    const inputW = src === alignedBg ? src.w : width;
    const inputH = src === alignedBg ? src.h : height;
    const footprint = Math.max(1, step * src.w / inputW);
    prepareMips(src, footprint);
    scratch ??= target();
    allocate(scratch, Math.max(scratch.w, w), Math.max(scratch.h, sh));
    const { handle, uniforms } = programs.blur;
    gl.useProgram(handle);
    gl.uniform1i(uniforms.uBg, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    bindTarget(scratch.fbo, src.tex);
    gl.uniform2f(uniforms.uRes, inputW, inputH);
    gl.uniform2f(uniforms.uOffset, x - (src.x ?? 0), sy - (src.y ?? 0));
    gl.uniform2f(uniforms.uMaxUV, 1, 1);
    gl.uniform1f(uniforms.uCenter, center);
    gl.uniform1i(uniforms.uTapCount, taps.length / 2);
    gl.uniform2fv(uniforms['uTaps[0]'], taps);
    gl.uniform1f(uniforms.uLod, Math.log2(footprint));
    gl.uniform2f(uniforms.uStep, step, 0);
    drawRegion(area.x - x, firstRow - sy, area.w, lastRow - firstRow);
    bindTarget(result.fbo, scratch.tex);
    gl.uniform2f(uniforms.uRes, scratch.w, scratch.h);
    gl.uniform2f(uniforms.uMaxUV, (w - 0.5) / scratch.w, (lastRow - sy - 0.5) / scratch.h);
    gl.uniform2f(uniforms.uOffset, 0, y - sy);
    gl.uniform1f(uniforms.uLod, 0);
    gl.uniform2f(uniforms.uStep, 0, step);
    drawRegion(area.x - x, area.y - y, area.w, area.h);
    Object.assign(result, { x, y, area, revision, sigma });
    return result;
  }

  function drawGlass(panel, src, soft, dst, premult) {
    const { p, shape } = panel;
    const reflection = p.rim && p.envProj;
    const readsBackdrop = !premult || reflection;
    if (readsBackdrop) src = canvasAlignedSource(src);
    bindTarget(dst, src.tex);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...panel.box);
    const { handle, uniforms: u } = programs.glass;
    gl.useProgram(handle);
    gl.uniform1i(u.uBg, 0);
    if (readsBackdrop) {
      const sampleWidth = src === alignedBg ? src.w : width;
      const sampleHeight = src === alignedBg ? src.h : height;
      const scale = src.w / sampleWidth;
      prepareMips(src, scale * (reflection ? 2 ** 1.5 : 1));
      gl.uniform4f(u.uBgRect, src.x ?? 0, src.y ?? 0, sampleWidth, sampleHeight);
      gl.uniform1f(u.uBgLod, Math.log2(scale));
    }
    gl.uniform1i(u.uSoft, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, soft.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform4f(u.uSoftRect, soft.x, soft.y, soft.w, soft.h);
    gl.uniform4f(u.uRect, panel.x, panel.y, panel.w / 2, panel.h / 2);
    gl.uniform1f(u.uRadius, p.radius);
    gl.uniform1f(u.uBevel, p.bevel);
    gl.uniform1f(u.uDist, p.dist);
    gl.uniform1f(u.uFold, Math.max(p.fold, 1));
    gl.uniform4f(u.uFoldShape, shape.depth, shape.min, shape.span, shape.length);
    gl.uniform1f(u.uInnerScale, shape.scale);
    gl.uniform1f(u.uDisp, p.disp);
    gl.uniform1f(u.uRim, p.rim);
    gl.uniform1f(u.uTint, p.tint);
    gl.uniform1f(u.uEnvProj, p.envProj);
    gl.uniform1f(u.uPremult, premult);
    if (premult) gl.enable(gl.BLEND);
    drawRegion();
    if (premult) gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
  }

  function drawBackdrop() {
    if (transparent) {
      bindTarget(null, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else {
      blit(bg, null);
    }
  }

  function drawFlat(visible) {
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const panel of visible) {
      const soft = blurSource(bg, bg.contentRevision, panel);
      drawGlass(panel, bg, soft, null, 1);
    }
  }

  function planLayers() {
    const visible = panels.filter(p => p.w > 0 && p.h > 0
      && p.x + p.w / 2 + 1 > 0 && p.x - p.w / 2 - 1 < width
      && p.y + p.h / 2 + 1 > 0 && p.y - p.h / 2 - 1 < height);
    const levels = [];
    if (nested && !transparent && visible.length > 1) {
      for (const panel of visible) { panel.below = []; panel.level = 0; }
      // 上层读取下层时分两趟。只有下层读得到上层位置时，两者可同趟读取原图，但不能反序。
      for (let i = visible.length - 1; i >= 0; i--) {
        const upper = visible[i];
        (levels[upper.level] ??= []).push(upper);
        for (let j = 0; j < i; j++) {
          const lower = visible[j];
          if (samples(upper, lower)) {
            upper.below.push(lower);
            lower.level = Math.max(lower.level, upper.level + 1);
          } else if (lower.level < upper.level && samples(lower, upper)) {
            lower.level = upper.level;
          }
        }
      }
    }
    const needed = Math.max(0, levels.length - 1);
    while (layers.length > needed) release(layers.pop());
    return { visible, levels };
  }

  function syncLayerInputs(visible) {
    for (const panel of visible) {
      const inputs = panel.inputs ??= [];
      let changed = panel.base !== bg.contentRevision || inputs.length !== panel.below.length;
      inputs.length = panel.below.length;
      for (let i = 0; i < inputs.length; i++) {
        const revision = panel.below[i].composite;
        if (inputs[i] !== revision) { inputs[i] = revision; changed = true; }
      }
      if (changed) {
        panel.base = bg.contentRevision;
        panel.sourceRevision = inputs.length ? ++serial : bg.contentRevision;
      }
      if (changed || panel.composedFrom !== panel.revision) {
        panel.composedFrom = panel.revision;
        panel.composite = ++serial;
      }
    }
  }

  function drawLevel(group, src, dst) {
    const previous = dst?.members;
    const retained = previous?.length === group.length && dst.base === src.contentRevision
      && group.every((p, i) => p === previous[i].panel);
    if (retained && group.every((p, i) => p.composite === previous[i].revision)) return;
    const fbo = dst?.fbo ?? null;
    if (retained) {
      // 清除旧位置后再写入所有新位置，也覆盖同层面板交换位置的情况。
      gl.enable(gl.SCISSOR_TEST);
      for (let i = 0; i < group.length; i++) {
        if (group[i].box === previous[i].box) continue;
        gl.scissor(...previous[i].box);
        blit(src, fbo);
      }
      gl.disable(gl.SCISSOR_TEST);
    } else {
      blit(src, fbo);
    }
    for (let i = 0; i < group.length; i++) {
      const panel = group[i];
      if (retained && panel.composite === previous[i].revision) continue;
      const input = panel.below.length ? src : bg;
      const soft = blurSource(input, panel.sourceRevision, panel);
      drawGlass(panel, input, soft, fbo, 0);
    }
    if (dst) {
      dst.base = src.contentRevision;
      dst.contentRevision = ++serial;
      dst.members = group.map(panel => ({ panel, box: panel.box, revision: panel.composite }));
    }
  }

  function drawLayers({ visible, levels }) {
    syncLayerInputs(visible);
    let src = bg;
    for (let i = levels.length - 1; i >= 0; i--) {
      const dst = i ? layerAt((levels.length - 1 - i) % 2) : null;
      drawLevel(levels[i], src, dst);
      src = dst;
    }
  }

  function animated() {
    return !external && !!programs.bg?.uniforms.uTime;
  }

  function needsAnimationFrame() {
    return animated() && (retainsHistory || !transparent || layout?.visible.length > 0);
  }

  function paint(now, w, h, force) {
    if (disposed || lost || !resize(w, h)) return;
    const changed = syncPanels();
    layout ??= planLayers();
    if (!force && !dirty && !changed && !needsAnimationFrame()) return;
    gl.bindVertexArray(vao);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    const emptyWithoutHistory = !layout.visible.length && !retainsHistory;
    if (emptyWithoutHistory && transparent) {
      drawBackdrop();
    } else if (emptyWithoutHistory && animated()) {
      drawBackground(now, null);
    } else {
      if (!external && (bgDirty || animated())) drawBackground(now, bg);
      if (layout.levels.length > 1) drawLayers(layout);
      else {
        drawBackdrop();
        if (layout.visible.length) drawFlat(layout.visible);
      }
    }
    dirty = false;
    const time = performance.now();
    if (time - lastDraw > 600) { fpsStart = time; frames = 0; fps = 0; }
    lastDraw = time;
    frames++;
    if (time - fpsStart >= 500) {
      fps = frames * 1000 / (time - fpsStart);
      fpsStart = time;
      frames = 0;
    }
  }

  function frame(now) {
    raf = null;
    paint(now, undefined, undefined, false);
    if (!onDemand || needsAnimationFrame()) queueFrame();
  }

  function cancelFrame() {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
  }

  function contextLost(event) {
    event.preventDefault();
    lost = true;
    cancelFrame();
    releaseGPU();
  }

  function contextRestored() {
    lost = false;
    initGPU();
    bgDirty = true;
    if (external) {
      // ImageBitmap / VideoFrame 可由调用方关闭。恢复时保留仍可读取的源。
      const { replay, preflipped } = external;
      try {
        if (sourceSize(replay).every(n => n > 0)) external.replay = upload(replay, preflipped);
        else external = null;
      } catch (err) {
        if (err.name !== 'InvalidStateError' && err.name !== 'SecurityError') throw err;
        external = null;
      }
    }
    invalidate();
    if (!running && width && height) paint(performance.now(), width, height, true);
  }

  canvas.addEventListener('webglcontextlost', contextLost);
  canvas.addEventListener('webglcontextrestored', contextRestored);

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(([entry]) => {
    const { width: w, height: h } = entry.contentRect;
    if (w === cssWidth && h === cssHeight) return;
    cssWidth = w;
    cssHeight = h;
    queueFrame();
  }) : null;
  observer?.observe(canvas);
  if (!observer) window.addEventListener('resize', queueFrame);
  let dprQuery;
  function watchDpr() {
    dprQuery?.removeEventListener('change', watchDpr);
    dprQuery = window.matchMedia?.('(resolution: ' + window.devicePixelRatio + 'dppx)');
    dprQuery?.addEventListener('change', watchDpr);
    queueFrame();
  }
  watchDpr();

  return {
    params, rects, setBackground, invalidate,
    get rect() { return rects[0]; },
    get nested() { return nested; },
    set nested(value) {
      if (nested === !!value) return;
      nested = !!value;
      layout = null;
      if (!nested) releaseLayers();
      invalidate();
    },
    get fps() { return performance.now() - lastDraw > 600 ? 0 : fps; },
    render(now, w, h) {
      if (!running) paint(Number.isFinite(now) ? now : performance.now(), w, h, true);
    },
    start(options = {}) {
      if (disposed || (running && onDemand === !!options.onDemand)) return;
      onDemand = !!options.onDemand;
      running = true;
      invalidate();
    },
    stop() { running = false; cancelFrame(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      cancelFrame();
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', queueFrame);
      dprQuery?.removeEventListener('change', watchDpr);
      canvas.removeEventListener('webglcontextlost', contextLost);
      canvas.removeEventListener('webglcontextrestored', contextRestored);
      releaseGPU();
      external = flipCanvas = null;
    },
  };
}
