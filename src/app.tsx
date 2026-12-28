import { listen } from "@tauri-apps/api/event";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Toaster, toast } from "sonner";

import * as api from "./api";
import google from "../assets/google.png";
import { Button } from "./components/ui/button";
import { TooltipProvider } from "./components/ui/tooltip";
import { type Beginning, Composer, forget, keep, kept as keptDraft, loadDraft, type Writing } from "./composer";
import { MessageList } from "./message-list";
import { Mochi } from "./mochi";
import { brandOf, newer, updates } from "./queries";
import { Reader } from "./reader";
import { listed } from "./recipients";
import { asHtml } from "./rich-text";
import { asksFor, Search } from "./search";
import { Settings } from "./settings";
import { useShortcuts } from "./shortcuts";
import { FOLDERS, Sidebar } from "./sidebar";
import { Failed, Waiting } from "./states";
import { TitleBar } from "./title-bar";

const BUSY = "Send or discard the message you are writing first.";
const LEAVING = "Your last message is still being sent. Try again in a moment.";

type Pages = InfiniteData<api.Page, string | null>;
/** A folder, or what was searched for. The third part of the key of a list. */
type Place = api.Folder | "search";

export function App() {
  const [middle, setMiddle] = useState<HTMLElement | null>(null);
  // The menu of the browser, with things such as “Reload”. Mochi has its own where one is of use.
  useEffect(() => {
    const noMenu = (event: Event) => event.preventDefault();
    window.addEventListener("contextmenu", noMenu);
    return () => window.removeEventListener("contextmenu", noMenu);
  }, []);
  return (
    <TooltipProvider delayDuration={500} disableHoverableContent>
      <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
        <TitleBar onMiddle={setMiddle} />
        <main className="flex min-h-0 flex-1">
          <Accounts titleBar={middle} />
        </main>
        <Toaster theme="system" position="bottom-right" closeButton />
      </div>
    </TooltipProvider>
  );
}

function Accounts({ titleBar }: { titleBar: HTMLElement | null }) {
  const client = useQueryClient();
  const accounts = useQuery<api.Account[], api.Problem>({
    queryKey: ["accounts"],
    queryFn: api.accounts,
  });
  const draft = useQuery<boolean, api.Problem>({ queryKey: ["draft"], queryFn: loadDraft });
  const [chosen, setChosen] = useState<number | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  // Tells an old sign-in, which was cancelled, from the current one.
  const attempt = useRef(0);

  const signIn = async (email: string | null) => {
    const mine = ++attempt.current;
    setSigningIn(true);
    try {
      const account = await api.signIn(email);
      // What failed before the account was signed in again is loaded anew.
      client.removeQueries({ predicate: ({ queryKey }) => queryKey[1] === account });
      await client.invalidateQueries({ queryKey: ["accounts"] });
      setChosen(account);
      if (mine === attempt.current) setSigningIn(false);
    } catch (problem) {
      if (mine !== attempt.current) return;
      setSigningIn(false);
      toast.error((problem as api.Problem).message, { duration: Infinity });
    }
  };
  const cancel = () => {
    attempt.current++;
    setSigningIn(false);
    void api.cancelSignIn();
  };
  const removal = useMutation<unknown, api.Problem, number>({
    mutationFn: api.remove,
    onSuccess: async (_, account) => {
      if (keptDraft()?.account === account) forget();
      await client.invalidateQueries({ queryKey: ["accounts"] });
      client.removeQueries({ predicate: ({ queryKey }) => queryKey[1] === account });
    },
    onError: (problem) => toast.error(problem.message),
  });

  const problem = accounts.error ?? draft.error;
  if (problem) return <Failed title="Mochi cannot start" problem={problem} />;
  if (!accounts.data || !draft.data) return <Waiting>Opening…</Waiting>;
  if (signingIn) {
    return (
      <div className="flex-1">
        <Mochi>
          <Words title="Continue in your browser">
            Choose your Google account there and allow Mochi to use Gmail.
          </Words>
          <Button variant="outline" onClick={cancel}>
            Cancel
          </Button>
        </Mochi>
      </div>
    );
  }
  const account = accounts.data.find((account) => account.id === chosen) ?? accounts.data[0];
  if (!account) {
    return (
      <div className="flex-1">
        <Mochi>
          <Words title="Add your Gmail account">
            You sign in with Google in your browser. Mochi never sees your password.
          </Words>
          <GoogleButton onClick={() => void signIn(null)} />
        </Mochi>
      </div>
    );
  }
  return (
    <Mail
      titleBar={titleBar}
      accounts={accounts.data}
      account={account}
      removing={removal.isPending ? removal.variables : null}
      onAccount={setChosen}
      onRemove={removal.mutate}
      onSignIn={signIn}
    />
  );
}

