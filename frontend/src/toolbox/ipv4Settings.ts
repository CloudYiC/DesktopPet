import type { Ipv4Settings, NetworkAdapter } from '../bridge/networkAdapters';

// Parse four decimal octets only: neither shorthand nor ambiguous leading zeros.
function addressNumber(text: string) {
  const parts = text.split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || +part > 255)) return null;
  return parts.reduce((sum, part) => sum * 256 + Number(part), 0);
}

function unicast(text: string) {
  const ip = addressNumber(text);
  if (ip === null) return null;
  const first = ip >>> 24;
  return first && first !== 127 && first < 224 ? ip : null;
}

export function validateIpv4Settings(settings: Ipv4Settings): string {
  const { dhcp, address, mask, gateway, dnsMode, dns } = settings;
  if (!dhcp) {
    const ip = unicast(address);
    if (ip === null) return '请输入有效的 IPv4 单播地址，使用四段十进制数字，不加前导零。';
    const bits = addressNumber(mask);
    if (bits === null || bits === 0 || (~bits >>> 0) < 3 || ((~bits + 1) & ~bits) !== 0) {
      return '子网掩码须连续，支持 /1 至 /30，例如 255.255.255.0。';
    }
    const isHost = (value: number) => (value & ~bits) !== 0 && (value & ~bits) !== ~bits;
    if (!isHost(ip)) return 'IPv4 地址不能是本子网的网络地址或广播地址。';
    if (gateway) {
      const gw = unicast(gateway);
      if (gw === null || !isHost(gw) || (gw & bits) !== (ip & bits) || gw === ip) {
        return '网关须是同一子网内不同于本机的有效主机地址，也可留空。';
      }
    }
  } else if (address || mask || gateway) return '自动分配 IP 时不能同时指定静态地址、掩码或网关。';
  if (dnsMode === 'manual') {
    if (!dns.length || dns.length > 2 || unicast(dns[0]) === null) return '请输入有效的首选 DNS 服务器 IPv4 地址。';
    if (dns.length === 2 && unicast(dns[1]) === null) return '备用 DNS 须为有效的 IPv4 地址，也可留空。';
    if (dns[1] === dns[0]) return '首选和备用 DNS 不能相同。';
  } else if ((dnsMode !== 'auto' && dnsMode !== 'keep') || dns.length) return '请检查 DNS 分配方式。';
  return '';
}

export function currentSettings(adapter: NetworkAdapter): Ipv4Settings {
  const first = adapter.savedIpv4?.[0] ?? adapter.ipv4[0];
  return {
    dhcp: adapter.dhcp,
    address: adapter.dhcp ? '' : first?.address ?? '',
    mask: adapter.dhcp ? '' : first?.mask ?? '',
    gateway: adapter.dhcp ? '' : (adapter.savedGateways ?? adapter.gateways)[0] ?? '',
    dnsMode: adapter.dnsAutomatic === null ? 'keep' : adapter.dnsAutomatic ? 'auto' : 'manual',
    dns: adapter.dnsAutomatic === false ? adapter.savedDns ?? adapter.dns : [],
  };
}

export function hasIpv4Change(previous: Ipv4Settings, next: Ipv4Settings) {
  return previous.dhcp !== next.dhcp || previous.address !== next.address ||
    previous.mask !== next.mask || previous.gateway !== next.gateway ||
    (next.dnsMode !== 'keep' && (previous.dnsMode !== next.dnsMode || previous.dns.join(',') !== next.dns.join(',')));
}
