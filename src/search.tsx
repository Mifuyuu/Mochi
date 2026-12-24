import { Search as Glass, X } from "lucide-react";
import { useRef, useState } from "react";

import { useShortcuts } from "./shortcuts";
import { Tip } from "./tip";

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
  const clear = () => {
    setText("");
    props.onSearch("");
  };
  useShortcuts({ slash: () => input.current!.focus() });
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSearch(text.trim());
      }}
      className="flex h-8 w-full max-w-md items-center gap-2 rounded-lg border bg-background pr-1 pl-2.5 text-foreground focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
    >
      <Glass className="size-4 shrink-0 text-muted-foreground" />
      <input
        ref={input}
        aria-label="Search mail"
        placeholder={`Search ${props.own}`}
        enterKeyHint="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && clear()}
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
    </form>
  );
}
