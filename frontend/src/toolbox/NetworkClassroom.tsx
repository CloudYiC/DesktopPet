import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './NetworkClassroom.module.scss';

type Direction = 'idle' | 'out' | 'back';
type Step = [string, string, Direction, string];
type Lesson = { label: string; target: string; steps: Step[] };

const lessons = {
  'tcp-client': {
    label: 'TCP 客户端', target: '192.168.1.20:9000',
    steps: [
      ['先确认设备在监听', '设备提供 TCP 服务时，把它的 IP 和监听端口填到远端地址和端口。本地端口填 0，由系统分配，本例为 53000。', 'idle', '等待连接'],
      ['本机主动连接设备', '点击「连接服务」。本机是发起连接的客户端，设备是等待连接的服务端。', 'out', '请求连接'],
      ['连接建立，向设备查询', '连接建立后，任意一端都能先发数据。本例由本机向设备发送一条状态查询。', 'out', '查询状态'],
      ['设备通过同一连接返回数据', '设备将状态发回本机，不需要另建连接。调试时要按设备规定的报文格式发送，连接成功不代表设备一定会回复。', 'back', '返回状态'],
    ],
  },
  'tcp-server': {
    label: 'TCP 服务端', target: '192.168.1.10:9000',
    steps: [
      ['让本机等待设备连接', '设备需要主动上报时，把本机设为服务端。本地端口填 9000，点击「开始监听」，再把本机 IP 和端口配置到设备上。', 'idle', '本机监听'],
      ['设备主动连接本机', '设备是客户端。连接建立后，它会出现在已连接客户端列表里。仅开始监听，不代表设备已连接。', 'back', '请求连接'],
      ['设备上报数据', '设备通过刚建立的连接上报测量值，本机在收发记录里查看。服务端可以同时接入多个客户端。', 'back', '上报温度'],
      ['本机也可以发数据', '选中已连接的设备，本机就能通过同一连接下发指令。客户端和服务端的区别在于谁发起连接，不在于谁能发数据。', 'out', '下发指令'],
    ],
  },
  unicast: {
    label: 'UDP 单播', target: '192.168.1.20:9000',
    steps: [
      ['指定一台设备', 'UDP 不需要先建立连接。填设备 A 的 IP 和目标端口 9000。要在本机固定端口接收，可先绑定本地端口，本例为 53000。', 'idle', '准备发送'],
      ['只发给设备 A', '目标 IP 指向设备 A。即使 B、C 也在监听 9000，本次单播也不发给它们。发送成功只表示本机已提交数据。', 'out', '发送查询'],
      ['设备可向本机回发', '如果设备按协议回复，它可以把数据发回本机的来源地址 192.168.1.10 和端口 53000。这里用同一页处理收发，不必切换客户端或服务端。', 'back', '设备回复'],
    ],
  },
  multicast: {
    label: 'UDP 组播', target: '224.20.20.20:24576',
    steps: [
      ['把目标设为组地址', 'IPv4 首段为 224–239 的是组播地址。本机只发送时不用加组；要接收此例的数据，需在对应网卡加入 224.20.20.20 组，并绑定本地端口 24576。', 'idle', '准备加组'],
      ['向组内设备发送', '本机只向组地址发一份数据。试着让设备 B 加入或退出，观察接收范围的变化。', 'out', '发送组播'],
      ['检查组地址、网卡和端口', '即使加了组，端口不匹配也不能接收这份数据。实际调试还要确认网络允许组播，不能仅凭本机的发送记录判定对端已收到。', 'out', '组内分发'],
    ],
  },
  broadcast: {
    label: 'UDP 广播', target: '192.168.1.255:9000',
    steps: [
      ['根据掩码判断广播地址', '本例网段为 192.168.1.0/24，掩码是 255.255.255.0，广播地址才是 192.168.1.255。不能只看 IP 是否以 .255 结尾。', 'idle', '准备发送'],
      ['发给同一广播域内的设备', '不需要加入组播组。广播可到达同一广播域内多台设备，应用还要监听目标端口 9000，且防火墙允许接收。', 'out', '发送广播'],
      ['广播不保证全部收到', '255.255.255.255 是本地受限广播，路由器不会转发。普通设备 IP 通常是单播，并非所有非组播地址都是广播。', 'out', '本地分发'],
    ],
  },
} satisfies Record<string, Lesson>;

type Mode = keyof typeof lessons;
type Props = { initialMode?: Mode | 'udp'; repeating?: boolean; onClose(): void };

