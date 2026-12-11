import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { notifyError } from "./errors";

export interface ApiQuery<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  /** Refetch; keeps showing the previous data while loading. */
  reload: () => Promise<void>;
}

/** GET `path` on mount (and when `path` changes). Errors are toasted (auth expiry → ReloginBanner instead). */
export function useApiQuery<T>(path: string): ApiQuery<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    try {
      const result = await api<T>(path);
      if (id !== seq.current) return;
      setData(result);
      setError(undefined);
    } catch (e) {
      if (id !== seq.current) return;
      setError(e);
      notifyError(e);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
