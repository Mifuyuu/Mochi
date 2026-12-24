import { useMutation } from "@tanstack/react-query";
import { Loader2, Paperclip, SendHorizontal, X } from "lucide-react";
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
import { fileSize } from "./format";
import { cn } from "./lib/utils";

export type Beginning = Omit<api.Draft, "files">;
/** A file to send. It has to be chosen again after Mochi was closed, as only its name is kept. */
type Chosen = { name: string; size: number; file: File | null };
/** `start` is the text it began with, such as the quote in a reply. */
export type Writing = Beginning & { account: number; start: string; files: Chosen[] };

/** What Gmail allows, for all files together. */
const MAX_FILES = 25 * 1024 * 1024;

// Kept on this computer until it is sent or discarded, so that closing the window loses nothing.
const KEY = "draft";
const keep = (draft: Writing) => {
  const files = draft.files.map((file) => ({ ...file, file: null }));
  localStorage.setItem(KEY, JSON.stringify({ ...draft, files }));
};
export const forget = () => localStorage.removeItem(KEY);
export const kept = (): Writing | null => {
  const draft = JSON.parse(localStorage.getItem(KEY) ?? "null");
  // Those from before there were files have none.
  return draft && { files: [], ...draft };
};

const read = ({ name, file }: Chosen) =>
  new Promise<api.Draft["files"][number]>((resolve, reject) => {
    const reader = new FileReader();
    // After the comma of a “data:” address.
    reader.onload = () => resolve({ name, kind: file!.type, data: String(reader.result).split(",")[1] ?? "" });
    // Such as when it was changed or deleted since.
    reader.onerror = () => reject({ signedOut: false, message: `“${name}” could not be read. Attach it again.` });
    reader.readAsDataURL(file!);
  });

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
    mutationFn: async () => {
      const { account, start: _, files, ...mail } = draft;
      return api.send(account, { ...mail, files: await Promise.all(files.map(read)) });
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

  const change = (changes: Partial<Writing>) => {
    const changed = { ...draft, ...changes };
    setDraft(changed);
    keep(changed);
  };
  const picker = useRef<HTMLInputElement>(null);
  const attach = (list: FileList | null) => {
    const chosen = [...(list ?? [])].map((file) => ({ name: file.name, size: file.size, file }));
    // In the place of those with the same name that have to be chosen again.
    const others = draft.files.filter(({ name, file }) => file || !chosen.some((one) => one.name === name));
    change({ files: [...others, ...chosen] });
  };
  const missing = draft.files.some(({ file }) => !file);
  const tooLarge = draft.files.reduce((sum, { size }) => sum + size, 0) > MAX_FILES;
  const problem = missing
    ? "Mochi was closed since. Attach the crossed out files again, or remove them."
    : tooLarge
      ? "Gmail sends at most 25 MB of files."
      : sending.error?.message;

  const field = (name: "to" | "cc" | "bcc" | "subject" | "text") => ({
    value: draft[name],
    disabled: sending.isPending,
    onChange: (event: { target: { value: string } }) => change({ [name]: event.target.value }),
  });
  const written =
    draft.text !== draft.start ||
    draft.files.length > 0 ||
    (!draft.answers && !!(draft.to || draft.cc || draft.bcc || draft.subject));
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
        {draft.files.length > 0 && (
          <ul aria-label="Files" className="flex max-h-24 shrink-0 flex-wrap gap-2 overflow-y-auto px-4 pt-2">
            {draft.files.map((file, i) => (
              <li key={i} className="flex h-7 max-w-full items-center gap-2 rounded-md border pl-2.5 text-xs">
                <span className={cn("truncate", !file.file && "line-through")}>{file.name}</span>
                <span className="shrink-0 text-muted-foreground">{fileSize(file.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Remove ${file.name}`}
                  disabled={sending.isPending}
                  onClick={() => change({ files: draft.files.filter((_, other) => other !== i) })}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <footer className="flex items-center gap-3 px-4 py-3">
          <Button type="submit" disabled={sending.isPending || missing || tooLarge || !(draft.to + draft.cc + draft.bcc).trim()}>
            {sending.isPending ? <Loader2 className="animate-spin" /> : <SendHorizontal />} Send
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              attach(event.target.files);
              // So that the same one can be chosen again.
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Attach files"
            title="Attach files"
            disabled={sending.isPending}
            onClick={() => picker.current!.click()}
          >
            <Paperclip />
          </Button>
          {problem && (
            <p role="alert" className="min-w-0 flex-1 text-xs break-words text-destructive">
              {problem}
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
