import { useState } from 'react';
import type { SerialDirection, SerialOptions, SerialSnapshot } from '../bridge/serialBridge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SerialWiring } from './SerialWiring';
import { validateFrameRule } from './serialFrames';
import type { ReceiveRule, SerialStream } from './serialStream';
import styles from './SerialProtocol.module.scss';

const choices = [['generic', '通用串口'], ['rs232', 'RS-232'], ['rs422', 'RS-422'], ['rs485', 'RS-485']] as const;

export function SerialInterfacePicker({ options, locked, change }: {
  options: SerialOptions; locked: boolean; change(next: SerialOptions): void;
}) {
  const [duplex, setDuplex] = useState<'half' | 'full'>('half');
  const { interfaceType, direction } = options;
  const setDirection = (next: SerialDirection) => change({
    ...options, direction: next, flowControl: next === 'auto' ? options.flowControl : 0,
  });
  return <div className={styles.picker}>
    <div role="group" aria-label="接口类型" className={styles.choices}>
      {choices.map(([kind, label]) => <button type="button" key={kind} disabled={locked}
        aria-pressed={interfaceType === kind} onClick={() => {
          if (interfaceType !== kind) { setDuplex('half'); change({ ...options, interfaceType: kind, direction: 'auto' }); }
        }}>{label}</button>)}
    </div>
    {interfaceType === 'rs485' && <div className={styles.direction}>
      <label>双工模式<select aria-label="双工模式" disabled={locked} value={duplex} onChange={e => {
        setDuplex(e.target.value === 'full' ? 'full' : 'half'); setDirection('auto');
      }}><option value="half">两线半双工</option><option value="full">四线全双工</option></select></label>
      <label>收发方向<select aria-label="收发方向" disabled={locked || duplex === 'full'} value={direction}
        onChange={e => setDirection(e.target.value as SerialDirection)}>
        <option value="auto">{duplex === 'full' ? '独立收发' : '转换器自动'}</option>
        <option value="rtsHigh">发送时 RTS 高</option><option value="rtsLow">发送时 RTS 低</option>
      </select></label>
      {direction !== 'auto' && <span>RTS 用于切换收发方向，已关闭流控。</span>}
    </div>}
    {interfaceType !== 'generic' && <SerialWiring key={interfaceType} kind={interfaceType} duplex={duplex} />}
  </div>;
}

function FrameSettings({ initial, apply, cancel }: {
  initial: ReceiveRule; apply(next: ReceiveRule): void; cancel(): void;
}) {
  const [rule, setRule] = useState(initial);
  const error = validateFrameRule(rule) || (rule.mode === 'fixed' && rule.crc && rule.size < 3
    ? '校验至少需要 1 字节数据和 2 字节 CRC。' : '');
  return <ConfirmDialog open title="接收分帧" tone="primary" confirmLabel="应用分帧" onCancel={cancel}
    confirmDisabled={!!error} error={error} onConfirm={() => apply({ ...rule, crc: rule.mode !== 'raw' && rule.crc })}>
    <div className={styles.settings}>
      <label>分帧方式<select aria-label="分帧方式" value={rule.mode}
        onChange={e => setRule({ ...rule, mode: e.target.value as ReceiveRule['mode'] })}>
        <option value="raw">原始流 · 按接收块显示</option>
        <option value="fixed">固定长度</option><option value="delimiter">按帧尾分隔</option>
      </select></label>
      {rule.mode === 'fixed' && <label>每帧字节数（含 CRC 字节，如有）<input aria-label="固定帧长" type="number" min={1} max={65536}
        value={rule.size || ''} onChange={e => setRule({ ...rule, size: Number(e.target.value) })} /></label>}
      {rule.mode === 'delimiter' && <label>帧尾 HEX<input aria-label="帧尾 HEX" value={rule.delimiter} placeholder="0D 0A"
        onChange={e => setRule({ ...rule, delimiter: e.target.value })} /></label>}
      {rule.mode !== 'raw' && <label className={styles.check}>
        <input type="checkbox" aria-label="接收 CRC-16/MODBUS 校验" checked={rule.crc}
          onChange={e => setRule({ ...rule, crc: e.target.checked })} />校验 CRC-16/MODBUS
      </label>}
      <div className={styles.help}>
        {rule.mode === 'raw' ? '一次接收不一定是一帧。已知长度或结束标记时，可按协议拆分。'
          : rule.mode === 'fixed' ? '从下一批接收的首字节开始计数。' : '每帧保留帧尾，超过 65536 字节时分段标为残帧。'}
        {rule.mode !== 'raw' && rule.crc && (rule.mode === 'fixed' ? '末两字节为 CRC，低字节在前。' : '帧尾前两字节为 CRC，低字节在前，帧尾不参与计算。')}
        <br />切换规则仅影响后续接收，未完成的数据单独标为残帧。
      </div>
    </div>
  </ConfirmDialog>;
}

export function SerialMonitor({ stream, snapshot, apply }: {
  stream: SerialStream; snapshot: SerialSnapshot | null; apply(rule: ReceiveRule): void;
}) {
  const [editing, setEditing] = useState(false);
  const [stats, setStats] = useState(false);
  const { rule, pending, crcErrors, frames, fragments } = stream;
  const mode = rule.mode === 'raw' ? '原始流' : rule.mode === 'fixed' ? '定长 ' + rule.size + ' B'
    : '帧尾 ' + rule.delimiter.replace(/\s/g, '').toUpperCase().match(/../g)?.join(' ');
  const items = [
    ['完整帧', frames], ['残帧段', fragments], ['CRC 错误', crcErrors],
    ['奇偶校验错误', snapshot?.parityErrors ?? 0], ['帧错误', snapshot?.frameErrors ?? 0],
    ['接收溢出', snapshot?.overrunErrors ?? 0], ['日志丢弃', snapshot?.droppedEvents ?? 0],
  ] as const;
  const warning = items.slice(1).some(([, value]) => value > 0);
  return <div className={styles.monitor}>
    <div className={styles.summary}>
      <button type="button" aria-label="接收分帧" title={'接收分帧 · ' + mode} onClick={() => setEditing(true)}>分帧 · {mode}{rule.crc && ' + CRC'} ▾</button>
      <span>{rule.mode !== 'raw' && (frames + ' 帧 · 待拼 ' + pending + ' B')}</span>
      <button type="button" aria-label="通信统计" aria-expanded={stats} data-warning={warning}
        onClick={() => setStats(!stats)}>{warning && '● '}通信统计 {stats ? '⌃' : '⌄'}</button>
    </div>
    {stats && <div className={styles.stats} data-testid="serial-statistics">
      {items.map(([label, value]) => <span key={label}>{label} <b>{value}</b></span>)}
      <small>本次打开以来累计，完整帧仅统计分帧模式。驱动错误按上报次数计，日志丢弃按原生记录条数计。</small>
    </div>}
    {editing && <FrameSettings initial={rule} apply={next => { apply(next); setEditing(false); }} cancel={() => setEditing(false)} />}
  </div>;
}
