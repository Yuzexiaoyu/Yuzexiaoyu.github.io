import {Asset, Entry, firstVideoIndexForColor} from './workshop-shared';
import {canPreload} from './preload-policy';
import {resourceSource, originalResource} from './workshop-resources';
import {getStream, setStreamSource, waitForStreamStart} from './workshop-streaming';

const pages = new Map<string, Promise<unknown>>();
const failedAv1 = new Set<string>();

export function productVideoSource(video: HTMLVideoElement, asset: Asset) {
  const alternative = asset.av1;
  if (alternative?.url && !failedAv1.has(originalResource(alternative.url)) && video.canPlayType('video/webm; codecs="av01.0.08M.08, opus"')) {
    return alternative;
  }
  return asset;
}

export function useOriginalVideo(video: HTMLVideoElement, asset?: Asset): boolean {
  const alternative = asset?.av1?.url;
  if (!video.error || video.error.code === MediaError.MEDIA_ERR_ABORTED ||
      !alternative || !asset?.url || alternative === asset.url || resourceSource(video) !== originalResource(alternative)) return false;
  failedAv1.add(originalResource(alternative));
  setStreamSource(video, asset.url);
  return true;
}

// Keep a single native player per selected encoding. Background work, card clicks
// and detail views must share the same Range requests, including a codec fallback.
const codecProbe = document.createElement('video');
const watched = new WeakSet<HTMLVideoElement>();
export function productVideo(asset: Asset): HTMLVideoElement {
  const source = productVideoSource(codecProbe, asset);
  const video = getStream(source.url!, 'video') as HTMLVideoElement;
  if (!watched.has(video)) {
    watched.add(video);
    video.addEventListener('error', () => {
      // The mounted stage handles playback position and resume on its own.
      if (!video.isConnected) useOriginalVideo(video, asset);
    });
  }
  return video;
}

export async function warmProductVideo(asset: Asset): Promise<void> {
  if (asset.url && canPreload()) await waitForStreamStart(productVideo(asset));
}

function warmPage(href: string): Promise<unknown> {
  // Swup must own the HTML cache so a click consumes the prefetched response.
  const swup = (window as any).swup;
  if (!swup?.preload) return Promise.resolve();
  if (!pages.has(href)) {
    pages.set(href, Promise.resolve(swup.preload(href)).catch(() => {}).finally(() => { pages.delete(href); }));
  }
  return pages.get(href)!;
}

export function preloadCatalogEntries(root: HTMLElement, entries: Entry[], signal: AbortSignal): () => void {
  const pending = new AbortController();
  const stop = () => pending.abort();
  signal.addEventListener('abort', stop, {once: true});
  const cards = Array.from(root.querySelectorAll<HTMLAnchorElement>('[data-workshop-item]'));
  const items = new Map(cards.map((card, i) => [card, entries[i]]));
  const prioritize = (event: Event) => {
    const card = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('.wk-card') : null;
    const entry = card && items.get(card);
    if (!entry || !canPreload()) return;
    if (event.type !== 'click' && !(window as any).__workshopScope.topicCoversReady) return;
    if (event.type === 'click' && event instanceof MouseEvent && !event.defaultPrevented &&
        event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      const asset = entry.videos?.[firstVideoIndexForColor(entry)];
      if (asset) void warmProductVideo(asset);
    }
    void warmPage(card!.href);
  };
  for (const type of ['pointerover', 'focusin', 'touchstart', 'click']) {
    root.addEventListener(type, prioritize, {signal: pending.signal, passive: true});
  }
  // The full workshop queue owns background work after catalog images, streams and topic covers.
  pending.signal.addEventListener('abort', () => {
    signal.removeEventListener('abort', stop);
  }, {once: true});
  return stop;
}
