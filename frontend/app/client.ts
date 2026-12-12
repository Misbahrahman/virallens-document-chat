import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
);
export type DocumentRecord = {
  id: string;
  name: string;
  size: number;
  replaces_id: string | null;
  status: "ready" | "processing" | "failed";
  error?: string;
};
export type Source = { page: number; excerpt: string };
export type Message = {
  role: "user" | "assistant";
  content: string;
  citations: Source[];
};
export type Conversation = { id: string; title: string };
export function describe(error: unknown) {
  return error instanceof Error ? error.message : "Please retry.";
}
export async function api<T>(
  path: string,
  body?: FormData | object,
  method = body ? "POST" : "GET",
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("Log in to continue.");
  const headers = new Headers({
    Authorization: "Bearer " + session.access_token,
  });
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const result = await fetch(
    (process.env.NEXT_PUBLIC_API_URL ?? "") + "/api/" + path,
    {
      headers,
      method,
      body: body instanceof FormData ? body : JSON.stringify(body),
      cache: "no-store",
    },
  );
  const json = await result.json();
  if (!result.ok) throw new Error(json.error ?? "Please retry.");
  return json;
}
