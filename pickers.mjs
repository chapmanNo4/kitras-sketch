// Lucian UX/UI Prompt #460 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#460
export function penPicker(root, onSelect) {
  const fab = root.querySelector('.u460-fab');
  const group = root.querySelector('.u460-ic');
  const goo = root.querySelector('.u460-goo');
  const fabBlob = root.querySelector('.u460-bb.is-fab');
  const currentIcon = fab.querySelector('.u460-current use');
  const blobs = [...root.querySelectorAll('.u460-bb:not(.is-fab)')];
  const choices = [...group.querySelectorAll('button')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const offsets = choices.map((_, index) => (80 + index * 58) + 'px');
  let open = false;
  let effectTimer;
  let closeTimer;

  function clearEffect() {
    root.classList.remove('has-effect');
    goo.style.filter = '';
  }

  function setOpen(value, focusFab = false) {
    if (open === value) return;
    clearTimeout(effectTimer);
    clearTimeout(closeTimer);
    open = value;
    root.classList.toggle('is-open', open);
    fab.setAttribute('aria-expanded', String(open));
    group.setAttribute('aria-hidden', String(!open));
    choices.forEach((choice, index) => {
      const offset = open ? offsets[index] : '0px';
      choice.style.setProperty('--u460-tx', offset);
      blobs[index].style.setProperty('--u460-tx', offset);
      blobs[index].classList.remove('is-hov');
      choice.tabIndex = open ? 0 : -1;
    });
    if (open) {
      root.classList.add('has-effect');
      goo.style.filter = reducedMotion.matches ? '' : 'url(#kitras-pen-goo)';
    } else {
      effectTimer = setTimeout(clearEffect, reducedMotion.matches ? 0 : 900);
    }
    if (!reducedMotion.matches && fabBlob.animate) {
      fabBlob.animate(
        [{transform:'scale(1)'}, {transform:open?'scale(.86)':'scale(.9)', offset:.3},
         {transform:'scale(1.06)', offset:.65}, {transform:'scale(1)'}],
        {duration:560, easing:'ease-out'}
      );
    }
    if (!open && focusFab) fab.focus({preventScroll:true});
  }

  fab.addEventListener('click', () => setOpen(!open));
  function select(choice) {
    const label = 'Chọn bút ' + choice.getAttribute('aria-label');
    fab.dataset.brush = choice.dataset.pen;
    currentIcon.setAttribute('href', choice.querySelector('use').getAttribute('href'));
    fab.setAttribute('aria-label', label);
    fab.title = label;
    for (const item of choices) item.setAttribute('aria-pressed', String(item === choice));
  }

  function dismiss() {
    setOpen(false);
    clearTimeout(effectTimer);
    clearEffect();
  }
  choices.forEach((choice, index) => {
    for (const event of ['pointerenter', 'focus']) choice.addEventListener(event, () => {
      if (open) blobs[index].classList.add('is-hov');
    });
    for (const event of ['pointerleave', 'blur']) choice.addEventListener(event, () => blobs[index].classList.remove('is-hov'));
    choice.addEventListener('click', () => {
      if (!open) return;
      const restoreFocus = document.activeElement === choice;
      select(choice);
      onSelect(choice.dataset.pen);
      const position = 'translateX(' + offsets[index] + ')';
      if (!reducedMotion.matches && blobs[index].animate) {
        blobs[index].animate(
          [{transform:position+' scale(1.1)'}, {transform:position+' scale(1.28)'}, {transform:position+' scale(1)'}],
          {duration:260, easing:'ease-out'}
        );
      }
      clearTimeout(closeTimer);
      if (reducedMotion.matches) setOpen(false, restoreFocus);
      else closeTimer = setTimeout(() => setOpen(false, restoreFocus), 200);
    });
  });
  root.addEventListener('keydown', event => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
      return;
    }
    if (!/^Arrow(Left|Up|Right|Down)$/.test(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const index = choices.indexOf(document.activeElement);
    const next = index < 0 && direction < 0 ? choices.length - 1 : (index + direction + choices.length) % choices.length;
    choices[next].focus({preventScroll:true});
  });
  root.addEventListener('focusout', event => {
    if (open && event.relatedTarget && !root.contains(event.relatedTarget)) setOpen(false);
  });
  document.addEventListener('pointerdown', event => {
    if (open && !root.contains(event.target)) setOpen(false);
  });
  return {
    dismiss,
    sync(pen) {
      if (fab.dataset.brush !== pen) {
        const choice = choices.find(button => button.dataset.pen === pen);
        if (choice) select(choice);
      }
    },
  };
}

// Lucian UX/UI Prompt #479 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#479
export function colorPicker(root, onColor, onSave) {
  var sv = root.querySelector('.u479-sv'), hue = root.querySelector('.u479-hue');
  var hs = sv.querySelector('.u479-h'), hh = hue.querySelector('.u479-h'), pv = root.querySelector('.u479-pv');
  var hxw = root.querySelector('.u479-hx'), hx = hxw.querySelector('input');
  var quick = root.querySelector('.u479-quick'), more = root.querySelector('.u479-saved');
  var save = root.querySelector('.u479-save'), status = root.querySelector('.u479-status');
  var palette = new Set(), paletteKey = '', activeHex = '';
  var syncing = false;
  var T = { s: 'Bão hòa ', v: ', độ sáng ' };
  var H = 0, S = 0, V = 0;
  function makeSwatch(h6) {
    var item = document.createElement('li'), button = document.createElement('button');
    button.type = 'button';
    button.className = 'u479-sw';
    button.dataset.hex = h6;
    button.setAttribute('aria-label', 'Màu #' + h6);
    button.style.setProperty('--u479-s', '#' + h6);
    item.append(button);
    return item;
  }
  function updateSwatches() {
    root.querySelectorAll('[data-hex]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.hex === activeHex));
    });
    save.disabled = palette.has(activeHex);
    save.textContent = 'Lưu màu';
  }
  function hsv2rgb(h, s, v) {
    var f = function (n) { var k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)].map(function (x) { return Math.round(x * 255); });
  }
  function rgb2hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
  }
  function hex(rgb) { return rgb.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').toUpperCase(); }
  function lum(rgb) { var c = rgb.map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function draw(fromInput) {
    var rgb = hsv2rgb(H, S, V), h6 = hex(rgb), c = '#' + h6;
    root.style.setProperty('--u479-c', c);
    sv.style.setProperty('--u479-hc', '#' + hex(hsv2rgb(H, 1, 1)));
    hs.style.setProperty('--u479-x', S.toFixed(4)); hs.style.setProperty('--u479-y', (1 - V).toFixed(4));
    hh.style.setProperty('--u479-x', (H / 360).toFixed(4));
    hh.style.setProperty('--u479-c', '#' + hex(hsv2rgb(H, 1, 1)));
    var L = lum(rgb);
    pv.style.setProperty('--u479-fg', (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#16151B' : '#FFFFFF');
    if (!fromInput) hx.value = h6;
    pv.setAttribute('aria-label', 'Mẫu màu ' + c);
    hs.setAttribute('aria-valuenow', String(Math.round(S * 100)));
    hs.setAttribute('aria-valuetext', T.s + Math.round(S * 100) + '%' + T.v + Math.round(V * 100) + '%');
    hh.setAttribute('aria-valuenow', String(Math.round(H)));
    if (activeHex !== h6) {
      activeHex = h6;
      updateSwatches();
      if (!syncing) onColor(c);
    }
  }
  function setHex(h6, fromInput) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h6);
    if (!m) return false;
    var s = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    var hsv = rgb2hsv(parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16));
    if (hsv[1] > 0 && hsv[2] > 0) H = hsv[0];
    S = hsv[1]; V = hsv[2];
    draw(fromInput);
    return true;
  }
  function dragger(area, handle, apply) {
    var on = false, x0 = 0, y0 = 0;
    function at(e) { var r = area.getBoundingClientRect(); apply(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))); draw(); }
    area.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      on = true; x0 = e.clientX; y0 = e.clientY;
      handle.classList.add('is-press');
      try { area.setPointerCapture(e.pointerId); } catch (er) {  }
      at(e);
      handle.focus({ preventScroll: true });
      e.preventDefault();
    });
    area.addEventListener('pointermove', function (e) {
      if (!on) return;
      if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) > 3) handle.classList.add('is-drag');
      at(e);
    });
    function end() { if (!on) return; on = false; handle.classList.remove('is-press', 'is-drag'); }
    area.addEventListener('pointerup', end);
    area.addEventListener('pointercancel', end);
    area.addEventListener('lostpointercapture', end);
  }
  dragger(sv, hs, function (x, y) { S = x; V = 1 - y; });
  dragger(hue, hh, function (x) { H = Math.min(359.9, x * 360); });
  function keys(e, step) {
    var k = e.shiftKey ? 10 : 1, d = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.key];
    if (!d && e.key !== 'Home' && e.key !== 'End') return null;
    e.preventDefault();
    return d || (e.key === 'Home' ? [-1000, -1000] : [1000, 1000]);
  }
  hs.addEventListener('keydown', function (e) {
    var d = keys(e); if (!d) return;
    S = Math.max(0, Math.min(1, S + d[0] / 100)); V = Math.max(0, Math.min(1, V + d[1] / 100)); draw();
  });
  hh.addEventListener('keydown', function (e) {
    var d = keys(e); if (!d) return;
    H = Math.max(0, Math.min(359, H + d[0] + d[1])); draw();
  });
  hx.addEventListener('input', function () { hxw.classList.remove('is-bad'); if (/^#?[0-9a-f]{6}$/i.test(hx.value.trim())) setHex(hx.value.trim(), true); });
  function commit() {
    if (!setHex(hx.value.trim(), false)) { hxw.classList.remove('is-bad'); void hxw.offsetWidth; hxw.classList.add('is-bad'); draw(); }
  }
  hx.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  hx.addEventListener('blur', commit);
  root.addEventListener('click', function (event) {
    var swatch = event.target.closest('[data-hex]');
    if (swatch) setHex(swatch.dataset.hex, false);
  });
  save.addEventListener('click', function () {
    if (palette.has(activeHex)) return;
    onSave('#' + activeHex);
    status.textContent = 'Đã lưu màu #' + activeHex;
    const swatch = more.querySelector('[data-hex="' + activeHex + '"]');
    if (swatch) {
      more.scrollLeft = 0;
      swatch.focus({preventScroll:true});
    }
  });
  return {
    sync(color, colors) {
      const swatches = colors.map(value => value.slice(1).toUpperCase());
      const nextKey = swatches.join(',');
      if (paletteKey !== nextKey) {
        paletteKey = nextKey;
        palette = new Set(swatches);
        quick.replaceChildren(...swatches.slice(0, 3).map(makeSwatch));
        more.replaceChildren(...swatches.slice(3).map(makeSwatch));
      }
      if (activeHex !== color.slice(1).toUpperCase()) {
        syncing = true;
        setHex(color, false);
        syncing = false;
      }
      updateSwatches();
    },
  };
}
