import { createLucideIcon, type LucideIcon } from "lucide-react";

import { Button } from "./components/ui/button";
import { cn } from "./lib/utils";
import { Tip } from "./tip";

/** What is important looks like this everywhere. */
export const IMPORTANT = "fill-blue-500 text-blue-500";
/** Chosen by the user, as lucide has none like it. */
export const ImportantIcon = createLucideIcon("important", [["path", { d: "M9 12.5 3.5 20h12l5.5-7.5L15.5 5h-12z", key: "af0pu6" }]]);

export function Tool(props: {
  icon: LucideIcon;
  name: string;
  /** The key that does the same. */
  shortcut?: string;
  /** For one that is on or off. */
  pressed?: boolean;
  /** What it looks like when on, if not golden. */
  on?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tip text={props.name} keys={props.shortcut}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={props.name}
        aria-pressed={props.pressed}
        disabled={props.disabled}
        onClick={props.onClick}
      >
        <props.icon className={cn(props.pressed && (props.on ?? "fill-current text-yellow-500"))} />
      </Button>
    </Tip>
  );
}
