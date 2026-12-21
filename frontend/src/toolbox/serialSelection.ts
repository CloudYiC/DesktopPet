/** A native read is a chunk, not a frame. Preserve payload boundaries exactly:
 * text chunks have no implicit newline; HEX chunks have a single byte separator.
 * Never quote directions, timestamps, connection errors or decoder placeholders. */
export function serialSelection(log: HTMLElement, mode: 'text' | 'hex') {
  const selection = log.ownerDocument.getSelection();
  const missing = '请在收发记录中选中要引用的内容。可先暂停显示。';
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) throw new Error(missing);
  const range = selection.getRangeAt(0);
  if (!log.contains(range.commonAncestorContainer)) throw new Error(missing);
  let direction = '', text = '';
  for (const element of log.querySelectorAll<HTMLElement>('code[data-direction]')) {
    const node = element.firstChild;
    if (!node || !range.intersectsNode(node)) continue;
    const start = range.startContainer === node ? range.startOffset : 0;
    const end = range.endContainer === node ? range.endOffset : undefined;
    const value = (node.textContent ?? '').slice(start, end);
    const part = mode === 'hex' ? value.trim() : value;
    if (!part) continue;
    if (direction && direction !== element.dataset.direction) throw new Error('请分开引用 RX 和 TX，避免混合两个方向的数据。');
    direction = element.dataset.direction!;
    if (mode === 'hex' && !/^[\da-f]{2}(?: [\da-f]{2})*$/i.test(part)) {
      throw new Error('请完整选中每个 HEX 字节的两位数字。');
    }
    if (text && mode === 'hex') text += ' ';
    text += part;
    if (text.length > 20000) throw new Error('单次引用最多 20000 个字符，请缩小选区。');
  }
  if (!text) throw new Error(missing);
  const label = mode === 'hex' ? `HEX · ${(text.length + 1) / 3} B` : `文本 · ${Array.from(text).length} 字符`;
  return { name: `${direction.toUpperCase()} · ${label}`, text };
}
