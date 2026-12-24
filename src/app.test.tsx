import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Problem } from "./api";
import { App } from "./app";
import { type Mock, start } from "./mock";
import { queries } from "./queries";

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
  Element.prototype.animate = vi.fn();
});

afterEach(() => {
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
const message = (name: RegExp) => screen.findByRole("option", { name });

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
  expect(calls("mark_read")).toEqual([{ account: 1, id: "trip" }]);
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

  await waitFor(() => {
    expect(calls("web_picture")).toEqual([{ address: "https://bakery.example/banner.png" }]);
  });

  act(() => mail.querySelector("a")!.click());
  const dialog = await screen.findByRole("alertdialog", { name: "Open bakery.example?" });
  expect(calls("open_link")).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Open in browser" }));
  expect(calls("open_link")).toEqual([{ address: "https://bakery.example/order" }]);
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

test("an account is removed only after a question", async () => {
  const { calls, user } = open();
  await user.click(await button("Remove account"));
  const dialog = await screen.findByRole("alertdialog", { name: /me@example.com/ });
  expect(calls("remove")).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "me@example.com" })).toBeNull());
  expect(calls("remove")).toEqual([{ account: 1 }]);
  await waitFor(() => expect(calls("page").at(-1)).toMatchObject({ account: 2 }));
});

test("Mochi sleeps when all is read, wakes when poked, and can be hidden", async () => {
  const mail = { inbox: [], starred: [], sent: [] };
  const { user } = open({ mail });
  await user.click(await button("Mochi, asleep"));
  await button("Mochi");
  expect(Element.prototype.animate).toHaveBeenCalled();
  await user.click(await button("Hide Mochi"));
  expect(screen.queryByRole("button", { name: "Mochi" })).toBeNull();
  await user.click(await button("Show Mochi"));
  await button(/^Mochi/);
});

test("a problem at the start is told", async () => {
  open({ failing: { accounts: { signedOut: false, message: "mail.db could not be opened" } } });
  await screen.findByText("mail.db could not be opened");
});
