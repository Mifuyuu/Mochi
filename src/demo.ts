import type { Body, Message } from "./api";
import { type Mock, start } from "./mock";

/** The mochi of the bakery, in one of its colors. */
const mochi = (place: string, fill: string, line: string, more = "") =>
  `<g transform="${place}"><ellipse cx="32" cy="55" rx="29" ry="3.4" fill="#7a4a1e" opacity=".16"/><path d="M32 10C48 10 60 21 60 37C60 50 52 54 32 54C12 54 4 50 4 37C4 21 16 10 32 10Z" fill="${fill}" stroke="${line}" stroke-width="1.6"/><path d="M13 24.5q3.2-6 9.5-8.3" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>${more}</g>`;
const svg = (box: string, inside: string) =>
  `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box}">${inside}</svg>`)}`;
const SESAME = [[24, 30], [33, 26], [41, 32], [29, 38], [38, 42]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.3" fill="#5a3820"/>`).join("");
const ART = svg(
  "520 190",
  `<rect width="520" height="190" rx="14" fill="#fff3d9"/><rect y="150" width="520" height="40" fill="#f6dcae"/>${mochi("translate(50 42) scale(1.95)", "#f9c9cf", "#d98a94")}${mochi("translate(196 34) scale(2.1)", "#d9d5cf", "#8f877c", SESAME)}${mochi("translate(350 42) scale(1.95)", "#fde58f", "#d8ab3a")}`,
);
const LOGO = svg("64 64", '<rect width="64" height="64" fill="#f9c9cf"/><path d="M32 16C44 16 53 24 53 36C53 46 47 49 32 49C17 49 11 46 11 36C11 24 20 16 32 16Z" fill="#fff3d9" stroke="#d98a94" stroke-width="2"/>');
const BAKERY = `<div style="max-width:470px;font:15px/1.6 Georgia,serif;color:#4a3520"><img src="cid:art" width="470"><h1 style="font-size:25px;margin:18px 0 6px;color:#3b2714">Three new mochi for winter</h1><p style="margin:0 0 14px">Strawberry, black sesame and yuzu, made every morning until the last one is gone. Come before ten for the warm ones.</p><p style="margin:0 0 18px"><a href="https://littlebakery.example/order" style="background:#5a3820;color:#fff3d9;padding:9px 18px;border-radius:8px;text-decoration:none">Reserve a box</a></p><p style="margin:0">See you soon,<br>Hana and the ovens</p></div>`;

