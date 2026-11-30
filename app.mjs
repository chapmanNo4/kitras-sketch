import { COLORS, LINE_STYLES, PAPER_SIZES, TOOLS, editHistory, makeBackup, makeLayer, makePage, mmPerUnit, normalizePage, paperSize, readBackup, scaleFromPoints, uid } from './model.mjs';
import { asBlob, drawingBoard, exportCanvas, findHatch, loadImage, readRaster } from './canvas.mjs';
import { hatchContains } from './hatch.mjs';
import { precisionOverlay } from './precision.mjs';
import { paperWidthMm } from './editing.mjs';
import { pngWithPaper } from './png.mjs';
import { listPages, openPage, savePage } from './storage.mjs';
import { icon } from './icons.mjs';
import { openPdf, pdfBackground, printablePdf, renderPdfPage } from './pdf.mjs';
import { colorPicker, penPicker } from './pickers.mjs';

const $ = (id) => document.getElementById(id);
const event = (id, type, fn) => $(id).addEventListener(type, fn);
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
for (const el of document.querySelectorAll('[data-close]')) el.addEventListener('click', () => $(el.dataset.close).close());

const toolNames = { pen:'Technical',pencil:'Pencil',marker:'Marker',select:'Chọn nét',line:'Đường thẳng',rectangle:'Chữ nhật',eraser:'Tẩy',hatch:'Hatch',calibrate:'Tỷ lệ',hand:'Di chuyển' };
const defaultSettings = () => ({ tool:'pen',lastPen:'pen',fingers:false,snapAngle:true,colors:[],presets:structuredClone(TOOLS),
  eraserMm:12,lineStyle:'solid',format:'A3',orientation:'landscape',unit:'mm' });
const preferencesKey = 'kitras-sketch-v01-preferences';
function preference() {
  const fallback = defaultSettings();
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey));
    if (!saved) return fallback;
    if (Object.hasOwn(toolNames, saved.tool)) fallback.tool = saved.tool;
    if (Object.hasOwn(TOOLS, saved.lastPen)) fallback.lastPen = saved.lastPen;
    if (fallback.tool === 'calibrate' || fallback.tool === 'hatch') fallback.tool = fallback.lastPen;
    fallback.fingers = saved.fingers === true;
    fallback.snapAngle = saved.snapAngle !== false;
    if (saved.eraserMm>=2 && saved.eraserMm<=50) fallback.eraserMm=Number(saved.eraserMm);
    if (Object.hasOwn(LINE_STYLES,saved.lineStyle)) fallback.lineStyle=saved.lineStyle;
    if (Object.hasOwn(PAPER_SIZES,saved.format)) fallback.format=saved.format;
    if (saved.orientation==='portrait') fallback.orientation='portrait';
    if (saved.unit==='cm') fallback.unit='cm';
    const validColor = (color) => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color);
    if (Array.isArray(saved.colors)) fallback.colors = [...new Set(saved.colors.filter(validColor).map((color) => color.toLowerCase()))];
    for (const name of Object.keys(TOOLS)) {
      const preset = saved.presets?.[name];
      if (preset && validColor(preset.color) && preset.opacity >= .05 && preset.opacity <= 1) {
        const baseline=paperSize({paper:{format:'A4',orientation:'landscape'}});
        const previous=Number.isFinite(preset.size)?Math.round(paperWidthMm(baseline,preset.size)*20)/20:NaN;
        const sizeMm=preset.sizeMm ?? previous;
        Object.assign(fallback.presets[name],{ color:preset.color.toLowerCase(),opacity:preset.opacity });
        if (sizeMm>=.1 && sizeMm<=15) fallback.presets[name].sizeMm=sizeMm;
      }
    }
  } catch { /* The editor can start with defaults when browser settings are unavailable. */ }
  return fallback;
}

const settings = preference();
const penMenu = penPicker($('pen-menu').closest('.u460'), useTool);
const colorMenu = colorPicker($('color-box').querySelector('.u479'), useColor, saveColor);
let history = null;
let page = null;
let image = null;
let imageId = null;
let imageLoading;
let saveChain = Promise.resolve();
let lastSave = null;
let pageRequest = 0;
let rasterRequest = 0;
let toastTimer;
let nameAction;
let removeTarget;
const failedPages = new Map();
const writeSequence = new Map();
const number = (value, maximumFractionDigits = 2) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits }).format(value);
let calibrationPoints = [];
let lastRatio;
let rulerEnabled = false;
const thumbnails = new Map();

function remember() {
  try { localStorage.setItem(preferencesKey, JSON.stringify(settings)); } catch { /* The current session still remembers settings. */ }
}

function notice(text) {
  const toast = $('toast');
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2800);
}

function saveStatus(state, message) {
  $('save-dot').dataset.state = state;
  if ($('save-status').textContent !== message) $('save-status').textContent = message;
  $('retry-save').hidden = state !== 'error' || !page;
}

const precision = precisionOverlay($('stage'), $('ruler-x'), $('ruler-y'), $('guides'), $('scale-points'), (guides) => commit({ ...page,guides }));

