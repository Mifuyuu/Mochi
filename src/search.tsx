import { Search as Glass, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { cn } from "./lib/utils";
import { useShortcuts } from "./shortcuts";
import { Tip } from "./tip";

/** Words that Gmail knows, offered under the search. After a colon at the end, the user goes on. */
const HINTS = [
  { words: "from:", name: "From someone" },
  { words: "to:", name: "To someone" },
  { words: "subject:", name: "In the subject" },
  { words: "has:attachment", name: "With a file" },
  { words: "is:unread", name: "Unread" },
  { words: "newer_than:7d", name: "From the last 7 days" },
  { words: "in:spam", name: "In Spam" },
  { words: "in:trash", name: "In Trash" },
];

/** Whether a search asks for what is in Spam or Trash. Gmail leaves them out otherwise. */
export function asksFor(folder: "spam" | "trash", query: string): boolean {
  return new RegExp(`(^|[\\s({])(in|is|label):[({"]?(${folder}|anywhere)\\b`, "i").test(query);
}

/** Gmail does the search, so its operators work too, such as `from:mali has:attachment`. */
export function Search(props: {
  /** The address of the account that is searched. */
  own: string;
  /** What is searched for now, or empty. */
  query: string;
  onSearch: (query: string) => void;
}) {
  const [text, setText] = useState(props.query);
  // Leaving the results in another way empties it.
  const [before, setBefore] = useState(props.query);
  if (before !== props.query) {
    setBefore(props.query);
    setText(props.query);
  }
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [hinting, setHinting] = useState(false);
  /** The hint that the arrow keys are at, or -1. */
  const [at, setAt] = useState(-1);
  const hint = (on: boolean) => {
    setHinting(on);
    setAt(-1);
  };
  // Those that go on from the word being written.
  const written = text.toLowerCase().split(/\s+/);
  const last = written.at(-1)!;
  const hints = hinting ? HINTS.filter(({ words }) => words.startsWith(last) && !written.includes(words)) : [];
  const take = (words: string) => {
    setText(text.replace(/\S*$/, "") + words + (words.endsWith(":") ? "" : " "));
    hint(true);
  };
  const clear = () => {
    setText("");
    hint(false);
    props.onSearch("");
  };
  useShortcuts({
    slash: () => {
      input.current!.focus();
      hint(true);
    },
  });
  const press = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (hints.length) hint(false);
      else clear();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!hints.length) return hint(true);
      // Between the last and the first is the text itself.
      const places = hints.length + 1;
      setAt(((at + 1 + (event.key === "ArrowDown" ? 1 : -1) + places) % places) - 1);
    } else if (event.key === "Enter" && hints[at]) {
      event.preventDefault();
      take(hints[at].words);
    }
  };
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        hint(false);
        props.onSearch(text.trim());
      }}
      className="relative flex h-8 w-full max-w-md items-center gap-2 rounded-lg border bg-background pr-1 pl-2.5 text-foreground focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
    >
      <Glass className="size-4 shrink-0 text-muted-foreground" />
      <input
        ref={input}
        role="combobox"
        aria-label="Search mail"
        aria-autocomplete="list"
        aria-expanded={hints.length > 0}
        aria-controls={hints.length ? id : undefined}
        aria-activedescendant={hints[at] && `${id}-${at}`}
        autoComplete="off"
        placeholder={`Search ${props.own}`}
        enterKeyHint="search"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          hint(true);
        }}
        // Not when it gets the focus, as it does when the user comes back from another window.
        onClick={() => hint(true)}
        onBlur={() => hint(false)}
        onKeyDown={press}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      {text && (
        <Tip text="Clear search">
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              clear();
              input.current!.focus();
            }}
            className="grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-3.5"
          >
            <X />
          </button>
        </Tip>
      )}
      {hints.length > 0 && (
        <div
          id={id}
          role="listbox"
          aria-label="Search hints"
          // The focus stays in the text.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute inset-x-0 top-full z-50 mt-1.5 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {hints.map(({ words, name }, i) => (
            <div
              key={words}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              onClick={() => take(words)}
              className={cn(
                "flex cursor-default items-center rounded-md px-1.5 py-1 text-sm select-none hover:bg-accent hover:text-accent-foreground",
                i === at && "bg-accent text-accent-foreground",
              )}
            >
              {name}
              <span className="ml-auto text-xs text-muted-foreground">{words}</span>
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
