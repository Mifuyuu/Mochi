import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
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
  AlertDialogTrigger,
} from "./components/ui/alert-dialog";
import { Button } from "./components/ui/button";
import { Switch } from "./components/ui/switch";
import { hide, isHidden } from "./mochi";

export function Settings(props: {
  accounts: api.Account[];
  /** The account that is being signed out. */
  signingOut: number | null;
  onSignOut: (account: number) => void;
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
  const change = useMutation<unknown, api.Problem, () => Promise<unknown>>({
    mutationFn: (save) => save(),
    onError: (problem) => toast.error(problem.message),
    // Shows what was saved in the end.
    onSettled: () =>
      Promise.all([["notifications"], ["autostart"], ["accounts"]].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  const on = notifications.data ?? true;
  const [hidden, setHidden] = useState(isHidden);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-8 p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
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
          {props.accounts.map(({ id, email, notify }) => (
            <Row key={id} title={email} note={!on || !notify ? "No notifications" : "Notifies about new mail"}>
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
          ))}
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <div className="divide-y rounded-lg border">{children}</div>
    </section>
  );
}

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 p-4">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      {children}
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
