// All bundles share these promises and object URLs across Swup navigation.
// Consumers wait for an in-flight download instead of issuing a second request.
type ResourceOptions = {
  type?: string;
  signal?: AbortSignal;
  priority?: 'high' | 'auto' | 'low';
  onBytes?: (received: number) => void;
};
type Resource = {promise: Promise<string>; url?: string; start: () => void};
const w = window as any;
const resources: Map<string, Resource> = w.__workshopResources ??= new Map();
const originals: Map<string, string> = w.__workshopResourceOriginals ??= new Map();
// Deployment rewrites this base alongside the catalog; local previews stay local.
const mediaBase = new URL(document.querySelector<HTMLMetaElement>('meta[name="workshop-media-base"]')?.content
  || '/workshop/media/', document.baseURI);

export function originalResource(url: string): string {
  const original = originals.get(url) ?? new URL(url, document.baseURI).href;
  const parsed = new URL(original);
  // Relative, main-site and CDN forms must share both the key and the CDN request.
  return parsed.pathname.startsWith('/workshop/media/') &&
      (parsed.origin === location.origin || parsed.origin === mediaBase.origin)
    ? new URL(parsed.pathname.slice('/workshop/media/'.length) + parsed.search, mediaBase).href : original;
}

export function resourceUrl(url: string): string {
  return resources.get(originalResource(url))?.url ?? url;
}

export function pendingResource(url: string): Promise<string> | undefined {
  return resources.get(originalResource(url))?.promise;
}

function readBlob(response: Response, onBytes?: (received: number) => void): Promise<Blob> {
  if (!onBytes || !response.body) return response.blob();
  let received = 0;
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      onBytes(received);
      controller.enqueue(chunk);
    }
  }));
  return new Response(stream, {headers: response.headers}).blob();
}

export function reserveResource(url: string, options?: ResourceOptions): void {
  const key = originalResource(url);
  if (resources.has(key)) return;
  let start!: () => void;
  const promise = new Promise<string>((resolve, reject) => {
    start = () => {
      // Cached entries must not retain a previous visit's progress callback.
      entry.start = () => {};
      void (async () => {
        const timeout = AbortSignal.timeout(60000);
        const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
        const response = await fetch(key, {cache: 'force-cache', signal, priority: options?.priority});
        if (!response.ok) throw new Error(`Workshop resource failed: ${response.status}`);
        const blob = await readBlob(response, options?.onBytes);
        // Packed HTML declares its own byte encoding, even if the host defaults to UTF-8.
        const objectUrl = URL.createObjectURL(options?.type ? new Blob([blob], {type: options.type}) : blob);
        originals.set(objectUrl, key);
        entry.url = objectUrl;
        resolve(objectUrl);
      })().catch(error => {
        if (resources.get(key) === entry) resources.delete(key);
        reject(error);
      });
    };
  });
  const entry: Resource = {promise, start};
  // A reserved request may fail before any consumer awaits it.
  void promise.catch(() => {});
  resources.set(key, entry);
}

export function warmResource(url: string, options?: ResourceOptions): Promise<string> {
  reserveResource(url, options);
  const entry = resources.get(originalResource(url))!;
  entry.start();
  return entry.promise;
}

export async function warmResourceWithFallback(url: string, fallback?: string): Promise<string> {
  try { return await warmResource(url); }
  catch (error) {
    if (!fallback || originalResource(url) === originalResource(fallback)) throw error;
    const ready = await warmResource(fallback);
    originals.set(new URL(url, document.baseURI).href, originalResource(fallback));
    return ready;
  }
}

export async function readyResource(url: string): Promise<string> {
  try { return await (pendingResource(url) ? warmResource(url) : Promise.resolve(url)); }
  catch { return url; } // A real visit can retry a failed speculative request.
}

// Keep the original URL on elements for codec/selection comparisons.
export function setResource(element: Element, url: string, attribute = 'src'): void {
  const key = originalResource(url);
  element.setAttribute(`data-resource-${attribute}`, key);
  const apply = (source: string) => {
    if (element.getAttribute(`data-resource-${attribute}`) === key) element.setAttribute(attribute, source);
  };
  const ready = resourceUrl(url);
  if (ready !== url || !pendingResource(url)) apply(ready);
  else void readyResource(url).then(apply);
}

export function resourceSource(element: Element, attribute = 'src'): string | null {
  const source = element.getAttribute(attribute);
  return source ? originalResource(source) : element.getAttribute(`data-resource-${attribute}`);
}

export function resourceAttribute(url: string | null | undefined, attribute = 'src'): string {
  if (!url) return '';
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const source = resourceUrl(url);
  return source !== url || !pendingResource(url)
    ? `${attribute}="${escape(source)}"`
    : `data-workshop-${attribute}="${escape(url)}"`;
}

export function bindResources(root: ParentNode, includeCatalogMedia = false): void {
  for (const attribute of ['src', 'poster']) {
    root.querySelectorAll(`[data-workshop-${attribute}]`).forEach(element => {
      // A catalog's hidden music player must not start a queued download before its images.
      if (!includeCatalogMedia && element instanceof HTMLMediaElement &&
          element.closest('[data-workshop="catalog"]')) return;
      const url = element.getAttribute(`data-workshop-${attribute}`)!;
      element.removeAttribute(`data-workshop-${attribute}`);
      setResource(element, url, attribute);
    });
  }
}
w.__bindWorkshopResources = bindResources;

export function clearResource(element: Element, attribute = 'src'): void {
  element.removeAttribute(`data-resource-${attribute}`);
  element.removeAttribute(attribute);
}

// Called before Swup inserts the target DOM, preventing parser-triggered duplicates.
w.__reuseWorkshopResources = (root: ParentNode) => {
  // Swup parses with scripting disabled, so noscript fallbacks become real images.
  root.querySelectorAll('.wk-card-image > noscript').forEach(element => element.remove());
  root.querySelectorAll('img[src], audio[src], video[src], video[poster]').forEach(element => {
    for (const attribute of ['src', 'poster']) {
      const url = element.getAttribute(attribute);
      if (!url || !pendingResource(url)) continue;
      const ready = resourceUrl(url);
      if (ready !== url) element.setAttribute(attribute, ready);
      else {
        element.removeAttribute(attribute);
        element.setAttribute(`data-workshop-${attribute}`, url);
      }
    }
  });
};
