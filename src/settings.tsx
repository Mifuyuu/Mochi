import { type UseQueryResult, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type LucideIcon, Monitor, Moon, Sun } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

import { version as current } from "../package.json";
import { AccountPicture } from "./account-picture";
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
  AlertDialogTrigger,
} from "./components/ui/alert-dialog";
import { Button } from "./components/ui/button";
import { Switch } from "./components/ui/switch";
import { Editor } from "./editor";
import { hide, isHidden } from "./mochi";
import { newer, updates } from "./queries";
import { sweep } from "./sweep";

const THEMES: [api.Theme, string, LucideIcon][] = [
  ["system", "System", Monitor],
  ["dark", "Dark", Moon],
  ["light", "Light", Sun],
];

export function Settings(props: {
  accounts: api.Account[];
  /** The account that is being signed out. */
  signingOut: number | null;
  onSignOut: (account: number) => void;
  onSignIn: (email: string) => void;
  /** Whether a newer version is being installed. */
  updating: boolean;
  onUpdate: () => void;
}) {
  const client = useQueryClient();
  const notifications = useQuery<boolean, api.Problem>({
    queryKey: ["notifications"],
    queryFn: api.notifications,
  });
  const autostart = useQuery<boolean, api.Problem>({
    queryKey: ["autostart"],
    queryFn: api.autostart,
  });
  const theme = useQuery<api.Theme, api.Problem>({ queryKey: ["theme"], queryFn: api.theme });
  const automatic = useQuery(updates);
  // The app looks once a day. Here it is only shown, and asked for by hand.
  const version = useQuery({ ...newer, enabled: false });
  const pictures = useQuery<boolean, api.Problem>({ queryKey: ["pictures"], queryFn: api.pictures });
  const change = useMutation<unknown, api.Problem, () => Promise<unknown>>({
    mutationFn: (save) => save(),
    onError: (problem) => toast.error(problem.message),
    // Shows what was saved in the end.
    onSettled: () =>
      Promise.all(
        [["notifications"], ["autostart"], ["pictures"], ["updates"], ["theme"], ["accounts"]].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
  const on = notifications.data ?? true;
  const [hidden, setHidden] = useState(isHidden);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <Section title="Appearance">
          <Row title="Theme" note="System follows what you chose for your computer.">
            <div role="radiogroup" aria-label="Theme" className="flex rounded-lg bg-muted p-0.5">
              {THEMES.map(([value, name, Icon]) => (
                <label
                  key={value}
                  className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:has-checked:bg-input"
                >
                  <input
                    type="radio"
                    name="theme"
                    className="sr-only"
                    checked={theme.data === value}
                    disabled={theme.data === undefined || change.isPending}
                    onChange={() => {
                      client.setQueryData(["theme"], value);
                      change.mutate(() => sweep(() => api.setTheme(value), value === "system" ? undefined : value === "dark"));
                    }}
                  />
                  <Icon className="size-3.5" />
                  {name}
                </label>
              ))}
            </div>
          </Row>
        </Section>
        <Section title="Notifications">
          <Row title="Notify about new mail" note="Mochi looks for new mail every minute, also while its window is closed.">
            <Switch
              aria-label="Notify about new mail"
              checked={on}
              disabled={notifications.data === undefined || change.isPending}
              onCheckedChange={(on) => {
                client.setQueryData(["notifications"], on);
                change.mutate(() => api.setNotifications(on));
              }}
            />
          </Row>
        </Section>
        <Section title="Accounts">
          {props.accounts.map((account) => {
            const { id, email, name, notify } = account;
            return (
              <Row
                key={id}
                icon={<AccountPicture account={account} className="size-10 text-base" />}
                title={name || email}
                note={
                  name ? (
                    email
                  ) : (
                    <button
                      type="button"
                      className="rounded underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => props.onSignIn(email)}
                    >
                      Sign in again to show its name and picture
                    </button>
                  )
                }
              >
                <span aria-hidden className="-mr-2 text-xs text-muted-foreground">
                  Notify
                </span>
                <Switch
                  aria-label={`Notify about ${email}`}
                  checked={notify}
                  disabled={!on || change.isPending}
                  onCheckedChange={(notify) => {
                    client.setQueryData<api.Account[]>(["accounts"], (accounts) =>
                      accounts?.map((account) => (account.id === id ? { ...account, notify } : account)),
                    );
                    change.mutate(() => api.setAccountNotify(id, notify));
                  }}
                />
                <SignOut email={email} busy={props.signingOut !== null} onSignOut={() => props.onSignOut(id)} />
              </Row>
            );
          })}
        </Section>
        <Section title="Signatures">
          {props.accounts.map((account) => (
            <Signature
              key={account.id}
              account={account}
              onSave={(signature) => change.mutate(() => api.setSignature(account.id, signature))}
            />
          ))}
        </Section>
        <Section title="Messages">
          <Row
            title="Always show pictures from the web"
            note="Senders can then tell that you opened their message. Otherwise you choose for each message."
          >
            <Switch
              aria-label="Always show pictures from the web"
              checked={pictures.data ?? false}
              disabled={pictures.data === undefined || change.isPending}
              onCheckedChange={(on) => {
                client.setQueryData(["pictures"], on);
                change.mutate(() => api.setPictures(on));
              }}
            />
          </Row>
        </Section>
        <Section title="Background">
          <Row
            title="Start with the computer"
            note="Mochi then waits near the clock without its window. To quit, right-click its icon there."
          >
            <Switch
              aria-label="Start with the computer"
              checked={autostart.data ?? false}
              disabled={autostart.data === undefined || change.isPending}
              onCheckedChange={(on) => {
                client.setQueryData(["autostart"], on);
                change.mutate(() => api.setAutostart(on));
              }}
            />
          </Row>
        </Section>
        <Section title="Updates">
          <Row title={`Mochi ${current}`} note={<span role="status">{told(version, props.updating)}</span>}>
            {version.data ? (
              <Button size="sm" disabled={props.updating} onClick={props.onUpdate}>
                Update to {version.data}
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled={version.isFetching} onClick={() => void version.refetch()}>
                Check for updates
              </Button>
            )}
          </Row>
          <Row
            title="Update automatically"
            note="Mochi looks for a new version once a day, and installs it while its window is closed and you are not writing a message."
          >
            <Switch
              aria-label="Update automatically"
              checked={automatic.data ?? false}
              disabled={automatic.data === undefined || change.isPending}
              onCheckedChange={(on) => {
                client.setQueryData(updates.queryKey, on);
                change.mutate(() => api.setUpdates(on));
              }}
            />
          </Row>
        </Section>
        <Section title="Mascot">
          <Row title="Show Mochi" note="It keeps you company while no message is open.">
            <Switch
              aria-label="Show Mochi"
              checked={!hidden}
              onCheckedChange={(show) => {
                hide(!show);
                setHidden(!show);
              }}
            />
          </Row>
        </Section>
      </div>
    </div>
  );
}

function told(version: UseQueryResult<string | null, api.Problem>, updating: boolean): string {
  if (updating) return "Downloading. Mochi then closes and opens again.";
  if (version.isFetching) return "Looking for a new version…";
  if (version.error) return version.error.message;
  if (version.data) return `Version ${version.data} is there. Mochi closes and opens again to install it.`;
  if (version.data === undefined) return "Not checked for a new version yet.";
  const time = new Date(version.dataUpdatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `This is the newest version. Checked at ${time}.`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <div className="divide-y rounded-lg border">{children}</div>
    </section>
  );
}

function Row(props: { icon?: ReactNode; title: string; note: ReactNode; children: ReactNode }) {
  const { icon, title, note, children } = props;
  return (
    <div className="flex items-center gap-4 p-4">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="text-xs break-words text-muted-foreground">{note}</p>
      </div>
      {children}
    </div>
  );
}

function Signature({ account, onSave }: { account: api.Account; onSave: (signature: string) => void }) {
  // The editor keeps its own text.
  const [start] = useState(account.signature);
  const [saved, setSaved] = useState(start);
  const [written, setWritten] = useState(start);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div>
        <p className="truncate text-sm font-medium">{account.email}</p>
        <p className="text-xs text-muted-foreground">Goes under the messages you write from this address.</p>
      </div>
      <div
        className="flex h-36 flex-col overflow-hidden rounded-md border focus-within:border-ring"
        // Saved when the user goes elsewhere.
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget) || written === saved) return;
          setSaved(written);
          onSave(written);
        }}
      >
        <Editor label={`Signature of ${account.email}`} start={start} focused={false} disabled={false} onChange={setWritten} />
      </div>
    </div>
  );
}

function SignOut(props: { email: string; busy: boolean; onSignOut: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={props.busy} aria-label={`Sign out of ${props.email}`}>
          Sign out
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">Sign out of {props.email}?</AlertDialogTitle>
          <AlertDialogDescription>
            Mochi also deletes what it saved of this account on this computer. Your mail stays in Gmail.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={props.onSignOut}>
            Sign out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
