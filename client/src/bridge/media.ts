/**
 * Files are served through the same-origin asset route, which canonicalises
 * paths against the allowed media roots.
 */
export const convertFileSrc = (path: string): string =>
  path ? `/api/asset?path=${encodeURIComponent(path)}` : '';
