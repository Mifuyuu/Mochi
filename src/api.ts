import { invoke } from "@tauri-apps/api/core";

export type Account = {
  id: number;
  email: string;
  /** Empty until the user allows Mochi to see it. */
  name: string;
  /** As a `data:` address, or empty. */
  picture: string;
  /** Whether new mail may show a notification. */
  notify: boolean;
  /** Whether AI apps may see it, once they may use mail at all. */
  ai: boolean;
  /** What goes under new messages, as HTML from the editor, or empty. */
  signature: string;
};
export type Folder = "inbox" | "starred" | "important" | "sent" | "archive" | "spam" | "trash";
export type Message = {
  id: string;
  /** As in the message, such as `Mali <mali@example.com>`. */
  from: string;
  /** The domain of the sender, if it is proven. */
  domain: string | null;
  /** Gmail could not confirm the sender. */
  doubtful: boolean;
  to: string;
  subject: string;
  preview: string;
  /** Seconds since 1970. */
  received: number;
  unread: boolean;
  starred: boolean;
  /** Gmail marks some by itself. */
  important: boolean;
  inbox: boolean;
  spam: boolean;
  trashed: boolean;
};
/** What the user changed about a message. The rest stays as it is. */
export type Change = Partial<Pick<Message, "unread" | "starred" | "important" | "inbox" | "spam" | "trashed">>;
/** The changes that take messages to another folder. */
export const TO = {
  inbox: { trashed: false, spam: false, inbox: true },
  archive: { inbox: false },
  spam: { spam: true, inbox: false },
  trash: { trashed: true, inbox: false },
} satisfies Partial<Record<Folder, Change>>;
export type Page = { messages: Message[]; next: string | null };
export type Picture = { cid: string; name: string; part: string | null; data: string | null };
/** `part` is its place in the message, and `size` is in bytes. One `inText` is a picture that the text shows. */
export type File = { part: string; name: string; kind: string; size: number; inText: boolean };
/** Comes from anyone: never put `text` in the page before `safeHtml`. */
export type Body = {
  html: boolean;
  text: string;
  pictures: Picture[];
  files: File[];
  /** Where the sender wants replies, or empty. */
  replyTo: string;
  cc: string;
};
/** The first three are lists of addresses, and `answers` is the message it is a reply to. */
export type Draft = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  /** The same with formatting, or empty if it has none. */
  html: string;
  answers: string | null;
  /** With their data in base64, or the message and part to take it from. */
  files: { name: string; kind: string; data: string; original?: { message: string; part: string } }[];
};
/** Sent when something changed in the mail, here or elsewhere. */
export type News = {
  account: number;
  /** What arrived in the inbox. */
  messages: Message[];
  /** What became of messages, oldest first. Null is what stayed. */
  changes: [string, { [key in keyof Change]: boolean | null }][];
  /** Whether messages were added to other folders. */
  elsewhere: boolean;
  /** Whether too much time went by to know what changed. */
  lost: boolean;
};
/** Sent when a notification is selected, which may be about several messages. */
export type OpenMail = { account: number; message: Message | null };
/** What every command fails with. */
export type Problem = { signedOut: boolean; message: string };

export const accounts = () => invoke<Account[]>("accounts");
export const saved = (account: number, folder: Folder) =>
  invoke<Message[]>("saved", { account, folder });
export const page = (account: number, folder: Folder, next: string | null) =>
  invoke<Page>("page", { account, folder, next });
export const search = (account: number, query: string, next: string | null) =>
  invoke<Page>("search", { account, query, next });
export const body = (account: number, id: string) => invoke<Body>("body", { account, id });
export const change = (account: number, ids: string[], change: Change) =>
  invoke("change", { account, ids, change });
export const send = (account: number, draft: Draft) => invoke("send", { account, draft });
/** The message being written, as `saveDraft` got it. */
export const draft = () => invoke<string | null>("draft");
export const saveDraft = (draft: string | null) => invoke("save_draft", { draft });
/** Saves a file in the Downloads folder, and returns the name it got. */
export const saveFile = (account: number, id: string, part: string) =>
  invoke<string>("save_file", { account, id, part });
export const showFile = (name: string) => invoke("show_file", { name });
export const attachment = (account: number, id: string, part: string) =>
  invoke<ArrayBuffer>("attachment", { account, id, part });
/** The verified logo of a domain that messages came from, as a `data:` address, if it has one. */
export type Brand = { domain: string; logo: string };
export const brand = (domain: string) => invoke<Brand | null>("brand", { domain });
export const webPicture = (address: string) => invoke<ArrayBuffer>("web_picture", { address });
export const signIn = (email: string | null) => invoke<number>("sign_in", { email });
export const cancelSignIn = () => invoke("cancel_sign_in");
export const remove = (account: number) => invoke("remove", { account });
export const openLink = (address: string) => invoke("open_link", { address });
export const notifications = () => invoke<boolean>("notifications");
export const setNotifications = (on: boolean) => invoke("set_notifications", { on });
/** Whether every message shows its pictures from the web. */
export const pictures = () => invoke<boolean>("pictures");
export const setPictures = (on: boolean) => invoke("set_pictures", { on });
/** Whether Mochi starts with the computer. */
export const autostart = () => invoke<boolean>("autostart");
export const setAutostart = (on: boolean) => invoke("set_autostart", { on });
export const setAccountNotify = (account: number, notify: boolean) =>
  invoke("set_account_notify", { account, notify });
export const setSignature = (account: number, signature: string) =>
  invoke("set_signature", { account, signature });
export const setAccountAi = (account: number, ai: boolean) => invoke("set_account_ai", { account, ai });
/** A message that an AI app wrote for the user to send, as plain text. */
export type AiDraft = Pick<Draft, "to" | "cc" | "subject" | "text" | "answers"> & { id: number; account: number };
/** Oldest first. */
export const aiDrafts = () => invoke<AiDraft[]>("ai_drafts");
export const deleteAiDraft = (id: number) => invoke("delete_ai_draft", { id });
/** What AI apps may do with the mail. Each includes those before it. */
export type Access = "off" | "read" | "sort" | "send";
/** A key for an AI app. Of the key itself only the last letters are known, as `hint`. */
export type Key = { id: number; name: string; hint: string; made: number; used: number | null };
/** With the keys that such apps have, and the program that they start. */
export const ai = () => invoke<{ access: Access; keys: Key[]; program: string }>("ai");
export const setAi = (access: Access) => invoke("set_ai", { access });
/** Gives the key, which cannot be seen again. */
export const makeAiKey = (name: string) => invoke<string>("make_ai_key", { name });
/** The app that has it gets nothing more. */
export const deleteAiKey = (id: number) => invoke("delete_ai_key", { id });
export type Theme = "system" | "dark" | "light";
/** Whether Mochi looks for newer versions and installs them by itself. */
export const updates = () => invoke<boolean>("updates");
export const setUpdates = (on: boolean) => invoke("set_updates", { on });
/** A version after this one that can be installed, if there is one. */
export const newer = () => invoke<string | null>("newer");
/** Installs it, which closes Mochi and opens it again. */
export const update = () => invoke("update");
export const theme = () => invoke<Theme>("theme");
export const setTheme = (theme: Theme) => invoke("set_theme", { theme });