const board = drawingBoard($('stage'), $('base'), $('ink'), $('paper'), {
  state: () => ({ page,image,tool:settings.tool,fingers:settings.fingers,snapAngle:settings.snapAngle,
    eraserMm:settings.eraserMm,lineStyle:settings.lineStyle,preset:settings.presets[settings.tool] ?? settings.presets.pen }),
  view: (view,w,h) => precision.viewport(view,w,h),
  undo: () => roll('undo'),
  pick: pickPoint,
  blocked: () => notice('Tờ can hiện tại đang khóa, ẩn hoặc có độ mờ 0%. Chọn tờ can khác để vẽ.'),
  commit: (id,stroke) => updateLayer(id,(layer)=>({ ...layer,strokes:[...layer.strokes,stroke] }),false),
  edit: (layers) => commit({...page,layers},false),
  selected: (count) => {
    $('selection-count').textContent=count?`${count} nét đã chọn`:'Chạm nét hoặc kéo khung chọn';
    $('copy-strokes').disabled=$('rotate-strokes').disabled=$('clear-selection').disabled=!count;
  },
  outside: () => notice('Nét sau khi xoay vượt khổ giấy. Kéo nét vào trong rồi thử lại.'),
  snap: (message) => { $('snap-status').textContent=message; $('snap-status').hidden=!message; },
});

function enqueueSave(current) {
  const id = current.id;
  const revision = (writeSequence.get(id) ?? 0) + 1;
  writeSequence.set(id, revision);
  if (page?.id === id) {
    lastSave = 'pending';
    saveStatus('pending', 'Đang lưu…');
  }
  saveChain = saveChain.then(async () => {
    if (writeSequence.get(id) !== revision) return;
    try {
      await savePage({ ...current, updated: Date.now() });
      if (writeSequence.get(id) !== revision) return;
      failedPages.delete(id);
      if (page?.id === id) {
        lastSave = 'saved';
        saveStatus('saved', 'Đã lưu trên thiết bị');
      }
    } catch {
      if (writeSequence.get(id) !== revision) return;
      failedPages.set(id, current);
      if (page?.id === id) {
        lastSave = 'error';
        saveStatus('error', 'Chưa lưu được bản phác');
        notice('Chưa lưu được bản phác. Mở Menu để thử lại.');
      }
    }
  });
  return saveChain;
}

function refreshImage() {
  const next = page?.background;
  if (imageId === (next?.id ?? null)) return imageLoading;
  image = null;
  imageLoading = undefined;
  imageId = next?.id ?? null;
  board.draw();
  if (!next) return;
  imageLoading = loadImage(next.data).then((loaded) => {
    if (imageId !== next.id) return;
    image = loaded;
    board.draw();
  }).catch((error) => {
    if (imageId === next.id) notice(error.message);
  });
  return imageLoading;
}

function displayPage(next) {
  page = next;
  refreshImage();
  renderDocument();
  precision.document(page);
  board.draw();
}

function commit(next, rerender = true) {
  if (!history?.push(next)) return;
  board.cancel();
  if (rerender) displayPage(next);
  else {
    page = next;
    renderHistory();
    board.draw();
  }
  enqueueSave(next);
}

function roll(direction) {
  if (!history || (direction === 'undo' ? !history.canUndo : !history.canRedo)) return;
  board.cancel();
  displayPage(history[direction]());
  enqueueSave(page);
}

function updateLayer(id, fn, rerender = true) {
  if (!page?.layers.some((layer) => layer.id === id)) return;
  commit({ ...page, layers: page.layers.map((layer) => layer.id === id ? fn(layer) : layer) }, rerender);
}

function enter(next, save = false) {
  next = normalizePage(next);
  pageRequest += 1;
  rasterRequest += 1;
  board.cancel();
  board.clearSelection();
  setRuler(false);
  showInspector(false);
  selectPane(false);
  if (settings.tool === 'calibrate' || settings.tool === 'hatch') useTool(settings.lastPen);
  history = editHistory(next);
  lastSave = failedPages.has(next.id) ? 'error' : 'saved';
  displayPage(next);
  board.fit();
  $('gallery').close();
  $('app').inert = false;
  $('app').setAttribute('aria-busy', 'false');
  if (save) return enqueueSave(next);
  else if (lastSave !== 'pending') saveStatus(lastSave, lastSave === 'error' ? 'Chưa lưu được bản phác' : 'Đã lưu trên thiết bị');
}

function renderTools() {
  $('ink').dataset.tool = settings.tool;
  for (const button of document.querySelectorAll('#toolrail [data-tool], #extra-tools [data-tool]')) {
    const selected=button.dataset.tool==='ruler' ? rulerEnabled :
      button.dataset.tool==='brush' ? Object.hasOwn(TOOLS,settings.tool) : button.dataset.tool===settings.tool;
    button.setAttribute('aria-pressed',selected);
  }
  const shape=settings.tool==='line'||settings.tool==='rectangle';
  const preset = activePreset();
  const drawingTool = Object.hasOwn(TOOLS, settings.tool) || shape;
  $('brush-controls').hidden=settings.tool==='eraser';
  $('eraser-controls').hidden=settings.tool!=='eraser';
  penMenu.sync(settings.lastPen);
  $('eraser-size').value=settings.eraserMm;
  $('eraser-size-value').value=number(settings.eraserMm)+' mm';
  $('line-style').hidden=settings.tool!=='pen' && !shape;
  for (const button of $('line-style').querySelectorAll('[data-line-style]')) {
    button.setAttribute('aria-pressed', button.dataset.lineStyle === settings.lineStyle);
  }
  $('pen-opacity').value = Math.round(100 * preset.opacity);
  $('pen-size-value').value = number(preset.sizeMm);
  $('pen-opacity-value').value = `${Math.round(preset.opacity * 100)}%`;
  $('pen-minus').disabled = $('pen-plus').disabled = $('pen-size-value').disabled = $('pen-opacity').disabled = !drawingTool;
  for (const button of document.querySelectorAll('[data-size-mm]')) {
    button.disabled = !drawingTool;
    button.setAttribute('aria-pressed', Number(button.dataset.sizeMm) === preset.sizeMm);
  }
  const label = settings.tool === 'eraser' ? 'Tùy chỉnh tẩy' : 'Tùy chỉnh bút';
  $('brush-options').title = label;
  $('brush-options').setAttribute('aria-label', label);
  $('brush-box').setAttribute('aria-label', label);
  $('selection-tools').hidden=settings.tool!=='select';
  $('shape-tools').hidden=!shape;
  $('angle-enabled').checked=settings.snapAngle;
  $('angle-control').hidden=settings.tool!=='line';
  $('fingers').checked = settings.fingers;
  $('input-hint').textContent = settings.fingers ? 'Pencil hoặc ngón tay để vẽ · Chạm hai ngón để hoàn tác' : 'Pencil để vẽ · Chạm hai ngón để hoàn tác';
  syncColors();
}

