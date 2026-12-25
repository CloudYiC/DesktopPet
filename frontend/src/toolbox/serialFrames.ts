export type FrameRule = { mode: 'raw' | 'fixed' | 'delimiter'; size: number; delimiter: string };

const maxBytes = 65536;
const validHex = (hex: string) => hex.length % 2 === 0 && !/[^0-9a-fA-F]/.test(hex);
const byteAt = (hex: string, offset: number) => parseInt(hex.slice(offset, offset + 2), 16);

export function validateFrameRule(rule: FrameRule): string {
  if (rule.mode === 'raw') return '';
  if (rule.mode === 'fixed') {
    return Number.isInteger(rule.size) && rule.size >= 1 && rule.size <= maxBytes
      ? '' : '固定帧长应为 1–65536 之间的整数（字节）。';
  }
  if (rule.mode !== 'delimiter') return '请选择有效的分帧方式。';
  const hex = rule.delimiter.replace(/\s/g, '');
  return hex && hex.length <= 32 && validHex(hex) ? '' : '帧尾须为 1–16 字节的完整 HEX，例如 0D 0A。';
}

/** Accepts complete bytes, not display-formatted HEX. Each instance belongs to one RX stream. */
export class SerialFramer {
  private readonly limit: number;
  private readonly delimiter: number[];
  private readonly fallback: number[] = [];
  private matched = 0;
  private parts: string[] = [];
  private buffered = 0;
  private overlong = false;
  private readonly partials = new Set<number>();

  constructor(rule: FrameRule) {
    const error = validateFrameRule(rule);
    if (error) throw new Error(error);
    this.limit = rule.mode === 'raw' ? 0 : rule.mode === 'fixed' ? rule.size : maxBytes;
    this.delimiter = rule.mode === 'delimiter'
      ? rule.delimiter.replace(/\s/g, '').match(/../g)!.map(pair => parseInt(pair, 16)) : [];
    // A delimiter can overlap itself, e.g. AA AA AB in AA AA AA AB.
    this.fallback[0] = 0;
    for (let i = 1, n = 0; i < this.delimiter.length; ++i) {
      while (n && this.delimiter[i] !== this.delimiter[n]) n = this.fallback[n - 1];
      if (this.delimiter[i] === this.delimiter[n]) ++n;
      this.fallback[i] = n;
    }
  }

  get pendingBytes() { return this.buffered; }

  /** Applies to the last push only. Never treat an oversized frame's tail as a fresh frame. */
  isPartial(index: number) { return this.partials.has(index); }

  push(hex: string): string[] {
    if (!validHex(hex)) throw new Error('接收数据不是完整的 HEX 字节。');
    this.partials.clear();
    if (!hex) return [];
    if (!this.limit) return [hex];
    const frames: string[] = [];
    let start = 0;
    for (let i = 0; i < hex.length; i += 2) {
      ++this.buffered;
      let complete = this.buffered === this.limit;
      if (this.delimiter.length) {
        const value = byteAt(hex, i);
        while (this.matched && value !== this.delimiter[this.matched]) this.matched = this.fallback[this.matched - 1];
        if (value === this.delimiter[this.matched]) ++this.matched;
        complete = this.matched === this.delimiter.length;
        if (complete) this.matched = 0;
      }
      if (!complete && this.buffered < this.limit) continue;
      // Emit bounded fragments without losing any bytes. Keep delimiter matching
      // across a split, and stay out of sync until the real terminator arrives.
      if (this.overlong || !complete) this.partials.add(frames.length);
      this.overlong = !complete;
      const tail = hex.slice(start, i + 2);
      frames.push(this.parts.length ? this.parts.join('') + tail : tail);
      this.parts.length = 0;
      this.buffered = 0;
      start = i + 2;
    }
    if (start < hex.length) this.parts.push(hex.slice(start));
    return frames;
  }

  /** Returns the unfinished tail for display on stop or discontinuity, then resets alignment. */
  flush(): string {
    const tail = this.parts.join('');
    this.parts.length = this.buffered = this.matched = 0;
    this.overlong = false;
    this.partials.clear();
    return tail;
  }
}

// Same reflected polynomial and byte order as cy_mb_crc16 in modbus_protocol.c.
const crcTable = Uint16Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; ++bit) value = (value >>> 1) ^ (value & 1 ? 0xa001 : 0);
  return value;
});

export function modbusCrcHex(hex: string): string {
  if (!validHex(hex)) throw new Error('计算 CRC 需要完整的 HEX 字节。');
  let crc = 0xffff;
  for (let i = 0; i < hex.length; i += 2) crc = (crc >>> 8) ^ crcTable[(crc ^ byteAt(hex, i)) & 255];
  return (crc & 255).toString(16).padStart(2, '0') + (crc >>> 8).toString(16).padStart(2, '0');
}

/** The last two bytes are the checksum itself. This does not validate a Modbus function or address. */
export function checkModbusCrc(hex: string): boolean {
  return hex.length >= 6 && validHex(hex) && modbusCrcHex(hex.slice(0, -4)) === hex.slice(-4).toLowerCase();
}
