import { useEffect, useRef, useState } from 'react';
import { LinuxClassroom } from './Classroom';
import { ToolWorkspaceHeader } from '../../../shared/tool-workspace/ToolWorkspaceHeader';
import { ActionToast, useActionToast } from '../../../shared/tool-workspace/ActionToast';
import { PaneDivider } from '../../../shared/tool-workspace/PaneDivider';
import { ToolAsk } from '../assistant/ToolAsk';
import type { ToolDefinition } from './catalog';
import type { Enu } from './coordinateModel';
import { asDraft, convert, decimal, empty, labels, modes, unit, values, type Conversion, type Draft, type Mode } from './coordinateForm';
import s from './CoordinatesWorkspace.module.scss';

const frames: Mode[] = ['geo', 'ecef', 'enu'];

function Fields({ mode, draft, onChange, origin = false }: {
  mode: Mode; draft: Draft; onChange(value: Draft): void; origin?: boolean;
}) {
  const hints = mode === 'geo' ? ['−180 至 180', '−90 至 90', '未知可留空']
    : mode === 'enu' ? ['向东为正', '向北为正', '向上为正'] : ['X 坐标', 'Y 坐标', 'Z 坐标'];
  return <div className={s.fields}>
    {labels[mode].map((label, i) => <label key={label}>
      {label}
      <input type="text" autoComplete="off" spellCheck={false} maxLength={40}
        aria-label={(origin ? '原点' : '目标') + label} data-testid={(origin ? 'origin-' : 'point-') + i}
        placeholder={hints[i]} value={draft[i]} onChange={event => {
          const next: Draft = [...draft];
          next[i] = event.target.value;
          onChange(next);
        }} />
      <span>{unit(mode, i)}</span>
    </label>)}
  </div>;
}

function Compass({ delta }: { delta?: Enu }) {
  const length = delta && Math.hypot(delta.east, delta.north);
  const visible = delta && length && length >= 0.0005;
  const x = visible ? 80 + 47 * delta.east / length : 80;
  const y = visible ? 80 - 47 * delta.north / length : 80;
  return <svg className={s.compass} viewBox="0 0 160 160" aria-hidden="true">
    <circle cx="80" cy="80" r="60" fill="currentColor" fillOpacity=".04" stroke="currentColor" strokeOpacity=".33" />
    <g fill="none" stroke="currentColor" strokeOpacity=".42">
      <circle cx="80" cy="80" r="34" strokeDasharray="3 4" />
      <path d="M80 21V139M21 80H139" />
    </g>
    <path d="M80 20l-4 9 4-2 4 2Z" fill="currentColor" />
    <g fill="currentColor" textAnchor="middle" fontSize="13">
      <text x="80" y="14">北</text><text x="80" y="156">南</text>
      <text x="9" y="85">西</text><text x="151" y="85">东</text>
    </g>
    {visible && <>
      <path d={`M80 80H${x}V${y}`} stroke="currentColor" strokeDasharray="3 3" fill="none" opacity=".6" />
      <path d={`M80 80L${x} ${y}`} stroke="currentColor" strokeWidth="2.5" />
      <circle cx={x} cy={y} r="8" fill="currentColor" opacity=".16"/>
      <circle cx={x} cy={y} r="4.5" fill="currentColor" />
    </>}
    <circle cx="80" cy="80" r="4" fill="currentColor" />
  </svg>;
}

const titles = { geo: '大地坐标', ecef: '地心地固', enu: '相对原点' };
const codes = { geo: 'WGS 84', ecef: 'ECEF', enu: 'ENU' };

