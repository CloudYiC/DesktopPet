import { useEffect, useRef, useState } from 'react';
import { getAskSettings, saveAskSettings, testAskSettings, type AskSettings, type AskSettingsInput } from '../bridge/askYiyiBridge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import styles from './AskYiyi.module.scss';

const empty: AskSettings = { enabled: false, baseUrl: '', model: '', hasKey: false, revision: '' };
export const describeError = (reason: unknown) => reason instanceof Error ? reason.message : '操作失败，请稍后重试。';

/** No saved secret is returned to the WebView. All changes are explicit, including clearing a key. */
export function AskServiceSettings({ onSaved, onClose }: {
  onSaved?: (value: AskSettings) => void;
  onClose?: () => void;
}) {
  const [saved, setSaved] = useState<AskSettings>(empty);
  const [draft, setDraft] = useState<AskSettingsInput>(empty);
  const [busy, setBusy] = useState<'read' | 'save' | 'test' | ''>('read');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const token = useRef<AbortController>();
  function reset(s: AskSettings) {
    setSaved(s);
    setDraft({ enabled: s.enabled, model: s.model, baseUrl: s.baseUrl });
    setLoaded(true);
  }
  function load() {
    const op = token.current = new AbortController();
    setBusy('read'); setError('');
    void getAskSettings().then(s => { if (!op.signal.aborted) reset(s); })
      .catch(e => { if (!op.signal.aborted) setError(describeError(e)); })
      .finally(() => { if (!op.signal.aborted) setBusy(''); });
  }
  useEffect(() => { load(); return () => token.current?.abort(); }, []);
  function change(patch: Partial<AskSettingsInput>) {
    setDraft(prev => ({ ...prev, ...patch })); setMessage(''); setError('');
  }
  const different = saved.hasKey && draft.baseUrl.trim() !== saved.baseUrl;
  const insecure = /^http:\/\//i.test(draft.baseUrl.trim());
  async function act(test: boolean) {
    if (busy || !loaded) return;
    const input: AskSettingsInput = {
      enabled: draft.enabled, baseUrl: draft.baseUrl.trim(), model: draft.model.trim(),
      ...(draft.clearKey ? { clearKey: true } : draft.apiKey?.trim() ? { apiKey: draft.apiKey.trim() } : {}),
    };
    if ((input.enabled || test) && (!input.baseUrl || !input.model)) { setError('请填写服务地址和模型名称。'); return; }
    if (different && !input.apiKey && !input.clearKey) { setError('服务地址已变更，请重新填写密钥，或选择清除原密钥。'); return; }
    const op = token.current = new AbortController();
    setBusy(test ? 'test' : 'save'); setMessage(''); setError('');
    try {
      if (test) {
        await testAskSettings({ ...input, enabled: true }, op.signal);
        if (!op.signal.aborted) setMessage('连接测试通过。修改后请保存。');
      } else {
        const next = await saveAskSettings(input);
        if (op.signal.aborted) return;
        reset(next);
        setMessage(next.enabled ? '已保存，串口调试助手和十六进制报文分析器均可使用问依依。' : '问依依已停用。');
        onSaved?.(next);
      }
    } catch (reason) { if (!op.signal.aborted) setError(describeError(reason)); }
    finally { if (!op.signal.aborted) setBusy(''); }
  }
  const fields = <div className={styles.service}>
    {!loaded ? <div className={styles.row}>{busy ? '正在读取本机配置…' : <button onClick={load}>重新读取</button>}</div> : <>
      <label className={styles.check}><input type="checkbox" checked={draft.enabled} disabled={!!busy} onChange={e => change({ enabled: e.target.checked })} />启用问依依 · 串口调试助手与十六进制报文分析器</label>
      <label>服务地址（兼容 Chat Completions）
        <input autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={1024} value={draft.baseUrl} disabled={!!busy} placeholder="https://服务地址/v1" onChange={e => change({ baseUrl:e.target.value })} />
      </label>
      <div className={styles.pair}>
        <label>模型名称<input autoComplete="off" maxLength={160} disabled={!!busy} value={draft.model} placeholder="填写服务提供的模型 ID" onChange={e => change({ model:e.target.value })}/></label>
        <label>API Key（可选）<input type="password" autoComplete="new-password" spellCheck={false} maxLength={4096} disabled={!!busy || draft.clearKey} value={draft.apiKey ?? ''} placeholder={saved.hasKey && !different ? '已加密保存，留空沿用' : '无鉴权的内网服务可留空'} onChange={e => change({ apiKey:e.target.value })}/></label>
      </div>
      {saved.hasKey && <label className={styles.check}><input type="checkbox" checked={!!draft.clearKey} disabled={!!busy} onChange={e => change({ clearKey:e.target.checked, apiKey:'' })}/>清除原密钥</label>}
      {insecure && <div className={styles.warning}>HTTP 不加密请求及密钥，仅限可信内网 IP 或本机。建议使用 HTTPS。</div>}
      <div className={styles.muted}>测试只发送固定测试短句。只访问指定服务，失败不自动切换。密钥由 Windows 当前用户加密保存。</div>
      <div className={styles.row}>
        {busy === 'test' ? <button onClick={() => { token.current?.abort(); setBusy(''); setMessage('已停止测试。'); }}>停止测试</button> :
          <button disabled={!!busy} onClick={() => void act(true)}>测试连接</button>}
        {!onClose && <button className={styles.primary} disabled={!!busy} onClick={() => void act(false)}>保存设置</button>}
        {message && <span className={styles.info} role="status">{message}</span>}
      </div>
    </>}
    {error && <div role="alert" className={styles.error}>{error}</div>}
  </div>;
  return onClose ? <ConfirmDialog open size="wide" tone="primary" title="问依依 · AI 服务" confirmLabel="保存设置" busy={busy === 'save'} confirmDisabled={!loaded || !!busy} onConfirm={() => void act(false)} onCancel={onClose}>{fields}</ConfirmDialog> : fields;
}
