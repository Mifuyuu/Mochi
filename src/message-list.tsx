import { Loader2, RefreshCw, Star } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef } from "react";

import type { Message, Problem } from "./api";
import { Button } from "./components/ui/button";
import { names, shortDate } from "./format";
import { cn } from "./lib/utils";
import { Failed, Waiting } from "./states";

export function MessageList(props: {
  title: string;
  /** Whether to show who messages went to, instead of who they came from. */
  sent: boolean;
  /** Said when there are none. */
  empty: string;
  /** Undefined while there are none to show yet. */
  messages: Message[] | undefined;
  open: string | null;
  unread: string | null;
  busy: boolean;
  problem: Problem | null;
  /** The page after the loaded ones, if any. */
  next: string | null;
  moreFailed: boolean;
  onOpen: (message: Message) => void;
  onRefresh: () => void;
  onRetry: () => void;
  onMore: () => void;
}) {
  const { messages, open, onOpen } = props;
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const move = (event: KeyboardEvent) => {
    if (!messages?.length) return;
    const last = messages.length - 1;
    const at = messages.findIndex((message) => message.id === open);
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
      <div className="flex items-center gap-2 px-4 pt-4 pb-3">
        <h1 className="flex-1 text-2xl font-semibold tracking-tight">{props.title}</h1>
        {props.unread && <span className="text-xs text-muted-foreground">{props.unread} unread</span>}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh"
          title="Refresh"
          disabled={props.busy}
          onClick={props.onRefresh}
        >
          <RefreshCw className={cn(props.busy && "animate-spin")} />
        </Button>
      </div>
      {props.problem ? (
        <Failed title="Could not load messages" problem={props.problem} onRetry={props.onRetry} />
      ) : !messages ? (
        <Waiting>Loading messages…</Waiting>
      ) : messages.length === 0 ? (
        <p className="m-auto text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <div
          ref={list}
          role="listbox"
          aria-label={props.title}
          aria-activedescendant={open ? `${id}-${open}` : undefined}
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
              selected={message.id === open}
              onClick={() => onOpen(message)}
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
      )}
    </section>
  );
}

function Row(props: {
  id: string;
  message: Message;
  sent: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  const { message } = props;
  const who = props.sent ? `To ${names(message.to)}` : names(message.from);
  return (
    // The browser skips the layout of rows that are out of view.
    <div
      id={props.id}
      role="option"
      aria-selected={props.selected}
      onClick={props.onClick}
      className="h-[76px] px-4 py-2.5 [contain-intrinsic-size:auto_76px] [content-visibility:auto] hover:bg-muted/50 aria-selected:bg-muted"
    >
      <div className="flex items-center gap-1.5">
        {message.unread && (
          <span role="img" aria-label="Unread" className="size-2 shrink-0 rounded-full bg-primary" />
        )}
        <span className={cn("flex-1 truncate text-sm", message.unread && "font-semibold")}>{who}</span>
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
