import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Permission, Role } from "../../shared/permissions.ts";

export interface Me {
  id: number; name: string; email: string; roles: Role[]; permissions: Permission[]; patientId: number | null;
  org: { name: string; currency: string; support_email: string };
}
export const Session = createContext<{ me: Me; reload: () => void; toast: (text: string) => void }>(null!);
export const useSession = () => useContext(Session);

export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method, headers: method === "GET" ? {} : { "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({ error: "The server did not respond. Try again." }));
  if (res.status === 401 && path !== "/me" && path !== "/login") location.reload();
  if (!res.ok) throw new Error(data.error);
  return data as T;
}

/** Fetch with loading and error state. A null path skips the request. */
export function useData<T = any>(path: string | null) {
  const [state, setState] = useState<{ path?: string; data?: T; error?: string }>({});
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then(
      (data) => live && setState({ path, data }),
      (e: Error) => live && setState({ path, error: e.message }));
    return () => { live = false; };
  }, [path, version]);
  const current = state.path === path ? state : {};
  return { data: current.data, error: current.error, reload: useCallback(() => setVersion((v) => v + 1), []) };
}

export const dateTime = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const day = (v: string) => new Date(v.length === 10 ? `${v}T00:00` : v).toLocaleDateString(undefined, { dateStyle: "medium" });
export const useMoney = () => {
  const { me } = useSession();
  return (cents: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: me.org.currency }).format(cents / 100);
};
