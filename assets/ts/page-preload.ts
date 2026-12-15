import { canPreload, connection } from './preload-policy';
import { loadWorkshopFrames } from './home-workshop-frames';

type Task = () => Promise<unknown> | void;
const w = window as any;
const WORKSHOP_PAGE = '/prints/';
const covers = new Set<string>();
let mounted = false;
let page: HTMLElement | null = null;
let group: HTMLElement | null = null;
let schedule: AbortController | undefined;
let queue: Task[] = [];
let running = 0;

function warmCover(url: string): Promise<void> | void {
  const signal: AbortSignal = w.__workshopScope.blogSignal;
  if (signal.aborted || covers.has(url)) return;
  covers.add(url);
  return new Promise(resolve => {
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'low';
    const finish = (loaded: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      image.onload = image.onerror = null;
      if (!loaded) covers.delete(url);
      resolve();
    };
    const cancel = () => { image.removeAttribute('src'); finish(false); };
    const timer = window.setTimeout(cancel, 10000);
    signal.addEventListener('abort', cancel, {once:true});
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

// Keep the same two slots across page/group changes. An in-flight HTML request
// can still satisfy a click via Swup while the pending work is replaced.
function pump(): void {
  while (running < 2 && queue.length && canPreload() && !w.__workshopScope.priority) {
    const task = queue.shift()!;
    running++;
    (async () => {
      try { await task(); } catch { /* A subsequent visit can retry. */ }
      finally { running--; pump(); }
    })();
  }
}

function clearQueue(): void {
  schedule?.abort();
  schedule = undefined;
  queue = [];
  page = group = null;
}

function afterLoadIdle(run: () => void, signal: AbortSignal): void {
  const idle = () => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, {timeout: 2000});
      signal.addEventListener('abort', () => window.cancelIdleCallback(id), {once: true});
    } else {
      const id = window.setTimeout(run, 200);
      signal.addEventListener('abort', () => clearTimeout(id), {once: true});
    }
  };
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, {signal, once: true});
}

async function preloadPage(url: string): Promise<void> {
  const result = await w.swup.preload(url);
  // Some HTTP error documents reach the plugin cache. Let navigation retry.
  if (result && !/<main\b[^>]*\bclass=["'][^"']*\bmain\b/.test(result.html)) w.swup.cache.delete(url);
}

function enqueueHomeMedia(mobile: boolean): void {
  if (w.__workshopScope.blogSignal.aborted) return;
  if (!mobile) queue.push(() => w.__warmNextBookshelfVideo?.());
  for (const url of (w.__preloadData?.novelCovers || []).slice(0, mobile ? 4 : 8)) {
    queue.push(() => warmCover(url));
  }
  if (!mobile) queue.push(() => w.__enableAudioPreload?.());
  pump();
}

async function refresh(): Promise<void> {
  if (!mounted || !w.swup?.preload) return;
  if (w.__workshopScope.blogSignal.aborted) {
    if (canPreload()) void w.__warmWorkshop?.(new AbortController().signal).catch(() => {});
    return;
  }
  const mobile = !!w.__isMobileUI?.();
  const current = mobile
    ? document.querySelector<HTMLElement>('.m-home-track [aria-hidden="false"]')
    : Array.from(document.querySelectorAll<HTMLElement>('main > .home-article-list')).find(el => el.style.display !== 'none') || null;
  const workshopLink = current?.querySelector<HTMLElement>('.home-workshop-link');
  if (workshopLink) void loadWorkshopFrames(workshopLink);
  if (!canPreload()) { clearQueue(); return; }
  if (page === document.body && group === current) return;
  clearQueue();
  page = document.body;
  group = current;
  const urls = new Set<string>();
  schedule = new AbortController();
  const signal = schedule.signal;
  if (current && signal) {
    w.__workshopScope.priority = true;
    // Only visible card covers should hold up the page preload queue.
    const images = current.querySelectorAll<HTMLImageElement>('.article-image img:not([data-frame-src])');
    const decoded = Promise.all(Array.from(images, image => {
      image.fetchPriority = 'high';
      image.loading = 'eager';
      return image.decode().catch(() => {}); // A broken cover must release the queue, too.
    }));
    await new Promise<void>(resolve => {
      const finish = () => {
        signal.removeEventListener('abort', finish);
        resolve();
      };
      signal.addEventListener('abort', finish, {once: true});
      void decoded.then(finish);
    });
    if (signal.aborted || !canPreload()) return;
    try { await w.__warmWorkshop?.(signal); }
    catch { /* Failed resources remain retryable on the next visit. */ }
    finally { if (!w.__workshopWarmPromise) w.__workshopScope.priority = false; }
    if (signal.aborted || !canPreload()) return;
  } else if (w.__workshopWarmPromise) {
    await w.__workshopWarmPromise.catch(() => {});
    if (signal.aborted || !canPreload()) return;
  } else {
    w.__workshopScope.priority = false;
  }
  // The first fish cover is already visible; only now fetch its four hover frames.
  if (workshopLink) void loadWorkshopFrames(workshopLink);
  w.__runBlogPlayer?.();
  const articles = current?.querySelectorAll<HTMLAnchorElement>('.article-title a') || [];
  const menu = document.querySelectorAll<HTMLAnchorElement>(mobile ? '.m-navigation nav a[href]' : '#main-menu a[href]');
  for (const link of [...Array.from(articles).slice(0, 6), ...menu]) {
    const url = link.pathname + link.search;
    if (link.origin === location.origin && !link.target && !link.hasAttribute('download') &&
        url !== location.pathname + location.search) urls.add(url);
  }
  const enqueuePages = () => {
    for (const url of urls) queue.push(() => preloadPage(url));
  };
  if (current) {
    urls.delete(WORKSHOP_PAGE);
    afterLoadIdle(() => enqueueHomeMedia(mobile), signal);
  }
  enqueuePages();
  pump();
}

export const pagePreload = {
  allowed: canPreload,
  start() { mounted = true; refresh(); },
  stop() { mounted = false; clearQueue(); },
  refresh
};

document.addEventListener('visibilitychange', refresh);
connection?.addEventListener('change', refresh);
window.addEventListener('online', refresh);
window.addEventListener('offline', refresh);
