import { Archive, Check, CheckCheck, Inbox, Loader2, type LucideIcon, Mail, MailOpen, Minus, OctagonAlert, RefreshCw, Star, Trash2, X } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from "react";

import { type Change, type Message, type Problem, TO } from "./api";
import { Button } from "./components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "./components/ui/context-menu";
import { names, shortDate } from "./format";
import { cn } from "./lib/utils";
import { useShortcuts } from "./shortcuts";
import { Failed, Waiting } from "./states";
import { Tip } from "./tip";
import { IMPORTANT, ImportantIcon, Tool } from "./tool";

export function MessageList(props: {
  title: string;
  /** Whether to show who messages went to, instead of who they came from. */
  sent: boolean;
  /** Said above them, if anything. */
  note?: string;
  /** Said when there are none. */
  empty: string;
  /** Undefined while there are none to show yet. */
  messages: Message[] | undefined;
  open: Message | null;
  unread: string | null;
  busy: boolean;
  problem: Problem | null;
  /** The page after the loaded ones, if any. */
  next: string | null;
  moreFailed: boolean;
  onOpen: (message: Message) => void;
  onChange: (messages: Message[], change: Change) => void;
  onRefresh: () => void;
  onRetry: () => void;
  onMore: () => void;
}) {
  const { messages, open } = props;
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Where a selection with Shift starts. */
  const start = useRef("");

  const all = props.problem ? [] : (messages ?? []);
  const chosen = all.filter((message) => picked.has(message.id));
  const some = chosen.length > 0;
  const pickAll = () => setPicked(new Set(all.map((message) => message.id)));
  const pickNone = () => setPicked(new Set());
  const onOpen = (message: Message) => {
    start.current = message.id;
    pickNone();
    props.onOpen(message);
  };
  const pick = (event: MouseEvent, message: Message, ticked: boolean) => {
    if (event.shiftKey) {
      const at = (id: string) => all.findIndex((message) => message.id === id);
      const [from, to] = [Math.max(at(start.current), 0), at(message.id)].sort((a, b) => a - b);
      return setPicked(new Set(all.slice(from, to! + 1).map((message) => message.id)));
    }
    const add = event.ctrlKey || event.metaKey;
    if (!ticked && !add) return onOpen(message);
    start.current = message.id;
    const next = new Set(chosen.map((message) => message.id));
    // Ctrl adds to the open one, as elsewhere.
    if (add && !some && open && open.id !== message.id) next.add(open.id);
    if (!next.delete(message.id)) next.add(message.id);
    setPicked(next);
  };

  const change = (messages: Message[], change: Change) => {
    props.onChange(messages, change);
    // They leave most lists.
    if ("inbox" in change && messages.some(({ id }) => picked.has(id))) pickNone();
  };
  /** What the keys and the buttons above the list change. */
  const targets = some ? chosen : open ? [open] : [];
  useShortcuts({
    "ctrl+a": all.length > 0 && pickAll,
    escape: some && pickNone,
    ...Object.fromEntries(
      actions(targets, props.sent).map((action) => [
        action.shortcut === "Del" ? "delete" : (action.shortcut?.toLowerCase() ?? ""),
        () => change(targets, action.change),
      ]),
    ),
  });

  /** The message whose menu was opened last. */
  const [aimed, setAimed] = useState("");
  const [menu, setMenu] = useState(false);
  // One of the selected stands for all of them.
  const under = picked.has(aimed) ? chosen : all.filter(({ id }) => id === aimed);

  const move = (event: KeyboardEvent) => {
    if (!messages?.length) return;
    const last = messages.length - 1;
    const at = messages.findIndex((message) => message.id === open?.id);
    const to = { ArrowDown: Math.min(at + 1, last), ArrowUp: Math.max(at - 1, 0), Home: 0, End: last }[
      event.key
    ];
    if (to === undefined) return;
    event.preventDefault();
    if (to !== at) onOpen(messages[to]!);
    list.current?.querySelectorAll("[role=option]")[to]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <section className="flex w-[330px] shrink-0 flex-col border-r">
      <div className="relative flex h-15 shrink-0 items-center gap-1 pt-1 pr-3 pl-10">
        {all.length > 0 && (
          <Tip text="Select all that are shown" keys="Ctrl+A">
            <button
              type="button"
              role="checkbox"
              aria-checked={some && (chosen.length === all.length || "mixed")}
              aria-label="Select all"
              onClick={chosen.length === all.length ? pickNone : pickAll}
              className="absolute left-3 rounded outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Tick on={some} partly={chosen.length < all.length} />
            </button>
          </Tip>
        )}
        {some ? (
          <div role="toolbar" aria-label="Selected messages" className="flex min-w-0 flex-1 items-center">
            <span className="flex-1 truncate text-sm font-medium">{chosen.length} selected</span>
            {actions(chosen, props.sent).map((action) => (
              <Tool
                key={action.name}
                icon={action.icon}
                name={action.name}
                shortcut={action.shortcut}
                pressed={action.undo === undefined ? undefined : action.isOn}
                on={action.on}
                onClick={() => change(chosen, action.change)}
              />
            ))}
            <Tool icon={X} name="Clear selection" shortcut="Esc" onClick={pickNone} />
          </div>
        ) : (
          <>
            <h1 className="flex-1 truncate text-2xl font-semibold tracking-tight">{props.title}</h1>
            {props.unread && <span className="mr-1 text-xs text-muted-foreground">{props.unread} unread</span>}
            {all.some((message) => message.unread) && (
              <Tool
                icon={CheckCheck}
                name="Mark all that are shown as read"
                onClick={() => props.onChange(all, { unread: false })}
              />
            )}
            <Tip text="Refresh">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Refresh"
                disabled={props.busy}
                onClick={props.onRefresh}
              >
                <RefreshCw className={cn(props.busy && "animate-spin")} />
              </Button>
            </Tip>
          </>
        )}
      </div>
      {props.note && <p className="px-10 pb-2 text-xs text-muted-foreground">{props.note}</p>}
      {props.problem ? (
        <Failed title="Could not load messages" problem={props.problem} onRetry={props.onRetry} />
      ) : !messages ? (
        <Waiting>Loading messages…</Waiting>
      ) : messages.length === 0 ? (
        <p className="m-auto text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <ContextMenu onOpenChange={setMenu}>
          <ContextMenuTrigger
            asChild
            onContextMenu={(event) => {
              if ((event.target as Element).closest("[role=option]")) return;
              // The key for menus is about the open message, and there is none for an empty place.
              if (open && event.button !== 2) setAimed(open.id);
              else event.preventDefault();
            }}
          >
            <div
              ref={list}
              role="listbox"
              aria-label={props.title}
              aria-multiselectable
              aria-activedescendant={open ? `${id}-${open.id}` : undefined}
              tabIndex={0}
              onKeyDown={move}
              className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              {messages.map((message) => (
                <Row
                  key={message.id}
                  id={`${id}-${message.id}`}
                  message={message}
                  sent={props.sent}
                  open={message.id === open?.id}
                  picked={picked.has(message.id)}
                  picking={some}
                  aimed={menu && under.includes(message)}
                  onPick={(event, ticked) => pick(event, message, ticked)}
                  onMenu={() => setAimed(message.id)}
                />
              ))}
              {props.next && (
                <More
                  next={props.next}
                  busy={props.busy}
                  failed={props.moreFailed}
                  onMore={props.onMore}
                />
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52">
            {under.length > 1 && <ContextMenuLabel>{under.length} selected</ContextMenuLabel>}
            {actions(under, props.sent).map((action) => (
              <ContextMenuItem key={action.name} onSelect={() => change(under, action.change)}>
                <action.icon className={cn(action.isOn && (action.on ?? "fill-current text-yellow-500"))} />
                {(action.isOn && action.undo) || action.name}
                {action.shortcut && <ContextMenuShortcut>{action.shortcut}</ContextMenuShortcut>}
              </ContextMenuItem>
            ))}
          </ContextMenuContent>
        </ContextMenu>
      )}
    </section>
  );
}

type Action = {
  icon: LucideIcon;
  name: string;
  /** What it is called where it takes back what is on. */
  undo?: string;
  isOn?: boolean;
  /** What its icon looks like then, if not golden. */
  on?: string;
  shortcut?: string;
  change: Change;
};

/** What can be done with these messages, by the keys, the buttons above the list and the menu. */
function actions(messages: Message[], sent: boolean): Action[] {
  const unread = messages.some((message) => message.unread);
  const starred = messages.every((message) => message.starred);
  const important = messages.every((message) => message.important);
  const found: Action[] = [
    {
      icon: unread ? MailOpen : Mail,
      name: unread ? "Mark as read" : "Mark as unread",
      shortcut: "U",
      change: { unread: !unread },
    },
    { icon: Star, name: "Star", undo: "Remove star", isOn: starred, shortcut: "S", change: { starred: !starred } },
    {
      icon: ImportantIcon,
      name: "Mark as important",
      undo: "Mark as not important",
      isOn: important,
      on: IMPORTANT,
      shortcut: "I",
      change: { important: !important },
    },
  ];
  if (messages.some((message) => message.inbox && !message.spam)) {
    found.push({ icon: Archive, name: "Archive", shortcut: "E", change: TO.archive });
  } else if (!sent) {
    const spam = messages.every((message) => message.spam && !message.trashed);
    found.push({ icon: Inbox, name: spam ? "Not spam" : "Move to Inbox", change: TO.inbox });
  }
  if (!sent && messages.some((message) => !message.spam && !message.trashed)) {
    found.push({ icon: OctagonAlert, name: "Report spam", shortcut: "J", change: TO.spam });
  }
  if (messages.some((message) => !message.trashed)) {
    found.push({ icon: Trash2, name: "Delete", shortcut: "Del", change: TO.trash });
  }
  return found;
}

function Row(props: {
  id: string;
  message: Message;
  sent: boolean;
  open: boolean;
  picked: boolean;
  /** Whether any is selected, which shows all the ticks. */
  picking: boolean;
  /** Whether its menu is open. */
  aimed: boolean;
  onPick: (event: MouseEvent, ticked: boolean) => void;
  onMenu: () => void;
}) {
  const { message } = props;
  const who = props.sent ? `To ${names(message.to)}` : names(message.from);
  return (
    // The browser skips the layout of rows that are out of view.
    <div
      id={props.id}
      role="option"
      aria-selected={props.picking ? props.picked : props.open}
      aria-current={props.open}
      onClick={(event) => props.onPick(event, false)}
      onContextMenu={props.onMenu}
      className={cn(
        "group/row relative h-[76px] py-2.5 pr-4 pl-10 [contain-intrinsic-size:auto_76px] [content-visibility:auto] hover:bg-muted/50",
        (props.open || props.picked) && "bg-muted hover:bg-muted",
        props.aimed && "ring-2 ring-ring/50 ring-inset",
      )}
    >
      <Tip text="Select">
        <span
          onClick={(event) => {
            event.stopPropagation();
            props.onPick(event, true);
          }}
          className="absolute inset-y-0 left-0 flex w-10 justify-center pt-3"
        >
          <Tick on={props.picked} className={cn(!props.picking && "hidden group-hover/row:grid")} />
          {message.unread && (
            <span
              role="img"
              aria-label="Unread"
              className={cn("mt-1 size-2 rounded-full bg-primary group-hover/row:hidden", props.picking && "hidden")}
            />
          )}
        </span>
      </Tip>
      <div className="flex items-center gap-1.5">
        <span className={cn("flex-1 truncate text-sm", message.unread && "font-semibold")}>{who}</span>
        {message.important && (
          <ImportantIcon role="img" aria-label="Important" className={cn("size-3.5 shrink-0", IMPORTANT)} />
        )}
        {message.starred && (
          <Star role="img" aria-label="Starred" className="size-3 shrink-0 fill-current text-yellow-500" />
        )}
        <span className="text-xs text-muted-foreground">{shortDate(message.received)}</span>
      </div>
      <div className={cn("truncate text-sm", !message.unread && "text-muted-foreground")}>{message.subject}</div>
      <div className="truncate text-xs leading-5 text-muted-foreground">{message.preview}</div>
    </div>
  );
}

function Tick({ on, partly, className }: { on: boolean; partly?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-4 place-items-center rounded border border-muted-foreground/60 [&_svg]:size-3 [&_svg]:stroke-3",
        on && "border-primary bg-primary text-primary-foreground",
        className,
      )}
    >
      {on && (partly ? <Minus /> : <Check />)}
    </span>
  );
}

/** The end of the loaded messages: when in view, it loads more. */
function More(props: { next: string; busy: boolean; failed: boolean; onMore: () => void }) {
  const { next, busy, failed, onMore } = props;
  const row = useRef<HTMLDivElement>(null);
  const load = useRef(onMore);
  useEffect(() => {
    load.current = onMore;
  });
  useEffect(() => {
    if (failed || busy) return;
    const watch = new IntersectionObserver(([row]) => row?.isIntersecting && load.current());
    watch.observe(row.current!);
    return () => watch.disconnect();
    // Looks again after each page, as a short one leaves this in view.
  }, [next, busy, failed]);
  return (
    <div ref={row} className="flex h-16 items-center justify-center gap-2 text-sm text-muted-foreground">
      {failed ? (
        <>
          Could not load more.
          <Button variant="outline" size="sm" onClick={onMore}>
            Try again
          </Button>
        </>
      ) : (
        <>
          <Loader2 className="size-4 animate-spin" /> Loading more…
        </>
      )}
    </div>
  );
}
