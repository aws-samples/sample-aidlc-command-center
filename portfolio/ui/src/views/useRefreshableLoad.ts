// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The data load behind the views that fetch for themselves, re-run by App's
// five-second loop through `refreshKey`. The vanilla loop re-rendered the view
// in place: the old page stayed on screen until the new data arrived, and a
// failed refresh kept the view and only changed the connection pill. So only
// a change of `identity` (the query or id the view shows) clears the view to
// its loading state; a refresh-only change keeps the current data, and a
// refresh failure while data is on screen leaves it there.
import { useEffect, useRef, useState } from "react";

export function useRefreshableLoad<T>(
  identity: string,
  refreshKey: number | undefined,
  load: () => Promise<T>,
  onLoaded?: () => void,
  fallbackError = "Request failed.",
): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previousIdentity = useRef<string | null>(null);
  const hasData = useRef(false);
  // The latest closures, so a new function identity each render does not re-run the effect.
  const latest = useRef({ load, onLoaded, fallbackError });
  latest.current = { load, onLoaded, fallbackError };

  useEffect(() => {
    let cancelled = false;
    const refreshOnly = previousIdentity.current === identity;
    previousIdentity.current = identity;
    if (!refreshOnly) {
      hasData.current = false;
      setData(null);
      setError(null);
    }
    latest.current.load().then(
      next => {
        if (cancelled) return;
        hasData.current = true;
        setData(next);
        setError(null);
        latest.current.onLoaded?.();
      },
      (failure: unknown) => {
        if (cancelled) return;
        if (refreshOnly && hasData.current) return;
        setError(failure instanceof Error ? failure.message : latest.current.fallbackError);
      },
    );
    return () => { cancelled = true; };
  }, [identity, refreshKey]);

  return { data, error };
}
