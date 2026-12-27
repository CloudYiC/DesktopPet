'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { inspectPacket, normalizeHexInput, type PacketAnalysis, type PacketMode, type PacketField } from './packetParser';
import {
  CUSTOM_FIELDS_KEY, MODE_OPTIONS, ROW_HEIGHT, asciiCell, fieldLabel, fieldLengthError, fieldValue, hexBytes, hexOffset,
  initialSelection, resolvePacketMode, isPayload, layerAt, layerLabel, layerTone, parseOffset, rangeInPacket,
  rangeText, readCustomFields, type ByteRange, type CustomField, type CustomFieldType,
} from './workbenchModel';
import styles from './PacketWorkbench.module.scss';
import { SelectionValues, numericType } from './SelectionValues';
import { ToolWorkspaceHeader } from '../tool-workspace/ToolWorkspaceHeader';
import { AskDivider, PaneDivider } from '../tool-workspace/PaneDivider';
import { ActionToast, useActionToast } from '../tool-workspace/ActionToast';

export interface PacketSnapshot {
  bytes: number[];
  selection: ByteRange | null;
  description: string;
  pending: boolean;
}

export interface PacketWorkbenchProps {
  title?: string;
  onBack?: () => void;
  backHref?: string;
  /** Only an adapter supplies a host implementation; the view has no native imports. */
  analyze?: (hex: string, bytes: number[], mode: PacketMode) => Promise<PacketAnalysis>;
  /** The host owns any optional companion UI. Local analysis never calls a model. */
  companion?: {
    open: boolean;
    expanded: boolean;
    actions: ReactNode;
    panel(snapshot: PacketSnapshot): ReactNode;
  };
}

const EMPTY_ANALYSIS: PacketAnalysis = {
  mode: 'raw', byteCount: 0, bytes: [], protocol: '', confidence: 'low', layers: [], fields: [], warnings: [],
};
const EMPTY_SELECTION = initialSelection(EMPTY_ANALYSIS);
const ASCII_HELP = '逐字节显示可打印的 ASCII 字符，· 代表不可打印或非 ASCII 字节。';

