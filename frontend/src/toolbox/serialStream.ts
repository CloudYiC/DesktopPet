import type { SerialEvent, SerialPoll } from '../bridge/serialBridge';
import { checkModbusCrc, SerialFramer, type FrameRule } from './serialFrames';

export type ReceiveRule = FrameRule & { crc: boolean };
export type DisplayEvent = SerialEvent & { text: string; rowKey: number; partial?: boolean; crc?: 'ok' | 'bad' };
export const defaultRule: ReceiveRule = { mode: 'raw', size: 8, delimiter: '0D 0A', crc: false };
const maxRows = 1500;
const decodeHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16));

export function appendRecords(old: DisplayEvent[], rows: DisplayEvent[]) {
  if (!rows.length) return old;
  const all = old.concat(rows);
  let size = 0, begin = all.length;
  while (begin && all.length - begin < maxRows) {
    const row = all[begin - 1];
    size += row.dataHex.length + row.text.length;
    if (size > 2097152) break;
    --begin;
  }
  return all.slice(begin);
}

// Native ids describe reads, not protocol frames. Only RX is framed. Gaps break
// both the framing state and streaming UTF-8, never the underlying COM session.
export class SerialStream {
  private framer: SerialFramer;
  private lastRx?: SerialEvent;
  private lastId = 0;
  private nextKey = 0;
  private decoders = { rx: new TextDecoder(), tx: new TextDecoder() };
  frames = 0;
  crcErrors = 0;
  fragments = 0;

  constructor(public rule: ReceiveRule) {
    this.framer = new SerialFramer(rule);
  }
  get pending() { return this.framer.pendingBytes; }
  reset() {
    this.flush(true);
    this.lastId = this.frames = this.crcErrors = this.fragments = 0;
  }
  private row(event: SerialEvent, hex: string, partial = false, crc?: DisplayEvent['crc']): DisplayEvent {
    const text = event.kind === 'rx' || event.kind === 'tx'
      ? this.decoders[event.kind].decode(decodeHex(hex), { stream: event.kind === 'tx' || this.rule.mode === 'raw' })
      : event.message;
    return { ...event, dataHex: hex, byteLength: hex.length / 2, rowKey: ++this.nextKey, text, partial, crc };
  }

  flush(discard = false): DisplayEvent[] {
    const hex = this.framer.flush();
    const event = this.lastRx;
    this.lastRx = undefined;
    this.decoders.rx.decode();
    this.decoders.tx.decode();
    if (discard || !hex || !event) return [];
    ++this.fragments;
    return [this.row(event, hex, true)];
  }

  setRule(rule: ReceiveRule) {
    const framer = new SerialFramer(rule);
    const tail = this.flush();
    this.rule = rule;
    this.framer = framer;
    return tail;
  }

  poll({ events, snapshot }: SerialPoll) {
    const rows: DisplayEvent[] = [];
    const suffix = this.rule.mode === 'delimiter' ? this.rule.delimiter.replace(/\s/g, '').length : 0;
    for (const event of events) {
      if (event.id <= this.lastId) continue;
      this.lastId = event.id;
      if (event.streamGap) rows.push(...this.flush());
      if (event.kind !== 'rx' || this.rule.mode === 'raw') {
        rows.push(this.row(event, event.dataHex));
        continue;
      }
      this.lastRx = event;
      const frames = this.framer.push(event.dataHex);
      // A single large read can contain more one-byte frames than the entire log.
      // Count all of them but only decode the visible suffix.
      for (let i = 0; i < frames.length; ++i) {
        const hex = frames[i];
        const partial = this.framer.isPartial(i);
        let crc: DisplayEvent['crc'];
        if (partial) ++this.fragments;
        else {
          ++this.frames;
          if (this.rule.crc) {
            crc = checkModbusCrc(suffix ? hex.slice(0, -suffix) : hex) ? 'ok' : 'bad';
            if (crc === 'bad') ++this.crcErrors;
          }
        }
        if (frames.length - i <= maxRows) rows.push(this.row(event, hex, partial, crc));
      }
      if (rows.length > maxRows) rows.splice(0, rows.length - maxRows);
    }
    // A full native page may have a final continuation waiting in the queue.
    if (events.length < 128 && (snapshot.state === 'stopped' || snapshot.state === 'error')) rows.push(...this.flush());
    return rows;
  }
}
