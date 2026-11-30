import { uid } from './model.mjs';

const asset = (path) => new URL('./pdfjs/' + path, import.meta.url).href;

export async function openPdf(file) {
  if (file.size > 60_000_000) throw new Error('Tệp PDF vượt quá 60 MB.');
  const pdf = await import('./pdfjs/legacy/build/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc = asset('legacy/build/pdf.worker.min.mjs');
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false,
    cMapUrl: asset('cmaps/'), cMapPacked: true, standardFontDataUrl: asset('standard_fonts/'),
    wasmUrl: asset('wasm/'), iccUrl: asset('iccs/'),
  });
  try {
    return { document:await task.promise, dispose:()=>task.destroy() };
  } catch (error) {
    await task.destroy().catch(() => {});
    if (error.name === 'PasswordException') throw new Error('Hãy mở khóa PDF trước khi nhập.');
    throw new Error('Không đọc được PDF. Hãy thử một tệp PDF khác.');
  }
}

export async function renderPdfPage(document, number, canvas, edge) {
  const page = await document.getPage(number);
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: edge / Math.max(original.width, original.height) });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  try {
    await page.render({ canvas, viewport, background: '#fffefa' }).promise;
  } finally {
    page.cleanup();
  }
}

export async function pdfBackground(document, number, name) {
  const canvas = window.document.createElement('canvas');
  await renderPdfPage(document, number, canvas, 3400);
  let data = canvas.toDataURL('image/png');
  if (data.length > 12_000_000) data = canvas.toDataURL('image/jpeg', .94);
  if (data.length > 12_000_000) throw new Error('Trang PDF quá lớn để lưu.');
  return { id: uid(), data, name: name.slice(0, 250) || 'Mặt bằng.pdf', pageNumber: number, opacity: .85, visible: true };
}

export function printablePdf(jpeg, width, height, paper) {
  const mm = 72 / 25.4;
  const w = (paper.mmWidth * mm).toFixed(5), h = (paper.mmHeight * mm).toFixed(5);
  const body = 'q\n' + w + ' 0 0 ' + h + ' 0 0 cm\n/Artwork Do\nQ\n';
  const parts = [];
  const offsets = [0];
  let length = 0;
  const encoder = new TextEncoder();
  function append(part) {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.byteLength ?? bytes.size;
  }
  function object(...content) {
    offsets.push(length);
    append((offsets.length - 1) + ' 0 obj\n');
    content.forEach(append);
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Artwork 4 0 R >> >> /Contents 5 0 R >>');
  object('<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.size + ' >>\nstream\n', jpeg, '\nendstream');
  object('<< /Length ' + body.length + ' >>\nstream\n' + body + 'endstream');
  const start = length;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}