function Diagram({ mode, step, joined, paused }: { mode: Mode; step: number; joined: boolean; paused: boolean }) {
  const lesson = lessons[mode];
  const [, , direction, action] = lesson.steps[step];
  const server = mode === 'tcp-server';
  const tcp = server || mode === 'tcp-client';
  const reverse = direction === 'back';
  const peerIds = tcp ? ['A'] : ['A', 'B', 'C'];
  const addressed = (id: string) => id === 'A' || mode === 'broadcast' ||
    (mode === 'multicast' && (id !== 'B' || joined));
  const peerState = (id: string) => {
    if (tcp) return step > 1 ? '已连接' : step === 1 ? '连接中' : server ? '未连接' : '监听中';
    if (mode === 'multicast') return addressed(id) ? '已加组' : '未加组';
    if (!addressed(id)) return '非目标';
    return reverse ? '发送方' : step ? '接收方' : '监听中';
  };
  const localRole = tcp ? (server ? '服务端' : '客户端') : reverse ? '接收方' : '发送方';
  return <section className={styles.diagram} aria-label="模拟通信示意图" data-direction={direction}>
    <div className={styles.caption}>
      <span>{tcp ? '服务地址' : '目标地址'}</span><code>{!tcp && reverse ? '192.168.1.10:53000' : lesson.target}</code>
      <strong>{action}</strong>
    </div>
    <div className={styles.nodes}>
      <div className={styles.local}>
        <svg width="30" height="26" viewBox="0 0 30 26" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="2" y="2" width="26" height="17" rx="3"/><path d="M15 19v5M8 24h14M7 8l3 2.5-3 2.5m6 0h6" />
        </svg>
        <strong>本机 · {localRole}</strong>
        <code>192.168.1.10:{server ? 9000 : 53000}</code>
        {tcp && <span>{step > 1 ? '已连接' : step === 1 ? '连接中' : server ? '监听中' : '未连接'}</span>}
      </div>
      <svg key={step} className={styles.links} data-paused={paused} viewBox="0 0 200 210" preserveAspectRatio="none" aria-hidden="true">
        {peerIds.map((id, i) => {
          const y = tcp ? 105 : i * 70 + 35;
          const active = addressed(id) && direction !== 'idle';
          const path = reverse ? 'M200 ' + y + ' C100 ' + y + ' 100 105 0 105'
            : 'M0 105 C100 105 100 ' + y + ' 200 ' + y;
          return <g key={id} data-active={active}>
            <path d={path} />
            {active && <>
              <path className={styles.pulse} d={path} />
              <path className={styles.arrow} d={reverse ? 'M13 98L1 105 13 112' : 'M187 ' + (y - 7) + 'l12 7-12 7'} />
            </>}
          </g>;
        })}
      </svg>
      <div className={styles.peers}>
        {peerIds.map((id, i) => <div key={id} className={styles.peer} data-active={addressed(id)} data-peer={id}>
          <div><strong>{tcp ? '设备 · ' + (server ? '客户端' : '服务端') : '设备 ' + id}</strong><span>{peerState(id)}</span></div>
          <code>192.168.1.{20 + i}:{server ? 53000 : mode === 'multicast' ? 24576 : 9000}</code>
        </div>)}
      </div>
    </div>
  </section>;
}

// Illustration only. The lesson never receives a draft, socket, or bridge command.
export function NetworkClassroom({ initialMode = 'tcp-client', repeating, onClose }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [mode, setMode] = useState<Mode>(initialMode === 'udp' ? 'unicast' : initialMode);
  const [step, setStep] = useState(0);
  const [playback, setPlayback] = useState<'manual' | 'playing' | 'paused'>('manual');
  const playing = playback === 'playing';
  const [joined, setJoined] = useState(false);
  const { steps } = lessons[mode];
  const last = step === steps.length - 1;
  const [headline, description] = steps[step];
  const jump = (index: number) => { setPlayback('manual'); setStep(index); };
  useLayoutEffect(() => {
    const dialog = modal.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setStep(step + 1);
      if (step + 2 === steps.length) setPlayback('manual');
    }, 4800);
    return () => window.clearTimeout(timer);
  }, [playing, step, steps]);

  return createPortal(<dialog ref={modal} className={styles.dialog} data-testid="network-classroom"
    aria-labelledby={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className={styles.header}>
      <h2 id={title}>依依课堂</h2><span>网络通信入门 · 离线演示</span>
      <button type="button" aria-label="关闭依依课堂" onClick={onClose}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
      </button>
    </header>
    {repeating && <p role="status" className={styles.caution}>实际网络仍在重复发送。如需停止，请关闭课堂后停止发送。</p>}
    <div className={styles.content}>
      <nav aria-label="通信方式">
        {(Object.keys(lessons) as Mode[]).map(key => <button type="button" key={key} aria-pressed={key === mode}
          onClick={() => { setMode(key); jump(0); setJoined(false); }}>{lessons[key].label}</button>)}
      </nav>
      <Diagram mode={mode} step={step} joined={joined} paused={playback === 'paused'} />
      <div className={styles.explanation} aria-live="polite" aria-atomic="true">
        <div className={styles.heading}>
          <span>{step + 1} / {steps.length}</span>
          <h3>{headline}</h3>
          {mode === 'multicast' && <button type="button" onClick={() => {
            jump(Math.max(step, 1)); setJoined(!joined);
          }}>{joined ? '让设备 B 退组' : '让设备 B 加组'}</button>}
        </div>
        <p>{description}</p>
      </div>
    </div>
    <footer className={styles.controls}>
      <span>离线演示，不会实际发包</span>
      <button type="button" disabled={!step} onClick={() => jump(step - 1)}>上一步</button>
      <button type="button" className={styles.primary} onClick={() => {
        if (last) setStep(0);
        setPlayback(playing ? 'paused' : 'playing');
      }}>{playing ? '暂停演示' : last ? '重新播放' : '播放演示'}</button>
      <button type="button" disabled={last} onClick={() => jump(step + 1)}>下一步</button>
    </footer>
  </dialog>, document.body);
}
