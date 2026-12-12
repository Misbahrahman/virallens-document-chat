import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { answer, indexPdf, Problem } from "./rag.ts";

const env = z
  .object({
    SUPABASE_URL: z.url(),
    SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    SUPABASE_SECRET_KEY: z.string().min(1),
    GEMINI_API_KEY: z.string().min(1),
  })
  .parse(process.env);
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth });
const bucket = admin.storage.from("documents");
const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL ?? "http://localhost:3000" }));
app.use(express.json({ limit: "12kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api", async (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new Problem(401, "Log in to continue.");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user)
    throw new Problem(401, "Session expired. Log in again.");
  res.locals.uid = data.user.id;
  res.locals.db = createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth,
    global: { headers: { Authorization: "Bearer " + token } },
  });
  next();
});
const limit = rateLimit({
  windowMs: 60000,
  limit: 12,
  keyGenerator: (_req, res) => res.locals.uid,
  message: { error: "Please wait a minute and retry." },
});
const upload = multer({ limits: { fileSize: 10485760, files: 1, fields: 0 } });
// One worker per single-instance Express deployment. The processing rows are the queue.
let processing = false;
async function drainQueue() {
  if (processing) return;
  processing = true;
  try {
    while (true) {
      const { data: doc } = await admin
        .from("documents")
        .select("id,user_id,created_at")
        .eq("status", "processing")
        .order("created_at")
        .limit(1)
        .maybeSingle()
        .throwOnError();
      if (!doc) return;
      try {
        const { data: file, error } = await bucket.download(
          doc.user_id + "/" + doc.id + ".pdf",
        );
        if (error) {
          // An upload may still be in flight when a worker finds its row.
          if (Date.now() - Date.parse(doc.created_at) < 120000) return;
          throw new Problem(503, "Upload interrupted. Please retry.");
        }
        await admin
          .from("document_chunks")
          .delete()
          .eq("document_id", doc.id)
          .throwOnError();
        await indexPdf(admin, doc.id, Buffer.from(await file.arrayBuffer()));
      } catch (error) {
        const message =
          error instanceof Problem
            ? error.message
            : "Unable to index this document. Please retry.";
        await admin
          .from("documents")
          .update({ status: "failed", error: message })
          .eq("id", doc.id)
          .eq("status", "processing")
          .throwOnError();
      }
    }
  } finally {
    processing = false;
  }
}
function startWorker() {
  void drainQueue().catch(() =>
    console.error("Indexing paused. Will retry on the next check."),
  );
}
startWorker();
setInterval(startWorker, 30000).unref();
app.get("/api/documents", async (_req, res) => {
  const { data } = await res.locals.db
    .from("documents")
    .select("*")
    .throwOnError();
  res.json(data);
});
app.post("/api/documents", limit, upload.single("file"), async (req, res) => {
  const file = req.file;
  if (
    !file ||
    file.buffer.subarray(0, 5).toString() !== "%PDF-" ||
    !file.originalname.toLowerCase().endsWith(".pdf")
  )
    throw new Problem(400, "Select a PDF up to 10 MB.");
  const uid = res.locals.uid;
  const { data: old } = await admin
    .from("documents")
    .select("*")
    .eq("user_id", uid)
    .maybeSingle()
    .throwOnError();
  if (old) {
    if (old.status !== "failed")
      throw new Problem(409, "This account already has a PDF.");
    const { error } = await bucket.remove([uid + "/" + old.id + ".pdf"]);
    if (error) throw error;
    await admin
      .from("documents")
      .delete()
      .eq("id", old.id)
      .eq("status", "failed")
      .throwOnError();
  }
  const { data: doc, error } = await admin
    .from("documents")
    .insert({
      user_id: uid,
      name: Buffer.from(file.originalname, "latin1").toString("utf8"),
      size: file.size,
    })
    .select()
    .single();
  if (error?.code === "23505")
    throw new Problem(409, "A PDF is already being processed.");
  if (error) throw error;
  const path = uid + "/" + doc.id + ".pdf";

  const stored = await bucket.upload(path, file.buffer, {
    contentType: "application/pdf",
  });
  if (stored.error) {
    await admin
      .from("documents")
      .update({ status: "failed", error: "Storage upload failed. Retry." })
      .eq("id", doc.id)
      .throwOnError();
    throw new Problem(503, "Storage upload failed. Retry.");
  }
  res.status(202).json(doc);
  startWorker();
});
app.get("/api/documents/:id/file", async (req, res) => {
  const { data } = await res.locals.db
    .from("documents")
    .select("id")
    .eq("id", z.uuid().parse(req.params.id))
    .eq("status", "ready")
    .maybeSingle()
    .throwOnError();
  if (!data) throw new Problem(404, "PDF unavailable.");
  const signed = await bucket.createSignedUrl(
    res.locals.uid + "/" + data.id + ".pdf",
    120,
  );
  if (signed.error) throw signed.error;
  res.json({ url: signed.data.signedUrl });
});
app.get("/api/conversations", async (_req, res) => {
  const { data } = await res.locals.db
    .from("conversations")
    .select("*")
    .order("created_at", { ascending: false })
    .throwOnError();
  res.json(data);
});
app.get("/api/conversations/:id", async (req, res) => {
  const { data } = await res.locals.db
    .from("messages")
    .select("role,content,citations")
    .eq("conversation_id", z.uuid().parse(req.params.id))
    .order("id")
    .throwOnError();
  res.json(data);
});
app.post("/api/chat", limit, async (req, res) => {
  const { message, conversationId } = z
    .object({
      message: z.string().trim().min(1).max(1000),
      conversationId: z.uuid().optional(),
    })
    .parse(req.body);
  const db = res.locals.db;
  const { data: doc } = await db
    .from("documents")
    .select("id")
    .eq("status", "ready")
    .maybeSingle()
    .throwOnError();
  if (!doc) throw new Problem(409, "Wait for your PDF to finish processing.");
  let history = [];
  if (conversationId) {
    const { data: chat } = await db
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("document_id", doc.id)
      .maybeSingle()
      .throwOnError();
    if (!chat) throw new Problem(404, "Conversation unavailable.");
    const { data } = await db
      .from("messages")
      .select("role,content")
      .eq("conversation_id", conversationId)
      .order("id", { ascending: false })
      .limit(6)
      .throwOnError();
    history = data.reverse();
  }
  const reply = await answer(db, doc.id, message, history);
  const id = conversationId ?? crypto.randomUUID();
  if (!conversationId)
    await admin
      .from("conversations")
      .insert({ id, document_id: doc.id, title: message.slice(0, 70) })
      .throwOnError();
  const rows = [
    { conversation_id: id, role: "user", content: message, citations: [] },
    { conversation_id: id, role: "assistant", ...reply },
  ];
  const { error: writeError } = await admin.from("messages").insert(rows);
  if (writeError) {
    if (!conversationId)
      await admin.from("conversations").delete().eq("id", id);
    throw writeError;
  }
  res.json({ conversationId: id, messages: rows });
});
const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof Problem)
    return res.status(error.status).json({ error: error.message });
  if (
    error instanceof multer.MulterError ||
    error instanceof z.ZodError ||
    error.status === 400 ||
    error.status === 413
  )
    return res
      .status(400)
      .json({ error: "Check your request. Upload one PDF up to 10 MB." });
  console.error("Request failed", error.code ?? error.name);
  res
    .status(500)
    .json({ error: "Could not complete the request. Please retry." });
};
app.use(errors);
app.listen(Number(process.env.PORT ?? 4000), () =>
  console.log("Express ready"),
);
