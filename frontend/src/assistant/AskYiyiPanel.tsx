import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chatAskYiyi, getAskSettings, type AskSettings } from '../bridge/askYiyiBridge';
import { serialPayload } from '../bridge/serialBridge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AskAttachments, type AskAttachment } from './AskAttachments';
import { excerptLimit } from './askAttachmentModel';
import { askProfile, type AskSource } from './askProfiles';
import { AskServiceSettings, describeError } from './AskServiceSettings';
import { asUser, blankDraft, blankSession, commandText, conversation, createHistory, historySize, validateRequest,
  type AskDraft, type AskHistory, type AskSession, type AskTurn } from './askConversation';
import styles from './AskYiyi.module.scss';

export type AskQuote = { id: number; name: string; text: string };
export type SerialQuote = AskQuote;
export type SerialCommand = { mode: 'hex' | 'text'; text: string };
type Props = {
  open: boolean;
  expanded: boolean;
  onClose(): void;
  onToggleExpand(): void;
  quote: AskQuote | null;
} & (
  | { tool?: 'serial'; onUseCommand(value: SerialCommand): void }
  | { tool: 'packet'; onUseCommand?: never }
  | { tool: string; toolName: string; sources: AskSource[]; onUseCommand?: never }
);

type Review = { draft: AskDraft; previous: AskTurn[]; service: AskSettings; include: boolean; retry: boolean };
// Only the service configuration is shared. Each tool keeps its own in-memory conversations and drafts.
const histories: Record<string, AskHistory> = Object.create(null);
const title = (s: AskSession) => (s.turns[0]?.question || s.turns[0]?.refs[0]?.name || s.draft.question || s.draft.refs[0]?.name || '新对话').slice(0, 45);
const sizeLimit = 16 * 1024 * 1024;
const toggleIcon = <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>;
const spark = <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 2c0 7-3 10-8 10 5 0 8 3 8 10 0-7 3-10 8-10-5 0-8-3-8-10ZM19 2v6m-3-3h6"/></svg>;

function Reference({ item, remove }: { item: AskAttachment; remove?: () => void }) {
  return <details className={styles.reference}>
    <summary>{item.name}</summary>
    {item.image && <img alt={item.name} src={item.image} />}
    {item.text && <pre>{item.text}</pre>}
    {remove && <button type="button" onClick={remove}>移除此引用</button>}
  </details>;
}

function MessagePreview({ draft }: { draft: AskDraft }) {
  const m = asUser(draft);
  return <><pre>{m.text}</pre>{m.images?.map((url,i) => <img key={i} src={url} alt={'图片 ' + (i + 1)} />)}</>;
}

export function AskYiyiPanel(props: Props) {
  // Switching tools must discard transient state too: pending requests, review dialogs and quote IDs.
  return <ToolConversation key={props.tool ?? 'serial'} {...props} />;
}

