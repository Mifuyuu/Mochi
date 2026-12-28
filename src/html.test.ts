import { expect, test } from "vitest";

import { isDark, safeHtml, splitLinks, webAddress } from "./html";

const safe = (text: string, pictures: Parameters<typeof safeHtml>[0]["pictures"] = []) => {
  const page = safeHtml({ html: true, text, pictures, files: [], replyTo: "", cc: "" });
  return { content: page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>")), page };
};

test("nothing that runs, loads or submits is left", () => {
  const { content } = safe(`<style>p{color:red}</style><p onclick="x()" style="color:blue">Hi</p>
    <script>x()</script><svg><script>x()</script></svg><iframe src="https://x.org"></iframe>
    <form action="https://x.org"><input name="password"></form><meta http-equiv="refresh" content="0;https://x.org">
    <link rel="stylesheet" href="https://x.org"><base href="https://x.org"><a href="javascript:x()">a</a>
    <img src="x" onerror="x()"><video src="https://x.org/v"></video><table background="https://x.org/b"></table>`);
  expect(content).toContain("<style>p{color:red}</style>");
  expect(content).toContain('<p style="color:blue">Hi</p>');
  expect(content).not.toMatch(/x\(\)|x\.org|<(script|iframe|form|input|meta|link|base|video|svg)/);
});

test("the page forbids what the cleaning could miss", () => {
  expect(safe("").page).toContain("default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'");
});

test("pictures wait for who may load them", () => {
  const picture = (cid: string) => ({ cid, name: `"${cid}" <b>`, part: "p", data: null });
  const { content } = safe(
    `<img src="cid:a%40b"><img src="//x.org/1.png" srcset="https://x.org/2.png 2x"><img src="data:image/png;base64,AA=="><img src="file:///c:/x.png" data-part="7">`,
    [picture("z"), picture("a@b")],
  );
  const images = [...new DOMParser().parseFromString(content, "text/html").images];
  expect(images.map((image) => image.getAttribute("src"))).toEqual([null, null, "data:image/png;base64,AA==", null, null]);
  expect(images.map((image) => ({ ...image.dataset }))).toEqual([
    { part: "1" },
    { web: "https://x.org/1.png" },
    {},
    {},
    // Not in the text, so it comes last.
    { part: "0" },
  ]);
  expect(images[4]!.alt).toBe('"z" <b>');
});

test("pictures too small to see are not loaded", () => {
  const loads = (attributes: string) => safe(`<img src="https://x.org/1" ${attributes}>`).content.includes("data-web");
  for (const tracker of ['width="1" height="1"', 'width="0" height="0"', 'style="width:1px;height:1px"', 'width="600" height="1" style="width:2px"']) {
    expect(loads(tracker), tracker).toBe(false);
  }
  for (const picture of ["", 'width="600" height="1"', 'style="width:1em;height:1em"', 'width="100%" height="1"', 'width="1"']) {
    expect(loads(picture), picture).toBe(true);
  }
});

test("only web addresses can be opened", () => {
  expect(webAddress(" HTTPS://X.org ")).toBe("https://x.org/");
  for (const address of ["javascript:x()", "file:///c:/x", "x.org", "mailto:a@b", ""]) {
    expect(webAddress(address)).toBe(null);
  }
});

test("links in plain text end where the address does", () => {
  const links = (text: string) => splitLinks(text).filter((_, i) => i % 2 === 1);
  expect(links("ดู https://x.org/a?b=1&c. (หรือ http://y.org/z) <https://z.org>")).toEqual([
    "https://x.org/a?b=1&c",
    "http://y.org/z",
    "https://z.org",
  ]);
  expect(links("https://w.org/Mochi_(food), https://w.org/a_(b)/c")).toEqual([
    "https://w.org/Mochi_(food)",
    "https://w.org/a_(b)/c",
  ]);
  expect(links("ftp://x https://")).toEqual([]);
});

test("a message always has its light colors, as the dark theme turns them around", () => {
  const { content } = safe(`<style>@media (prefers-color-scheme:dark){p{color:#fff}} @media (Prefers-Color-Scheme: light) and (min-width: 9px){p{color:#000}}</style><p>prefers-color-scheme: dark</p>`);
  expect(content).toContain("@media (max-width: 0){p{color:#fff}} @media (min-width: 0) and (min-width: 9px){p{color:#000}}");
  expect(content).toContain("<p>prefers-color-scheme: dark</p>");
});

test("a message that is dark by itself is known by what is behind its middle", () => {
  const dark = (html: string) => {
    const page = document.implementation.createHTMLDocument();
    page.body.innerHTML = html;
    document.body.innerHTML = html;
    page.elementFromPoint = () => document.querySelector("b");
    return isDark(page);
  };
  expect(dark('<div style="background:#1b2838"><p><b>Sale</b></p></div>')).toBe(true);
  expect(dark('<div style="background:#1b2838"><p style="background:#fff"><b>Sale</b></p></div>')).toBe(false);
  expect(dark('<div style="background:rgba(0,0,0,.1)"><b>Sale</b></div>')).toBe(false);
  expect(dark("<b>Sale</b>")).toBe(false);
});
