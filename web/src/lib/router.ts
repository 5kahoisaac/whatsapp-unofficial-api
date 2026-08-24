/**
 * Hash router.
 *
 * The URL looks like `/app/#/chats/5511...@c.us?filter=unread`. Everything
 * after `#` is ours: path segments pick the page, search params carry filters.
 * Nothing server-side needs a catch-all rewrite, and a deep link survives a
 * reload without any history-mode configuration.
 */
export interface Route {
  path: string;
  segments: string[];
  params: URLSearchParams;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart = '/', queryPart = ''] = raw.split('?');

  return {
    // `#/chats/` and `#/chats` are the same page: filter(Boolean) drops the
    // empty segment a trailing slash produces, so segments[1] is undefined
    // rather than '' — an empty-string chat id would request /chats/ and render
    // nothing.
    path: pathPart,
    segments: pathPart.split('/').filter(Boolean),
    params: new URLSearchParams(queryPart),
  };
}

export function currentRoute(): Route {
  return parse(globalThis.location.hash);
}

/** Subscribe to route changes. Returns an unsubscribe function. */
export function onRouteChange(listener: (route: Route) => void): () => void {
  const handler = (): void => listener(currentRoute());
  globalThis.addEventListener('hashchange', handler);
  return () => globalThis.removeEventListener('hashchange', handler);
}

export function navigate(path: string, params?: Record<string, string | undefined>): void {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== '') query.set(key, value);
  }

  const search = query.toString();
  globalThis.location.hash = search ? `#${path}?${search}` : `#${path}`;
}

/**
 * Update filter params without changing the page — this is what the search box
 * and filter chips call, so a filtered view is always a shareable URL.
 */
export function setParams(next: Record<string, string | undefined>): void {
  const route = currentRoute();
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined || value === '') route.params.delete(key);
    else route.params.set(key, value);
  }

  const search = route.params.toString();
  globalThis.location.hash = search ? `#${route.path}?${search}` : `#${route.path}`;
}
