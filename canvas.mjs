import { TwoFingerTap, clamp, fitView, imageFit, matchGuide, onPage, paperSize, segmentHits, toPage, uid, zoomAt } from './model.mjs';
import { collectRegion } from './hatch.mjs';

function inkPath(ctx, points, size) {
  const radius = (p) => size * (.19 + .47 * (p.pressure ?? .5));
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const r = radius(p);
    ctx.moveTo(p.x + r, p.y);
    ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
    const a = points[i - 1];
    if (!a) continue;
    const length = Math.hypot(p.x - a.x, p.y - a.y);
    if (length < .001) continue;
    const nx = (a.y - p.y) / length;
    const ny = (p.x - a.x) / length;
    const ar = radius(a);
    ctx.moveTo(a.x - nx * ar, a.y - ny * ar);
    ctx.lineTo(p.x - nx * r, p.y - ny * r);
    ctx.lineTo(p.x + nx * r, p.y + ny * r);
    ctx.lineTo(a.x + nx * ar, a.y + ny * ar);
    ctx.closePath();
  }
}

function markerPath(ctx, points, size) {
  const x = size * .43;
  const y = -size * .34;
  const w = size * .085;
  const h = size * .105;
  const corners = [[x + w, y + h], [-x + w, -y + h], [-x - w, -y - h], [x - w, y - h]];
  const polygon = (coords) => {
    for (let i = 0; i < coords.length; i += 1) {
      const [a,b] = coords[i];
      if (!i) ctx.moveTo(a,b); else ctx.lineTo(a,b);
    }
    ctx.closePath();
  };
  for (const [i, point] of points.entries()) {
    polygon(corners.map(([a,b]) => [point.x+a, point.y+b]));
    if (!i) continue;
    const prev = points[i - 1];
    for (const [j,[ax,ay]] of corners.entries()) {
      const [bx,by] = corners[(j + 1) % 4];
      const cross = (bx - ax) * (point.y - prev.y) - (by - ay) * (point.x - prev.x);
      if (cross >= 0) polygon([[prev.x+ax,prev.y+ay],[prev.x+bx,prev.y+by],[point.x+bx,point.y+by],[point.x+ax,point.y+ay]]);
      else polygon([[prev.x+bx,prev.y+by],[prev.x+ax,prev.y+ay],[point.x+ax,point.y+ay],[point.x+bx,point.y+by]]);
    }
  }
}

