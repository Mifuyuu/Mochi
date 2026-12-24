import type { LucideIcon } from "lucide-react";

import { Button } from "./components/ui/button";
import { cn } from "./lib/utils";

export function Tool(props: {
  icon: LucideIcon;
  name: string;
  /** The key that does the same. */
  shortcut?: string;
  /** For one that is on or off. */
  pressed?: boolean;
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
      <props.icon className={cn(props.pressed && "fill-current text-yellow-500")} />
    </Button>
  );
}
