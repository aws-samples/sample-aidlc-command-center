// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Hash routing, ported from params()/href()/route() in the previous
// portfolio/web/repository-app.js. The URL grammar is unchanged
// (#view=portfolio&id=…) so existing links and bookmarks keep working.
import { useCallback, useEffect, useState } from "react";

export type HrefValues = Record<string, string | number | null | undefined>;

/** Build a hash href. Empty, null and undefined values are dropped. */
export function href(view: string, values: HrefValues = {}): string {
  const entries = Object.entries({ view, ...values })
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => [k, String(v)] as [string, string]);
  return "#" + new URLSearchParams(entries);
}

export const paramsOf = (hash: string): URLSearchParams => new URLSearchParams(hash.slice(1));

/**
 * Current hash params, re-read on every hashchange and popstate. Returns a
 * navigate() that mirrors the old route(): assigning the same hash twice
 * still triggers a re-read, because callers rely on that to refresh.
 */
export function useHash() {
  const [hash, setHash] = useState(() => location.hash);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const sync = () => setHash(location.hash);
    addEventListener("hashchange", sync);
    addEventListener("popstate", sync);
    return () => {
      removeEventListener("hashchange", sync);
      removeEventListener("popstate", sync);
    };
  }, []);

  const navigate = useCallback((view: string, values: HrefValues = {}) => {
    const next = href(view, values);
    if (location.hash === next) setNonce(n => n + 1);
    else location.hash = next;
  }, []);

  const replace = useCallback((next: string) => {
    if (location.hash !== next) history.replaceState(null, "", next);
    setHash(next);
  }, []);

  return { params: paramsOf(hash), hash, navigate, replace, nonce, refresh: () => setNonce(n => n + 1) };
}
