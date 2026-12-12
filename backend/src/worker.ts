import { admin, bucket } from "./db.ts";
import { indexPdf, Problem } from "./rag.ts";

async function cleanFiles() {
  const started = new Date().toISOString();
  const { data: jobs } = await admin
    .from("file_cleanup")
    .select("path")
    .lte("retry_at", started)
    .limit(50)
    .throwOnError();
  if (!jobs.length) return;
  const paths = jobs.map((j) => j.path);
  const { error } = await bucket.remove(paths);
  if (error) {
    await admin
      .from("file_cleanup")
      .update({ retry_at: new Date(Date.now() + 60000).toISOString() })
      .in("path", paths)
      .throwOnError();
    return;
  }
  await admin
    .from("file_cleanup")
    .delete()
    .in("path", paths)
    .lte("retry_at", started)
    .throwOnError();
}
// One worker per single-instance Express deployment. The processing rows are the queue.
let processing = false;
async function drainQueue() {
  if (processing) return;
  processing = true;
  try {
    while (true) {
      await cleanFiles();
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
export function startWorker() {
  void drainQueue().catch(() =>
    console.error("Indexing paused. Will retry on the next check."),
  );
}
export function runWorker() {
  startWorker();
  setInterval(startWorker, 15000);
}
