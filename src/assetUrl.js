/**
 * Address of a file from `public/`. The site may be served from the root of a domain or from a
 * sub-folder (GitHub Pages: /<repository>/), so nothing may start with a bare "/".
 * @param {string} path as in `public/`, e.g. "models/bmw-m4.glb"
 */
export const assetUrl = (path) => import.meta.env.BASE_URL + path.replace(/^\/+/, '');
