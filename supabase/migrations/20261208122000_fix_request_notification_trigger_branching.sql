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
    if tg_op = 'INSERT' then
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
    elsif new.provider_id is distinct from old.provider_id then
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