function useTool(tool) {
  closeToolPopover();
  board.cancel();
  if (tool!=='select') board.clearSelection();
  $('snap-status').hidden=true;
  if (tool !== 'calibrate' || settings.tool !== 'calibrate') {
    calibrationPoints = [];
    precision.points([]);
  }
  settings.tool = tool;
  if (Object.hasOwn(TOOLS, tool)) settings.lastPen = tool;
  remember();
  renderTools();
  renderPointPrompt();
  if (tool==='eraser') board.previewEraser();
}

function useColor(color) {
  activePreset().color = color.toLowerCase();
  renderColorButton();
  remember();
}

function saveColor(color) {
  const value = color.toLowerCase();
  if (COLORS.includes(value) || settings.colors.includes(value)) return;
  settings.colors.unshift(value);
  remember();
  syncColors();
}

function renderColorButton() {
  const color = activePreset().color;
  const button = $('color-options');
  button.style.setProperty('--pen-ink', color);
  button.title = 'Màu bút ' + color.toUpperCase();
  button.setAttribute('aria-label', button.title);
}

function syncColors() {
  renderColorButton();
  colorMenu.sync(activePreset().color, [...new Set([...COLORS.slice(0, 3), ...settings.colors, ...COLORS.slice(3)])]);
}

function renderPointPrompt() {
  const tool = settings.tool;
  const message = tool === 'calibrate'
    ? `Chọn điểm ${calibrationPoints.length ? 'thứ hai' : 'thứ nhất'} trên đoạn có kích thước đã biết.`
    : tool === 'hatch' ? 'Chạm bên trong vùng kín để hatch.' : '';
  $('tool-instruction').textContent = message;
  $('tool-message').hidden = !message;
}

function pickPoint(tool, point) {
  if (tool === 'calibrate') {
    if (calibrationPoints.length === 2) return;
    if (calibrationPoints.length && Math.hypot(point.x-calibrationPoints[0].x,point.y-calibrationPoints[0].y) < 2) {
      notice('Hai điểm quá gần nhau. Hãy chọn điểm thứ hai cách xa hơn.');
      return;
    }
    calibrationPoints = [...calibrationPoints,point];
    precision.points(calibrationPoints);
    renderPointPrompt();
    if (calibrationPoints.length === 2) {
      $('scale-distance').value = '';
      $('scale-unit').value = page.unit;
      $('scale-error').hidden = true;
      $('scale-dialog').showModal();
      $('scale-distance').focus();
    }
    return;
  }
  const layer = page.layers.find((item) => item.id === page.active);
  if (layer.locked || !layer.visible || !layer.opacity) {
    notice('Chọn layer đang hiện và mở khóa để hatch.');
    return;
  }
  const hatch = layer.hatches.find((item) => hatchContains(item,point));
  const region = hatch ?? findHatch(page,image,point);
  if (!region) { notice('Không tìm thấy vùng kín. Khép đường bao rồi thử lại.'); return; }
  const area = region.pixels * mmPerUnit(page) ** 2 / 1_000_000;
  if (!hatch) updateLayer(layer.id, (current) => ({ ...current, hatches:[...current.hatches,{ ...region,id:uid(),color:settings.presets[settings.lastPen].color }] }));
  notice(`Diện tích vùng ≈ ${number(area,6)} m²`);
}

function layerButton(name, label, action, style = 'button icon mini') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = style;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon(name);
  button.addEventListener('click', action);
  return button;
}

function layerRow(layer) {
  const row = document.createElement('div');
  const selected = layer.id === page.active;
  row.className = `layer-row${selected ? ' selected' : ''}${layer.visible ? '' : ' is-hidden'}`;
  row.dataset.layer = layer.id;
  const select = layerButton('layers', layer.name, () => {
    if (page.active !== layer.id) commit({ ...page, active: layer.id });
  }, 'layer-select');
  select.setAttribute('aria-pressed', selected);
  const name = document.createElement('span');
  name.textContent = layer.name;
  select.append(name);
  const toggle = (field, isSet, choices, labels) => layerButton(choices[Number(isSet)], `${labels[Number(isSet)]} ${layer.name}`, () => updateLayer(layer.id, (current) => ({ ...current, [field]: !current[field] })));
  const visibility = toggle('visible', layer.visible, ['eyeOff', 'eye'], ['Hiện layer', 'Ẩn layer']);
  visibility.dataset.control = 'visible';
  const lock = toggle('locked', layer.locked, ['unlock', 'lock'], ['Khóa layer', 'Mở khóa layer']);
  lock.dataset.control = 'locked';
  select.dataset.control = 'select';
  row.append(select, visibility, lock);
  return row;
}

