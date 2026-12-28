import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Problem } from "./api";
import { App } from "./app";
import { UNDO } from "./composer";
import { type Mock, start } from "./mock";
import { queries } from "./queries";
import { asText } from "./rich-text";
import { asksFor } from "./search";
import { melt, squeak } from "./sound";

vi.mock("./sound", () => ({ melt: vi.fn(), squeak: vi.fn() }));

UNDO.wait = 0;

/** Brings the end of the list into view. */
let reachEnd: () => void;

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        reachEnd = () => seen([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  // Vitest cannot read the blobs of jsdom.
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => {};
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // jsdom cannot format text.
  document.execCommand = vi.fn(() => true);
  document.queryCommandState = () => false;
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = vi.fn(() => ({ cancel() {} }) as Animation);
});

afterEach(() => {
  UNDO.wait = 0;
  // They would show again in the next test.
  toast.dismiss();
  cleanup();
  localStorage.clear();
});

function open(changes: Partial<Mock> = {}) {
  const mock = start(changes);
  render(
    <QueryClientProvider client={new QueryClient(queries)}>
      <App />
    </QueryClientProvider>,
  );
  const calls = (command: string) => mock.calls.filter(([c]) => c === command).map(([, args]) => args);
  return { mock, calls, user: userEvent.setup() };
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });
/** Above the open message. */
const tool = async (name: string) => within(await screen.findByRole("article")).getByRole("button", { name });
const message = (name: RegExp) => screen.findByRole("option", { name });
/** Where a message in the list is selected. */
const tick = (row: HTMLElement) => row.querySelector("[data-slot=tooltip-trigger]")!;

test("the first account is added with Google", async () => {
  const { calls, user } = open({ accounts: [] });
  await user.click(await button("Sign in with Google"));
  await message(/Three new mochi/);
  expect(calls("sign_in")).toEqual([{ email: null }]);
  expect(calls("page")).toEqual([{ account: 9, folder: "inbox", next: null }]);
});

test("a sign-in can be cancelled, and its answer is then ignored", async () => {
  let fail = (_: Problem) => {};
  const failing = { sign_in: new Promise<Problem>((resolve) => (fail = resolve)) };
  const { calls, user } = open({ accounts: [], failing });
  await user.click(await button("Sign in with Google"));
  await user.click(await button("Cancel"));
  await button("Sign in with Google");
  expect(calls("cancel_sign_in")).toHaveLength(1);
  await act(async () => fail({ signedOut: false, message: "Cancelled" }));
  expect(screen.queryByText("Cancelled")).toBeNull();
});

test("opening a message shows it and marks it as read", async () => {
  const { calls, user } = open();
  await screen.findByText("2+ unread");
  await user.click(await message(/เชียงใหม่/));
  await screen.findByText(/ถ้าว่างบอกด้วยนะ/);
  await screen.findByText("1+ unread");
  expect(calls("change")).toEqual([{ account: 1, ids: ["trip"], change: { unread: false } }]);
  // The keys go on from there, and the first link is the address itself.
  await user.click(screen.getByRole("link", { name: "https://hotel.example/booking" }));
  expect(calls("open_link")).toEqual([{ address: "https://hotel.example/booking" }]);
  screen.getByRole("listbox").focus();
  await user.keyboard("{ArrowDown}");
  await screen.findByRole("heading", { name: "Three new mochi for winter" });
});

test("HTML is shown apart, without scripts, with its pictures, and its links ask first", async () => {
  const { calls, user } = open();
  await user.click(await message(/Three new mochi/));
  const frame = (await screen.findByTitle("Message")) as HTMLIFrameElement;
  expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
  // jsdom does not load what `srcdoc` holds.
  const mail = frame.contentDocument!;
  mail.write(frame.srcdoc);
  mail.close();
  // Nor does it know what can be seen.
  mail.querySelector<HTMLElement & { checkVisibility: unknown }>(".end img")!.checkVisibility = () => false;
  fireEvent.load(frame);
  await waitFor(() => expect(mail.images[0]!.src).toMatch(/^data:image\/svg/));

  // Those on the web only when asked, as they tell the sender.
  const show = await button("Show pictures");
  expect(calls("web_picture")).toEqual([]);
  await user.click(show);
  await waitFor(() => {
    expect(calls("web_picture")).toEqual([{ address: "https://bakery.example/banner.png" }]);
  });
  expect(screen.queryByRole("button", { name: "Show pictures" })).toBeNull();

  act(() => mail.querySelector("a")!.click());
  const dialog = await screen.findByRole("alertdialog", { name: "Open bakery.example?" });
  expect(calls("open_link")).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Open in browser" }));
  expect(calls("open_link")).toEqual([{ address: "https://bakery.example/order" }]);
});

test("a false sender is told, and a link that hides its site asks first", async () => {
  const { mock, calls, user } = open();
  const [trip, news] = mock.mail.inbox;
  trip!.from = '"PayPal <service@paypal.com>" <x@evil.example>';
  news!.doubtful = true;
  const link = "https://www.paypal.com@evil.example/";
  mock.bodies.trip!.text = `Log in at ${link} now`;
  await user.click(await message(/ไปเชียงใหม่/));
  const note = await screen.findByRole("note");
  expect(note.textContent).toContain("contains “service@paypal.com”, but the message came from x@evil.example.");
  screen.getByText("From x@evil.example");
  await user.click(await screen.findByRole("link", { name: link }));
  await screen.findByRole("alertdialog", { name: "Open evil.example?" });
  expect(calls("open_link")).toEqual([]);
  await user.click(await button("Cancel"));

  await user.click(await message(/Three new mochi/));
  await screen.findByText(/could not confirm that this message is from news@bakery.example/);
});

test("Mochi offers a newer version, but not while a message is written", async () => {
  const { calls, user } = open({ newer: "9.1.0" });
  await user.click(await button("New message"));
  await user.click(await button("Update to 9.1.0"));
  await screen.findByText("Send or discard the message you are writing first.");
  expect(calls("update")).toEqual([]);
  await user.click(await button("Discard"));
  await user.click(await button("Update to 9.1.0"));
  await waitFor(() => expect(calls("update")).toHaveLength(1));
});

