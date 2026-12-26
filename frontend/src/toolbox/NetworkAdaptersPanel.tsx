import { useRef, useState } from 'react';
import { requestApplyIpv4, type Ipv4Settings, type NetworkAdapter } from '../bridge/networkAdapters';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { SystemSnapshot } from '../types';
import { currentSettings, hasIpv4Change, validateIpv4Settings } from './ipv4Settings';
import styles from './NetworkAdaptersPanel.module.scss';

type PanelProps = {
  snapshot: SystemSnapshot;
  refreshing: boolean;
  stale: boolean;
  refresh(): Promise<void>;
};

function kindLabel(adapter: NetworkAdapter) {
  const type = adapter.type === 'ethernet' ? '以太网' : adapter.type === 'wifi' ? '无线局域网'
    : adapter.type === 'tunnel' ? '隧道' : '其他';
  return adapter.virtual ? '虚拟 · ' + type : type;
}

function readOnlyReason(adapter: NetworkAdapter, snapshot: SystemSnapshot, stale: boolean) {
  if (stale || snapshot.networkAdaptersError) return '网卡信息可能已过期，请先刷新信息。';
  if (snapshot.canConfigureIpv4 !== true) return '当前平台仅支持查看网卡信息。';
  if (adapter.readOnlyReason) return adapter.readOnlyReason;
  if (adapter.virtual || !['ethernet', 'wifi'].includes(adapter.type)) return '此类型网卡仅支持查看。';
  if (adapter.ipv4.length > 1 || adapter.gateways.length > 1 || (adapter.savedIpv4?.length ?? 0) > 1 ||
      (adapter.savedGateways?.length ?? 0) > 1 || (adapter.savedDns?.length ?? 0) > 2) {
    return '此网卡有多项网络配置，请在系统设置中修改。';
  }
  if (!adapter.editable || !adapter.id || !adapter.index || typeof adapter.dhcp !== 'boolean' ||
      typeof adapter.dnsAutomatic !== 'boolean') return '无法确认当前配置，仅支持查看。';
  return '';
}

