import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, BadgeCheck, Download, Forward, Inbox, Loader2, Mail, OctagonAlert, Reply, ReplyAll, Star, Sun, Trash2, TriangleAlert } from "lucide-react";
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
import { claimed, fileSize, longDate, recipients, sender } from "./format";
import { isDark, safeHtml, shownText, splitLinks, webAddress } from "./html";
import { brandOf } from "./queries";
import { cn } from "./lib/utils";
import { useShortcuts } from "./shortcuts";
import { Failed, Waiting } from "./states";
import { Tip } from "./tip";
import { IMPORTANT, ImportantIcon, Tool } from "./tool";

type Props = {
  account: number;
  /** The address of the account. */
  own: string;
  message: api.Message;
  /** Whether it is shown among those that the user sent. */
  sent: boolean;
  /** The body was loaded, so the message has been read. */
  onRead: (message: api.Message) => void;
  onChange: (change: api.Change) => void;
  onWrite: (draft: Beginning) => void;
  onSignIn: () => void;
};

/** Give it the message as its key, so that nothing of one message carries over to the next. */
export function Reader({ account, own, message, sent, onRead, onChange, onWrite, onSignIn }: Props) {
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
  /** Whether the dark theme leaves the colors of the message alone. */
  const [original, setOriginal] = useState(false);
  const open = (address: string) =>
    api.openLink(address).catch((e: api.Problem) => toast.error(e.message));
  // Asks first, unless the site it leads to can be read in plain text. In HTML, styles can make a link
  // look like any other.
  const follow = (address: string, plain = "") =>
    plain.toLowerCase().startsWith(new URL(address).origin) ? open(address) : setLeaving(address);

  const article = useRef<HTMLElement>(null);
  const to = (everyone: boolean) => recipients({ ...message, ...body.data! }, own, everyone);
  const several = body.data && (to(true).to !== to(false).to || to(true).cc !== "");
  const quoted = (links: boolean) => {
    const page = article.current?.querySelector("iframe")?.contentDocument;
    const text = body.data!.html ? (page ? shownText(page, links) : "") : body.data!.text;
    // For `^` below, \r and \n would be the ends of two lines.
    return text.trim().replace(/\r\n/g, "\n").replace(/(\n\s*){3,}/g, "\n\n");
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

  // Only seen here: asking now could tell the sender that the message was opened.
  const verified = useQuery({ ...brandOf(message.domain ?? ""), enabled: false });
  const brand = message.domain && !message.spam ? verified.data : null;
  const owns =
    brand &&
    `The sender of this email has verified that they own ${brand.domain} and the logo in the profile image`;
  const { name, address } = sender(message.from);
  const claim = claimed(message.from);
  const warning = claim
    ? `The name of this sender contains “${claim}”, but the message came from ${address}.`
    : message.doubtful
      ? `Gmail could not confirm that this message is from ${address}.`
      : null;
  const initials = name.split(/\s+/).slice(0, 2).map((word) => [...word][0]).join("");
  return (
    <article ref={article} className="flex min-w-0 flex-1 flex-col">
      <header className="flex flex-col gap-4 px-8 pt-6 pb-5 select-text">
        <div className="flex flex-col gap-3">
          <div className="-ml-2 flex flex-wrap gap-1">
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
            <Tool
              icon={ImportantIcon}
              name="Mark as important"
              shortcut="I"
              pressed={message.important}
              on={IMPORTANT}
              onClick={() => onChange({ important: !message.important })}
            />
            {/* It is marked read once it has loaded. */}
            <Tool
              icon={Mail}
              name="Mark as unread"
              shortcut="U"
              disabled={message.unread}
              onClick={() => onChange({ unread: true })}
            />
            {message.inbox && !message.spam && (
              <Tool icon={Archive} name="Archive" shortcut="E" onClick={() => onChange(api.TO.archive)} />
            )}
            {(!message.inbox || message.spam) && !sent && (
              <Tool
                icon={Inbox}
                name={message.spam && !message.trashed ? "Not spam" : "Move to Inbox"}
                onClick={() => onChange(api.TO.inbox)}
              />
            )}
            {!message.spam && !message.trashed && !sent && (
              <Tool icon={OctagonAlert} name="Report spam" shortcut="J" onClick={() => onChange(api.TO.spam)} />
            )}
            {!message.trashed && (
              <Tool icon={Trash2} name="Delete" shortcut="Del" onClick={() => onChange(api.TO.trash)} />
            )}
            {body.data?.html && (
              <span className="hidden dark:contents">
                <Tool icon={Sun} name="Original colors" pressed={original} onClick={() => setOriginal(!original)} />
              </span>
            )}
          </div>
          <h1 className="text-xl font-semibold tracking-tight break-words">{message.subject}</h1>
        </div>
        <div className="flex items-center gap-3">
          <Avatar className="size-10">
            {brand ? (
              <img src={brand.logo} alt="" className="size-full rounded-full object-cover" />
            ) : (
              <AvatarFallback>{initials.toUpperCase()}</AvatarFallback>
            )}
          </Avatar>
          <div className="min-w-0 flex-1 text-sm">
            <div className="flex items-center gap-1">
              <p className="truncate font-medium">{name}</p>
              {owns && (
                <Tip text={owns}>
                  <span role="img" aria-label={owns}>
                    <BadgeCheck className="size-4.5 fill-blue-500 text-background" />
                  </span>
                </Tip>
              )}
            </div>
            {/* All of it, on a line of its own, as anyone can use any name. */}
            {address !== name && <p className="text-xs break-all text-muted-foreground">From {address}</p>}
            <p className="truncate text-xs text-muted-foreground">To {message.to}</p>
          </div>
          <time className="text-xs text-muted-foreground">{longDate(message.received)}</time>
        </div>
        {warning && (
          <p role="note" className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
            <TriangleAlert className="mt-px size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="min-w-0 break-words">{warning} Be careful with its links and files.</span>
          </p>
        )}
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
        <Content
          account={account}
          id={message.id}
          spam={message.spam}
          body={body.data}
          original={original}
          onOriginal={setOriginal}
          onLink={follow}
        />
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
    <Tip text={`Save ${file.name}`}>
      <Button
        variant="outline"
        size="sm"
        className="max-w-full"
        disabled={saving.isPending}
        onClick={() => saving.mutate()}
      >
        {saving.isPending ? <Loader2 className="animate-spin" /> : <Download />}
        <span className="truncate">{file.name}</span>
        <span className="text-xs font-normal text-muted-foreground">{fileSize(file.size)}</span>
      </Button>
    </Tip>
  );
}

type ContentProps = {
  account: number;
  id: string;
  spam: boolean;
  body: api.Body;
  original: boolean;
  onOriginal: (original: boolean) => void;
  /** `plain` is what the link shows, if nothing can change its look. */
  onLink: (address: string, plain?: string) => void;
};

function Content(props: ContentProps) {
  const { account, id, body, onLink } = props;
  if (body.html) return <HtmlBody {...props} />;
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
              // Text before it cannot turn it around.
              dir="ltr"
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

function HtmlBody({ account, id, spam, body, original, onOriginal, onLink }: ContentProps) {
  const page = useMemo(() => safeHtml(body), [body]);
  const [document, setDocument] = useState<Document | null>(null);

  useEffect(() => {
    if (!document) return;
    const pictures = new Pictures();
    const images = [...document.querySelectorAll<HTMLImageElement>("img[data-part]")];
    void pictures.showAll(images, ({ dataset }) => file(account, id, body.pictures[Number(dataset.part)]!));
    return () => pictures.release();
  }, [document, account, id, body]);

  useEffect(() => {
    document?.documentElement.toggleAttribute("data-original", original);
  }, [document, original]);

  const always = useQuery<boolean, api.Problem>({ queryKey: ["pictures"], queryFn: api.pictures });
  const [asked, setAsked] = useState(false);
  // Those of spam only when asked.
  const web = asked || (always.data && !spam);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!document || always.isPending) return;
    const images = [...document.querySelectorAll<HTMLImageElement>("img[data-web]")].filter(
      // Hidden ones only tell the sender that the message was opened. Safari has this since 17.4.
      (image) => image.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true,
    );
    setHeld(!web && images.length > 0);
    if (!web) return;
    const pictures = new Pictures();
    void pictures.showAll(images, ({ dataset }) => api.webPicture(dataset.web!));
    return () => pictures.release();
  }, [document, always.isPending, web]);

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
      if (address && event.type === "click") follow.current(address);
    };
    const noMenu = (event: Event) => event.preventDefault();
    document.addEventListener("contextmenu", noMenu);
    document.addEventListener("click", click);
    document.addEventListener("auxclick", click);
    // What is pressed in the frame does not reach the app. Ctrl+A selects the text of the message.
    const press = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyA") return;
      if (!window.dispatchEvent(new KeyboardEvent("keydown", event))) event.preventDefault();
    };
    document.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("contextmenu", noMenu);
      document.removeEventListener("click", click);
      document.removeEventListener("auxclick", click);
      document.removeEventListener("keydown", press);
    };
  }, [document]);

  return (
    <>
      {held && (
        <div className="flex items-center gap-4 border-t px-8 py-2 text-xs text-muted-foreground">
          <p className="flex-1">Pictures from the web are hidden, so the sender cannot tell that you opened this.</p>
          <Button variant="outline" size="sm" onClick={() => setAsked(true)}>
            Show pictures
          </Button>
        </div>
      )}
      {/* No scripts, forms, windows or navigation: only what this page adds from outside. */}
      <div className="flex min-h-0 flex-1 border-t">
        <iframe
          title="Message"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          srcDoc={page}
          onLoad={({ currentTarget: { contentDocument } }) => {
            setDocument(contentDocument);
            if (contentDocument && isDark(contentDocument)) onOriginal(true);
          }}
          // White becomes the background of the dark theme.
          className={cn("flex-1 bg-white", !original && "dark:filter-[invert(0.96)_hue-rotate(180deg)]")}
        />
      </div>
    </>
  );
}