test("Settings tell the version, look for a newer one, and turn that off", async () => {
  const { mock, calls, user } = open({ updates: false });
  await user.click(await button("Settings"));
  await screen.findByText(/^Mochi \d+\.\d+\.\d+$/);
  await screen.findByText("Not checked for a new version yet.");
  expect(calls("newer")).toEqual([]);
  const check = await button("Check for updates");
  await user.click(check);
  await screen.findByText(/^This is the newest version/);
  mock.failing.newer = { signedOut: false, message: "No connection" };
  await user.click(check);
  await screen.findByText("No connection");
  delete mock.failing.newer;
  mock.newer = "9.1.0";
  await user.click(check);
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Update to 9.1.0" })).toHaveLength(2));

  await user.click(await screen.findByRole("switch", { name: "Update automatically" }));
  await waitFor(() => expect(calls("set_updates")).toEqual([{ on: true }]));
});

test("more messages load at the end, and again after a failure", async () => {
  const { mock, calls, user } = open();
  await message(/Older message 1 /);
  mock.failing.page = { signedOut: false, message: "Offline" };
  act(() => reachEnd());
  await screen.findByText("Could not load more.");
  delete mock.failing.page;
  await user.click(await button("Try again"));
  await message(/Older message 70/);
  expect(calls("page").map(({ next }) => next)).toEqual([null, "50", "50"]);
  expect(screen.getAllByRole("option")).toHaveLength(73);

  // Refreshing starts over with one page.
  await user.click(await button("Refresh"));
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(50));
  expect(calls("page")).toHaveLength(4);
});

test("an account that is signed out can sign in again", async () => {
  const problem = { signedOut: true, message: "Google signed this account out." };
  const { mock, calls, user } = open({ failing: { page: problem } });
  await screen.findByText(problem.message);
  delete mock.failing.page;
  await user.click(await button("Sign in again"));
  await waitFor(() => expect(calls("sign_in")).toEqual([{ email: "me@example.com" }]));
  await message(/Three new mochi/);
});

test("an account is signed out only after a question", async () => {
  const { calls, user } = open();
  await user.click(await button("Settings"));
  await user.click(await button("Sign out of me@example.com"));
  const dialog = await screen.findByRole("alertdialog", { name: /me@example.com/ });
  expect(calls("remove")).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Sam Rivera" })).toBeNull());
  expect(calls("remove")).toEqual([{ account: 1 }]);
  await waitFor(() => expect(calls("page").at(-1)).toMatchObject({ account: 2 }));
});

test("an account shows its name and picture, and asks for them if it has none", async () => {
  const picture = "data:image/png;base64,MQ==";
  const account = { name: "Sam", picture, notify: true, ai: true, signature: "" };
  const { mock, calls, user } = open({
    accounts: [
      { ...account, id: 1, email: "me@example.com" },
      { ...account, id: 2, email: "work@example.com" },
      { ...account, id: 3, email: "old@example.com", name: "", picture: "" },
    ],
  });
  // Two with the same name are told apart.
  const first = await button(/^Sam\s*me@example.com$/);
  expect(first.querySelector("img")!.src).toBe(picture);
  await button("old@example.com");
  await user.click(await button("Settings"));
  screen.getAllByText("work@example.com", { selector: "p" });
  mock.accounts[2] = { ...account, id: 3, email: "old@example.com", name: "Old" };
  await user.click(await button("Sign in again to show its name and picture"));
  expect(calls("sign_in")).toEqual([{ email: "old@example.com" }]);
  await button("Old");
});

test("the theme is chosen in the settings", async () => {
  const { calls, user } = open();
  await user.click(await button("Settings"));
  const theme = async (name: string) => (await screen.findByRole("radio", { name })) as HTMLInputElement;
  await waitFor(async () => expect((await theme("System")).checked).toBe(true));
  for (const name of ["Dark", "Light", "System"]) {
    await user.click(await theme(name));
    await waitFor(async () => expect((await theme(name)).checked && !(await theme(name)).disabled).toBe(true));
  }
  expect(calls("set_theme").map(({ theme }) => theme)).toEqual(["dark", "light", "system"]);
});

test("pictures from the web can always be shown", async () => {
  const { mock, calls, user } = open();
  await user.click(await button("Settings"));
  await user.click(await screen.findByRole("switch", { name: "Always show pictures from the web" }));
  await waitFor(() => expect(mock.pictures).toBe(true));
  await user.click(await button(/^Inbox/));
  await user.click(await message(/Three new mochi/));
  const frame = (await screen.findByTitle("Message")) as HTMLIFrameElement;
  frame.contentDocument!.write(frame.srcdoc);
  frame.contentDocument!.close();
  fireEvent.load(frame);
  await waitFor(() => expect(calls("web_picture")).not.toEqual([]));
  expect(screen.queryByRole("button", { name: "Show pictures" })).toBeNull();
});

test("notifications are chosen for all accounts and for each", async () => {
  const { mock, calls, user } = open();
  await user.click(await button("Settings"));
  const toggle = (name: string) => screen.findByRole("switch", { name });
  await user.click(await button("Notify about work@example.com"));
  await waitFor(() => expect(mock.accounts.map(({ notify }) => notify)).toEqual([true, false]));
  expect((await button("Notify about work@example.com")).getAttribute("aria-pressed")).toBe("false");

  // One that cannot be saved goes back.
  mock.failing.set_notifications = { signedOut: false, message: "Disk full" };
  await user.click(await toggle("Notify about new mail"));
  await screen.findByText("Disk full");
  await waitFor(async () => expect((await toggle("Notify about new mail")).getAttribute("aria-checked")).toBe("true"));
  delete mock.failing.set_notifications;
  await user.click(await toggle("Notify about new mail"));
  await waitFor(() => expect(mock.notifications).toBe(false));
  // The choice for each account is kept, but has no effect now.
  expect((await button("Notify about me@example.com")).hasAttribute("disabled")).toBe(true);
  expect(calls("set_account_notify")).toEqual([{ account: 2, notify: false }]);
  await user.click(await button(/^Inbox/));
  await message(/Three new mochi/);
});

test("starting with the computer is chosen in the settings", async () => {
  const { mock, user } = open();
  await user.click(await button("Settings"));
  const toggle = await screen.findByRole("switch", { name: "Start with the computer" });
  await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await user.click(toggle);
  await waitFor(() => expect(mock.autostart).toBe(true));
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});

