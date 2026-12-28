import { useCallback, useEffect, useRef, useState } from 'react';
import { requestNetworkInterfaces } from '../bridge/hostBridge';
import type { NetworkInterface } from '../types';

// An address can be reassigned to a different adapter or subnet without the
// computer ever going offline. Ignore enumeration order, not identity changes.
export function bindingSignature(items: NetworkInterface[], address: string) {
  if (address.startsWith('127.')) return 'loopback';
  return items.filter(item => !item.loopback && (address === '0.0.0.0' || item.address === address))
    .map(item => JSON.stringify([item.index, item.address, item.mask, item.prefixLength, item.gateway, item.name]))
    .sort().join('|');
}

export function useNetworkAdapters(onChange: (before: NetworkInterface[], after: NetworkInterface[]) => void) {
  const [adapters, setAdapters] = useState<NetworkInterface[]>([]);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const items = useRef<NetworkInterface[]>([]);
  const active = useRef(false);
  const pending = useRef(false);
  const changed = useRef(onChange);
  changed.current = onChange;

  const refresh = useCallback(async (manual = false) => {
    if (!active.current || pending.current) return;
    pending.current = true;
    if (manual) setLoading(true);
    try {
      const next = await requestNetworkInterfaces();
      if (!active.current) return;
      setFailure('');
      if (bindingSignature(items.current, '0.0.0.0') !== bindingSignature(next, '0.0.0.0')) {
        changed.current(items.current, next);
        items.current = next;
        setAdapters(next);
      }
    } catch (error) {
      if (active.current) setFailure('网卡信息未更新，请刷新重试。' + (error instanceof Error ? error.message : ''));
    } finally {
      pending.current = false;
      if (active.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    const check = () => { if (!document.hidden) void refresh(); };
    check();
    const timer = window.setInterval(check, 5000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [refresh]);

  return { adapters, loading, failure, refresh };
}
