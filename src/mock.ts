import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

import type { Access, Account, AiDraft, Body, Brand, Folder, Key, Message, Page, Problem, Theme } from "./api";

type Mail = Message & { account?: number };

/** A made-up Rust side, for tests and for work on the interface without real mail. */
export type Mock = {
  accounts: Account[];
  /** By folder, newest first. Those of a folder that is not here are looked for in the inbox. All accounts
   * have those that do not name one. */
  mail: { inbox: Mail[] } & Partial<Record<Folder, Mail[]>>;
  bodies: Record<string, Body>;
  /** The senders with a verified logo, by domain. */
  brands: Record<string, Brand>;
  pageSize: number;
  notifications: boolean;
  autostart: boolean;
  pictures: boolean;
  theme: Theme;
  updates: boolean;
  ai: Access;
  aiKeys: Key[];
  aiDrafts: AiDraft[];
  /** The version to update to, if any. */
  newer: string | null;
  draft: string | null;
  /** Commands that fail, and with what, at once or later. */
  failing: Record<string, Problem | Promise<Problem>>;
  /** Every command with its arguments, in order. */
  calls: [string, Record<string, unknown>][];
};

const HOUR = 3600;

/** A made-up picture of an account. */
const face = (back: string, front: string) =>
  `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${back}"/><g fill="${front}"><circle cx="48" cy="37" r="17"/><ellipse cx="48" cy="92" rx="33" ry="29"/></g></svg>`)}`;

export function start(changes: Partial<Mock> = {}): Mock {
  const now = Math.floor(Date.now() / 1000);
  const message = (id: string, from: string, subject: string, preview: string, age: number, unread = false, starred = false) =>
    ({ id, from, domain: null as string | null, doubtful: false, to: "me@example.com", subject, preview, received: now - age * HOUR, unread, starred, important: false, inbox: true, spam: false, trashed: false });
  const older = Array.from({ length: 70 }, (_, i) =>
    message(`old${i}`, `Sender ${i + 1} <s${i}@example.com>`, `Older message ${i + 1}`, "Nothing new here.", 80 + i * 20),
  );
  const mock: Mock = {
    accounts: [
      { id: 1, email: "me@example.com", name: "Sam Rivera", picture: face("#f4a6b0", "#7c2d3a"), notify: true, ai: true, signature: "" },
      { id: 2, email: "work@example.com", name: "Rivera Studio", picture: face("#9cc5a1", "#1f4d2b"), notify: true, ai: true, signature: "" },
    ],
    mail: {
      inbox: [
        message("trip", "Mali Suwan <mali@example.com>", "ไปเชียงใหม่กันไหม", "จองที่พักไว้ให้แล้ว ดูรายละเอียดได้ที่", 0.2, true),
        { ...message("news", "The Bakery <news@bakery.example>", "Three new mochi for winter", "Strawberry, black sesame and yuzu", 2, true), domain: "bakery.example" },
        message("bill", "Power Company <bill@power.example>", "Your bill for December", "The amount is 812.50 baht", 30, false, true),
        ...older,
      ],
      starred: [message("bill", "Power Company <bill@power.example>", "Your bill for December", "The amount is 812.50 baht", 30, false, true)],
      sent: [],
    },
    bodies: {
      trip: {
        html: false,
        text: "จองที่พักไว้ให้แล้ว ดูรายละเอียดได้ที่ https://hotel.example/booking (ห้องละ 900 บาท)\n\nถ้าว่างบอกด้วยนะ\nมะลิ\n",
        pictures: [],
        files: [
          { part: "1", name: "ใบจองที่พัก.pdf", kind: "application/pdf", size: 248_000, inText: false },
          { part: "2", name: "แผนที่.png", kind: "image/png", size: 1_900_000, inText: false },
          { part: "3", name: "ห้องพัก.jpg", kind: "image/jpeg", size: 90_000, inText: true },
        ],
        replyTo: "",
        cc: "Nok <nok@example.com>",
      },
      news: {
        html: true,
        text: `<style>.end { display: none } .box { background: #fdf2f8; border-radius: 16px; padding: 28px; text-align: center }</style>
          <div class="box"><img src="cid:logo" width="96"><h1 style="color:#9d174d">Three new mochi for winter</h1>
          <p>Strawberry, black sesame and yuzu, made every morning.</p>
          <img src="https://bakery.example/banner.png" alt="Three mochi on a plate" width="420">
          <p><a href="https://bakery.example/order" style="background:#9d174d;color:#fff;padding:10px 18px;border-radius:8px">Order now</a></p></div>
          <div class="end"><img src="https://bakery.example/hidden.png"></div><img src="https://bakery.example/pixel.png" width="1" height="1">
          <script>parent.document.title = "broken into"</script>`,
        pictures: [{ cid: "logo", name: "logo.svg", part: null, data: `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4.5" cy="4.5" r="4" fill="#ec4899"/></svg>')}` }],
        files: [],
        replyTo: "",
        cc: "",
      },
    },
    brands: { "bakery.example": { domain: "bakery.example", logo: face("#fdf2f8", "#9d174d") } },
    pageSize: 50,
    notifications: true,
    autostart: false,
    pictures: false,
    theme: "system",
    updates: true,
    ai: "off",
    aiKeys: [],
    aiDrafts: [],
    newer: null,
    draft: null,
    failing: {},
    calls: [],
    ...changes,
  };
  const commands: Record<string, (args: any) => unknown> = {
    accounts: () => mock.accounts,
    saved: () => [],
    page: ({ account, folder, next }: { account: number; folder: Folder; next: string | null }): Page => {
      const from = Number(next ?? 0);
      const to = from + mock.pageSize;
      const all = (mock.mail[folder] ?? mock.mail.inbox).filter((m) => {
        if ((m.account ?? account) !== account) return false;
        if (folder === "trash") return m.trashed;
        if (m.trashed || m.spam) return folder === "spam" && !m.trashed;
        return folder === "sent" || (folder === "archive" ? !m.inbox : m[folder]);
      });
      return { messages: all.slice(from, to), next: to < all.length ? String(to) : null };
    },
    search: ({ account, query }: { account: number; query: string }): Page => {
      const everywhere = /in:(spam|trash)/i.test(query);
      const all = [...mock.mail.inbox, ...(mock.mail.sent ?? [])].filter((m) => (m.account ?? account) === account && (everywhere || (!m.trashed && !m.spam)));
      // Only what the search offers, of all that Gmail knows.
      const has = (m: Message, word: string) => {
        const [, name, value = ""] = /^(from|to|subject|newer_than):(.*)$/.exec(word) ?? [];
        if (name === "newer_than") return m.received > now - parseInt(value) * 24 * HOUR;
        if (name) return m[name as "from" | "to" | "subject"].toLowerCase().includes(value);
        if (word === "has:attachment") return !!mock.bodies[m.id]?.files.length;
        if (word === "is:unread") return m.unread;
        if (word === "in:spam") return m.spam && !m.trashed;
        if (word === "in:trash") return m.trashed;
        return `${m.from} ${m.subject} ${m.preview}`.toLowerCase().includes(word);
      };
      const words = query.toLowerCase().split(/\s+/);
      return { messages: all.filter((m) => words.every((word) => has(m, word))), next: null };
    },
    body: ({ id }) => mock.bodies[id] ?? { html: false, text: "Nothing new here.", pictures: [], files: [], replyTo: "", cc: "" },
    brand: ({ domain }) => mock.brands[domain] ?? null,
    change: ({ ids, change }) => {
      for (const messages of Object.values(mock.mail)) {
        for (const message of messages) if (ids.includes(message.id)) Object.assign(message, change);
      }
    },
    save_file: ({ id, part }) => mock.bodies[id]!.files.find((file) => file.part === part)!.name,
    sign_in: () => {
      mock.accounts = [...mock.accounts, { id: 9, email: "new@example.com", name: "", picture: "", notify: true, ai: true, signature: "" }];
      return 9;
    },
    remove: ({ account }) => {
      mock.accounts = mock.accounts.filter(({ id }) => id !== account);
    },
    notifications: () => mock.notifications,
    set_notifications: ({ on }) => {
      mock.notifications = on;
    },
    draft: () => mock.draft,
    save_draft: ({ draft }) => {
      mock.draft = draft;
    },
    pictures: () => mock.pictures,
    set_pictures: ({ on }) => {
      mock.pictures = on;
    },
    theme: () => mock.theme,
    set_theme: ({ theme }) => {
      mock.theme = theme;
      // On a website, the frame that Mochi is in has the theme.
      if (window.frameElement) (window.frameElement as HTMLElement).style.colorScheme = theme === "system" ? "" : theme;
    },
    updates: () => mock.updates,
    set_updates: ({ on }) => {
      mock.updates = on;
    },
    newer: () => mock.newer,
    autostart: () => mock.autostart,
    set_autostart: ({ on }) => {
      mock.autostart = on;
    },
    set_account_notify: ({ account, notify }) => {
      mock.accounts = mock.accounts.map((one) => (one.id === account ? { ...one, notify } : one));
    },
    set_account_ai: ({ account, ai }) => {
      mock.accounts = mock.accounts.map((one) => (one.id === account ? { ...one, ai } : one));
    },
    ai_drafts: () => mock.aiDrafts,
    delete_ai_draft: ({ id }) => {
      mock.aiDrafts = mock.aiDrafts.filter((draft) => draft.id !== id);
    },
    set_signature: ({ account, signature }) => {
      mock.accounts = mock.accounts.map((one) => (one.id === account ? { ...one, signature } : one));
    },
    ai: () => ({ access: mock.ai, keys: mock.aiKeys, program: "C:\\Users\\Sam\\AppData\\Local\\Mochi\\mochi.exe" }),
    set_ai: ({ access }) => {
      mock.ai = access;
    },
    make_ai_key: ({ name }) => {
      const id = (mock.aiKeys.at(-1)?.id ?? 0) + 1;
      mock.aiKeys = [...mock.aiKeys, { id, name, hint: `key${id}`, made: Date.now() / 1000, used: null }];
      return `mochi_key${id}`;
    },
    delete_ai_key: ({ id }) => {
      mock.aiKeys = mock.aiKeys.filter((key) => key.id !== id);
    },
    "plugin:window|is_maximized": () => false,
    // On a website it opens again, as new.
    "plugin:window|close": () => window.frameElement && location.reload(),
  };
  mockWindows("main");
  mockIPC(
    async (command, args) => {
      mock.calls.push([command, args as Record<string, unknown>]);
      const problem = await mock.failing[command];
      if (problem) throw problem;
      // Nothing is shared with the real Rust side either.
      return structuredClone(commands[command]?.(args));
    },
    { shouldMockEvents: true },
  );
  return mock;
}
