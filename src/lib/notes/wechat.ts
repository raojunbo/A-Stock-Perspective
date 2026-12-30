import MarkdownIt from "markdown-it";
import type { RendererRule, StateInline } from "markdown-it";

/**
 * Markdown → 带内联样式的 HTML。
 * 公众号编辑器会剥离 class 与 <style>，只保留内联样式，因此这里覆写 renderer 规则，
 * 让每类标签直接输出 style。与编辑器预览共用 markdown-it，保证排版一致。
 */

const BASE_STYLE = "font-size:16px;color:#333;line-height:1.75;letter-spacing:0.5px;";
const HEADING_STYLES: Record<string, string> = {
  h1: "font-size:22px;font-weight:700;color:#1f2937;margin:24px 0 14px;text-align:center;",
  h2: "font-size:18px;font-weight:700;color:#1f2937;margin:22px 0 12px;padding-left:10px;border-left:4px solid #d97706;",
  h3: "font-size:17px;font-weight:700;color:#1f2937;margin:18px 0 10px;",
};
const CODE_STYLE = "font-family:Menlo,Consolas,monospace;font-size:13px;line-height:1.6;";

const TILDE = 0x7e; // ~

/**
 * 删除线（~~文字~~）：markdown-it 核心不支持，与编辑器预览保持一致。
 * 行内规则负责收集定界符，ruler2 阶段从后往前配对并改写为 s_open / s_close。
 */
function strikethroughRule(md: MarkdownIt) {
  md.inline.ruler.before("emphasis", "strikethrough", (state: StateInline, silent: boolean) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== TILDE) return false;
    if (
      state.src.charCodeAt(start + 1) !== TILDE ||
      state.src.charCodeAt(start + 2) === TILDE
    ) {
      return false;
    }
    if (silent) return false;
    const scanned = state.scanDelims(start, true);
    state.push("text", "", 0).content = "~~";
    state.delimiters.push({
      marker: TILDE,
      length: 2,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.can_open,
      close: scanned.can_close,
    });
    state.pos = start + 2;
    return true;
  });

  md.inline.ruler2.after("balance_pairs", "strikethrough", (state: StateInline) => {
    const { delimiters, tokens } = state;
    for (let closeIdx = delimiters.length - 1; closeIdx >= 0; closeIdx--) {
      const closer = delimiters[closeIdx];
      if (closer.marker !== TILDE || closer.end !== -1 || !closer.close) continue;
      for (let openIdx = closeIdx - 1; openIdx >= 0; openIdx--) {
        const opener = delimiters[openIdx];
        if (opener.marker !== TILDE || opener.end !== -1 || !opener.open) continue;
        const openerToken = tokens[opener.token];
        const closerToken = tokens[closer.token];
        openerToken.type = "s_open";
        openerToken.tag = "s";
        openerToken.nesting = 1;
        openerToken.markup = "~~";
        closerToken.type = "s_close";
        closerToken.tag = "s";
        closerToken.nesting = -1;
        closerToken.markup = "~~";
        for (let i = opener.token + 1; i < closer.token; i++) tokens[i].level++;
        opener.end = closeIdx;
        break;
      }
    }
    return true;
  });
}

function buildRules(md: MarkdownIt): Record<string, RendererRule> {
  const escape = (text: string) => md.utils.escapeHtml(text);
  return {
    heading_open: (tokens, idx) => {
      const tag = tokens[idx].tag;
      return `<${tag} style="${HEADING_STYLES[tag] ?? HEADING_STYLES.h3}">`;
    },
    paragraph_open: (tokens, idx) => (tokens[idx].hidden ? "" : '<p style="margin:0 0 14px;">'),
    strong_open: () => '<strong style="font-weight:700;color:#1f2937;">',
    em_open: () => '<em style="font-style:italic;">',
    s_open: () => '<s style="text-decoration:line-through;color:#9ca3af;">',
    blockquote_open: () =>
      '<blockquote style="margin:16px 0;padding:10px 14px;border-left:4px solid #d97706;background:#fff7ed;color:#4b5563;">',
    bullet_list_open: () => '<ul style="list-style-type:disc;padding-left:22px;margin:8px 0;">',
    ordered_list_open: () => '<ol style="list-style-type:decimal;padding-left:22px;margin:8px 0;">',
    list_item_open: () => '<li style="margin:4px 0;">',
    hr: () => '<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;">',
    link_open: (tokens, idx, _options, _env, self) =>
      `<a${self.renderAttrs(tokens[idx])} style="color:#d97706;text-decoration:underline;word-break:break-all;">`,
    image: (tokens, idx, options, _env, self) => {
      tokens[idx].attrSet("style", "max-width:100%;display:block;margin:10px auto;border-radius:4px;");
      return self.renderToken(tokens, idx, options);
    },
    table_open: () =>
      '<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px;">',
    th_open: () =>
      '<th style="border:1px solid #e5e7eb;padding:8px 10px;text-align:left;font-weight:700;background:#f9fafb;">',
    td_open: () => '<td style="border:1px solid #e5e7eb;padding:8px 10px;text-align:left;">',
    code_inline: (tokens, idx) =>
      `<code style="font-family:Menlo,Consolas,monospace;font-size:14px;background:#f3f4f6;color:#b45309;padding:2px 5px;border-radius:3px;">${escape(tokens[idx].content)}</code>`,
    fence: (tokens, idx) =>
      `<pre style="background:#1f2937;color:#e5e7eb;padding:12px 14px;border-radius:6px;overflow-x:auto;margin:14px 0;"><code style="${CODE_STYLE}">${escape(tokens[idx].content)}</code></pre>`,
  };
}

export function buildWeChatHtml(markdown: string): string {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
  strikethroughRule(md);
  Object.assign(md.renderer.rules, buildRules(md));
  return `<section style="${BASE_STYLE}padding:0 8px;">${md.render(markdown)}</section>`;
}
