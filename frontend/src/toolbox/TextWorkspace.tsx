import { useId, useState } from 'react';
import { LinuxClassroom } from './Classroom';
import { ToolWorkspaceHeader } from '../../../shared/tool-workspace/ToolWorkspaceHeader';
import { AskWorkspace, ToolAskButton } from '../assistant/ToolAsk';
import { TEXT_MODES, type TextMode, type ToolDefinition } from './catalog';
import { TextDiffWorkspace } from './TextDiffWorkspace';
import { UtilityCodecWorkspace } from './UtilityCodecWorkspace';
import styles from './TextWorkspace.module.scss';

interface Props {
  tool: ToolDefinition;
  initialMode: TextMode;
  onBack(): void;
}

export function TextWorkspace({ tool, initialMode, onBack }: Props) {
  const prefix = useId();
  const [active, setActive] = useState(initialMode);
  // Only mount a panel on first use; keep its editor and pending result until Back.
  const [visited, setVisited] = useState([initialMode.id]);
  function select(mode: TextMode) {
    setVisited(ids => ids.includes(mode.id) ? ids : [...ids, mode.id]);
    setActive(mode);
  }

  return <AskWorkspace tool={active}>
    <section className={styles.workspace}>
      <ToolWorkspaceHeader title={tool.name} onBack={onBack}>
        <div className={styles.tabs} role="tablist" aria-label="文本处理方式">
          {TEXT_MODES.map((mode, index) => (
            <button key={mode.id} type="button" role="tab" id={prefix + mode.id}
              aria-controls={prefix + mode.id + '-panel'} aria-selected={mode === active}
              tabIndex={mode === active ? 0 : -1} onClick={() => select(mode)}
              onKeyDown={event => {
                const count = TEXT_MODES.length;
                const next = event.key === 'ArrowRight' ? (index + 1) % count
                  : event.key === 'ArrowLeft' ? (index + count - 1) % count
                  : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1;
                if (next < 0) return;
                event.preventDefault();
                select(TEXT_MODES[next]);
                document.getElementById(prefix + TEXT_MODES[next].id)?.focus();
              }}>{mode.name}</button>
          ))}
        </div>
        <LinuxClassroom toolId={tool.id} initialTopic={TEXT_MODES.indexOf(active)} />
        <ToolAskButton />
      </ToolWorkspaceHeader>
      {TEXT_MODES.map(mode => (
        <div className={styles.panel} key={mode.id} id={prefix + mode.id + '-panel'}
          role="tabpanel" aria-labelledby={prefix + mode.id} hidden={mode !== active}>
          {visited.includes(mode.id) && (mode.id === 'diff'
            ? <TextDiffWorkspace active={mode === active} />
            : <UtilityCodecWorkspace tool={mode} active={mode === active} />)}
        </div>
      ))}
    </section>
  </AskWorkspace>;
}
