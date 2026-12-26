import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ToolWorkspaceHeader } from '../../../shared/tool-workspace/ToolWorkspaceHeader';
import { ActionToast, useActionToast } from '../../../shared/tool-workspace/ActionToast';
import type { ToolDefinition } from './catalog';
import { isNativeHost } from '../bridge/hostBridge';
import { enumerateSerial, pollSerial, sendSerial, serialPayload, startSerial, stopSerial, type SerialOptions, type SerialPort, type SerialSnapshot } from '../bridge/serialBridge';
import { modbusCrcHex } from './serialFrames';
import { SerialStream, appendRecords, defaultRule, type DisplayEvent } from './serialStream';
import { SerialInterfacePicker, SerialMonitor } from './SerialProtocol';
import { SerialClassroom } from './SerialClassroom';
import { AskYiyiPanel, type SerialQuote, type SerialCommand } from '../assistant/AskYiyiPanel';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { serialSelection } from './serialSelection';
import { AskDivider, PaneDivider } from '../../../shared/tool-workspace/PaneDivider';
import styles from './SerialDebugger.module.scss';
import ai from './SerialAssistant.module.scss';
import protocol from './SerialProtocol.module.scss';

type Approval = { port: string; baud: number; revision: number; mode: 'text' | 'hex'; ending: string; draft: string; hex: string };
const defaults: SerialOptions = { interfaceType: 'generic', direction: 'auto', port: '', baud: 115200, dataBits: 8, parity: 0, stopBits: 0, flowControl: 0, dtr: true, rts: true };
const stateLabels = { stopped: '未打开', opening: '打开中', open: '已打开', stopping: '关闭中', error: '连接错误' };
const timeText = (time: number) => `${new Date(time).toLocaleTimeString('zh-CN', { hour12: false })}.${String(time % 1000).padStart(3, '0')}`;
const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const spacedHex = (hex: string) => hex.match(/../g)?.join(' ').toUpperCase() ?? '';

// Native polls do not invalidate chat or a frozen selection. When receiving,
// each immutable chunk only needs formatting once per display mode.
const ChatPanel = memo(AskYiyiPanel);
type LogFormat = { mode: 'text' | 'hex'; showTime: boolean };
const LogRow = memo(function LogRow({ event, mode, showTime }: LogFormat & { event: DisplayEvent }) {
  const data = mode === 'hex' && event.dataHex ? spacedHex(event.dataHex) : event.text;
  const payload = data && (event.kind === 'rx' || event.kind === 'tx');
  return <div className={styles.logRow} data-crc={event.crc} data-partial={event.partial || undefined}>
    {showTime && <time>{timeText(event.timestamp)}</time>}
    <b className={styles[event.kind]}>{event.kind === 'tx' ? 'TX →' : event.kind === 'rx' ? 'RX ←' : event.kind === 'error' ? '错误' : '状态'}</b>
    {(event.partial || event.crc) && <span className={protocol.badge}>{event.partial ? '残帧' : event.crc === 'ok' ? 'CRC ✓' : 'CRC 错误'}</span>}
    <code data-direction={payload ? event.kind : undefined}>{data || (event.byteLength ? `〈${event.byteLength} B，等待 UTF-8 后续字节〉` : '')}</code>
  </div>;
});
const LogRows = memo(function LogRows({ events, mode, showTime }: LogFormat & { events: DisplayEvent[] }) {
  return <>{events.map(event => <LogRow key={event.rowKey} event={event} mode={mode} showTime={showTime} />)}</>;
});

