import { fileURLToPath } from "node:url";
import express, {
  type RequestHandler,
  type ErrorRequestHandler,
} from "express";
import cors from "cors";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { answer, Problem } from "./rag.ts";

import { env, auth, admin, bucket } from "./db.ts";
import { runWorker, startWorker } from "./worker.ts";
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
const embedded = process.env.WORKER_MODE !== "external";
if (embedded) runWorker();
function wakeWorker() {
  if (embedded) startWorker();
}
app.get("/api/documents", async (_req, res) => {
  const { data } = await res.locals.db
    .from("documents")
    .select("*")
    .throwOnError();
  res.json(data);
});
const uploadPdf: RequestHandler = async (req, res) => {
  const file = req.file;
  if (
    !file ||
    file.buffer.subarray(0, 5).toString() !== "%PDF-" ||
    !file.originalname.toLowerCase().endsWith(".pdf")
  )
    throw new Problem(400, "Select a PDF up to 10 MB.");
  const uid = res.locals.uid;
  const target = req.params.id ? z.uuid().parse(req.params.id) : null;
  if (target) {
    const { data: original } = await res.locals.db
      .from("documents")
      .select("id,status,replaces_id")
      .eq("id", target)
      .maybeSingle()
      .throwOnError();
    if (!original) throw new Problem(404, "PDF unavailable.");
    if (original.replaces_id || original.status === "processing")
      throw new Problem(409, "Wait for indexing to finish.");
    await admin
      .from("documents")
      .delete()
      .eq("user_id", uid)
      .eq("replaces_id", target)
      .eq("status", "failed")
      .throwOnError();
  }
  const { data: doc, error } = await admin
    .from("documents")
    .insert({
      user_id: uid,
      replaces_id: target,
      name: Buffer.from(file.originalname, "latin1").toString("utf8"),
      size: file.size,
    })
    .select()
    .single();
  if (error?.code === "23503")
    throw new Problem(409, "The original PDF has changed.");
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
  // Deletion can race the Storage write. Requeue a late object even if cleanup already ran.
  const { data: exists } = await admin
    .from("documents")
    .select("id")
    .eq("id", doc.id)
    .maybeSingle()
    .throwOnError();
  if (!exists) {
    await admin
      .from("file_cleanup")
      .upsert({ path, retry_at: new Date().toISOString() })
      .throwOnError();
    wakeWorker();
    throw new Problem(409, "This upload was cancelled.");
  }
  res.status(202).json(doc);
  wakeWorker();
};
app.post("/api/documents", limit, upload.single("file"), uploadPdf);
app.put("/api/documents/:id", limit, upload.single("file"), uploadPdf);
app.delete("/api/documents/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { data } = await admin
    .from("documents")
    .delete()
    .eq("id", id)
    .eq("user_id", res.locals.uid)
    .select("id")
    .maybeSingle()
    .throwOnError();
  if (!data) throw new Problem(404, "PDF unavailable.");
  wakeWorker();
  res.json({ deleted: id });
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
app.get("/api/conversations", async (req, res) => {
  const target = z.uuid().optional().parse(req.query.documentId);
  const query = res.locals.db
    .from("conversations")
    .select("*")
    .order("created_at", { ascending: false });
  if (target) query.eq("document_id", target);
  const { data } = await query.throwOnError();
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
  const { message, conversationId, documentId } = z
    .object({
      message: z.string().trim().min(1).max(1000),
      conversationId: z.uuid().optional(),
      documentId: z.uuid().optional(),
    })
    .parse(req.body);
  const db = res.locals.db;
  const docs = db.from("documents").select("id").eq("status", "ready");
  if (documentId) docs.eq("id", documentId);
  const { data: matches } = await docs.limit(2).throwOnError();
  if (matches.length > 1) throw new Problem(400, "Select a PDF to chat with.");
  const doc = matches[0];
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
if (process.env.SERVE_FRONTEND === "1") {
  const site = fileURLToPath(new URL("../../frontend/out/", import.meta.url));
  app.get(["/documents", "/chat"], (req, res) => {
    res.sendFile(req.path.startsWith("/chat") ? "chat.html" : "documents.html", { root: site });
  });
  app.use(express.static(site));
}
app.use(errors);
app.listen(Number(process.env.PORT ?? 4000), () =>
  console.log("Express ready"),
);