/** One selection model drives protocol navigation, bytes and both field tabs. */
export function PacketWorkbench({ title = '十六进制报文分析器', onBack, backHref, analyze, companion }: PacketWorkbenchProps) {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<PacketMode>('auto');
  const [analysis, setAnalysis] = useState(EMPTY_ANALYSIS);
  const [inputClosed, setInputClosed] = useState(false);
  const [compactClosed, setCompactClosed] = useState<boolean>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { toast, notify, dismiss } = useActionToast();
  const [analysisWarning, setAnalysisWarning] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [range, setRange] = useState<ByteRange>(EMPTY_SELECTION.range);
  const [selectedKey, setSelectedKey] = useState(EMPTY_SELECTION.key);
  const [activeLayer, setActiveLayer] = useState(EMPTY_SELECTION.layer);
  const [tab, setTab] = useState<'standard' | 'numbers' | 'custom'>('numbers');
  const [valueError, setValueError] = useState('');
  const [offsetInput, setOffsetInput] = useState('');
  const [locateError, setLocateError] = useState('');
  const [columnChoice, setColumnChoice] = useState<'auto' | '8' | '16' | '32'>('auto');
  const [byteViewportWidth, setByteViewportWidth] = useState(0);
  const [showAscii, setShowAscii] = useState(true);
  const autoColumns = byteViewportWidth >= (showAscii ? 612 : 472) ? 16 : 8;
  const columns = columnChoice === 'auto' ? autoColumns : Number(columnChoice);
  const [viewport, setViewport] = useState({ top: 0, height: 256 });
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftOffset, setDraftOffset] = useState('0');
  const [draftLength, setDraftLength] = useState('1');
  const [draftType, setDraftType] = useState<CustomFieldType>('uint');
  const [draftEndian, setDraftEndian] = useState<'big' | 'little'>('big');
  const [customError, setCustomError] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const fieldScrollerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLFormElement>(null);
  const selectionAnchor = useRef(0);
  const userSelected = useRef(false);
  const generation = useRef(0);
  const selectionRevision = useRef(0);
  const previousByteLayout = useRef<{ columns: number; width: number; height: number } | null>(null);
  const ids = useId();
  const hasPacket = analysis.bytes.length > 0;
  const showLayers = analysis.layers.some(layer => !isPayload(layer));
  const docked = !!companion?.open;
  const collapsed = docked ? compactClosed ?? hasPacket : inputClosed;
  const setCollapsed = docked ? setCompactClosed : setInputClosed;

  useEffect(() => {
    fieldScrollerRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  // Reveal the reading on short windows without moving the byte grid's own scroll position.
  useEffect(() => {
    if (tab !== 'numbers' || busy || !range.length || range.length > 8) return;
    const table = fieldScrollerRef.current?.querySelector('table');
    if (table && table.getBoundingClientRect().bottom > window.innerHeight) {
      table.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [range, tab, busy]);

  const inputStatus = useMemo(() => {
    if (!input.trim()) return { normalized: null, error: '' };
    try { return { normalized: normalizeHexInput(input), error: '' }; }
    catch (e) { return { normalized: null, error: e instanceof Error ? e.message : '报文格式不正确。' }; }
  }, [input]);

  useEffect(() => {
    try { setCustomFields(readCustomFields(window.localStorage.getItem(CUSTOM_FIELDS_KEY))); }
    catch { /* Storage restrictions must not prevent inspecting a packet. */ }
    return () => { generation.current += 1; };
  }, []);

  useEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setViewport({ top: element.scrollTop, height: element.clientHeight });
      setByteViewportWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Initial automatic sizing should show the packet from offset 0000. Later
    // layout changes keep the selection visible without moving an already
    // visible range unnecessarily. User scrolling alone must not trigger this.
    const element = scrollerRef.current;
    const previous = previousByteLayout.current;
    previousByteLayout.current = { columns, width: byteViewportWidth, height: viewport.height };
    if (!element || !userSelected.current || !previous || previous.width === 0
      || (previous.columns === columns && previous.width === byteViewportWidth && previous.height === viewport.height)) return;
    const top = Math.floor(range.offset / columns) * ROW_HEIGHT;
    if (top < element.scrollTop || top + ROW_HEIGHT * 2 > element.scrollTop + element.clientHeight) {
      element.scrollTop = Math.max(0, top - ROW_HEIGHT);
    }
    setViewport({ top: element.scrollTop, height: element.clientHeight });
  }, [columns, byteViewportWidth, viewport.height]);

  useEffect(() => {
    if (editorOpen) {
      fieldScrollerRef.current?.scrollTo({ top: 0 });
      // Opening an editor below the fold must reveal it in the outer dashboard,
      // including when a second range is defined while the editor is already open.
      editorRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      nameRef.current?.focus({ preventScroll: true });
    }
  }, [editorOpen, editorRevision]);

  const scrollToByte = (offset: number, force = false) => {
    const element = scrollerRef.current;
    if (!element) return;
    const top = Math.floor(offset / columns) * ROW_HEIGHT;
    if (force || top < element.scrollTop || top + ROW_HEIGHT * 2 > element.scrollTop + element.clientHeight) {
      element.scrollTop = Math.max(0, top - ROW_HEIGHT);
      setViewport({ top: element.scrollTop, height: element.clientHeight });
    }
  };

  const selectRange = (next: ByteRange, key: string, owner?: string, scroll = true, anchor = true) => {
    if (!rangeInPacket(next, analysis.bytes.length)) return;
    userSelected.current = true;
    selectionRevision.current += 1;
    setRange(next);
    setSelectedKey(key);
    setSelectionError('');
    setValueError('');
    setOffsetInput(hexOffset(next.offset));
    setLocateError('');
    if (anchor) selectionAnchor.current = next.offset;
    const layer = owner ?? layerAt(analysis, next)?.id;
    if (layer) setActiveLayer(layer);
    if (scroll) scrollToByte(next.offset);
  };

  const resetSelection = (result: PacketAnalysis) => {
    // Adding the protocol sidebar can change the column count after analysis.
    // Keep byte zero in view until the user explicitly navigates to another range.
    userSelected.current = false;
    selectionRevision.current += 1;
    setSelectionError('');
    const next = initialSelection(result);
    setRange(next.range);
    setSelectedKey(next.key);
    setActiveLayer(next.layer);
    setValueError('');
    if (tab !== 'custom') setTab(result.layers.every(isPayload) ? 'numbers' : 'standard');
    selectionAnchor.current = next.range.offset;
    setOffsetInput(result.bytes.length ? hexOffset(next.range.offset) : '');
    setLocateError('');
    setEditorOpen(false);
    scrollerRef.current?.scrollTo({ top: 0, left: 0 });
    setViewport((current) => ({ ...current, top: 0 }));
  };

  // Discard both the displayed frame and any in-flight native result on edits.
  const invalidate = () => {
    generation.current += 1;
    setBusy(false);
    setAnalysisWarning('');
    setAnalysis(EMPTY_ANALYSIS);
    resetSelection(EMPTY_ANALYSIS);
    dismiss();
  };

  const runAnalysis = async () => {
    const normalized = inputStatus.normalized;
    if (busy) return;
    if (!normalized) { setCollapsed(false); return; }
    const request = ++generation.current;
    const requestedMode = resolvePacketMode(mode, normalized.bytes);
    const mismatch = requestedMode !== mode;
    setBusy(true);
    let result: PacketAnalysis;
    let warning = mismatch
      ? `首字节 ${hexBytes(normalized.bytes.slice(0, 1))} 不符合 ${mode === 'ipv4' ? 'IPv4' : 'IPv6'} 版本号，已按原始字节显示。` : '';
    try {
      result = analyze ? await analyze(normalized.hex, normalized.bytes, requestedMode)
        : inspectPacket(normalized.bytes, requestedMode);
    } catch {
      result = inspectPacket(normalized.bytes, requestedMode);
      if (!warning) warning = '已使用本地备用解析器。';
    }
    if (request !== generation.current) return;
    setAnalysisWarning(warning);
    setAnalysis(result);
    resetSelection(result);
    setBusy(false);
  };

  const clearInput = () => {
    setInput('');
    invalidate();
    setCollapsed(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  const copySelection = async () => {
    if (!rangeInPacket(range, analysis.bytes.length)) return;
    setSelectionError('');
    const copyRevision = selectionRevision.current;
    const copiedLength = range.length;
    try {
      await navigator.clipboard.writeText(hexBytes(analysis.bytes.slice(range.offset, range.offset + range.length)));
      notify(`已复制 ${copiedLength} 字节。`);
    } catch { if (copyRevision === selectionRevision.current) setSelectionError('复制失败，请允许剪贴板访问后重试。'); }
  };

  const copyValue = async (value: string) => {
    const revision = selectionRevision.current;
    setValueError('');
    try {
      await navigator.clipboard.writeText(value);
      if (revision === selectionRevision.current) notify('数值已复制。');
    } catch {
      if (revision === selectionRevision.current) setValueError('复制失败，请允许剪贴板访问。');
    }
  };

  const showNumbers = () => {
    setTab('numbers');
    fieldScrollerRef.current?.scrollTo({ top: 0 });
  };
  const selectByte = (index: number, extend: boolean) => {
    const start = extend ? Math.min(selectionAnchor.current, index) : index;
    const length = extend ? Math.abs(index - selectionAnchor.current) + 1 : 1;
    selectRange({ offset: start, length }, 'bytes', undefined, false, !extend);
    showNumbers();
  };

  const locate = () => {
    try {
      const offset = parseOffset(offsetInput, analysis.bytes.length);
      selectRange({ offset, length: 1 }, 'bytes');
      showNumbers();
      scrollToByte(offset, true);
    } catch (e) { setLocateError(e instanceof Error ? e.message : '偏移无效。'); }
  };

  const openEditor = (target: ByteRange = range, existing?: CustomField) => {
    if (!existing && !rangeInPacket(target, analysis.bytes.length)) return;
    setDraftName(existing?.name ?? '');
    setDraftOffset(String(target.offset));
    setDraftLength(String(target.length));
    setDraftType(existing?.type ?? (target.length <= 8 ? 'uint' : 'hex'));
    setDraftEndian(existing?.endian ?? 'big');
    setEditingId(existing?.id ?? null);
    setCustomError('');
    setTab('custom');
    setEditorOpen(true);
    setEditorRevision((revision) => revision + 1);
    fieldScrollerRef.current?.scrollTo({ top: 0 });
  };

  const persistFields = (next: CustomField[]) => {
    setCustomFields(next);
    try { window.localStorage.setItem(CUSTOM_FIELDS_KEY, JSON.stringify(next)); setStorageError(''); return true; }
    catch { setStorageError('字段已在本次会话生效，但未保存到本机；请检查存储权限。'); return false; }
  };

  const saveField = (event: FormEvent) => {
    event.preventDefault();
    const target = { offset: Number(draftOffset), length: Number(draftLength) };
    if (!draftName.trim()) { setCustomError('请填写字段名称。'); return; }
    if (!/^\d+$/.test(draftOffset) || !/^\d+$/.test(draftLength) || !rangeInPacket(target, analysis.bytes.length)) {
      setCustomError(`偏移从报文起点计算，长度至少为 1，结束位置不能超过 ${analysis.bytes.length} 字节。`); return;
    }
    const lengthError = fieldLengthError(draftType, target.length);
    if (lengthError) { setCustomError(lengthError); return; }
    const field: CustomField = { ...target, id: editingId ?? `field-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: draftName.trim(), type: draftType, endian: draftEndian };
    const next = editingId ? customFields.map((item) => item.id === editingId ? field : item) : [...customFields, field];
    if (persistFields(next)) notify(`“${field.name}”已保存到本机。`);
    setEditorOpen(false);
    setCustomError('');
    selectRange(field, `custom:${field.id}`);
  };

  const validRange = rangeInPacket(range, analysis.bytes.length);
  const draftRange = { offset: Number(draftOffset), length: Number(draftLength) };
  const draftPreview = editorOpen && !busy && numericType(draftType)
    && /^\d+$/.test(draftOffset) && /^\d+$/.test(draftLength)
    && rangeInPacket(draftRange, analysis.bytes.length) && !fieldLengthError(draftType, draftRange.length)
    ? fieldValue({ ...draftRange, id: '', name: '', type: draftType, endian: draftEndian }, analysis.bytes) : '';
  const selectedBytes = validRange ? analysis.bytes.slice(range.offset, range.offset + range.length) : [];
  const selectedCustom = selectedKey.startsWith('custom:') ? customFields.find((field) => selectedKey === `custom:${field.id}`) : undefined;
  const selectedField = analysis.fields.find((field, index) => selectedKey === `field:${index}`)
    ?? (selectedKey === 'bytes' ? analysis.fields.find((field) => range.offset >= field.offset && range.offset + range.length <= field.offset + field.length) : undefined);
  const currentFields = analysis.fields.map((field, index) => ({ field, key: `field:${index}` }))
    .filter(({ field }) => field.layer === activeLayer);
  const warnings = analysis.warnings.filter((warning) => !['unknown-payload', 'raw-data'].includes(warning.code));
  const selectedDescription = selectedCustom ? `自定义 · ${selectedCustom.name}` : !showLayers ? '原始字节' : selectedField
    ? `${analysis.layers.find((layer) => layer.id === selectedField.layer)?.name ?? selectedField.layer} · ${fieldLabel(selectedField)}`
    : validRange ? (layerAt(analysis, range) ? layerLabel(layerAt(analysis, range)!) : '跨层选区') : '尚未选择';
  const rows = Math.ceil(analysis.bytes.length / columns);
  // Render only rows near the viewport, including offsets beyond the former 8 KiB cap.
  const startRow = Math.max(0, Math.floor((viewport.top - ROW_HEIGHT) / ROW_HEIGHT) - 5);
  const endRow = Math.min(rows, startRow + Math.ceil(viewport.height / ROW_HEIGHT) + 12);
  const rowIndexes = Array.from({ length: Math.max(0, endRow - startRow) }, (_, index) => startRow + index);
  const colorForByte = (index: number) => {
    const layer = layerAt(analysis, { offset: index, length: 1 });
    return layer ? layerTone(layer).background : '#F1F2F1';
  };
  const selectField = (field: PacketField, key: string) => selectRange(field, key, field.layer);
  const customPreviews = useMemo(() => new Map(customFields.map((field) => {
    // A field can span the whole packet. Limit table previews without changing
    // its true byte range, and do not decode it again on every scroll event.
    const preview = rangeInPacket(field, analysis.bytes.length) && field.length > 96
      ? `${fieldValue({ ...field, length: 96 }, analysis.bytes)} …` : fieldValue(field, analysis.bytes);
    return [field.id, preview];
  })), [customFields, analysis.bytes]);

  return (
    <section className={styles.shell} aria-label={title} data-docked={docked} data-expanded={companion?.expanded}>
      <div className={styles.navigation}>
        <ToolWorkspaceHeader title={title} onBack={onBack} backHref={backHref} />
        {companion?.actions}
      </div>
      <div className={styles.split}>
      <div className={styles.workspace} data-input-collapsed={collapsed} data-docked={docked}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !(tab === 'custom' && editorOpen)) { event.preventDefault(); void runAnalysis(); }
      }}>
      <section className={styles.inputCard} aria-label="报文输入">
        <header className={styles.inputHeading}>
          <h3>报文输入</h3>
          <div className={styles.inputActions}>
            {showLayers && docked && <button type="button" className={styles.detailsToggle} aria-expanded={detailsOpen} aria-controls={`${ids}-layers`}
              onClick={() => setDetailsOpen(!detailsOpen)}>{detailsOpen ? '隐藏分层' : '协议分层'}</button>}
            <button type="button" onClick={clearInput} disabled={!input}>清空</button>
            <button type="button" className={styles.collapseButton} aria-expanded={!collapsed} aria-controls={`${ids}-input`} onClick={() => setCollapsed(!collapsed)}>
              {collapsed ? '展开' : '收起'}
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={collapsed ? 'M3 6l5 5 5-5' : 'M3 10l5-5 5 5'} />
              </svg>
            </button>
          </div>
        </header>
        <div id={`${ids}-input`} className={styles.inputBody} hidden={collapsed}>
          <textarea ref={inputRef} aria-label="十六进制报文" spellCheck={false} value={input} rows={3}
            placeholder="在此输入或粘贴十六进制报文（Ctrl+V）" onChange={(event) => { setInput(event.target.value); invalidate(); }} />
        </div>
        <div className={styles.analysisControls}>
          <label>解析起点<select aria-label="解析起点" value={mode} title={MODE_OPTIONS.find((item) => item.value === mode)?.hint}
            onChange={(event) => { setMode(event.target.value as PacketMode); invalidate(); }}>
            {MODE_OPTIONS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
          </select></label>
          <button className={styles.primaryButton} type="button" disabled={busy || !inputStatus.normalized} onClick={() => void runAnalysis()}>{busy ? '分析中…' : '分析报文'}<kbd>Ctrl Enter</kbd></button>
        </div>
        {inputStatus.error && <p className={styles.inputError} role="alert">{inputStatus.error}</p>}
        {analysisWarning && <p className={styles.analysisWarning} role="status">{analysisWarning}</p>}
      </section>

      <div className={styles.inspectorGrid} data-testid="packet-inspector-grid" data-details={detailsOpen} data-layers={showLayers}>
        {showLayers && <aside id={`${ids}-layers`} className={styles.layerPanel} data-testid="packet-layer-panel">
          <div className={styles.layerTreeArea}>
            <h3>协议分层</h3>
            <div className={styles.layerTree}>
              {analysis.layers.map((layer, index) => <div key={`${layer.id}-${index}`} className={styles.layerNode}
                data-testid={isPayload(layer) ? 'payload-layer-node' : undefined} data-layer-id={layer.id} data-layer-offset={layer.offset}
                style={{ '--layer-color': layerTone(layer).background, '--layer-accent': layerTone(layer).accent } as CSSProperties}>
                <button type="button" className={styles.layerButton} aria-pressed={layer.id === activeLayer}
                  onClick={() => { selectRange(layer, `layer:${index}`, layer.id); setTab('standard'); }}>
                  <i /><span><strong>{layerLabel(layer)}</strong><small>{rangeText(layer).replace(' B', '\u00a0B')}</small></span>
                </button>
                {isPayload(layer) && <button type="button" className={styles.definePayload}
                  aria-label={`定义载荷字段：${rangeText(layer)}`} onClick={() => {
                    selectRange(layer, 'bytes', layer.id); openEditor(layer);
                  }}>定义载荷字段 <span aria-hidden="true">→</span></button>}
              </div>)}
            </div>
            {!!warnings.length && <details className={styles.warningList}><summary>{warnings.length} 条解析提示</summary>
              {warnings.map((warning, index) => <p key={index}>{warning.message}<small>{hexOffset(warning.offset)}</small></p>)}
            </details>}
          </div>
        </aside>}
        {showLayers && <PaneDivider name="packet" label="调整协议分层宽度" minLeft={190} minRight={490} />}
        <div className={styles.resultPanels} data-testid="packet-result-panels">
          <section className={styles.bytePanel} data-testid="packet-byte-panel">
            <header className={styles.byteToolbar}>
              <h3 title="单击选择字节，按住 Shift 连选">字节视图</h3>
              <div className={styles.byteTools}>
                <label>定位偏移<input aria-label="定位偏移" disabled={!hasPacket} value={offsetInput} placeholder="0x0000" title="输入偏移后按 Enter 定位；十六进制请加 0x"
                  onChange={(event) => { setOffsetInput(event.target.value); setLocateError(''); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); locate(); } }} />
                  <button type="button" disabled={!hasPacket} aria-label="跳转到偏移" title="跳转到偏移" onClick={locate}>↵</button></label>
                <select aria-label="每行字节数" value={columnChoice} onChange={(event) => setColumnChoice(event.target.value as typeof columnChoice)}>
                  <option value="auto">自动（{autoColumns} 字节）</option><option value="8">8 字节 / 行</option><option value="16">16 字节 / 行</option><option value="32">32 字节 / 行</option>
                </select>
                <button className={styles.asciiToggle} type="button" aria-label="显示 ASCII 对照" aria-pressed={showAscii}
                  title={ASCII_HELP} onClick={() => setShowAscii(!showAscii)}>ASCII</button>
              </div>
              {locateError && <p className={styles.inputError} role="alert">{locateError}</p>}
            </header>
            <div ref={scrollerRef} className={styles.hexScroller} data-ascii={showAscii} role="region" aria-label="报文字节视图" tabIndex={0}
              style={{ '--byte-columns': columns } as CSSProperties}
              onScroll={(event) => setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}>
              <div className={styles.hexHeader}><b>偏移</b>{Array.from({ length: columns }, (_, i) => <i key={i}>{i.toString(16).toUpperCase().padStart(2, '0')}</i>)}{showAscii && <b title={ASCII_HELP}>ASCII</b>}</div>
              <div className={styles.hexRows} style={{ height: rows * ROW_HEIGHT }}>
                {rowIndexes.map((row) => {
                  const offset = row * columns;
                  return <div key={row} className={styles.hexRow} style={{ top: row * ROW_HEIGHT }}>
                    <b>{offset.toString(16).toUpperCase().padStart(4, '0')}</b>
                    {Array.from({ length: columns }, (_, column) => {
                      const index = offset + column;
                      const byte = analysis.bytes[index];
                      if (byte === undefined) return <i key={column} />;
                      const selected = index >= range.offset && index < range.offset + range.length;
                      return <button key={column} type="button" data-byte-index={index} aria-pressed={selected}
                        aria-label={`${hexOffset(index)}: ${byte.toString(16).toUpperCase().padStart(2, '0')}`}
                        tabIndex={index === range.offset ? 0 : -1} className={selected ? styles.selectedByte : undefined}
                        data-range-start={selected && index === range.offset} data-range-end={selected && index === range.offset + range.length - 1}
                        style={{ '--byte-color': colorForByte(index) } as CSSProperties} onClick={(event) => selectByte(index, event.shiftKey)}
                        onKeyDown={(event) => {
                          const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
                          if (!(event.key in delta)) return;
                          event.preventDefault(); const next = Math.max(0, Math.min(analysis.bytes.length - 1, index + delta[event.key]));
                          selectByte(next, event.shiftKey); scrollToByte(next);
                          requestAnimationFrame(() => scrollerRef.current?.querySelector<HTMLButtonElement>(`[data-byte-index="${next}"]`)?.focus({ preventScroll: true }));
                        }}>{byte.toString(16).toUpperCase().padStart(2, '0')}</button>;
                    })}
                    {showAscii && <code className={styles.ascii} title={ASCII_HELP}>{analysis.bytes.slice(offset, offset + columns).map((byte, column) => {
                      const index = offset + column; const selected = index >= range.offset && index < range.offset + range.length;
                      const character = asciiCell(byte);
                      return <span key={column} data-selected={selected} title={`${hexOffset(index)} · ${hexBytes([byte])} · ${character === '·' ? '无可打印 ASCII 字符' : byte === 32 ? '空格' : character}`}
                        style={{ background: colorForByte(index) }}>{character}</span>;
                    })}</code>}
                  </div>;
                })}
              </div>
              {!rows && <p className={styles.emptyState}>{busy ? '正在分析…' : '输入报文后，点击“分析报文”'}</p>}
            </div>
            <footer className={styles.byteFooter}>
              <span title={validRange ? `${selectedDescription} · 起始偏移 ${range.offset}（十进制）` : undefined}>
                {validRange ? `已选 ${rangeText(range).replace(' B', ' 字节')}` : '单击选择 · Shift 连选'}
              </span>
              <div role="group" aria-label="从选区起点选择长度" className={styles.widths}>
                <span>快捷选长</span>
                {[1, 2, 4, 8].map(length => <button type="button" key={length} aria-label={`选择 ${length} 字节`}
                  title={`从当前起点选择 ${length} 字节${length === 4 ? '（Float）' : length === 8 ? '（Double）' : ''}`}
                  aria-pressed={validRange && range.length === length}
                  disabled={busy || !validRange || range.offset + length > analysis.bytes.length}
                  onClick={() => { selectRange({ offset: range.offset, length }, 'bytes'); showNumbers(); }}>{length} B</button>)}
              </div>
              <button className={styles.copyBytes} type="button" disabled={!validRange || busy} aria-label="复制选中字节"
                title="复制选中字节" onClick={() => void copySelection()}>复制字节</button>
              {selectionError && <p className={styles.inputError} role="alert">{selectionError}</p>}
            </footer>
          </section>

          <section className={styles.fieldPanel} data-testid="packet-field-panel">
            <header className={styles.fieldToolbar}>
              <div className={styles.fieldTabs} role="tablist" aria-label="字段类型">
                <button type="button" id={`${ids}-numbers-tab`} role="tab" aria-selected={tab === 'numbers'} aria-controls={`${ids}-fields`} onClick={showNumbers}>数值解读</button>
                {showLayers && <button type="button" id={`${ids}-standard-tab`} role="tab" title="查看当前协议层已解析的字段及含义，例如 IP 地址、端口、版本和长度；点击可定位原始字节" aria-selected={tab === 'standard'} aria-controls={`${ids}-fields`} onClick={() => setTab('standard')}>标准字段</button>}
                <button type="button" id={`${ids}-custom-tab`} role="tab" aria-selected={tab === 'custom'} aria-controls={`${ids}-fields`} onClick={() => setTab('custom')}>自定义字段{customFields.length ? ` (${customFields.length})` : ''}</button>
              </div>
              {tab === 'standard' ? <label className={styles.layerFilter}>当前层：<select aria-label="当前协议层" value={activeLayer} disabled={!analysis.layers.length} onChange={(event) => {
                const layer = analysis.layers.find((item) => item.id === event.target.value); if (layer) selectRange(layer, `layer:${analysis.layers.indexOf(layer)}`, layer.id);
              }}>{!analysis.layers.length && <option value="">无</option>}{analysis.layers.map((layer, index) => <option key={index} value={layer.id}>{layerLabel(layer)}</option>)}</select></label>
                : <button type="button" className={styles.outlineButton} disabled={!validRange || busy} onClick={() => openEditor()}>{tab === 'numbers' ? '保存为字段' : '＋ 新增字段'}</button>}
            </header>
            <div ref={fieldScrollerRef} className={styles.fieldScroller} id={`${ids}-fields`} role="tabpanel" aria-labelledby={`${ids}-${tab}-tab`}>
              {tab === 'numbers' ? <SelectionValues bytes={selectedBytes} pending={busy} onCopy={value => void copyValue(value)} />
                : tab === 'standard' ? currentFields.length ? <table className={styles.fieldTable}>
                <thead><tr><th>字段</th><th>偏移</th><th>长度</th><th>值</th></tr></thead>
                <tbody>{currentFields.map(({ field, key }) => <tr key={key} className={selectedField === field ? styles.selectedField : undefined} onClick={() => selectField(field, key)}>
                  <td><button type="button" title={field.summary} onClick={(event) => { event.stopPropagation(); selectField(field, key); }}>{fieldLabel(field)}</button></td>
                  <td><code>{hexOffset(field.offset)}</code></td><td>{field.length} B</td><td title={field.value}>{field.value}</td>
                </tr>)}</tbody>
              </table> : <p className={styles.emptyState}>当前没有标准字段。可在字节视图选择范围并定义字段。</p>
                : <>
                  {editorOpen && <form ref={editorRef} className={styles.customEditor} onSubmit={saveField} onChange={() => setCustomError('')}>
                    <header><strong>{editingId ? '编辑字段' : '定义选区字段'}</strong><button type="button" onClick={() => setEditorOpen(false)}>取消</button></header>
                    <div className={styles.customForm}>
                      <label>字段名称<input ref={nameRef} aria-label="字段名称" value={draftName} maxLength={80} placeholder="例如：消息类型" onChange={(e) => setDraftName(e.target.value)} /></label>
                      <label>起始偏移（十进制）<input aria-label="字段起始偏移" inputMode="numeric" value={draftOffset} onChange={(e) => setDraftOffset(e.target.value)} /></label>
                      <label>长度（字节）<input aria-label="字段长度" inputMode="numeric" value={draftLength} onChange={(e) => setDraftLength(e.target.value)} /></label>
                      <label>解释方式<select aria-label="字段解释方式" value={draftType} onChange={(e) => setDraftType(e.target.value as CustomFieldType)}>
                        <option value="hex">Hex</option><option value="uint">无符号整数</option><option value="int">有符号整数</option>
                        <option value="float32">Float · 单精度 (4 B)</option><option value="float64">Double · 双精度 (8 B)</option>
                        <option value="ascii">ASCII</option><option value="utf8">UTF-8 / 文本</option>{draftType === 'string' && <option value="string">UTF-8 / 文本</option>}
                      </select></label>
                      <label>字节序<select aria-label="字段字节序" disabled={!numericType(draftType)} value={draftEndian} onChange={(e) => setDraftEndian(e.target.value as 'big' | 'little')}><option value="big">大端（网络序）</option><option value="little">小端</option></select></label>
                      {draftPreview && <div className={styles.draftValue}>数值预览<output>{draftPreview}</output></div>}
                    </div>
                    {customError && <p role="alert" className={styles.inputError}>{customError}</p>}
                    <div className={styles.customActions}><small>偏移从报文第 0 字节开始计算</small><button type="submit" className={styles.primaryButton}>保存字段</button></div>
                  </form>}
                  {customFields.length > 0 ? <table className={`${styles.fieldTable} ${styles.customTable}`}>
                    <thead><tr><th>字段</th><th>偏移 / 长度</th><th>值</th><th>操作</th></tr></thead>
                    <tbody>{customFields.map((field) => {
                      const valid = rangeInPacket(field, analysis.bytes.length);
                      return <tr key={field.id} className={!valid ? styles.invalidField : selectedKey === `custom:${field.id}` ? styles.selectedField : undefined}>
                        <td><button type="button" disabled={!valid} onClick={() => selectRange(field, `custom:${field.id}`)}>{field.name}</button><small>{field.type === 'float64' ? 'Double' : field.type === 'float32' ? 'Float' : field.type.toUpperCase()}{numericType(field.type) ? ` · ${field.endian === 'big' ? '大端' : '小端'}` : ''}</small></td>
                        <td><code>{hexOffset(field.offset)} / {field.length} B</code></td><td>{!hasPacket || busy ? '—' : customPreviews.get(field.id)}</td>
                        <td><button type="button" onClick={() => { selectRange(field, `custom:${field.id}`); openEditor(field, field); }}>编辑</button><button type="button" className={styles.deleteField} aria-label={`删除字段 ${field.name}`} onClick={() => {
                          if (persistFields(customFields.filter((item) => item.id !== field.id))) notify(`已删除字段“${field.name}”。`);
                          if (selectedKey === `custom:${field.id}`) setSelectedKey('bytes');
                          if (editingId === field.id) setEditorOpen(false);
                        }}>删除</button></td>
                      </tr>;
                    })}</tbody>
                  </table> : !editorOpen && <div className={styles.emptyState}>在字节视图中选择范围，然后点击“保存为字段”。<br />已保存字段会保留在本机，可用于后续报文。</div>}
                </>}
            </div>
            {tab === 'numbers' && valueError && <p role="alert" className={styles.inputError}>{valueError}</p>}
            {tab === 'custom' && storageError && <p role="alert" className={styles.inputError}>{storageError}</p>}
          </section>
        </div>
      </div>
      <ActionToast toast={toast} onDismiss={dismiss} />
      </div>
      {docked && !companion?.expanded && <AskDivider minLeft={400} />}
      {companion?.panel({ bytes: analysis.bytes, selection: validRange ? range : null, description: selectedDescription, pending: busy })}
      </div>
    </section>
  );
}
