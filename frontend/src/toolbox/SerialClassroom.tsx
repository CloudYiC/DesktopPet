import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { openSerialLessonVideo } from '../bridge/hostBridge';
import { serialPayload } from '../bridge/serialBridge';
import styles from './SerialClassroom.module.scss';

const sections = [
  ['互动演示', '对比发送结果'],
  ['视频讲解', '中文讲解 · 01:34'],
  ['随堂练习', '检查你的理解'],
] as const;
const chapters = [
  [0, '认识发送模式'], [12.52, '文本编码'], [31.84, '十六进制'],
  [48.36, '发送与显示'], [63.01, '对照练习'],
] as const;
type Mode = 'text' | 'hex';

function BookIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14M5.5 9l3 .4m7 0 3-.4M5.5 13l3 .4m7 0 3-.4" />
  </svg>;
}

function PlayIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path fill="currentColor" d="M4 2.8Q4 1.6 5.2 2.3l8 5q1.1.7 0 1.4l-8 5Q4 14.4 4 13.2Z" />
  </svg>;
}

// Keep lesson state outside the 150 ms device polling render path. This component
// has no port handle, editor value, or callback capable of transmitting data.
export const SerialClassroom = memo(function SerialClassroom({ repeating }: { repeating: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={styles.launch} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <BookIcon />依依课堂
    </button>
    {open && <ClassroomDialog repeating={repeating} close={() => setOpen(false)} />}
  </>;
});

function ClassroomDialog({ repeating, close }: { repeating: boolean; close(): void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const title = useId();
  const [section, setSection] = useState(0);
  const [sample, setSample] = useState('41');
  const [mode, setMode] = useState<Mode>('text');
  const [answer, setAnswer] = useState<Mode>();
  const [file, setFile] = useState<File>();
  const position = useRef(0);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => { if (content.current) content.current.scrollTop = 0; }, [section]);
  return createPortal(<dialog className={styles.dialog} data-testid="serial-classroom" ref={modal}
    aria-labelledby={title} onCancel={e => { e.preventDefault(); close(); }}>
    <header className={styles.header}>
      <span className={styles.brand}><BookIcon /></span>
      <h2 id={title}>依依课堂</h2><span className={styles.subtitle}>串口调试入门</span>
      <button type="button" aria-label="关闭依依课堂" onClick={close}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
      </button>
    </header>
    {repeating && <div role="status" className={styles.caution}>真实串口仍在循环发送。如需停止，请关闭课堂后取消「循环发送」。</div>}
    <div className={styles.body}>
      <nav className={styles.nav} aria-label="课程目录">
        <div className={styles.course}><span>第 01 课</span><strong>文本与 HEX</strong></div>
        {sections.map(([name, detail], i) => <button key={name} type="button"
          aria-current={i === section ? 'step' : undefined} onClick={() => setSection(i)}>
          <span className={styles.index}>0{i + 1}</span><span>{name}<small>{detail}</small></span>
        </button>)}
        <div className={styles.offline}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 2 4 5v6q0 6 8 11 8-5 8-11V5Z"/><path d="m8 11 3 3 5-5"/></svg>
          练习不连接真实设备
        </div>
      </nav>
      <div ref={content} className={styles.content}>
        {section === 0 && <Simulation sample={sample} setSample={setSample} mode={mode} setMode={setMode} watch={() => setSection(1)} />}
        {section === 1 && <LessonVideo file={file} select={choice => { position.current = 0; setFile(choice); }} position={position} />}
        {section === 2 && <Exercise answer={answer} setAnswer={setAnswer} review={() => {
          setSample('48 69'); setMode(answer ?? 'hex'); setSection(0);
        }} close={close} />}
      </div>
    </div>
  </dialog>, document.body);
}

function Device({ receiver, value }: { receiver?: boolean; value: string }) {
  return <div className={styles.device}>
    <svg viewBox="0 0 148 104" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      {receiver ? <>
        <rect x="8" y="7" width="132" height="90" rx="10" fill="#e2ecf3"/>
        <rect x="16" y="16" width="116" height="53" rx="5" fill="#203448" />
        <path d="M23 80h38m-38 6h38" strokeWidth="2.4" strokeLinecap="round"/>
        <circle cx="102" cy="83" r="4" fill="#169687" stroke="none"/>
        <circle cx="121" cy="83" r="6" fill="#fff"/>
      </> : <>
        <rect x="11" y="7" width="126" height="84" rx="7" fill="#e1ecef"/>
        <rect x="17" y="13" width="114" height="70" rx="3" fill="#fff"/>
        <circle cx="25" cy="21" r="2.4" fill="#119889" stroke="none"/>
        <path d="M31 21h20M17 29h114" stroke="#c6d7e0"/>
        <path d="M3 91h142l-6 6H9Z" fill="#c8dbe5" strokeLinejoin="round"/>
        <path d="M61 91h26" strokeWidth="3"/>
      </>}
    </svg>
    <code className={receiver ? styles.received : styles.entered} data-testid={receiver ? 'lesson-ascii' : undefined}>{value}</code>
    <span>{receiver ? '设备按 ASCII 显示' : '电脑输入'}</span>
  </div>;
}

function Simulation({ sample, setSample, mode, setMode, watch }: {
  sample: string; setSample(value: string): void; mode: Mode; setMode(value: Mode): void; watch(): void;
}) {
  const [step, setStep] = useState<number | null>(null);
  const { hex, count } = serialPayload(sample, mode, 'none');
  const bytes = hex.toUpperCase().match(/../g)!;
  const ascii = bytes.map(byte => String.fromCharCode(parseInt(byte, 16))).join('');
  const playing = step !== null;
  const text = mode === 'text';
  useEffect(() => {
    if (step === null) return;
    const timer = window.setTimeout(() => setStep(step + 1 < count ? step + 1 : null), count > 2 ? 760 : 1350);
    return () => window.clearTimeout(timer);
  }, [step, count]);
  return <>
    <h3>同样输入 {sample}，设备收到的一样吗？</h3>
    <div className={styles.controls}>
      <div role="group" aria-label="模拟发送方式" className={styles.switcher}>
        {(['text', 'hex'] as const).map(item => <button key={item} type="button" aria-pressed={mode === item}
          onClick={() => { setStep(null); setMode(item); }}>{item === 'text' ? '文本' : 'HEX'}</button>)}
      </div>
      <label>示例输入<select value={sample} aria-label="示例输入" onChange={event => { setStep(null); setSample(event.target.value); }}>
        <option>41</option><option>48 69</option><option>30</option>
      </select></label>
    </div>
    <div className={styles.scene}>
      <Device value={sample} />
      <div className={styles.stream}>
        <span>发送字节（HEX）</span>
        <code data-testid="lesson-bytes">{bytes.map((byte, i) => <span key={i} data-active={step === i}>{i ? ' ' : ''}{byte}</span>)}</code>
        <div className={styles.wire}>{playing && <i key={step} style={{ animationDuration: count > 2 ? '700ms' : '1250ms' }} />}</div>
        <strong>{count} 字节</strong>
      </div>
      <Device receiver value={playing ? ascii.slice(0, step) || '…' : ascii} />
    </div>
    <div className={styles.caption} aria-live="polite">
      {playing ? <>第 {step + 1} 个字节：<b>{bytes[step]}</b>，对应{ascii[step] === ' ' ? '一个空格' : '字符「' + ascii[step] + '」'}。</> :
        text ? <><b>文本模式</b>把「{sample}」当作 {count} 个字符{sample.includes(' ') ? '，连中间的空格也占一个字节（20）' : '，每个字符在这里占一个字节'}。设备按 ASCII 显示为「{ascii}」。</>
          : <><b>HEX 模式</b>把每两位十六进制数当作一个字节{sample.includes(' ') ? '，空格只用来分隔' : ''}。设备按 ASCII 显示为「{ascii}」。</>}
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={() => setStep(playing ? null : 0)}>
        {!playing && <PlayIcon />}{playing ? '停止演示' : '播放演示'}
      </button>
      <span>不加行尾 · 不追加 CRC</span>
      <button type="button" className={styles.next} onClick={watch}>看视频讲解 →</button>
    </div>
  </>;
}

function LessonVideo({ file, select, position }: {
  file?: File; select(file?: File): void; position: { current: number };
}) {
  const player = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [chapter, setChapter] = useState(0);
  useEffect(() => {
    const el = player.current!;
    const url = file ? URL.createObjectURL(file) : './lessons/serial-text-hex.mp4';
    setChapter(0);
    el.src = url;
    return () => {
      el.pause();
      el.removeAttribute('src');
      el.load();
      if (file) URL.revokeObjectURL(url);
    };
  }, [file]);
  const openOnline = async () => {
    setOpening(true); setError('');
    player.current?.pause();
    try { await openSerialLessonVideo(); }
    catch (e) { setError(e instanceof Error ? e.message : '未能打开在线课程。'); }
    finally { setOpening(false); }
  };
  const seek = (seconds: number) => {
    const el = player.current!;
    setError('');
    el.currentTime = seconds;
    void el.play().catch(reason => {
      if (player.current === el && reason?.name !== 'AbortError') setError('无法自动播放，请点击播放器中的播放按钮。');
    });
  };
  return <>
    <div className={styles.videoTitle}>
      <h3>{file ? file.name : '文本与 HEX · 中文讲解'}</h3>
      {file ? <button type="button" onClick={() => { setError(''); select(); }}>返回内置视频</button> : <span>离线可看</span>}
    </div>
    <video ref={player} controls playsInline preload="metadata" aria-label={file ? '本地视频' : '串口首课 · 文本与 HEX'}
      onLoadedMetadata={e => { if (position.current > 0) e.currentTarget.currentTime = position.current; }}
      onTimeUpdate={e => {
        if (!e.currentTarget.hasAttribute('src')) return;
        const time = e.currentTarget.currentTime;
        position.current = time;
        if (!file) setChapter(Math.max(0, chapters.filter(([start]) => time >= start).length - 1));
      }}
      onError={() => setError(file ? '无法播放此文件，请换用 H.264 / AAC 编码的 MP4。' : '未能播放内置课程，请检查安装文件和系统媒体组件。')} />
    {!file && <div className={styles.chapters} aria-label="视频章节">
      {chapters.map(([start, name], i) => <button type="button" key={name} aria-current={chapter === i ? 'time' : undefined}
        onClick={() => seek(start)}>{name}</button>)}
    </div>}
    <div className={styles.sources}>
      <input ref={picker} type="file" accept=".mp4,video/mp4" hidden aria-label="选择本地 MP4"
        onChange={e => {
          const next = e.target.files?.[0];
          e.target.value = '';
          if (!next) return;
          if (!/\.mp4$/i.test(next.name) || !next.size) { setError('请选择非空的 MP4 视频文件。'); return; }
          setError(''); select(next);
        }} />
      <button type="button" onClick={() => picker.current?.click()}>打开本地 MP4</button>
      <button type="button" onClick={() => void openOnline()} disabled={opening} aria-label="在线课程">在线课程 ↗</button>
      <span>在线课程：江协科技《USART 串口协议》· 浏览器打开</span>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </>;
}

function Exercise({ answer, setAnswer, review, close }: {
  answer?: Mode; setAnswer(answer: Mode): void; review(): void; close(): void;
}) {
  return <>
    <h3>手册要求发送两个字节，该怎么选？</h3>
    <div className={styles.question}>
      <span>手册给出的原始字节</span><code>48 69</code>
      <p>发送框中输入了「48 69」，中间有一个空格。不加行尾，不追加 CRC。</p>
    </div>
    <div className={styles.choices}>
      {(['text', 'hex'] as const).map((choice, i) =>
        <button key={choice} type="button" aria-pressed={answer === choice} onClick={() => setAnswer(choice)}>
          <span aria-hidden="true">{i ? 'B' : 'A'}</span>{i ? 'HEX 模式' : '文本模式'}
        </button>)}
    </div>
    <div className={styles.result} role="status" data-answer={answer}>
      {answer === 'hex' ? <><b>答对了！</b>空格是分隔符，发出的是 48 和 69 两个字节。按 ASCII 显示为「Hi」。</> :
        answer === 'text' ? <><b>再想一想。</b>文本模式会把空格也编码，实际发出 34 38 20 36 39，共 5 个字节。</> : '选择一种发送方式，看看实际发出的字节。'}
    </div>
    <div className={styles.actions}>
      <button type="button" onClick={review}>回到演示验证</button>
      <button type="button" className={styles.primary} onClick={close}>返回串口助手</button>
    </div>
  </>;
}
