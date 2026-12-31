import { useEffect, useMemo, useRef, useState } from 'react';
import {
  categoryById,
  TOOL_CATEGORIES,
  TOOL_DEFINITIONS,
  resolveToolId,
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
import { TextDiffWorkspace } from './TextDiffWorkspace';
import { UtilityCodecWorkspace } from './UtilityCodecWorkspace';
import { UtilitySpecializedWorkspace } from './UtilitySpecializedWorkspace';
import { RegexWorkspace } from './RegexWorkspace';
import { SystemCenterWorkspace } from './SystemCenterWorkspace';
import { PortManagerWorkspace } from './PortManagerWorkspace';
import { CoordinatesWorkspace } from './CoordinatesWorkspace';

interface ToolboxProps {
  category: ToolCategoryId | null;
  onOpenCategory(category: ToolCategoryId): void;
  onWorkspaceChange(): void;
}

/** CloudYi tool catalog and workbench embedded in the pet dashboard. */
export function Toolbox({ category, onOpenCategory, onWorkspaceChange }: ToolboxProps) {
  const [activeToolId, setActiveToolId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const activeTool = TOOL_DEFINITIONS.find((tool) => tool.id === resolveToolId(activeToolId)) ?? null;
  const selectedCategory = categoryById(category);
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
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'k') {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  if (activeTool) {
    const props = { tool: activeTool, onBack: () => setActiveToolId(null) };
    // Screenshots stay local, outside the assistant's context and attachments.
    if (activeTool.id === 'long-screenshot') return <LongScreenshot {...props} />;
    if (activeTool.id === 'packet-inspector') return <PacketInspector {...props} />;
    if (activeTool.id === 'serial-debugger') return <SerialDebugger {...props} />;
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
        case 'diff': return <TextDiffWorkspace onBack={props.onBack} />;
        case 'regex': return <RegexWorkspace onBack={props.onBack} />;
        case 'timestamp': case 'uuid': case 'password': return <UtilitySpecializedWorkspace {...props} />;
        default: return <UtilityCodecWorkspace {...props} />;
      }
    };
    return <AskWorkspace key={activeTool.id} tool={activeTool}>{renderTool()}</AskWorkspace>;
  }

  return (
    <section className={styles.toolbox}>
      {!selectedCategory && (
        <div className={styles.categoryStrip}>
          {TOOL_CATEGORIES.map((item) => (
            <button key={item.id} type="button" onClick={() => onOpenCategory(item.id)}>
              <i>{item.glyph}</i>
              <span><strong>{item.label}</strong><small>{toolsForCategory(item.id).length} 个工具</small></span>
              <em>›</em>
            </button>
          ))}
        </div>
      )}

      <div className={styles.catalogToolbar}>
        <label>
          <span>⌕</span>
          <input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索工具…" />
          <kbd>Ctrl K</kbd>
        </label>
      </div>

      {!selectedCategory && (
        <div className={styles.catalogHeading}>
          <div><span>TOOL CATALOG</span><h2>全部工具</h2><p>所有内置工具均可直接打开使用。</p></div>
        </div>
      )}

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