test("new mail joins the list, and its notification opens it", async () => {
  const { mock, calls, user } = open();
  mock.mail.inbox.forEach((message) => (message.unread = false));
  await button("Mochi, asleep");
  const fresh = { ...mock.mail.inbox[0]!, id: "fresh", subject: "Just now", unread: true };
  await act(() => emit("news", { account: 1, messages: [fresh], changes: [], elsewhere: false, lost: false }));
  await message(/Just now/);
  expect(screen.getAllByRole("option")[0]!.textContent).toContain("Just now");
  // It wakes up.
  await button("Mochi");
  expect(calls("page")).toHaveLength(1);

  await user.click(await button("Settings"));
  await act(() => emit("open-mail", { account: 2, message: fresh }));
  await screen.findByRole("heading", { name: "Just now" });
  expect(calls("body")).toEqual([{ account: 2, id: "fresh" }]);
});

test("what is changed elsewhere shows by itself", async () => {
  const { mock, calls, user } = open();
  const stay = { unread: null, starred: null, important: null, inbox: null, spam: null, trashed: null };
  const news = (more: object) => act(() => emit("news", { account: 1, messages: [], changes: [], elsewhere: false, lost: false, ...more }));
  await message(/เชียงใหม่/);
  await user.click(await button(/^Archive/));
  await waitFor(() => expect(calls("page")).toHaveLength(2));
  await user.click(await button(/^Inbox/));
  const inbox = async () => (await screen.findByRole("button", { name: /^Inbox/ })).textContent;
  expect(await inbox()).toContain("2");

  // Read on a phone, and then archived.
  await news({ changes: [["news", { ...stay, unread: false }]] });
  await waitFor(async () => expect(await inbox()).toContain("1"));
  await message(/Three new mochi/);
  await news({ changes: [["news", { ...stay, inbox: true }], ["news", { ...stay, inbox: false }]] });
  await waitFor(() => expect(screen.queryByRole("option", { name: /Three new mochi/ })).toBeNull());
  await user.click(await button(/^Archive/));
  await message(/Three new mochi/);
  // What shows already is not asked for again.
  expect(calls("page")).toHaveLength(2);

  // Something was sent, which this window does not know, so other folders are loaded when they are opened.
  await news({ elsewhere: true });
  expect(calls("page")).toHaveLength(2);
  await user.click(await button(/^Inbox/));
  await waitFor(() => expect(calls("page")).toHaveLength(3));

  // One that no list has comes to this one.
  mock.mail.inbox.unshift({ ...mock.mail.inbox[0]!, id: "back", subject: "Back again" });
  await news({ changes: [["back", { ...stay, inbox: true }]] });
  await message(/Back again/);
  expect(calls("page")).toHaveLength(4);
  await news({ lost: true });
  await waitFor(() => expect(calls("page")).toHaveLength(5));
});

test("AI apps get the mail only when allowed, and are told how to connect", async () => {
  const { mock, user } = open();
  await user.click(await button("Settings"));
  const choice = async (name: string) => within(await screen.findByRole("radiogroup", { name: "Let AI apps use your mail" })).getByRole<HTMLInputElement>("radio", { name });
  await waitFor(async () => expect((await choice("Off")).checked).toBe(true));
  expect(screen.queryByRole("button", { name: "Copy command" })).toBeNull();
  await user.click(await choice("Read"));
  await waitFor(() => expect(mock.ai).toBe("read"));
  const make = async (name: string) => {
    await user.click(await button("New key"));
    await user.type(await screen.findByRole("textbox", { name: "Name of the key" }), `${name}{Enter}`);
  };
  await make("Claude Code");
  await user.click(await button("Copy command"));
  expect(await navigator.clipboard.readText()).toMatch(/^claude mcp add --env MOCHI_KEY=mochi_key1 --scope user mochi -- "C:.*mochi\.exe" --mcp$/);
  await user.click(await button("Copy settings"));
  expect(JSON.parse(await navigator.clipboard.readText()).mcpServers.mochi).toMatchObject({ args: ["--mcp"], env: { MOCHI_KEY: "mochi_key1" } });
  await user.click(await button("Done"));
  // Not to be seen again.
  await screen.findByRole("row", { name: /^Claude Code mochi_…key1 .* Never/ });
  expect(screen.queryByText("mochi_key1")).toBeNull();
  await make("Cursor");
  await user.click(await button("Copy key"));
  expect(await navigator.clipboard.readText()).toBe("mochi_key2");
  await user.click(await button("Done"));
  await user.click(await button("Delete the key Claude Code"));
  await user.click(await button("Delete"));
  await waitFor(() => expect(screen.queryByRole("row", { name: /^Claude Code/ })).toBeNull());
  expect(mock.aiKeys.map(({ name }) => name)).toEqual(["Cursor"]);
  await waitFor(async () => expect((await choice("Off")).disabled).toBe(false));
  await user.click(await choice("Off"));
  await waitFor(() => expect(mock.ai).toBe("off"));
  expect(screen.queryByRole("button", { name: "Copy command" })).toBeNull();
});

test("an account can be hidden from AI apps, once they are allowed", async () => {
  const { mock, user } = open();
  await user.click(await button("Settings"));
  await button("Notify about work@example.com");
  expect(screen.queryByRole("button", { name: "Let AI apps see work@example.com" })).toBeNull();
  await user.click(await screen.findByRole("radio", { name: "Read" }));
  const robot = () => button("Let AI apps see work@example.com");
  await waitFor(async () => expect((await robot()).hasAttribute("disabled")).toBe(false));
  expect((await robot()).getAttribute("aria-pressed")).toBe("true");
  await user.click(await robot());
  await waitFor(() => expect(mock.accounts.map(({ ai }) => ai)).toEqual([true, false]));
  expect((await robot()).getAttribute("aria-pressed")).toBe("false");
});