function AdapterIcon({ wifi }: { wifi: boolean }) {
  return <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {wifi ? <><path d="M2 8a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0" /><circle cx="12" cy="19.5" r=".7" /></>
      : <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M7 9h10v5h-3v2h-4v-2H7z" /></>}
  </svg>;
}

function addressSummary(adapter: NetworkAdapter) {
  if (!adapter.ipv4.length) return '暂无 IPv4';
  return adapter.ipv4[0].address + (adapter.ipv4.length > 1 ? ' +' + (adapter.ipv4.length - 1) : '');
}

function AddressTable({ addresses, saved }: { addresses: NetworkAdapter['ipv4']; saved?: boolean }) {
  return <div className={styles.addresses}>
    <div><span>{saved ? '已保存 IPv4' : '当前 IPv4'}</span><span>子网掩码</span></div>
    {addresses.length === 0 ? <div><strong>暂无地址</strong><span>—</span></div>
      : addresses.map(({ address, mask, prefix }) => <div key={address + '/' + prefix}>
        <strong>{address}</strong><span>{mask || '未报告'} {Number.isInteger(prefix) && <small>/{prefix}</small>}</span>
      </div>)}
  </div>;
}

function AdapterDetails({ adapter, reason, disabled, edit }: {
  adapter: NetworkAdapter; reason: string; disabled: boolean; edit(): void;
}) {
  const { name, description, dhcp, dnsAutomatic, ipv4, savedIpv4, savedDns, savedGateways } = adapter;
  const showSaved = !dhcp && !!savedIpv4?.length && savedIpv4.some(entry =>
    !ipv4.some(active => active.address === entry.address && active.mask === entry.mask));
  const dnsLabel = dnsAutomatic === null ? '未知' : dnsAutomatic ? '自动' : '手动';
  return <div className={styles.details} data-testid="adapter-details">
    <header>
      <div><h3>{name}</h3><p>{description || kindLabel(adapter)}</p></div>
      <button type="button" className={styles.configure} disabled={!!reason || disabled} onClick={edit}>配置 IPv4</button>
    </header>
    <AddressTable addresses={ipv4} />
    {showSaved && <AddressTable addresses={savedIpv4} saved />}
    <dl className={styles.properties}>
      <div><dt>IP 分配</dt><dd>{dhcp ? '自动 (DHCP)' : '手动'}</dd></div>
      <div><dt>默认网关</dt><dd>{adapter.gateways.join('、') || '无'}</dd></div>
      {!dhcp && !!savedGateways?.length && savedGateways.join() !== adapter.gateways.join() &&
        <div><dt>已保存网关</dt><dd>{savedGateways.join('、')}</dd></div>}
      <div><dt>DNS 分配</dt><dd>{dnsLabel}</dd></div>
      <div><dt>DNS 服务器</dt><dd>{adapter.dns.join('、') || '暂无'}</dd></div>
      {dnsAutomatic === false && !!savedDns?.length && savedDns.join() !== adapter.dns.join() &&
        <div><dt>已保存 DNS</dt><dd>{savedDns.join('、')}</dd></div>}
      <div><dt>接口索引</dt><dd>{adapter.index || '未报告'}</dd></div>
      <div><dt>MAC 地址</dt><dd>{adapter.mac || '未报告'}</dd></div>
    </dl>
    {reason && <p className={styles.note}>只读 · {reason}</p>}
  </div>;
}

export function NetworkAdaptersPanel({ snapshot, refreshing, stale, refresh }: PanelProps) {
  const [selection, setSelection] = useState('');
  const [editing, setEditing] = useState<NetworkAdapter | null>(null);
  const [feedback, setFeedback] = useState<{ failed: boolean; message: string } | null>(null);
  const adapters = snapshot.networkAdapters ?? [];
  const keyFor = (adapter: NetworkAdapter) => adapter.id || adapter.index + ':' + adapter.name;
  const active = adapters.find(adapter => keyFor(adapter) === selection) ??
    adapters.find(adapter => adapter.connected && !adapter.virtual) ?? adapters[0];
  const reason = active ? readOnlyReason(active, snapshot, stale) : '';
  return <div className={styles.panel} data-testid="network-adapters">
    {feedback && <div className={styles.feedback} role={feedback.failed ? 'alert' : 'status'}>
      <span>{feedback.message}</span><button type="button" aria-label="关闭操作提示" onClick={() => setFeedback(null)}>×</button>
    </div>}
    {snapshot.networkAdaptersError && <p role="alert" className={styles.note}>{snapshot.networkAdaptersError}</p>}
    {active ? <div className={styles.columns}>
      <div className={styles.sidebar}>
        <div className={styles.count}><strong>网卡 {adapters.length} 张</strong><span>{adapters.filter(a => a.connected).length} 已连接</span></div>
        <div role="group" aria-label="网卡列表" className={styles.list} data-testid="adapter-list">
          {adapters.map((item, index) => <button type="button" key={keyFor(item)} aria-label={`网卡 ${index + 1} · ${item.name}`}
            aria-pressed={item === active} onClick={() => setSelection(keyFor(item))}>
            <AdapterIcon wifi={item.type === 'wifi'} />
            <span className={styles.card}>
              <strong title={item.name}>网卡 {index + 1} · {item.name}</strong>
              <span>{kindLabel(item)}<span data-connected={item.connected}>{item.connected ? '已连接' : '未连接'}</span></span>
              <span>{addressSummary(item)}</span>
            </span>
          </button>)}
        </div>
      </div>
      <AdapterDetails adapter={active} reason={reason} disabled={refreshing} edit={() => {
        setSelection(keyFor(active)); setFeedback(null); setEditing(active);
      }} />
    </div> : !snapshot.networkAdaptersError && <div className={styles.empty} role="status">
      {snapshot.networkAdapters ? '未发现非回环网卡。' : '当前客户端未提供网卡详情。'}
    </div>}
    {editing && <Ipv4Dialog adapter={editing} blocked={!!reason || refreshing || active !== editing}
      close={() => setEditing(null)} complete={(failed, message) => {
        setEditing(null);
        setFeedback({ failed, message: editing.name + ' · ' + message });
        void refresh();
      }} />}
  </div>;
}

function reviewItems(previous: Ipv4Settings, next: Ipv4Settings) {
  const address = (settings: Ipv4Settings) => settings.dhcp ? '自动 (DHCP)' : settings.address;
  const dns = (settings: Ipv4Settings) => settings.dnsMode === 'auto' ? '自动' : settings.dns.join('、') || '未报告';
  return [
    ['IPv4 地址', address(previous), address(next)],
    ['子网掩码', previous.mask || '自动', next.mask || '自动'],
    ['默认网关', previous.dhcp ? '自动' : previous.gateway || '无', next.dhcp ? '自动' : next.gateway || '无'],
    ['DNS', dns(previous), next.dnsMode === 'keep' ? '保持不变' : dns(next)],
  ];
}

function Ipv4Dialog({ adapter, blocked, close, complete }: {
  adapter: NetworkAdapter; blocked: boolean; close(): void; complete(failed: boolean, message: string): void;
}) {
  const previous = currentSettings(adapter);
  const [dhcp, setDhcp] = useState(previous.dhcp);
  const [address, setAddress] = useState(previous.address);
  const [mask, setMask] = useState(previous.mask || '255.255.255.0');
  const [gateway, setGateway] = useState(previous.gateway);
  const [dnsMode, setDnsMode] = useState<Ipv4Settings['dnsMode']>('keep');
  const [primary, setPrimary] = useState(previous.dns[0] ?? '');
  const [secondary, setSecondary] = useState(previous.dns[1] ?? '');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const settings: Ipv4Settings = {
    dhcp, address: dhcp ? '' : address.trim(), mask: dhcp ? '' : mask.trim(), gateway: dhcp ? '' : gateway.trim(),
    dnsMode, dns: dnsMode === 'manual' ? [primary.trim(), ...(secondary.trim() ? [secondary.trim()] : [])] : [],
  };
  const validation = validateIpv4Settings(settings);
  const changed = hasIpv4Change(previous, settings);
  const error = blocked ? '网卡状态已变化，请关闭弹窗后重新选择网卡。' : validation;
  const apply = async () => {
    if (pending.current || error || !changed) return;
    if (!review) { setReview(true); return; }
    pending.current = true; setBusy(true);
    try {
      const result = await requestApplyIpv4(adapter, settings);
      complete(false, result.message || '已提交 IPv4 配置，请核对刷新后的结果。');
    } catch (reason) {
      complete(true, reason instanceof Error ? reason.message : '应用 IPv4 配置失败，请核对当前网卡设置。');
    }
  };
  return <ConfirmDialog key={review ? 'review' : 'edit'} open title={review ? '确认更改 IPv4 配置？' : '配置 IPv4'}
    tone={review ? 'danger' : 'primary'} size="wide" confirmDisabled={!!error || !changed} busy={busy} error={error}
    confirmLabel={review ? '确认应用' : '核对更改'} cancelLabel={review ? '返回修改' : '取消'}
    onCancel={() => review ? setReview(false) : close()} onConfirm={() => void apply()}>
    <p className={styles.target}><strong>{adapter.name}</strong> · 接口 {adapter.index} · {adapter.mac || adapter.description}</p>
    {review ? <>
      <table className={styles.review}>
        <thead><tr><th>配置项</th><th>当前设置</th><th>应用后</th></tr></thead>
        <tbody>{reviewItems(previous, settings).map(([label, before, after]) =>
          <tr key={label}><th scope="row">{label}</th><td>{before}</td><td>{after}</td></tr>)}</tbody>
      </table>
      <p className={styles.warning}>此操作会更改本机网卡配置，可能中断上网、远程桌面或设备连接。请确认地址可用，并按系统提示授予管理员权限。</p>
    </> : <div className={styles.form}>
      <label>IP 分配<select aria-label="IP 分配" value={dhcp ? 'dhcp' : 'manual'} onChange={event => setDhcp(event.target.value === 'dhcp')}>
        <option value="dhcp">自动获取 (DHCP)</option><option value="manual">手动设置</option>
      </select></label>
      {!dhcp && <>
        <div className={styles.pair}>
          <label>IPv4 地址<input aria-label="IPv4 地址" autoComplete="off" value={address} onChange={event => setAddress(event.target.value)} placeholder="例如 192.168.1.20" /></label>
          <label>子网掩码<input aria-label="子网掩码" autoComplete="off" value={mask} onChange={event => setMask(event.target.value)} placeholder="255.255.255.0" /></label>
        </div>
        <label>默认网关（可选）<input aria-label="默认网关" autoComplete="off" value={gateway} onChange={event => setGateway(event.target.value)} placeholder="仅连接局域网设备时可留空" /></label>
      </>}
      <label>DNS 分配<select aria-label="DNS 分配" value={dnsMode} onChange={event => setDnsMode(event.target.value as Ipv4Settings['dnsMode'])}>
        <option value="keep">保持不变（当前{adapter.dnsAutomatic ? '自动' : '手动'}）</option>
        <option value="auto">自动获取</option><option value="manual">手动设置</option>
      </select></label>
      {dnsMode === 'manual' && <div className={styles.pair}>
        <label>首选 DNS<input aria-label="首选 DNS" autoComplete="off" value={primary} onChange={event => setPrimary(event.target.value)} /></label>
        <label>备用 DNS（可选）<input aria-label="备用 DNS" autoComplete="off" value={secondary} onChange={event => setSecondary(event.target.value)} /></label>
      </div>}
      {!changed && !error && <span className={styles.hint}>尚未修改配置。</span>}
    </div>}
  </ConfirmDialog>;
}
