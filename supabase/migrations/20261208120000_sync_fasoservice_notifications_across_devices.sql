create table if not exists public.user_notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    request_id uuid references public.requests(id) on delete cascade,
    event_key text not null unique,
    title text not null check (char_length(title) between 1 and 120),
    body text not null default '' check (char_length(body) <= 500),
    type text not null check (type in ('request','status','message','info')),
    target_page text not null default 'notifications' check (target_page in ('notifications','receivedRequests','myRequests','messages')),
    is_read boolean not null default false,
    created_at timestamptz not null default now()
);

create index if not exists user_notifications_user_created_idx
    on public.user_notifications (user_id, created_at desc);

alter table public.user_notifications enable row level security;

drop policy if exists "Users read own notifications" on public.user_notifications;
create policy "Users read own notifications"
    on public.user_notifications for select
    to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Users mark own notifications read" on public.user_notifications;
create policy "Users mark own notifications read"
    on public.user_notifications for update
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

revoke all on table public.user_notifications from public, anon, authenticated;
grant select on table public.user_notifications to authenticated;
grant update (is_read) on table public.user_notifications to authenticated;

create or replace function public.create_fasoservice_request_notification()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    provider_user_id uuid;
    client_title text;
    client_body text;
begin
    if tg_op = 'INSERT' or new.provider_id is distinct from old.provider_id then
        if new.provider_id is not null then
            select p.user_id into provider_user_id
            from public.providers p
            where p.id = new.provider_id;

            if provider_user_id is not null then
                insert into public.user_notifications
                    (user_id, request_id, event_key, title, body, type, target_page)
                values
                    (provider_user_id, new.id,
                     'request:' || new.id::text || ':assigned:' || new.provider_id::text || ':' || txid_current()::text,
                     'Nouvelle demande reçue',
                     'Une nouvelle demande de prestation vous attend : ' || coalesce(new.category, 'service') || '.',
                     'request', 'receivedRequests')
                on conflict (event_key) do nothing;
            end if;
        end if;
    end if;

    if tg_op = 'UPDATE' and new.status is distinct from old.status then
        client_title := case new.status
            when 'acceptée' then 'Demande acceptée'
            when 'terminée' then 'Prestation terminée'
            when 'annulée' then 'Demande annulée'
            when 'refusée' then 'Demande refusée'
            else null
        end;

        client_body := case new.status
            when 'acceptée' then 'Votre demande a été acceptée par le prestataire.'
            when 'terminée' then 'Votre demande est marquée comme terminée.'
            when 'annulée' then 'Votre demande a été annulée.'
            when 'refusée' then 'Votre demande a été refusée.'
            else null
        end;

        if client_title is not null then
            insert into public.user_notifications
                (user_id, request_id, event_key, title, body, type, target_page)
            values
                (new.client_id, new.id,
                 'request:' || new.id::text || ':status:' || new.status || ':' || txid_current()::text,
                 client_title, client_body, 'status', 'myRequests')
            on conflict (event_key) do nothing;
        end if;
    end if;

    return new;
end;
$$;

revoke all on function public.create_fasoservice_request_notification() from public, anon, authenticated;

drop trigger if exists trg_fasoservice_request_notifications on public.requests;
create trigger trg_fasoservice_request_notifications
after insert or update of provider_id, status on public.requests
for each row
execute function public.create_fasoservice_request_notification();