test("AI apps send by themselves only after a question", async () => {
  const { mock, user } = open({ ai: "sort" });
  await user.click(await button("Settings"));
  const choice = (name: string) => screen.findByRole<HTMLInputElement>("radio", { name });
  await waitFor(async () => expect((await choice("Sort")).checked).toBe(true));
  await user.click(await choice("Send"));
  await user.click(await button("Cancel"));
  expect(mock.ai).toBe("sort");
  expect((await choice("Sort")).checked).toBe(true);
  await user.click(await choice("Send"));
  await user.click(await button("Let them send"));
  await waitFor(() => expect(mock.ai).toBe("send"));
});

test("what an AI app wrote waits until the user opens it, and is sent only by them", async () => {
  const draft = { to: "mali@example.com", cc: "", subject: "Re: Trip", text: "Yes <b>please</b>", answers: "trip" };
  const { mock, calls, user } = open({
    aiDrafts: [
      { ...draft, id: 1, account: 2 },
      { ...draft, id: 2, account: 1, subject: "Second" },
    ],
  });
  mock.accounts = mock.accounts.map((one) => ({ ...one, signature: `<b>Sign ${one.id}</b>` }));
  const waiting = () => button(/^Written for you/);
  expect((await waiting()).textContent).toBe("Written for you2");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(await waiting());
  const dialog = await screen.findByRole("dialog", { name: "Reply" });
  within(dialog).getByText("from work@example.com");
  // Its tags are only text.
  expect(asText(screen.getByLabelText("Message").innerHTML)).toMatch(/^Yes <b>please<\/b>\n/);
  await waitFor(() => expect(mock.aiDrafts.map(({ id }) => id)).toEqual([2]));
  // Kept as the message being written, so that closing the window does not lose it.
  expect(mock.draft).toContain("Re: Trip");
  // The next one waits for this one.
  await user.click(await waiting());
  expect(mock.aiDrafts).toHaveLength(1);
  expect(calls("send")).toEqual([]);
  await user.click(await button("Discard"));
  await screen.findByRole("alertdialog", { name: "Discard this message?" });
});

test("archived and deleted messages leave the list, and can come back", async () => {
  const { calls, user } = open();
  await user.click(await message(/Three new mochi/));
  await user.click(await tool("Archive"));
  await waitFor(() => expect(screen.queryByRole("option", { name: /Three new mochi/ })).toBeNull());
  await screen.findByRole("heading", { name: "No message selected" });
  await user.click(await button("Undo"));
  await message(/Three new mochi/);
  // In its old place.
  expect(screen.getAllByRole("option")[1]!.textContent).toContain("Three new mochi");

  await user.click(await message(/Your bill/));
  await user.click(await button("Delete"));
  await screen.findByText("Moved to Trash");
  await user.click(await button(/^Starred/));
  await screen.findByText("No messages");
  const changes = calls("change").map(({ ids, change }) => [ids, change]);
  expect(changes).toEqual([
    [["news"], { unread: false }],
    [["news"], { inbox: false }],
    [["news"], { inbox: true }],
    [["bill"], { trashed: true, inbox: false }],
  ]);
});

test("a change that fails is taken back", async () => {
  const { mock, user } = open();
  await user.click(await message(/Your bill/));
  mock.failing.change = { signedOut: false, message: "No connection" };
  await user.click(await button("Delete"));
  await screen.findByText("No connection");
  await message(/Your bill/);
  expect(screen.queryByText("Moved to Trash")).toBeNull();
});

test("a message can get a star and be unread again", async () => {
  const { calls, user } = open();
  // Loaded before the star is given.
  await user.click(await button(/^Starred/));
  await message(/Your bill/);
  await user.click(await button(/^Inbox/));
  await user.click(await message(/เชียงใหม่/));
  await screen.findByText("1+ unread");
  await user.click(await button("Star"));
  await waitFor(async () => expect((await button("Star")).getAttribute("aria-pressed")).toBe("true"));
  await user.click(await button("Mark as unread"));
  await screen.findByText("2+ unread");
  await screen.findByRole("heading", { name: "No message selected" });

  await user.click(await button(/^Starred/));
  await user.click(await message(/เชียงใหม่/));
  // It stays until a refresh, in case it was a mistake.
  await user.click(await button("Star"));
  await waitFor(async () => expect((await button("Star")).getAttribute("aria-pressed")).toBe("false"));
  await message(/เชียงใหม่/);
  await user.click(await button("Refresh"));
  await waitFor(() => expect(screen.queryByRole("option", { name: /เชียงใหม่/ })).toBeNull());
  expect(calls("change").map(({ change }) => change)).toEqual([
    { unread: false },
    { starred: true },
    { unread: true },
    { unread: false },
    { starred: false },
  ]);
});

test("messages move between the inbox, the archive, spam and trash", async () => {
  const { calls, user } = open({ pictures: true });
  const gone = () => waitFor(() => expect(screen.queryByRole("option", { name: /Three new/ })).toBeNull());
  // Loaded before anything comes there.
  await user.click(await button("Spam"));
  await screen.findByText(/after 30 days/);
  await screen.findByText("No messages");
  await user.click(await button(/^Inbox/));

  await user.click(await message(/Three new mochi/));
  await user.click(await tool("Mark as important"));
  await screen.findByRole("img", { name: "Important" });
  await user.click(await button("Report spam"));
  await screen.findByText("Moved to Spam");
  await gone();
  await user.click(await button("Spam"));
  await user.click(await message(/Three new mochi/));
  // The setting shows pictures from the web, but not those of spam.
  const frame = (await screen.findByTitle("Message")) as HTMLIFrameElement;
  frame.contentDocument!.write(frame.srcdoc);
  frame.contentDocument!.close();
  fireEvent.load(frame);
  await button("Show pictures");
  expect(calls("web_picture")).toEqual([]);
  await tool("Not spam");
  expect(screen.queryByRole("button", { name: "Report spam" })).toBeNull();
  await user.keyboard("{Delete}");
  await gone();
  await user.click(await button("Trash"));
  await user.click(await message(/Three new mochi/));
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  await user.click(await button("Move to Inbox"));
  await gone();
  await user.click(await button(/^Inbox/));
  await user.click(await message(/Three new mochi/));
  await user.keyboard("e");
  await gone();
  await user.click(await button("Archive"));
  await message(/Three new mochi/);
  expect(calls("change").map(({ change }) => change)).toEqual([
    { unread: false },
    { important: true },
    { spam: true, inbox: false },
    { trashed: true, inbox: false },
    { trashed: false, spam: false, inbox: true },
    { inbox: false },
  ]);
});

