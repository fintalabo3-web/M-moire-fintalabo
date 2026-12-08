create or replace function public.create_fasoservice_message_notification()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.receiver_id is not null and new.sender_id is distinct from new.receiver_id then
        insert into public.user_notifications
            (user_id, request_id, event_key, title, body, type, target_page)
        values
            (new.receiver_id, new.request_id,
             'message:' || new.id::text,
             'Nouveau message reçu',
             'Vous avez reçu un nouveau message dans FasoService.',
             'message', 'messages')
        on conflict (event_key) do nothing;
    end if;
    return new;
end;
$$;

revoke all on function public.create_fasoservice_message_notification() from public, anon, authenticated;

drop trigger if exists trg_fasoservice_message_notifications on public.messages;
create trigger trg_fasoservice_message_notifications
after insert on public.messages
for each row
execute function public.create_fasoservice_message_notification();