function Mail(props: {
  /** Where the search goes. */
  titleBar: HTMLElement | null;
  accounts: api.Account[];
  account: api.Account;
  /** The account that is being signed out. */
  removing: number | null;
  onAccount: (account: number) => void;
  onRemove: (account: number) => void;
  onSignIn: (email: string | null) => void;
}) {
  const client = useQueryClient();
  const account = props.account.id;
  const [folder, setFolder] = useState<api.Folder>("inbox");
  const [opened, setOpened] = useState<{ place: string; message: api.Message } | null>(null);
  const [query, setQuery] = useState("");
  const at: Place = query ? "search" : folder;
  const place = `${account} ${at} ${query}`;
  const [settings, setSettings] = useState(false);
  const [draft, setDraft] = useState<Writing | null>(keptDraft);
  // It goes with its account.
  const sender = props.accounts.find(({ id }) => id === draft?.account);
  const [leaving, setLeaving] = useState(false);
  const busy = () => toast(leaving ? LEAVING : BUSY);
  const write = (draft: Beginning) => {
    if (sender) busy();
    else {
      const { text, ...others } = draft;
      const { signature } = props.account;
      // Above what is quoted, with room to write above it.
      const html = (signature && `${asHtml("\n")}<div>${signature}</div>`) + asHtml(text);
      setDraft({ files: [], ...others, account, html, start: html });
    }
  };
  // Apps write them in the meantime.
  const waiting = useQuery<api.AiDraft[], api.Problem>({ queryKey: ["ai-drafts"], queryFn: api.aiDrafts, refetchInterval: 5000 });
  const review = () => {
    const next = waiting.data?.[0];
    if (!next) return;
    if (sender) return busy();
    const { id, text, ...others } = next;
    const signature = props.accounts.find((one) => one.id === next.account)?.signature;
    const html = asHtml(text) + (signature ? `${asHtml("\n")}<div>${signature}</div>` : "");
    // It began with nothing, so that it is discarded only after a question.
    const draft: Writing = { ...others, title: next.answers ? "Reply" : "New message", bcc: "", files: [], html, start: "" };
    setDraft(draft);
    // Kept here before it goes there.
    void keep(draft)
      .then(() => api.deleteAiDraft(id))
      .catch((problem: api.Problem) => toast.error(problem.message))
      .then(() => client.invalidateQueries({ queryKey: ["ai-drafts"] }));
  };
  const compose = () => write({ title: "New message", to: "", cc: "", bcc: "", subject: "", text: "", answers: null });
  useShortcuts({ "ctrl+n": compose });
  // Going to another folder or account closes the message.
  const open = opened?.place === place && isIn(at, opened.message, query) ? opened.message : null;
  const key = ["list", account, at, query];
  const list = useInfiniteQuery<api.Page, api.Problem, Pages, unknown[], string | null>({
    queryKey: key,
    queryFn: ({ pageParam }) =>
      query ? api.search(account, query, pageParam) : api.page(account, folder, pageParam),
    // The same search later may find more.
    gcTime: query ? 0 : Infinity,
    initialPageParam: null,
    getNextPageParam: (page) => page.next,
  });
  const saved = useQuery<api.Message[]>({
    queryKey: ["saved", account, folder],
    queryFn: () => api.saved(account, folder),
    enabled: list.isPending && !query,
  });
  const pages = list.data?.pages;
  const kept = query ? undefined : saved.data?.filter((message) => isIn(folder, message));
  const messages = pages ? shown(pages, at, query) : kept?.length ? kept : undefined;

  // As they are listed, not when one is opened: its sender could tell. Those of spam are not asked for.
  const domains = [...new Set(messages?.map((one) => (!one.spam && one.domain) || ""))].join(" ");
  useEffect(() => {
    for (const domain of domains.split(" ")) if (domain) void client.prefetchQuery(brandOf(domain));
  }, [client, domains]);

  const show = useCallback(
    ({ account, messages, change }: Changing) => {
      const ids = new Set(messages.map((message) => message.id));
      for (const [key, data] of client.getQueriesData<Pages>({ queryKey: ["list", account] })) {
        if (data) client.setQueryData<Pages>(key, changed(data, key[2] as Place, messages, change));
      }
      const patch = (one: api.Message) => (ids.has(one.id) ? { ...one, ...change } : one);
      client.setQueriesData<api.Message[]>({ queryKey: ["saved", account] }, (messages) => messages?.map(patch));
      setOpened((opened) => opened && { ...opened, message: patch(opened.message) });
    },
    [client],
  );
  const { onAccount } = props;
  useEffect(() => {
    const happened = listen<api.News>("news", ({ payload: { account, messages, changes, elsewhere, lost } }) => {
      client.setQueryData<Pages>(["list", account, "inbox", ""], (data) => data && added(data, messages));
      const known = new Map(listed(client, account).map((message) => [message.id, message]));
      const last = new Map<string, api.News["changes"][0][1]>();
      for (const [id, change] of changes) {
        const made = Object.entries(change).filter(([, to]) => to !== null);
        last.set(id, { ...last.get(id), ...Object.fromEntries(made) });
      }
      const unknown: api.Change[] = [];
      for (const [id, all] of last) {
        const message = known.get(id);
        // Most were made here, and show already.
        const change: api.Change = Object.fromEntries(Object.entries(all).filter(([key, to]) => message?.[key as keyof api.Change] !== to));
        if (!message) unknown.push(change);
        else if (Object.keys(change).length) show({ account, messages: [message], change });
      }
      if (!unknown.length && !elsewhere && !lost) return;
      for (const query of client.getQueryCache().findAll({ queryKey: ["list", account] })) {
        const { queryKey } = query;
        const data = client.getQueryData<Pages>(queryKey);
        if (!query.isActive()) {
          // Loaded again when the user goes there.
          client.setQueryData<Pages>(queryKey, data && firstPage(data));
          void client.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
        } else if (lost || (data?.pages.length === 1 && unknown.some((change) => brings(change, queryKey[2] as Place)))) {
          // shortcut: not with more pages, as each costs a part of what Gmail allows per minute.
          void client.invalidateQueries({ queryKey, exact: true });
        }
      }
    });
    const selected = listen<api.OpenMail>("open-mail", ({ payload: { account, message } }) => {
      onAccount(account);
      setFolder("inbox");
      setQuery("");
      setSettings(false);
      setOpened(message && { place: `${account} inbox `, message });
    });
    return () => {
      for (const listening of [happened, selected]) void listening.then((stop) => stop());
    };
  }, [client, onAccount, show]);

  const refresh = () => {
    // Only the first page, as every page costs a part of what Gmail allows per minute.
    client.setQueryData<Pages>(key, (data) => data && firstPage(data));
    void list.refetch();
  };
  const changing = useMutation<unknown, api.Problem, Changing>({
    // One after the other, so that Gmail ends up with the last one.
    scope: { id: "change" },
    mutationFn: ({ account, messages, change }) =>
      api.change(account, messages.map((message) => message.id), change),
    onMutate: show,
    onSuccess: (_, made) => {
      const words = told(made);
      if (!words) return;
      toast(words, {
        duration: 8000,
        action: { label: "Undo", onClick: () => undone(made).forEach((one) => changing.mutate(one)) },
      });
    },
    onError: (problem, made) => {
      // The message is unread again the next time the folder is loaded.
      if (made.quiet) return;
      undone(made).forEach(show);
      toast.error(problem.message);
    },
  });
  const read = (message: api.Message) => {
    if (message.unread) changing.mutate({ account, messages: [message], change: { unread: false }, quiet: true });
  };
  const change = (messages: api.Message[], change: api.Change) => {
    const keys = Object.keys(change) as (keyof api.Change)[];
    // Only those that are not so yet, so that Undo leaves the others alone.
    messages = messages.filter((message) => keys.some((key) => message[key] !== change[key]));
    if (!messages.length) return;
    changing.mutate({ account, messages, change });
    // Showing it would mark it read again.
    if (change.unread && messages.some(({ id }) => id === open?.id)) setOpened(null);
  };
  // One that fails is told only in the settings: the next look may work.
  const automatic = useQuery(updates);
  const version = useQuery({
    ...newer,
    enabled: automatic.data === true,
    refetchInterval: 24 * 60 * 60 * 1000,
    refetchIntervalInBackground: true,
  });
  const updating = useMutation<unknown, api.Problem>({
    mutationFn: api.update,
    onError: (problem) => toast.error(problem.message),
  });
  // The files of a message being written would have to be chosen again.
  const update = () => (sender ? busy() : updating.mutate());
  const unread = (of: api.Folder) => {
    const pages = client.getQueryData<Pages>(["list", account, of, ""])?.pages;
    const messages = pages ? shown(pages, of) : of === folder ? (kept ?? []) : [];
    const count = messages.filter((message) => message.unread).length;
    // There may be more in the pages that are not loaded.
    return count > 0 ? `${count}${pages?.at(-1)?.next ? "+" : ""}` : null;
  };
  const again = () => props.onSignIn(props.account.email);
  const failed = list.error && !list.isFetchNextPageError && !list.isFetching ? list.error : null;
  const caughtUp = at === "inbox" && !!pages && !failed && unread("inbox") === null;

  return (
    <>
      {props.titleBar &&
        createPortal(
          <Search
            own={props.account.email}
            query={query}
            onSearch={(wanted) => {
              setSettings(false);
              if (wanted && wanted === query) refresh();
              else setQuery(wanted);
            }}
          />,
          props.titleBar,
        )}
      <Sidebar
        accounts={props.accounts}
        account={props.account}
        folder={query ? null : folder}
        unread={unread}
        settings={settings}
        onAccount={(account) => {
          setSettings(false);
          setQuery("");
          onAccount(account);
        }}
        onFolder={(folder) => {
          setSettings(false);
          setQuery("");
          setFolder(folder);
        }}
        onAdd={() => props.onSignIn(null)}
        onCompose={compose}
        onSettings={() => setSettings(true)}
        waiting={waiting.data?.length ?? 0}
        onReview={review}
        newer={version.data ?? null}
        updating={updating.isPending}
        onUpdate={update}
      />
      <div className="mr-2 mb-2 flex min-w-0 flex-1 overflow-hidden rounded-xl border bg-background text-foreground">
        {settings ? (
          <Settings
            accounts={props.accounts}
            signingOut={props.removing}
            onSignOut={props.onRemove}
            onSignIn={props.onSignIn}
            updating={updating.isPending}
            onUpdate={update}
          />
        ) : (
          <>
            <MessageList
              // Each folder has its own scroll position.
              key={place}
              title={query ? "Search" : FOLDERS[folder].name}
              note={query ? undefined : FOLDERS[folder].note}
              sent={at === "sent"}
              empty={query ? `Nothing found for “${query}”` : "No messages"}
              messages={messages}
              open={open}
              unread={query ? null : unread(folder)}
              busy={list.isFetching}
              problem={failed}
              next={pages?.at(-1)?.next ?? null}
              moreFailed={list.isFetchNextPageError}
              onOpen={(message) => setOpened({ place, message })}
              onChange={change}
              onRefresh={refresh}
              onRetry={failed?.signedOut ? again : refresh}
              onMore={() => void list.fetchNextPage()}
            />
            {open ? (
              <Reader
                key={`${account} ${open.id}`}
                account={account}
                own={props.account.email}
                // One saved earlier does not know its domain.
                message={messages?.find(({ id }) => id === open.id) ?? open}
                sent={at === "sent"}
                onRead={read}
                onChange={(made) => change([open], made)}
                onWrite={write}
                onSignIn={again}
              />
            ) : (
              <div className="min-w-0 flex-1">
                <Mochi asleep={caughtUp}>
                  {caughtUp ? (
                    <Words title="You’re all caught up" />
                  ) : (
                    <Words title="No message selected" />
                  )}
                </Mochi>
              </div>
            )}
          </>
        )}
      </div>
      {draft && sender && (
        <Composer
          draft={draft}
          from={sender.email}
          onClose={() => setDraft(null)}
          onLeaving={setLeaving}
          onSent={() => {
            const sent = ["list", draft.account, "sent", ""];
            client.setQueryData<Pages>(sent, (data) => data && firstPage(data));
            void client.invalidateQueries({ queryKey: sent });
            void client.invalidateQueries({ queryKey: ["people", draft.account] });
          }}
        />
      )}
    </>
  );
}

