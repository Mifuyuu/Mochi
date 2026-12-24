import "./index.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { queries } from "./queries";

// `npm run dev -- --mode mock` shows made-up mail in a normal browser: `#welcome` without an
// account, and `#read` with everything read.
if (import.meta.env.MODE === "mock") {
  const mock = (await import("./mock")).start();
  if (location.hash === "#welcome") mock.accounts = [];
  if (location.hash === "#read") mock.mail.inbox.forEach((message) => (message.unread = false));
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient(queries)}>
    <App />
  </QueryClientProvider>,
);
