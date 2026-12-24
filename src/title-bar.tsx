import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { type ComponentProps, useEffect, useState } from "react";

import { cn } from "./lib/utils";
import { Logo } from "./mochi";
import { Tip } from "./tip";

function useMaximized() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const read = () => getCurrentWindow().isMaximized().then(setMaximized);
    read();
    const listening = getCurrentWindow().onResized(read);
    return () => void listening.then((stop) => stop());
  }, []);
  return maximized;
}

function WindowButton({ className, ...props }: ComponentProps<"button"> & { "aria-label": string }) {
  return (
    <Tip text={props["aria-label"]}>
      <button
        type="button"
        className={cn(
          "grid h-7 w-9.5 place-items-center rounded-full outline-none hover:bg-foreground/8 active:bg-foreground/15 focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-3.5",
          className,
        )}
        {...props}
      />
    </Tip>
  );
}

/** `onMiddle` gets the place between the name and the buttons, for others to fill. */
export function TitleBar({ onMiddle }: { onMiddle: (place: HTMLElement | null) => void }) {
  const maximized = useMaximized();
  const window = getCurrentWindow();
  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-1 px-2">
      <Logo className="pointer-events-none ml-2 size-5" />
      <span className="pointer-events-none ml-1 text-sm font-semibold">Mochi</span>
      <div
        ref={onMiddle}
        data-tauri-drag-region
        className="flex h-full min-w-0 flex-1 items-center justify-center px-4"
      />
      <WindowButton aria-label="Minimize" onClick={() => window.minimize()}>
        <Minus />
      </WindowButton>
      <WindowButton
        aria-label={maximized ? "Restore" : "Maximize"}
        onClick={() => window.toggleMaximize()}
      >
        {maximized ? <Copy className="-scale-x-100" /> : <Square className="p-px" />}
      </WindowButton>
      <WindowButton
        aria-label="Close"
        className="hover:bg-destructive hover:text-white active:bg-destructive/80"
        onClick={() => window.close()}
      >
        <X />
      </WindowButton>
    </header>
  );
}
