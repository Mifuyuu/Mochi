import { expect, test } from "vitest";

import { asHtml, asText, clean, outgoing } from "./rich-text";

test("only formatting is left of what is pasted", () => {
  const pasted = `<!--StartFragment--><style>p{color:red}</style><h1 class="x" style="color:red">Title</h1><script>x()</script>
    <p onclick="x()">A <span style="color:red">red</span> <b>word</b><img src="https://x.org/p.png" onerror="x()"></p>
    <a href="javascript:x()">bad</a><a href="https://x.org/" target="_blank">good</a><iframe src="https://x.org"></iframe><input name="a">`;
  const html = clean(pasted);
  expect(html).not.toMatch(/x\(\)|style|class|script|img|iframe|input|target|onclick|h1/);
  expect(html).toContain("<div>Title</div>");
  expect(html).toContain("<p>A red <b>word</b></p>");
  expect(html).toContain('<a>bad</a><a href="https://x.org/">good</a>');
  expect(clean('<b style="font-weight:normal"><i>Docs</i></b>')).toBe("<i>Docs</i>");
  expect(asText(clean("<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>"))).toMatch(/^a b ?\nc ?$/);
  expect(asText(clean("<pre>a\n  b</pre>"))).toBe("a\n  b");
});

test("plain text comes back as it was", () => {
  for (const text of ["", "Hi", "\n\nOn Monday, <b@x.org> wrote:\n> a\n> \n> > b & c\n> d\n", "a  b\n   c", "> only", "สวัสดี\n\nMe"]) {
    expect(asText(asHtml(text))).toBe(text);
    // Such mail goes out without HTML.
    expect(outgoing(asHtml(text))).toEqual({ text, html: "" });
  }
  // The first line of an editor has nothing around it.
  expect(asText("Hi<div>there</div><div><br></div><div>Me<br></div>")).toBe("Hi\nthere\n\nMe");
});

test("formatting has a plain form", () => {
  const list = "<div>To <u>buy</u>:</div><ul><li>egg</li><li><b>rice</b><ol><li>white</li><li>red</li></ol></li></ul><ol><li>one</li><ul><li>in</li></ul></ol>";
  const { text, html } = outgoing(`${list}<blockquote><div>q</div></blockquote>`);
  expect(text).toBe("To buy:\n- egg\n- rice\n  1. white\n  2. red\n1. one\n  - in\n> q");
  expect(html).toContain(list);
  expect(html).toContain('<blockquote style="');
  const link = (href: string, words: string) => outgoing(`<a href="${href}">${words}</a>`).text;
  expect(link("https://x.org/a", "here")).toBe("here <https://x.org/a>");
  expect(link("https://x.org/", "https://x.org")).toBe("https://x.org");
  expect(link("mailto:a@x.org", "a@x.org")).toBe("a@x.org");
});
