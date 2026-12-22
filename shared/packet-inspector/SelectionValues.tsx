import { floatValue, integerValue, type CustomFieldType } from './workbenchModel';
import styles from './PacketWorkbench.module.scss';

const byteOrders = ['big', 'little'] as const;
export function numericType(type: CustomFieldType) {
  return type === 'uint' || type === 'int' || type === 'float32' || type === 'float64';
}

interface Props {
  bytes: number[];
  pending: boolean;
  onCopy(value: string): void;
}

/** Interpret only the selected bytes. Never pad, truncate or guess a device's unit. */
export function SelectionValues({ bytes, pending, onCopy }: Props) {
  if (pending) return <p className={styles.emptyState}>报文已更改，重新分析后查看数值。</p>;
  const length = bytes.length;
  if (!length) return <p className={styles.emptyState}>在字节视图中选中字段，查看大小端数值。</p>;
  if (length > 8) return <p className={styles.emptyState}>已选 {length} 字节。请点击字段的第一个字节，再选 1、2、4 或 8 字节。</p>;

  const rows = [
    { name: '无符号整数', type: 'UInt' + length * 8, read: (order: typeof byteOrders[number]) => integerValue(bytes, order) },
    { name: '有符号整数', type: 'Int' + length * 8, read: (order: typeof byteOrders[number]) => integerValue(bytes, order, true) },
  ];
  if (length === 4 || length === 8) {
    rows.unshift({ name: length === 4 ? '单精度' : '双精度', type: length === 4 ? 'Float' : 'Double',
      read: order => floatValue(bytes, order) });
  }
  return <table className={styles.numberTable} aria-label="选区数值对照">
    <thead><tr><th scope="col">数据类型</th><th scope="col">大端 BE</th><th scope="col">小端 LE</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.type} data-floating={row.type === 'Float' || row.type === 'Double'}>
      <th scope="row">{row.type} <small>{row.name}</small></th>
      {byteOrders.map(order => {
        const value = row.read(order);
        const label = (order === 'big' ? '大端' : '小端') + ' ' + row.type;
        return <td key={order}>
          <button type="button" aria-label={'复制' + label + ' 数值'} title={label + '：' + value + ' · 点击复制'}
            onClick={() => onCopy(value)}>{value}</button>
        </td>;
      })}
    </tr>)}</tbody>
  </table>;
}
