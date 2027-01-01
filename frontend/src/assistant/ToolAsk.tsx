import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AskDivider } from '../../../shared/tool-workspace/PaneDivider';
import type { ToolDefinition } from '../toolbox/catalog';
import { AskYiyiPanel } from './AskYiyiPanel';
import type { AskSource } from './askProfiles';
import styles from './ToolAsk.module.scss';

type Layout = 'closed' | 'split' | 'expanded';
interface Dock {
  tool: Pick<ToolDefinition, 'id' | 'name'>;
  target: HTMLDivElement | null;
  panelId: string;
  layout: Layout;
  setLayout(value: Layout): void;
}
const AskDock = createContext<Dock | null>(null);
// Simple tools need less room beside chat than a connection form plus a live log.
const compactTools = new Set(['json-format', 'diff', 'base64', 'hex', 'hash', 'url-encode']);

// The workspace stays mounted while reading the chat, including during live subscriptions.
export function AskWorkspace({ tool, children }: { tool: Dock['tool']; children: ReactNode }) {
  const [layout, setLayout] = useState<Layout>('closed');
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const panelId = useId();
  return <AskDock.Provider value={{ tool, layout, setLayout, target, panelId }}>
    <div className={styles.shell} data-ask-layout={layout} data-tool={tool.id}>
      <div className={styles.layout}>
        <div className={styles.workspace}>{children}</div>
        {layout === 'split' && <AskDivider minLeft={compactTools.has(tool.id) ? 510 : 600} />}
        <div id={panelId} className={styles.panel} ref={setTarget} hidden={layout === 'closed'} />
      </div>
    </div>
  </AskDock.Provider>;
}

export function ToolAskButton() {
  const dock = useContext(AskDock);
  if (!dock) return null;
  const { layout, panelId, setLayout } = dock;
  const open = layout !== 'closed';
  return <button className={styles.toggle} type="button" aria-expanded={open} aria-controls={panelId}
      onMouseDown={event => event.preventDefault()} onClick={() => setLayout(open ? 'closed' : 'split')}>
      <svg aria-hidden="true" width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M10 2c0 7-3 10-8 10 5 0 8 3 8 10 0-7 3-10 8-10-5 0-8-3-8-10ZM19 2v6m-3-3h6"/>
      </svg>问依依
    </button>;
}

// Only the active editor supplies references to the shared dock.
export function ToolAskPanel({ sources }: { sources: AskSource[] }) {
  const dock = useContext(AskDock);
  if (!dock?.target) return null;
  const { tool, target, layout, setLayout } = dock;
  return createPortal(
      <div className={styles.portal} onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        <AskYiyiPanel tool={tool.id} toolName={tool.name} sources={sources} quote={null}
          open={layout !== 'closed'} expanded={layout === 'expanded'} onClose={() => setLayout('closed')}
          onToggleExpand={() => setLayout(layout === 'expanded' ? 'split' : 'expanded')} />
      </div>, target);
}

export function ToolAsk({ sources }: { sources: AskSource[] }) {
  return <><ToolAskButton /><ToolAskPanel sources={sources} /></>;
}