function renderDocument() {
  const title = document.createElement('span');
  title.textContent = page.title;
  $('title').replaceChildren(title);
  $('title').insertAdjacentHTML('beforeend', icon('edit'));
  $('title').setAttribute('aria-label', `Đổi tên bản phác ${page.title}`);
  renderHistory();
  $('export').disabled = false;
  $('grid').checked = page.grid;
  $('ruler-unit').textContent = page.unit;
  $('ruler-unit-select').value = page.unit;
  const size = paperSize(page);
  $('paper-label').textContent = page.paper.format === 'legacy' ? '4:3' : `${page.paper.format} · ${size.mmWidth} × ${size.mmHeight} mm`;
  const ratio = size.width * mmPerUnit(page) / size.mmWidth;
  lastRatio = ratio >= 1 ? `1:${number(ratio)}` : `${number(1 / ratio)}:1`;
  $('page-scale').value = lastRatio;
  $('reset-scale').hidden = page.scale === null;
  $('clear-guides').hidden = !page.guides.length;
  $('add-layer').disabled = page.layers.length >= 40;
  const bg = page.background;
  $('image-settings').hidden = !bg;
  $('locked-base').hidden = !bg;
  $('import-pdf').lastChild.textContent=bg?.pageNumber?' Đổi PDF nền':' Nhập PDF làm nền';
  if (bg) {
    const name=bg.pageNumber?bg.name+' · Trang '+bg.pageNumber:bg.name;
    $('image-name').textContent = name;
    $('locked-base-name').textContent = name;
    $('image-visible').checked = bg.visible;
    $('image-opacity').value = Math.round(100 * bg.opacity);
    $('image-opacity-value').value = `${Math.round(100 * bg.opacity)}%`;
  }
  const focused = document.activeElement;
  const owner = focused?.closest('.layer-row');
  const rows = [...page.layers].reverse().map(layerRow);
  $('layer-list').replaceChildren(...rows);
  if (owner) rows.find((row) => row.dataset.layer === owner.dataset.layer)?.querySelector(`[data-control="${focused.dataset.control}"]`)?.focus({ preventScroll: true });
  const index = page.layers.findIndex((layer) => layer.id === page.active);
  const layer = page.layers[index];
  $('layer-opacity').value = Math.round(layer.opacity * 100);
  $('layer-opacity-value').value = `${Math.round(layer.opacity * 100)}%`;
  $('raise-layer').disabled = index === page.layers.length - 1;
  $('lower-layer').disabled = index === 0;
  $('remove-layer').disabled = page.layers.length === 1 || layer.locked;
}

function renderHistory() {
  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;
}

function changeOrder(direction) {
  const layers = [...page.layers];
  const i = layers.findIndex((layer) => layer.id === page.active);
  if (!layers[i + direction]) return;
  [layers[i], layers[i + direction]] = [layers[i + direction], layers[i]];
  commit({ ...page, layers });
}

function changeName(title, current, onSubmit) {
  $('name-heading').textContent = title;
  $('name-input').value = current;
  nameAction = onSubmit;
  $('name-dialog').showModal();
  $('name-input').select();
}

function selectPane(layers) {
  $('tab-layers').setAttribute('aria-pressed', layers);
  $('tab-page').setAttribute('aria-pressed', !layers);
  $('layers-pane').hidden = !layers;
  $('page-pane').hidden = layers;
}

function showInspector(open) {
  if (open) { closeToolPopover(); penMenu.dismiss(); }
  $('inspector').classList.toggle('is-open', open);
  $('inspector').hidden=!open;
  $('inspector-toggle').setAttribute('aria-expanded', open);
}

function openMenu() {
  closeToolPopover();
  penMenu.dismiss();
  $('resume').hidden=$('title').hidden=!page;
  if (!$('gallery').open) $('gallery').showModal();
  renderGallery();
}

async function renderGallery() {
  await saveChain;
  let pages = [];
  try { pages = await listPages(); } catch { /* Unsaved pages are still visible in the current session. */ }
  for (const [id, unsaved] of failedPages) pages = [unsaved, ...pages.filter((item) => item.id !== id)];
  if (page && !pages.some((item) => item.id === page.id)) pages.unshift(page);
  const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' });
  const previewObserver = new IntersectionObserver((entries)=>{
    for (const entry of entries) if (entry.isIntersecting) {
      previewObserver.unobserve(entry.target);
      entry.target.renderThumbnail();
    }
  },{root:$('gallery')});
  const cards = pages.map((item) => {
    const card = document.createElement('button');
    card.className = 'recent-card';
    card.type = 'button';
    const thumb = document.createElement('span');
    thumb.className = 'recent-thumb'; thumb.innerHTML = icon('page');
    card.renderThumbnail=async () => {
      try {
        let entry=thumbnails.get(item.id);
        if (entry?.updated!==item.updated) {
          const source=item.background&&!item.background.data?await openPage(item.id):item;
          const decoded=source.background?.visible?await loadImage(source.background.data):null;
          entry={ updated:item.updated,data:exportCanvas(source,decoded,{scale:.16}).toDataURL('image/jpeg',.76) };
          thumbnails.set(item.id,entry);
        }
        if (!card.isConnected) return;
        const img=document.createElement('img'); img.alt=''; img.src=entry.data;
        thumb.replaceWith(img);
      } catch { /* The document stays accessible if its preview cannot be rendered. */ }
    };
    const name = document.createElement('strong');
    name.textContent = item.title;
    const sub = document.createElement('small');
    sub.textContent = failedPages.has(item.id) ? 'Chưa lưu' : date.format(item.updated);
    card.append(thumb, name, sub);
    card.addEventListener('click', async () => {
      if (item.id === page?.id) { $('gallery').close(); return; }
      const request = ++pageRequest;
      try {
        const next = failedPages.get(item.id) ?? await openPage(item.id);
        if (request === pageRequest) await enter(next);
      } catch (error) { notice(error.message); }
    });
    return card;
  });
  if (cards.length) $('recent-list').replaceChildren(...cards);
  else {
    const empty=document.createElement('p');
    empty.className='meta';
    empty.textContent='Tạo dự án để bắt đầu với một tờ giấy trắng.';
    $('recent-list').replaceChildren(empty);
  }
  cards.forEach((card)=>previewObserver.observe(card));
  $('gallery').addEventListener('close',()=>previewObserver.disconnect(),{once:true});
}

