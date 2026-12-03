// Shared Apple HIG interactive controls & appearance manager for demos.

const STORAGE_KEY = 'liquid-glass-appearance';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function initAppearance(groupEl, onChange) {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  let mode = (() => {
    try { return localStorage.getItem(STORAGE_KEY) || 'auto'; } catch { return 'auto'; }
  })();
  if (!['light', 'dark', 'auto'].includes(mode)) mode = 'auto';

  function apply() {
    const dark = mode === 'dark' || (mode === 'auto' && !!mq?.matches);
    document.documentElement.dataset.appearance = dark ? 'dark' : 'light';
    if (groupEl) {
      for (const btn of groupEl.querySelectorAll('[data-ap]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.ap === mode));
      }
    }
    onChange?.(dark, mode);
  }

  function set(next) {
    if (!['light', 'dark', 'auto'].includes(next) || next === mode) return;
    mode = next;
    try { localStorage.setItem(STORAGE_KEY, mode); } catch {}
    apply();
  }

  if (groupEl) {
    for (const btn of groupEl.querySelectorAll('[data-ap]')) {
      btn.addEventListener('click', () => set(btn.dataset.ap));
    }
  }
  mq?.addEventListener?.('change', () => { if (mode === 'auto') apply(); });
  apply();
  return {
    get dark() { return document.documentElement.dataset.appearance === 'dark'; },
    get mode() { return mode; },
    set,
    apply,
  };
}

export function makeSlider(el, { min = 0, max = 100, step = 1, value = min, label = '', center, onInput }) {
  el.classList.add('slider');
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  if (label) el.setAttribute('aria-label', label);
  const bipolar = center !== undefined && center > min && center < max;
  el.innerHTML = `<div class="track"></div>${bipolar ? '<div class="tick"></div>' : ''}<div class="fillbar"></div><div class="knob"></div>`;
  const fill = el.querySelector('.fillbar');
  const knob = el.querySelector('.knob');
  const tick = el.querySelector('.tick');
  const decimals = (String(step).split('.')[1] || '').length;
  const roundStep = v => {
    const snapped = step ? Math.round((v - min) / step) * step + min : v;
    return Number(clamp(snapped, min, max).toFixed(decimals));
  };

  const centerPct = bipolar ? ((center - min) / (max - min)) * 100 : 0;
  if (tick) tick.style.left = centerPct + '%';

  let val = roundStep(value);
  let activeId = null;

  function render() {
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    knob.style.left = pct + '%';
    if (bipolar) {
      const lo = Math.min(pct, centerPct), hi = Math.max(pct, centerPct);
      fill.style.left = lo + '%';
      fill.style.width = (hi - lo) + '%';
    } else {
      fill.style.left = '-10px';
      fill.style.width = `calc(${pct}% + 10px)`;
    }
    el.setAttribute('aria-valuenow', String(val));
  }

  function updateFromEvent(e) {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const ratio = clamp((e.clientX - r.left) / r.width, 0, 1);
    const next = roundStep(min + ratio * (max - min));
    if (next !== val) {
      val = next;
      render();
      onInput?.(val);
    }
  }

  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    try { el.setPointerCapture(e.pointerId); } catch {}
    activeId = e.pointerId;
    el.classList.add('dragging');
    updateFromEvent(e);
    e.stopPropagation();
  });
  el.addEventListener('pointermove', e => {
    if (activeId !== e.pointerId) return;
    updateFromEvent(e);
  });
  function end(e) {
    if (activeId !== e.pointerId) return;
    activeId = null;
    el.classList.remove('dragging');
  }
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, end);
  el.addEventListener('keydown', e => {
    const delta = step || (max - min) / 20;
    let next = val;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = roundStep(val + delta);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = roundStep(val - delta);
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    else return;
    e.preventDefault();
    if (next !== val) {
      val = next;
      render();
      onInput?.(val);
    }
  });

  render();
  return {
    set(v) { val = roundStep(v); render(); },
    get value() { return val; },
  };
}

export function makeSeg(el, onChange) {
  const thumb = el.querySelector('.thumb');
  const btns = [...el.querySelectorAll('button')];
  el.setAttribute('role', 'tablist');

  function place() {
    const active = btns.find(b => b.getAttribute('aria-selected') === 'true') || btns[0];
    if (!active || !active.offsetWidth) return;
    thumb.style.left = active.offsetLeft + 'px';
    thumb.style.width = active.offsetWidth + 'px';
  }

  btns.forEach((btn, i) => {
    btn.setAttribute('role', 'tab');
    btn.addEventListener('click', () => {
      btns.forEach(b => b.setAttribute('aria-selected', String(b === btn)));
      place();
      onChange?.(btn.dataset.v ?? btn.textContent, i, btn);
    });
  });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
  ro?.observe(el);
  requestAnimationFrame(place);

  return {
    select(match) {
      btns.forEach((b, i) => {
        const hit = typeof match === 'number' ? i === match : (b.dataset.v === match || b.textContent === match);
        b.setAttribute('aria-selected', String(hit));
      });
      place();
    },
    place,
  };
}

export function makeSwitch(btn, initial, onChange) {
  btn.classList.add('switch');
  btn.setAttribute('role', 'switch');
  btn.setAttribute('aria-checked', String(!!initial));
  let flashTimer;
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', String(next));
    btn.classList.add('glassing');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => btn.classList.remove('glassing'), 260);
    onChange?.(next);
  });
  return {
    set(v) { btn.setAttribute('aria-checked', String(!!v)); },
  };
}

let toastTimer;
export function showToast(el, text) {
  if (!el) return;
  const label = el.querySelector('.toast-text') || el;
  label.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
}
