import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TOOL_DEFINITIONS } from './catalog';
import { linuxLessons } from './linux/model';
import { downloadLinuxGuide } from './linux/exportGuide';
import s from './Classroom.module.scss';

function BookIcon() {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14M5.5 9l3 .4m7 0 3-.4M5.5 13l3 .4m7 0 3-.4" />
  </svg>;
}

export function ClassroomButton({ onOpen }: { onOpen(): void }) {
  return <button className={s.launch} type="button" aria-haspopup="dialog" onClick={onOpen}
    title="依依课堂 · Linux 命令速查" aria-label="依依课堂">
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
  const [linux, setLinux] = useState(!children);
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

  return createPortal(<dialog ref={modal} className={linux ? s.dialog : demoClass} data-testid={testId}
    aria-labelledby={title} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className={s.heading}>
      <h2 id={title}><BookIcon />依依课堂</h2>
      <span className={s.tool}>{tool.name}</span>
      {children && <div className={s.switcher}>
        <button type="button" aria-pressed={!linux} onClick={() => setLinux(false)}>入门演示</button>
        <button type="button" aria-pressed={linux} onClick={() => {
          if (!linux) onLeaveDemo?.();
          setLinux(true);
        }}>Linux 命令</button>
      </div>}
      <button type="button" className={s.close} aria-label="关闭依依课堂" onClick={onClose}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <path d="m5 5 10 10M15 5 5 15" />
        </svg>
      </button>
    </header>
    {warning && <p role="status" className={s.caution}>{warning}</p>}
    {linux ? <LinuxGuide toolId={toolId} initialTopic={initialTopic} /> : children}
  </dialog>, document.body);
}

function LinuxGuide({ toolId, initialTopic = 0 }: GuideProps) {
  const { summary, topics } = linuxLessons[toolId];
  const [active, setActive] = useState(initialTopic);
  const topic = topics[active] ?? topics[0];
  const [exportError, setExportError] = useState(false);
  return <div className={s.guide} data-testid="linux-guide">
    <div className={s.toolbar}>
      <h3>Linux 命令速查</h3>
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
    <p className={s.summary}>{summary}</p>
    {topics.length > 1 && <div className={s.topics} role="group" aria-label="Linux 操作场景">
      {topics.map(({ title }, index) => <button key={title} type="button"
        aria-pressed={active === index} onClick={() => setActive(index)}>{title}</button>)}
    </div>}
    <section key={topic.title} aria-label={topic.title}>
      {topics.length === 1 && <h4>{topic.title}</h4>}
      <p className={s.requirement}>{topic.requirement}</p>
      <ol>
        {topic.steps.map(step => <li key={step.title}>
          <strong>{step.title}</strong>
          <Command text={step.command} />
          <p>{step.hint}</p>
        </li>)}
      </ol>
      {topic.note && <p className={s.caution}>{topic.note}</p>}
    </section>
  </div>;
}

function Command({ text }: { text: string }) {
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('已复制');
    } catch {
      setStatus('请选中命令，按 Ctrl+C 手动复制');
    }
  };
  return <div className={s.command}>
    <code>{text}</code>
    <button type="button" onClick={copy} onBlur={() => setStatus('')} aria-label="复制命令" aria-live="polite">
      {status === '已复制' ? status : '复制'}
    </button>
    <span role="status">{status && status !== '已复制' ? status : ''}</span>
  </div>;
}
