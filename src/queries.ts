import { type QueryClientConfig, queryOptions } from "@tanstack/react-query";

import * as api from "./api";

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

/** The verified logo of a domain, if it has one. */
export const brandOf = (domain: string) =>
  queryOptions({ queryKey: ["brand", domain], queryFn: () => api.brand(domain) });

export const updates = queryOptions<boolean, api.Problem>({ queryKey: ["updates"], queryFn: api.updates });

/** The version to update to, if there is one. */
export const newer = queryOptions<string | null, api.Problem>({ queryKey: ["newer"], queryFn: api.newer });
