import { useRef, useState } from 'react';
import { PacketWorkbench, type PacketSnapshot } from '../../../shared/packet-inspector/PacketWorkbench';
import { hexBytes, rangeText } from '../../../shared/packet-inspector/workbenchModel';
import { AskYiyiPanel, type AskQuote } from '../assistant/AskYiyiPanel';
import { parseNativeAnalysis, type PacketMode } from './packetParser';
import { executeTool, isNativeHost } from '../bridge/hostBridge';
import type { ToolDefinition } from './catalog';
import styles from './PacketAssistant.module.scss';

interface PacketInspectorProps {
  tool: ToolDefinition;
  onBack(): void;
}

/** Keep the C parser behind the desktop bridge; the workbench has no host dependency. */
async function analyzeNative(hex: string, bytes: number[], mode: PacketMode) {
  const output = await executeTool({ toolId: 'packet-inspector', operation: mode, input: hex });
  return parseNativeAnalysis(output, bytes, mode);
}

export function PacketInspector({ tool, onBack }: PacketInspectorProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [quote, setQuote] = useState<AskQuote | null>(null);
  const quoteId = useRef(0);
  const close = () => { setOpen(false); setExpanded(false); };

  function actions({ bytes, selection, description, pending }: PacketSnapshot) {
    const unavailable = pending ? '请先重新分析报文' : !bytes.length ? '请先输入并分析报文' : '';
    function attach(whole: boolean) {
      const range = whole ? { offset: 0, length: bytes.length } : selection;
      if (unavailable || !range) return;
      const name = whole ? `报文整帧 · ${bytes.length} B` : `选区 · ${rangeText(range)}`;
      const label = whole ? '完整输入' : description;
      const data = hexBytes(bytes.slice(range.offset, range.offset + range.length));
      setQuote({ id: ++quoteId.current, name, text: `${label} · 起始偏移 ${range.offset}（从 0 开始）· ${range.length} 字节\nHEX: ${data}` });
      setOpen(true);
    }
    return <div className={styles.actions}>
      <button type="button" data-testid="packet-ask-selection" disabled={!!unavailable || !selection}
        title={unavailable || '仅将选中的 HEX 字节、原偏移与字段名称放入对话草稿'} onClick={() => attach(false)}>
        引用选区{!unavailable && selection && <span>{selection.length} B</span>}
      </button>
      <button type="button" data-testid="packet-ask-frame" disabled={!!unavailable}
        title={unavailable || '将已分析的完整报文放入对话草稿'} onClick={() => attach(true)}>
        引用整帧{!unavailable && <span>{bytes.length} B</span>}
      </button>
      <button type="button" data-testid="packet-ask-toggle" className={styles.toggle} aria-expanded={open}
        aria-controls="packet-chat" onClick={() => open ? close() : setOpen(true)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M10 2c0 7-3 10-8 10 5 0 8 3 8 10 0-7 3-10 8-10-5 0-8-3-8-10zM19 2v6m-3-3h6" /></svg>问依依
      </button>
    </div>;
  }

  return <PacketWorkbench title={tool.name} onBack={onBack} analyze={isNativeHost ? analyzeNative : undefined}
    companion={{ open, expanded, actions, panel:
      <div id="packet-chat" hidden={!open} className={styles.panel}>
        <AskYiyiPanel tool="packet" open={open} expanded={expanded} onToggleExpand={() => setExpanded(!expanded)}
          onClose={close} quote={quote} />
      </div>
    }} />;
}
