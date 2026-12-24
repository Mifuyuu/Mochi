import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, Download, Forward, Loader2, Mail, Reply, ReplyAll, Star, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { Avatar, AvatarFallback } from "./components/ui/avatar";
import { Button } from "./components/ui/button";
import type { Beginning } from "./composer";
import { fileSize, longDate, names, recipients } from "./format";
import { safeHtml, shownText, splitLinks, webAddress } from "./html";
import { useShortcuts } from "./shortcuts";
import { Failed, Waiting } from "./states";
import { Tool } from "./tool";

type Props = {
  account: number;
  /** The address of the account. */
  own: string;
  message: api.Message;
  /** The body was loaded, so the message has been read. */
  onRead: (message: api.Message) => void;
  onChange: (change: api.Change) => void;
  onWrite: (draft: Beginning) => void;
  onSignIn: () => void;
};

/** Give it the message as its key, so that nothing of one message carries over to the next. */
export function Reader({ account, own, message, onRead, onChange, onWrite, onSignIn }: Props) {
  const body = useQuery<api.Body, api.Problem>({
    queryKey: ["body", account, message.id],
    queryFn: async () => {
      const body = await api.body(account, message.id);
      onRead(message);
      return body;
    },
    // Only the open message is kept in memory.
    gcTime: 0,
  });
  const [leaving, setLeaving] = useState<string | null>(null);
  const open = (address: string) =>
    api.openLink(address).catch((e: api.Problem) => toast.error(e.message));
  // The text of a link can say anything, unless it is the address itself.
  const follow = (address: string, text: string) =>
    webAddress(text) === address ? open(address) : setLeaving(address);

  const article = useRef<HTMLElement>(null);
  const to = (everyone: boolean) => recipients({ ...message, ...body.data! }, own, everyone);
  const several = body.data && (to(true).to !== to(false).to || to(true).cc !== "");
  const quoted = (links: boolean) => {
    const page = article.current?.querySelector("iframe")?.contentDocument;
    const text = body.data!.html ? (page ? shownText(page, links) : "") : body.data!.text;
    return text.trim().replace(/(\r?\n\s*){3,}/g, "\n\n");
  };
  const subject = message.subject === "(no subject)" ? "" : message.subject;
  const reply = (everyone: boolean) =>
    onWrite({
      title: "Reply",
      ...to(everyone),
      bcc: "",
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
      text: `\n\nOn ${longDate(message.received)}, ${message.from} wrote:\n${quoted(false).replace(/^/gm, "> ")}\n`,
      answers: message.id,
    });
  const forward = () => {
    const head = [
      "---------- Forwarded message ----------",
      `From: ${message.from}`,
      `Date: ${longDate(message.received)}`,
      `Subject: ${subject}`,
      `To: ${message.to}`,
      ...(body.data!.cc ? [`Cc: ${body.data!.cc}`] : []),
    ];
    onWrite({
      title: "Forward",
      to: "",
      cc: "",
      bcc: "",
      subject: /^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`,
      text: `\n\n${head.join("\n")}\n\n${quoted(true)}\n`,
      answers: null,
      // With the pictures of the text, as it goes on without them.
      files: body.data!.files.map(({ part, name, kind, size }) => ({
        name,
        kind,
        size,
        file: null,
        original: { message: message.id, part },
      })),
    });
  };
  useShortcuts({ r: !!body.data && (() => reply(false)), f: !!body.data && forward });
  const files = body.data?.files.filter(({ inText }) => !inText) ?? [];

  const from = names(message.from);
  const initials = from.split(/\s+/).slice(0, 2).map((word) => [...word][0]).join("");
  return (
    <article ref={article} className="flex min-w-0 flex-1 flex-col">
      <header className="flex flex-col gap-4 px-8 pt-6 pb-5 select-text">
        <div className="flex items-start gap-4">
          <h1 className="min-w-0 flex-1 text-xl font-semibold tracking-tight break-words">{message.subject}</h1>
          <div className="flex gap-1">
            <Tool icon={Reply} name="Reply" shortcut="R" disabled={!body.data} onClick={() => reply(false)} />
            {several && <Tool icon={ReplyAll} name="Reply all" onClick={() => reply(true)} />}
            <Tool icon={Forward} name="Forward" shortcut="F" disabled={!body.data} onClick={forward} />
            <Tool
              icon={Star}
              name="Star"
              shortcut="S"
              pressed={message.starred}
              onClick={() => onChange({ starred: !message.starred })}
            />
            {/* It is marked read once it has loaded. */}
            <Tool
              icon={Mail}
              name="Mark as unread"
              shortcut="U"
              disabled={message.unread}
              onClick={() => onChange({ unread: true })}
            />
            {message.inbox && (
              <Tool icon={Archive} name="Archive" shortcut="E" onClick={() => onChange({ inbox: false })} />
            )}
            <Tool icon={Trash2} name="Delete" shortcut="Del" onClick={() => onChange({ trashed: true, inbox: false })} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Avatar className="size-10">
            <AvatarFallback>{initials.toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 text-sm">
            {/* With the address, as anyone can use any name. */}
            <p className="truncate font-medium">{message.from}</p>
            <p className="truncate text-xs text-muted-foreground">To {message.to}</p>
          </div>
          <time className="text-xs text-muted-foreground">{longDate(message.received)}</time>
        </div>
        {files.length > 0 && (
          <ul aria-label="Files" className="flex max-h-28 flex-wrap gap-2 overflow-y-auto">
            {files.map((file) => (
              <li key={file.part} className="max-w-full">
                <SaveFile account={account} id={message.id} file={file} />
              </li>
            ))}
          </ul>
        )}
      </header>
      {body.data ? (
        <Content account={account} id={message.id} body={body.data} onLink={follow} />
      ) : body.error && !body.isFetching ? (
        <Failed
          title="Could not load message"
          problem={body.error}
          onRetry={body.error.signedOut ? onSignIn : () => void body.refetch()}
        />
      ) : (
        <Waiting>Loading message…</Waiting>
      )}
      <AlertDialog open={leaving !== null} onOpenChange={(open) => !open && setLeaving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              Open {leaving && new URL(leaving).hostname}?
            </AlertDialogTitle>
            <AlertDialogDescription className="line-clamp-6 break-all">
              This link leads to {leaving}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => leaving && open(leaving)}>
              Open in browser
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}

function SaveFile({ account, id, file }: { account: number; id: string; file: api.File }) {
  const saving = useMutation<string, api.Problem>({
    mutationFn: () => api.saveFile(account, id, file.part),
    onSuccess: (name) =>
      toast(`Saved ${name}`, {
        description: "It is in your Downloads folder.",
        action: {
          label: "Show",
          onClick: () => void api.showFile(name).catch((e: api.Problem) => toast.error(e.message)),
        },
      }),
    onError: (problem) => toast.error(problem.message),
  });
  return (
    <Button
      variant="outline"
      size="sm"
      className="max-w-full"
      title={`Save ${file.name}`}
      disabled={saving.isPending}
      onClick={() => saving.mutate()}
    >
      {saving.isPending ? <Loader2 className="animate-spin" /> : <Download />}
      <span className="truncate">{file.name}</span>
      <span className="text-xs font-normal text-muted-foreground">{fileSize(file.size)}</span>
    </Button>
  );
}

type ContentProps = {
  account: number;
  id: string;
  body: api.Body;
  onLink: (address: string, text: string) => void;
};

function Content({ account, id, body, onLink }: ContentProps) {
  if (body.html) return <HtmlBody account={account} id={id} body={body} onLink={onLink} />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8">
      <div className="max-w-2xl text-sm leading-6 break-words whitespace-pre-wrap select-text">
        {splitLinks(body.text.trimEnd()).map((piece, i) => {
          const address = i % 2 === 1 ? webAddress(piece) : null;
          if (!address) return piece;
          return (
            <a
              key={i}
              href={address}
              className="underline underline-offset-3"
              onClick={(event) => {
                event.preventDefault();
                onLink(address, piece);
              }}
            >
              {piece}
            </a>
          );
        })}
        {!body.text.trim() && <p className="text-muted-foreground">This message has no text.</p>}
        {body.pictures.map((picture, i) => (
          <AttachedPicture key={i} account={account} id={id} picture={picture} />
        ))}
      </div>
    </div>
  );
}

function AttachedPicture(props: { account: number; id: string; picture: api.Picture }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const pictures = new Pictures();
    void pictures.show(image.current!, () => file(props.account, props.id, props.picture));
    return () => pictures.release();
  }, [props.account, props.id, props.picture]);
  return <img ref={image} alt={props.picture.name} className="mt-4 max-w-full rounded-md" />;
}

const file = async (account: number, id: string, picture: api.Picture) =>
  picture.data ?? (await api.attachment(account, id, picture.part!));

/** Puts pictures in the page, and frees them with it. */
class Pictures {
  private urls: string[] = [];
  private released = false;

  /** One that cannot be loaded keeps its words. */
  async show(image: HTMLImageElement, load: () => Promise<ArrayBuffer | string>) {
    const file = await load().catch(() => null);
    if (file === null || this.released) return;
    if (typeof file === "string") {
      image.src = file;
      return;
    }
    const url = URL.createObjectURL(new Blob([file]));
    this.urls.push(url);
    image.src = url;
  }

  release() {
    this.released = true;
    for (const url of this.urls) URL.revokeObjectURL(url);
  }

  async showAll(images: HTMLImageElement[], load: (image: HTMLImageElement) => Promise<ArrayBuffer | string>) {
    const waiting = images.values();
    const work = async () => {
      for (const image of waiting) {
        if (this.released) return;
        await this.show(image, () => load(image));
      }
    };
    await Promise.all(Array.from({ length: 6 }, work));
  }
}

function HtmlBody({ account, id, body, onLink }: ContentProps) {
  const page = useMemo(() => safeHtml(body), [body]);
  const [document, setDocument] = useState<Document | null>(null);

  useEffect(() => {
    if (!document) return;
    const pictures = new Pictures();
    const images = [...document.querySelectorAll<HTMLImageElement>("img[data-part], img[data-web]")].filter(
      // Hidden ones on the web only tell the sender that the message was opened. Safari has this since 17.4.
      (image) => !image.dataset.web || (image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true),
    );
    void pictures.showAll(images, ({ dataset }) =>
      dataset.web ? api.webPicture(dataset.web) : file(account, id, body.pictures[Number(dataset.part)]!),
    );
    return () => pictures.release();
  }, [document, account, id, body]);

  const follow = useRef(onLink);
  useEffect(() => {
    follow.current = onLink;
  });
  useEffect(() => {
    if (!document) return;
    const click = (event: Event) => {
      // Not `instanceof`: the frame has its own classes.
      const link = (event.target as Element).closest?.("a, area");
      if (!link) return;
      event.preventDefault();
      const address = webAddress(link.getAttribute("href") ?? "");
      if (address && event.type === "click") follow.current(address, link.textContent ?? "");
    };
    document.addEventListener("click", click);
    document.addEventListener("auxclick", click);
    // What is pressed in the frame does not reach the app. Ctrl+A selects the text of the message.
    const press = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyA") return;
      if (!window.dispatchEvent(new KeyboardEvent("keydown", event))) event.preventDefault();
    };
    document.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("click", click);
      document.removeEventListener("auxclick", click);
      document.removeEventListener("keydown", press);
    };
  }, [document]);

  return (
    // No scripts, forms, windows or navigation: only what this page adds from outside.
    <iframe
      title="Message"
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={page}
      onLoad={(event) => setDocument(event.currentTarget.contentDocument)}
      className="min-h-0 flex-1 border-t bg-white"
    />
  );
}
