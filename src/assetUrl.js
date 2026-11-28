/**
 * Address of a file from `public/`. The site may be served from the root of a domain or from a
 * sub-folder (GitHub Pages: /<repository>/), so nothing may start with a bare "/".
 * @param {string} path as in `public/`, e.g. "models/bmw-m4.glb"
 */
export const assetUrl = (path) => import.meta.env.BASE_URL + path.replace(/^\/+/, '');

/**
 * Run a download again when it fails: a static host answers now and then with 503 (GitHub Pages
 * did, right after a deploy, for one sound out of a hundred), and one missing file must not stop
 * the whole page. Waits 0.6, 1.2 and 2.4 s between tries.
 * @template T
 * @param {() => Promise<T>} job
 * @param {number} [tries]
 * @returns {Promise<T>}
 */
export async function withRetry(job, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      return await job();
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 600 * 2 ** (i - 1)));
    }
  }
}

/** fetch() that retries on a network error or a 5xx/429 answer, and throws on any other failure. */
export function fetchAsset(url) {
  return withRetry(async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res;
  });
}
