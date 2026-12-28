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
  ::-webkit-scrollbar { width: 5px; height: 5px; background: #fff; }
  ::-webkit-scrollbar-corner { background: #fff; }
  ::-webkit-scrollbar-thumb { border-radius: 4px; background: var(--bar, transparent); }
  ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { background: #737373; }
  html:hover { --bar: #bbb; }
  /* The dark theme turns the colors of the whole frame around, and this turns pictures back.
     shortcut: strong yellow and blue come back paler, to be replaced by changing single colors if people mind. */
  @media (prefers-color-scheme: dark) {
    html:not([data-original]) img { filter: invert(1) hue-rotate(180deg); }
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
  // All get their light colors, which the dark theme then turns around.
  for (const style of content.querySelectorAll("style")) {
    style.textContent = style.textContent!
      .replace(/prefers-color-scheme\s*:\s*dark/gi, "max-width: 0")
      .replace(/prefers-color-scheme\s*:\s*light/gi, "min-width: 0");
  }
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

/** Whether a message is dark by itself, from what is behind the middle of the part that shows first. */
export function isDark(page: Document): boolean {
  const { clientWidth, clientHeight } = page.documentElement;
  const dark = [0.2, 0.5, 0.8].filter((at) => {
    let one = page.elementFromPoint?.(clientWidth / 2, clientHeight * at) ?? null;
    for (; one; one = one.parentElement) {
      const [red = 0, green = 0, blue = 0, solid = 1] = (getComputedStyle(one).backgroundColor.match(/[\d.]+/g) ?? ["0", "0", "0", "0"]).map(Number);
      if (solid > 0.5) return red * 0.3 + green * 0.59 + blue * 0.11 < 100;
    }
    return false;
  });
  return dark.length > 1;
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
