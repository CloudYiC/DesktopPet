import styles from './SerialWiring.module.scss';

type Props = {
  kind: 'generic' | 'rs232' | 'rs422' | 'rs485';
  duplex: 'half' | 'full';
};

// Arrows show the signal direction, not physical pin positions. Only the
// common PC DTE example below assigns connector-specific pin numbers.
const rs232 = [['3 TXD', '→', 'RXD'], ['2 RXD', '←', 'TXD'], ['5 GND', '—', 'GND']];
const twoWire = [['D+', '↔', 'D+'], ['D−', '↔', 'D−']];
const fourWire = [['TX+', '→', 'RX+'], ['TX−', '→', 'RX−'], ['RX+', '←', 'TX+'], ['RX−', '←', 'TX−']];

export function SerialWiring({ kind, duplex }: Props) {
  const half = kind === 'rs485' && duplex === 'half';
  const signals = kind === 'rs232' ? rs232 : half ? twoWire : fourWire;
  return <details className={styles.wiring}>
    <summary>接线与引脚</summary>
    {kind === 'generic' ? (
      <p>请先核对设备电平和转换器型号，选择对应接口查看接线示意。切换选项不能改变硬件电平。</p>
    ) : <>
      <table>
        <caption>{kind === 'rs232' ? 'RS-232 · 常见电脑 DB9 全双工'
          : half ? 'RS-485 · 两线半双工' : kind === 'rs422' ? 'RS-422 · 四线全双工' : 'RS-485 · 四线全双工'}</caption>
        <thead><tr><th>转换器</th><th>方向</th><th>设备</th></tr></thead>
        <tbody>{signals.map(([local, arrow, remote]) => <tr key={local}>
          <td>{local}</td><td>{arrow}</td><td>{remote}</td>
        </tr>)}</tbody>
      </table>
      {kind === 'rs232' ? <p>左列为常见 DTE 引脚。不要直连 TTL 串口；开启硬件流控时还需连接握手信号。</p>
        : <p>{half ? '同一时刻只允许一端发送。' : '发送线对接对端接收线对，保持极性一致。'}
          {kind === 'rs485' && '不同厂商的 A/B 标法可能相反，请核对极性。'}</p>}
    </>}
    <p className={styles.note}>针脚、信号地与接线方式以两端设备手册为准。</p>
  </details>;
}
