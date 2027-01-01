import { useEffect, useRef, useState } from 'react';
import { executeTool } from '../bridge/hostBridge';
import { LinuxClassroom } from './Classroom';
import { ToolWorkspaceHeader } from '../../../shared/tool-workspace/ToolWorkspaceHeader';
import { ToolAsk } from '../assistant/ToolAsk';
import type { ToolDefinition } from './catalog';
import { localDateText, timestampMilliseconds, unixSecondsText } from './utilitySpecializedModel';
import styles from './UtilitySpecializedWorkspace.module.scss';

interface Props { tool: ToolDefinition; onBack(): void; }
interface Result { key: string; revision: number; value: string; milliseconds: number; }

export function UtilitySpecializedWorkspace({ tool, onBack }: Props) {
  const [input, setInput] = useState(() => String(Date.now()));
  const [operation, setOperation] = useState('milliseconds');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lifecycle = useRef(0);
  const revision = useRef(0);
  const inFlight = useRef(false);
  const copySequence = useRef(0);
  const key = JSON.stringify([tool.id, input, operation]);
  const current = result?.key === key && result.revision === revision.current ? result : null;
  const fresh = !!current && !busy;
  const stale = !!result && !current;

  useEffect(() => {
    lifecycle.current += 1;
    return () => {
      lifecycle.current += 1;
      revision.current += 1;
      copySequence.current += 1;
    };
  }, []);

  const invalidate = () => {
    revision.current += 1;
    copySequence.current += 1;
    setError('');
    setNotice('');
  };
  const editInput = (value: string) => { invalidate(); setInput(value); };
  const editOperation = (value: string) => { invalidate(); setOperation(value); };
  const clear = () => {
    invalidate();
    setResult(null);
    setInput('');
    setNotice('时间戳与结果已清空。');
  };

  const run = async () => {
    if (inFlight.current) return;
    setError('');
    setNotice('');
    let milliseconds: number;
    try {
      milliseconds = timestampMilliseconds(input, operation);
    } catch (validationError) {
      setResult(null);
      setError(validationError instanceof Error ? validationError.message : '请检查参数。');
      return;
    }
    const requestRevision = ++revision.current;
    const requestLifecycle = lifecycle.current;
    inFlight.current = true;
    setBusy(true);
    setResult(null);
    try {
      const value = await executeTool({ toolId: 'timestamp', operation, input: String(Number(input.trim())) });
      if (lifecycle.current !== requestLifecycle || revision.current !== requestRevision) return;
      if (new Date(value.trim()).getTime() !== milliseconds) {
        throw new Error('时间转换结果无效，请重试。');
      }
      setResult({ key, revision: requestRevision, value: value.trim(), milliseconds });
      setNotice('已转换为 UTC 与本机时间。');
    } catch (runError) {
      if (lifecycle.current !== requestLifecycle || revision.current !== requestRevision) return;
      setError(runError instanceof Error ? runError.message : '执行失败，请重试。');
    } finally {
      inFlight.current = false;
      if (lifecycle.current === requestLifecycle) setBusy(false);
    }
  };

  const copy = async (value: string, label: string) => {
    if (!fresh) return;
    const requestLifecycle = lifecycle.current;
    const requestRevision = revision.current;
    const sequence = ++copySequence.current;
    setNotice('');
    try {
      await navigator.clipboard.writeText(value);
      if (lifecycle.current === requestLifecycle && revision.current === requestRevision && copySequence.current === sequence) {
        setNotice(`${label}已复制。`);
      }
    } catch {
      if (lifecycle.current === requestLifecycle && revision.current === requestRevision && copySequence.current === sequence) {
        setNotice('复制失败，请检查剪贴板权限后重试。');
      }
    }
  };

  const setNow = () => editInput(String(operation === 'seconds' ? Math.floor(Date.now() / 1000) : Date.now()));
  const values = !current ? [] : [
    { label: 'UTC', hint: 'ISO 8601', value: current.value },
    { label: '本机时间', hint: Intl.DateTimeFormat().resolvedOptions().timeZone || '当前系统时区', value: localDateText(current.milliseconds) },
    { label: 'Unix 秒', hint: '保留毫秒小数', value: unixSecondsText(current.milliseconds) },
    { label: 'Unix 毫秒', hint: '整数毫秒', value: String(current.milliseconds) },
  ];
  const askSources = [
    { label: '引用时间戳', disabled: !input, getText: () => `Unix ${operation === 'seconds' ? '秒' : '毫秒'}：${input}` },
    { label: '引用转换结果', disabled: !fresh, getText: () => values.map(item => `${item.label}：${item.value}`).join('\n') },
  ];

  return (
    <section className={styles.workspace} data-testid="specialized-workspace" onKeyDown={(event) => {
      if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void run(); }
    }}>
      <ToolWorkspaceHeader title={tool.name} onBack={onBack}>
        <LinuxClassroom toolId={tool.id} />
        <ToolAsk sources={askSources} />
      </ToolWorkspaceHeader>
      <section className={styles.controls} aria-label="工具参数">
        <div className={styles.controlHeading}>
          <h3>时间戳转换</h3>
          <div className={styles.modeGroup} aria-label="时间单位">
            {[['seconds', '秒（s）'], ['milliseconds', '毫秒（ms）']].map(([value, label]) => <button type="button" key={value} aria-pressed={operation === value} onClick={() => editOperation(value)}>{label}</button>)}
          </div>
        </div>
        <div className={styles.inputRow}>
          <label className={styles.timestampInput}>
            <span>Unix 时间戳</span>
            <input type="text" inputMode="numeric" spellCheck={false} autoComplete="off"
              aria-label="Unix 时间戳" value={input} maxLength={32}
              onChange={(event) => editInput(event.target.value)} placeholder="输入完整的整数时间戳" />
          </label>
          <div className={styles.actions}>
            <button type="button" onClick={setNow}>使用当前时间</button>
            <button type="button" className={styles.primary} disabled={busy} onClick={() => void run()}>{busy ? '处理中…' : '转换时间'}<kbd>Ctrl Enter</kbd></button>
          </div>
        </div>
        <div className={styles.controlFooter}>
          <span>输入单位：{operation === 'seconds' ? '秒' : '毫秒'} · 不自动猜测单位</span>
          <button type="button" onClick={clear}>清空</button>
        </div>
      </section>

      <section className={styles.resultPanel} data-testid="specialized-result" aria-label="时间转换结果">
        <header className={styles.resultHeading}>
          <div><h3>转换结果</h3><span>{current ? '同一时刻的不同表示' : stale ? '参数已修改' : '尚未生成结果'}</span></div>
        </header>
        <div className={styles.resultScroll}>
          {error && <p className={styles.error} role="alert">{error}</p>}
          {current ? <div className={styles.timeValues}>
            {values.map((item) => <article className={styles.timeValue} key={item.label}>
              <div><strong>{item.label}</strong><small>{item.hint}</small></div>
              <code>{item.value}</code>
              <button type="button" aria-label={`复制 ${item.label}`} disabled={!fresh} onClick={() => void copy(item.value, item.label)}>复制</button>
            </article>)}
          </div> : <div className={styles.empty}>
            <i aria-hidden="true">◷</i>
            <strong>{busy ? '正在处理' : stale ? '参数已修改，请重新生成' : '将时间戳转为清晰的日期'}</strong>
            <p>{busy ? '等待本地处理完成。' : stale ? '旧结果不可复制，避免误用。' : '选择秒或毫秒，再点击“转换时间”。'}</p>
          </div>}
        </div>
        <footer className={styles.status} role="status" aria-live="polite"><span>{notice || (busy ? '处理中，可调整参数；旧请求完成后不会覆盖新参数。' : '结果区独立滚动，参数始终可见。')}</span></footer>
      </section>
    </section>
  );
}
