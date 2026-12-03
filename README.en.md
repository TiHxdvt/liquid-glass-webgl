# liquid-glass-webgl

A standalone WebGL2 module for rounded glass panels. A screen-space displacement field folds the sampled background at the edge. Frost, dispersion and signed tint can be set per panel. Overlapping panels can also refract the layers below them. [Single-file demo](demo.html) · [Gallery and Chinese guide](README.md)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/demo-cover-light.png" width="100%" alt="Cover demo light mode"><br>
      <sub><b>Cover showcase (Light)</b> — Transparent sandwich overlay with neutral glass player</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/demo-cover-dark.png" width="100%" alt="Cover demo dark mode"><br>
      <sub><b>Cover showcase (Dark)</b> — Dark tint response crossing highlights and fine waves</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/demo-sandbox-light.png" width="100%" alt="Tuning sandbox light mode"><br>
      <sub><b>Tuning sandbox (Light)</b> — Editorial specimen, material swatches &amp; nested glass</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/demo-sandbox-dark.png" width="100%" alt="Tuning sandbox dark mode calibration card"><br>
      <sub><b>Tuning sandbox (Dark)</b> — Optical calibration chart &amp; scene gallery</sub>
    </td>
  </tr>
</table>

## Getting started

Copy and import `liquid-glass-webgl.js`. Its JSDoc provides editor completions. TypeScript projects can read the same types with `allowJs` enabled. Give the canvas a CSS width and height.

```js
import { createLiquidGlass } from './liquid-glass-webgl.js';

const glass = createLiquidGlass(document.querySelector('canvas'), {
  background: `#version 300 es
    precision highp float;
    uniform vec2 uRes;
    out vec4 color;
    void main() { color = vec4(gl_FragCoord.xy / uRes, 0.5, 1.0); }`,
});
glass.params.blur = 3.5;
glass.params.tint = -0.5;
glass.start();
```

| Setting | Effect |
| --- | --- |
| `rects` | Panels in drawing order, bottom to top. Each has `x, y, w, h` in drawing-buffer pixels with the origin at the bottom left. Each panel may override any optical setting. |
| `radius, bevel` | Corner radius and width of the refracting edge in pixels. |
| `dist, fold, bend` | Sampling distance, falloff exponent and curvature of the inner fold. Set `dist` to zero to see frost and tint at the original background coordinates. |
| `blur` | Gaussian standard deviation in drawing-buffer pixels, with a 0.5 px floor. The demo ranges up to 16. |
| `tint` | Dark response at −1, neutral at 0, light response at +1. |
| `disp, rim, envProj` | RGB displacement, fold highlight strength and environmental contribution to that highlight. The highlight is off by default. |
| `nested` | Refract lower panels when their sampling areas overlap. Available on opaque canvases. |
| `transparent` | Use an alpha canvas to show the underlying page outside the glass. Supply the pixels behind the glass through a shader or `setBackground`. |

## Scheduling and background updates

- `start()` detects changes to ordinary objects in `params` and `rects`, including references held by the caller. Static scenes issue no additional draw calls.
- `start({ onDemand: true })` lets static scenes sleep between events. Call `invalidate()` after editing a parameter or a panel. Background submissions, resize, pixel-ratio changes and the nested toggle wake the renderer automatically. Background shaders using `uTime` animate in either mode.
- For an external animation loop, call `stop()` and then `render(timeInMilliseconds, width, height)` whenever a frame is needed. The dimensions are optional. Automatic sizing uses the CSS content size and caps the device pixel ratio at two.
- Submit a still image once. For a video, submit decoded frames from `requestVideoFrameCallback`. For a canvas, call `setBackground(canvas)` after its pixels change. A caller-managed `version` can skip duplicate uploads of the same source. Set `preflipped: true` for an already Y-flipped source. Pass `null` to restore the background shader.
- At drawing-buffer resolution, frost up to σ = 16 filters every texel within ±3σ along each axis. One linear lookup combines two neighboring weights. The backdrop, nested panel edges and frost use the same filter when shrinking an external image. Minified sources, wider kernels and environment highlights build mipmaps on demand. For animations that overwrite each frame, an opaque canvas draws straight to the screen when all panels are offscreen. A transparent overlay in on-demand mode sleeps until a panel returns and the scene is invalidated.
- On a transparent overlay, animations that overwrite each frame draw only the regions sampled by visible panels, including their refraction, frost and reflection margins. Animations that use `discard` keep updating the full background texture even while all panels are offscreen. As a panel slides offscreen, both frost passes cover a smaller area and reuse their allocated textures. This also applies to video frames.
- When a mip level of an external image or video matches the drawing buffer, frost samples it directly. Other sizes are resampled onto the drawing-buffer grid around the visible panels. Nearby panels share a pass. Distant panels can write separate regions of one texture. Moving outside the prepared area on a still image fills the complete cache once for subsequent drags.
- Nested rendering groups panels by which lower panels they sample. Two distant overlapping pairs share one intermediate texture. The renderer uses at most two full-size intermediate textures and releases unused ones when the stack gets shallower.
- Panels that read the same base image at the same σ can share one horizontal and one vertical blur pass. The renderer starts with the largest sampling area. It reuses that result for contained areas and expands it for partial overlaps when the combined bounding rectangle covers fewer pixels than the two areas separately. A panel that samples lower glass filters the composited image independently.
- WebGL context restoration rebuilds the GPU resources and replays the most recent readable source. Submit a fresh frame if a previously submitted bitmap or video frame has been closed. `dispose()` removes the observers and releases GPU resources.

