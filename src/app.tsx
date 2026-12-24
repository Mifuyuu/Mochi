import { listen } from "@tauri-apps/api/event";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Toaster, toast } from "sonner";

import * as api from "./api";
import google from "../assets/google.png";
import { Button } from "./components/ui/button";
import { type Beginning, Composer, forget, kept as keptDraft, type Writing } from "./composer";
import { MessageList } from "./message-list";
import { Mochi } from "./mochi";
import { Reader } from "./reader";
import { Search } from "./search";
import { Settings } from "./settings";
import { FOLDERS, Sidebar } from "./sidebar";
import { Failed, Waiting } from "./states";
import { TitleBar } from "./title-bar";

type Pages = InfiniteData<api.Page, string | null>;
/** A folder, or what was searched for. The third part of the key of a list. */
type Place = api.Folder | "search";

export function App() {
  const [middle, setMiddle] = useState<HTMLElement | null>(null);
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <TitleBar onMiddle={setMiddle} />
      <main className="flex min-h-0 flex-1">
        <Accounts titleBar={middle} />
      </main>
      <Toaster theme="system" position="bottom-right" closeButton />
    </div>
  );
}

function Accounts({ titleBar }: { titleBar: HTMLElement | null }) {
  const client = useQueryClient();
  const accounts = useQuery<api.Account[], api.Problem>({
    queryKey: ["accounts"],
    queryFn: api.accounts,
  });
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

  if (accounts.error) return <Failed title="Mochi cannot start" problem={accounts.error} />;
  if (!accounts.data) return <Waiting>Opening…</Waiting>;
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
  const write = (draft: Beginning) => {
    if (sender) toast("Send or discard the message you are writing first.");
    else setDraft({ ...draft, account, start: draft.text, files: [] });
  };
  // Going to another folder or account closes the message.
  const open = opened?.place === place && isIn(at, opened.message) ? opened.message : null;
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
  const messages = pages ? shown(pages, at) : kept?.length ? kept : undefined;

  const { onAccount } = props;
  useEffect(() => {
    const arrived = listen<api.NewMail>("new-mail", ({ payload: { account, messages } }) => {
      client.setQueryData<Pages>(["list", account, "inbox", ""], (data) => data && added(data, messages));
    });
    const selected = listen<api.OpenMail>("open-mail", ({ payload: { account, message } }) => {
      onAccount(account);
      setFolder("inbox");
      setQuery("");
      setSettings(false);
      setOpened(message && { place: `${account} inbox `, message });
    });
    return () => {
      for (const listening of [arrived, selected]) void listening.then((stop) => stop());
    };
  }, [client, onAccount]);

  const refresh = () => {
    // Only the first page, as every page costs a part of what Gmail allows per minute.
    client.setQueryData<Pages>(key, (data) => data && firstPage(data));
    void list.refetch();
  };
  const show = ({ account, message, change }: Changing) => {
    for (const [key, data] of client.getQueriesData<Pages>({ queryKey: ["list", account] })) {
      if (data) client.setQueryData<Pages>(key, changed(data, key[2] as Place, message, change));
    }
    const patch = (one: api.Message) => (one.id === message.id ? { ...one, ...change } : one);
    client.setQueriesData<api.Message[]>({ queryKey: ["saved", account] }, (messages) => messages?.map(patch));
    setOpened((opened) => opened && { ...opened, message: patch(opened.message) });
  };
  const changing = useMutation<unknown, api.Problem, Changing>({
    // One after the other, so that Gmail ends up with the last one.
    scope: { id: "change" },
    mutationFn: ({ account, message, change }) => api.change(account, message.id, change),
    onMutate: show,
    onSuccess: (_, made) => {
      const { trashed, inbox } = made.change;
      if (!trashed && inbox !== false) return;
      toast(trashed ? "Moved to Trash" : "Archived", {
        duration: 8000,
        action: { label: "Undo", onClick: () => changing.mutate(undone(made)) },
      });
    },
    onError: (problem, made) => {
      // The message is unread again the next time the folder is loaded.
      if (made.change.unread === false) return;
      show(undone(made));
      toast.error(problem.message);
    },
  });
  const read = (message: api.Message) => {
    if (message.unread) changing.mutate({ account, message, change: { unread: false } });
  };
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
        onCompose={() => write({ to: "", cc: "", bcc: "", subject: "", text: "", answers: null })}
        onSettings={() => setSettings(true)}
      />
      <div className="mr-2 mb-2 flex min-w-0 flex-1 overflow-hidden rounded-xl border bg-background text-foreground">
        {settings ? (
          <Settings accounts={props.accounts} signingOut={props.removing} onSignOut={props.onRemove} />
        ) : (
          <>
            <MessageList
              // Each folder has its own scroll position.
              key={place}
              title={query ? "Search" : FOLDERS[folder].name}
              sent={at === "sent"}
              empty={query ? `Nothing found for “${query}”` : "No messages"}
              messages={messages}
              open={open?.id ?? null}
              unread={query ? null : unread(folder)}
              busy={list.isFetching}
              problem={failed}
              next={pages?.at(-1)?.next ?? null}
              moreFailed={list.isFetchNextPageError}
              onOpen={(message) => setOpened({ place, message })}
              onRefresh={refresh}
              onRetry={failed?.signedOut ? again : refresh}
              onMore={() => void list.fetchNextPage()}
            />
            {open ? (
              <Reader
                key={`${account} ${open.id}`}
                account={account}
                own={props.account.email}
                message={open}
                onRead={read}
                onChange={(change) => {
                  changing.mutate({ account, message: open, change });
                  // Showing it would mark it read again.
                  if (change.unread) setOpened(null);
                }}
                onReply={write}
                onSignIn={again}
              />
            ) : (
              <div className="min-w-0 flex-1">
                <Mochi asleep={caughtUp}>
                  {caughtUp ? (
                    <Words title="You’re all caught up">Mochi is taking a nap.</Words>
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
          onSent={() => {
            const sent = ["list", draft.account, "sent", ""];
            client.setQueryData<Pages>(sent, (data) => data && firstPage(data));
            void client.invalidateQueries({ queryKey: sent });
          }}
        />
      )}
    </>
  );
}

type Changing = { account: number; message: api.Message; change: api.Change };

/** The change that takes back another one. */
const undone = ({ account, message, change }: Changing): Changing => {
  const { unread, starred, inbox, trashed } = message;
  const before = { unread, starred, inbox, trashed };
  const keys = Object.keys(change) as (keyof api.Change)[];
  return {
    account,
    message: { ...message, ...change },
    change: Object.fromEntries(keys.map((key) => [key, before[key]])),
  };
};

/** One that lost its star stays in Starred until a refresh, so that it can get it back. */
const isIn = (folder: Place, message: api.Message) =>
  !message.trashed && (folder !== "inbox" || message.inbox);

/** New mail moves messages from one page to the next, so one can be in two. */
function shown(pages: api.Page[], folder: Place): api.Message[] {
  const all = pages.flatMap((page) => page.messages);
  const distinct = [...new Map(all.map((message) => [message.id, message])).values()];
  return distinct.filter((message) => isIn(folder, message)).sort((a, b) => b.received - a.received);
}

/** Changes a message in a folder, or adds it if the change brings it there. */
function changed(data: Pages, folder: Place, message: api.Message, change: api.Change): Pages {
  if (!data.pages.some((page) => page.messages.some(({ id }) => id === message.id))) {
    return (folder === "inbox" || folder === "starred") && change[folder] ? added(data, [{ ...message, ...change }]) : data;
  }
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      messages: page.messages.map((one) => (one.id === message.id ? { ...one, ...change } : one)),
    })),
  };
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
