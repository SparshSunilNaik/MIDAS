import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.ts';
import { useStore } from './store.ts';

/** GET a path; refetches when `deps` change or ledger data is invalidated. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const version = useStore((s) => s.dataVersion);
  const space = useStore((s) => s.auth.activeSpace);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [nonce, setNonce] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: deps are caller-supplied
  useEffect(() => {
    if (!path) return;
    const ctl = new AbortController();
    setLoading(true);
    api
      .get<T>(path, ctl.signal)
      .then((d) => {
        if (!ctl.signal.aborted) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (!ctl.signal.aborted && (e as Error).name !== 'AbortError') setError(e as Error);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [path, version, space, nonce, ...deps]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, reload, setData };
}
