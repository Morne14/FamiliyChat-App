import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * Signed-URL resolution for Supabase Storage (identical approach to the mobile app).
 * Buckets are private, so stored ".../object/public/<bucket>/<path>" values are
 * treated purely as identifiers: bucket + path are parsed out and a short-lived
 * signed URL is minted at read time, then cached.
 */
const TTL_SECONDS = 60 * 60;
const REFRESH_AT = 0.8;
const cache = new Map();

export const toStorageKey = (value) => {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith('blob:') || value.startsWith('data:') || value.startsWith('file:')) return null;
  if (value.includes('/object/sign/')) return null;
  const marker = '/object/public/';
  const i = value.indexOf(marker);
  if (i !== -1) return value.slice(i + marker.length);
  if (value.startsWith('http')) return null;
  return value.replace(/^\/+/, '');
};

export const resolveMediaUrl = async (value) => {
  const key = toStorageKey(value);
  if (!key) return value || null;
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.url;

  const slash = key.indexOf('/');
  if (slash < 1) return value;
  const bucket = key.slice(0, slash);
  const path = key.slice(slash + 1);
  try {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, TTL_SECONDS);
    if (error || !data?.signedUrl) return value;
    cache.set(key, { url: data.signedUrl, expiresAt: Date.now() + TTL_SECONDS * REFRESH_AT * 1000 });
    return data.signedUrl;
  } catch {
    return value;
  }
};

export const useSignedUrl = (value) => {
  const needsSigning = !!toStorageKey(value);
  const [uri, setUri] = useState(needsSigning ? null : (value || null));
  useEffect(() => {
    let cancelled = false;
    if (!needsSigning) { setUri(value || null); return; }
    const key = toStorageKey(value);
    const hit = key && cache.get(key);
    if (hit && Date.now() < hit.expiresAt) { setUri(hit.url); return; }
    setUri(null);
    resolveMediaUrl(value).then((u) => { if (!cancelled) setUri(u); });
    return () => { cancelled = true; };
  }, [value, needsSigning]);
  return uri;
};
