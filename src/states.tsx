import { Loader2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { Problem } from "./api";
import { Button } from "./components/ui/button";

export function Waiting({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> {children}
    </div>
  );
}

/** What went wrong, with what to do about it: sign in, or try again. */
export function Failed(props: { title: string; problem: Problem; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center">
      <TriangleAlert className="size-6 text-muted-foreground" />
      <h2 className="font-medium">{props.title}</h2>
      <p className="text-sm break-words text-muted-foreground">{props.problem.message}</p>
      {props.onRetry && (
        <Button className="mt-2" onClick={props.onRetry}>
          {props.problem.signedOut ? "Sign in again" : "Try again"}
        </Button>
      )}
    </div>
  );
}
