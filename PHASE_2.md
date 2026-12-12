# Document lifecycle

Each upload creates a document with its own private PDF, chunks and conversations. Select a file to scope retrieval and chat history to that file.

Replacement stages a new document with a unique reference to its predecessor. The current file stays searchable while indexing runs. PostgreSQL promotes a successful replacement and removes its predecessor in the same transaction. A failed attempt stays visible for retry. Each replacement gets a new ID, so old chat links cannot resolve to new evidence.

Deletion cascades through pending replacements, chunks, conversations and messages. The transaction also records each private file path in a service-only queue. The worker removes those objects and retries failed cleanup. Previously issued signed links have a two-minute lifetime and may work until cleanup or expiry. Copies already downloaded are outside the app’s control.
