import { useMutation } from "@tanstack/react-query";
import { Loader2, Maximize2, Minimize2, Paperclip, SendHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { Editor } from "./editor";
import { fileSize, wrong } from "./format";
import { cn } from "./lib/utils";
import { Recipients } from "./recipients";
import { Tip } from "./tip";
import { asHtml, outgoing } from "./rich-text";

/**
 * A file to send. One from this computer has to be chosen again after Mochi was closed, as only its
 * name is kept. One of a forwarded message stays in Gmail, and `original` tells where.
 */
type Chosen = Omit<api.Draft["files"][number], "data"> & { size: number; file: File | null };
export type Beginning = Omit<api.Draft, "files" | "html"> & { title: "New message" | "Reply" | "Forward"; files?: Chosen[] };
/** `start` is the HTML it began with, such as the quote in a reply. */
export type Writing = Omit<Beginning, "text"> & { account: number; html: string; start: string; files: Chosen[] };

/** The milliseconds in which sending can be undone. An object, so that tests need not wait. */
export const UNDO = { wait: 5000 };

/** What Gmail allows, for all files together. */
const MAX_FILES = 25 * 1024 * 1024;

// Kept on this computer until it is sent or discarded, so that closing the window loses nothing.
let current: string | null = null;
let saving: Promise<unknown> = Promise.resolve();
/** One at a time, or an older one could be saved last. */
const save = (draft: string | null) => {
  current = draft;
  saving = saving
    .then(() => draft === current && api.saveDraft(draft))
    .catch(({ message }: api.Problem) => toast.error(`Your message could not be saved. ${message}`, { id: "draft" }));
};
/** To be called once, before `kept`. */
export const loadDraft = async () => {
  // Older versions kept it there, not encrypted.
  const old = localStorage.getItem("draft");
  if (old) {
    await api.saveDraft(old);
    localStorage.removeItem("draft");
  }
  current = await api.draft();
  return true;
};
/** Resolves once it is saved, or could not be. */
export const keep = (draft: Writing) => {
  const files = draft.files.map((file) => ({ ...file, file: null }));
  save(JSON.stringify({ ...draft, files }));
  return saving;
};
export const forget = () => save(null);
export const kept = (): Writing | null => {
  const draft = JSON.parse(current ?? "null");
  if (!draft) return null;
  // Those from older versions have no files or title, and plain text.
  const { text, ...others } = draft;
  const older = text === undefined ? {} : { html: asHtml(text), start: asHtml(draft.start) };
  return { files: [], title: draft.answers ? "Reply" : "New message", ...others, ...older };
};

const read = ({ name, kind, file, original }: Chosen) =>
  new Promise<api.Draft["files"][number]>((resolve, reject) => {
    if (original) return resolve({ name, kind, data: "", original });
    const reader = new FileReader();
    // After the comma of a “data:” address.
    reader.onload = () => resolve({ name, kind, data: String(reader.result).split(",")[1] ?? "" });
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
  /** Whether the message is on its way. It then stays here, hidden, and comes back if that fails. */
  onLeaving: (leaving: boolean) => void;
}) {
  const [draft, setDraft] = useState(props.draft);
  const [copies, setCopies] = useState(!!(draft.cc || draft.bcc));
  const [asking, setAsking] = useState(false);
  const [large, setLarge] = useState(false);
  const Resize = large ? Minimize2 : Maximize2;
  const close = () => {
    forget();
    props.onClose();
  };
  const sending = useMutation<unknown, api.Problem>({
    mutationFn: async () => {
      const { account, start: _, title: __, html, files, ...mail } = draft;
      return api.send(account, { ...mail, ...outgoing(html), files: await Promise.all(files.map(read)) });
    },
    onSuccess: () => {
      close();
      props.onSent();
      toast("Sent", { id: "send", duration: undefined, action: undefined });
    },
    onError: () => toast.dismiss("send"),
  });
  const [waiting, setWaiting] = useState(false);
  const [refused, setRefused] = useState<string>();
  const leaving = waiting || sending.isPending;
  const send = () => {
    const one = wrong(draft.to) ?? wrong(draft.cc) ?? wrong(draft.bcc);
    setRefused(one && `“${one}” is not an email address.`);
    if (one) return;
    sending.reset();
    setWaiting(true);
    toast("Sending…", {
      id: "send",
      duration: Infinity,
      action: { label: "Undo", onClick: () => setWaiting(false) },
    });
  };
  const { mutate } = sending;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setWaiting(false);
      toast("Sending…", { id: "send", duration: Infinity, action: undefined });
      mutate();
    }, UNDO.wait);
    // Also when the account goes. What is written is still kept then.
    return () => clearTimeout(timer);
  }, [waiting, mutate]);
  const { onLeaving } = props;
  useEffect(() => {
    onLeaving(leaving);
    return () => {
      onLeaving(false);
    };
  }, [leaving, onLeaving]);

  const to = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!props.draft.to) to.current!.focus();
  }, [props.draft]);

  const change = (changes: Partial<Writing>) => {
    const changed = { ...draft, ...changes };
    setDraft(changed);
    keep(changed);
  };
  const picker = useRef<HTMLInputElement>(null);
  const attach = (list: FileList | null) => {
    const chosen = [...(list ?? [])].map((file) => ({ name: file.name, kind: file.type, size: file.size, file }));
    // In the place of those with the same name that have to be chosen again.
    const others = draft.files.filter(({ name, file, original }) => file || original || !chosen.some((one) => one.name === name));
    change({ files: [...others, ...chosen] });
  };
  const missing = draft.files.some(({ file, original }) => !file && !original);
  const tooLarge = draft.files.reduce((sum, { size }) => sum + size, 0) > MAX_FILES;
  const problem = missing
    ? "Mochi was closed since. Attach the crossed out files again, or remove them."
    : tooLarge
      ? "Gmail sends at most 25 MB of files."
      : (refused ?? sending.error?.message);

  const line = (label: string, name: "to" | "cc" | "bcc") => (
    <Recipients
      label={label}
      input={name === "to" ? to : undefined}
      value={draft[name]}
      disabled={sending.isPending}
      account={draft.account}
      own={props.from}
      onChange={(value) => change({ [name]: value })}
    />
  );
  const { title } = draft;
  const written =
    draft.html !== draft.start ||
    draft.files.some(({ original }) => !original) ||
    (!draft.answers && !!(draft.to || draft.cc || draft.bcc)) ||
    (title === "New message" && !!draft.subject);

  return (
    <section
      role="dialog"
      aria-label={title}
      hidden={leaving}
      className={cn(
        "fixed z-10 flex flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl",
        "transition-[right,bottom,width,height] duration-200 ease-out motion-reduce:transition-none",
        large
          ? "right-[max(2rem,calc(50%-480px))] bottom-8 h-[calc(100%-6rem)] w-[min(960px,calc(100%-4rem))]"
          : "right-5 bottom-5 h-[min(520px,calc(100%-4rem))] w-[520px]",
      )}
    >
      <header className="flex items-center gap-2 border-b py-2 pr-2 pl-4">
        <h2 className="text-sm font-medium">{title}</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">from {props.from}</span>
        <Tip text={large ? "Make smaller" : "Make larger"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={large ? "Make smaller" : "Make larger"}
            // The caret stays in the text.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setLarge(!large)}
          >
            <Resize />
          </Button>
        </Tip>
        <Tip text="Discard">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Discard"
            disabled={sending.isPending}
            onClick={() => (written ? setAsking(true) : close())}
          >
            <X />
          </Button>
        </Tip>
      </header>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        // Enter in a line above must not send what is not finished.
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
        }}
      >
        <div className={ROW}>
          {line("To", "to")}
          {!copies && (
            <Button type="button" variant="ghost" size="xs" aria-label="Cc and Bcc" onClick={() => setCopies(true)}>
              Cc/Bcc
            </Button>
          )}
        </div>
        {copies && (
          <>
            <div className={ROW}>{line("Cc", "cc")}</div>
            <div className={ROW}>{line("Bcc", "bcc")}</div>
          </>
        )}
        <div className={ROW}>
          <label className="flex min-w-0 flex-1 items-center gap-2 px-4">
            <span className="w-14 shrink-0 text-xs text-muted-foreground">Subject</span>
            <input
              className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
              value={draft.subject}
              disabled={sending.isPending}
              onChange={(event) => change({ subject: event.target.value })}
            />
          </label>
        </div>
        <Editor
          label="Message"
          start={props.draft.html}
          focused={!!props.draft.to}
          disabled={sending.isPending}
          onChange={(html) => change({ html })}
        />
        {draft.files.length > 0 && (
          <ul aria-label="Files" className="flex max-h-24 shrink-0 flex-wrap gap-2 overflow-y-auto px-4 pt-2">
            {draft.files.map((file, i) => (
              <li key={i} className="flex h-7 max-w-full items-center gap-2 rounded-md border pl-2.5 text-xs">
                <span className={cn("truncate", !file.file && !file.original && "line-through")}>{file.name}</span>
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
          <Tip text="Attach files">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Attach files"
              disabled={sending.isPending}
              onClick={() => picker.current!.click()}
            >
              <Paperclip />
            </Button>
          </Tip>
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

const ROW = "relative flex shrink-0 items-center border-b pr-3 focus-within:border-ring";
