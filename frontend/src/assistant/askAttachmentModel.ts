export type AskAttachment = { name: string; text: string; image?: string };
export const excerptLimit = 20_000;
export const extractedLimit = 1_000_000;
const MiB = 1024 * 1024;
const imageLimit = 1.5 * MiB;
const documentLimit = 12 * MiB;
const formats = ['docx', 'pdf', 'txt', 'png', 'jpg', 'jpeg'];
export const acceptedFiles = formats.map(extension => '.' + extension).join(',');

export class AttachmentError extends Error {}

function extractDocx(xml: Uint8Array): string {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(xml);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new AttachmentError('文档含不支持的 XML 声明。');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const ns = doc.documentElement.namespaceURI;
  if (!ns || doc.documentElement.localName !== 'document' || doc.getElementsByTagName('parsererror').length) {
    throw new AttachmentError('Word 正文格式无效。');
  }
  const body = doc.getElementsByTagNameNS(ns, 'body')[0];
  if (!body) throw new AttachmentError('找不到 Word 正文。');

  // Read Word text runs only. Preserve table cells so offsets, types and units stay together.
  const lines: string[] = [];
  let line = '';
  const flush = () => { if (line.trim()) lines.push(line.trim()); line = ''; };
  const walk = (node: Element, cell = false, depth = 0) => {
    if (depth > 100) throw new AttachmentError('文档嵌套过深，请另存为 TXT。');
    const tag = node.namespaceURI === ns ? node.localName : '';
    if (tag === 'del' || tag === 'moveFrom' || tag === 'drawing' || tag === 'object') return;
    if (tag === 't') { line += node.textContent; return; }
    if (tag === 'tab') line += '\t';
    if (tag === 'br' || tag === 'cr') line += '\n';
    for (const child of node.children) walk(child, cell || tag === 'tc', depth + 1);
    if (tag === 'p' && cell) line += ' ';
    else if (tag === 'tc') line += '\t';
    else if (tag === 'p' || tag === 'tr') flush();
  };
  walk(body);
  flush();
  return lines.join('\n');
}

async function wordText(data: Uint8Array) {
  const { unzipSync } = await import('fflate');
  const path = 'word/document.xml';
  let entries = 0;
  let found = false;
  const zip = unzipSync(data, { filter(entry) {
    if (++entries > 4096) throw new AttachmentError('Word 文档包含过多文件。');
    if (entry.name !== path) return false;
    if (found || entry.originalSize > documentLimit || entry.size > documentLimit) {
      throw new AttachmentError('Word 正文重复或解压后超过 12 MB，请先拆分文档。');
    }
    found = true;
    return true;
  } });
  if (!zip[path]?.length) throw new AttachmentError('找不到 Word 正文，请选择未加密的 DOCX。');
  return extractDocx(zip[path]);
}

// Bound the decoded bitmap before decoding; a small compressed file may contain huge dimensions.
function imageSize(bytes: Uint8Array, png: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (png && bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && view.getUint32(12) === 0x49484452) {
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (!png && bytes.length > 4 && view.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 9 < bytes.length && bytes[i] === 0xff) {
      while (bytes[i] === 0xff) i++;
      if (i + 8 >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9) break;
      const size = view.getUint16(i);
      if (size < 2 || i + size > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xc3 && size >= 8) return [view.getUint16(i + 5), view.getUint16(i + 3)];
      i += size;
    }
  }
  throw new AttachmentError('图片内容与扩展名不符或格式不受支持。请使用 PNG 或 JPEG。');
}

async function imageUrl(bytes: Uint8Array, png: boolean, signal: AbortSignal) {
  const [width, height] = imageSize(bytes, png);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 12_000_000) {
    throw new AttachmentError('请使用不超过 1200 万像素、单边不超过 8192 像素的图片。');
  }
  const type = png ? 'image/png' : 'image/jpeg';
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  try {
    signal.throwIfAborted();
    // Re-encode pixels instead of forwarding metadata, appended bytes or original file paths.
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new AttachmentError('图片处理不可用。');
    context.drawImage(bitmap, 0, 0);
    const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.92));
    if (!output || output.size > imageLimit) throw new AttachmentError('去除元数据后的图片超过 1.5 MB，请先缩小图片。');
    signal.throwIfAborted();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(output);
    });
  } finally { bitmap.close(); }
}

export async function readAttachment(file: File, signal: AbortSignal): Promise<AskAttachment> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!file.name.includes('.') || !formats.includes(ext)) throw new AttachmentError('仅支持 DOCX、PDF、TXT、PNG、JPG 和 JPEG。');
  if (!file.size) throw new AttachmentError('文件为空。');
  const image = ['png', 'jpg', 'jpeg'].includes(ext);
  const max = image ? imageLimit : ext === 'txt' ? MiB : documentLimit;
  if (file.size > max) throw new AttachmentError('此类文件不能超过 ' + max / MiB + ' MB。');
  const name = file.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 255);
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (image) return { name, text: '', image: await imageUrl(data, ext === 'png', signal) };

  let text: string;
  if (ext === 'docx') text = await wordText(data);
  else if (ext === 'pdf') {
    const { pdfText } = await import('./askPdf');
    text = await pdfText(data, signal);
  } else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new AttachmentError('请将 TXT 文件另存为 UTF-8 编码。'); }
    if (text.includes('\0')) throw new AttachmentError('此文件不是 UTF-8 纯文本。');
  }
  signal.throwIfAborted();
  text = text.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new AttachmentError('未提取到正文。扫描件请改用截图，或粘贴文字。');
  if (text.length > extractedLimit) throw new AttachmentError('正文超过 100 万字，请拆分文件或粘贴选段。');
  return { name, text };
}
