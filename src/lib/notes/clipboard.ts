/**
 * 把富文本（HTML + 纯文本）写入剪贴板，粘贴到公众号编辑器时保留排版。
 * 返回是否复制成功。
 */
export async function copyRichText(html: string, text: string): Promise<boolean> {
  try {
    if (typeof navigator.clipboard?.write === "function" && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    // 浏览器拒绝异步剪贴板时回退到 execCommand
  }
  return legacyCopy(html);
}

/** 兼容回退：隐藏的可编辑容器 + document.execCommand("copy") */
function legacyCopy(html: string): boolean {
  const container = document.createElement("div");
  container.setAttribute("contenteditable", "true");
  container.style.position = "fixed";
  container.style.left = "-9999px";
  container.style.opacity = "0";
  container.innerHTML = html;
  document.body.appendChild(container);

  const range = document.createRange();
  range.selectNodeContents(container);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);

  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }

  selection?.removeAllRanges();
  container.remove();
  return ok;
}