function Result({ mode, result, onCopy }: { mode: Mode; result: Conversion; onCopy(text: string): void }) {
  const data = values(mode, result);
  const approximate = data && (result.pointEstimated || (mode === 'enu' && result.originEstimated));
  const texts = labels[mode].map((_, i) => {
    const value = data?.[i];
    return value === undefined ? '—' : decimal(value, unit(mode, i) === '°' ? 8 : 3);
  });
  const horizontal = result.enu && Math.hypot(result.enu.east, result.enu.north);
  const guidance = mode === 'geo' ? '经纬度表示地球上的位置，椭球高不等于海拔。'
    : mode === 'ecef' ? '以地球中心为原点，随地球一起转动的三维坐标。'
    : horizontal === undefined ? '填写原点和目标，查看向东、向北、向上各移动了多少米。'
    : '水平投影 ' + decimal(horizontal, 3) + ' m　·　负值表示西、南、下';
  const copy = () => {
    const rows = texts.map((v, i) => labels[mode][i] + '：' + (v === '—' ? '未知' : v + ' ' + unit(mode, i)));
    onCopy([titles[mode] + ' ' + codes[mode] + (approximate ? '（缺失椭球高按 0 m 估算）' : ''), ...rows].join('\n'));
  };
  return <section className={s.result + ' ' + s[mode]} data-testid={'result-' + mode}>
    <div className={s.row}>
      <h3>{titles[mode]} <span>{codes[mode]}</span></h3>
      {approximate && <strong className={s.estimated}>估算</strong>}
      <button type="button" aria-label={'复制' + titles[mode]} disabled={!data} onClick={copy}>复制</button>
    </div>
    <div className={s.reading}>
      {mode === 'enu' && <Compass delta={result.enu} />}
      <dl>
        {texts.map((v, i) => <div key={i}><dt>{labels[mode][i]}</dt>
          <dd>{v}<small>{unit(mode, i)}</small></dd></div>)}
      </dl>
    </div>
    <p>{guidance}</p>
  </section>;
}

interface Props { tool: ToolDefinition; onBack(): void }
const blankPoints = { geo: empty, ecef: empty, enu: empty };

