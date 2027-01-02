import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LinuxClassroom } from './Classroom';
import { ToolWorkspaceHeader } from '../../../shared/tool-workspace/ToolWorkspaceHeader';
import { ActionToast, useActionToast } from '../../../shared/tool-workspace/ActionToast';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { subscribeHost } from '../bridge/hostBridge';
import {
  clearLongScreenshot, copyLongScreenshot, saveLongScreenshot, startLongScreenshot,
} from '../bridge/longScreenshotBridge';
import type { ToolDefinition } from './catalog';
import s from './LongScreenshot.module.scss';

type Capture = NonNullable<Awaited<ReturnType<typeof startLongScreenshot>>>;
type Operation = 'start' | 'copy' | 'save' | 'clear';
type Zoom = 'width' | 'whole' | number;
const release = (id: string) => { void clearLongScreenshot(id).catch(() => undefined); };

function Icon({ name }: { name: 'select' | 'save' | 'copy' | 'shield' }) {
  const paths = {
    select: 'M3 9V4h5m8 0h5v5M3 15v5h5m5-1V11l7 4-3 .8 3 4-2 1-3-4Z',
    save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
    shield: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6ZM8.5 12l2.5 2.5 4.5-5',
  };
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

// Illustrate overlap with artwork only. No desktop pixels are read before Start.
function Diagram() {
  return <svg className={s.diagram} viewBox="0 0 342 166" aria-hidden="true">
    <rect x="4" y="19" width="177" height="127" rx="10" fill="#fff" stroke="#b7cbdc" strokeWidth="1.5" />
    <path d="M4 41h177" stroke="#dbe5ec" />
    {[17, 26, 35].map(x => <circle key={x} cx={x} cy="30" r="2.3" fill="#aec0d2" />)}
    <path d="M20 58h20m-20 13h13m-13 13h16m-16 13h10" stroke="#dbe5ec" strokeWidth="5" strokeLinecap="round" />
    <rect x="51" y="48" width="102" height="87" rx="4" fill="#e3f5f1" stroke="#14847f" strokeDasharray="4 3" />
    {([[61, 56, '#76c4b8'], [61, 81, '#8cb7e8'], [61, 106, '#c0afe7'],
      [243, 23, '#76c4b8'], [243, 48, '#8cb7e8'], [243, 73, '#c0afe7'], [243, 98, '#edc076'], [243, 123, '#76c4b8'],
    ] as const).map(([x, y, color], index) => <g key={index} transform={`translate(${x} ${y})`}>
      {index === 3 && <rect x="-10" y="-12" width="102" height="144" rx="8" fill="white" stroke="#8ac9c0" strokeWidth="1.5" />}
      <rect width="20" height="18" rx="4" fill={color} />
      <path d="M29 5h50m-50 8h34" stroke="#cad9e4" strokeWidth="4" strokeLinecap="round" />
    </g>)}
    <g fill="none" stroke="#168b85" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M56 48h-5v5m97-5h5v5M51 130v5h5m97-5v5h-5" />
      <path d="M194 83h24l-6-6m6 6-6 6" />
    </g>
    <rect x="145" y="67" width="30" height="46" rx="15" fill="#fff" stroke="#14847f" strokeWidth="1.8" />
    <path d="M160 74v10m-4 14 4 4 4-4" fill="none" stroke="#14847f" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

const levels = [0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];

function Preview({ capture }: { capture: Capture }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<Zoom>('width');
  const [imageError, setImageError] = useState(false);
  const anchor = useRef({ x: .5, y: 0 });
  useLayoutEffect(() => {
    const panel = viewport.current!;
    const observer = new ResizeObserver(() => setSize({ width: panel.clientWidth, height: panel.clientHeight }));
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const fitWidth = (size.width - 24) / capture.width;
  const scale = Math.max(0, typeof zoom === 'number' ? zoom : zoom === 'width' ? fitWidth
    : Math.min(fitWidth, (size.height - 24) / capture.height));
  // Preserve reading progress across fit modes, window sizes and manual zoom.
  // An overview has no scroll range, so it must not overwrite this position.
  const rememberPosition = () => {
    const panel = viewport.current!;
    const dx = panel.scrollWidth - panel.clientWidth, dy = panel.scrollHeight - panel.clientHeight;
    if (dx > 0) anchor.current.x = panel.scrollLeft / dx;
    if (dy > 0) anchor.current.y = panel.scrollTop / dy;
  };
  useLayoutEffect(() => {
    const panel = viewport.current!;
    panel.scrollLeft = anchor.current.x * (panel.scrollWidth - panel.clientWidth);
    panel.scrollTop = anchor.current.y * (panel.scrollHeight - panel.clientHeight);
  }, [scale, size]);
  const smaller = levels.filter(level => level < scale - 0.001).pop();
  const larger = levels.find(level => level > scale + 0.001);
  return <section className={s.preview} aria-label="截图预览">
    <div className={s.previewHead}>
      <div className={s.meta}><strong>{capture.width} × {capture.height} px</strong>
        <span>{capture.frames > 1 ? `${capture.frames} 段拼接` : '单屏截图'}</span>
      </div>
      <div className={s.zoom} role="group" aria-label="预览缩放">
        <button type="button" aria-pressed={zoom === 'whole'} onClick={() => setZoom('whole')}>整图</button>
        <button type="button" aria-pressed={zoom === 'width'} onClick={() => setZoom('width')}>适应宽度</button>
        <button type="button" aria-label="缩小预览" disabled={!smaller} onClick={() => smaller && setZoom(smaller)}>−</button>
        <span title="按原图尺寸计算预览比例">{Number((scale * 100).toFixed(1))}%</span>
        <button type="button" aria-label="放大预览" disabled={!larger} onClick={() => larger && setZoom(larger)}>＋</button>
      </div>
    </div>
    <div className={s.viewport} ref={viewport} onScroll={rememberPosition} tabIndex={0} role="region" aria-label="长图滚动预览">
      {imageError ? <p role="alert">无法加载预览，仍可尝试复制或另存原图。</p> :
        <img src={capture.preview} alt="长截图预览" draggable={false} onError={() => setImageError(true)}
          style={{ width: Math.max(1, Math.floor(capture.width * scale)), height: Math.max(1, Math.floor(capture.height * scale)) }} />}
    </div>
    <footer>预览可能经过缩小，复制和保存均使用原图。离开工具后将清除预览。</footer>
  </section>;
}

export function LongScreenshot({ tool, onBack }: { tool: ToolDefinition; onBack(): void }) {
  const [capture, setCapture] = useState<Capture | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const { toast, notify, dismiss } = useActionToast();
  const generation = useRef(0), locked = useRef(false);
  const currentId = useRef('');
  const supported = Boolean(window.chrome?.webview);
  useEffect(() => {
    const unsubscribe = subscribeHost(message => {
      if (message.type !== 'screenshot.released') return;
      // Closing the dashboard releases the native image even if the WebView
      // stays mounted. Do not echo a clear request for that discarded image.
      ++generation.current;
      currentId.current = ''; locked.current = false;
      setCapture(null); setConfirm(false); setError(''); setBusy(null); dismiss();
    });
    return () => {
      unsubscribe();
      ++generation.current;
      if (currentId.current) release(currentId.current);
    };
  }, [dismiss]);

  const run = async (operation: Operation) => {
    if (!supported || locked.current) return;
    const token = generation.current;
    const active = () => token === generation.current;
    locked.current = true;
    setBusy(operation); setError(''); dismiss();
    try {
      if (operation === 'start') {
        const next = await startLongScreenshot();
        // A late native result must not outlive the workspace or replace a newer capture.
        if (!active()) { if (next) release(next.id); return; }
        if (!next) { notify(capture ? '已取消截取，原图已保留。' : '已取消截取。'); return; }
        currentId.current = next.id;
        setCapture(next);
      } else if (capture) {
        if (operation === 'save') {
          const saved = await saveLongScreenshot(capture.id);
          if (active() && saved) notify('已保存 PNG 原图。');
        } else if (operation === 'copy') {
          await copyLongScreenshot(capture.id);
          if (active()) notify('原图已复制到剪贴板。');
        } else {
          await clearLongScreenshot(capture.id);
          if (active()) { currentId.current = ''; setCapture(null); }
        }
      }
    } catch (reason) {
      if (active()) setError(reason instanceof Error ? reason.message : '本次操作失败，请重试。');
    } finally {
      if (active()) { locked.current = false; setBusy(null); }
    }
  };

  const start = <button type="button" disabled={!!busy || !supported} className={capture ? undefined : s.primary}
    onClick={() => void run('start')}><Icon name="select" />{busy === 'start' ? '正在截取…' : capture ? '重新框选' : '开始长截图'}</button>;
  const issue = error && <p role="alert" className={s.error}>{error}</p>;
  return <section className={s.workspace} data-testid="long-screenshot-workspace">
    <ToolWorkspaceHeader title={tool.name} onBack={onBack}>
      <LinuxClassroom toolId={tool.id} />
      <span className={s.private}><Icon name="shield" />本机处理</span>
    </ToolWorkspaceHeader>
    {capture ? <>
      <div className={s.actions}>
        {start}
        <button type="button" className={s.clear} disabled={!!busy} onClick={() => setConfirm(true)}>清除</button>
        <button type="button" disabled={!!busy} onClick={() => void run('copy')}><Icon name="copy" />{busy === 'copy' ? '复制中…' : '复制图片'}</button>
        <button type="button" disabled={!!busy} className={s.primary} onClick={() => void run('save')}><Icon name="save" />{busy === 'save' ? '保存中…' : '另存 PNG'}</button>
      </div>
      {issue}
      {capture.notice && <p role="status" className={s.notice}>{capture.notice}</p>}
      <Preview key={capture.id} capture={capture} />
    </> : <div className={s.guide}>
      <Diagram />
      <h3>滚动页面，拼成一张长图</h3>
      <p>先把要截取的窗口放在云依助手后面，开始后助手会自动隐藏。</p>
      {start}
      {!supported && <p className={s.notice}>请在 Windows 桌面客户端中使用长截图。</p>}
      {issue}
      <ol className={s.steps}>
        <li><strong>拖动框选</strong><p>只框正文，避开固定标题和侧栏。按 <kbd>Enter</kbd> 完成，<kbd>Esc</kbd> 取消。不滚动也能截单屏。</p></li>
        <li><strong>连续向下滚动</strong><p>留意控制条上的段数和高度，别拖动滚动条跳过整屏。提示「未接上」时，向上回滚到画面重叠处。</p></li>
        <li><strong>按需暂停或撤销</strong><p>撤销最近一段会自动暂停，回滚到画面重叠处再点「继续」。暂停时点「完成」只保留已拼接的部分。</p></li>
      </ol>
    </div>}
    <ConfirmDialog open={confirm} title="清除当前截图？" confirmLabel="清除截图"
      onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void run('clear'); }}>
      当前截图将从内存中移除，不会删除已经保存的文件。
    </ConfirmDialog>
    <ActionToast toast={toast} onDismiss={dismiss} />
  </section>;
}
