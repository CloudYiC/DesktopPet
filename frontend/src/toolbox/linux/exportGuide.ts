import { TOOL_CATEGORIES, TOOL_DEFINITIONS } from '../catalog';
import { compileStep, linuxLessons, type Topic, type CExample } from './model';

// A plain-text URL lets the desktop and the script-free USB guide save the
// same UTF-8 source. It never depends on the clipboard or a remote file.
export function sourceUrl(example: CExample) {
  return 'data:text/plain;charset=utf-8,' + encodeURIComponent(example.source);
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// The exported file must work directly from a USB drive without the app, scripts or assets.
const stylesheet = `
  * { box-sizing: border-box; }
  body { margin: 0; color: #1b3444; background: #f3f7f8; font: 16px/1.65 system-ui, sans-serif; }
  main { max-width: 960px; margin: auto; padding: 32px 16px 64px; }
  header, section { padding: clamp(16px, 4vw, 36px); background: white; border: 1px solid #d8e4e7; border-radius: 16px; }
  header { border-top: 5px solid #147c75; }
  section { margin-top: 24px; scroll-margin-top: 16px; }
  h1, h2, h3, p, ol { margin: 0; }
  h1 { font-size: clamp(26px, 5vw, 36px); }
  h2 { font-size: 24px; }
  h3 { font-size: 19px; }
  small, h3, a { color: #086e6a; }
  small { font-weight: 700; letter-spacing: .08em; }
  a { text-underline-offset: 4px; }
  a:hover { color: #12498b; }
  p { margin-top: 4px; color: #4b6271; }
  nav { margin-top: 20px; }
  nav div { display: flex; gap: 4px 18px; flex-wrap: wrap; padding: 10px 0; border-top: 1px solid #e1eaed; }
  nav strong { min-width: 6em; }
  article { border-top: 1px solid #e1eaed; margin-top: 22px; padding-top: 18px; }
  details { margin: 12px 0; }
  summary { cursor: pointer; font-weight: 600; color: #086e6a; }
  h3 + a { display: inline-block; margin: 6px 0; }
  ol { padding-left: 1.6em; }
  li { margin-top: 16px; }
  li::marker { color: #086e6a; font-weight: 700; }
  code { display: block; padding: 12px 16px; margin: 6px 0; border-radius: 8px; background: #182e3e; color: #f2ffff;
    font: 15px/1.65 ui-monospace, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  aside { margin-top: 16px; padding: 10px 16px; border-left: 3px solid #b17b34; background: #fff8ea; color: #734f20; }
  footer { margin-top: 18px; text-align: right; }
  @media (max-width: 540px) { nav strong { width: 100%; } ol { padding-left: 1.2em; } }
  @media print {
    body { background: white; font-size: 10pt; }
    main, section, header { margin: 0; padding: 0; border: none; }
    section { break-before: page; }
    h2, h3, article > p { break-after: avoid; }
    li, aside { break-inside: avoid; }
    code { background: white; color: black; border: 1px solid #99a9b1; font-size: 9pt; padding: 6pt; }
    footer { display: none; }
  }
`;

function renderTopic(topic: Topic | CExample) {
  const example = 'source' in topic ? topic : null;
  const steps = example ? [compileStep(example), ...example.steps] : topic.steps;
  const source = example ? `<a download="${escapeHtml(example.filename)}" href="${escapeHtml(sourceUrl(example))}">下载 ${escapeHtml(example.filename)}</a>
      <details><summary>查看完整源码</summary><code data-filename="${escapeHtml(example.filename)}">${escapeHtml(example.source)}</code></details>` : '';
  return `<article>
      <h3>${example ? 'C 语言 · ' : ''}${escapeHtml(topic.title)}</h3>
      ${source}
      <p>${escapeHtml(topic.requirement)}</p>
      <ol>${steps.map(step => `<li>
        <strong>${escapeHtml(step.title)}</strong>
        <code>${escapeHtml(step.command)}</code>
        <p>${escapeHtml(step.hint)}</p>
      </li>`).join('')}</ol>
      ${topic.note ? `<aside>${escapeHtml(topic.note)}</aside>` : ''}
    </article>`;
}

function renderGuide() {
  const groups = TOOL_CATEGORIES.map(category => ({
    label: escapeHtml(category.label),
    tools: TOOL_DEFINITIONS.filter(tool => tool.category === category.id),
  }));
  const index = groups.map(({ label, tools }) =>
    `<div><strong>${label}</strong>${tools.map(tool =>
      `<a href="#${escapeHtml(tool.id)}">${escapeHtml(tool.name)}</a>`).join('')}</div>`).join('');

  const sections = groups.map(({ label, tools }) => tools.map(tool => {
    const lesson = linuxLessons[tool.id];
    const topics = [...lesson.topics, ...lesson.cExamples ?? []].map(renderTopic).join('');
    return `<section id="${escapeHtml(tool.id)}">
      <small>${label}</small>
      <h2>${escapeHtml(tool.name)}</h2>
      <p>${escapeHtml(lesson.summary)}</p>
      ${topics}
      <footer><a href="#index">返回目录 ↑</a></footer>
    </section>`;
  }).join('')).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Linux 命令与 C 语言示例 · 云依助手</title>
  <style>${stylesheet}</style>
</head>
<body>
  <main>
    <header id="index">
      <small>云依助手 · 依依课堂</small>
      <h1>Linux 命令与 C 语言示例</h1>
      <p>共 ${TOOL_DEFINITIONS.length} 个工具。点击目录跳转，按 Ctrl+F 搜索命令，按 Ctrl+P 打印。</p>
      <p>本页可离线阅读。请先查看每节的使用条件，按实际环境替换示例参数，再逐条复制到终端。</p>
      <p>有 C 示例的工具先列命令，随后提供可离线保存的 .c 源码。下载受限时，展开源码并复制到同名文件。</p>
      <nav aria-label="工具目录">${index}</nav>
    </header>
    ${sections}
  </main>
</body>
</html>`;
}

export function downloadLinuxGuide(): void {
  const file = new Blob([renderGuide()], { type: 'text/html;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = '云依助手-Linux命令速查.html';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
}
