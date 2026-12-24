import DOMPurify from "dompurify";

import type { Body } from "./api";

/**
 * Messages come from anyone, so there are three walls: this removes what could run or load, the
 * policy below blocks it all the same, and the frame it is shown in has no scripts.
 */
const POLICY = "default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'";

const STYLE = `
  html { color-scheme: light; background: #fff; color: #171717; }
  body { margin: 24px 32px; font: 15px/1.6 "Segoe UI", "Leelawadee UI", system-ui, sans-serif;
    overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  a { color: #1d4ed8; }
  ::-webkit-scrollbar { width: 8px; height: 8px; background: #fff; }
  ::-webkit-scrollbar-corner { background: #fff; }
  ::-webkit-scrollbar-thumb { border-radius: 4px; background: #bbb; }
  ::-webkit-scrollbar-thumb:hover { background: #737373; }
  /* The message stays white in the dark theme, but not what is around it. */
  @media (prefers-color-scheme: dark) {
    ::-webkit-scrollbar, ::-webkit-scrollbar-corner { background: #0a0a0a; }
    ::-webkit-scrollbar-thumb { background: #4e4e4e; }
    ::-webkit-scrollbar-thumb:hover { background: #a1a1a1; }
  }`;

/**
 * The page to show in the frame. Pictures have no source yet: `data-part` holds the place of one
 * that came with the message, and `data-web` the address of one on the web.
 */
export function safeHtml(body: Body): string {
  const clean = DOMPurify.sanitize(body.text, {
    // Keeps the styles at the start.
    FORCE_BODY: true,
    USE_PROFILES: { html: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["form", "input", "button", "select", "textarea", "audio", "video", "source", "picture", "dialog"],
    FORBID_ATTR: ["srcset", "background", "autofocus", "popover"],
    ALLOW_DATA_ATTR: false,
  });
  // This document is never shown, so nothing in it loads.
  const content = new DOMParser().parseFromString(`<body>${clean}`, "text/html");
  const used = new Set<number>();
  for (const image of content.querySelectorAll("img")) {
    const source = image.getAttribute("src")?.trim() ?? "";
    if (/^data:image\//i.test(source)) continue;
    image.removeAttribute("src");
    if (/^cid:/i.test(source)) {
      const part = body.pictures.findIndex((picture) => picture.cid === unescaped(source.slice(4)));
      if (part >= 0) {
        used.add(part);
        image.dataset.part = String(part);
      }
      continue;
    }
    if (isTracker(image)) continue;
    const address = webAddress(source.replace(/^\/\//, "https://"));
    if (address) image.dataset.web = address;
  }
  // The pictures that the text does not show come last.
  body.pictures.forEach((picture, part) => {
    if (used.has(part)) return;
    const image = content.createElement("img");
    image.alt = picture.name;
    image.dataset.part = String(part);
    const line = content.createElement("p");
    line.append(image);
    content.body.append(line);
  });
  return `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${POLICY}">
    <style>${STYLE}</style></head><body>${content.body.innerHTML}</body></html>`;
}

/** Too small to see, such a picture is there to tell the sender that the message was opened. */
function isTracker(image: HTMLImageElement): boolean {
  const tiny = (side: "width" | "height") => {
    // Other units and percentages can be large.
    const size = /^([\d.]+)(px)?$/.exec(image.style[side] || (image.getAttribute(side) ?? "").trim());
    return size !== null && Number(size[1]) <= 2;
  };
  return tiny("width") && tiny("height");
}

function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The address if it is on the web, in full. Nothing else in a message may be opened. */
export function webAddress(address: string): string | null {
  try {
    const url = new URL(address.trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

// Punctuation at the end belongs to the sentence, and so does a bracket opened before.
const LINK =
  /(https?:\/\/(?:[^\s<>"“”()]|\([^\s<>"“”()]*\))*(?:[^\s<>"“”().,;:!?'*\]}]|\([^\s<>"“”()]*\)))/g;

/** Splits plain text at the web addresses in it, which are every second piece. */
export const splitLinks = (text: string) => text.split(LINK);

/** The text of a message as it is shown, with the addresses behind its links if `links`. */
export function shownText(page: Document, links: boolean): string {
  const added = [...page.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => {
    const address = webAddress(link.getAttribute("href")!);
    const words = link.innerText?.trim();
    const more = links && address && words && webAddress(words) !== address ? ` <${address}>` : "";
    const text = page.createTextNode(more);
    link.after(text);
    return text;
  });
  const text = page.body.innerText ?? "";
  for (const one of added) one.remove();
  return text;
}