test("several messages are selected and changed at once", async () => {
  const { calls, user } = open();
  const rows = () => screen.getAllByRole("option");
  await message(/Your bill/);
  await user.keyboard("{Control>}");
  await user.click(await message(/เชียงใหม่/));
  await user.click(await message(/Your bill/));
  await user.keyboard("{/Control}");
  await screen.findByText("2 selected");
  expect(calls("body")).toEqual([]);
  // Keys do nothing while the user writes.
  await user.type(screen.getByRole("combobox", { name: "Search mail" }), "e{Delete}{Escape}");
  screen.getByRole("listbox").focus();
  await user.keyboard("{Delete}");
  await screen.findByText("2 messages moved to Trash");
  expect(screen.queryByRole("option", { name: /Your bill/ })).toBeNull();
  await user.click(await button("Undo"));
  await message(/Your bill/);

  // From one to another with Shift, and the tick takes one out again.
  await user.click(tick(rows()[0]!));
  await user.keyboard("{Shift>}");
  await user.click(rows()[3]!);
  await user.keyboard("{/Shift}");
  await screen.findByText("4 selected");
  await user.click(tick(rows()[3]!));
  await user.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Star" }));
  // Only those without one get a star.
  await waitFor(() => expect(calls("change").at(-1)).toMatchObject({ ids: ["trip", "news"], change: { starred: true } }));
  await user.keyboard("{Escape}");
  await screen.findByRole("heading", { name: "Inbox" });

  await user.click(await button("Mark all that are shown as read"));
  await screen.findByText("2 messages marked as read");
  expect(screen.queryByRole("img", { name: "Unread" })).toBeNull();
  await user.keyboard("{Control>}a{/Control}");
  await screen.findByText("50 selected");
  expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
  // Opening one ends the selection, so that the keys are about that one.
  await user.click(await message(/Older message 1 /));
  expect(screen.queryByRole("toolbar")).toBeNull();
  // The key with E types this in Thai.
  fireEvent.keyDown(document.body, { key: "ำ", code: "KeyE" });
  await screen.findByText("Archived");
  const changes = calls("change").map(({ ids, change }) => [ids, change]);
  expect(changes).toEqual([
    [["trip", "bill"], { trashed: true, inbox: false }],
    [["trip", "bill"], { trashed: false, inbox: true }],
    [["trip", "news"], { starred: true }],
    [["trip", "news"], { unread: false }],
    [["old0"], { inbox: false }],
  ]);
});

test("a right-click offers what can be done with a message, or with all that are selected", async () => {
  const { calls, user } = open();
  const item = (name: string) => screen.findByRole("menuitem", { name: new RegExp(`^${name}`) });
  fireEvent.contextMenu(await message(/Your bill/));
  // The menu takes the keys.
  await user.keyboard("e");
  await user.click(await item("Remove star"));
  await waitFor(() => expect(calls("change")).toEqual([{ account: 1, ids: ["bill"], change: { starred: false } }]));
  expect(calls("body")).toEqual([]);

  await user.click(tick(await message(/Three new mochi/)));
  await user.click(tick(await message(/เชียงใหม่/)));
  // Another one than the selected is meant alone.
  fireEvent.contextMenu(await message(/Your bill/));
  await user.click(await item("Delete"));
  await screen.findByText("Moved to Trash");
  await screen.findByText("2 selected");
  fireEvent.contextMenu(await message(/Three new mochi/));
  await user.click(await item("Archive"));
  await screen.findByText("2 messages archived");
  expect(calls("change").at(-1)).toMatchObject({ ids: ["trip", "news"], change: { inbox: false } });
});

test("a sender with a verified logo has a badge, but not in spam", async () => {
  const { mock, calls, user } = open();
  const badge = /verified that they own bakery.example and the logo in the profile image/;
  await message(/Three new mochi/);
  // Before a message is opened, so that opening it tells nobody.
  await waitFor(() => expect(calls("brand")).toEqual([{ domain: "bakery.example" }]));
  await user.click(await message(/Three new mochi/));
  await screen.findByRole("img", { name: badge });
  await user.click(await message(/Your bill/));
  await waitFor(() => expect(screen.queryByRole("img", { name: badge })).toBeNull());
  mock.mail.inbox[1]!.spam = true;
  await user.click(await button("Spam"));
  await user.click(await message(/Three new mochi/));
  await tool("Not spam");
  expect(screen.queryByRole("img", { name: badge })).toBeNull();
  expect(calls("brand")).toHaveLength(1);
});

test("the menu of the browser stays away, and words show at what the pointer rests on", async () => {
  const { user } = open();
  // It is false if something kept the browser from its own part.
  expect(fireEvent.contextMenu(await button("Settings"))).toBe(false);
  expect(fireEvent.contextMenu(screen.getByPlaceholderText(/^Search/))).toBe(false);
  await user.click(await message(/Three new mochi/));
  const frame = (await screen.findByTitle("Message")) as HTMLIFrameElement;
  fireEvent.load(frame);
  await waitFor(() => expect(fireEvent.contextMenu(frame.contentDocument!.body)).toBe(false));

  await user.hover(await tool("Archive"));
  expect((await screen.findByRole("tooltip")).textContent).toBe("ArchiveE");
  await user.unhover(await tool("Archive"));
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  expect(document.querySelectorAll("[title]:not(iframe)")).toHaveLength(0);
});

test("undoing puts back what each message was", async () => {
  const { mock, calls, user } = open();
  await message(/Your bill/);
  mock.mail.inbox[1]!.inbox = false;
  await user.type(screen.getByRole("combobox", { name: "Search mail" }), "example{Enter}");
  await screen.findByRole("heading", { name: "Search" });
  await user.click(await screen.findByRole("checkbox", { name: "Select all" }));
  mock.failing.change = { signedOut: false, message: "No connection" };
  await user.click(await button("Delete"));
  await screen.findByText("No connection");
  await message(/Three new mochi/);
  delete mock.failing.change;
  await user.keyboard("{Control>}a{/Control}{Delete}");
  await screen.findByText(/messages moved to Trash/);
  await user.click(await button("Undo"));
  await message(/Three new mochi/);
  await waitFor(() => expect(calls("change")).toHaveLength(4));
  const back = calls("change").slice(2).map(({ ids, change }) => [(ids as string[]).includes("news"), change]);
  expect(back).toEqual([
    [false, { trashed: false, inbox: true }],
    [true, { trashed: false, inbox: false }],
  ]);
  expect(screen.queryByText("Archived")).toBeNull();
});

