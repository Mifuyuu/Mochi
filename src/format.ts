/** Commas in quotes are part of a name. */
const each = (addresses: string) => addresses.match(/("[^"]*"|[^,"])+/g) ?? [];

/** The names in a list of addresses, or the address of those without one. */
export function names(addresses: string): string {
  return each(addresses)
    .map((one) => {
      const [, name, address] = /^(.*)<([^<]*?)>?\s*$/.exec(one) ?? [, one, ""];
      return name!.trim().replace(/^"|"$/g, "").trim() || address!.trim();
    })
    .join(", ");
}

/** Who gets a reply to a message in the account `own`: its sender, or `everyone` in it. */
export function recipients(
  mail: { from: string; to: string; replyTo: string; cc: string },
  own: string,
  everyone: boolean,
): { to: string; cc: string } {
  const address = (one: string) => (/<([^<]*?)>?\s*$/.exec(one)?.[1] ?? one).trim().toLowerCase();
  const seen = new Set([own.toLowerCase()]);
  const others = (list: string) =>
    each(list).filter((one) => address(one) && !seen.has(address(one)) && seen.add(address(one)));
  const join = (list: string[]) => list.map((one) => one.trim()).join(", ");

  // One the user sent goes on to the same people, or to the user if there are no others.
  const sender = others(mail.replyTo || mail.from);
  const mine = sender.length === 0;
  const to = mine || everyone ? [...sender, ...others(mail.to)] : sender;
  return { to: join(to) || own, cc: everyone ? join(others(mail.cc)) : "" };
}

/** The time of a message from today, the day of one from this year, otherwise the full date. */
export function shortDate(received: number, now = new Date()): string {
  const date = new Date(received * 1000);
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year });
}

export function longDate(received: number): string {
  return new Date(received * 1000).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const [size, unit] = bytes < 1_000_000 ? [bytes / 1024, "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${size.toFixed(size < 9.95 ? 1 : 0)} ${unit}`;
}
