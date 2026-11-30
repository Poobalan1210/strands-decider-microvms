import { useSyncExternalStore } from "react";

// ------------------------------------------------------------------ question types

export type Question =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; criteria: Record<string, null> }
  | { type: "score"; instructions: string; criteria: string[] };

export type Answer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: "score"; score: number; confidence: number; probabilities: Record<string, number>; legend: Record<string, string> };

export interface DecideResponse {
  answers: Record<string, Answer>;
  latency_ms?: number;
  model?: string;
  [k: string]: unknown;
}

export const DEFAULT_QUESTIONS: Record<string, Question> = {
  is_urgent: { type: "noul", instructions: "Does this convey urgency?" },
  team: { type: "choice", instructions: "Which team should handle this?", criteria: { billing: null, sales: null, retail: null } },
  frustration: { type: "score", instructions: "How frustrated is the writer?", criteria: ["calm", "frustrated", "depressed"] },
};

// ------------------------------------------------------------------ connection store
// The key lives only in this browser (localStorage) and is sent only to the configured URL.

type Conn = { url: string; key: string; state: "none" | "saved" | "ok" | "bad"; note: string };

const read = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const write = (k: string, v: string) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } };

let conn: Conn = (() => {
  const url = read("decider.url"), key = read("decider.key");
  return { url, key, state: url && key ? "saved" : "none", note: url && key ? "Key saved" : "Not connected" };
})();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const connection = {
  get: () => conn,
  subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
  save(url: string, key: string) {
    const clean = url.trim().replace(/\/+$/, "");
    write("decider.url", clean); write("decider.key", key.trim());
    conn = { url: clean, key: key.trim(), state: clean && key ? "saved" : "none", note: clean && key ? "Key saved" : "Not connected" };
    emit();
  },
  forget() { write("decider.key", ""); conn = { ...conn, key: "", state: "none", note: "Not connected" }; emit(); },
  mark(state: Conn["state"], note: string) { conn = { ...conn, state, note }; emit(); },
};

// A public demo key for judges and visitors, baked in at build time from web/.env.local (never committed).
// It is limited to 2 requests in flight and expires on 2026-12-19.
export const DEMO = {
  url: ((import.meta.env.VITE_DEMO_URL as string | undefined) ?? "").replace(/\/+$/, ""),
  key: (import.meta.env.VITE_DEMO_KEY as string | undefined) ?? "",
};
export const hasDemo = () => Boolean(DEMO.url && DEMO.key);
export const usingDemo = () => hasDemo() && conn.key === DEMO.key;

export function useConnection() {
  return useSyncExternalStore(connection.subscribe, connection.get);
}

// ------------------------------------------------------------------ calls

export class ApiError extends Error {
  constructor(message: string, public status?: number, public ms?: number) { super(message); }
}

const HINTS: Record<number, string> = {
  401: "The API key was not accepted, or it has expired.",
  403: "Access denied.",
  404: "Unknown path.",
  429: "Your key already has 2 requests running, or the pool is busy. Retry in a few seconds.",
  503: "No capacity right now. Retry shortly.",
};

export async function call<T = unknown>(path: string, body?: unknown): Promise<{ data: T; ms: number }> {
  const { url, key } = connection.get();
  if (!url || !key) throw new ApiError("Connect first: add the endpoint URL and your API key on the Docs page.");
  const started = performance.now();
  let res: Response;
  try {
    res = await fetch(url + path, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Could not reach the endpoint. Check the URL and your network.", undefined, performance.now() - started);
  }
  const ms = performance.now() - started;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) connection.mark("bad", "Key rejected");
    throw new ApiError(`HTTP ${res.status}. ${HINTS[res.status] ?? ""}`.trim(), res.status, ms);
  }
  connection.mark("ok", "Connected");
  return { data: data as T, ms };
}

export const decide = (state: string, questions: Record<string, Question>) =>
  call<DecideResponse>("/v1/systemone", { state, questions });
