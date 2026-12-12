import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
export const env = z
  .object({
    SUPABASE_URL: z.url(),
    SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    SUPABASE_SECRET_KEY: z.string().min(1),
    GEMINI_API_KEY: z.string().min(1),
  })
  .parse(process.env);
export const auth = { persistSession: false, autoRefreshToken: false };
export const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
  auth,
});
export const bucket = admin.storage.from("documents");
