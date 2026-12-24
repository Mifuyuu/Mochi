import { Inbox, type LucideIcon, Plus, Send, Star, User, UserMinus } from "lucide-react";
import type { ReactNode } from "react";

import type { Account, Folder } from "./api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./components/ui/alert-dialog";
import { cn } from "./lib/utils";

export const FOLDERS: Record<Folder, { name: string; icon: LucideIcon }> = {
  inbox: { name: "Inbox", icon: Inbox },
  starred: { name: "Starred", icon: Star },
  sent: { name: "Sent", icon: Send },
};

const ITEM =
  "flex h-8 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

function Item(props: {
  icon: LucideIcon;
  current: boolean;
  onClick: () => void;
  badge?: string | null;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-current={props.current || undefined}
      className={cn(ITEM, props.current && "bg-sidebar-accent font-medium [&_svg]:text-foreground")}
    >
      <props.icon />
      <span className="flex-1 truncate">{props.children}</span>
      {props.badge && <span className="text-xs text-muted-foreground">{props.badge}</span>}
    </button>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <h2 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{children}</h2>;
}

export function Sidebar(props: {
  accounts: Account[];
  account: Account;
  folder: Folder;
  unread: (folder: Folder) => string | null;
  removing: boolean;
  onAccount: (account: number) => void;
  onFolder: (folder: Folder) => void;
  onAdd: () => void;
  onRemove: () => void;
}) {
  return (
    <nav className="flex w-56 shrink-0 flex-col px-2 pb-2">
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        <Label>Accounts</Label>
        {props.accounts.map((account) => (
          <Item
            key={account.id}
            icon={User}
            current={account.id === props.account.id}
            onClick={() => props.onAccount(account.id)}
          >
            {account.email}
          </Item>
        ))}
        <button type="button" className={ITEM} onClick={props.onAdd}>
          <Plus /> Add account
        </button>
        <Label>Folders</Label>
        {(Object.keys(FOLDERS) as Folder[]).map((folder) => (
          <Item
            key={folder}
            icon={FOLDERS[folder].icon}
            current={folder === props.folder}
            onClick={() => props.onFolder(folder)}
            badge={props.unread(folder)}
          >
            {FOLDERS[folder].name}
          </Item>
        ))}
      </div>
      <AlertDialog>
        <AlertDialogTrigger className={ITEM} disabled={props.removing}>
          <UserMinus /> Remove account
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {props.account.email} from Mochi?</AlertDialogTitle>
            <AlertDialogDescription>
              Mochi signs out and deletes what it saved on this computer. Your mail stays in Gmail.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={props.onRemove}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </nav>
  );
}
