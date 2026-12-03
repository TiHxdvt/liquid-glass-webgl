import { createLiquidGlass } from '../liquid-glass-webgl.js';
import { initAppearance, makeSeg, makeSlider, showToast } from './hig.js';

const sleeve = document.querySelector('#sleeve');
const art = document.querySelector('#art');
const canvas = document.querySelector('#glass');
const bar = document.querySelector('#player');
const compare = document.querySelector('#compare');
const status = document.querySelector('#status');
const frostValue = document.querySelector('#frost-value');
const tintLabel = document.querySelector('#tintLabel');
const fileInput = document.querySelector('input[type=file]');
const restoreArt = document.querySelector('#restore-art');
const toastEl = document.querySelector('#toast');

const appearance = initAppearance(null);
const apSegEl = document.getElementById('appearanceSeg');
for (const btn of apSegEl.querySelectorAll('button')) {
  btn.setAttribute('aria-selected', String(btn.dataset.v === appearance.mode));
}
makeSeg(apSegEl, mode => appearance.set(mode));

const ctx = art.getContext('2d', { alpha: false });
const glass = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false })
  ? createLiquidGlass(canvas, { transparent: true }) : null;
sleeve.classList.toggle('fallback', !glass);

const center = { x: 0.5, y: 0.80 };
let photo = null, paintedPhoto, uploadId = 0;
let frostSigma = 4;

function drawSleeve() {
  const size = art.width;
  if (photo) {
    const side = Math.min(photo.naturalWidth, photo.naturalHeight);
    ctx.fillStyle = getComputedStyle(sleeve).backgroundColor;
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(photo, (photo.naturalWidth - side) / 2, (photo.naturalHeight - side) / 2,
      side, side, 0, 0, size, size);
    return;
  }
  ctx.save();
  ctx.scale(size / 800, size / 800);

  // 暮色海岸天空渐变
  const sky = ctx.createLinearGradient(0, 0, 0, 800);
  sky.addColorStop(0, '#182b4d');
  sky.addColorStop(0.36, '#5c4b7d');
  sky.addColorStop(0.58, '#ef9c73');
  sky.addColorStop(0.76, '#e8cfa4');
  sky.addColorStop(1, '#1d374c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 800, 800);

  // 柔光日晕与落日
  const glow = ctx.createRadialGradient(540, 326, 40, 540, 326, 320);
  glow.addColorStop(0, 'rgba(255, 232, 168, 0.92)');
  glow.addColorStop(0.45, 'rgba(255, 176, 122, 0.36)');
  glow.addColorStop(1, 'rgba(255, 176, 122, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 800, 800);

  ctx.fillStyle = '#ffe4a3';
  ctx.beginPath();
  ctx.arc(540, 326, 152, 0, 2 * Math.PI);
  ctx.fill();

  // 海面细波（展示低档磨砂连续性与折返弯折）
  for (let i = 0; i < 42; i++) {
    ctx.beginPath();
    const y = 416 + i * 9.5;
    ctx.moveTo(0, y);
    for (let x = 0; x <= 800; x += 5) {
      ctx.lineTo(x, y + (8.5 + i / 3) * Math.sin(x / 92 + i / 4) + 6.5 * Math.sin(x / 40 - i / 9));
    }
    ctx.strokeStyle = i % 5 === 0 ? '#f0c999' : '#18374d';
    ctx.lineWidth = 1.9 + i / 8.5;
    ctx.stroke();
  }

  // 编辑风唱片排版
  ctx.fillStyle = 'rgba(255, 245, 224, 0.72)';
  ctx.font = '600 18px -apple-system, "SF Pro Text", sans-serif';
  ctx.fillText('SALTWATER · EDITION 04', 52, 74);
  ctx.fillStyle = '#fff5dc';
  ctx.font = 'italic 600 104px "New York", Georgia, serif';
  ctx.fillText('Low Tide', 48, 168);
  ctx.restore();
}

function positionBar() {
  const bounds = sleeve.getBoundingClientRect(), box = bar.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const halfX = box.width / (2 * bounds.width), halfY = box.height / (2 * bounds.height);
  center.x = Math.max(halfX + 0.02, Math.min(1 - halfX - 0.02, center.x));
  center.y = Math.max(halfY + 0.02, Math.min(1 - halfY - 0.02, center.y));
  bar.style.left = (100 * center.x) + '%';
  bar.style.top = (100 * center.y) + '%';
  if (!glass) return;
  Object.assign(glass.rect, {
    x: center.x * art.width,
    y: (1 - center.y) * art.height,
    w: 2 * halfX * art.width,
    h: 2 * halfY * art.height,
    radius: halfY * art.height,
  });
  glass.invalidate();
}

let sleeveWidth = sleeve.clientWidth;
function updateArt() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const size = Math.round(sleeveWidth * dpr);
  if (!size) return;
  const resized = art.width !== size || art.height !== size;
  if (resized) art.width = art.height = size;
  if (resized || photo !== paintedPhoto) {
    drawSleeve();
    glass?.setBackground(art);
    paintedPhoto = photo;
  }
  sleeve.style.setProperty('--frost', (frostSigma / dpr) + 'px');
  positionBar();
}
new ResizeObserver(([entry]) => {
  sleeveWidth = entry.contentRect.width;
  updateArt();
}).observe(sleeve);

const TINT_NAMES = { '0': '原色', '1': '浅色', '-1': '深色' };
function setMode(value) {
  bar.classList.toggle('light', value > 0);
  bar.classList.toggle('dark', value < 0);
  tintLabel.textContent = TINT_NAMES[String(value)] || '原色';
  if (glass) { glass.params.tint = value; glass.invalidate(); }
}

makeSeg(document.getElementById('tintSeg'), v => setMode(Number(v)));

function setFrost(sigma) {
  frostSigma = sigma;
  frostValue.value = 'σ = ' + sigma + ' px';
  sleeve.style.setProperty('--frost', (sigma / Math.min(devicePixelRatio || 1, 2)) + 'px');
  if (glass) { glass.params.blur = sigma; glass.invalidate(); }
}

makeSlider(document.getElementById('frostSlider'), {
  min: 0.5, max: 16, step: 0.5, value: frostSigma, label: '玻璃下磨砂',
  onInput: setFrost,
});

setFrost(frostSigma);
setMode(0);
let dprQuery;
function watchDpr() {
  dprQuery?.removeEventListener('change', watchDpr);
  dprQuery = window.matchMedia?.('(resolution: ' + window.devicePixelRatio + 'dppx)');
  dprQuery?.addEventListener('change', watchDpr);
  updateArt();
}
watchDpr();
glass?.start({ onDemand: true });

// 拖拽播放条
let drag;
bar.addEventListener('pointerdown', e => {
  if (e.target.closest('button') || e.button !== 0 || drag) return;
  try { bar.setPointerCapture(e.pointerId); } catch {}
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: { ...center } };
});
bar.addEventListener('pointermove', e => {
  if (drag?.id !== e.pointerId) return;
  const box = sleeve.getBoundingClientRect();
  center.x = drag.start.x + (e.clientX - drag.x) / box.width;
  center.y = drag.start.y + (e.clientY - drag.y) / box.height;
  positionBar();
});
function endDrag(e) {
  if (drag?.id === e.pointerId) drag = null;
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(event, endDrag);

bar.addEventListener('keydown', e => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || e.target !== bar) return;
  e.preventDefault();
  center.x += step[0] * 0.02;
  center.y += step[1] * 0.02;
  positionBar();
});

