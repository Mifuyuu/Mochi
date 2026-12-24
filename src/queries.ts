import type { QueryClientConfig } from "@tanstack/react-query";

/** Rust already retries what is worth it, and mail is loaded again only when the user asks. */
export const queries: QueryClientConfig = {
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      networkMode: "always",
    },
    mutations: { networkMode: "always" },
  },
};
