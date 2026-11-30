import { PAGE, clamp, fitView, imageFit, onPage, segmentHits, toPage, uid, zoomAt } from './model.mjs';

function drawStroke(ctx, stroke) {
  const points = stroke.points;
  ctx.save();
  ctx.globalAlpha *= stroke.opacity;
  ctx.fillStyle = ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (points.length === 1) {
    ctx.arc(points[0].x, points[0].y, stroke.size / 2, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawGrid(ctx) {
  for (const [step, color, width] of [[30, '#e7edf2', .75], [150, '#d6e1ea', 1.05]]) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (let x = step; x < PAGE.width; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, PAGE.height); }
    for (let y = step; y < PAGE.height; y += step) { ctx.moveTo(0, y); ctx.lineTo(PAGE.width, y); }
    ctx.stroke();
  }
}

let buffer;

function drawPage(ctx, page, image, options = {}) {
  if (options.paper !== false) {
    ctx.fillStyle = '#fffefa';
    ctx.fillRect(0, 0, PAGE.width, PAGE.height);
  }
  if (image && page.background?.visible && options.image !== false) {
    const fitted = imageFit(PAGE.width, PAGE.height, image.naturalWidth, image.naturalHeight);
    ctx.save();
    ctx.globalAlpha = page.background.opacity;
    ctx.drawImage(image, fitted.x, fitted.y, fitted.width, fitted.height);
    ctx.restore();
  }
  if (page.grid && options.grid !== false) drawGrid(ctx);

  for (const layer of page.layers) {
    if (!layer.visible || !layer.opacity) continue;
    const omitted = layer.id === page.active ? options.erased : null;
    if (layer.opacity === 1) {
      for (const stroke of layer.strokes) if (!omitted?.has(stroke.id)) drawStroke(ctx, stroke);
      continue;
    }
    buffer ??= document.createElement('canvas');
    const density = clamp(Math.abs(ctx.getTransform().a), 1, 2);
    const width = Math.ceil(PAGE.width * density);
    const height = Math.ceil(PAGE.height * density);
    if (buffer.width !== width || buffer.height !== height) {
      buffer.width = width;
      buffer.height = height;
    }
    const layerContext = buffer.getContext('2d');
    layerContext.setTransform(1, 0, 0, 1, 0, 0);
    layerContext.clearRect(0, 0, width, height);
    layerContext.setTransform(width / PAGE.width, 0, 0, height / PAGE.height, 0, 0);
    for (const stroke of layer.strokes) if (!omitted?.has(stroke.id)) drawStroke(layerContext, stroke);
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(buffer, 0, 0, PAGE.width, PAGE.height);
    ctx.restore();
  }
}

export function exportCanvas(page, image, { scale = 1, ...options } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE.width * scale;
  canvas.height = PAGE.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawPage(ctx, page, image, options);
  return canvas;
}

export function asBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('Không tạo được tệp ảnh.'));
  }, type, quality));
}

export function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Không đọc được ảnh. Hãy thử một tệp PNG hoặc JPEG khác.'));
    image.src = source;
  });
}