const filename = () => page.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '') || 'kitras-sketch';

function download(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

let pngFile;
let pngRequest = 0;
async function prepareExport() {
  const request = ++pngRequest;
  pngFile = undefined;
  $('download-png').disabled = true;
  $('share-png').hidden = true;
  const opts = { paper: !$('transparent').checked, image: $('include-image').checked, grid: $('include-grid').checked };
  const preview = $('export-preview');
  const ctx = preview.getContext('2d');
  try {
    const decoded = opts.image && page.background?.visible ? image ?? await loadImage(page.background.data) : null;
    if (request !== pngRequest) return;
    const rendered = exportCanvas(page, decoded, { ...opts, scale: Number($('export-size').value) });
    ctx.clearRect(0, 0, preview.width, preview.height);
    const factor = Math.min(preview.width / rendered.width,preview.height / rendered.height);
    const w = rendered.width * factor, h = rendered.height * factor;
    ctx.drawImage(rendered,(preview.width-w)/2,(preview.height-h)/2,w,h);
    const name = filename();
    const raw = await asBlob(rendered);
    const blob = await pngWithPaper(raw,rendered.width,rendered.height,paperSize(page));
    if (request !== pngRequest) return;
    pngFile = new File([blob], `${name}.png`, { type: 'image/png' });
    $('download-png').disabled = false;
    $('share-png').hidden = !navigator.canShare?.({ files: [pngFile] });
  } catch (error) { notice(error.message); }
}

function toolButton(tool,label,glyph,action,showLabel = false) {
  const button=layerButton(glyph,label,action,showLabel ? 'button outline' : 'button icon rail-button');
  button.dataset.tool = tool;
  if (showLabel) button.append(document.createTextNode(label));
  return button;
}
const rulerButton=toolButton('ruler','Thước','ruler',()=>{ closeToolPopover(); setRuler(!rulerEnabled); });
rulerButton.title='Thước. Chạm đúp thân thước hoặc dùng R để xoay.';
rulerButton.setAttribute('aria-keyshortcuts','R');
function setRuler(open) {
  rulerEnabled=open;
  rulerButton.setAttribute('aria-pressed',open);
  board.showRuler(open);
}
for (const tool of ['select','line','rectangle','hatch','hand']) {
  $('extra-tools').append(toolButton(tool,toolNames[tool],tool,()=>useTool(tool),true));
}
const moreButton=layerButton('more','Thêm',(e)=>toggleToolPopover(e.currentTarget,e.detail===0),'button icon rail-button');
moreButton.setAttribute('aria-controls','more-box');
moreButton.setAttribute('aria-expanded','false');
$('toolrail').append(toolButton('eraser','Tẩy','eraser',()=>useTool('eraser')),rulerButton,moreButton);
setRuler(false);

let openToolButton = null;
function closeToolPopover() {
  if (!openToolButton) return;
  const panel = $(openToolButton.getAttribute('aria-controls'));
  const focus = document.activeElement;
  if (panel.contains(focus) && focus.matches('input')) focus.blur();
  panel.hidden = true;
  openToolButton.setAttribute('aria-expanded', 'false');
  openToolButton = null;
}

function placeToolPopover() {
  if (!openToolButton) return;
  const content = $(openToolButton.getAttribute('aria-controls'));
  const workspace = document.querySelector('.workspace-grid').getBoundingClientRect();
  const top = openToolButton.getBoundingClientRect().top - workspace.top;
  content.style.top = Math.max(32, Math.min(top, workspace.height - content.offsetHeight - 8)) + 'px';
}

function toggleToolPopover(button, focusContent) {
  const wasOpen = openToolButton === button;
  closeToolPopover();
  if (wasOpen) return;
  penMenu.dismiss();
  const panel = $(button.getAttribute('aria-controls'));
  panel.hidden = false;
  openToolButton = button;
  button.setAttribute('aria-expanded', 'true');
  placeToolPopover();
  if (focusContent) {
    const control = Array.from(panel.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]'))
      .find((item) => !item.closest('[hidden]'));
    control?.focus({preventScroll:true});
  }
}

for (const id of ['brush-options','color-options']) {
  event(id,'click',(e)=>toggleToolPopover(e.currentTarget,e.detail===0));
}
event('pen-menu','click',closeToolPopover);
addEventListener('resize',placeToolPopover);
document.addEventListener('pointerdown',(e)=>{
  if (!e.target.closest('.tool-popover, .drawing-rail button[aria-controls]')) closeToolPopover();
},{capture:true});

event('recent', 'click', openMenu);
event('gallery','cancel',(e)=>{if (!page) e.preventDefault()});
event('new-page', 'click', () => {
  $('new-name').value='';
  for (const field of $('new-form').elements) if (field.name==='paper') field.checked=field.value===settings.format;
  $('new-orientation').value=settings.orientation;
  $('new-unit').value=settings.unit;
  $('new-dialog').showModal();
});
event('new-form', 'submit', (e) => {
  e.preventDefault();
  const format = new FormData(e.currentTarget).get('paper');
  const title=$('new-name').value.trim();
  if (!title) { $('new-name').value=''; $('new-name').reportValidity(); return; }
  const next=makePage(title,format,$('new-orientation').value);
  next.unit=$('new-unit').value;
  next.layers[0].name='Ghi chú hiện trường';
  $('new-dialog').close();
  enter(next,true);
});
for (const field of ['format','orientation','unit']) {
  $('default-'+field).value=settings[field];
  event('default-'+field,'change',(e)=>{settings[field]=e.target.value;remember()});
}
event('recover', 'click', () => $('backup-file').click());
event('backup-file', 'change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  const request = ++pageRequest;
  try {
    if (file.size > 45_000_000) throw new Error('Tệp KITRAS vượt quá giới hạn 45 MB.');
    const restored = readBackup(JSON.parse(await file.text()));
    if (restored.background) {
      const restoredImage = await loadImage(restored.background.data);
      if (Math.max(restoredImage.naturalWidth, restoredImage.naturalHeight) > (restored.background.pageNumber?3400:2048)) throw new Error('Ảnh nền trong tệp vượt giới hạn kích thước.');
    }
    if (request === pageRequest) await enter(restored, true);
  } catch (error) { notice(error instanceof SyntaxError ? 'Tệp KITRAS không đọc được.' : error.message); }
});
event('title', 'click', () => page && changeName('Đổi tên bản phác', page.title, (title) => commit({ ...page, title })));
event('name-form', 'submit', (e) => {
  e.preventDefault();
  const name = $('name-input').value.trim();
  if (!name) { notice('Nhập tên trước khi lưu.'); return; }
  $('name-dialog').close();
  nameAction(name);
});
event('undo', 'click', () => roll('undo'));
event('redo', 'click', () => roll('redo'));
event('fit', 'click', () => { closeToolPopover(); board.fit(); });
event('retry-save', 'click', () => enqueueSave(page));
event('line-style','click',(e)=>{
  const button = e.target.closest('[data-line-style]');
  if (button) { settings.lineStyle = button.dataset.lineStyle; remember(); renderTools(); }
});
event('eraser-size','input',(e)=>{
  settings.eraserMm=Number(e.target.value);
  $('eraser-size-value').value=number(settings.eraserMm)+' mm';
  board.previewEraser();
  remember();
});
function activePreset() { return settings.presets[settings.tool==='line'||settings.tool==='rectangle'?'pen':settings.lastPen]; }
function setPenSize(mm) {
  activePreset().sizeMm = Math.round(mm * 100) / 100;
  remember();
}
function setTypedSize(value) {
  const size=value.trim().replace(',','.');
  const mm=/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(size)?Number(size):NaN;
  if (!(mm>=.1 && mm<=15)) return false;
  setPenSize(mm);
  return true;
}
event('pen-size-value','input',(e)=>setTypedSize(e.target.value));
event('pen-size-value','blur',(e)=>{
  if (!setTypedSize(e.target.value)) notice('Nhập cỡ nét từ 0,10 đến 15 mm.');
  renderTools();
});
event('pen-size-value','keydown',(e)=>{ if (e.key==='Enter') { e.preventDefault(); e.currentTarget.blur(); } });
for (const [id,step] of [['pen-minus',-.05],['pen-plus',.05]]) {
  event(id,'click',()=>{ setPenSize(Math.min(15, Math.max(.1, activePreset().sizeMm + step))); renderTools(); });
}
for (const button of document.querySelectorAll('[data-size-mm]')) {
  button.addEventListener('click',()=>{ setPenSize(Number(button.dataset.sizeMm)); renderTools(); });
}
event('pen-opacity','input',(e)=>{ activePreset().opacity=Number(e.target.value)/100; $('pen-opacity-value').value=`${e.target.value}%`; remember(); });
event('angle-enabled','change',(e)=>{ settings.snapAngle=e.target.checked; remember(); });
event('copy-strokes','click',()=>board.editSelection('copy'));
event('clear-selection','click',board.clearSelection);
event('rotate-strokes','click',()=>{ $('angle-value').value='90'; $('rotate-dialog').showModal(); $('angle-value').select(); });
event('rotate-form','submit',(e)=>{
  e.preventDefault();
  const degrees=Number($('angle-value').value);
  $('rotate-dialog').close();
  board.editSelection('rotate',degrees);
});
event('fingers', 'change', (e) => { board.cancel(); settings.fingers = e.target.checked; remember(); renderTools(); });
event('inspector-toggle', 'click', () => showInspector(!$('inspector').classList.contains('is-open')));
event('tab-layers', 'click', () => selectPane(true));
event('tab-page', 'click', () => selectPane(false));
event('grid', 'change', (e) => commit({ ...page, grid: e.target.checked }));
event('ruler-unit', 'click', () => commit({ ...page,unit:page.unit === 'mm' ? 'cm' : 'mm' }));
event('ruler-unit-select', 'change', (e) => commit({ ...page,unit:e.target.value }));
event('set-scale', 'click', () => { showInspector(false); calibrationPoints = []; precision.points([]); useTool('calibrate'); });
event('reset-scale', 'click', () => commit({ ...page,scale:null }));
event('clear-guides', 'click', () => commit({ ...page,guides:[] }));
event('end-point-tool', 'click', () => useTool(settings.lastPen));
event('scale-dialog', 'close', () => useTool(settings.lastPen));
event('scale-form', 'submit', (e) => {
  e.preventDefault();
  const input = $('scale-distance').value.trim().replace(',','.');
  const mm = /^[0-9]+(?:\.[0-9]+)?$/.test(input) ? Number(input) * ($('scale-unit').value === 'cm' ? 10 : 1) : NaN;
  const scale = calibrationPoints.length === 2 ? scaleFromPoints(...calibrationPoints,mm) : null;
  if (!scale) {
    $('scale-error').textContent = 'Nhập khoảng cách lớn hơn 0, ví dụ 2400 hoặc 2400,5.';
    $('scale-error').hidden = false;
    return;
  }
  commit({ ...page,scale });
  $('scale-dialog').close();
  notice(`Đã cân tỷ lệ giấy ${lastRatio}`);
});
event('add-layer', 'click', () => {
  if (page.layers.length >= 40) return;
  const layer = makeLayer(`Tờ can ${page.layers.length + 1}`);
  commit({ ...page, layers: [...page.layers, layer], active: layer.id });
});
event('layer-opacity', 'input', (e) => { $('layer-opacity-value').value = `${e.target.value}%`; });
event('layer-opacity', 'change', (e) => updateLayer(page.active, (layer) => ({ ...layer, opacity: Number(e.target.value) / 100 })));
event('raise-layer', 'click', () => changeOrder(1));
event('lower-layer', 'click', () => changeOrder(-1));
event('rename-layer', 'click', () => {
  const layer = page.layers.find((item) => item.id === page.active);
  changeName('Đổi tên layer', layer.name, (name) => updateLayer(layer.id, (item) => ({ ...item, name })));
});
event('remove-layer', 'click', () => {
  const layer = page.layers.find((item) => item.id === page.active);
  removeTarget = layer.id;
  $('remove-message').textContent = `Xóa layer “${layer.name}” và các nét trên layer này? Bạn có thể hoàn tác.`;
  $('remove-dialog').showModal();
});
event('confirm-remove', 'click', () => {
  $('remove-dialog').close();
  if (page.layers.length <= 1) return;
  const layers = page.layers.filter((layer) => layer.id !== removeTarget);
  commit({ ...page, layers, active: page.active === removeTarget ? layers.at(-1).id : page.active });
});
event('import-image', 'click', () => $('raster-file').click());
for (const id of ['import','import-pdf']) event(id,'click',()=>$('pdf-file').click());
let pdfImport;
function releasePdf(session) {
  session?.dispose?.().catch(()=>{});
}
event('pdf-dialog','close',()=>{
  const session=pdfImport;
  pdfImport=undefined;
  releasePdf(session);
});
event('pdf-file','change',async(e)=>{
  const [file]=e.target.files;
  e.target.value='';
  if (!file||!page) return;
  const session={file,project:page.id,revision:0};
  releasePdf(pdfImport);
  pdfImport=session;
  $('pdf-filename').textContent=file.name;
  $('pdf-page').replaceChildren();
  $('pdf-preview').width=0;
  $('pdf-page').disabled=$('apply-pdf').disabled=true;
  $('pdf-status').textContent='Đang đọc PDF…';
  $('pdf-dialog').showModal();
  try {
    Object.assign(session,await openPdf(file));
    if (pdfImport!==session) { releasePdf(session); return; }
    const options=document.createDocumentFragment();
    for (let number=1;number<=session.document.numPages;number+=1) {
      options.append(new Option(number+' / '+session.document.numPages,number));
    }
    $('pdf-page').append(options);
    $('pdf-page').disabled=false;
    await previewPdf(session);
  } catch (error) {
    if (pdfImport===session) $('pdf-status').textContent=error.message;
  }
});
async function previewPdf(session) {
  const revision=++session.revision;
  const number=Number($('pdf-page').value);
  $('apply-pdf').disabled=true;
  $('pdf-status').textContent='Đang dựng trang…';
  try {
    const canvas=document.createElement('canvas');
    await renderPdfPage(session.document,number,canvas,680);
    if (pdfImport!==session||revision!==session.revision) return;
    const preview=$('pdf-preview');
    preview.width=canvas.width;
    preview.height=canvas.height;
    preview.getContext('2d').drawImage(canvas,0,0);
    $('pdf-status').textContent='';
    $('apply-pdf').disabled=false;
  } catch {
    if (pdfImport===session&&revision===session.revision) $('pdf-status').textContent='Không dựng được trang này.';
  }
}
event('pdf-page','change',()=>previewPdf(pdfImport));
event('apply-pdf','click',async()=>{
  const session=pdfImport;
  const number=Number($('pdf-page').value);
  $('pdf-page').disabled=$('apply-pdf').disabled=true;
  $('pdf-status').textContent='Đang đặt mặt bằng…';
  try {
    const background=await pdfBackground(session.document,number,session.file.name);
    const loaded=await loadImage(background.data);
    if (pdfImport!==session||page.id!==session.project) return;
    rasterRequest+=1;
    image=loaded;
    imageId=background.id;
    imageLoading=undefined;
    commit({...page,background,scale:null});
    $('pdf-dialog').close();
    selectPane(true);
    notice('Đã đặt PDF dưới các tờ can.');
  } catch (error) {
    if (pdfImport!==session) return;
    $('pdf-status').textContent=error.message;
    $('pdf-page').disabled=$('apply-pdf').disabled=false;
  }
});
event('raster-file', 'change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  const request = ++rasterRequest;
  try {
    const background = await readRaster(file);
    const loaded = await loadImage(background.data);
    if (request !== rasterRequest) return;
    image = loaded;
    imageId = background.id;
    imageLoading = undefined;
    commit({ ...page, background });
  } catch (error) { notice(error.message); }
});
event('image-visible', 'change', (e) => commit({ ...page, background: { ...page.background, visible: e.target.checked } }));
event('image-opacity', 'input', (e) => { $('image-opacity-value').value = `${e.target.value}%`; });
event('image-opacity', 'change', (e) => commit({ ...page, background: { ...page.background, opacity: Number(e.target.value) / 100 } }));
event('remove-image', 'click', () => { rasterRequest += 1; commit({ ...page, background: null }); });
event('save-backup', 'click', () => {
  if (!page) return;
  const { thumbnail, ...editable } = page;
  download(new File([JSON.stringify(makeBackup(editable))], `${filename()}.kitras`, { type: 'application/json' }));
});