/** Exclusive desktop COM workbench. React only prepares bytes; Win32 owns IO off-thread. */
export function SerialDebugger({ tool, onBack }: { tool: ToolDefinition; onBack(): void }) {
  const [options, setOptions] = useState<SerialOptions>(defaults);
  const [ports, setPorts] = useState<SerialPort[]>([]);
  const [snapshot, setSnapshot] = useState<SerialSnapshot | null>(null);
  const [events, setEvents] = useState<DisplayEvent[]>([]);
  const [frozen, setFrozen] = useState<DisplayEvent[] | null>(null);
  const displayed = frozen ?? events;
  const [chatOpen, setChatOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [quote, setQuote] = useState<SerialQuote | null>(null);
  const [aiDraft, setAiDraft] = useState(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const quoteId = useRef(0);
  const [connectionError, setConnectionError] = useState('');
  const [connectionNotice, setConnectionNotice] = useState(isNativeHost ? '' : '串口功能仅在 Windows 桌面客户端可用。');
  const [sendError, setSendError] = useState('');
  const [recordError, setRecordError] = useState('');
  const { toast, notify, dismiss } = useActionToast();
  const lastNativeError = useRef('');
  const [busy, setBusy] = useState(false);
  const [enumerating, setEnumerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [receiveMode, setReceiveMode] = useState<'text' | 'hex'>('text');
  const [sendMode, setSendMode] = useState<'text' | 'hex'>('text');
  const [draft, setDraft] = useState('HELLO');
  const [ending, setEnding] = useState<'none' | 'cr' | 'lf' | 'crlf'>('none');
  const [showTime, setShowTime] = useState(true);
  const [follow, setFollow] = useState(true);
  const [repeat, setRepeat] = useState(false);
  const [interval, setIntervalValue] = useState('1000');
  const alive = useRef(0);
  const command = useRef(false);
  const txPending = useRef(false);
  const enumeratePending = useRef<number | null>(null);
  const sessionRevision = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const tail = useRef(true);
  const [appendCrc, setAppendCrc] = useState(false);
  const [stream] = useState(() => new SerialStream(defaultRule));
  const state = snapshot?.state ?? 'stopped';
  const active = ['opening', 'open', 'stopping'].includes(state);
  const locked = busy || active;
  const ready = state === 'open';
  const encoded = useMemo(() => {
    try {
      const payload = serialPayload(draft, sendMode, ending);
      if (!appendCrc) return { ...payload, error: '' };
      if (payload.count + 2 > 65536) throw new Error('追加 CRC 后单次发送不能超过 65536 字节。');
      return { count: payload.count + 2, hex: payload.hex + modbusCrcHex(payload.hex), error: '' };
    }
    catch (reason) { return { hex: '', count: 0, error: errorText(reason) }; }
  }, [draft, sendMode, ending, appendCrc]);
  const intervalValid = /^\d+$/.test(interval) && Number(interval) >= 50 && Number(interval) <= 3600000;

  const refresh = async () => {
    const generation = alive.current;
    if (!isNativeHost || enumeratePending.current === generation) return;
    enumeratePending.current = generation; setEnumerating(true);
    try {
      const result = await enumerateSerial();
      if (generation !== alive.current) return;
      const sorted = result.ports.sort((a, b) => Number(a.port.slice(3)) - Number(b.port.slice(3)));
      setPorts(sorted);
      setOptions((current) => ({ ...current, port: current.port && sorted.some((entry) => entry.port === current.port) ? current.port : sorted[0]?.port ?? '' }));
      setConnectionNotice(sorted.length ? '' : '未找到串口，请连接设备后刷新。');
    } catch (reason) { if (generation === alive.current) setConnectionError(errorText(reason)); }
    finally { if (enumeratePending.current === generation) enumeratePending.current = null; if (generation === alive.current) setEnumerating(false); }
  };

  useEffect(() => {
    const generation = ++alive.current;
    let disposed = false;
    let timer = 0;
    void refresh();
    const poll = async () => {
      if (disposed || !isNativeHost) return;
      if (command.current) { timer = window.setTimeout(poll, 50); return; }
      const revision = sessionRevision.current;
      try {
        const result = await pollSerial();
        if (disposed || generation !== alive.current) return;
        if (revision !== sessionRevision.current) { timer = window.setTimeout(poll, 50); return; }
        const incoming = stream.poll(result);
        if (incoming.length) setEvents(old => appendRecords(old, incoming));
        if (command.current) { timer = window.setTimeout(poll, 50); return; }
        setSnapshot(result.snapshot);
        const nativeError = result.snapshot.state === 'error' ? result.snapshot.lastError || '串口已断开。' : '';
        if (nativeError && nativeError !== lastNativeError.current) setConnectionError(nativeError);
        lastNativeError.current = nativeError;
      } catch (reason) { if (!disposed) { setConnectionError(errorText(reason)); setRepeat(false); } }
      if (!disposed) timer = window.setTimeout(poll, 150);
    };
    void poll();
    return () => {
      disposed = true; alive.current += 1; window.clearTimeout(timer);
      if (isNativeHost) void stopSerial().catch(() => undefined);
    };
  }, [stream]);

  useLayoutEffect(() => { if (!frozen && follow && tail.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [displayed, frozen, follow, receiveMode, showTime, chatOpen, expanded]);
  useEffect(() => { if (!ready || encoded.error || !intervalValid) setRepeat(false); }, [ready, encoded.error, intervalValid]);

  // Review is single-use and bound to the bytes, encoding and current connection.
  const currentApproval = approval && ready && !busy && aiDraft &&
    approval.revision === sessionRevision.current && approval.port === snapshot?.port && approval.baud === snapshot.baud &&
    approval.hex === encoded.hex && approval.mode === sendMode && approval.ending === ending && approval.draft === draft;
  useEffect(() => { if (approval && !currentApproval) setApproval(null); }, [approval, currentApproval]);
  const send = async (confirmed = false) => {
    if (!ready || command.current || txPending.current || encoded.error) return;
    if (aiDraft) {
      if (!confirmed) {
        if (snapshot?.port) setApproval({ port: snapshot.port, baud: snapshot.baud, revision: sessionRevision.current, mode: sendMode, ending, draft, hex: encoded.hex });
        return;
      }
      if (!currentApproval) return;
      setApproval(null);
    } else if (confirmed) return;
    txPending.current = true; setSending(true);
    const generation = alive.current;
    try { await sendSerial(encoded.hex); if (generation === alive.current) setSendError(''); }
    catch (reason) { if (generation === alive.current) { setSendError(errorText(reason)); setRepeat(false); } }
    finally { txPending.current = false; if (generation === alive.current) setSending(false); }
  };
  useEffect(() => {
    if (aiDraft || !repeat || !ready || !intervalValid || encoded.error) return;
    const timer = window.setInterval(() => void send(), Number(interval));
    return () => window.clearInterval(timer);
  }, [repeat, ready, interval, encoded.hex, aiDraft]);

  const toggle = async () => {
    if (command.current || !isNativeHost) return;
    command.current = true; setBusy(true); setConnectionError(''); setConnectionNotice(''); setRepeat(false);
    if (!active) sessionRevision.current += 1;
    setApproval(null);
    const generation = alive.current;
    try {
      if (active) { const result = await stopSerial(); if (generation === alive.current) setSnapshot(result.snapshot); }
      else {
        if (!options.port) throw new Error('请选择可用串口。');
        const result = await startSerial(options);
        if (generation === alive.current) {
          stream.reset();
          setEvents([]); setFrozen(null); setSnapshot(result.snapshot);
        }
      }
    } catch (reason) { if (generation === alive.current) setConnectionError(errorText(reason)); }
    finally { command.current = false; if (generation === alive.current) setBusy(false); }
  };
  const update = (key: keyof SerialOptions, value: string | number | boolean) => { setOptions((old) => ({ ...old, [key]: value })); };
  const copy = async (selectedHex?: string) => {
    const generation = alive.current;
    try {
      await navigator.clipboard.writeText(selectedHex ?? displayed.map((event) => `${showTime ? timeText(event.timestamp) + ' ' : ''}${event.kind.toUpperCase()} ${receiveMode === 'hex' && event.dataHex ? spacedHex(event.dataHex) : event.text}`).join('\n'));
      if (generation === alive.current) {
        setRecordError('');
        notify(selectedHex === undefined ? '收发记录已复制。' : `已复制 ${(selectedHex.length + 1) / 3} 字节，可粘贴到报文分析器。`);
      }
    } catch { if (generation === alive.current) setRecordError('复制失败，请检查剪贴板权限。'); }
  };
  const copySelectedHex = () => {
    if (!log.current || receiveMode !== 'hex') return;
    try { void copy(serialSelection(log.current, 'hex').text); }
    catch (reason) { setRecordError(errorText(reason).replace(/引用/g, '复制')); }
  };

  const closeChat = useCallback(() => { setExpanded(false); setChatOpen(false); }, []);
  const toggleExpanded = useCallback(() => setExpanded(wasExpanded => !wasExpanded), []);
  const quoteSelection = () => {
    if (!log.current) return;
    try {
      const selection = serialSelection(log.current, receiveMode);
      setQuote({ id: ++quoteId.current, ...selection });
      setChatOpen(true); setRecordError('');
    } catch (reason) { setRecordError(errorText(reason)); }
  };
  const stageCommand = useCallback((suggestion: SerialCommand) => {
    setRepeat(false); setApproval(null); setAiDraft(true); setAppendCrc(false);
    setDraft(suggestion.text); setSendMode(suggestion.mode); setEnding('none'); setSendError('');
    closeChat();
    requestAnimationFrame(() => { editor.current?.focus({ preventScroll: true }); editor.current?.scrollIntoView({ block: 'nearest' }); });
  }, [closeChat]);
  return <section className={`${styles.workspace} ${ai.workspace}`} data-testid="serial-workspace" data-chat={chatOpen} data-expanded={expanded}>
    <div className={ai.toolbar}>
      <ToolWorkspaceHeader title={tool.name} onBack={onBack} />
      <div className={ai.headerActions}>
      <SerialClassroom repeating={repeat && ready} />
      <button className={ai.ask} type="button" onClick={() => chatOpen ? closeChat() : setChatOpen(true)} aria-expanded={chatOpen} aria-controls="serial-chat">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M10 2c0 7-3 10-8 10 5 0 8 3 8 10 0-7 3-10 8-10-5 0-8-3-8-10zM19 2v6m-3-3h6" /></svg>问依依
      </button>
      </div>
    </div>
    <div className={`${styles.split} ${ai.split}`}>
    <div className={`${styles.controls} ${ai.controls}`} data-testid="serial-controls">
    <section className={styles.connection} aria-label="串口连接参数">
      <SerialInterfacePicker options={options} locked={locked} change={setOptions} />
      <div className={`${styles.fields} ${protocol.fields}`} data-compact={ready && options.interfaceType !== 'generic' && !advanced}>
        <label className={styles.port}><span>串口</span><div><select aria-label="串口" value={options.port} disabled={locked || !isNativeHost} onChange={(event) => update('port', event.target.value)}><option value="">{ports.length ? '请选择' : '无可用串口'}</option>{ports.map((port) => <option key={port.port} value={port.port}>{port.port}</option>)}</select><button type="button" aria-label="刷新串口" title="刷新串口" disabled={locked || enumerating || !isNativeHost} onClick={() => void refresh()}>↻</button></div></label>
        <label><span>波特率</span><select aria-label="波特率" disabled={locked} value={options.baud} onChange={(event) => update('baud', Number(event.target.value))}>{[300,600,1200,2400,4800,9600,14400,19200,38400,57600,115200,230400,460800,921600,1000000,2000000].map((rate) => <option key={rate}>{rate}</option>)}</select></label>
        <label><span>数据位</span><select aria-label="数据位" disabled={locked} value={options.dataBits} onChange={(event) => update('dataBits', Number(event.target.value))}>{[5,6,7,8].map((bits) => <option key={bits}>{bits}</option>)}</select></label>
        <label><span>校验位</span><select aria-label="校验位" disabled={locked} value={options.parity} onChange={(event) => update('parity', Number(event.target.value))}>{['无','奇校验','偶校验','标记','空格'].map((label, value) => <option key={label} value={value}>{label}</option>)}</select></label>
        <label><span>停止位</span><select aria-label="停止位" disabled={locked} value={options.stopBits} onChange={(event) => update('stopBits', Number(event.target.value))}><option value={0}>1</option><option value={1}>1.5</option><option value={2}>2</option></select></label>
        <label><span>流控</span><select aria-label="流控" disabled={locked || options.direction !== 'auto'} value={options.flowControl} onChange={(event) => update('flowControl', Number(event.target.value))}><option value={0}>无</option><option value={1}>RTS/CTS</option><option value={2}>XON/XOFF</option></select></label>
        <button className={styles.connect} type="button" disabled={busy || state === 'stopping' || (!active && (!options.port || !isNativeHost))} onClick={() => void toggle()}>{busy ? '处理中…' : active ? '关闭串口' : '打开串口'}</button>
      </div>
      <div className={styles.connectionStatus}><strong className={ready ? styles.connected : ''}>● {stateLabels[state]}{snapshot?.port ? ` · ${snapshot.port}` : ''}</strong><span>{options.baud} · {options.dataBits}{['N','O','E','M','S'][options.parity]}{['1','1.5','2'][options.stopBits]}</span><span className={styles.counters}>接收 {snapshot?.rxBytes ?? 0} B　发送 {snapshot?.txBytes ?? 0} B</span><button type="button" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>高级设置 {advanced ? '⌃' : '⌄'}</button></div>
      {advanced && <div className={styles.advanced}><label><input type="checkbox" checked={options.dtr} disabled={locked} onChange={(event) => update('dtr', event.target.checked)} />DTR</label><label><input type="checkbox" checked={options.rts} disabled={locked || options.direction !== 'auto' || options.flowControl === 1} onChange={(event) => update('rts', event.target.checked)} />RTS</label><span>{options.direction !== 'auto' ? 'RTS 由半双工方向控制管理' : options.flowControl === 1 ? 'RTS 由硬件流控管理' : 'DTR/RTS 电平在打开时应用'}</span></div>}
      {(connectionError || connectionNotice) && <p className={connectionError ? styles.error : styles.notice} role={connectionError ? 'alert' : 'status'} data-testid="serial-connection-feedback">{connectionError || connectionNotice}</p>}
    </section>
    <section className={styles.sendPanel} aria-label="串口发送数据">
      <header><h3>发送数据</h3><div className={styles.sendMode}><div className={styles.segmented}><button type="button" aria-pressed={sendMode === 'text'} onClick={() => { if (sendMode !== 'text') setAppendCrc(false); setSendMode('text'); setRepeat(false); }}>文本</button><button type="button" aria-pressed={sendMode === 'hex'} onClick={() => { if (sendMode !== 'hex') setAppendCrc(false); setSendMode('hex'); setRepeat(false); }}>HEX</button></div><span>{encoded.count} 字节</span></div></header>
      {aiDraft && <div className={ai.draftNotice}>
        <span>依依草稿 · 仅单次确认发送</span>
        <button type="button" onClick={() => { setDraft(''); setAiDraft(false); setSendError(''); editor.current?.focus(); }}>清除草稿</button>
      </div>}
      <textarea ref={editor} aria-label="串口发送内容" value={draft} spellCheck={false} onChange={(event) => { setDraft(event.target.value); setRepeat(false); }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing) {
            event.preventDefault(); void send();
          }
        }} />
      <div className={protocol.append}>
        <label><input type="checkbox" aria-label="追加 CRC-16/MODBUS" checked={appendCrc}
          onChange={e => { setAppendCrc(e.target.checked); setRepeat(false); }} />追加 CRC-16/MODBUS</label>
        {appendCrc && !encoded.error && <code title="追加到数据及行尾之后，低字节在前">{spacedHex(encoded.hex.slice(-4))}</code>}
      </div>
      <div className={styles.sendActions}>
        <label className={styles.ending}>行尾<select aria-label="串口行尾" value={ending} disabled={sendMode === 'hex'} onChange={(event) => { setEnding(event.target.value as typeof ending); setRepeat(false); }}><option value="none">不添加</option><option value="cr">CR</option><option value="lf">LF</option><option value="crlf">CRLF</option></select></label>
        <div className={styles.repeatControl}><label><input type="checkbox" checked={repeat} disabled={aiDraft || !ready || !!encoded.error || !intervalValid} onChange={(event) => setRepeat(event.target.checked)} />循环发送</label><label className={styles.interval}><input type="number" aria-label="串口循环间隔" min="50" max="3600000" value={interval} disabled={aiDraft} onChange={(event) => { setIntervalValue(event.target.value); setRepeat(false); }} />ms</label></div>
        <button className={styles.sendButton} type="button" disabled={!ready || busy || !!encoded.error || sending} onClick={() => void send()}>{sending ? '发送中…' : aiDraft ? '核对发送' : '发送'}<kbd>Ctrl Enter</kbd></button>
      </div>
      {(sendError || encoded.error || (!aiDraft && !intervalValid)) && <p className={styles.error} role="alert" data-testid="serial-send-feedback">{encoded.error || (!aiDraft && !intervalValid ? '循环间隔须为 50–3600000 毫秒。' : '') || sendError}</p>}
    </section>
    </div>
    <PaneDivider name="serial" label="调整串口设置宽度" minLeft={300} minRight={342} />
    <section className={`${styles.logPanel} ${ai.records}`} data-testid="serial-log-panel">
      <header>
        <h3>收发记录</h3>
        <div className={styles.logTools}>
          <div className={styles.segmented}>
            <button type="button" aria-pressed={receiveMode === 'text'} onClick={() => { setReceiveMode('text'); setRecordError(''); }}>文本</button>
            <button type="button" aria-pressed={receiveMode === 'hex'} onClick={() => { setReceiveMode('hex'); setRecordError(''); }}>HEX</button>
          </div>
          <label><input type="checkbox" checked={showTime} onChange={(event) => setShowTime(event.target.checked)} />时间</label>
          <label><input type="checkbox" checked={follow} onChange={(event) => { setFollow(event.target.checked); tail.current = event.target.checked; }} />自动滚动</label>
          <button type="button" disabled={!displayed.length} onClick={() => void copy()}>复制</button>
          <button type="button" onClick={() => { stream.flush(true); setEvents([]); setFrozen(null); setRecordError(''); notify('界面记录已清空，字节统计继续累计。'); }}>清空</button>
        </div>
      </header>
      <div className={ai.recordActions}>
        <span className={ready ? ai.connected : ''}>{snapshot?.port ? `${snapshot.port} · ` : ''}{stateLabels[state]} · RX {snapshot?.rxBytes ?? 0} B</span>
        <div>
          <button type="button" aria-pressed={!!frozen} onClick={() => {
            if (frozen) tail.current = follow;
            setFrozen(frozen ? null : events);
            setRecordError('');
          }}>{frozen ? '恢复显示' : '暂停显示'}</button>
          {receiveMode === 'hex' && <button type="button" disabled={!displayed.length} title="只复制选中的同向字节，不含时间和收发标记"
            onMouseDown={(event) => event.preventDefault()} onClick={copySelectedHex}>复制选中 HEX</button>}
          <button type="button" className={ai.ask} disabled={!displayed.length} onMouseDown={(event) => event.preventDefault()} onClick={quoteSelection}>引用到问依依</button>
        </div>
      </div>
      {recordError && <p className={styles.error} role="alert" data-testid="serial-record-feedback">{recordError}</p>}
      <div ref={log} role="log" aria-label="串口收发记录" aria-live="off" className={styles.log} onScroll={() => { if (log.current) tail.current = log.current.scrollHeight - log.current.scrollTop - log.current.clientHeight < 24; }}>
        {!displayed.length && <div className={styles.empty}>{frozen ? '已暂停显示' : ready ? '等待串口数据' : '打开串口后查看收发记录'}</div>}
        <LogRows events={displayed} mode={receiveMode} showTime={showTime} />
      </div>
      <SerialMonitor stream={stream} snapshot={snapshot} apply={rule => {
        const rows = stream.setRule(rule);
        setEvents(old => appendRecords(old, rows));
        notify('已应用接收分帧，原有记录保持不变。');
      }} />
    </section>
    {chatOpen && !expanded && <AskDivider minLeft={342} />}
    <div className={ai.panel} id="serial-chat" hidden={!chatOpen}>
      <ChatPanel open={chatOpen} expanded={expanded} onClose={closeChat} onToggleExpand={toggleExpanded} quote={quote} onUseCommand={stageCommand} />
    </div>
    </div>
    <ConfirmDialog open={!!approval} title="确认发送到串口？" confirmLabel="确认发送一次" size="wide"
      confirmDisabled={!currentApproval || sending} onCancel={() => setApproval(null)} onConfirm={() => void send(true)}>
      {approval && <dl>
        <dt>目标设备</dt><dd>{approval.port} · {approval.baud} 波特</dd>
        <dt>编码 / 行尾</dt><dd>{approval.mode === 'hex' ? 'HEX' : 'UTF-8'} · {approval.mode === 'hex' || approval.ending === 'none' ? '不添加' : approval.ending.toUpperCase()}</dd>
        <dt>发送次数</dt><dd>仅 1 次 · {approval.hex.length / 2} 字节</dd>
        {approval.mode === 'text' && <><dt>文本内容</dt><dd className={ai.confirmData}>{approval.draft}</dd></>}
        <dt>实际发送字节</dt><dd className={ai.confirmData}>{spacedHex(approval.hex)}</dd>
      </dl>}
    </ConfirmDialog>
    <ActionToast toast={toast} onDismiss={dismiss} />
  </section>;
}