/** Mochi to try on the website: `npm run demo` puts it there. Everything in it is made up. */
export function startDemo() {
  const now = Math.floor(Date.now() / 1000);
  const bodies: Record<string, Body> = {};
  const mail = (account: number, hours: number, from: string, subject: string, preview: string, text: string, more: Partial<Message> = {}, body: Partial<Body> = {}) => {
    const id = `m${Object.keys(bodies).length}`;
    bodies[id] = { html: false, text, pictures: [], files: [], replyTo: "", cc: "", ...body };
    const to = account === 1 ? "me@example.com" : "work@example.com";
    return { id, account, from, domain: null, doubtful: false, to, subject, preview, received: now - Math.round(hours * 3600), unread: false, starred: false, important: false, inbox: true, spam: false, trashed: false, ...more };
  };
  const file = (name: string, size: number, kind = "application/pdf") => ({ files: [{ part: "1", name, kind, size, inText: false }] });
  const inbox: Mock["mail"]["inbox"] = [
    mail(1, 0.3, "The Little Bakery <hello@littlebakery.example>", "Three new mochi for winter", "Strawberry, black sesame and yuzu, made every morning", BAKERY, { unread: true, domain: "littlebakery.example" }, { html: true, pictures: [{ cid: "art", name: "mochi.svg", part: null, data: ART }], ...file("winter-menu.pdf", 348_000) }),
    mail(1, 0.9, "Mali Suwan <mali@example.com>", "Chiang Mai in January?", "I found a small house by the river. Have a look and tell me", "Hi!\n\nI found a small house by the river, ten minutes from the old town:\nhttps://house.example/river\n\nIt is free from the 14th to the 18th. Shall I book it?\n\nMali", { unread: true, starred: true, important: true }, file("house.jpg", 1_840_000, "image/jpeg")),
    mail(1, 1.7, "Noah Lindqvist <noah@example.com>", "Notes from this morning", "Short version: we ship on Tuesday, and Ida owns the checklist", "Short version: we ship on Tuesday, and Ida owns the checklist.\n\nThe long version is that everyone agreed after eleven minutes and then talked about lunch.\n\nNoah", { unread: true }),
    mail(1, 2.6, "Riverside Library <desk@library.example>", "Your book is ready to collect", "The Salt Path is held for you until 2 January", "Hello Sam,\n\nThe Salt Path is held for you at the front desk until 2 January. Bring your card.\n\nWe close at six, and at four on Saturdays.\n\nRiverside Library"),
    mail(1, 5, "Ploy <ploy@example.com>", "รูปจากงานเมื่อวาน", "เลือกมาให้แล้วสิบรูป ชอบรูปไหนบอกนะ", "เลือกมาให้แล้วสิบรูป ชอบรูปไหนบอกนะ เดี๋ยวส่งไฟล์ใหญ่ให้\n\nรูปที่เค้กหล่นไม่ได้ใส่มา แต่เก็บไว้แล้ว\n\nพลอย"),
    mail(1, 27, "Power Company <bill@power.example>", "Your bill for December", "The amount is 812.50 baht, due on 5 January", "The amount is 812.50 baht, due on 5 January.\n\nYou used 9% less than in December last year. Thank you.", { starred: true, important: true }, file("bill-december.pdf", 96_000)),
    mail(1, 30, "Ida Berg <ida@example.com>", "Re: Checklist for Tuesday", "Done, except the last two. Can you take the icons?", "Done, except the last two. Can you take the icons? I will do the release notes tonight.\n\nIda"),
    mail(1, 49, "Green Line Rail <tickets@rail.example>", "Your tickets to Chiang Mai", "2 seats, coach 4. Show this message at the gate", "2 seats, coach 4, by the window.\nShow this message at the gate.\n\nLeaves on 14 January at 18:10.", {}, file("tickets.pdf", 210_000)),
    mail(1, 74, "Photo Club <club@photos.example>", "January theme: small things", "Send up to three pictures before the 20th", "The theme for January is small things.\n\nSend up to three pictures before the 20th. Crumbs count."),
    mail(1, 98, "Dad <dad@example.com>", "The lemon tree", "It has eleven lemons now. Your mother counted", "It has eleven lemons now. Your mother counted. I had said ten.\n\nCome and get some before the birds do.\n\nDad", { starred: true, important: true }),
    mail(1, 122, "Bike Workshop <shop@bikes.example>", "Your bike is ready", "New chain and brake pads. We are open until six", "New chain and brake pads, and the squeak is gone.\n\nWe are open until six."),
    mail(1, 146, "Mali Suwan <mali@example.com>", "Soup recipe", "The secret is to roast the garlic first", "The secret is to roast the garlic first. A whole head of it.\n\nThen everything else, slowly, until the kitchen smells right.\n\nMali"),
    mail(1, 8, "Power Company <security@pay-now.example>", "Your power is cut off today", "Pay within two hours at the link below", "Pay within two hours at the link below:\nhttps://pay-now.example/bill", { spam: true, inbox: false, doubtful: true, unread: true }),
    mail(1, 400, "Riverside Library <desk@library.example>", "Thank you for bringing it back", "Three days early, too", "Three days early, too. We noticed.\n\nRiverside Library", { inbox: false }),
    mail(2, 0.6, "Juno Park <juno@studio.example>", "Second round of the logo", "Two versions. I like the rounder one", "Two versions are attached. I like the rounder one, but the client has not seen it yet.\n\nJuno", { unread: true, important: true }, file("logo-round-2.pdf", 1_200_000)),
    mail(2, 4, "Ida Berg <ida@example.com>", "Room for Tuesday", "The small one is free from two to three", "The small one is free from two to three. I have booked it, and the good chairs.\n\nIda"),
    mail(2, 26, "Print Shop <orders@print.example>", "Your posters are printed", "Forty of them, ready from noon", "Forty posters, ready from noon. Bring something to roll them in."),
    mail(2, 52, "Accounts <accounts@studio.example>", "Invoice 118 is paid", "It arrived this morning", "Invoice 118 is paid. It arrived this morning.", { starred: true }),
  ];
  const sent = [
    mail(1, 28, "me@example.com", "Checklist for Tuesday", "Here is what is left", "Here is what is left:\n\n1. Icons\n2. Release notes\n3. Cake\n\nSam", { to: "Ida Berg <ida@example.com>", inbox: false }),
    mail(2, 80, "work@example.com", "Invoice 118", "For the posters, as agreed", "For the posters, as agreed.\n\nSam", { to: "Accounts <accounts@studio.example>", inbox: false }),
  ];
  start({ mail: { inbox, sent }, bodies, brands: { "littlebakery.example": { domain: "littlebakery.example", logo: LOGO } } });

  // Until someone presses in it, the wheel moves the website and not what is in here.
  const page = document.documentElement;
  page.classList.add("untouched");
  addEventListener("pointerdown", () => page.classList.remove("untouched"), true);
  parent.document.addEventListener("pointerdown", () => page.classList.add("untouched"));

  // It begins like the picture that it takes the place of.
  const watch = new MutationObserver(() => {
    const first = document.querySelector<HTMLElement>("[role=option]");
    if (!first) return;
    watch.disconnect();
    first.click();
    // For `page.js` of the website, once the message is there too.
    setTimeout(() => window.frameElement?.dispatchEvent(new Event("ready")), 600);
  });
  watch.observe(document.body, { childList: true, subtree: true });
}
