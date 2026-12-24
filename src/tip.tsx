import type { ReactElement } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

/** Tells about `children`, one element, while the pointer rests on it or the keyboard is there. */
export function Tip(props: {
  text?: string;
  /** What to press for the same. */
  keys?: string;
  side?: "bottom" | "right";
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        // Not when the focus only comes back from a dialog or another window.
        onFocus={(event) => event.target.matches(":focus-visible") || event.preventDefault()}
      >
        {props.children}
      </TooltipTrigger>
      {props.text && (
        <TooltipContent
          side={props.side ?? "bottom"}
          sideOffset={6}
          collisionPadding={8}
          className="pointer-events-none wrap-anywhere"
        >
          {props.text}
          {props.keys && (
            <kbd data-slot="kbd" className="bg-background/20 px-1.5 py-0.5 font-sans whitespace-nowrap">
              {props.keys}
            </kbd>
          )}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
