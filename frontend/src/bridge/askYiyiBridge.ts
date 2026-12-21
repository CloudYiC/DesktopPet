import { requestNativePayload } from './hostBridge';

export interface AskSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  revision: string;
}
export type AskSettingsInput = Pick<AskSettings, 'enabled' | 'baseUrl' | 'model'> & {
  apiKey?: string;
  clearKey?: boolean;
};
export interface AskMessage {
  role: 'user' | 'assistant';
  text: string;
  images?: string[];
}

export const getAskSettings = () => requestNativePayload<AskSettings>('ask.get', {});
export const saveAskSettings = (input: AskSettingsInput) =>
  requestNativePayload<AskSettings>('ask.save', { ...input });

interface Update {
  done: boolean;
  delta: string;
}

// Only the current request can poll or cancel its native worker. Never replay
// a POST on timeout, even if the model hasn't produced its first token yet.
let sequence = 0;
async function run(
  action: 'ask.chat' | 'ask.test',
  input: Record<string, unknown>,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
) {
  const token = `ask-${Date.now()}-${++sequence}`;
  const cancel = () => { void requestNativePayload('ask.cancel', { token }).catch(() => {}); };
  const check = () => {
    if (signal?.aborted) throw new DOMException('已停止生成。', 'AbortError');
  };
  check();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await requestNativePayload(action, { ...input, token });
    let answer = '';
    for (;;) {
      check();
      const update = await requestNativePayload<Update>('ask.poll', { token });
      check();
      if (update.delta) {
        answer += update.delta;
        onDelta(update.delta);
      }
      if (update.done) return answer;
      await new Promise<void>(resolve => window.setTimeout(resolve, 80));
    }
  } catch (error) {
    check();
    cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export async function testAskSettings(input: AskSettingsInput, signal?: AbortSignal) {
  await run('ask.test', { ...input }, () => {}, signal);
}

export function chatAskYiyi(
  messages: AskMessage[], revision: string, onDelta: (text: string) => void, signal?: AbortSignal,
) {
  return run('ask.chat', { messages, revision }, onDelta, signal);
}
