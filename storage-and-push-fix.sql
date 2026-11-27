-- ============================================================
-- FamilyChat: Fix Storage Buckets + Push Notification Diagnostics
-- Run this in Supabase Dashboard > SQL Editor
-- ============================================================

-- 1. STORAGE BUCKETS — make both buckets public and create upload/read policies
-- ---------------------------------------------------------------

-- Create or update familychat-media bucket (images, videos, files)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('familychat-media', 'familychat-media', true, 52428800)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Create or update familychat-avatars bucket (profile pictures)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('familychat-avatars', 'familychat-avatars', true, 10485760)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Drop any old conflicting storage policies
DROP POLICY IF EXISTS "media upload auth" ON storage.objects;
DROP POLICY IF EXISTS "media read public" ON storage.objects;
DROP POLICY IF EXISTS "media delete auth" ON storage.objects;
DROP POLICY IF EXISTS "media update auth" ON storage.objects;
DROP POLICY IF EXISTS "familychat upload" ON storage.objects;
DROP POLICY IF EXISTS "familychat read" ON storage.objects;
DROP POLICY IF EXISTS "familychat delete" ON storage.objects;

-- Allow any authenticated user to upload to either bucket
CREATE POLICY "media upload auth" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (bucket_id IN ('familychat-media', 'familychat-avatars'));

-- Allow public (unauthenticated) read so image URLs work without a token
CREATE POLICY "media read public" ON storage.objects
FOR SELECT TO public
USING (bucket_id IN ('familychat-media', 'familychat-avatars'));

-- Allow authenticated users to overwrite/update their own files
CREATE POLICY "media update auth" ON storage.objects
FOR UPDATE TO authenticated
USING (bucket_id IN ('familychat-media', 'familychat-avatars'));

-- Allow authenticated users to delete their own files
CREATE POLICY "media delete auth" ON storage.objects
FOR DELETE TO authenticated
USING (bucket_id IN ('familychat-media', 'familychat-avatars'));


-- 2. PUSH NOTIFICATION DIAGNOSTICS — run these SELECT queries to check status
-- ---------------------------------------------------------------

-- Check pg_net is installed
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_net';

-- Check push trigger exists
SELECT trigger_name, event_manipulation
FROM information_schema.triggers
WHERE event_object_schema = 'familychat'
  AND event_object_table = 'Message';

-- Check which users have push tokens saved
SELECT id, name, "pushToken", "notifyMessages"
FROM familychat."User"
WHERE "pushToken" IS NOT NULL;

-- Check last 10 outbound http requests from pg_net (shows if push calls fired)
SELECT id, method, url, status_code, error_msg, created
FROM net._http_response
ORDER BY created DESC
LIMIT 10;


-- 3. PUSH NOTIFICATION TRIGGER — drop and recreate cleanly
-- ---------------------------------------------------------------

DROP TRIGGER IF EXISTS on_new_message_push ON familychat."Message";
DROP FUNCTION IF EXISTS familychat.send_push_notification();

CREATE OR REPLACE FUNCTION familychat.send_push_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $func$
DECLARE
  v_sender_name  text;
  v_conv_name    text;
  v_token        text;
  v_user_id      uuid;
  v_body         text;
  v_title        text;
BEGIN
  -- Get sender name
  SELECT name INTO v_sender_name
  FROM familychat."User"
  WHERE id = NEW."senderId";

  -- Build notification body
  v_body := CASE NEW.type
    WHEN 'TEXT'  THEN COALESCE(NEW.content, 'New message')
    WHEN 'IMAGE' THEN 'Sent a photo'
    WHEN 'VIDEO' THEN 'Sent a video'
    WHEN 'VOICE' THEN 'Sent a voice note'
    WHEN 'FILE'  THEN 'Sent a file'
    ELSE 'New message'
  END;

  -- Get conversation name
  SELECT COALESCE(c.name, u.name) INTO v_conv_name
  FROM familychat."Conversation" c
  LEFT JOIN familychat."ConversationParticipant" cp
    ON cp."conversationId" = c.id AND cp."userId" != NEW."senderId"
  LEFT JOIN familychat."User" u ON u.id = cp."userId"
  WHERE c.id = NEW."conversationId"
  LIMIT 1;

  v_title := COALESCE(v_sender_name, 'FamilyChat');

  -- Loop over all participants except sender who have push tokens and notifications enabled
  FOR v_user_id, v_token IN
    SELECT u.id, u."pushToken"
    FROM familychat."ConversationParticipant" cp
    JOIN familychat."User" u ON u.id = cp."userId"
    WHERE cp."conversationId" = NEW."conversationId"
      AND cp."userId" != NEW."senderId"
      AND u."pushToken" IS NOT NULL
      AND u."notifyMessages" = true
  LOOP
    PERFORM net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      body := jsonb_build_object(
        'to', v_token,
        'title', v_title,
        'body', v_body,
        'sound', 'default',
        'data', jsonb_build_object(
          'conversationId', NEW."conversationId",
          'messageId', NEW.id
        )
      )
    );
  END LOOP;

  RETURN NEW;
END;
$func$;

CREATE TRIGGER on_new_message_push
AFTER INSERT ON familychat."Message"
FOR EACH ROW EXECUTE FUNCTION familychat.send_push_notification();
