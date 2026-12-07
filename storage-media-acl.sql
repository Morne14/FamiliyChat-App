-- Chat media: readable only by the uploader, or by current members of a chat that references the file
-- (a message's mediaUrl, or a group's icon). Before this, any active user could open any chat file.
create index if not exists "Message_mediaPath_idx" on familychat."Message" ((split_part("mediaUrl", '/familychat-media/', 2))) where "mediaUrl" is not null;
create index if not exists "Conversation_iconPath_idx" on familychat."Conversation" ((split_part(icon, '/familychat-media/', 2))) where icon is not null;

create or replace function familychat.fc_can_read_media(p_name text)
returns boolean language sql stable security definer set search_path = familychat, public, auth as $$
  select familychat.fc_is_active_user() and (
    (storage.foldername(p_name))[2] = auth.uid()::text
    or exists (select 1 from "Message" m where split_part(m."mediaUrl", '/familychat-media/', 2) = p_name and familychat.fc_is_member(m."conversationId"))
    or exists (select 1 from "Conversation" c where split_part(c.icon, '/familychat-media/', 2) = p_name and familychat.fc_is_member(c.id))
  );
$$;
revoke all on function familychat.fc_can_read_media(text) from public, anon;
grant execute on function familychat.fc_can_read_media(text) to authenticated;

drop policy if exists storage_media_select on storage.objects;
create policy storage_media_select on storage.objects for select to authenticated
  using (bucket_id = 'familychat-media' and familychat.fc_can_read_media(name));
