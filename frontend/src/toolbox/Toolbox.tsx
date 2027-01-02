import { useEffect, useMemo, useRef, useState } from 'react';
import {
  TOOL_DEFINITIONS,
  resolveToolId,
  textModeForQuery,
  type ToolCategoryId,
  toolsForCategory,
} from './catalog';
import styles from './Toolbox.module.scss';
import { AskWorkspace } from '../assistant/ToolAsk';
import { DatabaseStudio } from './DatabaseStudio';
import { ImageToolbox } from './ImageToolbox';
import { SoftwareUninstaller } from './SoftwareUninstaller';
import { PacketInspector } from './PacketInspector';
import { NetworkDebugger } from './NetworkDebugger';
import { LongScreenshot } from './LongScreenshot';
import { SerialDebugger } from './SerialDebugger';
import { MqttDebugger } from './MqttDebugger';
import { ModbusDebugger } from './ModbusDebugger';
import { TextWorkspace } from './TextWorkspace';
import { UtilityCodecWorkspace } from './UtilityCodecWorkspace';
import { UtilitySpecializedWorkspace } from './UtilitySpecializedWorkspace';
import { SystemCenterWorkspace } from './SystemCenterWorkspace';
import { PortManagerWorkspace } from './PortManagerWorkspace';
import { CoordinatesWorkspace } from './CoordinatesWorkspace';

interface ToolboxProps {
  category: ToolCategoryId | null;
  onWorkspaceChange(): void;
}

/** CloudYi tool catalog and workbench embedded in the pet dashboard. */
export function Toolbox({ category, onWorkspaceChange }: ToolboxProps) {
  const [activeToolId, setActiveToolId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const activeTool = TOOL_DEFINITIONS.find((tool) => tool.id === resolveToolId(activeToolId)) ?? null;
  const visibleTools = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('zh-CN');
    return toolsForCategory(category).filter((tool) => {
      return !normalized || `${tool.name} ${tool.shortName} ${tool.description} ${(tool.keywords ?? []).join(' ')}`
        .toLocaleLowerCase('zh-CN')
        .includes(normalized);
    });
  }, [category, query]);

  useEffect(() => {
    if (activeTool && category && activeTool.category !== category) {
      setActiveToolId(null);
    }
  }, [activeTool, category]);

  useEffect(() => {
    onWorkspaceChange();
  }, [activeToolId, onWorkspaceChange]);

  useEffect(() => {
    if (activeTool) return;
    if (!category) searchInput.current?.focus({ preventScroll: true });
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'k') {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, [activeTool, category]);

  if (activeTool) {
    const props = { tool: activeTool, onBack: () => setActiveToolId(null) };
    // Screenshots stay local, outside the assistant's context and attachments.
    if (activeTool.id === 'long-screenshot') return <LongScreenshot {...props} />;
    if (activeTool.id === 'packet-inspector') return <PacketInspector {...props} />;
    if (activeTool.id === 'serial-debugger') return <SerialDebugger {...props} />;
    if (activeTool.id === 'text-tools') return <TextWorkspace {...props} initialMode={textModeForQuery(query)} />;
    const renderTool = () => {
      switch (activeTool.id) {
        case 'system-inspector': return <SystemCenterWorkspace {...props} />;
        case 'port-manager': return <PortManagerWorkspace {...props} />;
        case 'coordinates': return <CoordinatesWorkspace {...props} />;
        case 'database-studio': return <DatabaseStudio {...props} />;
        case 'image-toolbox': return <ImageToolbox {...props} />;
        case 'software-uninstaller': return <SoftwareUninstaller {...props} />;
        case 'network-debugger': return <NetworkDebugger {...props} />;
        case 'mqtt-debugger': return <MqttDebugger {...props} />;
        case 'modbus-debugger': return <ModbusDebugger {...props} />;
        case 'timestamp': return <UtilitySpecializedWorkspace {...props} />;
        default: return <UtilityCodecWorkspace {...props} />;
      }
    };
    return <AskWorkspace key={activeTool.id} tool={activeTool}>{renderTool()}</AskWorkspace>;
  }

  return (
    <section className={styles.toolbox}>
      <div className={styles.catalogToolbar}>
        <label>
          <span aria-hidden="true">⌕</span>
          <input ref={searchInput} type="search" aria-label="搜索工具" aria-keyshortcuts="Control+K"
            value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索工具…" />
          <kbd>Ctrl K</kbd>
        </label>
      </div>

      <div className={styles.toolGrid}>
        {visibleTools.map((tool) => {
          return (
            <article key={tool.id}>
              <div className={styles.toolGlyph}>{tool.glyph}</div>
              <div className={styles.toolCopy}>
                <h3>{tool.name}</h3>
                <p>{tool.description}</p>
              </div>
              <footer className={styles.toolActions}>
                <button
                  type="button"
                  onClick={() => setActiveToolId(tool.id)}
                >
                  打开
                </button>
              </footer>
            </article>
          );
        })}
        {!visibleTools.length && <p className={styles.emptyCatalog}>没有符合当前搜索的工具。</p>}
      </div>
    </section>
  );
}