export async function readRaster(file) {
  if (file.size > 30_000_000) throw new Error('Ảnh vượt quá giới hạn 30 MB.');
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => byte === signature[index]);
  const jpeg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
  if (!png && !jpeg) throw new Error('Chọn ảnh PNG hoặc JPEG.');
  const url = URL.createObjectURL(file);
  try {
    const source = await loadImage(url);
    const limit = Math.min(1, 2048 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.naturalWidth * limit));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * limit));
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL(png ? 'image/png' : 'image/jpeg', .9);
    if (data.length > 12_000_000) throw new Error('Ảnh quá lớn để lưu. Hãy thử ảnh nhỏ hơn.');
    return { id: uid(), data, name: file.name.slice(0, 250) || 'Ảnh nền', opacity: .8, visible: true };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function drawingBoard(workspace, base, overlay, paper, hooks) {
  let width = 0;
  let height = 0;
  let dpr = 1;
  let view = { x: 0, y: 0, scale: 1 };
  let initialScale = 1;
  let frame = 0;
  let repaintBase = false;
  let draft = null;
  let pan = null;
  let pinch = null;
  const touches = new Map();
  const baseCtx = base.getContext('2d');
  const topCtx = overlay.getContext('2d');

  function draw(baseDirty) {
    repaintBase ||= baseDirty;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const { page, image } = hooks.state();
      if (!page || !width) return;
      const clear = (ctx) => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width * dpr + 1, height * dpr + 1);
        ctx.setTransform(view.scale * dpr, 0, 0, view.scale * dpr, view.x * dpr, view.y * dpr);
        ctx.beginPath();
        ctx.rect(0, 0, PAGE.width, PAGE.height);
        ctx.clip();
      };
      if (repaintBase) {
        baseCtx.save();
        clear(baseCtx);
        drawPage(baseCtx, page, image, { erased: draft?.erased });
        baseCtx.restore();
        repaintBase = false;
      }
      topCtx.save();
      clear(topCtx);
      if (draft?.stroke) {
        topCtx.globalAlpha = draft.layer.opacity;
        drawStroke(topCtx, draft.stroke);
      }
      topCtx.restore();
    });
  }

  function updateView(next) {
    view = next;
    paper.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    hooks.zoom(Math.round(100 * view.scale / initialScale));
    draw(true);
  }

  function fit() {
    const next = fitView(width, height, PAGE.width, PAGE.height, width < 640 ? 22 : 46);
    initialScale = next.scale;
    updateView(next);
  }

  new ResizeObserver(([entry]) => {
    const size = entry.contentRect;
    if (!size.width || !size.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = size.width;
    height = size.height;
    for (const canvas of [base, overlay]) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    cancel();
    fit();
  }).observe(workspace);

  const center = () => ({ x: width / 2, y: height / 2 });
  const zoom = (factor, pos = center()) => updateView(zoomAt(view, pos, clamp(view.scale * factor, initialScale * .55, initialScale * 7)));
  const relative = (event) => {
    const rect = overlay.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  function cancel() {
    const changed = !!draft?.erased?.size;
    draft = null;
    pinch = null;
    pan = null;
    touches.clear();
    draw(changed);
  }

  function erase(from, to) {
    let changed = false;
    for (const stroke of draft.layer.strokes) {
      if (!draft.erased.has(stroke.id) && segmentHits(stroke, from, to, 10 / view.scale)) {
        draft.erased.add(stroke.id);
        changed = true;
      }
    }
    if (changed) draw(true);
  }

  function touchPair() {
    const [a, b] = touches.values();
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    const { page, tool, preset, fingers } = hooks.state();
    if (!page) return;
    if (draft && event.pointerType === 'touch' && draft.type === 'pen') return;
    const position = relative(event);
    overlay.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, position);
      if (touches.size >= 2) {
        if (touches.size === 2) {
          const dirty = !!draft?.erased?.size;
          draft = null;
          pan = null;
          pinch = { ...touchPair(), view: { ...view } };
          draw(dirty);
        }
        return;
      }
    } else if (draft || pan || pinch) return;
    if (tool === 'hand' || event.button === 1) {
      pan = { id: event.pointerId, origin: position, view: { ...view } };
      return;
    }
    if (event.pointerType === 'touch' && !fingers) return;
    const point = toPage(position, view);
    if (!onPage(point)) return;
    const layer = page.layers.find((item) => item.id === page.active);
    if (!layer?.visible || layer.locked || !layer.opacity) {
      hooks.blocked();
      return;
    }
    draft = { id: event.pointerId, type: event.pointerType, layer, last: point };
    if (tool === 'eraser') {
      draft.erased = new Set();
      erase(point, point);
    } else {
      draft.stroke = { id: uid(), tool, color: preset.color, size: preset.size, opacity: preset.opacity, points: [point] };
      draw(false);
    }
  });

  function record(event) {
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) {
      const coords = toPage(relative(sample), view);
      const point = { x: clamp(coords.x, 0, PAGE.width), y: clamp(coords.y, 0, PAGE.height) };
      if (draft.erased) erase(draft.last, point);
      else if (Math.hypot(point.x - draft.last.x, point.y - draft.last.y) > .15) draft.stroke.points.push(point);
      draft.last = point;
    }
    draw(false);
  }

  overlay.addEventListener('pointermove', (event) => {
    const position = relative(event);
    if (touches.has(event.pointerId)) touches.set(event.pointerId, position);
    if (pinch && touches.size >= 2) {
      const { mid, gap } = touchPair();
      const scale = clamp(pinch.view.scale * gap / pinch.gap, initialScale * .55, initialScale * 7);
      const anchored = zoomAt(pinch.view, pinch.mid, scale);
      updateView({ scale, x: anchored.x + mid.x - pinch.mid.x, y: anchored.y + mid.y - pinch.mid.y });
    } else if (pan?.id === event.pointerId) {
      updateView({ ...pan.view, x: pan.view.x + position.x - pan.origin.x, y: pan.view.y + position.y - pan.origin.y });
    } else if (draft?.id === event.pointerId) record(event);
  });

  function finish(event, commit) {
    if (touches.delete(event.pointerId)) {
      if (touches.size < 2) pinch = null;
      else if (pinch) pinch = { ...touchPair(), view: { ...view } };
    }
    if (pan?.id === event.pointerId) pan = null;
    if (draft?.id !== event.pointerId) return;
    if (commit) record(event);
    const { layer, stroke, erased } = draft;
    draft = null;
    if (commit && (stroke || erased?.size)) hooks.commit(layer.id, stroke, erased);
    draw(!!erased?.size);
  }

  overlay.addEventListener('pointerup', (event) => finish(event, true));
  overlay.addEventListener('pointercancel', (event) => finish(event, false));
  overlay.addEventListener('lostpointercapture', (event) => finish(event, false));
  overlay.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (draft) return;
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoom(Math.exp(-delta * .002), relative(event));
  }, { passive: false });
  overlay.addEventListener('contextmenu', (event) => event.preventDefault());

  return { draw: () => draw(true), fit, zoom, cancel };
}
