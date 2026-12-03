<div align="center">

# liquid-glass-webgl

**液态玻璃 / liquid glass for WebGL2**

screen-space refraction · single-file · zero-dependency

[单文件 Demo](demo.html) · [演示预览](#demo) · [快速开始](#quick-start) · [API](#api) · [原理解析](#how-it-works) · [English guide](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![WebGL2](https://img.shields.io/badge/WebGL2-%E2%9C%93-success)
![dependencies](https://img.shields.io/badge/dependencies-0-success)
![single file](https://img.shields.io/badge/single-file-informational)

<img src="docs/images/hero.gif" width="100%" alt="liquid-glass-webgl demo">

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/frost.gif" width="100%" alt="磨砂 / frost"><br>
      <sub><b>磨砂</b> — σ = blur px，全程线性</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/tint.gif" width="100%" alt="玻色 / tint"><br>
      <sub><b>玻色</b> — 浅 / 深双模式透过率</sub>
    </td>
  </tr>
</table>

</div>

---

## Features

| | |
|:---|:---|
| **屏幕空间折射** — 圆角矩形的距离场驱动背景重采样，玻璃边缘形成倒像 | **对折位移场** — 外臂采用四分之一椭圆，内臂平滑接回平面，磨砂变化时折线位置固定 |
| **反光** — 可开启 Schlick 边缘光带观察折线位置 | **玻色** — 浅色与深色模式分别按透过率样本标定 |
| **RGB 色散** — 三通道具有独立采样偏移 | **多块堆叠** — 逐面板覆盖参数，重叠时可让上层折射下层 |
| **按需绘制** — 静态画面休眠，着色器动画逐帧更新 | **单文件零依赖** — 直接导入 JS 模块，内含 JSDoc 类型提示 |

---

## Gallery

<details>
<summary><b>液态玻璃对比 · 细节</b></summary>
<br>

| macOS Liquid Glass | liquid-glass-webgl |
|:---:|:---:|
| <img src="docs/images/compare-macos.png" width="420" alt="macOS"> | <img src="docs/images/compare-ours.png" width="420" alt="ours"> |

<br>

| 纯黑背景下的轮廓 | 对折线 | 边缘倒像环 |
|:---:|:---:|:---:|
| <img src="docs/images/bg-black.png" width="270" alt="black"> | <img src="docs/images/fold-closeup.png" width="270" alt="fold"> | <img src="docs/images/edge-closeup.png" width="270" alt="edge"> |

</details>

---

## Quick Start

只需复制并导入 `liquid-glass-webgl.js`。编辑器可从文件内的 JSDoc 补全参数，TypeScript 项目开启 `allowJs` 即可读取这些类型。

```js
import { createLiquidGlass } from './liquid-glass-webgl.js';

// 全屏背景片元着色器（GLSL ES 3.0）——引擎不内置背景，渲进纹理后折射采样
const background = `#version 300 es
precision highp float;
uniform vec2 uRes;
out vec4 outColor;
void main() { outColor = vec4(gl_FragCoord.xy / uRes, 0.5, 1.0); }`;

const glass = createLiquidGlass(canvas, { background });
glass.start();
```

玻璃的位置、尺寸与光学参数逐帧生效：

```js
glass.rect.x = 480;            // 中心坐标（设备像素，y 向上）；rect 即 rects[0]
glass.params.radius = 55;      // 圆角
glass.params.dist = 50;        // 采样距离

glass.start(); glass.stop(); glass.dispose();
```

多块玻璃：数组顺序 = 堆叠顺序（自后向前）。每项可单独覆盖任意光学字段，
未给出的回落到全局 `params`：

```js
glass.rects.push({ x: 900, y: 400, w: 220, h: 220, radius: 110 });
glass.rects.push({ x: 500, y: 300, w: 360, h: 160, dist: 70 });  // 这块采样距离不同
```

默认的 `nested: false` 按数组顺序将玻璃叠在背景上。启用 `nested: true` 后，上层玻璃可以折射下层。引擎按各面板在背景上的取样范围决定合成顺序，两组相隔较远的双层玻璃可以共享同一张层间纹理。

---

## API

### createLiquidGlass(canvas, opts?)

| 选项 | 默认 | 说明 |
|:---|:---|:---|
| `background` | — | 全屏背景片元着色器（GLSL ES 3.0）；声明 `uniform float uTime`（秒）即逐帧动画 |
| `transparent` | `false` | 透明三明治模式：画布不铺底，只画玻璃本体，页面真实背景从画布透出（DOM 混合不受影响） |
| `nested` | `false` | 在不透明画布上启用光学嵌套。上层的折射、磨砂或环境投影采样到下层时才需要分层。 |

### 实例

| 成员 | 说明 |
|:---|:---|
| `params` | 全局光学参数（见 Parameters 表），逐帧可写 |
| `rects` | 玻璃面板数组；顺序 = 堆叠顺序（自后向前）；每项可覆盖任意光学字段 |
| `rect` | `rects[0]` 的别名（单面板用法） |
| `nested` | 运行时切换嵌套折射 |
| `render(now?, width?, height?)` | 外部驱动渲一帧（挂进自有帧循环，与 `stop()` 配套）；内部 rAF 运行期间调用会被忽略；可选 width/height 显式指定绘制缓冲尺寸（局部画布/离屏渲染） |
| `start()` / `stop()` | 启停内部调度。默认每帧检查公开参数与面板数值，静止时跳过所有 GL 绘制 |
| `start({ onDemand: true })` | 事件驱动调度。静态画面绘制后暂停 rAF，适合 UI 面板或视频帧回调 |
| `invalidate()` | 通知内部调度器重新绘制；同帧多次调用合并。事件驱动模式下，直接改写 `params` 或 `rects` 后调用 |
| `dispose()` | 释放全部 GL 资源 |
| `fps` | 最近一个采样窗口的实际绘制帧率，空闲后回到 0 |

### 背景注入

着色器背景通过 `opts.background` 注入。使用了 `uniform float uTime` 的着色器随时间重画，静态着色器在尺寸变化或切回时重画。

`setBackground(src, options?)` 接受 canvas、图片、视频、ImageBitmap 等像素源，源分辨率可与显示画布不同。静态图片上传一次即可。可变源每次提交都更新，同尺寸复用纹理存储。传入 `{ version }` 时，相同源、尺寸、翻转方向与版本会复用上次上传。若源已完成 Y 翻转，可传 `{ preflipped: true }`。`setBackground(null)` 切回着色器背景。

```js
glass.start({ onDemand: true });

slider.addEventListener('input', () => {
  glass.params.blur = Number(slider.value);
  glass.invalidate();
});

// video 为已开始播放、支持视频帧回调的 HTMLVideoElement。
function onVideoFrame() {
  glass.setBackground(video);
  video.requestVideoFrameCallback(onVideoFrame);
}
video.requestVideoFrameCallback(onVideoFrame);
```

`setBackground`、`nested`、画布 CSS 尺寸和设备像素比的变化会自动唤醒内部调度。手动调用 `render(now, width, height)` 可直接指定绘制分辨率；省略尺寸时按 CSS 尺寸与设备像素比计算，像素比上限为 2。

**缓存与显存**　磨砂以设备分辨率计算，稳定背景会在面板周围多缓存 16 个设备像素。调整玻色或在余量内拖动可复用磨砂。直接读取同一背景且 σ 相同的面板可以共享一次横向和一次纵向卷积。引擎从采样面积最大的面板开始。其他区域完全落在其中时可直接复用，部分重叠时仅在合并后的外包矩形比两块分别绘制更省像素时合并。上层读取下层玻璃时，磨砂按合成后的内容独立更新。所有面板共享横向卷积工作纹理，最终磨砂缓存的总面积至多一张画布。嵌套合成最多使用两张全屏层间纹理，所需层数减少时会释放多余的纹理。

**动态背景**　画布原生分辨率下，σ ≤ 16 的磨砂直接在像素网格上卷积。缩小外部图像时，铺底、嵌套轮廓与磨砂使用相同的过滤方式。缩图、宽核和环境投影按需生成 mipmap，同一纹理版本可复用。对于逐帧覆盖背景的动画，所有玻璃离屏时，不透明画布直接绘制到屏幕，透明叠层在按需模式下休眠。移回面板后调用 `invalidate()` 即可唤醒。

动画着色器若每帧覆盖全部像素，透明叠层只需绘制可见玻璃采样的背景区域，包括折射、磨砂和环境反光的采样边界。使用 `discard` 保留历史像素的动画会持续更新整张背景纹理，包括所有玻璃离屏的帧。面板滑出画布时，两趟磨砂都随可见范围缩小，拖动过程中复用已分配的纹理。这也适用于视频帧。

外部图片或视频有与画布像素一一对应的纹理级别时，磨砂直接读取该级别。其他尺寸先将玻璃及其采样边界内的背景重采样到画布网格。相邻面板共享一次绘制，相距较远的面板可分区写入同一张纹理。对于静态图片，拖动超出已准备的区域后会完整缓存一次，供后续拖动复用。

**页面集成**　透明模式只绘制玻璃，实际 DOM 背景由页面显示，折射所需的像素由调用方提供。上下文恢复后引擎会重建 GPU 资源并重绘；使用已关闭的 ImageBitmap 或 VideoFrame 时，接入方需提交新的可读帧。demo 在缺少 WebGL2 时显示 CSS 磨砂预览。[DOM 元素跟踪示例](README.en.md#tracking-a-dom-element)

---

## Parameters

| 参数 | 字段 | 默认 | 说明 |
|:---|:---|---:|:---|
| 圆角 | `radius` | 55 | 圆角半径（px） |
| 边缘环宽 | `bevel` | 25 | 折射位移场的作用范围（px） |
| 采样距离 | `dist` | 50 | 边缘采样位移（px）。设为 0 时在原位采样，可单独观察磨砂和玻色。 |
| 倒像陡度 | `fold` | 2.6 | 位移的衰减幂次，与采样距离、边缘环宽共同决定折点位置 |
| 软弯倍率 | `bend` | 3 | 折返点曲率半径的放大系数 |
| 玻璃下磨砂 | `blur` | 1 | 高斯 σ（设备像素），最小 0.5；demo 满档 16 即 σ=16 |
| 玻色 | `tint` | 1 | 玻璃自色：0 纯透明，+1 浅色模式透过率，−1 深色模式透过率 |
| 色散 | `disp` | 0.5 | R/G/B 采样距离微差 |
| 边缘反光 | `rim` | 0 | Schlick 高光强度 |
| 环境投影 | `envProj` | 0 | 边缘反光取周边背景色（0/1） |

---

## Demo

**双击仓库根目录的 [demo.html](demo.html) 即可离线体验。** 默认进入**唱片封面**，通过左上角胶囊切换**调参沙盒**；把这一份 HTML 复制到其他目录或发给别人也能直接使用。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/demo-cover-light.png" width="100%" alt="唱片封面实验浅色外观"><br>
      <sub><b>唱片封面 · 浅色外观</b> — 透明三明治模式与原色玻璃播放条</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/demo-cover-dark.png" width="100%" alt="唱片封面实验深色外观"><br>
      <sub><b>唱片封面 · 深色外观</b> — 深色玻色跨越日轮与海面细波</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/demo-sandbox-light.png" width="100%" alt="调参沙盒浅色外观与画报场景"><br>
      <sub><b>调参沙盒 · 浅色外观</b> — 画报排印场景、材质样块与嵌套玻璃</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/demo-sandbox-dark.png" width="100%" alt="调参沙盒深色外观与光学测试卡"><br>
      <sub><b>调参沙盒 · 深色外观</b> — 光学测试卡与多场景缩略画廊</sub>
    </td>
  </tr>
</table>

- **[唱片封面实验](demo/)（默认入口）**：展示 `transparent: true` 透明三明治模式与真实页面 UI 的融合。可拖动或使用方向键移动播放条，独立调节玻色（原色 / 浅色 / 深色）、磨砂半径与浅/深/自动外观，按住对照按钮查看原图，支持拖入本地封面图片与本地合成试听音轨。
- **[调参沙盒](demo/sandbox.html)**：全幅画布搭配可折叠双页签浮动检查器（`光学` / `场景`）。内置**画报**、**山海**、**流光动画**、**光学测试卡**、**1/2/4 px 细纹靶标**与**影棚纯灰**六种场景，并支持直接拖入本地图片作为背景；提供材质预设样块、双向玻色滑块、双击参数名重置、按住 `Space` 隐藏玻璃对照原图、`I` 键收起检查器、一键添加/双组叠放玻璃，以及参数 JSON 复制与 `#scene=` 场景分享链接。
- **[WebGL2 回归测试](tests/render.html)** 包含 **35 项**浏览器端检查，覆盖高斯衰减精度、细纹平移、非等比缩小、局部裁剪与宽核边界、完全包含和部分重叠的磨砂复用、多层嵌套增量合成、环境反光、离屏动画历史以及上下文丢失恢复。

开发时可在仓库根目录执行 `python3 -m http.server 8000`，通过 [模块版 demo](http://localhost:8000/demo/)、[调参沙盒](http://localhost:8000/demo/sandbox.html) 或 [回归测试](http://localhost:8000/tests/render.html) 验证源码。修改引擎或 demo 源码后，执行 `node demo/build-standalone.mjs` 更新离线文件。

---

## How It Works

```mermaid
flowchart LR
    Src["背景输入<br/>Shader / Image / Video"] --> Resample["局部重采样 alignedBg<br/>按需 mip + 长轴积分"]
    Resample --> Blur["分离高斯预模糊<br/>Gauss–Legendre 核 + softCache"]
    Blur --> Plan["嵌套依赖分层<br/>planLayers / drawLevel"]
    Plan --> Glass["玻璃片元着色<br/>圆角 SDF 对折 + 色散 + 玻色 + RGSS"]
```

**核心机制——对折位移场**：边缘环的采样映射是「显示深度 x → 采样深度 s(x)」，
s 在外缘至折点间递减，局部画面倒序成像。把玻璃拖进
色块时「进去的部分显示色块外的颜色、越往里进异色越向边缘挤压拉伸」即由此
而来：异色带宽度由采样距离决定，收缩方向永远贴边。衰减够陡时 s 在环内出现
极小值（对折点）——外侧半环倒序，对折处条纹折返。折返顶点是二次曲率拱，
条纹在对折线两侧弯出缓 U、一阶连续会师。

- **几何** — 圆角矩形解析 SDF；方向场取加宽圆角的梯度（消角部中轴折痕），
  倒像场深度取真实边缘 SDF（等深轮廓与可见边缘同心）
- **折射** — `s(x) = x + 采样距离×(1−t)^倒像陡度`，外缘采样最远、内缘原位
- **外侧臂** — 四分之一椭圆弧（边界条件定形：v 半轴 = 采样距离−sMin、
  u 半轴 = 折线深度），内侧臂用曲率缩放保持顶点二次曲率
- **对折线光带** — 映射斜率 → 0 处的细线
- **边缘光** — Schlick 近似 + 环境取色 + 常量底光兜底
- **色散** — 沿同一法向为 R/G/B 三通道施加不同的采样位移
- **磨砂** — 分离高斯预模糊纹（σ=blur px，全程线性），均匀作用于折射后的
  画面；折射几何恒定（对折线不随磨砂移动）；位移重采样锯齿靠 RGSS 足迹
  超采样消除（像素足迹在源侧被 |s′| 拉长，铺 4 点覆盖率采样）
- **玻色** — 双模式透过率标定（`tint` 取正负切换）：浅色 `0.748·c + 38/255`
  （压高提低）+ 彩度不对称扩张（亮 ×1.36、暗 ×2.09）；深色 `0.047 + 0.643·c^0.8`
  + 彩度扩张（亮 ×1.8、暗 ×2.25），再用红、绿主通道色差校正两组彩色样本。

<details>
<summary><b>调参注意 · 会调出异常的点</b></summary>

- **细纹磨砂**在画布像素网格上横纵各做一次高斯卷积。σ ≤ 16 时，核覆盖 ±3σ 内的每个纹素，
  相邻权重合并成一次线性采样。直接用较粗的 mip 模拟磨砂会让连续细线出现周期性明暗变化，
  在弯折处也能看到这种分段。折射阶段另用 RGSS 覆盖位移后的像素足迹。
- **软弯倍率**只作用于内侧臂，且必须用曲率缩放（g′(0)>0）。磨圆式软化
 （g′(0)=0）会把折返顶点拉成平顶 → 对折线变宽、顶点下图像被拉直
- **圆角**变化时轮廓必须保持同心等深。倒像场深度若误用加宽 SDF，圆角调到
  60-80 段会出现边缘折线、形状冻结
- **倒像陡度** ≤1、或 采样距离×陡度 ≤ 边缘环宽 时对折点消失，退化为纯单调
  映射（没有倒像）
- 一切 `exp(-depth/k)` 型轮廓项必须钳在玻璃内（`max(depth,0)`）。玻璃外
  depth<0 会溢出为 Inf，`Inf×0=NaN` 把大片画面抹黑，黑区边界沿遮罩零线走，
  呈直边状假投影
- 轮廓遮罩的法线必须取真实边缘 SDF。取加宽 SDF 的方向场时弯角区法线偏掉，
  白黑两档互相染边
- 玻色系数是透过率表的响应，改系数即偏离该表

</details>

---

<div align="center">

[MIT](LICENSE) © 2026 HaodongWen

</div>
