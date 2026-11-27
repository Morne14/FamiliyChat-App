import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

// Same project as the mobile app. The only difference from mobile/src/lib/supabase.js
// is storage: localStorage here instead of AsyncStorage, so the session survives
// restarts of the desktop window.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: window.localStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

/** Upload a File/Blob to Supabase Storage and return its storage path. */
export const uploadFile = async (bucket, path, file, mimeType) => {
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: mimeType || file.type || 'application/octet-stream',
    upsert: true,
  });
  if (error) throw error;
  // Buckets are private; the stored value is just an identifier that gets signed
  // at read time (see utils/media.js). Keep the same shape mobile writes.
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
};
