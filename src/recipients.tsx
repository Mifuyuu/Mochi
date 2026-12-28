import { type QueryClient, type InfiniteData, useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, type Ref, useId, useState } from "react";

import * as api from "./api";
import { claimed, each, sender } from "./format";
import { cn } from "./lib/utils";

/** Nobody answers to these. */
const ROBOT = /^(no|do-?not)[-_.]?reply|^mailer-daemon@/i;

/**
 * Whom the user may want to write to: first those they wrote to, then those who wrote to them, the last
 * ones first. Ready for a list of addresses.
 * shortcut: only from the messages that are loaded or saved, to be kept apart once people miss someone.
 */
export function people(sent: api.Message[], received: api.Message[], own: string): string[] {
  const found = new Map<string, string>([[own.toLowerCase(), ""]]);
  const add = (one: string) => {
    const { name, address } = sender(one);
    const key = address.toLowerCase();
    // The first with a name counts.
    if (!/^[^\s@]+@[^\s@]+$/.test(address) || found.get(key)?.includes("<") || key === own.toLowerCase()) return;
    const plain = name.replace(/["\\]/g, "");
    const named = plain && plain !== address;
    found.set(key, named ? `${/[,;:<>()@[\]]/.test(plain) ? `"${plain}"` : plain} <${address}>` : address);
  };
  for (const { to } of sent) each(to).forEach(add);
  for (const { from, spam, trashed, doubtful } of received) {
    if (!spam && !trashed && !doubtful && !claimed(from) && !ROBOT.test(sender(from).address)) add(from);
  }
  return [...found.values()].filter(Boolean);
}

/** All messages of an account that were listed, newest first. */
export function listed(client: QueryClient, account: number): api.Message[] {
  const lists = client.getQueriesData<InfiniteData<api.Page>>({ queryKey: ["list", account] });
  const saved = client.getQueriesData<api.Message[]>({ queryKey: ["saved", account] });
  const all = [...lists.flatMap(([, data]) => data?.pages.flatMap((page) => page.messages) ?? []), ...saved.flatMap(([, data]) => data ?? [])];
  return all.sort((a, b) => b.received - a.received);
}

/** A line for addresses, which offers people as the user writes. */
export function Recipients(props: {
  label: string;
  value: string;
  disabled: boolean;
  account: number;
  /** The address of the account. */
  own: string;
  input?: Ref<HTMLInputElement>;
  onChange: (value: string) => void;
}) {
  const { label, value, account, own } = props;
  const client = useQueryClient();
  const sent = useQuery<api.Message[]>({
    queryKey: ["people", account],
    queryFn: async () => (await api.page(account, "sent", null)).messages,
    staleTime: 10 * 60 * 1000,
  });
  const id = useId();
  const [offering, setOffering] = useState(false);
  const [at, setAt] = useState(0);
  // Up to the last comma that is not in a name.
  const before = /^(?:(?:"[^"]*"|[^,"])*,)*/.exec(value)![0];
  const typed = value.slice(before.length).replaceAll('"', "").trim().toLowerCase();
  const offered =
    offering && typed
      ? people(sent.data ?? [], listed(client, account), own)
          .filter((one) => ` ${one.replace(/[<"]/g, " ")}`.toLowerCase().includes(` ${typed}`))
          .filter((one) => !each(before).some((other) => sender(other).address.toLowerCase() === sender(one).address.toLowerCase()))
          .slice(0, 5)
      : [];
  const take = (one: string) => {
    props.onChange(`${before}${before && " "}${one}, `);
    setOffering(false);
  };
  const press = (event: KeyboardEvent) => {
    if (!offered.length) return;
    const { key } = event;
    if (key === "ArrowDown") setAt((at + 1) % offered.length);
    else if (key === "ArrowUp") setAt((at + offered.length - 1) % offered.length);
    else if (key === "Escape") setOffering(false);
    else if (key === "Enter" || (key === "Tab" && !event.shiftKey)) take(offered[at]!);
    else return;
    event.preventDefault();
  };
  return (
    <>
      <label className="flex min-w-0 flex-1 items-center gap-2 px-4">
        <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
        <input
          ref={props.input}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={offered.length > 0}
          aria-controls={offered.length ? id : undefined}
          aria-activedescendant={offered.length ? `${id}-${at}` : undefined}
          autoComplete="off"
          className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
          value={value}
          disabled={props.disabled}
          onChange={({ target }) => {
            props.onChange(target.value);
            // Not while an address before the last one is corrected.
            setOffering(target.selectionStart === target.value.length);
            setAt(0);
          }}
          onBlur={() => setOffering(false)}
          onKeyDown={press}
        />
      </label>
      {offered.length > 0 && (
        <div
          id={id}
          role="listbox"
          aria-label="People"
          // The focus stays in the line.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute inset-x-3 top-full z-10 mt-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {offered.map((one, i) => {
            const { name, address } = sender(one);
            return (
              <div
                key={one}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === at}
                onClick={() => take(one)}
                className={cn(
                  "flex cursor-default items-baseline gap-2 rounded-md px-1.5 py-1 text-sm select-none hover:bg-accent hover:text-accent-foreground",
                  i === at && "bg-accent text-accent-foreground",
                )}
              >
                {name !== address && <span className="truncate">{name}</span>}
                <span className={cn("min-w-0 truncate", name !== address && "text-xs text-muted-foreground")}>{address}</span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
