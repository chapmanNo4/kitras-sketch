export const PAGE = { width: 1200, height: 900 };
export const PAPER_SIZES = { A4: [210, 297], A3: [297, 420], A2: [420, 594] };
export const TOOLS = {
  pen: { label: 'Technical', color: '#253b55', sizeMm: .35, opacity: 1 },
  pencil: { label: 'Pencil', color: '#494744', sizeMm: .65, opacity: .9 },
  marker: { label: 'Marker', color: '#ebbe48', sizeMm: 4, opacity: .38 },
};
export const LINE_STYLES = { solid:[], center:[12,2,0,2], dot:[0,2.5], dash:[4,2] };
export const COLORS = ['#253b55', '#2f70b2', '#b7463e', '#ebbe48', '#41806a', '#58505e'];
export const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function makeLayer(name) {
  return { id: uid(), name, visible: true, locked: false, opacity: 1, strokes: [], hatches: [] };
}

export function makePage(title = 'Bản phác mới', format = 'A4', orientation = 'landscape') {
  const layer = makeLayer('Phác thảo');
  return { id: uid(), title, updated: Date.now(), grid: true, layers: [layer], active: layer.id, background: null,
    paper: { format, orientation }, unit: 'mm', scale: null, guides: [] };
}

export function normalizePage(page) {
  return { ...page, paper: page.paper ?? { format: 'legacy', orientation: 'landscape' },
    unit: page.unit === 'cm' ? 'cm' : 'mm', scale: page.scale ?? null, guides: page.guides ?? [],
    layers: page.layers.map((layer) => layer.hatches ? layer : { ...layer, hatches: [] }) };
}

export function paperSize(page) {
  const format = page?.paper?.format;
  if (!Object.hasOwn(PAPER_SIZES, format)) return { ...PAGE, mmWidth: 300, mmHeight: 225 };
  const [short, long] = PAPER_SIZES[format];
  const portrait = page.paper.orientation === 'portrait';
  return portrait ? { width: short * PAGE.width / long, height: PAGE.width, mmWidth: short, mmHeight: long }
    : { width: PAGE.width, height: short * PAGE.width / long, mmWidth: long, mmHeight: short };
}

export function mmPerUnit(page) {
  if (page?.scale) return page.scale;
  const { width, mmWidth } = paperSize(page);
  return mmWidth / width;
}

export function scaleFromPoints(a, b, realMm) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const scale = realMm / distance;
  return distance >= 2 && Number.isFinite(scale) && scale >= .0001 && scale <= 100_000 ? scale : null;
}

export function rulerSpacing(mm, zoom, unit) {
  const target = 70 * mm / zoom / (unit === 'cm' ? 10 : 1);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find((value) => magnitude * value >= target);
  return step * magnitude * (unit === 'cm' ? 10 : 1);
}

export function matchGuide(point, guides, tolerance) {
  const snapped = { ...point };
  for (const axis of ['x', 'y']) {
    let nearest = tolerance;
    for (const guide of guides) {
      if (guide.axis !== axis) continue;
      const delta = Math.abs(guide.value - point[axis]);
      if (delta <= nearest) { snapped[axis] = guide.value; nearest = delta; }
    }
  }
  return snapped;
}

export class TwoFingerTap {
  fingers = new Map();
  count = 0;
  started = 0;
  valid = false;

  down(id, point, time) {
    if (!this.fingers.size) {
      this.started = time;
      this.count = 0;
      this.valid = true;
    }
    this.fingers.set(id, point);
    this.count += 1;
    if (this.count > 2 || time - this.started > 125) this.valid = false;
  }

  move(id, point) {
    const start = this.fingers.get(id);
    if (start && Math.hypot(point.x - start.x, point.y - start.y) > 9) this.valid = false;
  }

  up(id, point, time, canceled = false) {
    if (!this.fingers.has(id)) return false;
    if (canceled) this.valid = false;
    this.move(id, point);
    this.fingers.delete(id);
    return !this.fingers.size && this.count === 2 && this.valid && time - this.started <= 300;
  }

  cancel() { this.fingers.clear(); this.valid = false; }
}

export function fitView(width, height, pageWidth, pageHeight, margin) {
  const scale = Math.max(.01, Math.min((width - 2 * margin) / pageWidth, (height - 2 * margin) / pageHeight));
  return { scale, x: (width - pageWidth * scale) / 2, y: (height - pageHeight * scale) / 2 };
}

export const toPage = (point, view) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });
export const onPage = ({ x, y }, size = PAGE) => x >= 0 && y >= 0 && x <= size.width && y <= size.height;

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

