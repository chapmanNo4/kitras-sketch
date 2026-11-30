import { clamp, strokeHit } from './model.mjs';

export const widthOnPaper = (paper, mm) => mm * paper.width / paper.mmWidth;
export const paperWidthMm = (paper, width) => width * paper.mmWidth / paper.width;
export const pointDistance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
const epsilon = 1e-7;

export function pointerTool(event, tool) {
  if (event.pointerType === 'pen' && (event.button === 5 || event.buttons & 32)) return 'eraser';
  if (event.button === 1) return 'hand';
  return event.button === 0 ? tool : null;
}

export const keepInterruptedPen = (draft) => draft.type === 'pen' && !draft.stroke?.shape && (draft.stroke?.points.length ?? 0) > 1;

export function bounds(points) {
  const box = { minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity };
  for (const point of points) {
    box.minX = Math.min(box.minX,point.x); box.minY = Math.min(box.minY,point.y);
    box.maxX = Math.max(box.maxX,point.x); box.maxY = Math.max(box.maxY,point.y);
  }
  return box;
}

export const strokeBox = (stroke) => bounds(stroke.points);

export const inflate = (box,radius) => ({ minX:box.minX-radius,minY:box.minY-radius,maxX:box.maxX+radius,maxY:box.maxY+radius });
export const encloses = (outer,inner) => outer.minX <= inner.minX && outer.minY <= inner.minY && outer.maxX >= inner.maxX && outer.maxY >= inner.maxY;
export const boxCenter = (box) => ({ x:(box.minX+box.maxX)/2,y:(box.minY+box.maxY)/2 });
export const containsPoint = (box,point) => point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;

export function transformedStroke(stroke, center, angle, dx = 0, dy = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { ...stroke, points:stroke.points.map((point) => {
    const x=point.x-center.x, y=point.y-center.y;
    return { ...point,x:center.x+c*x-s*y+dx,y:center.y+s*x+c*y+dy };
  }) };
}

export function keepInPaper(stroke,size) {
  return { ...stroke,points:stroke.points.map((point) => ({ ...point,x:clamp(point.x,0,size.width),y:clamp(point.y,0,size.height) })) };
}

export function smoothTechnical(points) {
  return points.map((point,i) => {
    const prev=points[i-1], next=points[i+1];
    if (!prev || !next) return point;
    const a=pointDistance(point,prev), b=pointDistance(point,next);
    if (a*b < epsilon) return point;
    const cosine=((point.x-prev.x)*(next.x-point.x)+(point.y-prev.y)*(next.y-point.y))/(a*b);
    if (cosine < .65) return point;
    return { x:(prev.x+2*point.x+next.x)/4,y:(prev.y+2*point.y+next.y)/4 };
  });
}

export function shapePoints(shape,start,end,snapAngle) {
  if (shape === 'rectangle') return [start,{x:end.x,y:start.y},end,{x:start.x,y:end.y},start];
  if (!snapAngle) return [start,end];
  const angle=Math.atan2(end.y-start.y,end.x-start.x);
  const nearest=Math.round(angle/(Math.PI/4))*(Math.PI/4);
  if (Math.abs(nearest-angle) > Math.PI/24) return [start,end];
  const distance=pointDistance(start,end)*Math.cos(nearest-angle);
  return [start,{ x:start.x+distance*Math.cos(nearest),y:start.y+distance*Math.sin(nearest) }];
}

function pointOn(a,b,t) {
  if (t <= epsilon) return a;
  if (t >= 1-epsilon) return b;
  const next = { x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t };
  if (a.pressure !== undefined || b.pressure !== undefined) next.pressure = (a.pressure ?? .5)*(1-t)+(b.pressure ?? .5)*t;
  if (a.tilt !== undefined || b.tilt !== undefined) next.tilt = (a.tilt ?? 0)*(1-t)+(b.tilt ?? 0)*t;
  return next;
}

function distanceToSegment(point,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y;
  const square=dx*dx+dy*dy;
  const t=square?clamp(((point.x-a.x)*dx+(point.y-a.y)*dy)/square,0,1):0;
  return Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy);
}

function capsuleBreaks(a,b,from,to,radius) {
  const dx=b.x-a.x, dy=b.y-a.y, ds=dx*dx+dy*dy;
  const times=[0,1];
  if (ds < epsilon) return times;
  for (const center of [from,to]) {
    const fx=a.x-center.x,fy=a.y-center.y;
    const cross=fx*dx+fy*dy;
    const discriminant=cross*cross-ds*(fx*fx+fy*fy-radius*radius);
    if (discriminant > 0) {
      const root=Math.sqrt(discriminant);
      times.push((-cross-root)/ds,(-cross+root)/ds);
    }
  }
  const length=pointDistance(from,to);
  if (length > epsilon) {
    const nx=-(to.y-from.y)/length,ny=(to.x-from.x)/length;
    const slope=dx*nx+dy*ny;
    const signed=(a.x-from.x)*nx+(a.y-from.y)*ny;
    if (Math.abs(slope)>epsilon) times.push((radius-signed)/slope,(-radius-signed)/slope);
  }
  return times.filter((t) => t>=0 && t<=1).sort((a,b)=>a-b);
}

