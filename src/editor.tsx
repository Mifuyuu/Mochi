import {
  Bold,
  Italic,
  Link,
  List,
  ListOrdered,
  type LucideIcon,
  RemoveFormatting,
  Strikethrough,
  TextQuote,
  Underline,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "./components/ui/button";
import { webAddress } from "./html";
import { clean } from "./rich-text";
import { Tip } from "./tip";

const key = /mac/i.test(navigator.userAgent) ? "⌘" : "Ctrl+";
const COMMANDS: [name: string, command: string, icon: LucideIcon, shortcut?: string][] = [
  ["Bold", "bold", Bold, "B"],
  ["Italic", "italic", Italic, "I"],
  ["Underline", "underline", Underline, "U"],
  ["Strikethrough", "strikeThrough", Strikethrough],
  ["Bulleted list", "insertUnorderedList", List],
  ["Numbered list", "insertOrderedList", ListOrdered],
  ["Quote", "quote", TextQuote],
  ["Link", "link", Link, "K"],
  ["Clear formatting", "removeFormat", RemoveFormatting],
];

/**
 * Chromium writes a line anew when it becomes a list, and leaves the caret at its start. So the
 * caret is put back by the number of letters before it.
 */
type Place = { before: number; atStart: boolean };
function placeOf(text: Node, node: Node | null, offset: number): Place | null {
  if (!(node instanceof Text) || !text.contains(node)) return null;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(node, offset);
  return { before: range.toString().length, atStart: offset === 0 };
}
function nodeAt(text: Node, { before, atStart }: Place): [Node, number] | null {
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const { length } = nodes.currentNode as Text;
    // Between two lines, it is the end of one or the start of the other.
    if (atStart ? before < length : before <= length) return [nodes.currentNode, before];
    before -= length;
  }
  return null;
}

/**
 * Text with formatting. The browser does the work: `execCommand` is old and has no successor, and
 * it keeps undo working.
 */
export function Editor(props: {
  /** What it begins with. It keeps its own text after that. */
  start: string;
  label: string;
  /** Whether to begin writing at once. */
  focused: boolean;
  disabled: boolean;
  onChange: (html: string) => void;
}) {
  const text = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string[]>([]);
  /** Where the link goes, while its address is asked for. */
  const [linking, setLinking] = useState<Range | null>(null);
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    text.current!.innerHTML = clean(props.start);
    // The caret is then above the quote.
    if (props.focused) text.current!.focus();
  }, [props.start, props.focused]);

  /** The element of that kind around the caret. */
  const around = (tag: string) => {
    const node = getSelection()?.anchorNode;
    const found = (node instanceof Element ? node : node?.parentElement)?.closest(tag);
    return found && text.current!.contains(found) ? found : null;
  };
  const look = () => {
    if (!text.current?.contains(getSelection()?.anchorNode ?? null)) return;
    const on = (command: string) =>
      command === "quote" ? around("blockquote") : command === "link" ? around("a") : document.queryCommandState(command);
    setActive(COMMANDS.map(([, command]) => command).filter(on));
  };
  useEffect(() => {
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, []);

  const run = (command: string) => {
    text.current!.focus();
    if (command === "quote") {
      if (around("blockquote")) document.execCommand("outdent");
      else document.execCommand("formatBlock", false, "blockquote");
    } else if (command === "link") {
      const link = around("a");
      if (link) {
        getSelection()!.selectAllChildren(link);
        document.execCommand("unlink");
        getSelection()!.collapseToEnd();
      } else {
        setWrong(false);
        setLinking(getSelection()!.getRangeAt(0).cloneRange());
      }
    } else if (/List$/.test(command)) {
      const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection()!;
      const places = [placeOf(text.current!, anchorNode, anchorOffset), placeOf(text.current!, focusNode, focusOffset)];
      document.execCommand(command);
      const [from, to] = places.map((place) => place && nodeAt(text.current!, place));
      if (from && to) getSelection()!.setBaseAndExtent(...from, ...to);
    } else document.execCommand(command);
    look();
  };
  const back = () => {
    text.current!.focus();
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(linking!);
    setLinking(null);
  };
  const link = (typed: string) => {
    const words = typed.trim();
    const address = webAddress(/^https?:/i.test(words) ? words : `https://${words}`);
    // Browsers take spaces.
    if (!address || /\s/.test(words)) return setWrong(true);
    back();
    if (!linking!.collapsed) return document.execCommand("createLink", false, address);
    const added = document.createElement("a");
    added.href = address;
    added.textContent = words;
    document.execCommand("insertHTML", false, `${added.outerHTML}&nbsp;`);
  };

  return (
    <>
      <div role="toolbar" aria-label="Formatting" className="flex h-9 shrink-0 items-center gap-0.5 border-b px-3">
        {linking ? (
          <input
            autoFocus
            aria-label="Address of the link"
            aria-invalid={wrong}
            placeholder="Paste an address and press Enter"
            className="min-w-0 flex-1 bg-transparent px-1 text-sm outline-none aria-invalid:text-destructive"
            onChange={() => setWrong(false)}
            onBlur={() => setLinking(null)}
            onKeyDown={(event) => {
              if (event.key === "Enter") link(event.currentTarget.value);
              else if (event.key === "Escape") back();
              else return;
              event.preventDefault();
            }}
          />
        ) : (
          COMMANDS.map(([name, command, Icon, shortcut]) => (
            <Tip key={command} text={name} keys={shortcut && `${key}${shortcut}`}>
              <Button
                type="button"
                variant={active.includes(command) ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={name}
                aria-pressed={command === "removeFormat" ? undefined : active.includes(command)}
                disabled={props.disabled}
                // The text keeps its selection.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => run(command)}
              >
                <Icon />
              </Button>
            </Tip>
          ))
        )}
      </div>
      <div
        ref={text}
        role="textbox"
        aria-multiline
        aria-label={props.label}
        contentEditable={!props.disabled}
        className="written min-h-0 flex-1 cursor-text overflow-y-auto px-4 py-3 text-sm leading-6 break-words outline-none select-text"
        onInput={(event) => {
          const { innerHTML, textContent } = event.currentTarget;
          // Browsers leave an empty line when all of it is deleted.
          props.onChange(textContent ? innerHTML : "");
        }}
        onKeyDown={(event) => {
          if (!(event.ctrlKey || event.metaKey) || event.code !== "KeyK") return;
          event.preventDefault();
          run("link");
        }}
        onPaste={(event) => {
          event.preventDefault();
          const html = event.clipboardData.getData("text/html");
          if (html) document.execCommand("insertHTML", false, clean(html));
          else document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
        // It would come in as it is.
        onDrop={(event) => event.preventDefault()}
      />
    </>
  );
}
