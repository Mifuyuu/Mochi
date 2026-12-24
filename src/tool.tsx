import type { LucideIcon } from "lucide-react";

import { Button } from "./components/ui/button";
import { cn } from "./lib/utils";

/** What is important looks like this everywhere. */
export const IMPORTANT = "fill-blue-500 text-blue-500 [&>path:last-child]:stroke-white";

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
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={props.name}
      title={props.shortcut ? `${props.name} (${props.shortcut})` : props.name}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <props.icon className={cn(props.pressed && (props.on ?? "fill-current text-yellow-500"))} />
    </Button>
  );
}
