import { useMutation } from "@tanstack/react-query";
import { Loader2, SendHorizontal, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import * as api from "./api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/ui/alert-dialog";
import { Button } from "./components/ui/button";

/** `start` is the text it began with, such as the quote in a reply. */
export type Writing = api.Draft & { account: number; start: string };

// Kept on this computer until it is sent or discarded, so that closing the window loses nothing.
const KEY = "draft";
const keep = (draft: Writing) => localStorage.setItem(KEY, JSON.stringify(draft));
export const forget = () => localStorage.removeItem(KEY);
export const kept = (): Writing | null => JSON.parse(localStorage.getItem(KEY) ?? "null");

export function Composer(props: {
  draft: Writing;
  /** The address it is sent from. */
  from: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [draft, setDraft] = useState(props.draft);
  const [copies, setCopies] = useState(!!(draft.cc || draft.bcc));
  const [asking, setAsking] = useState(false);
  const close = () => {
    forget();
    props.onClose();
  };
  const sending = useMutation<unknown, api.Problem>({
    mutationFn: () => {
      const { account, start: _, ...mail } = draft;
      return api.send(account, mail);
    },
    onSuccess: () => {
      close();
      props.onSent();
      toast("Sent");
    },
  });

  const text = useRef<HTMLTextAreaElement>(null);
  const to = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!props.draft.to) return to.current!.focus();
    // Above the quote.
    text.current!.focus();
    text.current!.setSelectionRange(0, 0);
  }, [props.draft]);

  const field = (name: "to" | "cc" | "bcc" | "subject" | "text") => ({
    value: draft[name],
    disabled: sending.isPending,
    onChange: (event: { target: { value: string } }) => {
      const changed = { ...draft, [name]: event.target.value };
      setDraft(changed);
      keep(changed);
    },
  });
  const written =
    draft.text !== draft.start || (!draft.answers && !!(draft.to || draft.cc || draft.bcc || draft.subject));
  const title = draft.answers ? "Reply" : "New message";

  return (
    <section
      role="dialog"
      aria-label={title}
      className="fixed right-5 bottom-5 z-10 flex h-[min(520px,calc(100%-4rem))] w-[520px] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl"
    >
      <header className="flex items-center gap-2 border-b py-2 pr-2 pl-4">
        <h2 className="text-sm font-medium">{title}</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">from {props.from}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Discard"
          title="Discard"
          disabled={sending.isPending}
          onClick={() => (written ? setAsking(true) : close())}
        >
          <X />
        </Button>
      </header>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          sending.mutate();
        }}
        // Enter in a line above must not send what is not finished.
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
        }}
      >
        <div className={ROW}>
          <Line label="To">
            <input ref={to} className={INPUT} {...field("to")} />
          </Line>
          {!copies && (
            <Button type="button" variant="ghost" size="xs" aria-label="Cc and Bcc" onClick={() => setCopies(true)}>
              Cc/Bcc
            </Button>
          )}
        </div>
        {copies && (
          <>
            <div className={ROW}>
              <Line label="Cc">
                <input className={INPUT} {...field("cc")} />
              </Line>
            </div>
            <div className={ROW}>
              <Line label="Bcc">
                <input className={INPUT} {...field("bcc")} />
              </Line>
            </div>
          </>
        )}
        <div className={ROW}>
          <Line label="Subject">
            <input className={INPUT} {...field("subject")} />
          </Line>
        </div>
        <textarea
          ref={text}
          aria-label="Message"
          className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 text-sm leading-6 outline-none"
          {...field("text")}
        />
        <footer className="flex items-center gap-3 px-4 py-3">
          <Button type="submit" disabled={sending.isPending || !(draft.to + draft.cc + draft.bcc).trim()}>
            {sending.isPending ? <Loader2 className="animate-spin" /> : <SendHorizontal />} Send
          </Button>
          {sending.error && (
            <p role="alert" className="min-w-0 flex-1 text-xs break-words text-destructive">
              {sending.error.message}
            </p>
          )}
        </footer>
      </form>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this message?</AlertDialogTitle>
            <AlertDialogDescription>What you have written will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep writing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={close}>
              Discard message
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

const ROW = "flex shrink-0 items-center border-b pr-3 focus-within:border-ring";
const INPUT = "h-9 min-w-0 flex-1 bg-transparent text-sm outline-none";

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 px-4">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