// 按住查看原图
compare.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  try { compare.setPointerCapture(e.pointerId); } catch {}
  sleeve.classList.add('original');
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  compare.addEventListener(event, () => sleeve.classList.remove('original'));
}
compare.addEventListener('keydown', e => {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); sleeve.classList.add('original'); }
});
for (const event of ['keyup', 'blur']) compare.addEventListener(event, () => sleeve.classList.remove('original'));

// 本地封面导入 & 拖放
async function useFile(file) {
  if (!file) return;
  const token = ++uploadId;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) throw new Error('empty');
    if (token !== uploadId) return;
    photo = image;
    updateArt();
    restoreArt.hidden = false;
    status.textContent = '当前封面：' + file.name;
    showToast(toastEl, '已载入封面：' + file.name);
  } catch {
    if (token === uploadId) {
      status.textContent = '无法读取这张图片';
      showToast(toastEl, '无法读取这张图片');
    }
  } finally { URL.revokeObjectURL(url); }
}
fileInput.addEventListener('change', () => useFile(fileInput.files[0]));
restoreArt.addEventListener('click', () => {
  uploadId++;
  photo = null;
  fileInput.value = '';
  status.textContent = '';
  restoreArt.hidden = true;
  updateArt();
  showToast(toastEl, '已恢复示例封面');
  fileInput.focus();
});

sleeve.addEventListener('dragenter', e => { e.preventDefault(); sleeve.classList.add('dragover'); });
sleeve.addEventListener('dragover', e => { e.preventDefault(); sleeve.classList.add('dragover'); });
sleeve.addEventListener('dragleave', e => {
  if (e.target === sleeve) sleeve.classList.remove('dragover');
});
sleeve.addEventListener('drop', e => {
  e.preventDefault();
  sleeve.classList.remove('dragover');
  useFile(e.dataTransfer.files[0]);
});

// 低音量的循环试听音轨由本地合成，经过零振幅端点以避免循环接缝。
let audio, buffer, source, offset = 0, started = 0, timer;
const play = document.querySelector('#play');
const playIconUse = play.querySelector('use');

function updateTime() {
  const sec = Math.floor((offset + (source ? audio.currentTime - started : 0)) % 12);
  document.querySelector('#elapsed').textContent = '0:' + String(sec).padStart(2, '0');
}
play.addEventListener('click', async () => {
  play.disabled = true;
  try {
    if (source) {
      offset = (offset + audio.currentTime - started) % 12;
      source.stop(); source.disconnect(); source = null; clearInterval(timer);
    } else {
      audio ??= new AudioContext();
      await audio.resume();
      if (!buffer) {
        buffer = audio.createBuffer(1, 12 * 22050, 22050);
        const data = buffer.getChannelData(0);
        const notes = [220, 261.63, 329.63, 293.66];
        for (let i = 0; i < data.length; i++) {
          const t = i / 22050, phase = t % 3;
          const freq = notes[Math.floor(t / 3)];
          data[i] = 0.075 * Math.sin(Math.PI * phase / 3) ** 2
            * (Math.sin(2 * Math.PI * freq * t) + 0.5 * Math.sin(3 * Math.PI * freq * t));
        }
      }
      source = audio.createBufferSource(); source.buffer = buffer; source.loop = true;
      source.connect(audio.destination); started = audio.currentTime; source.start(0, offset);
      timer = setInterval(updateTime, 250);
    }
    const playing = !!source;
    bar.classList.toggle('playing', playing);
    playIconUse.setAttribute('href', playing ? '#i-pause' : '#i-play');
    play.setAttribute('aria-label', playing ? '暂停试听' : '播放试听');
    updateTime();
  } catch {
    status.textContent = '当前浏览器无法播放试听';
    showToast(toastEl, '当前浏览器无法播放试听');
  } finally { play.disabled = false; }
});
