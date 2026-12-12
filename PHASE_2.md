# Document lifecycle — Phase 2

## First release

Each account can upload one PDF and chat with it. Once the PDF is ready, show the filename and Start chat. Allow a failed upload to be retried. Enforce the one-document limit on the server, including concurrent uploads.

Store the original in private Supabase Storage. Link each passage directly to its document. Store the text, page number, position and embedding together. Search only the signed-in user's ready document.

The brief raises deletion and outdated answers as user concerns. Explain the current limits before upload and in the demo. Use non-sensitive sample PDFs for testing.

## Phase 2 backlog

- **Deletion.** Block retrieval immediately. Delete related chunks through a cascading foreign key, remove the stored PDF and clear affected chat messages and citations. Retry failed storage cleanup. Verify that a fresh query, a follow-up and a reopened chat cannot recover deleted text.
- **Replacement.** Introduce document versions. Index the incoming PDF separately, then switch the active version in one transaction. If processing fails, keep the existing version available and show the error. Invalidate outdated chat context and clean up superseded files and chunks. Test with two PDFs that give different answers to the same question.
- **Multiple documents.** Revisit the account limit and define whether chat searches one selected PDF or the full library. Verify that citations identify the correct file and page.