export const makeBackup = (page) => ({ format: 'kitras-sketch', version: 4, page });

export function readBackup({ format, version, page } = {}) {
  const finite = (value, a, b) => Number.isFinite(value) && value >= a && value <= b;
  const text = (value, max = 90) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  const bool = (value) => typeof value === 'boolean';
  const opacity = (value) => finite(value, 0, 1);
  const ids = new Set();
  let totalPoints = 0;
  let totalRows = 0;
  const size = paperSize(page);
  const validateStroke = (stroke) => {
    if (!stroke || !text(stroke.id) || (stroke.tool !== 'ink' && !Object.hasOwn(TOOLS, stroke.tool)) || !/^#[0-9a-f]{6}$/i.test(stroke.color) ||
        !finite(stroke.size, .1, 100) || !opacity(stroke.opacity) || !Array.isArray(stroke.points) || !stroke.points.length ||
        (stroke.sizeMm !== undefined && !finite(stroke.sizeMm,.1,15)) ||
        (stroke.lineStyle !== undefined && !Object.hasOwn(LINE_STYLES, stroke.lineStyle)) ||
        (stroke.shape !== undefined && ({line:2,rectangle:5})[stroke.shape] !== stroke.points.length)) return false;
    totalPoints += stroke.points.length;
    return totalPoints <= 1_000_000 && stroke.points.every((p) => p && finite(p.x, 0, size.width) && finite(p.y, 0, size.height) &&
      (p.pressure === undefined || finite(p.pressure, 0, 1)) && (p.tilt === undefined || finite(p.tilt, 0, 1)));
  };
  const validateHatch = (hatch) => {
    if (!hatch || !text(hatch.id) || !/^#[0-9a-f]{6}$/i.test(hatch.color) || !Array.isArray(hatch.runs) || hatch.runs.length < 3) return false;
    totalRows += hatch.runs.length;
    const maxX = Math.ceil(size.width);
    const maxY = Math.ceil(size.height);
    return totalRows <= 400_000 && finite(hatch.pixels, 1, maxX * maxY) && hatch.runs.every((row) => Array.isArray(row) && row.length === 3 &&
      row.every(Number.isInteger) && finite(row[0], 1, maxY - 2) && finite(row[1], 1, maxX - 2) && finite(row[2], row[1] + 1, maxX - 1));
  };
  const validateLayer = (layer) => {
    if (!layer || !text(layer.id) || ids.has(layer.id) || !text(layer.name) || !bool(layer.visible) ||
        !bool(layer.locked) || !opacity(layer.opacity) || !Array.isArray(layer.strokes) ||
        (layer.hatches !== undefined && (!Array.isArray(layer.hatches) || !layer.hatches.every(validateHatch)))) return false;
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
    (bg.pageNumber === undefined || Number.isSafeInteger(bg.pageNumber) && bg.pageNumber > 0) &&
    typeof bg.data === 'string' && bg.data.length <= 12_000_000 && /^data:image\/(png|jpeg);base64,[a-z0-9+/]+=*$/i.test(bg.data));
  const validPaper = page?.paper && (page.paper.format === 'legacy' || Object.hasOwn(PAPER_SIZES, page.paper.format)) && ['portrait','landscape'].includes(page.paper.orientation);
  const validGuides = Array.isArray(page?.guides) && page.guides.length <= 80 && page.guides.every((guide) => guide && text(guide.id) &&
    (guide.axis === 'x' && finite(guide.value, 0, size.width) || guide.axis === 'y' && finite(guide.value, 0, size.height)));
  const validV2 = validPaper && validGuides && ['mm','cm'].includes(page.unit) && (page.scale === null || finite(page.scale, .0001, 100_000));
  if (format !== 'kitras-sketch' || ![1,2,3,4].includes(version) || version >= 2 && !validV2 || !page || !text(page.title) || !bool(page.grid) || !validBg ||
      !Array.isArray(page.layers) || !page.layers.length || page.layers.length > 40 || !page.layers.every(validateLayer)) {
    throw new Error('Tệp KITRAS bị lỗi hoặc chưa được hỗ trợ.');
  }
  return normalizePage({
    title: page.title, grid: page.grid, layers: page.layers, id: uid(), updated: Date.now(),
    paper: validV2 ? page.paper : undefined, unit: validV2 ? page.unit : undefined,
    scale: validV2 ? page.scale : undefined, guides: validV2 ? page.guides : undefined,
    active: ids.has(page.active) ? page.active : page.layers.at(-1).id,
    background: bg ? { id: uid(), data: bg.data, name: bg.name, opacity: bg.opacity, visible: bg.visible, pageNumber: bg.pageNumber } : null,
  });
}
