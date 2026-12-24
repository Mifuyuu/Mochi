import type { Account } from "./api";
import { Avatar, AvatarFallback } from "./components/ui/avatar";
import { cn } from "./lib/utils";

/** The picture of a Google account, or the first letter until there is one. */
export function AccountPicture({ account, className }: { account: Account; className: string }) {
  const [letter = ""] = account.name || account.email;
  return (
    <Avatar aria-hidden className={cn("shrink-0", className)}>
      {account.picture ? (
        <img src={account.picture} alt="" className="size-full rounded-full object-cover" />
      ) : (
        <AvatarFallback className="text-[1em]">{letter.toUpperCase()}</AvatarFallback>
      )}
    </Avatar>
  );
}
