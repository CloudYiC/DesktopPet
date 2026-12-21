import { getDocument, GlobalWorkerOptions, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&url';
import { AttachmentError, extractedLimit } from './askAttachmentModel';

// Vite emits bundled CJK mappings with hashed names. A PDF cannot choose a remote URL.
const maps = import.meta.glob<string>('../../node_modules/pdfjs-dist/cmaps/*.bcmap', {
  eager: true, query: '?url', import: 'default',
});

class LocalPdfData {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const url = maps['../../node_modules/pdfjs-dist/cmaps/' + filename];
    if (kind !== 'cMapUrl' || !url) throw new Error('Missing built-in PDF resource');
    const response = await fetch(url);
    if (!response.ok) throw new Error('Cannot read bundled PDF CMap');
    return new Uint8Array(await response.arrayBuffer());
  }
}

export async function pdfText(data: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({
    data, useWorkerFetch: false, BinaryDataFactory: LocalPdfData,
    useWasm: false, disableFontFace: true, useSystemFonts: true, enableXfa: false, maxImageSize: 0,
  });
  const abort = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 300) throw new AttachmentError('PDF 超过 300 页，请先导出需要的章节。');
    const pages: string[] = [];
    let length = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('').trim();
      page.cleanup();
      length += text.length;
      if (length > extractedLimit) throw new AttachmentError('PDF 正文超过 100 万字，请先截取需要的章节。');
      if (text) pages.push('【第 ' + i + ' 页】\n' + text);
    }
    return pages.join('\n\n');
  } catch (error) {
    if (error instanceof PasswordException) throw new AttachmentError('此 PDF 需要密码，请先在本机打开并复制需要的内容。');
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (!signal.aborted) await task.destroy();
  }
}