export function CoordinatesWorkspace({ tool, onBack }: Props) {
  const [mode, setMode] = useState<Mode>('geo');
  const [points, setPoints] = useState<Record<Mode, Draft>>(blankPoints);
  const [origin, setOrigin] = useState<Draft>(empty);
  const [assume, setAssume] = useState(false);
  const [pending, setPending] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [source, setSource] = useState('');
  const [demoOrigin, setDemoOrigin] = useState(false);
  const request = useRef(0);
  const { toast, notify, dismiss } = useActionToast();
  const result = convert(mode, points[mode], origin, assume);
  useEffect(() => () => { request.current++; }, []);

  function cancelRequest() {
    request.current++;
    setPending(false);
    setLocationError('');
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    cancelRequest();
    const draft = asDraft(next, result);
    if (draft) setPoints({ ...points, [next]: draft });
    else setSource('');
    setMode(next);
  }

  // Keep an unfinished draft when switching tabs, but never resurrect old
  // conversions after the user edits a point, the reference or the height rule.
  function invalidateOtherFrames(current = points[mode]) {
    setPoints({ ...blankPoints, [mode]: current });
  }

  function preset(example: boolean) {
    cancelRequest();
    dismiss();
    setMode('geo');
    setSource(example ? '示例目标 · 非当前位置' : '');
    setDemoOrigin(example);
    setAssume(false);
    setPoints(example ? { ...blankPoints, geo: ['120.000311', '30.00018', '32'] } : blankPoints);
    setOrigin(example ? ['120', '30', '30'] : empty);
  }

  function locate() {
    cancelRequest();
    const ticket = request.current;
    const fail = (code: number) => {
      if (request.current !== ticket) return;
      setPending(false);
      setLocationError(code === 1 ? '定位权限被拒绝，请检查 Windows 定位服务和应用权限，或手动输入。'
        : code === 3 ? '定位超时，请重试或手动输入。'
        : '无法获取位置，请检查系统定位服务和网络，或手动输入。');
    };
    setPending(true);
    try {
      if (!navigator.geolocation) { fail(2); return; }
      navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => {
        if (request.current !== ticket) return;
        const { longitude, latitude, altitude, accuracy } = coords;
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
          fail(2);
          return;
        }
        const height = altitude != null && Number.isFinite(altitude) ? String(altitude) : '';
        const precision = Number.isFinite(accuracy) && accuracy >= 0 ? ' · 水平精度约 ' + Number(accuracy.toPrecision(3)) + ' m' : '';
        setPending(false);
        setMode('geo');
        setPoints({ ...blankPoints, geo: [String(longitude), String(latitude), height] });
        setSource('系统定位 ' + new Date(timestamp).toLocaleTimeString() + precision + (height ? '' : ' · 未提供高度'));
        if (demoOrigin) { setOrigin(empty); setDemoOrigin(false); }
      }, error => fail(error.code), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    } catch { fail(2); }
  }

  function setReference() {
    if (!result.angles) return;
    invalidateOtherFrames();
    setOrigin([...points.geo]);
    setDemoOrigin(source.startsWith('示例'));
    notify('已设为原点。再次定位或输入新目标即可查看偏移。');
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); notify('坐标已复制'); }
    catch { setLocationError('复制失败，请检查剪贴板权限或手动选择结果。'); }
  }

  return <section className={s.workspace} data-testid="coordinates-workspace">
    <ToolWorkspaceHeader title={tool.name} onBack={onBack}>
      <LinuxClassroom toolId={tool.id} />
      <ToolAsk sources={[{ label: '引用换算设置', getText: () =>
        'WGS 84；输入：' + modes[mode] + '；经纬度用十进制度，长度用米；缺失椭球高：' + (assume ? '按 0 m 估算' : '不估算') }]} />
    </ToolWorkspaceHeader>
    <div className={s.grid}>
      <div className={s.controls}>
        <section className={s.editor}>
          <div className={s.row}><h3>目标位置</h3>
            <button type="button" onClick={() => preset(true)}>载入示例</button>
            <button type="button" onClick={() => preset(false)}>清空</button>
          </div>
          <button type="button" className={s.locate} onClick={pending ? cancelRequest : locate}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.7"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/>
            </svg>{pending ? '定位中 · 取消等待' : '获取当前位置'}
          </button>
          <p role="status">{pending ? '正在等待系统定位，请按提示授权。' : source || '仅点击时定位一次，可能需要联网。也可手动输入。'}</p>
          {locationError && <p className={s.error} role="alert">{locationError}</p>}
          <div className={s.modes} role="group" aria-label="输入坐标系">
            {frames.map(id => <button key={id} type="button" aria-pressed={id === mode} onClick={() => switchMode(id)}>{modes[id]}</button>)}
          </div>
          <Fields mode={mode} draft={points[mode]} onChange={value => {
            cancelRequest(); setSource(''); invalidateOtherFrames(value);
          }}/>
          {result.pointError && <p className={s.error} role="alert">{result.pointError}</p>}
          {mode === 'geo' && <p>东经、北纬为正，西经、南纬为负。</p>}
          {mode === 'enu' && <p>请同时填写下方参考原点，用偏移量反算目标位置。</p>}
        </section>
        <section className={s.reference}>
          <div className={s.row}><h3>参考原点 {demoOrigin && <span>示例</span>}</h3>
            {mode === 'geo' && <button type="button" disabled={!result.angles || pending} onClick={setReference}>设为原点</button>}
          </div>
          <p>{mode === 'geo' ? '手动填写，或把目标设为原点后再次定位。' : '填写原点的经纬度和椭球高，用于换算东北天。'}</p>
          <Fields mode="geo" draft={origin} origin onChange={value => {
            cancelRequest(); invalidateOtherFrames(); setOrigin(value); setDemoOrigin(false);
            if (mode === 'enu') setSource('');
          }} />
          {result.originError && <p className={s.error} role="alert">{result.originError}</p>}
        </section>
        <label className={s.assume}><input type="checkbox" data-testid="assume-height" checked={assume}
          onChange={event => { invalidateOtherFrames(); setAssume(event.target.checked); }} />缺失的椭球高按 0 m 估算</label>
        {result.angles && !result.geo && <p className={s.hint}>补充目标椭球高或勾选估算后可换算三维坐标。</p>}
      </div>
      <PaneDivider name="coordinates" label="调整坐标输入宽度" minLeft={290} minRight={370} />
      <div className={s.results}>
        {(['enu', 'geo', 'ecef'] as const).map(id => <Result key={id} mode={id} result={result} onCopy={copy} />)}
      </div>
    </div>
    <ActionToast toast={toast} onDismiss={dismiss} />
  </section>;
}
