# Document Chat

[Try Document Chat on Render](https://virallens-document-chat.onrender.com). The first request can take about a minute if the free instance is asleep.

Sign up, upload a text-based PDF and wait for **Ready**. Select **Start chat**, ask a question and click the page citation to check the source. Use public or synthetic files because Gemini processes document text and questions.

## Run locally

Contact the repository owner, **Misbahur Rahman**, for the local test environment files. You can reply to my submission email to arrange a secure handoff. Use dedicated test credentials and keep both files out of Git.

1. Install Node.js 22.18 or later and npm. Clone the repository and open its root directory.
2. Save the two files as `frontend/.env.local` and `backend/.env.local`. The frontend uses the Supabase URL, publishable key and API URL. Only the backend needs the Supabase secret and Gemini key.
3. From the repository root, run the following commands.

```sh
npm ci
npm run dev
```

Open [the app](http://localhost:3000) and check [API health](http://localhost:4000/health). This starts Next.js, Express and one indexing worker. If the supplied project already has a worker running, use `WORKER_MODE=external npm run dev` instead.

To use your own Supabase project, enable email/password sign-in, run [001](supabase/migrations/001.sql) then [002](supabase/migrations/002.sql) once in SQL Editor, and fill in copies of the [frontend](frontend/.env.example) and [backend](backend/.env.example) environment templates. The demo allows immediate sign-up, so email ownership is unverified.

To reproduce the single-service Render build on macOS or Linux, stop the dev servers and run `npm run build:render && npm start`. Open http://localhost:4000.

## Decisions and trade-offs

I kept each chat tied to one PDF so a reviewer can tell which document an answer came from. PostgreSQL handles both access control and vector search, which keeps ownership checks close to the data. Exact search is practical at this scale. I would measure retrieval latency before adding an approximate index.

The decision I’d defend is when a replacement takes effect. The current PDF stays available until the new one finishes indexing. A successful switch clears the old chats to prevent outdated answers from resurfacing. That costs users their previous conversation history. Deleting a PDF removes its searchable content and chats immediately, then a worker removes the file from storage. [Document lifecycle](PHASE_2.md)

I left out cross-document answers and OCR. Combining sources requires handling conflicting versions, and scanned pages need a separate extraction and accuracy check. The biggest risks are leaking another account’s data, retrieving a misleading passage and following instructions embedded in a PDF. I tested with two accounts, checked a question the PDF couldn’t answer, and tried both a corrupt replacement and one that changed an answer.

## How I used Codex

These are condensed versions of my prompts, grouped by stage.

1. **Research.** Compare ways to build RAG in TypeScript. What can Supabase handle for login, private PDFs and vector search? Check which Gemini models work with my key.
2. **High-level design.** Plan three stages. Build the mobile login, document library and chat first. Connect Supabase, Express and retrieval next. Then deploy and test the hosted app.
3. **Detailed design.** Sketch the tables, ownership rules and API routes. Trace one PDF from upload to page-level chunks and one question through similarity search, citations and follow-ups.
4. **Iteration.** Start with one PDF. Once that works, add multiple uploads, replacement and deletion. Test what happens when indexing fails and when a new file changes an answer.
5. **Deployment.** Use the browser to configure Supabase and Render. Serve the Next.js export through Express and test the public routes with a sample PDF.

One issue I caught was in the first upload handler. Codex had put cleanup of a previous failed file inside the ordinary upload path. That worked under the one-file limit, but adding another PDF should never decide which earlier file to remove. I separated adding a file from replacing a specific ID. I checked the change by uploading two PDFs, trying a broken replacement and confirming that the original stayed readable. A valid replacement then changed the answer from 8 AM to 11 AM.

## Data flow

Supabase Auth issues the access token. Express verifies it on each request. Reads and the cosine search run as that user with row-level security. The service credential writes documents and messages after ownership checks and issues two-minute PDF links. The private bucket permits PDF files up to 10 MiB.

One Express process consumes processing rows serially, recovering interrupted work by rebuilding incomplete chunks. PDF.js extracts selectable text from up to 100 pages. Chunks stay within a page, cover up to 1,700 characters and overlap by 200 characters. The 250-chunk cap bounds indexing cost. Page boundaries make citations predictable but can split a table. Scans need OCR and complex layouts may lose cell relationships.

Gemini embedding-001 produces 768 dimensions for passages and queries. The query includes the previous question for short follow-ups. Postgres ranks the five nearest eligible passages exactly. Gemini 3.5 Flash Lite sees recent history and retrieved text. The API checks quoted text against the returned chunk IDs before displaying answers. A matching quote establishes provenance, though the model can still draw incorrect conclusions. Missing evidence produces an insufficient-evidence response. Rate limits, prompt injection and extraction quality remain important risks.

## Express routes

Use a Supabase bearer token for all routes under `/api`.

- `GET /health` checks the server process.
- `GET /api/documents` lists the caller’s documents and their processing states.
- `POST /api/documents` accepts a multipart `file` and returns 202. Send one file per request.
- `PUT /api/documents/:id` stages a multipart replacement and returns its new ID. Poll the list until ready.
- `DELETE /api/documents/:id` removes the document and dependent records and queues file cleanup.
- `GET /api/documents/:id/file` issues a short-lived source URL.
- `GET /api/conversations?documentId=UUID` lists saved chats.
- `GET /api/conversations/:id` returns messages and citations.
- `POST /api/chat` accepts documentId, message and optional conversationId. Omitting the ID starts a new conversation.

Run a single backend replica. Multiple workers would require an atomic job claim and lease. Free-tier model quotas can delay tests. The local API allows the frontend origin configured in FRONTEND_URL.

## Running the worker

By default `npm run dev` starts the UI, API and embedded worker. The worker checks Supabase at startup, on writes and every 15 seconds. It processes one PDF at a time. Storage failures are retried after a minute. On a sleeping host jobs resume when the service wakes.

For a separate process, stop the embedded setup. Run `WORKER_MODE=external npm run dev` in one terminal and `npm run worker` in another from the repository root. Use exactly one worker. For compiled deployments set WORKER_MODE=external on the API and run `node dist/standalone.js` from backend with the same server environment.