function ToolConversation(props: Props) {
  const { tool = 'serial', open, expanded, onClose, onToggleExpand, quote, onUseCommand } = props;
  const toolName = 'toolName' in props ? props.toolName : tool === 'packet' ? '报文分析' : '串口';
  const profile = askProfile(tool);
  const [store, setStore] = useState<AskHistory>(() => histories[tool] ??= createHistory());
  const current = store.sessions.find(s => s.id === store.active)!;
  const { draft, turns } = current;
  const [service, setService] = useState<AskSettings>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [listing, setListing] = useState(false);
  const [deleting, setDeleting] = useState<AskSession>();
  const [review, setReview] = useState<Review>();
  const [command, setCommand] = useState<SerialCommand>();
  const [alertText, setAlertText] = useState('');
  const [notice, setNotice] = useState('');
  const [running, setRunning] = useState<AskDraft>();
  const [part, setPart] = useState('');
  const [withoutHistory, setWithoutHistory] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const generation = useRef<AbortController>();
  const usedQuote = useRef<number>();
  const follow = useRef(true);
  const loaded = useRef(false);
  const ready = !!service?.enabled;
  const attachHistory = !withoutHistory && turns.every(t => t.revision === service?.revision);

  useEffect(() => () => { generation.current?.abort(); }, []);
  useEffect(() => {
    if (!open || loaded.current) return;
    let active = true;
    void getAskSettings().then(v => { if (active && !loaded.current) { loaded.current = true; setService(v); } })
      .catch(e => { if (active && !loaded.current) setAlertText(describeError(e)); });
    return () => { active = false; };
  }, [open]);
  useLayoutEffect(() => {
    if (open && follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, part, current.id, turns.length, running, listing]);

  function commit(next: AskHistory) {
    histories[tool] = next;
    setStore(next);
  }
  function patchSession(patch: Partial<AskSession>) {
    const h = histories[tool];
    commit({ ...h, sessions:h.sessions.map(s => s.id === current.id ? { ...s, ...patch } : s) });
  }
  function edit(patch: Partial<AskDraft>) {
    const now = histories[tool].sessions.find(s => s.id === current.id);
    if (now) patchSession({ draft: { ...now.draft, ...patch } });
  }
  function activate(next: AskSession, list = store.sessions) {
    commit({ active:next.id, sessions:list });
    setListing(false); setNotice(''); setAlertText(''); setWithoutHistory(false); setPart('');
    follow.current = true;
  }
  function newChat() {
    if (!turns.length && !draft.question && !draft.refs.length) { setListing(false); return; }
    if (store.sessions.length >= 30) { setAlertText('已有 30 个会话，请在历史中删除不再需要的对话。'); return; }
    const next = blankSession(); activate(next,[next,...store.sessions]);
  }
  function add(item: AskAttachment, packetBytes = false) {
    setListing(false);
    // A complete 64 KiB packet expands to three characters per byte plus its range label.
    // Only a snapshot from the inspector gets this allowance, never a file or pasted input.
    const limit = packetBytes ? 65536 * 3 + 512 : excerptLimit;
    if (draft.refs.length >= 6 || item.text.length > limit || historySize(store) + item.text.length + (item.image?.length || 0) > sizeLimit) {
      setAlertText('引用已达上限。每次最多 6 项，可缩小选区、移除附件或删除旧会话。'); return;
    }
    edit({ refs:[...draft.refs,item] }); setAlertText('');
    setNotice(packetBytes && item.text.length > excerptLimit ? '报文较长，可能超出模型上下文。建议仅引用需要的字节。' : '');
    input.current?.focus({ preventScroll:true });
  }
  function snapshot(source: AskSource) {
    try {
      const text = source.getText();
      if (!text.length) throw new Error('暂无可引用的内容。');
      if (text.length > excerptLimit) throw new Error('内容超过 ' + excerptLimit + ' 个字符，请缩小范围或手动粘贴片段。');
      add({ name: toolName + ' · ' + source.label, text });
    } catch (e) { setAlertText(describeError(e)); }
  }
  useEffect(() => {
    if (!quote || usedQuote.current === quote.id) return;
    usedQuote.current = quote.id;
    add({ name:quote.name, text:quote.text }, tool === 'packet');
  }, [quote]);

  function preview(retry = false) {
    if (generation.current) return;
    if (!service?.enabled) { setSettingsOpen(true); return; }
    const last = turns[turns.length-1];
    const request = retry && last ? { question:last.question, refs:last.refs } : draft;
    if (!request.question.trim() && !request.refs.length) { input.current?.focus(); return; }
    setAlertText(''); setNotice('');
    setReview({ draft:request, previous:retry ? turns.slice(0,-1) : turns, include:attachHistory, retry, service });
  }

  async function send(req: Review) {
    if (generation.current) return;
    const history = req.include ? req.previous : [];
    const messages = conversation(req.draft, history);
    const validation = validateRequest(messages);
    if (validation) { setAlertText(validation); return; }
    const fork = !req.include && turns.length > 0;
    if (fork && store.sessions.length >= 30) { setAlertText('独立提问需要一个新会话，请先删除旧会话。'); return; }
    const control = generation.current = new AbortController();
    follow.current = true;
    setReview(undefined); setNotice(''); setAlertText(''); setPart(''); setRunning(req.draft);
    try {
      const answer = await chatAskYiyi(messages, req.service.revision, delta => {
        if (!control.signal.aborted) setPart(prev => prev + delta);
      }, control.signal);
      if (control.signal.aborted) return;
      if (!answer.trim()) throw new Error('模型没有返回内容，请检查服务设置。');
      const turn: AskTurn = { ...req.draft, answer, model:req.service.model, revision:req.service.revision };
      const now = histories[tool].sessions.find(s => s.id === current.id)!;
      const nextDraft = req.retry ? now.draft : { question:'', refs:now.draft.refs.slice(req.draft.refs.length) };
      // A question sent without the displayed history starts its own isolated thread.
      if (fork) {
        const next = { ...blankSession(), turns:[turn], draft:nextDraft };
        activate(next,[next,...histories[tool].sessions.map(s => s.id === current.id ? { ...s,draft:blankDraft() } : s)]);
      } else {
        patchSession({ turns:[...history,turn], draft:nextDraft });
        setWithoutHistory(false);
      }
      setPart('');
    } catch (e) {
      if (!control.signal.aborted) setAlertText(describeError(e));
    } finally {
      if (generation.current === control) {
        generation.current = undefined; setRunning(undefined);
      }
    }
  }
  function stop() {
    generation.current?.abort();
    setNotice('已停止。未完成的回复不加入后续上下文。');
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice('回答已复制。'); }
    catch { setAlertText('复制失败，请选中回答手动复制。'); }
  }
  function stageCommand(answer: string) {
    const text = commandText(answer);
    setCommand({ text, mode:/^(?:[a-f0-9]{2}\s*)+$/i.test(text) ? 'hex' : 'text' });
  }
  let commandError = '';
  if (command) {
    try { serialPayload(command.text,command.mode,'none'); } catch (e) { commandError = describeError(e); }
  }
  // Keep in-flight requests alive on collapse without rebuilding history on each device update.
  if (!open) return null;
  const needsSession = review && !review.include && turns.length > 0;
  const requestError = review && needsSession && store.sessions.length >= 30 ? '已达 30 个会话，请先删除旧对话。'
    : review && historySize(store) > sizeLimit ? '会话容量已满，请先删除旧对话或减少附件。'
    : review ? validateRequest(conversation(review.draft,review.include ? review.previous : [])) : '';
  const busy = !!running;
  return <section aria-label="问依依对话" className={styles.panel}>
    <div className={styles.top}>
      <h3>{spark} 问依依</h3>
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={newChat}>＋ 新建</button>
        <button type="button" disabled={busy} aria-pressed={listing} onClick={() => setListing(!listing)}>{listing ? '返回' : '历史'}</button>
        <button className={styles.expand} type="button" aria-label={expanded ? '返回并排' : '放大对话'} title={expanded ? '返回并排' : '放大对话'} onClick={onToggleExpand}>{expanded ? '↙' : toggleIcon}</button>
        <button type="button" aria-label="收起问依依" onClick={onClose}>×</button>
      </div>
    </div>
    {listing ? <div className={styles.log}>
      <div className={styles.muted}>{toolName}对话 · 仅保留在当前客户端会话</div>
      {store.sessions.map(s => <div key={s.id} className={styles.history}>
        <button aria-pressed={current.id === s.id} onClick={() => activate(s)}>{title(s)}<small>{s.turns.length} 轮 {s.draft.question || s.draft.refs.length ? '· 有草稿' : ''}</small></button>
        <button onClick={() => setDeleting(s)}>删除</button>
      </div>)}
    </div> : <>
      {'sources' in props && <div className={styles.sources} role="group" aria-label="引用当前工具内容">
        {props.sources.map(source => <button type="button" key={source.label} disabled={busy || source.disabled}
          onMouseDown={e => e.preventDefault()} onClick={() => snapshot(source)}>{source.label}</button>)}
      </div>}
      <div className={styles.log} ref={log} onScroll={e => { const n=e.currentTarget; follow.current = n.scrollHeight - n.clientHeight - n.scrollTop < 30; }}>
        {!turns.length && !busy && <div className={styles.empty}>
          <span>{spark}</span><strong>想问点什么？</strong>
          <div>{profile.hint}</div>
          {!ready && <button onClick={() => setSettingsOpen(true)}>首次配置</button>}
        </div>}
        {turns.map((turn,index) => <div key={index} className={styles.turn}>
          <div className={styles.mine}>
            {turn.refs.map((ref,i) => <Reference key={i} item={ref} />)}
            {turn.question || '请分析所附内容。'}
          </div>
          <div className={styles.byline}>{spark} 依依 <span>{turn.model}</span></div>
          <div className={styles.answer}>{turn.answer}</div>
          <div className={styles.actions}>
            <button onClick={() => void copy(turn.answer)}>复制</button>
            {onUseCommand && <button disabled={busy} onClick={() => stageCommand(turn.answer)}>填入发送区</button>}
            {index===turns.length-1 && <button disabled={busy} onClick={() => preview(true)}>重新生成</button>}
          </div>
        </div>)}
        {running && <div className={styles.mine}>{running.refs.map((ref,i) => <Reference key={i} item={ref}/>)}{running.question || '请分析所附内容。'}</div>}
        {(running || part) && <><div className={styles.byline}>{spark} {busy ? '依依正在回答…' : '未完成的回复'}</div><div className={styles.answer}>{part}</div></>}
      </div>
      <div className={styles.bottom}>
        {!busy && !listing && !draft.question && !turns.length && <div className={styles.quick}>
          {profile.prompts.map(({ label, question }) => <button key={label} onClick={() => { edit({question}); input.current?.focus(); }}>{label}</button>)}
        </div>}
        <div className={styles.editor}>
          {!!draft.refs.length && <div className={styles.refs}>{draft.refs.map((r,i) =>
            <Reference key={i} item={r} remove={busy ? undefined : () => edit({refs:draft.refs.filter((_,n) => n!==i)})} />)}</div>}
          <textarea ref={input} aria-label="向依依提问" disabled={busy} rows={3} maxLength={20000} placeholder="粘贴数据或提问，Shift + Enter 换行" value={draft.question}
            onChange={e => edit({question:e.target.value})} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); preview(); }
            }}/>
          <div className={styles.toolbar}>
            <button disabled={busy} onClick={() => setAdding(true)}>＋ 附件</button>
            <button className={styles.model} disabled={busy} aria-label="配置 AI 服务" title={service?.model || 'AI 服务'} onClick={() => setSettingsOpen(true)}>{ready ? service.model : 'AI 服务'} ﹀</button>
            {busy ? <button className={styles.primary} onClick={stop}>停止生成</button> :
              <button className={styles.primary} aria-label="发送预览" disabled={!draft.question.trim() && !draft.refs.length} onClick={() => preview()}>发送预览 ↑</button>}
          </div>
        </div>
        <div className={styles.privacy}><span>仅引用所选内容</span>
          {turns.length > 0 && <label><input type="checkbox" checked={attachHistory} disabled={busy || turns.some(t => t.revision !== service?.revision)}
            onChange={e => setWithoutHistory(!e.target.checked)} />{attachHistory ? '附带 ' + turns.length + ' 轮历史' : '不带历史'}</label>}
        </div>
      </div>
    </>}
    {(alertText || notice) && <div className={styles.feedback}>
      <span className={alertText ? styles.error : styles.info} role="status">{alertText || notice}</span>
      <button aria-label="关闭提示" onClick={() => {setAlertText('');setNotice('');}}>×</button>
    </div>}
    {settingsOpen && <AskServiceSettings onClose={() => setSettingsOpen(false)} onSaved={next => {
      loaded.current = true; setService(next); setSettingsOpen(false); setAlertText(''); setNotice(next.enabled ? 'AI 服务已保存。' : 'AI 服务已停用。');
    }}/>}
    {adding && <AskAttachments onClose={() => setAdding(false)} onAdd={add}/>}
    {deleting && <ConfirmDialog open title="删除这段对话？" confirmLabel="删除对话" onCancel={() => setDeleting(undefined)} onConfirm={() => {
      const rest=store.sessions.filter(s => s.id!==deleting.id);
      if (!rest.length) rest.push(blankSession());
      activate(current.id===deleting.id ? rest[0] : current,rest); setDeleting(undefined);
    }}>「{title(deleting)}」的对话、引用和草稿将从当前客户端会话中移除。</ConfirmDialog>}

    {review && <ConfirmDialog open size="wide" tone="primary" title="确认发送给模型" confirmLabel="确认发送" cancelLabel="返回编辑"
      error={requestError} confirmDisabled={!!requestError} onCancel={() => setReview(undefined)} onConfirm={() => void send(review)}>
      <div className={styles.preview}>
        <div className={styles.target}><strong>{review.service.model}</strong><code>{review.service.baseUrl}</code></div>
        {/^http:\/\//i.test(review.service.baseUrl) && <div className={styles.warning}>目标使用明文 HTTP，请核对服务地址和网络环境。</div>}
        <strong>本次问题与引用</strong>
        <MessagePreview draft={review.draft}/>
        {review.previous.length > 0 && <>
          {review.previous.some(t => t.revision !== review.service.revision)
            ? <div className={styles.warning}>服务配置已更改，旧对话不会发给新服务。</div>
            : <label className={styles.check}><input type="checkbox" checked={review.include} onChange={e => setReview({...review, include:e.target.checked})}/>附带 {review.previous.length} 轮历史及其引用</label>}
          {review.include ? <details><summary>查看将附带的历史内容</summary>{review.previous.map((t,i) =>
            <div key={i}><strong>第 {i+1} 轮</strong><MessagePreview draft={t}/><pre>{t.answer}</pre></div>)}</details>
            : <div className={styles.muted}>本次将开启独立对话。</div>}
        </>}
        {review.retry && <div className={styles.muted}>{needsSession ? '将在新对话中重新生成。' : '重新生成成功后替换上一条回复。'}</div>}
      </div>
    </ConfirmDialog>}
    {onUseCommand && command && <ConfirmDialog open size="wide" title="核对要填入的串口内容" tone="primary" confirmLabel="填入草稿" confirmDisabled={!!commandError} error={commandError}
      onCancel={() => setCommand(undefined)} onConfirm={() => { onUseCommand(command); setCommand(undefined); }}>
      <div className={styles.preview}>
        <label>发送格式<select value={command.mode} onChange={e => setCommand({ ...command,mode:e.target.value === 'hex' ? 'hex' : 'text' })}><option value="text">文本</option><option value="hex">HEX</option></select></label>
        <label>指令内容<textarea rows={5} spellCheck={false} value={command.text} onChange={e => setCommand({ ...command,text:e.target.value })}/></label>
        <div className={styles.warning}>将替换发送区草稿，不会立即发送。请先删除解释性文字，并按设备手册核实指令。</div>
      </div>
    </ConfirmDialog>}
  </section>;
}
