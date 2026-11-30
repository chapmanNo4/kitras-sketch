import { clamp } from './model.mjs';

export const RULER_HALF = 29;

export function rulerScreen(ruler, view) {
  return { x:ruler.x*view.scale+view.x, y:ruler.y*view.scale+view.y };
}

export function rulerAxis(ruler, view) {
  const center = rulerScreen(ruler,view);
  return ruler.vertical ? center.x-RULER_HALF : center.y+RULER_HALF;
}

export function rulerPoint(ruler, view, size, point) {
  const edge = rulerAxis(ruler,view);
  return ruler.vertical
    ? { x:(edge-view.x)/view.scale, y:clamp(point.y,0,size.height) }
    : { x:clamp(point.x,0,size.width), y:(edge-view.y)/view.scale };
}

export function drawRuler(ctx,ruler,view,width,height,mmToScreen,unit) {
  const center = rulerScreen(ruler,view);
  const extent = ruler.vertical ? height : width;
  ctx.save();
  ctx.translate(center.x,center.y);
  if (ruler.vertical) ctx.rotate(Math.PI/2);
  const origin = ruler.vertical ? center.y : center.x;
  ctx.fillStyle = '#fbedcbd4';
  ctx.fillRect(-origin,-RULER_HALF,extent,RULER_HALF*2);
  ctx.strokeStyle = '#655436';
  ctx.beginPath();
  ctx.moveTo(-origin,-RULER_HALF);
  ctx.lineTo(extent-origin,-RULER_HALF);
  ctx.stroke();
  const units = unit === 'cm' ? 10 : 1;
  const major = [1,2,5,10,20,50,100,200,500].find(step => step*units*mmToScreen>=44) ?? 1000;
  const interval = major * units * mmToScreen / 5;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4c3d27';
  ctx.beginPath();
  for (let i=Math.ceil(-origin/interval);i*interval<=extent-origin;i+=1) {
    const at=i*interval;
    ctx.moveTo(at,RULER_HALF);
    ctx.lineTo(at,RULER_HALF-(i%5===0?16:7));
    if (i%5===0 && at+origin>38 && at+origin<extent-19) ctx.fillText(String(i*major/5),at,RULER_HALF-22);
  }
  ctx.stroke();
  ctx.strokeStyle='#304d69';
  ctx.lineWidth=1.5;
  ctx.beginPath();
  ctx.moveTo(-origin,RULER_HALF);
  ctx.lineTo(extent-origin,RULER_HALF);
  ctx.stroke();
  ctx.restore();
}
