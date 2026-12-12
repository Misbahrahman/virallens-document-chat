begin;
create extension if not exists vector with schema extensions;
create table public.documents (
 id uuid primary key default gen_random_uuid(),
 user_id uuid unique not null references auth.users on delete cascade,
 name text not null, size integer not null check(size between 1 and 10485760),
 status text not null default 'processing' check(status in ('processing','ready','failed')),
 pages integer, error text, created_at timestamptz default now() not null
);
create table public.document_chunks (
 document_id uuid references public.documents on delete cascade,
 chunk_index integer, page integer not null, content text not null,
 embedding extensions.vector(768) not null, primary key(document_id,chunk_index)
);
create table public.conversations (
 id uuid primary key default gen_random_uuid(),
 document_id uuid not null references public.documents on delete cascade,
 title text not null, created_at timestamptz not null default now()
);
create table public.messages (
 id bigint generated always as identity primary key,
 conversation_id uuid not null references public.conversations on delete cascade,
 role text not null check(role in ('user','assistant')), content text not null,
 citations jsonb not null default '[]', created_at timestamptz not null default now()
);
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
revoke all on public.documents, public.document_chunks, public.conversations, public.messages from public, anon, authenticated;
grant all on public.documents, public.document_chunks, public.conversations, public.messages to service_role;
grant select on public.documents, public.document_chunks, public.conversations, public.messages to authenticated;
create policy own_docs on public.documents for select to authenticated using(user_id=(select auth.uid()));
create policy own_chunks on public.document_chunks for select to authenticated using(exists(select from public.documents d where d.id=document_id and d.status='ready'));
create policy own_chats on public.conversations for select to authenticated using(exists(select from public.documents d where d.id=document_id));
create policy own_messages on public.messages for select to authenticated using(exists(select from public.conversations c where c.id=conversation_id));
create index on public.messages(conversation_id,id);
create index on public.conversations(document_id,created_at);
create function public.match_document_chunks(query_embedding extensions.vector(768), doc uuid)
returns table(chunk_index integer,page integer,content text,similarity double precision)
language sql stable security invoker set search_path=public,extensions as $$
 select c.chunk_index,c.page,c.content,1-(c.embedding <=> query_embedding)
 from public.document_chunks c join public.documents d on c.document_id=d.id
 where d.id=doc and d.user_id=auth.uid() and d.status='ready'
 order by c.embedding <=> query_embedding limit 5
$$;
revoke execute on function public.match_document_chunks from public,anon;
grant execute on function public.match_document_chunks to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('documents','documents',false,10485760,array['application/pdf']);
commit;
