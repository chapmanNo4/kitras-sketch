import { LINE_STYLES, TwoFingerTap, clamp, fitView, imageFit, matchGuide, mmPerUnit, onPage, paperSize, segmentHits, toPage, uid, zoomAt } from './model.mjs';
import { collectRegion } from './hatch.mjs';
import { bounds,boxCenter,containsPoint,cutStroke,editableStrokes,encloses,inflate,keepInPaper,keepInterruptedPen,keyOf,makeGrid,makeSnapIndex,pickedStroke,pointDistance,pointerTool,shapePoints,smoothTechnical,strokeBox,transformedStroke,widthOnPaper } from './editing.mjs';
import { drawRuler, rulerAxis, rulerPoint, RULER_HALF } from './ruler.mjs';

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

function graphite(ctx, stroke) {
  let seed=2166136261;
  for (const char of stroke.id) seed=Math.imul(seed^char.charCodeAt(0),16777619);
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  const opacity=ctx.globalAlpha;
  const step=Math.max(.6,stroke.size*.25);
  const stamp=(a,b,t)=>{
    const pressure=(a.pressure??.55)*(1-t)+(b.pressure??.55)*t;
    const tilt=(a.tilt??0)*(1-t)+(b.tilt??0)*t;
    const radius=stroke.size*(.42+.22*pressure+tilt*tilt*1.4);
    const x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
    const count=Math.round(4+pressure*6+tilt*3);
    for(let i=0;i<count;i+=1) {
      const angle=random()*Math.PI*2, distance=Math.sqrt(random())*radius;
      const grain=Math.max(.16,stroke.size*(.06+random()*.13));
      ctx.globalAlpha=opacity*(.11+pressure*.64)*(.5+random()*.5);
      ctx.fillRect(x+Math.cos(angle)*distance,y+Math.sin(angle)*distance,grain,grain);
    }
  };
  stamp(stroke.points[0],stroke.points[0],0);
  let remaining=step;
  for(let i=1;i<stroke.points.length;i+=1) {
    const a=stroke.points[i-1],b=stroke.points[i],length=pointDistance(a,b);
    for(;remaining<=length;remaining+=step) stamp(a,b,remaining/length);
    remaining-=length;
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
  if (stroke.tool === 'pencil' && stroke.grain === 'graphite') {
    graphite(ctx,stroke);
  } else if (stroke.tool === 'ink' || stroke.tool === 'marker' && stroke.nib === 'chisel') {
    if (stroke.tool === 'ink') inkPath(ctx, points, stroke.size);
    else markerPath(ctx, points, stroke.size);
    ctx.fill();
  } else if (points.length === 1) {
    ctx.arc(points[0].x, points[0].y, stroke.size / 2, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    const pattern=LINE_STYLES[stroke.lineStyle];
    if (pattern?.length && stroke.sizeMm) {
      ctx.setLineDash(pattern.map((mm)=>mm*stroke.size/stroke.sizeMm));
      ctx.lineDashOffset=stroke.dashOffset ?? 0;
    }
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
    if (layer.opacity === 1) {
      for (const hatch of layer.hatches ?? []) drawHatch(ctx, hatch, size);
      for (const stroke of layer.strokes) drawStroke(ctx, stroke);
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
    for (const stroke of layer.strokes) drawStroke(layerContext, stroke);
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
  let shapeStart = null;
  let selection = new Set();
  let snapSource;
  let snapIndex;
  let ruler = null;
  let rulerDrag = null;
  let rulerTap = null;
  let eraserCursor = null;
  const tap = new TwoFingerTap();
  const touches = new Map();
  const baseCtx = base.getContext('2d');
  const topCtx = overlay.getContext('2d');

  function selected(page) { return editableStrokes(page).filter((entry)=>selection.has(keyOf(entry))); }
  function selectionBox(entries) { return bounds(entries.flatMap(({stroke})=>stroke.points)); }
  const drawingBounds=(size)=>({minX:0,minY:0,maxX:size.width,maxY:size.height});
  function setSelection(entries) { selection=new Set(entries.map(keyOf)); hooks.selected(selection.size); draw(false); }

  function layerEdits(page,replacements,duplicates) {
    return page.layers.map((layer)=> {
      if (duplicates) {
        const copies=duplicates.get(layer.id);
        return copies ? { ...layer,strokes:[...layer.strokes,...copies] } : layer;
      }
      if (!layer.strokes.some((stroke)=>replacements.has(keyOf({layerId:layer.id,stroke})))) return layer;
      return { ...layer,strokes:layer.strokes.flatMap((stroke)=>replacements.get(keyOf({layerId:layer.id,stroke})) ?? [stroke]) };
    });
  }

  function movement(entries,dx,dy,size) {
    const box=selectionBox(entries);
    return { dx:clamp(dx,-box.minX,size.width-box.maxX),dy:clamp(dy,-box.minY,size.height-box.maxY) };
  }

  function editSelection(operation, degrees=0) {
    const {page}=hooks.state();
    if (!page || !selection.size) return;
    const entries=selected(page);
    if (!entries.length) { setSelection([]); return; }
    const size=paperSize(page), box=selectionBox(entries), center=boxCenter(box);
    if (operation==='copy') {
      const shift=movement(entries,18,18,size);
      if (!shift.dx && !shift.dy) Object.assign(shift,movement(entries,-18,-18,size));
      const groups=new Map(), copies=[];
      for (const {layerId,stroke} of entries) {
        const copy={ ...keepInPaper(transformedStroke(stroke,center,0,shift.dx,shift.dy),size),id:uid() };
        if (!groups.has(layerId)) groups.set(layerId,[]);
        groups.get(layerId).push(copy); copies.push({layerId,stroke:copy});
      }
      hooks.edit(layerEdits(page,null,groups));
      setSelection(copies);
    } else if (operation==='rotate' && Number.isFinite(degrees) && degrees%360) {
      const rotated=entries.map(({layerId,stroke})=>({layerId,stroke:transformedStroke(stroke,center,degrees*Math.PI/180)}));
      const rotatedBox=selectionBox(rotated);
      if (!encloses(inflate(drawingBounds(size),.0001),rotatedBox)) { hooks.outside(); return; }
      const replace=new Map(rotated.map((entry)=>[keyOf(entry),[keepInPaper(entry.stroke,size)]]));
      hooks.edit(layerEdits(page,replace));
    }
  }

  function previewPage(page) {
    if (draft?.replacements?.size) return { ...page,layers:layerEdits(page,draft.replacements) };
    if (draft?.selection?.kind!=='move' || !draft.selection.delta) return page;
    const { entries,delta }=draft.selection;
    const entriesMoved=entries.map((entry)=>[keyOf(entry),[transformedStroke(entry.stroke,{x:0,y:0},0,delta.dx,delta.dy)]]);
    return { ...page,layers:layerEdits(page,new Map(entriesMoved)) };
  }

  function drawEditOverlay(ctx,page) {
    const scale=view.scale;
    const region=draft?.selection;
    let box;
    if (region?.kind==='marquee' && region.end) box=bounds([region.start,region.end]);
    else if (selection.size) {
      const entries=region?.entries ?? selected(page);
      if (entries.length) {
        box=inflate(selectionBox(entries),5/scale);
        if (region?.delta) {
          box.minX+=region.delta.dx; box.maxX+=region.delta.dx;
          box.minY+=region.delta.dy; box.maxY+=region.delta.dy;
        }
      }
    }
    ctx.strokeStyle='#1874a7';
    ctx.fillStyle='#1874a7';
    ctx.lineWidth=1.3/scale;
    if (box) {
      ctx.setLineDash([5/scale,3/scale]);
      ctx.strokeRect(box.minX,box.minY,box.maxX-box.minX,box.maxY-box.minY);
      ctx.setLineDash([]);
      if (region?.kind!=='marquee') for (const x of [box.minX,box.maxX]) for (const y of [box.minY,box.maxY]) ctx.fillRect(x-2.5/scale,y-2.5/scale,5/scale,5/scale);
    }
    const anchor=draft?.snap?.point ?? shapeStart?.point;
    if (anchor) {
      ctx.beginPath(); ctx.arc(anchor.x,anchor.y,5/scale,0,2*Math.PI); ctx.stroke();
    }
  }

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
        drawPage(baseCtx, previewPage(page), image);
        baseCtx.restore();
        repaintBase = false;
      }
      topCtx.save();
      clear(topCtx);
      if (draft?.stroke) {
        topCtx.globalAlpha = draft.layer.opacity;
        drawStroke(topCtx, draft.stroke);
      }
      topCtx.globalAlpha=1;
      drawEditOverlay(topCtx,page);
      topCtx.restore();
      topCtx.save();
      topCtx.setTransform(dpr,0,0,dpr,0,0);
      if (ruler) drawRuler(topCtx,ruler,view,width,height,view.scale/mmPerUnit(page),page.unit);
      if (eraserCursor && (hooks.state().tool==='eraser'||draft?.replacements)) {
        const radius=widthOnPaper(size,hooks.state().eraserMm)*view.scale/2;
        topCtx.beginPath();
        topCtx.arc(eraserCursor.x,eraserCursor.y,radius,0,Math.PI*2);
        topCtx.strokeStyle='#fff';
        topCtx.lineWidth=3.5;
        topCtx.stroke();
        topCtx.strokeStyle='#203449';
        topCtx.lineWidth=1.5;
        topCtx.stroke();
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
    const changed = !!draft?.replacements?.size || !!draft?.selection?.delta;
    draft = null;
    shapeStart=null;
    pinch = null;
    pan = null;
    rulerDrag = null;
    eraserCursor = null;
    touches.clear();
    tap.cancel();
    draw(changed);
  }

  function erase(from, to) {
    let changed = false;
    const radius=draft.eraserRadius;
    for (const stroke of draft.eraseQuery(inflate(bounds([from,to]),radius))) {
      const id=keyOf({layerId:draft.layer.id,stroke});
      const parts=draft.replacements.get(id) ?? [stroke];
      const next=parts.flatMap((part)=>segmentHits(part,from,to,radius) ? cutStroke(part,from,to,radius) : [part]);
      if (next.length===parts.length && next.every((part,i)=>part===parts[i])) continue;
      draft.replacements.set(id,next);
      changed=true;
    }
    if (changed) draw(true);
  }

  function touchPair() {
    const [a, b] = touches.values();
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  overlay.addEventListener('pointerdown', (event) => {
    const { page, tool:chosen, preset, fingers, eraserMm, lineStyle } = hooks.state();
    const tool=pointerTool(event,chosen);
    if (!page || !tool) return;
    if (draft && event.pointerType === 'touch' && draft.type === 'pen') return;
    const position = relative(event);
    if (ruler && !draft && !pinch && !pan && !touches.size && event.pointerType!=='pen' && event.button===0) {
      const edge=rulerAxis(ruler,view);
      const offset=ruler.vertical ? position.x-edge : edge-position.y;
      if (offset>=3 && offset<=RULER_HALF*2) {
        overlay.setPointerCapture(event.pointerId);
        rulerDrag={id:event.pointerId,origin:position,anchor:{...ruler},moved:false};
        return;
      }
    }
    if (rulerDrag) return;
    overlay.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, position);
      tap.down(event.pointerId, position, event.timeStamp);
      if (touches.size >= 2) {
        if (touches.size === 2) {
          const dirty = !!draft?.replacements?.size || !!draft?.selection?.delta;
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
    const shape=tool==='line'||tool==='rectangle';
    if (event.pointerType === 'touch' && !fingers && !pointTool && tool!=='select' && !shape) return;
    const size = paperSize(page);
    const raw = toPage(position, view);
    if (tool==='select') {
      const available=editableStrokes(page);
      const entries=available.filter((entry)=>selection.has(keyOf(entry)));
      const inside=entries.length && containsPoint(inflate(selectionBox(entries),7/view.scale),raw);
      const hit=pickedStroke(available,raw,8/view.scale);
      const moving=inside ? entries : hit ? [hit] : [];
      if (moving.length && !inside) setSelection(moving);
      draft={id:event.pointerId,type:event.pointerType,size,selection:{kind:moving.length?'move':'marquee',start:raw,entries:moving,available}};
      return;
    }
    if (!onPage(raw, size)) return;
    if (pointTool) {
      draft = { id: event.pointerId, type: event.pointerType, pick: tool, origin: position };
      return;
    }
    if (shape && snapSource!==page.layers) {
      snapSource=page.layers;
      snapIndex=makeSnapIndex(page.layers.filter((item)=>item.visible&&item.opacity).flatMap((item)=>item.strokes));
    }
    const snapped=shape?snapIndex.pick(raw,9/view.scale):null;
    const rulerLine=ruler && ['pen','pencil','marker','line'].includes(tool);
    let point = snapped ? { x:snapped.point.x,y:snapped.point.y } : tool === 'pen' || shape ? matchGuide(raw,page.guides,7/view.scale) : raw;
    if (rulerLine) {
      const distance=ruler.vertical ? position.x-rulerAxis(ruler,view) : position.y-rulerAxis(ruler,view);
      point=rulerPoint(ruler,view,size,raw);
      if (Math.abs(distance)>16 || !onPage(point,size)) return;
    }
    const layer = page.layers.find((item) => item.id === page.active);
    if (!layer?.visible || layer.locked || !layer.opacity) {
      hooks.blocked();
      return;
    }
    draft = { id: event.pointerId, type: event.pointerType, layer, last: point, stamp: event.timeStamp,
      guides: tool === 'pen' ? page.guides : [], size };
    if (tool === 'eraser') {
      eraserCursor=position;
      draft.eraserRadius=widthOnPaper(size,eraserMm)/2;
      draft.replacements = new Map();
      draft.eraseQuery=makeGrid(layer.strokes,(stroke)=>inflate(strokeBox(stroke),stroke.size*.7));
      erase(point, point);
      draw(false);
    } else {
      if (tool === 'ink') point.pressure = event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : .55;
      if (tool === 'pencil') pencilInput(point,event);
      draft.stroke = { id: uid(), tool:shape?'pen':tool, color: preset.color, size:widthOnPaper(size,preset.sizeMm),sizeMm:preset.sizeMm,opacity:preset.opacity,points:[point] };
      if (draft.stroke.tool==='pen' && lineStyle!=='solid') draft.stroke.lineStyle=lineStyle;
      if (rulerLine) {
        draft.ruler={...ruler};
        draft.anchor=point;
      } else if (shape) {
        draft.stroke.shape=tool;
        draft.anchor=shapeStart?.shape===tool?shapeStart.point:point;
        draft.fromTap=shapeStart?.shape===tool;
        draft.snap=snapped;
      }
      if (tool === 'marker') draft.stroke.nib = 'chisel';
      if (tool === 'pencil') draft.stroke.grain = 'graphite';
      draw(false);
    }
  });

  function pencilInput(point,event,fallback) {
    point.pressure=event.pointerType==='pen' ? event.pressure || fallback?.pressure || .5 : .53;
    point.tilt=event.pointerType==='pen' ? clamp(Math.hypot(event.tiltX??0,event.tiltY??0)/75,0,1) : 0;
  }

  function record(event, ending = false) {
    if (draft.selection) {
      const point=toPage(relative(event),view), region=draft.selection;
      if (region.kind==='marquee') { region.end=point; draw(false); }
      else { region.delta=movement(region.entries,point.x-region.start.x,point.y-region.start.y,draft.size); draw(true); }
      return;
    }
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) {
      const coords = toPage(relative(sample), view);
      const bounded = { x: clamp(coords.x, 0, draft.size.width), y: clamp(coords.y, 0, draft.size.height) };
      const point = draft.guides.length ? matchGuide(bounded, draft.guides, 7 / view.scale) : bounded;
      if (draft.replacements) erase(draft.last, point);
      else if (draft.ruler) {
        const end=rulerPoint(draft.ruler,view,draft.size,bounded);
        if (draft.stroke.tool==='pencil') pencilInput(end,sample,draft.last);
        draft.stroke.points=[draft.anchor,end];
      }
      else if (draft.stroke.shape) {
        const state=hooks.state();
        const hit=snapIndex.pick(point,9/view.scale);
        const end=hit?.point ?? matchGuide(point,state.page.guides,7/view.scale);
        const angle=state.snapAngle && !hit && end.x===point.x && end.y===point.y;
        draft.stroke.points=shapePoints(draft.stroke.shape,draft.anchor,end,angle);
        draft.stroke=keepInPaper(draft.stroke,draft.size);
        draft.snap=hit;
        hooks.snap(hit?.type ?? '');
      }
      else {
        const distance = Math.hypot(point.x - draft.last.x, point.y - draft.last.y);
        if (draft.stroke.tool==='pencil') pencilInput(point,sample,draft.last);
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
    if (rulerDrag?.id===event.pointerId) {
      const delta={x:position.x-rulerDrag.origin.x,y:position.y-rulerDrag.origin.y};
      rulerDrag.moved ||= Math.hypot(delta.x,delta.y)>5;
      if (rulerDrag.moved) {
        ruler.x=rulerDrag.anchor.x+delta.x/view.scale;
        ruler.y=rulerDrag.anchor.y+delta.y/view.scale;
        rulerTap=null;
        draw(false);
      }
      return;
    }
    if (rulerDrag) return;
    if (hooks.state().tool==='eraser'||draft?.replacements) {
      eraserCursor=position;
      draw(false);
    }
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
    if (rulerDrag?.id===event.pointerId) {
      const position=relative(event);
      if (commit && !rulerDrag.moved) {
        if (rulerTap && event.timeStamp-rulerTap.time<350 && pointDistance(rulerTap,position)<35) {
          ruler.vertical=!ruler.vertical;
          rulerTap=null;
          draw(false);
        } else rulerTap={...position,time:event.timeStamp};
      }
      rulerDrag=null;
      return;
    }
    if (touches.delete(event.pointerId)) {
      const undo = tap.up(event.pointerId, relative(event), event.timeStamp, !commit);
      if (touches.size < 2) pinch = null;
      else if (pinch) pinch = { ...touchPair(), view: { ...view } };
      if (undo) { hooks.undo(); return; }
    }
    if (pan?.id === event.pointerId) pan = null;
    if (draft?.id !== event.pointerId) return;
    if (draft.selection) {
      if (commit) record(event,true);
      const {selection:region,size}=draft;
      draft=null;
      if (commit && region.kind==='marquee') {
        const box=inflate(bounds([region.start,region.end ?? region.start]),3/view.scale);
        setSelection(region.available.filter(({stroke})=>encloses(box,strokeBox(stroke))));
      } else if (commit && region.delta && Math.hypot(region.delta.dx,region.delta.dy)*view.scale>2) {
        const {dx,dy}=region.delta;
        const entries=region.entries.map((entry)=>[keyOf(entry),[keepInPaper(transformedStroke(entry.stroke,{x:0,y:0},0,dx,dy),size)]]);
        hooks.edit(layerEdits(hooks.state().page,new Map(entries)));
      }
      draw(true);
      return;
    }
    if (draft.pick) {
      const position = relative(event);
      const { pick, origin } = draft;
      draft = null;
      const point = toPage(position, view);
      if (commit && Math.hypot(origin.x-position.x, origin.y-position.y) < 10 && onPage(point,paperSize(hooks.state().page))) hooks.pick(pick,point);
      return;
    }
    if (commit) record(event, true);
    const preserve=keepInterruptedPen(draft);
    const { layer, stroke, replacements, anchor, fromTap, ruler: constrained } = draft;
    draft = null;
    hooks.snap('');
    if (constrained && pointDistance(stroke.points[0],stroke.points.at(-1))*view.scale<2) { draw(false); return; }
    if (stroke?.shape) {
      if (!commit) { draw(false); return; }
      const size=strokeBox(stroke);
      const valid=stroke.shape==='line'?pointDistance(...stroke.points)*view.scale>3:(size.maxX-size.minX)*view.scale>3&&(size.maxY-size.minY)*view.scale>3;
      if (!valid) { shapeStart=fromTap?null:{shape:stroke.shape,point:anchor}; draw(false); return; }
      shapeStart=null;
    }
    if (stroke && (commit || preserve)) {
      if (stroke.tool==='pen' && !stroke.shape) stroke.points=smoothTechnical(stroke.points);
      hooks.commit(layer.id,stroke);
    } else if (commit && replacements?.size) {
      for (const [id,parts] of replacements) replacements.set(id,parts.map((part,index)=>index?{...part,id:uid()}:part));
      hooks.edit(layerEdits(hooks.state().page,replacements));
    }
    if (replacements && event.pointerType!=='mouse') eraserCursor=null;
    draw(!!replacements?.size);
  }

  overlay.addEventListener('pointerup', (event) => finish(event, true));
  overlay.addEventListener('pointercancel', (event) => finish(event, false));
  overlay.addEventListener('lostpointercapture', (event) => finish(event, false));
  overlay.addEventListener('pointerleave', () => { if (!draft) { eraserCursor=null; draw(false); } });
  overlay.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (draft || rulerDrag) return;
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoom(Math.exp(-delta * .002), relative(event));
  }, { passive: false });
  overlay.addEventListener('contextmenu', (event) => event.preventDefault());

  return { draw() {
    if (selection.size && hooks.state().page) {
      const entries=selected(hooks.state().page);
      if (entries.length!==selection.size) setSelection(entries);
    }
    draw(true);
  },fit,zoom,cancel,editSelection,clearSelection:()=>setSelection([]),
    showRuler(open) {
      ruler=open?{...toPage(center(),view),vertical:false}:null;
      rulerDrag=rulerTap=null;
      draw(false);
    },
    rotateRuler() { if (ruler) { ruler.vertical=!ruler.vertical; draw(false); } },
    previewEraser() { eraserCursor ??= center(); draw(false); },
  };
}