export function cutStroke(stroke,from,to,eraserRadius) {
  const radius=eraserRadius+stroke.size/2;
  if (stroke.points.length===1) return distanceToSegment(stroke.points[0],from,to)<=radius ? [] : [stroke];
  const tracks=[];
  let segment=[];
  let touched=false;
  function flush() {
    if (segment.length>1) tracks.push(segment);
    segment=[];
  }
  for (let i=1;i<stroke.points.length;i+=1) {
    const a=stroke.points[i-1],b=stroke.points[i];
    const breaks=capsuleBreaks(a,b,from,to,radius);
    for (let j=1;j<breaks.length;j+=1) {
      const left=breaks[j-1],right=breaks[j];
      if (right-left < epsilon) continue;
      if (distanceToSegment(pointOn(a,b,(left+right)/2),from,to) < radius) {
        touched=true;
        flush();
      } else {
        const first=pointOn(a,b,left),last=pointOn(a,b,right);
        if (!segment.length) segment.push(first);
        if (pointDistance(segment.at(-1),last)>epsilon) segment.push(last);
      }
    }
  }
  flush();
  if (!touched) return [stroke];
  const { shape,...attrs }=stroke;
  return tracks.map((points)=>({ ...attrs,points }));
}

export function makeGrid(items, boxFor, cell=48) {
  const cells=new Map();
  function visit(box,fn) {
    for (let y=Math.floor(box.minY/cell);y<=Math.floor(box.maxY/cell);y+=1) {
      for (let x=Math.floor(box.minX/cell);x<=Math.floor(box.maxX/cell);x+=1) fn(`${x}:${y}`);
    }
  }
  for (const item of items) visit(boxFor(item),(key)=>{
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key).push(item);
  });
  return (box) => {
    const results=new Set();
    visit(box,(key)=>{ for (const item of cells.get(key) ?? []) results.add(item); });
    return results;
  };
}

function intersection(a,b) {
  const ax=a.end.x-a.start.x,ay=a.end.y-a.start.y,bx=b.end.x-b.start.x,by=b.end.y-b.start.y;
  const det=ax*by-ay*bx;
  if (Math.abs(det)<epsilon) return null;
  const x=b.start.x-a.start.x,y=b.start.y-a.start.y;
  const t=(x*by-y*bx)/det,u=(x*ay-y*ax)/det;
  return t>=0 && t<=1 && u>=0 && u<=1 ? pointOn(a.start,a.end,t) : null;
}

export function makeSnapIndex(strokes) {
  const vertices=[], segments=[];
  for (const stroke of strokes) {
    const points=stroke.points;
    vertices.push(...(stroke.shape ? points : [points[0],points.at(-1)]));
    for (let i=1;i<points.length;i+=1) segments.push({ start:points[i-1],end:points[i],stroke });
  }
  const nearbyVertices=makeGrid(vertices,(point)=>bounds([point]));
  const nearbySegments=makeGrid(segments,(segment)=>bounds([segment.start,segment.end]));
  return { pick(point,tolerance) {
    const box=inflate(bounds([point]),tolerance);
    let nearest=tolerance, result=null;
    const choose=(candidate,type)=>{
      if (!candidate) return;
      const distance=pointDistance(point,candidate);
      if (distance >= nearest) return;
      nearest=distance;
      result={point:candidate,type};
    };
    for (const vertex of nearbyVertices(box)) choose(vertex,'Điểm đầu / cuối');
    const local=[...nearbySegments(box)].map((segment)=>({ segment,distance:distanceToSegment(point,segment.start,segment.end) }))
      .filter((entry)=>entry.distance<=tolerance).sort((a,b)=>a.distance-b.distance).slice(0,24);
    for (let i=0;i<local.length;i+=1) for (let j=i+1;j<local.length;j+=1) {
      const a=local[i].segment,b=local[j].segment;
      if (a.stroke!==b.stroke) choose(intersection(a,b),'Giao điểm');
    }
    return result;
  } };
}

export function editableStrokes(page) {
  return page.layers.filter((layer)=>layer.visible && !layer.locked && layer.opacity)
    .flatMap((layer)=>layer.strokes.map((stroke)=>({ layerId:layer.id,stroke })));
}

export const keyOf = ({ layerId,stroke }) => `${layerId}:${stroke.id}`;

export function pickedStroke(entries,point,radius) {
  for (let i=entries.length-1;i>=0;i-=1) {
    const { stroke }=entries[i];
    if (containsPoint(inflate(strokeBox(stroke),radius+stroke.size/2),point) && strokeHit(stroke,point,radius)) return entries[i];
  }
  return null;
}
