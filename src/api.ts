import { invoke } from "@tauri-apps/api/core";

export type Account = { id: number; email: string; /** Whether new mail may show a notification. */ notify: boolean };
export type Folder = "inbox" | "starred" | "sent";
export type Message = {
  id: string;
  /** As in the message, such as `Mali <mali@example.com>`. */
  from: string;
  to: string;
  subject: string;
  preview: string;
  /** Seconds since 1970. */
  received: number;
  unread: boolean;
  starred: boolean;
  inbox: boolean;
  trashed: boolean;
};
/** What the user changed about a message. The rest stays as it is. */
export type Change = Partial<Pick<Message, "unread" | "starred" | "inbox" | "trashed">>;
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
/** Sent when mail arrives. */
export type NewMail = { account: number; messages: Message[] };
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
/** Saves a file in the Downloads folder, and returns the name it got. */
export const saveFile = (account: number, id: string, part: string) =>
  invoke<string>("save_file", { account, id, part });
export const showFile = (name: string) => invoke("show_file", { name });
export const attachment = (account: number, id: string, part: string) =>
  invoke<ArrayBuffer>("attachment", { account, id, part });
export const webPicture = (address: string) => invoke<ArrayBuffer>("web_picture", { address });
export const signIn = (email: string | null) => invoke<number>("sign_in", { email });
export const cancelSignIn = () => invoke("cancel_sign_in");
export const remove = (account: number) => invoke("remove", { account });
export const openLink = (address: string) => invoke("open_link", { address });
export const notifications = () => invoke<boolean>("notifications");
export const setNotifications = (on: boolean) => invoke("set_notifications", { on });
/** Whether Mochi starts with the computer. */
export const autostart = () => invoke<boolean>("autostart");
export const setAutostart = (on: boolean) => invoke("set_autostart", { on });
export const setAccountNotify = (account: number, notify: boolean) =>
  invoke("set_account_notify", { account, notify });
export const setTheme = (dark: boolean) => invoke("set_theme", { dark });
