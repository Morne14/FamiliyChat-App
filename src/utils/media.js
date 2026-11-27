import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * Signed-URL resolution for Supabase Storage.
 *
 * The buckets used to be public, which meant anyone holding a media URL could fetch
 * a family photo with no credentials at all. They are now private, so media must be
 * fetched through short-lived signed URLs.
 *
 * Stored rows still contain the original ".../object/public/<bucket>/<path>" strings.
 * Rather than migrate every row, that string is treated purely as an identifier: the
 * bucket and path are parsed out of it and a fresh signed URL is minted at read time.
 * A bare "<bucket>/<path>" works too, so new uploads can store either form.
 */

const TTL_SECONDS = 60 * 60;        // how long a signed URL stays valid
const REFRESH_AT = 0.8;             // re-sign once 80% of the life has elapsed

const cache = new Map();            // storageKey -> { url, expiresAt }

/** Pull "<bucket>/<path>" out of a stored value, or null if it isn't storage-backed. */
export const toStorageKey = (value) => {
  if (!value || typeof value !== 'string') return null;
  // Local files (image picker, recordings) and already-signed URLs are used as-is
  if (value.startsWith('file:') || value.startsWith('content:') || value.startsWith('data:')) return null;
  if (value.includes('/object/sign/')) return null;

  const marker = '/object/public/';
  const i = value.indexOf(marker);
  if (i !== -1) return value.slice(i + marker.length);

  // Not a Supabase URL at all (some other http host) -> leave alone
  if (value.startsWith('http')) return null;

  // Already a bare "bucket/path"
  return value.replace(/^\/+/, '');
};

/** Resolve a stored value to a usable URI, signing it when it points at private storage. */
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
    if (error || !data?.signedUrl) return value; // fall back to the stored value
    cache.set(key, {
      url: data.signedUrl,
      expiresAt: Date.now() + TTL_SECONDS * REFRESH_AT * 1000,
    });
    return data.signedUrl;
  } catch {
    return value;
  }
};

/**
 * Hook form for render sites. Returns the stored value immediately when it needs no
 * signing, otherwise null until the signed URL arrives.
 */
export const useSignedUrl = (value) => {
  const needsSigning = !!toStorageKey(value);
  const [uri, setUri] = useState(needsSigning ? null : (value || null));

  useEffect(() => {
    let cancelled = false;
    if (!needsSigning) { setUri(value || null); return; }

    // Serve a cached URL synchronously on re-render to avoid a flash
    const key = toStorageKey(value);
    const hit = key && cache.get(key);
    if (hit && Date.now() < hit.expiresAt) { setUri(hit.url); return; }

    setUri(null);
    resolveMediaUrl(value).then((u) => { if (!cancelled) setUri(u); });
    return () => { cancelled = true; };
  }, [value, needsSigning]);

  return uri;
};