test("a message is written and sent", async () => {
  const { mock, calls, user } = open();
  await user.click(await button("New message"));
  const form = within(await screen.findByRole("dialog", { name: "New message" }));
  const send = form.getByRole("button", { name: "Send" });
  expect(send.hasAttribute("disabled")).toBe(true);
  await user.click(form.getByRole("button", { name: "Make larger" }));
  await user.click(form.getByRole("button", { name: "Make smaller" }));
  await user.type(form.getByLabelText("To"), "mali");
  await user.click(form.getByRole("button", { name: "Cc and Bcc" }));
  await user.type(form.getByLabelText("Bcc"), "b@example.com");
  await user.type(form.getByLabelText("Subject"), "สวัสดี");
  // As browsers do it, but jsdom does not.
  fireEvent.input(form.getByLabelText("Message"), { target: { innerHTML: "Hi<div>Me</div>" } });

  // Nothing is lost if it fails, or if the window is closed.
  await user.click(send);
  await form.findByText(/is not an email address/);
  cleanup();
  // As older versions kept it.
  localStorage.setItem("draft", mock.draft!);
  const again = open();
  const reopened = within(await screen.findByRole("dialog", { name: "New message" }));
  await again.user.type(reopened.getByLabelText("To"), "@example.com");
  await again.user.click(reopened.getByRole("button", { name: "Send" }));
  await screen.findByText("Sent", { selector: "[data-title]" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(localStorage.length).toBe(0);
  await waitFor(() => expect(again.mock.draft).toBeNull());
  const draft = { to: "mali@example.com", cc: "", bcc: "b@example.com", subject: "สวัสดี", text: "Hi\nMe", html: "", answers: null, files: [] };
  // It never left.
  expect(calls("send")).toEqual([]);
  expect(again.calls("send")).toEqual([{ account: 1, draft }]);
});

test("sending can be undone for a while, and a message that fails comes back", async () => {
  UNDO.wait = 1_000_000;
  const { mock, calls, user } = open();
  await user.click(await button("New message"));
  await user.type(screen.getByLabelText("To"), "sam@example.org");
  fireEvent.input(screen.getByLabelText("Message"), { target: { innerHTML: "Hi" } });
  await user.click(await button("Send"));
  await screen.findByText("Sending…");
  expect(screen.queryByRole("dialog")).toBeNull();
  // It is kept in case Mochi ends now, and no other one takes its place.
  expect(mock.draft).toContain("sam@example.org");
  await user.click(await button("New message"));
  await screen.findByText(/still being sent/);
  await user.click(await button("Undo"));
  await screen.findByRole("dialog", { name: "New message" });
  expect(screen.getByLabelText<HTMLInputElement>("To").value).toBe("sam@example.org");
  expect(screen.getByLabelText("Message").innerHTML).toBe("Hi");
  expect(calls("send")).toEqual([]);

  UNDO.wait = 0;
  mock.failing.send = { signedOut: false, message: "No connection" };
  await user.click(await button("Send"));
  await within(await screen.findByRole("dialog")).findByText("No connection");
  delete mock.failing.send;
  await user.click(await button("Send"));
  await screen.findByText("Sent", { selector: "[data-title]" });
  expect(calls("send")).toHaveLength(2);
  await waitFor(() => expect(mock.draft).toBeNull());
});

test("people are offered as an address is written", async () => {
  const { mock, user } = open();
  mock.mail.sent = [{ ...mock.mail.inbox[0]!, id: "s", from: "me@example.com", to: 'Marta <marta@example.org>, "Haddad, Lina" <lina@example.org>' }];
  await message(/เชียงใหม่/);
  await user.click(await button("New message"));
  const to = screen.getByLabelText<HTMLInputElement>("To");
  const offered = () => screen.queryAllByRole("option").filter((one) => one.closest("[aria-label=People]")).map((one) => one.textContent);
  await user.type(to, "ma");
  // First those that were written to.
  await waitFor(() => expect(offered()).toEqual(["Martamarta@example.org", "Mali Suwanmali@example.com"]));
  await user.keyboard("{ArrowDown}{Enter}");
  expect(to.value).toBe("Mali Suwan <mali@example.com>, ");
  await user.keyboard("ma");
  expect(offered()).toEqual(["Martamarta@example.org"]);
  await user.keyboard("{Escape}");
  expect(offered()).toEqual([]);
  await user.keyboard("{Backspace}{Backspace}hadd{Tab}");
  expect(to.value).toBe('Mali Suwan <mali@example.com>, "Haddad, Lina" <lina@example.org>, ');
  await user.keyboard("news");
  await user.click(await screen.findByText("news@bakery.example"));
  expect(to.value).toMatch(/, The Bakery <news@bakery.example>, $/);
});

test("a message can have its original colors in the dark theme", async () => {
  const { user } = open();
  await user.click(await message(/Three new mochi/));
  const frame = await screen.findByTitle<HTMLIFrameElement>("Message");
  fireEvent.load(frame);
  const changed = () => [frame.className.includes("dark:filter"), !frame.contentDocument!.documentElement.hasAttribute("data-original")];
  await waitFor(() => expect(changed()).toEqual([true, true]));
  await user.click(await button("Original colors"));
  expect(changed()).toEqual([false, false]);
  await user.click(await button("Original colors"));
  expect(changed()).toEqual([true, true]);
  // A plain one has none of its own.
  await user.click(await message(/เชียงใหม่/));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Original colors" })).toBeNull());
});

test("a signature goes under what is written, and above what is quoted", async () => {
  const { calls, user } = open();
  await user.click(await button("Settings"));
  const edit = async () => {
    await user.click(await button("Signature of me@example.com"));
    return screen.findByRole("textbox", { name: "Signature of me@example.com" });
  };
  fireEvent.input(await edit(), { target: { innerHTML: "Not this" } });
  // What is written is lost only on purpose.
  await user.keyboard("{Escape}");
  await user.click(await button("Cancel"));
  const editor = await edit();
  expect(editor.textContent).toBe("");
  await user.click(editor);
  // Not a key for the search here.
  await user.keyboard("/");
  expect(document.activeElement).toBe(editor);
  fireEvent.input(editor, { target: { innerHTML: "<b>Sam</b><div>Rivera Studio</div>" } });
  expect(calls("set_signature")).toEqual([]);
  await user.click(await button("Save"));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(calls("set_signature")).toEqual([{ account: 1, signature: "<b>Sam</b><div>Rivera Studio</div>" }]));
  await user.click(await button(/^Inbox/));

  await user.click(await button("New message"));
  const written = () => asText(screen.getByLabelText("Message").innerHTML);
  expect(written()).toMatch(/^\n\nSam\nRivera Studio\n*$/);
  // It alone is nothing to lose.
  await user.click(await button("Discard"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(await message(/เชียงใหม่/));
  await user.click(await button("Reply"));
  await screen.findByRole("dialog", { name: "Reply" });
  expect(written()).toMatch(/^\n\nSam\nRivera Studio\n\n\nOn .* wrote:\n> จอง/);

  // The other account has its own.
  await user.click(await button("Discard"));
  await user.click(await button("Rivera Studio"));
  await user.click(await button("New message"));
  expect(written()).not.toContain("Sam");
});

test("a reply quotes the message, and is discarded only after a question", async () => {
  const { mock, calls, user } = open();
  await user.click(await message(/เชียงใหม่/));
  await user.click(await button("Reply all"));
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  await screen.findByRole("dialog", { name: "Reply" });
  const written = () => asText(field("Message").innerHTML);
  expect(field("To").value).toBe("Mali Suwan <mali@example.com>");
  expect(field("Cc").value).toBe("Nok <nok@example.com>");
  expect(field("Subject").value).toBe("Re: ไปเชียงใหม่กันไหม");
  expect(written()).toMatch(/^\n\nOn .*, Mali Suwan <mali@example.com> wrote:\n> จอง/);
  // Ready to write above it.
  expect(document.activeElement).toBe(field("Message"));
  await user.keyboard("OK");
  expect(written()).toMatch(/^OK\n/);

  // A second one does not take its place.
  await user.click(await button("New message"));
  expect(written()).toMatch(/^OK/);
  await user.click(await button("Discard"));
  await user.click(await button("Keep writing"));
  await user.click(await button("Send"));
  await waitFor(() => expect(calls("send")).toHaveLength(1));
  expect(calls("send")[0]).toMatchObject({ account: 1, draft: { answers: "trip" } });

  // One that was not changed needs no question.
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(await button("Reply"));
  await user.click(await button("Discard"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(mock.draft).toBeNull());
});

test("a reply to plain text quotes each line once", async () => {
  const { mock, user } = open();
  // Lines end like this in mail.
  Object.assign(mock.bodies.trip!, { html: false, text: "Hi!\r\n\r\nLunch?\r\nSam\r\n" });
  await user.click(await message(/เชียงใหม่/));
  await user.click(await button("Reply"));
  const form = within(await screen.findByRole("dialog", { name: "Reply" }));
  expect(asText(form.getByLabelText("Message").innerHTML)).toMatch(/ wrote:\n> Hi!\n> ?\n> Lunch\?\n> Sam\n*$/);
});

test("a message is forwarded with its files", async () => {
  const { mock, calls, user } = open();
  await user.click(await message(/เชียงใหม่/));
  await screen.findByText(/ถ้าว่างบอกด้วยนะ/);
  expect(screen.queryByText("ห้องพัก.jpg")).toBeNull();
  await user.keyboard("f");
  const form = within(await screen.findByRole("dialog", { name: "Forward" }));
  const field = (name: string) => form.getByLabelText<HTMLInputElement>(name);
  const written = asText(field("Message").innerHTML);
  expect(document.activeElement).toBe(field("To"));
  expect(field("Subject").value).toBe("Fwd: ไปเชียงใหม่กันไหม");
  expect(written).toMatch(/^\n\n-+ Forwarded message -+\nFrom: Mali Suwan <mali@example.com>\nDate: .*\nSubject: ไปเชียงใหม่กันไหม\nTo: me@example.com\nCc: Nok <nok@example.com>\n\nจองที่พัก/);
  // The picture of the text goes along too.
  form.getByText("ห้องพัก.jpg");
  await user.click(form.getByRole("button", { name: "Remove แผนที่.png" }));
  await user.type(field("To"), "nok@example.com");
  cleanup();

  // Its files are still there after a restart.
  const again = open({ draft: mock.draft });
  await again.user.click(await button("Send"));
  await waitFor(() => expect(again.calls("send")).toHaveLength(1));
  const file = (part: string, name: string, kind: string) => ({ name, kind, data: "", original: { message: "trip", part } });
  expect(again.calls("send")[0]).toMatchObject({
    draft: {
      to: "nok@example.com",
      answers: null,
      files: [file("1", "ใบจองที่พัก.pdf", "application/pdf"), file("3", "ห้องพัก.jpg", "image/jpeg")],
    },
  });
  expect(calls("send")).toEqual([]);
});

test("files of a message are saved", async () => {
  const { mock, calls, user } = open();
  await user.click(await message(/เชียงใหม่/));
  await user.click(await button(/^ใบจองที่พัก.pdf/));
  await screen.findByText("Saved ใบจองที่พัก.pdf");
  expect(calls("save_file")).toEqual([{ account: 1, id: "trip", part: "1" }]);
  await user.click(await button("Show"));
  expect(calls("show_file")).toEqual([{ name: "ใบจองที่พัก.pdf" }]);
  mock.failing.save_file = { signedOut: false, message: "Disk full" };
  await user.click(await button(/^แผนที่.png/));
  await screen.findByText("Disk full");
});

test("files are sent, and have to be chosen again after a restart", async () => {
  const pick = (user: ReturnType<typeof open>["user"], ...files: File[]) =>
    user.upload(document.querySelector<HTMLInputElement>("input[type=file]")!, files);
  const first = open();
  await first.user.click(await button("New message"));
  await first.user.type(screen.getByLabelText("To"), "mali@example.com");
  await pick(first.user, new File(["hi"], "a.txt", { type: "text/plain" }), new File([""], "b"));
  await screen.findByText("a.txt");
  cleanup();

  const { calls, user } = open({ draft: first.mock.draft });
  await screen.findByText(/Attach the crossed out files again/);
  expect((await button("Send")).hasAttribute("disabled")).toBe(true);
  await user.click(await button("Remove b"));
  await pick(user, new File(["ho"], "a.txt", { type: "text/plain" }));
  const large = new File([], "large.zip");
  Object.defineProperty(large, "size", { value: 25 * 1024 * 1024 });
  await pick(user, large);
  await screen.findByText("Gmail sends at most 25 MB of files.");
  await user.click(await button("Remove large.zip"));
  await user.click(await button("Send"));
  await waitFor(() => expect(calls("send")).toHaveLength(1));
  expect(calls("send")[0]).toMatchObject({
    draft: { files: [{ name: "a.txt", kind: "text/plain", data: btoa("ho") }] },
  });
});

test("mail is searched, and the folder comes back afterwards", async () => {
  const { calls, user } = open();
  await message(/Your bill/);
  const search = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Search mail" });
  await user.type(search(), " bakery {Enter}");
  await screen.findByRole("heading", { name: "Search" });
  expect(document.activeElement).toBe(search());
  await user.click(await message(/Three new mochi/));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(calls("search")).toEqual([{ account: 1, query: "bakery", next: null }]);

  // What is changed here is changed in the folder too, and the other way round.
  await screen.findByTitle("Message");
  await user.click(await tool("Archive"));
  await message(/Three new mochi/);
  await user.click(await button("Delete"));
  await screen.findByText("Nothing found for “bakery”");
  await user.click(await button("Clear search"));
  await message(/Your bill/);
  expect(screen.queryByRole("option", { name: /Three new mochi/ })).toBeNull();
  expect(search().value).toBe("");
  expect(document.activeElement).toBe(search());
  expect(calls("page")).toHaveLength(1);

  await user.type(search(), "bill{Enter}");
  await screen.findByRole("heading", { name: "Search" });
  await user.click(await button(/^Starred/));
  await screen.findByRole("heading", { name: "Starred" });
  expect(search().value).toBe("");
});

test("the search offers what Gmail knows, by pointer and by keys", async () => {
  const { calls, user } = open();
  await message(/Your bill/);
  const search = screen.getByRole<HTMLInputElement>("combobox", { name: "Search mail" });
  const hints = () => screen.queryByRole("listbox", { name: "Search hints" });
  await user.click(search);
  await user.click(within(hints()!).getByRole("option", { name: /With a file/ }));
  expect(search.value).toBe("has:attachment ");
  expect(document.activeElement).toBe(search);
  expect(within(hints()!).queryByRole("option", { name: /With a file/ })).toBeNull();

  // It goes on from what is written, and Enter searches unless a hint is chosen.
  await user.keyboard("FR{ArrowDown}{Enter}");
  expect(search.value).toBe("has:attachment from:");
  expect(hints()).toBeNull();
  await user.keyboard("mali{Enter}");
  await screen.findByRole("heading", { name: "Search" });
  await message(/เชียงใหม่/);
  expect(calls("search")).toEqual([{ account: 1, query: "has:attachment from:mali", next: null }]);

  // Escape closes the hints before it empties the search.
  await user.keyboard(" ");
  expect(hints()).not.toBeNull();
  await user.keyboard("{Escape}");
  expect(hints()).toBeNull();
  expect(search.value).toBe("has:attachment from:mali ");
  await user.keyboard("{Escape}");
  expect(search.value).toBe("");
  await user.keyboard("{ArrowUp}{ArrowUp}{Enter}");
  expect(search.value).toBe("in:trash ");
  await user.click(await button("Refresh"));
  expect(hints()).toBeNull();
});

test("Spam and Trash are searched only when asked for", async () => {
  const { mock, user } = open();
  await message(/Your bill/);
  Object.assign(mock.mail.inbox[1]!, { spam: true, inbox: false });
  Object.assign(mock.mail.inbox[2]!, { trashed: true, inbox: false });
  const search = screen.getByRole("combobox", { name: "Search mail" });
  const find = async (query: string) => {
    await user.clear(search);
    await user.type(search, `${query}{Enter}`);
  };
  await find("bill");
  await screen.findByText("Nothing found for “bill”");
  await find("in:trash");
  await message(/Your bill/);
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await find("in:spam");
  await user.click(await message(/Three new mochi/));
  // What is deleted leaves Spam.
  await user.click(await tool("Delete"));
  await screen.findByText("Nothing found for “in:spam”");

  expect(asksFor("trash", "bill (IN:Trash OR is:unread)")).toBe(true);
  expect(asksFor("spam", "in:anywhere bill")).toBe(true);
  expect(asksFor("spam", "in:trash")).toBe(false);
  expect(asksFor("spam", "-in:spam plugin:spam in:spammers")).toBe(false);
});

test("Mochi sleeps when all is read, wakes when poked, and can be hidden", async () => {
  const mail = { inbox: [], starred: [], sent: [] };
  const { user } = open({ mail });
  await user.click(await button("Mochi, asleep"));
  await button("Mochi");
  expect(Element.prototype.animate).toHaveBeenCalled();
  expect(squeak).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();
  for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: "Mochi" }));
  screen.getByRole("button", { name: "Mochi, dizzy" });
  expect(squeak).toHaveBeenCalledTimes(4);
  expect(melt).toHaveBeenCalledTimes(1);
  act(() => void vi.advanceTimersByTime(4000));
  vi.useRealTimers();
  await button("Mochi, asleep");
  const toggle = async () => {
    await user.click(await button("Settings"));
    await user.click(await screen.findByRole("switch", { name: "Show Mochi" }));
    await user.click(await button("Inbox"));
    await screen.findByText("You’re all caught up");
  };
  await toggle();
  expect(screen.queryByRole("button", { name: /^Mochi/ })).toBeNull();
  await toggle();
  await button(/^Mochi/);
});

test("a problem at the start is told", async () => {
  open({ failing: { accounts: { signedOut: false, message: "mail.db could not be opened" } } });
  await screen.findByText("mail.db could not be opened");
});
