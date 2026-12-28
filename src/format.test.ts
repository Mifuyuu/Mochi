import { expect, test } from "vitest";

import { claimed, fileSize, names, recipients, sender, shortDate, wrong } from "./format";
import { people } from "./recipients";

test("names are taken from addresses", () => {
  expect(names("Mali <mali@example.com>")).toBe("Mali");
  expect(names('"Suwan, Mali" <mali@example.com>, <b@example.com>, c@example.com')).toBe(
    "Suwan, Mali, b@example.com, c@example.com",
  );
  expect(names("")).toBe("");
});

test("a name cannot pass for the address of a sender", () => {
  const evil = "x@evil.example";
  for (const name of ['"PayPal <service@paypal.com>"', "PayPal <service@paypal.com>", '"service@paypal.com, \\"Help\\""', "service＠paypal.com"]) {
    expect(sender(`${name} <${evil}>`).address).toBe(evil);
    expect(claimed(`${name} <${evil}>`)).toBe("service@paypal.com");
  }
  // What is not clear is shown whole.
  for (const odd of [`${evil} (<service@paypal.com>)`, '"<service@paypal.com>"@evil.example']) {
    expect(sender(odd).address).toBe(odd);
  }
  expect(sender("Mali <mali@example.com>")).toEqual({ name: "Mali", address: "mali@example.com" });
  expect(sender(evil)).toEqual({ name: evil, address: evil });
  for (const fine of ["Mali <mali@example.com>", evil, `<${evil}>`, "hi@shop.example <no-reply@Mail.shop.example>"]) {
    expect(claimed(fine)).toBeNull();
  }
});

test("dates are as short as they can be", () => {
  const at = (...date: [number, number, number, number, number]) => new Date(...date).getTime() / 1000;
  const now = new Date(2026, 11, 24, 15, 0);
  expect(shortDate(at(2026, 11, 24, 0, 5), now)).toBe("00:05");
  expect(shortDate(at(2026, 11, 23, 23, 59), now)).toBe("Dec 23");
  expect(shortDate(at(2025, 11, 24, 15, 0), now)).toBe("Dec 24, 2025");
});

test("a reply goes to the sender, or to everyone but the user", () => {
  const mail = {
    from: "Mali <mali@example.com>",
    to: 'Me <ME@example.com>, "Suwan, B" <b@example.com>',
    replyTo: "",
    cc: "c@example.com, mali@example.com",
  };
  const own = "me@example.com";
  expect(recipients(mail, own, false)).toEqual({ to: "Mali <mali@example.com>", cc: "" });
  expect(recipients(mail, own, true)).toEqual({
    to: 'Mali <mali@example.com>, "Suwan, B" <b@example.com>',
    cc: "c@example.com",
  });
  expect(recipients({ ...mail, replyTo: "list@example.com" }, own, false).to).toBe("list@example.com");
  // To one's own message.
  expect(recipients({ ...mail, from: own }, own, false).to).toBe('"Suwan, B" <b@example.com>');
  expect(recipients({ from: own, to: own, replyTo: "", cc: "" }, own, true)).toEqual({ to: own, cc: "" });
});

test("sizes of files are short", () => {
  expect([0, 999, 1500, 812_000, 1_300_000, 26_214_400].map(fileSize)).toEqual([
    "0 B", "999 B", "1.5 KB", "793 KB", "1.2 MB", "25 MB",
  ]);
});

test("what is no address is found in a list", () => {
  expect(wrong('Mali <mali@example.com>, "Haddad, Lina" <lina@example.org>, ')).toBeUndefined();
  expect(wrong("mali@example.com, bob")).toBe("bob");
  expect(wrong("Bob <bob@localhost>")).toBe("Bob <bob@localhost>");
});

test("people are those written to and those who wrote, without robots and false senders", () => {
  const mail = (from: string, to = "", more = {}) =>
    ({ id: from + to, from, domain: null, doubtful: false, to, subject: "", preview: "", received: 1, unread: false, starred: false, important: false, inbox: true, spam: false, trashed: false, ...more });
  const sent = [mail("me@x.org", "b@x.org, Me <ME@x.org>, undisclosed-recipients:;")];
  const received = [
    mail("Bea <b@x.org>"),
    mail("Shop <no-reply@shop.org>"),
    mail("Bank <a@evil.org>", "", { doubtful: true }),
    mail("Bank <s@evil.org>", "", { spam: true }),
    mail('"help@bank.org" <c@evil.org>'),
    mail("Haddad, Lina <l@x.org>"),
  ];
  expect(people(sent, received, "me@x.org")).toEqual(["Bea <b@x.org>", '"Haddad, Lina" <l@x.org>']);
});
