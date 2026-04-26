import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  realtime: {
    // Explicitly pass the global WebSocket to avoid detection issues in React Native
    transport: global.WebSocket,
  },
});

/**
 * Upload a file from a local URI to Supabase Storage.
 * Returns the public URL.
 */
export const uploadFile = async (bucket, path, uri, mimeType) => {
  const session = (await supabase.auth.getSession()).data.session;
  if (!session) throw new Error('Not authenticated');

  const formData = new FormData();
  formData.append('file', { uri, type: mimeType || 'application/octet-stream', name: path.split('/').pop() });

  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'x-upsert': 'true',
    },
    body: formData,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Upload failed: ${text}`);
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
};