function drawStroke(ctx, stroke) {
  const points = stroke.points;
  ctx.save();
  ctx.globalAlpha *= stroke.opacity;
  ctx.fillStyle = ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (stroke.tool === 'ink' || stroke.tool === 'marker' && stroke.nib === 'chisel') {
    if (stroke.tool === 'ink') inkPath(ctx, points, stroke.size);
    else markerPath(ctx, points, stroke.size);
    ctx.fill();
  } else if (points.length === 1) {
    ctx.arc(points[0].x, points[0].y, stroke.size / 2, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawGrid(ctx, { width, height }) {
  for (const [step, color, width] of [[30, '#e7edf2', .75], [150, '#d6e1ea', 1.05]]) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (let x = step; x < width; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
    for (let y = step; y < height; y += step) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
    ctx.stroke();
  }
}

let buffer;

function drawHatch(ctx, hatch, size) {
  ctx.save();
  ctx.beginPath();
  for (const [y, left, right] of hatch.runs) ctx.rect(left, y, right - left, 1);
  ctx.clip();
  ctx.globalAlpha *= .60;
  ctx.strokeStyle = hatch.color;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  for (let x = -size.height; x <= size.width; x += 11) {
    ctx.moveTo(x, size.height);
    ctx.lineTo(x + size.height, 0);
  }
  ctx.stroke();
  ctx.restore();
}

function drawRaster(ctx, image, size, opacity) {
  const fitted = imageFit(size.width, size.height, image.naturalWidth, image.naturalHeight);
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.drawImage(image, fitted.x, fitted.y, fitted.width, fitted.height);
  ctx.restore();
}

function drawPage(ctx, page, image, options = {}) {
  const size = paperSize(page);
  if (options.paper !== false) {
    ctx.fillStyle = '#fffefa';
    ctx.fillRect(0, 0, size.width, size.height);
  }
  if (image && page.background?.visible && options.image !== false) {
    drawRaster(ctx, image, size, page.background.opacity);
  }
  if (page.grid && options.grid !== false) drawGrid(ctx, size);

  for (const layer of page.layers) {
    if (!layer.visible || !layer.opacity) continue;
    const omitted = layer.id === page.active ? options.erased : null;
    if (layer.opacity === 1) {
      for (const hatch of layer.hatches ?? []) drawHatch(ctx, hatch, size);
      for (const stroke of layer.strokes) if (!omitted?.has(stroke.id)) drawStroke(ctx, stroke);
      continue;
    }
    buffer ??= document.createElement('canvas');
    const density = clamp(Math.abs(ctx.getTransform().a), 1, 2);
    const width = Math.ceil(size.width * density);
    const height = Math.ceil(size.height * density);
    if (buffer.width !== width || buffer.height !== height) {
      buffer.width = width;
      buffer.height = height;
    }
    const layerContext = buffer.getContext('2d');
    layerContext.setTransform(1, 0, 0, 1, 0, 0);
    layerContext.clearRect(0, 0, width, height);
    layerContext.setTransform(width / size.width, 0, 0, height / size.height, 0, 0);
    for (const hatch of layer.hatches ?? []) drawHatch(layerContext, hatch, size);
    for (const stroke of layer.strokes) if (!omitted?.has(stroke.id)) drawStroke(layerContext, stroke);
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(buffer, 0, 0, size.width, size.height);
    ctx.restore();
  }
}

export function exportCanvas(page, image, { scale = 1, ...options } = {}) {
  const size = paperSize(page);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / size.width, canvas.height / size.height);
  drawPage(ctx, page, image, options);
  return canvas;
}

export function findHatch(page, image, point) {
  const size = paperSize(page);
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.ceil(size.width);
  const height = canvas.height = Math.ceil(size.height);
  const ctx = canvas.getContext('2d', { willReadFrequently:true });
  const boundary = new Uint8Array(width * height);
  if (image && page.background?.visible && page.background.opacity > 0) {
    drawRaster(ctx, image, size, 1);
    const rgba = ctx.getImageData(0,0,width,height).data;
    for (let i = 0; i < boundary.length; i += 1) {
      const j = i * 4;
      if (rgba[j+3] >= 150 && (.21 * rgba[j] + .72 * rgba[j+1] + .07 * rgba[j+2]) < 142) boundary[i] = 1;
    }
    ctx.clearRect(0,0,width,height);
  }
  for (const layer of page.layers) if (layer.visible && layer.opacity) {
    for (const stroke of layer.strokes) drawStroke(ctx, { ...stroke, opacity: 1, size: Math.max(1.5, stroke.size) });
  }
  const rgba = ctx.getImageData(0,0,width,height).data;
  for (let i = 0; i < boundary.length; i += 1) if (rgba[i*4+3] >= 72) boundary[i] = 1;
  return collectRegion(boundary,width,height,point.x,point.y);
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
  const tap = new TwoFingerTap();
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
      const size = paperSize(page);
      const clear = (ctx) => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width * dpr + 1, height * dpr + 1);
        ctx.setTransform(view.scale * dpr, 0, 0, view.scale * dpr, view.x * dpr, view.y * dpr);
        ctx.beginPath();
        ctx.rect(0, 0, size.width, size.height);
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
    const size = paperSize(hooks.state().page);
    paper.style.width = `${size.width}px`;
    paper.style.height = `${size.height}px`;
    paper.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    hooks.zoom(Math.round(100 * view.scale / initialScale));
    hooks.view(view, width, height);
    draw(true);
  }

  function fit() {
    const size = paperSize(hooks.state().page);
    const next = fitView(width, height, size.width, size.height, width < 640 ? 33 : 46);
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
    tap.cancel();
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
      tap.down(event.pointerId, position, event.timeStamp);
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
    const pointTool = tool === 'hatch' || tool === 'calibrate';
    if (event.pointerType === 'touch' && !fingers && !pointTool) return;
    const size = paperSize(page);
    const raw = toPage(position, view);
    if (!onPage(raw, size)) return;
    if (pointTool) {
      draft = { id: event.pointerId, type: event.pointerType, pick: tool, origin: position };
      return;
    }
    const point = tool === 'pen' ? matchGuide(raw, page.guides, 7 / view.scale) : raw;
    const layer = page.layers.find((item) => item.id === page.active);
    if (!layer?.visible || layer.locked || !layer.opacity) {
      hooks.blocked();
      return;
    }
    draft = { id: event.pointerId, type: event.pointerType, layer, last: point, stamp: event.timeStamp,
      guides: tool === 'pen' ? page.guides : [], size };
    if (tool === 'eraser') {
      draft.erased = new Set();
      erase(point, point);
    } else {
      if (tool === 'ink') point.pressure = event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : .55;
      draft.stroke = { id: uid(), tool, color: preset.color, size: preset.size, opacity: preset.opacity, points: [point] };
      if (tool === 'marker') draft.stroke.nib = 'chisel';
      draw(false);
    }
  });

  function record(event, ending = false) {
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) {
      const coords = toPage(relative(sample), view);
      const bounded = { x: clamp(coords.x, 0, draft.size.width), y: clamp(coords.y, 0, draft.size.height) };
      const point = draft.guides.length ? matchGuide(bounded, draft.guides, 7 / view.scale) : bounded;
      if (draft.erased) erase(draft.last, point);
      else {
        const distance = Math.hypot(point.x - draft.last.x, point.y - draft.last.y);
        if (draft.stroke.tool === 'ink') {
          const speed = distance * view.scale / Math.max(1,sample.timeStamp - draft.stamp);
          const last = draft.last.pressure ?? .55;
          point.pressure = ending ? last : draft.type === 'pen' && sample.pressure > 0 ? clamp(sample.pressure,0,1)
            : .55 * last + .45 * clamp(.81 - .49 * speed, .22, .78);
        }
        if (distance > .15) draft.stroke.points.push(point);
      }
      draft.last = point;
      draft.stamp = sample.timeStamp;
    }
    draw(false);
  }

  overlay.addEventListener('pointermove', (event) => {
    const position = relative(event);
    if (touches.has(event.pointerId)) { touches.set(event.pointerId, position); tap.move(event.pointerId, position); }
    if (pinch && touches.size >= 2) {
      const { mid, gap } = touchPair();
      if (!pinch.moved && Math.abs(gap-pinch.gap) < 7 && Math.hypot(mid.x-pinch.mid.x,mid.y-pinch.mid.y) < 7) return;
      pinch.moved = true;
      const scale = clamp(pinch.view.scale * gap / pinch.gap, initialScale * .55, initialScale * 7);
      const anchored = zoomAt(pinch.view, pinch.mid, scale);
      updateView({ scale, x: anchored.x + mid.x - pinch.mid.x, y: anchored.y + mid.y - pinch.mid.y });
    } else if (pan?.id === event.pointerId) {
      updateView({ ...pan.view, x: pan.view.x + position.x - pan.origin.x, y: pan.view.y + position.y - pan.origin.y });
    } else if (draft?.id === event.pointerId && !draft.pick) record(event);
  });

  function finish(event, commit) {
    if (touches.delete(event.pointerId)) {
      const undo = tap.up(event.pointerId, relative(event), event.timeStamp, !commit);
      if (touches.size < 2) pinch = null;
      else if (pinch) pinch = { ...touchPair(), view: { ...view } };
      if (undo) { hooks.undo(); return; }
    }
    if (pan?.id === event.pointerId) pan = null;
    if (draft?.id !== event.pointerId) return;
    if (draft.pick) {
      const position = relative(event);
      const { pick, origin } = draft;
      draft = null;
      const point = toPage(position, view);
      if (commit && Math.hypot(origin.x-position.x, origin.y-position.y) < 10 && onPage(point,paperSize(hooks.state().page))) hooks.pick(pick,point);
      return;
    }
    if (commit) record(event, true);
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
