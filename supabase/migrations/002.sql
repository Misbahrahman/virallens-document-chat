begin;
alter table public.documents drop constraint documents_user_id_key;
create index documents_by_user on public.documents(user_id,created_at);
alter table public.documents add column replaces_id uuid unique references public.documents(id) on delete cascade;
create table public.file_cleanup (
 path text primary key,
 retry_at timestamptz not null default now()
);
alter table public.file_cleanup enable row level security;
revoke all on public.file_cleanup from public,anon,authenticated;
grant all on public.file_cleanup to service_role;

create function public.queue_pdf_removal() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.file_cleanup(path) values(old.user_id::text||'/'||old.id::text||'.pdf') on conflict do nothing;
 return old;
end $$;
create trigger queue_pdf_removal after delete on public.documents for each row execute function public.queue_pdf_removal();

-- Promote the staged row and invalidate the previous file, chunks and chats atomically.
create function public.promote_pdf() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='ready' and old.replaces_id is not null then
  update public.documents set replaces_id=null where id=new.id;
  delete from public.documents where id=old.replaces_id and user_id=new.user_id;
  if not found then raise exception 'Original document unavailable'; end if;
 end if;
 return new;
end $$;
create trigger promote_pdf after update of status on public.documents for each row execute function public.promote_pdf();
commit;