## Tracking a DOM element

For a canvas overlay with no CSS border or padding, map the element’s client rectangle to the drawing buffer. Synchronize both elements on resize and track scroll in capture phase so scrolling containers are covered.

```js
// canvas is the overlay, element is the DOM panel, and glass is its renderer.
const panel = { x: 0, y: 0, w: 0, h: 0 };
glass.rects.splice(0, glass.rects.length, panel);
glass.start({ onDemand: true });

function layout() {
  const stage = canvas.getBoundingClientRect();
  if (!stage.width || !stage.height) return;
  const box = element.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const sx = Math.round(stage.width * dpr) / stage.width;
  const sy = Math.round(stage.height * dpr) / stage.height;
  panel.x = (box.left + box.width / 2 - stage.left) * sx;
  panel.y = (stage.bottom - box.top - box.height / 2) * sy;
  panel.w = box.width * sx;
  panel.h = box.height * sy;
  glass.invalidate();
}

const observer = new ResizeObserver(layout);
observer.observe(canvas);
observer.observe(element);
window.addEventListener('scroll', layout, true);
window.addEventListener('resize', layout);
layout();

// When unmounting:
// observer.disconnect();
// window.removeEventListener('scroll', layout, true);
// window.removeEventListener('resize', layout);
// glass.dispose();
```

Call `layout()` from the application's animation or layout callback when moving the element with a CSS transform. For browsers without WebGL2, the demo includes a CSS `backdrop-filter` fallback.

## Render pipeline

```mermaid
flowchart LR
    Src["Backdrop<br/>Shader / Image / Video"] --> Resample["Local Resample (alignedBg)<br/>Continuous mip + long-axis integration"]
    Resample --> Blur["Separable Gaussian Frost<br/>Gauss-Legendre kernel + softCache"]
    Blur --> Plan["Nested Dependency Scheduler<br/>planLayers / drawLevel"]
    Plan --> Glass["Glass Fragment Pass<br/>Round-rect SDF fold + dispersion + tint + RGSS"]
```

## Running the demo and regression tests

**Double-click [demo.html](demo.html) in the repository root to open both demos offline.** It opens on the **Cover showcase** by default; switch to the **Tuning sandbox** from the top-left pill. The HTML file also works when copied or shared on its own.

- **[Cover showcase](demo/) (default)**: Demonstrates `transparent: true` overlay mode over local or procedural artwork. Drag or arrow-key the player bar across highlights and waves, switch neutral / light / dark tint, frost, and appearance independently, hold the comparison button to view the raw artwork, or drop in your own cover image.
- **[Tuning sandbox](demo/sandbox.html)**: Full-bleed canvas with a collapsible two-tab floating inspector (`Optics` / `Stage`). Includes **Editorial**, **Coastal**, **Animated silk**, **Optical calibration card**, **1/2/4 px frequency target**, and **Studio gray** backgrounds plus drag-and-drop local images, material preset swatches, a centered bipolar tint slider, double-click parameter reset, `Space` hold-to-compare, `I` inspector toggle, **Paired stack** nested layout, JSON export, and `#scene=` shareable URLs.
- **[WebGL2 regression suite](tests/render.html)** runs **35** live checks covering Gaussian attenuation, sub-pixel translation stability, non-uniform minification, clipped wide kernels, shared frost for contained and partially overlapping panels, multi-level nested caching, environment reflections, offscreen animation history, and context restoration.

For development, run `python3 -m http.server 8000` from the repository root to open the [module-based demo](http://localhost:8000/demo/), [sandbox](http://localhost:8000/demo/sandbox.html), or [regression suite](http://localhost:8000/tests/render.html). After editing the engine or demo sources, run `node demo/build-standalone.mjs` to update the offline file.
