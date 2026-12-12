"use client";

import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  FileText,
  LogOut,
  MessageSquare,
  Plus,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  api,
  describe,
  supabase,
  type DocumentRecord,
  type Conversation,
  type Message,
  type Source,
} from "./client";
import type { Session } from "@supabase/supabase-js";

const SessionContext = createContext<{
  ready: boolean;
  session: Session | null;
  docs: DocumentRecord[];
  error: string;
  refresh: () => void;
}>({ ready: false, docs: [], session: null, error: "", refresh: () => {} });
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, current) => {
      if (event === "SIGNED_OUT") {
        setDocs([]);
        setError("");
      }
      setSession(current);
      if (!current) setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const uid = session?.user.id;
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const records = await api<DocumentRecord[]>("documents");
        if (cancelled) return;
        setDocs(records);
        setError("");
        timer = setTimeout(
          load,
          records.some((d) => d.status === "processing") ? 2500 : 30000,
        );
      } catch (e) {
        if (!cancelled) setError(describe(e));
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [uid, revision]);
  return (
    <SessionContext.Provider
      value={{
        session,
        ready,
        docs,
        error,
        refresh: () => setRevision((v) => v + 1),
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}
export function AuthScreen() {
  const { ready, session } = useContext(SessionContext);
  const router = useRouter();
  const [isSignUp, setIsSignUp] = useState(false);
  const [visible, setVisible] = useState(false);
  const [email, setEmail] = useState("");

  useEffect(() => {
    if (ready && session) router.replace("/documents");
  }, [ready, session, router]);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setStatus("");
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } = isSignUp
        ? await supabase.auth.signUp(credentials)
        : await supabase.auth.signInWithPassword(credentials);
      if (error) throw error;
      if (!data.session) setStatus("Check your inbox to confirm your account.");
    } catch (e) {
      setStatus(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <aside className="auth-intro">
        <div className="intro-content">
          <p className="product-name">Document Chat</p>
          <p className="intro-title">
            Chat with
            <br />
            your PDF.
          </p>
          <p className="intro-description">
            Ask questions in your own words and see the page behind each answer.
          </p>
        </div>
        <div className="paper-art" aria-hidden="true">
          <div />
          <div />
          <div>
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </aside>
      <section className="auth-main">
        <div className="auth-form-wrap enter">
          <h1>{isSignUp ? "Create an account" : "Welcome back"}</h1>
          <p className="muted">
            {isSignUp
              ? "Get started with your document workspace."
              : "Log in to open your document workspace."}
          </p>
          <div className="mode-control" aria-label="Account action">
            <button
              type="button"
              aria-pressed={!isSignUp}
              onClick={() => setIsSignUp(false)}
            >
              Log in
            </button>
            <button
              type="button"
              aria-pressed={isSignUp}
              onClick={() => setIsSignUp(true)}
            >
              Sign up
            </button>
          </div>
          <form className="auth-form" onSubmit={submit}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                id="password"
                name="password"
                type={visible ? "text" : "password"}
                required
                minLength={8}
                autoComplete={isSignUp ? "new-password" : "current-password"}
                placeholder="At least 8 characters"
              />
              <button
                className="icon-button"
                type="button"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </div>
            <button
              className="primary auth-submit"
              disabled={busy}
              type="submit"
            >
              {isSignUp ? "Create account" : "Log in"} <ArrowRight />
            </button>
          </form>
          <p className="error" role="status">
            {status}
          </p>
        </div>
      </section>
    </main>
  );
}

function Workspace({
  children,
  needsDocument = false,
}: {
  children: ReactNode;
  needsDocument?: boolean;
}) {
  const {
    ready,
    session,
    error: loadError,
    refresh,
    docs,
  } = useContext(SessionContext);
  const doc = docs.find((d) => d.status === "ready");
  const router = useRouter();
  const allowed = session && (!needsDocument || doc?.status === "ready");
  useEffect(() => {
    if (!ready) return;
    if (!session) router.replace("/");
    else if (needsDocument && !loadError && doc?.status !== "ready")
      router.replace("/documents");
  }, [ready, session, needsDocument, router, doc, loadError]);

  if (loadError)
    return (
      <main className="loading">
        <button onClick={refresh}>{loadError} · Retry</button>
      </main>
    );
  if (!ready || !allowed)
    return (
      <main className="loading" role="status">
        Opening workspace…
      </main>
    );

  return (
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/documents" className="wordmark">
            Document Chat
          </Link>
          <button
            className="quiet logout"
            onClick={() => {
              void supabase.auth.signOut({ scope: "local" });
            }}
          >
            <LogOut /> <span>Log out</span>
          </button>
        </div>
      </header>
      {children}
    </div>
  );
}

export function DocumentsScreen() {
  const { docs, refresh } = useContext(SessionContext);
  const originals = docs.filter((d) => !d.replaces_id);
  const picker = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<DocumentRecord>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<"replace" | "delete">("delete");
  function choose(doc?: DocumentRecord) {
    setTarget(doc);
    picker.current?.click();
  }
  function confirm(doc: DocumentRecord, operation: "delete" | "replace") {
    setAction(operation);
    setTarget(doc);
    dialog.current?.showModal();
  }
  async function change(doc?: DocumentRecord, file?: File) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const path = doc ? "documents/" + doc.id : "documents";
      if (file) {
        if (
          !/\.pdf$/i.test(file.name) ||
          file.size > 10485760 ||
          (await file.slice(0, 5).text()) !== "%PDF-"
        )
          throw new Error("Choose a PDF up to 10 MB.");
        const body = new FormData();
        body.append("file", file);
        await api(path, body, doc ? "PUT" : "POST");
      } else if (doc) await api(path, undefined, "DELETE");
    } catch (e) {
      setError(describe(e));
    } finally {
      refresh();
      setBusy(false);
    }
  }
  return (
    <Workspace>
      <main className="document-main enter">
        <div className="page-title">
          <h1>Documents</h1>
          <p>
            {originals.length
              ? "Choose a PDF to open its chat."
              : "Upload a PDF to start a conversation."}
          </p>
        </div>
        <input
          type="file"
          hidden
          accept=".pdf,application/pdf"
          ref={picker}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void change(target, file);
            e.target.value = "";
          }}
        />
        {originals.length > 0 ? (
          <button
            className="primary mb-6"
            disabled={busy}
            onClick={() => choose()}
          >
            <Plus />
            Add PDF
          </button>
        ) : (
          <section
            className={"dropzone " + (dragging ? "dragging" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files[0];
              if (file) void change(undefined, file);
            }}
          >
            <span className="file-icon">
              <Upload />
            </span>
            <h2>Upload your first PDF</h2>
            <p>Drag and drop a PDF up to 10 MB.</p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => choose()}
            >
              Choose PDF <ArrowRight />
            </button>
          </section>
        )}
        {busy && <p role="status">Updating documents…</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {originals.map((doc) => {
          const staged = docs.find((d) => d.replaces_id === doc.id);
          const ready = doc.status === "ready";
          const processing =
            doc.status === "processing" || staged?.status === "processing";
          return (
            <article key={doc.id} className="border-t border-slate-200 py-4">
              <div className="flex items-center gap-3">
                <span className="file-icon">
                  <FileText />
                </span>
                <div className="document-info">
                  <strong>{doc.name}</strong>
                  <span>
                    {Math.max(1, Math.round(doc.size / 1024))} KB ·{" "}
                    {ready
                      ? "Ready"
                      : doc.status === "failed"
                        ? "Failed"
                        : "Processing…"}
                  </span>
                </div>
                {ready && <PdfLink id={doc.id} />}
              </div>
              {staged && (
                <p className="muted mt-2 text-sm break-all">
                  {staged.status === "failed"
                    ? "Replacement failed. "
                    : "Indexing " + staged.name + ". "}
                  {ready ? "Your current PDF is still available." : ""}
                </p>
              )}
              {(staged?.error || doc.error) && (
                <p className="error text-sm">{staged?.error || doc.error}</p>
              )}
              <div className="flex items-center flex-wrap gap-1 mt-3">
                <button
                  className="quiet"
                  disabled={busy || processing}
                  onClick={() => confirm(doc, "replace")}
                >
                  {ready ? "Replace" : "Retry"}
                </button>
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => confirm(doc, "delete")}
                >
                  Delete
                </button>
                {ready && (
                  <Link
                    className="primary ml-auto"
                    href={"/chat?document=" + doc.id}
                  >
                    Start chat <ArrowRight />
                  </Link>
                )}
              </div>
            </article>
          );
        })}
        <p className="muted mt-4 text-sm">
          Use non-sensitive PDFs up to 10 MB and 100 pages each. Gemini
          processes the text and questions.
        </p>
        <dialog ref={dialog} aria-labelledby="operation-title">
          <h2 id="operation-title">
            {action === "delete" ? "Delete PDF?" : "Choose a replacement PDF"}
          </h2>
          <p className="my-4 break-all">{target?.name}</p>
          <p className="muted">
            {action === "delete"
              ? "This permanently removes the PDF, any pending replacement and all its chats."
              : "Once the new PDF is ready, it will replace this file and clear its chats. If indexing fails, the current file stays available."}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button className="quiet" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button
              className="primary"
              onClick={() => {
                dialog.current?.close();
                if (action === "delete") void change(target);
                else choose(target);
              }}
            >
              {action === "delete" ? "Delete PDF" : "Choose PDF"}
            </button>
          </div>
        </dialog>
      </main>
    </Workspace>
  );
}
function PdfLink({ id, page }: { id: string; page?: number }) {
  const [error, setError] = useState("");
  async function open() {
    try {
      const { url } = await api<{ url: string }>("documents/" + id + "/file");
      window.location.assign(url + "#page=" + (page ?? 1));
    } catch (e) {
      setError(describe(e));
    }
  }
  return (
    <>
      <button
        className={page ? "text-button" : "icon-button"}
        aria-label="Open PDF"
        onClick={open}
      >
        {page ? "Open PDF" : <ArrowDownToLine />}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

export function ChatScreen() {
  return (
    <Suspense>
      <SelectedChat />
    </Suspense>
  );
}
function SelectedChat() {
  const { docs } = useContext(SessionContext);
  const id = useSearchParams().get("document");
  const available = docs.filter((d) => d.status === "ready");
  const doc = id
    ? available.find((d) => d.id === id)
    : available.length === 1
      ? available[0]
      : undefined;
  return (
    <Workspace needsDocument>
      {doc ? (
        <Chat key={doc.id} doc={doc} />
      ) : (
        <main className="document-main">
          <Link href="/documents" className="text-button">
            Choose an available PDF
          </Link>
        </main>
      )}
    </Workspace>
  );
}

function Chat({ doc }: { doc: DocumentRecord }) {
  const [chats, setChats] = useState<Conversation[]>([]);
  const [chatId, setChatId] = useState("");
  const [turns, setTurns] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [source, setSource] = useState<Source>();
  const dialog = useRef<HTMLDialogElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const list = await api<Conversation[]>(
          "conversations?documentId=" + doc.id,
        );
        const id = list[0]?.id;
        const messages = id ? await api<Message[]>("conversations/" + id) : [];
        if (!cancelled) {
          setChats(list);
          setChatId(id ?? "");
          setTurns(messages);
        }
      } catch (e) {
        if (!cancelled) setError(describe(e));
      } finally {
        if (!cancelled) setBusy(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (source) dialog.current?.showModal();
  }, [source]);
  useEffect(() => {
    if (turns.length || pending)
      bottom.current?.scrollIntoView({ block: "end" });
  }, [turns, pending]);
  async function selectChat(id: string) {
    setBusy(true);
    setError("");
    try {
      const messages = id ? await api<Message[]>("conversations/" + id) : [];
      setTurns(messages);
      setChatId(id);
      setDraft("");
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  async function ask(question: string) {
    if (busy || !question.trim()) return;
    setBusy(true);
    setPending(question);
    setDraft("");
    setError("");
    try {
      const reply = await api<{ conversationId: string; messages: Message[] }>(
        "chat",
        {
          documentId: doc.id,
          message: question,
          conversationId: chatId || undefined,
        },
      );
      if (!chatId)
        setChats([
          { id: reply.conversationId, title: question.slice(0, 70) },
          ...chats,
        ]);
      setChatId(reply.conversationId);
      setTurns([...turns, ...reply.messages]);
    } catch (e) {
      setError(describe(e));
      setDraft(question);
    } finally {
      setBusy(false);
      setPending("");
    }
  }
  return (
    <main className="chat-main">
      <div className="chat-top">
        <Link href="/documents" className="quiet">
          <ArrowLeft /> Documents
        </Link>
        <button
          className="quiet"
          disabled={busy || !chatId}
          onClick={() => selectChat("")}
        >
          <Plus /> New chat
        </button>
      </div>
      <div className="chat-heading">
        <h1>Chat</h1>
        <p>
          <FileText />
          {doc.name}
        </p>
        {chats.length > 0 && (
          <select
            className="mt-3 max-w-full text-sm"
            aria-label="Conversation history"
            disabled={busy}
            value={chatId}
            onChange={(e) => selectChat(e.target.value)}
          >
            <option value="">New chat</option>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="conversation" aria-live="polite">
        {!turns.length && !busy && (
          <div className="chat-empty enter">
            <span className="file-icon">
              <MessageSquare />
            </span>
            <h2>What would you like to know?</h2>
            <div className="suggestions">
              {["What is this document about?", "What are the key points?"].map(
                (q) => (
                  <button key={q} onClick={() => ask(q)}>
                    {q}
                    <ArrowRight />
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {turns.map((turn, i) => (
          <div className="turn" key={i}>
            <div className={turn.role === "user" ? "question" : "answer"}>
              <p className="whitespace-pre-wrap">{turn.content}</p>
              {turn.citations.map((item, j) => (
                <button
                  key={j}
                  className="citation mr-3"
                  onClick={() => setSource(item)}
                >
                  <FileText />
                  Page {item.page}
                </button>
              ))}
            </div>
          </div>
        ))}
        {pending && (
          <div className="turn">
            <p className="question">{pending}</p>
          </div>
        )}
        {busy && (
          <p className="muted">
            {pending ? "Checking the PDF…" : "Loading messages…"}
          </p>
        )}
        <div ref={bottom} className="scroll-mb-28" />
      </div>
      <div className="composer-area">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <input
            aria-label="Question"
            disabled={busy}
            placeholder="Ask about your document…"
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button aria-label="Send question" disabled={!draft.trim() || busy}>
            <ArrowUp />
          </button>
        </form>
        <p className="preview-note">
          Gemini processes your questions. Check answers against the PDF.
        </p>
      </div>
      <dialog
        ref={dialog}
        onClose={() => setSource(undefined)}
        aria-labelledby="citation-title"
      >
        <div className="dialog-top">
          <h2 id="citation-title">Source passage</h2>
          <button
            className="icon-button"
            aria-label="Close source"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="muted">
          {doc.name} · Page {source?.page}
        </p>
        <blockquote>{source?.excerpt}</blockquote>
        <PdfLink id={doc.id} page={source?.page} />
      </dialog>
    </main>
  );
}
