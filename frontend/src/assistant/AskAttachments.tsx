import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { acceptedFiles, AttachmentError, excerptLimit, readAttachment, type AskAttachment } from './askAttachmentModel';
import styles from './AskAttachments.module.scss';

export type { AskAttachment } from './askAttachmentModel';

type Props = { onAdd: (attachment: AskAttachment) => void; onClose: () => void };

export function AskAttachments({ onAdd, onClose }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController>();
  const [attachment, setAttachment] = useState<AskAttachment>();
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(false);
  const valid = !!attachment && (!!attachment.image || (draft.trim().length > 0 && draft.length <= excerptLimit));

  useEffect(() => () => pending.current?.abort(), []);

  async function selectFile(file: File) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setAttachment(undefined);
    setError('');
    setStatus('');
    setQuery('');
    setSelected(false);
    try {
      const next = await readAttachment(file, controller.signal);
      if (controller.signal.aborted) return;
      setAttachment(next);
      setDraft(next.text);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof AttachmentError ? e.message : '无法读取附件，请检查格式、加密状态或换一个文件。');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function findNext() {
    const field = editor.current;
    const keyword = query.trim();
    if (!field || !keyword) return;
    const text = field.value.toLowerCase();
    const term = keyword.toLowerCase();
    let index = text.indexOf(term, field.selectionEnd);
    if (index < 0) index = text.indexOf(term);
    if (index < 0) { setStatus('没有找到匹配内容'); return; }
    field.setSelectionRange(index, index + keyword.length);
    field.focus();
    setStatus('');
  }

  function keepSelection() {
    const field = editor.current;
    if (!field || field.selectionStart === field.selectionEnd) return;
    setDraft(field.value.slice(field.selectionStart, field.selectionEnd));
    setSelected(false);
    setStatus('');
  }

  function add() {
    if (!attachment || !valid) return;
    onAdd({ ...attachment, text: draft.trim() });
    onClose();
  }

  return <ConfirmDialog open title="问依依 · 添加附件" tone="primary" size="wide"
    confirmLabel="添加到草稿" confirmDisabled={!valid} onCancel={onClose} onConfirm={add} error={error}>
    <div className={styles.content}>
      <div className={styles.picker}>
        <input type="file" ref={fileInput} hidden accept={acceptedFiles} aria-label="选择附件文件" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void selectFile(file);
        }} />
        <span role="status">{loading ? '正在本机提取内容…' : attachment?.name || '从本机选择一份资料'}</span>
        <button type="button" onClick={() => fileInput.current?.click()}>{attachment || loading ? '更换附件' : '选择文件'}</button>
      </div>
      {!attachment && <span className={styles.note}>DOCX / PDF ≤ 12 MB，UTF-8 TXT ≤ 1 MB，PNG / JPEG ≤ 1.5 MB。PDF 仅提取文字，扫描件请改用截图。</span>}
      {attachment && (attachment.image
        ? <img className={styles.image} src={attachment.image} alt="待引用的本地图片" />
        : <>
          <div className={styles.search}>
            <input type="search" placeholder="查找协议、字段或页码…" aria-label="查找附件正文" value={query} onChange={e => { setQuery(e.target.value); setStatus(''); }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); findNext(); } }} />
            <button type="button" disabled={!query.trim()} onClick={findNext}>查找下一个</button>
          </div>
          {status && <span className={styles.note} role="status">{status}</span>}
          <label>本次引用的正文（可直接编辑）
            <textarea spellCheck={false} ref={editor} value={draft} onChange={e => { setDraft(e.target.value); setStatus(''); }}
              onSelect={e => setSelected(e.currentTarget.selectionStart !== e.currentTarget.selectionEnd)} />
          </label>
          <div className={styles.actions}>
            <span className={draft.length > excerptLimit ? styles.tooLong : styles.note}>{draft.length} / {excerptLimit} 字{draft.length > excerptLimit && '，请截取选段'}</span>
            <button type="button" disabled={!selected} onClick={keepSelection}>仅保留选区</button>
            <button type="button" disabled={draft === attachment.text} onClick={() => { setDraft(attachment.text); setSelected(false); setStatus(''); }}>还原正文</button>
          </div>
        </>)}
      <span className={styles.note}>仅在本机预览，确认发送后模型才会收到所附内容。</span>
    </div>
  </ConfirmDialog>;
}
