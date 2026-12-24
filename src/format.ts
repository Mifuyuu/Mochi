/** The names in a list of addresses, or the address of those without one. */
export function names(addresses: string): string {
  // Commas in quotes are part of a name.
  const each = addresses.match(/("[^"]*"|[^,"])+/g) ?? [];
  return each
    .map((one) => {
      const [, name, address] = /^(.*)<([^<]*?)>?\s*$/.exec(one) ?? [, one, ""];
      return name!.trim().replace(/^"|"$/g, "").trim() || address!.trim();
    })
    .join(", ");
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
