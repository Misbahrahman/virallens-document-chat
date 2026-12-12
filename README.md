# Document Chat

Sign up, upload one text-based PDF, then ask questions and open cited passages. Use synthetic or public test material. This demo sends document text and questions to Gemini. A successful upload occupies the account’s one document slot. [Deferred features](PHASE_2.md) include replacement and deletion.

## Local setup

Use Node 22.18+ and npm. Run `npm ci` at the repository root. For a fresh Supabase project, enable email/password sign-in and run [the migration](supabase/migrations/001.sql) once in SQL Editor. The demo allows immediate sign-up with email confirmation disabled. Email ownership is unverified. For verified sign-ups configure SMTP and confirmation redirects.

Copy each workspace’s `.env.example` to `.env.local` and fill in the project URL and keys from Supabase. The frontend receives the publishable key. Keep the secret key and Gemini key in the backend. Run `npm run dev` from the root for http://localhost:3000 and http://localhost:4000/health. Run `npm run build` to compile both applications. To test the compiled builds, stop dev and run `npm start -w backend` and `npm start -w frontend` in separate terminals.

## Data flow

Supabase Auth issues the access token. Express verifies it on each request. Reads and the cosine search run as that user with row-level security. The service credential writes documents and messages after ownership checks and issues two-minute PDF links. The private bucket permits PDF files up to 10 MiB.

One Express process consumes processing rows serially, recovering interrupted work by rebuilding incomplete chunks. PDF.js extracts selectable text from up to 100 pages. Chunks stay within a page, cover up to 1,700 characters and overlap by 200 characters. The 250-chunk cap bounds indexing cost. Page boundaries make citations predictable but can split a table. Scans need OCR and complex layouts may lose cell relationships.

Gemini embedding-001 produces 768 dimensions for passages and queries. The query includes the previous question for short follow-ups. Postgres ranks the five nearest eligible passages exactly. Gemini 3.5 Flash Lite sees recent history and retrieved text. The API checks quoted text against the returned chunk IDs before displaying answers. A matching quote establishes provenance, though the model can still draw incorrect conclusions. Missing evidence produces an insufficient-evidence response. Rate limits, prompt injection and extraction quality remain important risks.

## Express routes

Use a Supabase bearer token for all routes under `/api`.

- `GET /health` checks the server process.
- `GET /api/documents` lists the caller’s document and processing state.
- `POST /api/documents` accepts a multipart `file` and returns 202. Failed uploads can be retried.
- `GET /api/documents/:id/file` issues a short-lived source URL.
- `GET /api/conversations` lists saved chats.
- `GET /api/conversations/:id` returns messages and citations.
- `POST /api/chat` accepts a message and optional conversationId. Omitting the ID starts a new conversation.

Run a single backend replica. Multiple workers would require an atomic job claim and lease. Free-tier model quotas can delay tests. The local API allows the frontend origin configured in FRONTEND_URL.