type Changing = {
  account: number;
  messages: api.Message[];
  change: api.Change;
  /** Not asked for by the user, who then need not know that it failed. */
  quiet?: boolean;
  /** Takes back another one. */
  undo?: boolean;
};

/** What the user is told about a change that can be undone, if anything. */
function told({ messages: { length }, change, undo }: Changing): string | null {
  if (undo) return null;
  const to = change.trashed ? "Trash" : change.spam ? "Spam" : change.inbox ? "Inbox" : null;
  if (to) return length > 1 ? `${length} messages moved to ${to}` : `Moved to ${to}`;
  if (change.inbox === false) return length > 1 ? `${length} messages archived` : "Archived";
  return length > 1 && change.unread === false ? `${length} messages marked as read` : null;
}

/** The changes that take back another one: several if the messages were not all the same. */
function undone({ account, messages, change }: Changing): Changing[] {
  const keys = Object.keys(change) as (keyof api.Change)[];
  const all = new Map<string, Changing>();
  for (const message of messages) {
    const before: api.Change = Object.fromEntries(keys.map((key) => [key, message[key]]));
    const name = JSON.stringify(before);
    if (!all.has(name)) all.set(name, { account, messages: [], change: before, undo: true });
    all.get(name)!.messages.push({ ...message, ...change });
  }
  return [...all.values()];
}

