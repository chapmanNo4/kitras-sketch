import { clamp, mmPerUnit, paperSize, rulerSpacing, toPage, uid } from './model.mjs';

const THICKNESS = 26;
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });

export function precisionOverlay(stage, horizontal, vertical, guides, points, commit) {
  let view;
  let page;
  let width = 0;
  let height = 0;
  let picks = [];
  let moving;
  let handles = [];
  let selectedGuide;

  function paintRuler(canvas, axis) {
    const density = Math.min(2, window.devicePixelRatio || 1);
    const h = axis === 'x';
    const length = h ? width : height;
    const surfaceWidth = h ? length : THICKNESS;
    const surfaceHeight = h ? THICKNESS : length;
    const w = Math.ceil(surfaceWidth * density), t = Math.ceil(surfaceHeight * density);
    if (canvas.width !== w || canvas.height !== t) { canvas.width = w; canvas.height = t; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(density,0,0,density,0,0);
    ctx.fillStyle = '#f6f8fb';
    ctx.fillRect(0,0,surfaceWidth,surfaceHeight);
    ctx.strokeStyle = '#b7c6d7';
    ctx.beginPath();
    if (h) { ctx.moveTo(0,THICKNESS-.5); ctx.lineTo(length,THICKNESS-.5); }
    else { ctx.moveTo(THICKNESS-.5,0); ctx.lineTo(THICKNESS-.5,length); }
    ctx.stroke();
    if (!page || !view || length <= THICKNESS) return;

    const factor = view.scale / mmPerUnit(page);
    const major = rulerSpacing(mmPerUnit(page),view.scale,page.unit);
    const minor = major / 10;
    const start = Math.ceil((THICKNESS - view[axis]) / factor / minor);
    const end = Math.floor((length - view[axis]) / factor / minor);
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillStyle = '#314c69';
    ctx.strokeStyle = '#7890a9';
    ctx.beginPath();
    for (let i = start; i <= end; i += 1) {
      const at = Math.round(view[axis] + i * minor * factor) + .5;
      const tick = i % 10 === 0 ? 10 : i % 5 === 0 ? 7 : 4;
      if (h) { ctx.moveTo(at,THICKNESS-tick); ctx.lineTo(at,THICKNESS); }
      else { ctx.moveTo(THICKNESS-tick,at); ctx.lineTo(THICKNESS,at); }
      if (tick !== 10) continue;
      const label = format.format(i * minor / (page.unit === 'cm' ? 10 : 1));
      if (h) ctx.fillText(label,at+3,12);
      else {
        ctx.save(); ctx.translate(11,at+3); ctx.rotate(Math.PI/2); ctx.fillText(label,0,0); ctx.restore();
      }
    }
    ctx.stroke();
  }

  function local(event) {
    const box = stage.getBoundingClientRect();
    return { x:event.clientX-box.left, y:event.clientY-box.top };
  }

  function start(event, axis, guide) {
    if (!page || !view || event.button !== 0 || moving) return;
    const current = event.currentTarget;
    current.setPointerCapture(event.pointerId);
    moving = { axis, guide, pointer: event.pointerId, origin: local(event), where: local(event) };
    if (guide) event.stopPropagation();
    positionGuides();
  }

  function positionGuides() {
    if (!view || !page) return;
    function project(line, guide) {
      const position = view[guide.axis] + guide.value * view.scale;
      const visible = position >= THICKNESS && position < (guide.axis === 'x' ? width : height);
      if (guide.axis === 'x') line.style.left = `${position}px`;
      else line.style.top = `${position}px`;
      line.hidden = !visible;
    }
    for (const { line, handle, guide } of handles) {
      project(line, guide);
      project(handle, guide);
      if (moving?.guide?.id === guide.id) line.hidden = true;
    }
    const selected = handles.find(({ guide }) => guide.id === selectedGuide);
    removeButton.hidden = !selected || selected.handle.hidden || !!moving;
    if (selected && !removeButton.hidden) {
      const { axis, value } = selected.guide;
      const at = view[axis] + value * view.scale;
      const x = axis === 'x' ? clamp(at + 9, THICKNESS + 6, width - removeButton.offsetWidth - 6) : THICKNESS + 8;
      const y = axis === 'y' ? clamp(at - 17, THICKNESS + 6, height - removeButton.offsetHeight - 6) : THICKNESS + 8;
      removeButton.style.left = x + 'px';
      removeButton.style.top = y + 'px';
    }
    ghost.hidden = !moving;
    if (moving) {
      ghost.className = `guide-line guide-${moving.axis} dragging`;
      project(ghost, { axis:moving.axis, value:toPage(moving.where,view)[moving.axis] });
    }
  }

  function watch(el) {
    el.addEventListener('pointermove', (e) => {
      if (moving?.pointer !== e.pointerId) return;
      moving.where = local(e);
      positionGuides();
    });
    function finish(e, canceled) {
      if (moving?.pointer !== e.pointerId) return;
      const { axis, guide, origin } = moving;
      moving = undefined;
      positionGuides();
      if (canceled) return;
      const where = local(e);
      if (!guide && (where.x < THICKNESS || where.y < THICKNESS)) return;
      if (Math.hypot(where.x-origin.x,where.y-origin.y) < 3) {
        if (guide) {
          selectedGuide = guide.id;
          positionGuides();
        }
        return;
      }
      const size = paperSize(page);
      const raw = toPage(where,view)[axis];
      const max = axis === 'x' ? size.width : size.height;
      if (raw < -10 || raw > max + 10) return;
      const next = { id:guide?.id ?? uid(), axis, value:clamp(raw,0,max) };
      if (guide) commit(page.guides.map((item) => item.id === guide.id ? next : item));
      else if (page.guides.length < 80) commit([...page.guides,next]);
    }
    el.addEventListener('pointerup', (e) => finish(e,false));
    el.addEventListener('pointercancel', (e) => finish(e,true));
    el.addEventListener('lostpointercapture', (e) => finish(e,true));
  }

  horizontal.addEventListener('pointerdown',(e) => start(e,'y'));
  vertical.addEventListener('pointerdown',(e) => start(e,'x'));
  watch(horizontal);
  watch(vertical);
  const ghost = document.createElement('div');
  ghost.hidden = true;
  const removeButton = document.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'guide-remove';
  removeButton.textContent = 'Xóa';
  removeButton.setAttribute('aria-label','Xóa đường gióng đã chọn');
  removeButton.hidden = true;
  function removeGuide(id) {
    selectedGuide = undefined;
    commit(page.guides.filter((guide) => guide.id !== id));
  }
  removeButton.addEventListener('click', () => {
    if (selectedGuide) removeGuide(selectedGuide);
  });
  stage.addEventListener('pointerdown', (event) => {
    if (selectedGuide && !event.target.closest('.guide-handle, .guide-remove')) {
      selectedGuide = undefined;
      positionGuides();
    }
  }, { capture:true });
  guides.append(ghost,removeButton);

  function renderGuides() {
    for (const { line,handle } of handles) { line.remove(); handle.remove(); }
    handles = (page?.guides ?? []).map((guide) => {
      const line = document.createElement('div');
      line.className = `guide-line guide-${guide.axis}`;
      const handle = document.createElement('button');
      handle.className = `guide-handle guide-${guide.axis}`;
      handle.type = 'button';
      handle.title = 'Chạm để chọn, kéo để di chuyển';
      handle.setAttribute('aria-label', `Đường căn ${guide.axis === 'x' ? 'dọc' : 'ngang'}`);
      handle.addEventListener('pointerdown',(e) => start(e,guide.axis,guide));
      handle.addEventListener('click',(e) => {
        if (e.detail !== 0) return;
        selectedGuide = guide.id;
        positionGuides();
      });
      handle.addEventListener('dblclick',() => removeGuide(guide.id));
      handle.addEventListener('keydown',(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeGuide(guide.id); } });
      watch(handle);
      guides.append(line,handle);
      return { line,handle,guide };
    });
  }

  function renderPoints() {
    points.replaceChildren(...picks.map((point,i) => {
      const marker = document.createElement('span');
      marker.className = 'scale-point';
      marker.textContent = i + 1;
      marker.style.left = `${view.x + point.x * view.scale}px`;
      marker.style.top = `${view.y + point.y * view.scale}px`;
      return marker;
    }));
  }

  function redraw() {
    if (!view || !width || !height) return;
    paintRuler(horizontal,'x');
    paintRuler(vertical,'y');
    positionGuides();
    renderPoints();
  }

  return {
    viewport(next,w,h) { view = next; width = w; height = h; redraw(); },
    document(next) {
      const guidesChanged = next?.guides !== page?.guides;
      if (next?.id !== page?.id) selectedGuide = undefined;
      page = next;
      if (guidesChanged) renderGuides();
      redraw();
    },
    points(next) { picks = next; if (view) renderPoints(); },
  };
}
