import { listen } from "@tauri-apps/api/event";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Toaster, toast } from "sonner";

import * as api from "./api";
import google from "../assets/google.png";
import { Button } from "./components/ui/button";
import { MessageList } from "./message-list";
import { Mochi } from "./mochi";
import { Reader } from "./reader";
import { Settings } from "./settings";
import { Sidebar } from "./sidebar";
import { Failed, Waiting } from "./states";
import { TitleBar } from "./title-bar";

type Pages = InfiniteData<api.Page, string | null>;

export function App() {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <TitleBar />
      <main className="flex min-h-0 flex-1">
        <Accounts />
      </main>
      <Toaster theme="system" position="bottom-right" closeButton />
    </div>
  );
}

function Accounts() {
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
  const place = `${account} ${folder}`;
  const [settings, setSettings] = useState(false);
  // Going to another folder or account closes the message.
  const open = opened?.place === place ? opened.message : null;
  const key = ["list", account, folder];
  const list = useInfiniteQuery<api.Page, api.Problem, Pages, unknown[], string | null>({
    queryKey: key,
    queryFn: ({ pageParam }) => api.page(account, folder, pageParam),
    initialPageParam: null,
    getNextPageParam: (page) => page.next,
  });
  const saved = useQuery<api.Message[]>({
    queryKey: ["saved", account, folder],
    queryFn: () => api.saved(account, folder),
    enabled: list.isPending,
  });
  const pages = list.data?.pages;
  const messages = pages ? distinct(pages) : saved.data?.length ? saved.data : undefined;

  const { onAccount } = props;
  useEffect(() => {
    const arrived = listen<api.NewMail>("new-mail", ({ payload: { account, messages } }) => {
      client.setQueryData<Pages>(["list", account, "inbox"], (data) => data && added(data, messages));
    });
    const selected = listen<api.OpenMail>("open-mail", ({ payload: { account, message } }) => {
      onAccount(account);
      setFolder("inbox");
      setSettings(false);
      setOpened(message && { place: `${account} inbox`, message });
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
  const read = (message: api.Message) => {
    if (!message.unread) return;
    client.setQueriesData<Pages>({ queryKey: ["list", account] }, (data) => {
      return data && markRead(data, message.id);
    });
    // If this fails, the message is unread again the next time the folder is loaded.
    api.markRead(account, message.id).catch(() => {});
  };
  const unread = (of: api.Folder) => {
    const pages = client.getQueryData<Pages>(["list", account, of])?.pages;
    const messages = pages ? distinct(pages) : of === folder ? (saved.data ?? []) : [];
    const count = messages.filter((message) => message.unread).length;
    // There may be more in the pages that are not loaded.
    return count > 0 ? `${count}${pages?.at(-1)?.next ? "+" : ""}` : null;
  };
  const again = () => props.onSignIn(props.account.email);
  const failed = list.error && !list.isFetchNextPageError && !list.isFetching ? list.error : null;
  const caughtUp = folder === "inbox" && !!pages && !failed && unread("inbox") === null;

  return (
    <>
      <Sidebar
        accounts={props.accounts}
        account={props.account}
        folder={folder}
        unread={unread}
        settings={settings}
        onAccount={(account) => {
          setSettings(false);
          onAccount(account);
        }}
        onFolder={(folder) => {
          setSettings(false);
          setFolder(folder);
        }}
        onAdd={() => props.onSignIn(null)}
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
              folder={folder}
              messages={messages}
              open={open?.id ?? null}
              unread={unread(folder)}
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
                message={open}
                onRead={read}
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
    </>
  );
}

/** New mail moves messages from one page to the next, so one can be in two. */
function distinct(pages: api.Page[]): api.Message[] {
  const all = pages.flatMap((page) => page.messages);
  return [...new Map(all.map((message) => [message.id, message])).values()];
}

const added = (data: Pages, messages: api.Message[]): Pages => ({
  ...data,
  pages: data.pages.map((page, i) => (i > 0 ? page : { ...page, messages: [...messages, ...page.messages] })),
});

const firstPage = (data: Pages): Pages => ({
  pages: data.pages.slice(0, 1),
  pageParams: data.pageParams.slice(0, 1),
});

const markRead = (data: Pages, id: string): Pages => ({
  ...data,
  pages: data.pages.map((page) => ({
    ...page,
    messages: page.messages.map((m) => (m.id === id ? { ...m, unread: false } : m)),
  })),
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
