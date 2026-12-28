import { Archive, Bot, Download, Inbox, type LucideIcon, OctagonAlert, PenLine, Plus, Send, Settings, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import { AccountPicture } from "./account-picture";
import type { Account, Folder } from "./api";
import { Button } from "./components/ui/button";
import { cn } from "./lib/utils";
import { Tip } from "./tip";
import { ImportantIcon } from "./tool";

export const FOLDERS: Record<Folder, { name: string; icon: LucideIcon; note?: string }> = {
  inbox: { name: "Inbox", icon: Inbox },
  starred: { name: "Starred", icon: Star },
  important: { name: "Important", icon: ImportantIcon },
  sent: { name: "Sent", icon: Send },
  archive: { name: "Archive", icon: Archive },
  spam: { name: "Spam", icon: OctagonAlert, note: "Gmail deletes spam after 30 days." },
  trash: { name: "Trash", icon: Trash2, note: "Gmail deletes messages here after 30 days." },
};

const ITEM =
  "flex min-h-8 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

function Item(props: {
  icon: ReactNode;
  current: boolean;
  onClick: () => void;
  badge?: string | null;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Tip text={props.title} side="right">
      <button
        type="button"
        onClick={props.onClick}
        aria-current={props.current || undefined}
        className={cn(ITEM, props.current && "bg-sidebar-accent font-medium [&_svg]:text-foreground")}
      >
        {props.icon}
        <span className="min-w-0 flex-1 truncate">{props.children}</span>
        {props.badge && <span className="text-xs text-muted-foreground">{props.badge}</span>}
      </button>
    </Tip>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <h2 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{children}</h2>;
}

export function Sidebar(props: {
  accounts: Account[];
  account: Account;
  /** The one that is shown, if any. */
  folder: Folder | null;
  unread: (folder: Folder) => string | null;
  /** Whether the settings are open, instead of a folder. */
  settings: boolean;
  onAccount: (account: number) => void;
  onFolder: (folder: Folder) => void;
  onAdd: () => void;
  onCompose: () => void;
  onSettings: () => void;
  /** How many messages AI apps wrote for the user to send. */
  waiting: number;
  onReview: () => void;
  /** A version to update to, if there is one. */
  newer: string | null;
  updating: boolean;
  onUpdate: () => void;
}) {
  return (
    <nav className="flex w-56 shrink-0 flex-col px-2 pb-2">
      <Button className="mt-2 mb-1" onClick={props.onCompose}>
        <PenLine /> New message
      </Button>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        <Label>Accounts</Label>
        {props.accounts.map((account) => (
          <Item
            key={account.id}
            // As wide as the icons with its margin, so that the names line up.
            icon={<AccountPicture account={account} className="-mx-0.5 size-5 text-[10px]" />}
            current={account.id === props.account.id}
            onClick={() => props.onAccount(account.id)}
            title={account.email}
          >
            {account.name || account.email}
            {/* People give their accounts the same name. */}
            {props.accounts.some(({ id, name }) => id !== account.id && name && name === account.name) && (
              <span className="block truncate pb-1 text-xs text-muted-foreground">{account.email}</span>
            )}
          </Item>
        ))}
        <button type="button" className={ITEM} onClick={props.onAdd}>
          <Plus /> Add account
        </button>
        <Label>Folders</Label>
        {(Object.keys(FOLDERS) as Folder[]).map((folder) => {
          const { name, icon: Icon } = FOLDERS[folder];
          return (
            <Item
              key={folder}
              icon={<Icon />}
              current={!props.settings && folder === props.folder}
              onClick={() => props.onFolder(folder)}
              badge={props.unread(folder)}
            >
              {name}
            </Item>
          );
        })}
      </div>
      <div className="mt-1 flex shrink-0 flex-col gap-1">
        {props.waiting > 0 && (
          <Item
            icon={<Bot />}
            current={false}
            onClick={props.onReview}
            badge={String(props.waiting)}
            title="An AI app wrote this. Read it before you send it."
          >
            Written for you
          </Item>
        )}
        {props.newer && (
          <Tip text="Mochi closes and opens again" side="right">
            <button type="button" className={cn(ITEM, "font-medium")} disabled={props.updating} onClick={props.onUpdate}>
              <Download /> {props.updating ? "Updating…" : `Update to ${props.newer}`}
            </button>
          </Tip>
        )}
        <Item icon={<Settings />} current={props.settings} onClick={props.onSettings}>
          Settings
        </Item>
      </div>
    </nav>
  );
}