event('export', 'click', () => {
  $('include-image').checked = !!page.background?.visible;
  $('include-image').disabled = !$('include-image').checked;
  $('include-grid').checked = false;
  $('include-grid').disabled = !page.grid;
  const size = paperSize(page);
  for (const option of $('export-size').options) option.textContent = `${Math.round(size.width * Number(option.value))} × ${Math.round(size.height * Number(option.value))} px`;
  $('export-dialog').showModal();
  prepareExport();
});
event('transparent', 'change', (e) => {
  if (e.target.checked) { $('include-image').checked = false; $('include-grid').checked = false; }
  prepareExport();
});
for (const id of ['export-size', 'include-image', 'include-grid']) event(id, 'change', prepareExport);
event('download-png', 'click', () => { if (pngFile) { download(pngFile); $('export-dialog').close(); } });
event('download-pdf','click',async()=>{
  const button=$('download-pdf');
  const source=page;
  const name=filename();
  const paper=paperSize(source);
  const withImage=$('include-image').checked;
  const grid=$('include-grid').checked;
  button.disabled=true;
  try {
    const decoded=withImage&&source.background?.visible ? image??await loadImage(source.background.data) : null;
    const scale=Math.min(4, paper.mmWidth*300/25.4/paper.width, 4800/Math.max(paper.width,paper.height));
    const rendered=exportCanvas(source,decoded,{scale,image:withImage,grid});
    const jpeg=await asBlob(rendered,'image/jpeg',.96);
    const pdf=printablePdf(jpeg,rendered.width,rendered.height,paper);
    download(new File([pdf],name+'.pdf',{type:pdf.type}));
    $('export-dialog').close();
  } catch (error) { notice(error.message); }
  finally { button.disabled=false; }
});
event('share-png', 'click', async () => {
  try { await navigator.share({ files: [pngFile], title: page.title }); $('export-dialog').close(); }
  catch (error) { if (error.name !== 'AbortError') notice('Không chia sẻ được. Bạn có thể lưu PNG vào Tệp.'); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openToolButton) {
    const trigger = openToolButton;
    closeToolPopover();
    trigger.focus({preventScroll:true});
    return;
  }
  if (e.target.matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    roll(e.shiftKey ? 'redo' : 'undo');
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    roll('redo');
  } else if (rulerEnabled && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase()==='r') {
    board.rotateRuler();
  } else if (e.key === 'Escape') {
    showInspector(false);
    if (rulerEnabled) setRuler(false);
    if (settings.tool==='select') board.clearSelection();
    if (settings.tool==='line'||settings.tool==='rectangle') board.cancel();
    if (settings.tool === 'calibrate' || settings.tool === 'hatch') useTool(settings.lastPen);
  }
});

