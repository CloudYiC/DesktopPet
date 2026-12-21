import type { AskMessage } from '../bridge/askYiyiBridge';
import type { AskAttachment } from './AskAttachments';

export type AskDraft = { question: string; refs: AskAttachment[] };
export type AskTurn = AskDraft & { answer: string; model: string; revision: string };
export type AskSession = { id: number; turns: AskTurn[]; draft: AskDraft };
export type AskHistory = { active: number; sessions: AskSession[] };
export const blankDraft = (): AskDraft => ({ question:'', refs:[] });
let nextId = 0;
export const blankSession = (): AskSession => ({ id:++nextId, turns:[], draft:blankDraft() });
export const createHistory = (): AskHistory => {
  const first = blankSession();
  return { active:first.id, sessions:[first] };
};

export function asUser({question, refs}: AskDraft): AskMessage {
  const body = refs.map((r, i) => '【引用 ' + (i + 1) + ' · ' + r.name + '】\n' + r.text);
  const images = refs.flatMap(r => r.image ? [r.image] : []);
  return { role:'user', text:[question.trim() || '请分析所附内容。', ...body].join('\n\n'), ...(images.length ? {images} : {}) };
}

// Keep the exact reviewed request separate from subsequent edits and serial events.
export function conversation(draft: AskDraft, turns: AskTurn[]): AskMessage[] {
  return [...turns.flatMap(t => [asUser(t), { role:'assistant' as const, text:t.answer }]), asUser(draft)];
}
export function validateRequest(messages: AskMessage[]): string {
  if (messages.reduce((n,m) => n + (m.images?.length ?? 0), 0) > 16) return '本次图片超过 16 张，请减少图片或取消附带历史。';
  if (messages.length > 41) return '上下文过长，请取消附带历史或新建对话。';
  if (new TextEncoder().encode(JSON.stringify(messages)).length > 4 * 1024 * 1024)
    return '本次请求超过 4 MiB，请减少附件或取消附带历史。';
  return '';
}
export function draftSize(d: AskDraft) {
  return d.refs.reduce((n,r) => n + r.text.length + (r.image?.length || 0), d.question.length);
}
export function historySize(h: AskHistory) {
  return h.sessions.reduce((n,s) => n + draftSize(s.draft) +
    s.turns.reduce((sum,t) => sum + draftSize(t) + t.answer.length, 0), 0);
}
export function commandText(answer: string) {
  const code = /\x60{3}(?:[\w-]*)[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}/.exec(answer);
  return code ? code[1] : answer;
}
