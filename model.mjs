export const PAGE = { width: 1200, height: 900 };
export const TOOLS = {
  pen: { label: 'Bút kỹ thuật', color: '#253b55', size: 3, opacity: 1 },
  pencil: { label: 'Bút chì', color: '#48505b', size: 2.2, opacity: .74 },
  marker: { label: 'Highlight', color: '#ebbe48', size: 22, opacity: .36 },
};
export const COLORS = ['#253b55', '#2f70b2', '#b7463e', '#ebbe48', '#41806a', '#58505e'];
export const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function makeLayer(name) {
  return { id: uid(), name, visible: true, locked: false, opacity: 1, strokes: [] };
}

export function makePage(title = 'Bản phác mới') {
  const layer = makeLayer('Phác thảo');
  return { id: uid(), title, updated: Date.now(), grid: true, layers: [layer], active: layer.id, background: null };
}

export function fitView(width, height, pageWidth, pageHeight, margin) {
  const scale = Math.max(.01, Math.min((width - 2 * margin) / pageWidth, (height - 2 * margin) / pageHeight));
  return { scale, x: (width - pageWidth * scale) / 2, y: (height - pageHeight * scale) / 2 };
}

export const toPage = (point, view) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });
export const onPage = ({ x, y }) => x >= 0 && y >= 0 && x <= PAGE.width && y <= PAGE.height;

export function zoomAt(view, point, scale) {
  const anchor = toPage(point, view);
  return { scale, x: point.x - anchor.x * scale, y: point.y - anchor.y * scale };
}

export function imageFit(pageWidth, pageHeight, width, height) {
  const scale = Math.min(pageWidth / width, pageHeight / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (pageWidth - w) / 2, y: (pageHeight - h) / 2, width: w, height: h };
}

function lineDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared, 0, 1) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function strokeHit(stroke, point, radius) {
  const distance = radius + stroke.size / 2;
  return stroke.points.some((end, index, points) => lineDistance(point, points[index - 1] ?? end, end) <= distance);
}

export function segmentHits(stroke, from, to, radius) {
  if (strokeHit(stroke, from, radius) || strokeHit(stroke, to, radius)) return true;
  const delta = radius + stroke.size / 2;
  return stroke.points.some((end, index, points) => {
    if (lineDistance(end, from, to) <= delta) return true;
    if (!index) return false;
    const start = points[index - 1];
    const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    return cross(from, to, start) * cross(from, to, end) < 0 && cross(start, end, from) * cross(start, end, to) < 0;
  });
}

export function editHistory(initial) {
  let current = initial;
  const undo = [];
  const redo = [];
  return {
    get current() { return current; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    push(next) {
      if (next === current) return false;
      undo.push(current);
      if (undo.length > 70) undo.shift();
      current = next;
      redo.length = 0;
      return true;
    },
    undo() {
      if (!undo.length) return current;
      redo.push(current);
      current = undo.pop();
      return current;
    },
    redo() {
      if (!redo.length) return current;
      undo.push(current);
      current = redo.pop();
      return current;
    },
  };
}

export const makeBackup = (page) => ({ format: 'kitras-sketch', version: 1, page });

export function readBackup({ format, version, page } = {}) {
  const finite = (value, a, b) => Number.isFinite(value) && value >= a && value <= b;
  const text = (value, max = 90) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  const bool = (value) => typeof value === 'boolean';
  const opacity = (value) => finite(value, 0, 1);
  const ids = new Set();
  let totalPoints = 0;
  const validateStroke = (stroke) => {
    if (!stroke || !text(stroke.id) || !Object.hasOwn(TOOLS, stroke.tool) || !/^#[0-9a-f]{6}$/i.test(stroke.color) ||
        !finite(stroke.size, .5, 60) || !opacity(stroke.opacity) || !Array.isArray(stroke.points) || !stroke.points.length) return false;
    totalPoints += stroke.points.length;
    return totalPoints <= 1_000_000 && stroke.points.every((p) => p && finite(p.x, 0, PAGE.width) && finite(p.y, 0, PAGE.height));
  };
  const validateLayer = (layer) => {
    if (!layer || !text(layer.id) || ids.has(layer.id) || !text(layer.name) || !bool(layer.visible) ||
        !bool(layer.locked) || !opacity(layer.opacity) || !Array.isArray(layer.strokes)) return false;
    ids.add(layer.id);
    const strokes = new Set();
    return layer.strokes.every((stroke) => {
      if (!validateStroke(stroke) || strokes.has(stroke.id)) return false;
      strokes.add(stroke.id);
      return true;
    });
  };
  const bg = page?.background;
  const validBg = bg === null || (bg && text(bg.name, 250) && bool(bg.visible) && opacity(bg.opacity) &&
    typeof bg.data === 'string' && bg.data.length <= 12_000_000 && /^data:image\/(png|jpeg);base64,[a-z0-9+/]+=*$/i.test(bg.data));
  if (format !== 'kitras-sketch' || version !== 1 || !page || !text(page.title) || !bool(page.grid) || !validBg ||
      !Array.isArray(page.layers) || !page.layers.length || page.layers.length > 40 || !page.layers.every(validateLayer)) {
    throw new Error('Tệp KITRAS bị lỗi hoặc chưa được hỗ trợ.');
  }
  return {
    title: page.title, grid: page.grid, layers: page.layers, id: uid(), updated: Date.now(),
    active: ids.has(page.active) ? page.active : page.layers.at(-1).id,
    background: bg ? { id: uid(), data: bg.data, name: bg.name, opacity: bg.opacity, visible: bg.visible } : null,
  };
}