/** One that lost its star stays in Starred until a refresh, so that it can get it back. So in Important. */
function isIn(folder: Place, message: api.Message, query = ""): boolean {
  if (folder === "search" && message.trashed) return asksFor("trash", query);
  if (folder === "search" && message.spam) return asksFor("spam", query);
  if (folder === "trash") return message.trashed;
  if (folder === "spam") return message.spam && !message.trashed;
  if (message.trashed || message.spam) return false;
  return folder === "inbox" ? message.inbox : folder !== "archive" || !message.inbox;
}

/** Whether a change brings messages to a folder. */
function brings(change: api.Change, folder: Place): boolean {
  if (folder === "archive") return change.inbox === false;
  if (folder === "trash") return !!change.trashed;
  return folder !== "sent" && folder !== "search" && !!change[folder];
}

/** New mail moves messages from one page to the next, so one can be in two. */
function shown(pages: api.Page[], folder: Place, query = ""): api.Message[] {
  const all = pages.flatMap((page) => page.messages);
  const distinct = [...new Map(all.map((message) => [message.id, message])).values()];
  return distinct.filter((message) => isIn(folder, message, query)).sort((a, b) => b.received - a.received);
}

/** Changes messages in a folder, and adds those that the change brings there. */
function changed(data: Pages, folder: Place, messages: api.Message[], change: api.Change): Pages {
  const missing = new Map(messages.map((message) => [message.id, message]));
  const pages = data.pages.map((page) => ({
    ...page,
    messages: page.messages.map((one) => (missing.has(one.id) ? { ...one, ...change } : one)),
  }));
  for (const { id } of pages.flatMap((page) => page.messages)) missing.delete(id);
  return added({ ...data, pages }, brings(change, folder) ? [...missing.values()].map((one) => ({ ...one, ...change })) : []);
}

const added = (data: Pages, messages: api.Message[]): Pages => ({
  ...data,
  pages: data.pages.map((page, i) => (i > 0 ? page : { ...page, messages: [...messages, ...page.messages] })),
});

const firstPage = (data: Pages): Pages => ({
  pages: data.pages.slice(0, 1),
  pageParams: data.pageParams.slice(0, 1),
});

function Words({ title, children }: { title: string; children?: string }) {
  return (
    <div className="max-w-xs">
      <h1 className="font-medium">{title}</h1>
      {children && <p className="mt-1 text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

/** In the colors of https://developers.google.com/identity/branding-guidelines */
function GoogleButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-10 items-center gap-2.5 rounded-md border border-[#747775] bg-white px-3 text-sm font-medium text-[#1f1f1f] outline-none hover:bg-[#f7f8f8] focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:hover:bg-[#1f1f20]"
    >
      <img src={google} alt="" className="size-[18px]" />
      Sign in with Google
    </button>
  );
}
