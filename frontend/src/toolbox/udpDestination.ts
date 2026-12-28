import type { NetworkInterface } from '../types';
import { hostValue, isMulticastHost, validIPv4 } from './packetSenderModel';

export interface UdpDestination {
  kind: 'unicast' | 'multicast' | 'limited-broadcast' | 'subnet-broadcast' | 'hostname' | 'invalid';
  isBroadcast: boolean;
  /** A nonempty message blocks sending, even if the destination kind is known. */
  error: string;
  matchingAdapters: NetworkInterface[];
}

function addressNumber(ip: string): number {
  return ip.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

function broadcastSource(adapter: NetworkInterface): boolean {
  const first = Number(adapter.address.split('.')[0]);
  return !adapter.loopback && first > 0 && first !== 127 && first < 224 && validIPv4(adapter.address);
}

/** A .255 suffix alone is not evidence of broadcast. Never assume a default /24. */
export function subnetBroadcast(adapter: NetworkInterface): string {
  if (!broadcastSource(adapter)) return '';
  const { prefixLength, mask } = adapter;
  if (mask && !validIPv4(mask)) return '';
  const maskBits = mask ? addressNumber(mask) : undefined;
  const prefix = prefixLength ?? (maskBits === undefined ? 0 : Math.clz32(~maskBits));
  // /31 point-to-point links and /32 host routes don't have a subnet broadcast.
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 30) return '';
  const hostBits = 0xffffffff >>> prefix;
  if (maskBits !== undefined && maskBits !== (~hostBits >>> 0)) return '';
  const broadcast = addressNumber(adapter.address) | hostBits;
  return [24, 16, 8, 0].map(shift => (broadcast >>> shift) & 255).join('.');
}

export function classifyUdpDestination(host: string, localAddress: string, adapters: NetworkInterface[]): UdpDestination {
  const simple = (kind: UdpDestination['kind'], error = ''): UdpDestination =>
    ({ kind, error, isBroadcast: false, matchingAdapters: [] });
  let target: string;
  try {
    target = hostValue(host);
  } catch (error) {
    return simple('invalid', error instanceof Error ? error.message : '请输入有效的 IPv4 地址或域名。');
  }
  if (!validIPv4(target)) return simple('hostname');
  if (target === '0.0.0.0') return simple('invalid', '0.0.0.0 用于本地监听，请填写实际目标地址。');
  if (isMulticastHost(target)) return simple('multicast');

  const limited = target === '255.255.255.255';
  // Inspect every NIC first: choosing the wrong NIC must not downgrade a known
  // directed broadcast to unicast, even when the two prefixes overlap.
  const matchingAdapters = limited ? adapters.filter(broadcastSource)
    : adapters.filter(adapter => subnetBroadcast(adapter) === target);
  if (!limited && !matchingAdapters.length) return simple('unicast');
  const selected = matchingAdapters.some(adapter => adapter.address === localAddress.trim());
  const ambiguous = new Set(adapters.filter(adapter => !adapter.loopback && adapter.address === localAddress.trim())
    .map(adapter => adapter.index)).size > 1;
  return {
    kind: limited ? 'limited-broadcast' : 'subnet-broadcast',
    isBroadcast: true,
    matchingAdapters,
    error: ambiguous ? '多张网卡使用相同 IPv4，无法确定广播来源。' : selected ? '' : limited
      ? '发送有限广播前，请手动选择非回环网卡。'
      : '发送子网广播前，请手动选择与目标广播地址匹配的网卡。',
  };
}
