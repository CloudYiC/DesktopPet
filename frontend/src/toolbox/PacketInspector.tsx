import { useState } from 'react';
import { LinuxClassroom } from './Classroom';
import { PacketWorkbench, type PacketSnapshot } from '../../../shared/packet-inspector/PacketWorkbench';
import { hexBytes, rangeText } from '../../../shared/packet-inspector/workbenchModel';
import { AskYiyiPanel } from '../assistant/AskYiyiPanel';
import type { AskSource } from '../assistant/askProfiles';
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

function packetSources({ bytes, selection, description, pending }: PacketSnapshot): AskSource[] {
  const disabled = pending || !bytes.length;
  return [
    {
      label: '引用选区', disabled: disabled || !selection,
      title: disabled || !selection ? '请先分析报文并选择字节' : '仅将选中字节、偏移和字段名称加入草稿，不会自动发送',
      referenceName: selection ? `选区 · ${rangeText(selection)}` : undefined,
      getText: () => {
        if (disabled || !selection) return '';
        const data = hexBytes(bytes.slice(selection.offset, selection.offset + selection.length));
        return `${description} · 起始偏移 ${selection.offset}（从 0 开始）· ${selection.length} 字节\nHEX: ${data}`;
      },
    },
    {
      label: '引用整帧', disabled,
      title: disabled ? '请先输入并分析报文' : '将本次分析的全部字节加入草稿，不会自动发送',
      referenceName: `报文整帧 · ${bytes.length} B`,
      getText: () => disabled ? '' : `完整输入 · 起始偏移 0 · ${bytes.length} 字节\nHEX: ${hexBytes(bytes)}`,
    },
  ];
}

export function PacketInspector({ tool, onBack }: PacketInspectorProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const close = () => { setOpen(false); setExpanded(false); };
  const actions = <><LinuxClassroom toolId={tool.id} /><button type="button" data-testid="packet-ask-toggle" className={styles.toggle} aria-expanded={open}
    aria-controls="packet-chat" onClick={() => open ? close() : setOpen(true)}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M10 2c0 7-3 10-8 10 5 0 8 3 8 10 0-7 3-10 8-10-5 0-8-3-8-10zM19 2v6m-3-3h6" /></svg>问依依
  </button></>;

  return <PacketWorkbench title={tool.name} onBack={onBack} analyze={isNativeHost ? analyzeNative : undefined}
    companion={{ open, expanded, actions, panel: snapshot =>
      <div id="packet-chat" hidden={!open} className={styles.panel}>
        <AskYiyiPanel tool="packet" toolName="报文分析" sources={packetSources(snapshot)}
          open={open} expanded={expanded} onToggleExpand={() => setExpanded(!expanded)}
          onClose={close} quote={null} />
      </div>
    }} />;
}
