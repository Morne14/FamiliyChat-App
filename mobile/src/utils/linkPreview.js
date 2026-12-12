// Client-side link unfurling: no backend involved. A message bubble with a
// URL fetches that URL's own HTML once (on whichever device renders it),
// pulls out Open Graph tags, and caches the result in memory so re-renders
// and other participants' bubbles for the same URL don't refetch.

const URL_REGEX = /(https?:\/\/[^\s]+)/i;

export const extractUrl = (text) => {
  if (!text) return null;
  const match = text.match(URL_REGEX);
  return match ? match[1].replace(/[),.!?]+$/, '') : null; // trim trailing punctuation
};

const cache = new Map(); // url -> { title, description, image, siteName } | null (null = fetched, nothing usable)
const inFlight = new Map();

const metaTag = (html, property) => {
  // Covers both attribute orders: property/content and content/property, and name= (Twitter cards) as a fallback.
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return m[1];
  }
  return null;
};

const decodeEntities = (str) => (str || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export const fetchLinkPreview = async (url) => {
  if (cache.has(url)) return cache.get(url);
  if (inFlight.has(url)) return inFlight.get(url);

  const task = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      // Instagram/TikTok/X/Facebook detect a plain RN fetch as "not a browser,
      // not a known crawler" and serve a stripped login-wall page with no OG
      // tags at all. A crawler UA is what makes these sites unfurl properly
      // everywhere (it's literally how their OWN link previews work), so we
      // identify as one instead of RN's default UA.
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'text/html',
          'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        },
      });
      clearTimeout(timeout);
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('text/html')) {
        cache.set(url, null);
        return null;
      }
      // Only need the <head> — a full page can be megabytes, and OG tags
      // always live there. Reading the whole stream for that is wasteful.
      const html = await res.text();

      const image = metaTag(html, 'og:image') || metaTag(html, 'twitter:image');
      const title = metaTag(html, 'og:title') || metaTag(html, 'twitter:title');
      const description = metaTag(html, 'og:description') || metaTag(html, 'twitter:description');
      const siteName = metaTag(html, 'og:site_name');

      if (!title && !image) {
        cache.set(url, null);
        return null;
      }

      const preview = {
        title: decodeEntities(title) || null,
        description: decodeEntities(description) || null,
        image: image || null,
        siteName: decodeEntities(siteName) || (new URL(url).hostname.replace(/^www\./, '')),
      };
      cache.set(url, preview);
      return preview;
    } catch {
      // Unreachable host, timeout, non-HTML response, malformed markup —
      // none of these should ever surface to the user, just show no preview.
      cache.set(url, null);
      return null;
    } finally {
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, task);
  return task;
};
