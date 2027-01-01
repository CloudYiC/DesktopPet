import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TOOL_DEFINITIONS } from './catalog';
import { compileStep, linuxLessons, type CExample } from './linux/model';
import { downloadLinuxGuide, sourceUrl } from './linux/exportGuide';
import s from './Classroom.module.scss';

function BookIcon() {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14M5.5 9l3 .4m7 0 3-.4M5.5 13l3 .4m7 0 3-.4" />
  </svg>;
}

export function ClassroomButton({ onOpen }: { onOpen(): void }) {
  return <button className={s.launch} type="button" aria-haspopup="dialog" onClick={onOpen}
    title="依依课堂 · Linux 操作速查" aria-label="依依课堂">
    <BookIcon /><span>依依课堂</span>
  </button>;
}

interface GuideProps { toolId: string; initialTopic?: number }

export const LinuxClassroom = memo(function LinuxClassroom(props: GuideProps) {
  const [open, setOpen] = useState(false);
  if (!linuxLessons[props.toolId]) return null;
  return <>
    <ClassroomButton onOpen={() => setOpen(true)} />
    {open && <ClassroomDialog {...props} onClose={() => setOpen(false)} />}
  </>;
});

interface DialogProps extends GuideProps {
  onClose(): void;
  children?: ReactNode;
  warning?: string;
  onLeaveDemo?(): void;
  demoClass?: string;
  testId?: string;
}

// The simulation and reference share one modal. Only the reference sees the
// static command text; only the parent knows about an active device session.
export function ClassroomDialog({ toolId, initialTopic, children, onClose, warning,
  onLeaveDemo, demoClass, testId }: DialogProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [mode, setMode] = useState<'demo' | 'shell' | 'c'>(children ? 'demo' : 'shell');
  const [active, setActive] = useState(initialTopic ?? 0);
  const [example, setExample] = useState(0);
  const { topics, cExamples = [] } = linuxLessons[toolId];
  function switchTo(next: typeof mode) {
    if (next === mode) return;
    if (mode === 'demo') onLeaveDemo?.();
    const topicIndex = mode === 'demo' ? initialTopic ?? 0 : active;
    if (next === 'c') {
      const filename = topics[topicIndex]?.exampleFile;
      setExample(Math.max(0, cExamples.findIndex(item => item.filename === filename)));
    } else if (next === 'shell') {
      const filename = cExamples[example]?.filename;
      const linked = topics.findIndex(item => item.exampleFile === filename);
      setActive(mode === 'c' && linked >= 0 && topics[active]?.exampleFile !== filename ? linked : topicIndex);
    }
    setMode(next);
  }
  const tool = TOOL_DEFINITIONS.find(entry => entry.id === toolId)!;
  useLayoutEffect(() => {
    const dialog = modal.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(<dialog ref={modal} className={mode === 'demo' ? demoClass : s.dialog} data-testid={testId}
    aria-labelledby={title} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className={s.heading}>
      <h2 id={title}><BookIcon />依依课堂</h2>
      <span className={s.tool}>{tool.name}</span>
      {(children || cExamples.length > 0) && <div className={s.switcher} role="group" aria-label="学习方式">
        {children && <button type="button" aria-pressed={mode === 'demo'} onClick={() => switchTo('demo')}>入门演示</button>}
        <button type="button" aria-pressed={mode === 'shell'} onClick={() => switchTo('shell')}>Linux 命令</button>
        {cExamples.length > 0 && <button type="button" aria-pressed={mode === 'c'} onClick={() => switchTo('c')}>C 语言</button>}
      </div>}
      <button type="button" className={s.close} aria-label="关闭依依课堂" onClick={onClose}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <path d="m5 5 10 10M15 5 5 15" />
        </svg>
      </button>
    </header>
    {warning && <p role="status" className={s.caution}>{warning}</p>}
    {mode === 'demo' ? children : <LinuxGuide key={mode} toolId={toolId}
      isC={mode === 'c'} active={mode === 'c' ? example : active} select={mode === 'c' ? setExample : setActive} />}
  </dialog>, document.body);
}

function LinuxGuide({ toolId, isC, active, select }: {
  toolId: string; isC: boolean; active: number; select(index: number): void;
}) {
  const lesson = linuxLessons[toolId];
  const topics = isC ? lesson.cExamples! : lesson.topics;
  const topic = topics[active] ?? topics[0];
  const example = isC ? lesson.cExamples![active] : undefined;
  const steps = example ? [compileStep(example), ...example.steps] : topic.steps;
  const [exportError, setExportError] = useState(false);
  return <div className={s.guide} data-testid="linux-guide">
    <div className={s.toolbar}>
      <h3>{isC ? 'C 语言示例 · Linux' : 'Linux 命令速查'}</h3>
      <button type="button" title="下载单个 HTML 文件，可在 Linux 浏览器中离线查阅"
        onClick={() => {
          try { downloadLinuxGuide(); setExportError(false); }
          catch { setExportError(true); }
        }}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"
          strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4" />
        </svg>导出全部速查表
      </button>
    </div>
    {exportError && <p role="alert" className={s.caution}>无法导出文件，请逐条复制命令。</p>}
    <p className={s.summary}>{isC ? '下载源码或复制到同名文件，在 Linux 终端中编译、运行。' : lesson.summary}</p>
    {topics.length > 1 && <div className={s.topics} role="group" aria-label={isC ? 'C 语言示例' : 'Linux 操作场景'}>
      {topics.map(({ title }, index) => <button key={title} type="button"
        aria-pressed={active === index} onClick={() => select(index)}>{title}</button>)}
    </div>}
    <section key={topic.title} aria-label={topic.title}>
      {topics.length === 1 && <h4>{topic.title}</h4>}
      <p className={s.requirement}>{topic.requirement}</p>
      {example && <Source example={example} />}
      <ol>
        {steps.map(step => <li key={step.title}>
          <strong>{step.title}</strong>
          <div className={s.command}>
            <code>{step.command}</code>
            <Copy text={step.command} label="复制命令" />
          </div>
          <p>{step.hint}</p>
        </li>)}
      </ol>
      {topic.note && <p className={s.caution}>{topic.note}</p>}
    </section>
  </div>;
}

function Source({ example }: { example: CExample }) {
  const [expanded, setExpanded] = useState(false);
  const { filename, source } = example;
  return <div className={s.source}>
    <div className={s.sourceBar}>
      <strong>{filename}</strong>
      <a download={filename} href={sourceUrl(example)}>下载源码</a>
      <Copy text={source} label="复制源码" />
    </div>
    <code data-filename={filename} tabIndex={0} data-expanded={expanded}>{source}</code>
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起源码' : '展开全部源码'}
    </button>
  </div>;
}

function Copy({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('已复制');
    } catch {
      setStatus('请选中命令，按 Ctrl+C 手动复制');
    }
  };
  return <>
    <button type="button" onClick={copy} onBlur={() => setStatus('')} aria-label={label} aria-live="polite">
      {status === '已复制' ? status : label === '复制命令' ? '复制' : label}
    </button>
    <span role="status">{status && status !== '已复制' ? status : ''}</span>
  </>;
}
