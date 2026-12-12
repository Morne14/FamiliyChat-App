import { secureStorage } from './secureStorage';
import { compressImage } from '../utils/imageCompress';
import { createClient } from '@supabase/supabase-js';
import * as FileSystem from 'expo-file-system';

export const SUPABASE_URL = 'https://pzbgpvihuqdhsoseiqko.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Supabase enforces a project-wide upload cap that sits below any bucket's own
// file_size_limit and can only be raised from the Dashboard (Project Settings →
// Storage), not from the app or the database. Measured live against this project:
// 50MB succeeds, 89MB is rejected — but only after the full file has been
// transmitted, so without this check a big video upload hangs for a minute or
// more before failing. Checking the size up front fails fast instead.
const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;

/**
 * Upload a file from a local URI to Supabase Storage.
 * Returns the public URL.
 */
export const uploadFile = async (bucket, path, uri, mimeType) => {
  const session = (await supabase.auth.getSession()).data.session;
  if (!session) throw new Error('Not authenticated');

  // Photos go up at ~250 KB instead of the 3-5 MB camera original (avatars even smaller: they're shown tiny)
  const prepared = await compressImage(uri, mimeType, { maxEdge: bucket === 'familychat-avatars' ? 512 : 1600 });
  uri = prepared.uri;
  mimeType = prepared.mimeType;

  try {
    const info = await FileSystem.getInfoAsync(uri, { size: true });
    if (info.exists && info.size > MAX_UPLOAD_BYTES) {
      const mb = (info.size / 1024 / 1024).toFixed(1);
      throw new Error(
        `This file is ${mb} MB — too large to send. Files over 45 MB are blocked ` +
        `by the server, not the app.`
      );
    }
  } catch (e) {
    // If the size check itself can't run, don't block the upload on that —
    // let the real request succeed or fail on its own.
    if (e.message?.includes('too large')) throw e;
  }

  const formData = new FormData();
  formData.append('file', {
    uri,
    type: mimeType || 'application/octet-stream',
    name: path.split('/').pop(),
  });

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