async function init() {
  renderTools();
  try {
    const pages = await listPages();
    if (page) return;
    if (pages.length) {
      const initial = await openPage(pages[0].id);
      if (!page) await enter(initial);
    }
  } catch {
    notice('Không mở được bộ nhớ. Hãy thử lưu lại hoặc sao lưu bản phác.');
  }
  openMenu();
}

async function protectStorage() {
  const button=$('protect-storage');
  if (typeof navigator.storage?.persist !== 'function') { button.hidden=true; return; }
  try {
    if (await navigator.storage.persisted() || await navigator.storage.persist()) {
      button.disabled=true;
      button.textContent='Lưu trữ lâu dài đã bật';
      return;
    }
  } catch { /* Continue to offer the existing offline save and export flows. */ }
  button.title='Trình duyệt quyết định chế độ lưu trữ lâu dài.';
}
event('protect-storage','click',protectStorage);
document.addEventListener('pointerup',protectStorage,{once:true,capture:true});

if ('serviceWorker' in navigator) {
  const startedWithWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (startedWithWorker) {
      $('refresh-app').hidden = false;
      notice('Bản cập nhật đã sẵn sàng. Vào Menu để tải bản mới.');
    }
  });
  event('refresh-app','click',async () => { await saveChain; if (lastSave === 'error') notice('Sao lưu bản phác trước khi tải lại.'); else location.reload(); });
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    $('offline-state').textContent = 'Sẵn sàng dùng offline';
  }).catch(() => { $('offline-state').textContent = 'Chưa sẵn sàng offline'; });
} else $('offline-state').textContent = 'Chưa sẵn sàng offline';

init();
