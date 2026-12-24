import DOMPurify from "dompurify";

import { webAddress } from "./html";

/** What the buttons of the editor make, and the lines around it. */
const KEPT = ["b", "strong", "i", "em", "u", "s", "strike", "del", "a", "ul", "ol", "li", "blockquote", "p", "div", "br"];
/** Lines of their own in what is pasted, which become plain ones. */
const LINES = ["h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "header", "footer", "main", "address", "dt", "dd"];

/**
 * Only the formatting that Mochi offers. What is pasted comes from anywhere, and unlike a message
 * that is read, it is edited inside the page of Mochi itself, so everything else goes.
 * shortcut: bold and the like are lost if a site makes them with styles instead of tags.
 */
export function clean(html: string): string {
  const content = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...KEPT, ...LINES, "td", "th", "pre"],
    ALLOWED_ATTR: ["href", "style"],
    ALLOWED_URI_REGEXP: /^(https?|mailto):/i,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })!;
  // Google Docs puts all of its text in one of these.
  for (const one of content.querySelectorAll<HTMLElement>("b[style]")) {
    if (["normal", "400"].includes(one.style.fontWeight)) one.replaceWith(...one.childNodes);
  }
  for (const cell of content.querySelectorAll("td, th")) cell.replaceWith(...cell.childNodes, " ");
  const page = document.createElement("div");
  for (const code of content.querySelectorAll("pre")) {
    page.innerHTML = asHtml(code.textContent);
    code.replaceWith(...page.childNodes);
  }
  for (const line of content.querySelectorAll(LINES.join())) {
    const plain = document.createElement("div");
    plain.append(...line.childNodes);
    line.replaceWith(plain);
  }
  for (const one of content.querySelectorAll("[style]")) one.removeAttribute("style");
  page.replaceChildren(content);
  return page.innerHTML;
}

/** Plain text for the editor. Lines that begin with “>” are a quote. */
export function asHtml(text: string): string {
  const lines = text.split(/\r?\n/);
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    const quote = [];
    while (lines[i]?.startsWith(">")) quote.push(lines[i++]!.replace(/^> ?/, ""));
    if (quote.length > 0) html += `<blockquote>${asHtml(quote.join("\n"))}</blockquote>`;
    if (i === lines.length) break;
    const line = lines[i]!
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      // HTML shows several spaces as one.
      .replace(/^ | (?= )/g, "&nbsp;");
    html += `<div>${line || "<br>"}</div>`;
  }
  return html;
}

/** The same as plain text, for mail programs that show no formatting. */
export const asText = (html: string) =>
  linesOf(new DOMParser().parseFromString(html, "text/html").body.childNodes).join("\n").replaceAll("\u00a0", " ");

function linesOf(nodes: Iterable<Node>): string[] {
  const lines: string[] = [];
  /** Whether the last line goes on. */
  let open = false;
  const add = (text: string) => {
    if (open) lines.push(lines.pop() + text);
    else lines.push(text);
    open = true;
  };
  const push = (...more: string[]) => {
    lines.push(...more);
    open = false;
  };
  const walk = (nodes: Iterable<Node>) => {
    for (const child of nodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent!.replace(/[ \t\r\n]+/g, " ");
        if (open || text !== " ") add(text);
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const one = child as Element;
      switch (one.localName) {
        case "br":
          if (!open) lines.push("");
          open = false;
          break;
        case "p":
          push(...linesOf(one.childNodes), "");
          break;
        case "div":
          push(...linesOf(one.childNodes));
          break;
        case "blockquote":
          push(...linesOf(one.childNodes).map((line) => `> ${line}`));
          break;
        case "ul":
        case "ol": {
          let count = 0;
          for (const item of one.children) {
            // A list in a list has no item around it in some browsers.
            const inner = item.localName !== "li";
            const marker = inner ? "  " : one.localName === "ol" ? `${++count}. ` : "- ";
            const [first = "", ...others] = linesOf(inner ? [item] : item.childNodes);
            push(marker + first, ...others.map((line) => " ".repeat(marker.length) + line));
          }
          break;
        }
        default: {
          walk(one.childNodes);
          const address = one.localName === "a" && one.getAttribute("href");
          const words = one.textContent!.trim();
          if (address && (webAddress(words) ?? `mailto:${words}`) !== (webAddress(address) ?? address)) add(` <${address}>`);
        }
      }
    }
  };
  walk(nodes);
  return lines;
}

/** Both forms of a message. The HTML is empty if plain text shows all there is to see. */
export function outgoing(written: string): { text: string; html: string } {
  const html = clean(written);
  const text = asText(html);
  if (!/<(?!\/?(div|p|br|blockquote)\b)/.test(html)) return { text, html: "" };
  // Mail programs have their own look for a quote, and often an old one for text.
  const quote = '<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">';
  return { text, html: `<div style="font-family:sans-serif">${html.replaceAll("<blockquote>", quote)}</div>` };
}
