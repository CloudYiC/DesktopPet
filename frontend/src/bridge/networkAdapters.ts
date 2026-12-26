import { requestNativePayload } from './hostBridge';

export interface Ipv4Address { address: string; mask: string; prefix: number }
export interface NetworkAdapter {
  id: string; index: number; name: string; description: string; type: string;
  virtual: boolean; connected: boolean; mac: string; dhcp: boolean;
  ipv4: Ipv4Address[]; gateways: string[]; dns: string[];
  savedIpv4?: Ipv4Address[]; savedGateways?: string[]; savedDns?: string[];
  dnsAutomatic: boolean | null; editable: boolean; readOnlyReason: string;
}
export interface Ipv4Settings {
  dhcp: boolean; address: string; mask: string; gateway: string;
  dnsMode: 'keep' | 'auto' | 'manual'; dns: string[];
}

/** Explicit confirmation only. The host compares the reviewed snapshot again before writing. */
export function requestApplyIpv4(adapter: NetworkAdapter, settings: Ipv4Settings) {
  return requestNativePayload<{ message: string }>('system.ipv4.apply', {
    adapter, settings, confirmed: true,
  }, 210_000);
}
