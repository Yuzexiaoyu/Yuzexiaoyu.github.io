import {Asset, Entry, firstVideoIndexForColor} from './workshop-shared';
import {canPreload, cancelPreloadOnPause} from './preload-policy';
import {setResource, clearResource, resourceSource, originalResource, pendingResource, resourceUrl} from './workshop-resources';

const pages = new Map<string, Promise<unknown>>();
const failedAv1 = new Set<string>();
let warmed: {url: string; video: HTMLVideoElement; events: AbortController} | undefined;

export function productVideoSource(video: HTMLVideoElement, asset: Asset) {
  const alternative = asset.av1;
  if (alternative?.url && !failedAv1.has(alternative.url) && video.canPlayType('video/webm; codecs="av01.0.08M.08, opus"')) {
    return alternative;
  }
  return asset;
}

export function useOriginalVideo(video: HTMLVideoElement, asset?: Asset): boolean {
  const alternative = asset?.av1?.url;
  if (!video.error || video.error.code === MediaError.MEDIA_ERR_ABORTED ||
      !alternative || !asset?.url || alternative === asset.url || resourceSource(video) !== originalResource(alternative)) return false;
  failedAv1.add(alternative);
  setResource(video, asset.url);
  return true;
}

function discardWarmVideo() {
  if (!warmed) return;
  const {video, events} = warmed;
  warmed = undefined;
  events.abort();
  clearResource(video);
  video.load();
}

function warmVideo(entry: Entry) {
  const asset = entry.videos?.[firstVideoIndexForColor(entry)];
  if (!asset?.url || warmed?.url === asset.url) return;
  discardWarmVideo();
  const video = document.createElement('video');
  const events = new AbortController();
  const source = productVideoSource(video, asset);
  video.muted = true;
  video.playsInline = true;
  const preloadMode = (bytes: number) => bytes <= 8 * 1024 * 1024 ? 'auto' : 'metadata';
  video.preload = preloadMode(source.size);
  warmed = {url: asset.url, video, events};
  cancelPreloadOnPause(discardWarmVideo, events.signal);
  video.addEventListener('error', () => {
    if (useOriginalVideo(video, asset)) video.preload = preloadMode(asset.size);
    else discardWarmVideo();
  }, {signal: events.signal});
  setResource(video, source.url!);
}

export function takePreloadedVideo(url?: string | null): HTMLVideoElement | undefined {
  if (!warmed || warmed.url !== url) {
    discardWarmVideo();
    return;
  }
  const {video, events} = warmed;
  warmed = undefined;
  events.abort();
  return video;
}

export function preloadDetailVideos(stage: HTMLVideoElement | null, videos: Asset[], signal: AbortSignal): Promise<void> {
  if (!stage || !videos.length) return Promise.resolve();
  const player = stage;
  const prepared = new Set<string>();
  const unavailable = new Set<string>();
  let pending: {url: string; controller: AbortController} | undefined;
  let previousSource: string | null = null;

  return new Promise<void>(resolve => {
    function advance() {
      if (signal.aborted || document.hidden || navigator.onLine === false) {
        pending?.controller.abort();
        return;
      }
      const current = resourceSource(player);
      if (current !== previousSource) {
        // Leave streams the user has already selected in the native media cache.
        if (previousSource) prepared.add(previousSource);
        previousSource = current;
      }
      if (pending?.url === current) pending.controller.abort();
      if (current && player.currentSrc === player.src && !player.error &&
          (player.ended || (player.networkState === HTMLMediaElement.NETWORK_IDLE &&
            player.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA))) {
        prepared.add(current);
      }
      if (pending) return;

      const sources = videos.map(asset => productVideoSource(player, asset).url).filter((url): url is string => !!url).map(originalResource);
      for (const url of sources) if (resourceUrl(url) !== url) prepared.add(url);
      if (sources.every(url => prepared.has(url))) { resolve(); return; }
      // Only warm unselected videos. A suspended player can resume its own Range request.
      const url = sources.find(url => url !== current && !prepared.has(url) && !unavailable.has(url));
      if (!url) return;
      const controller = new AbortController();
      pending = {url, controller};
      const shared = pendingResource(url);
      if (shared) {
        void shared.then(() => prepared.add(url)).catch(() => unavailable.add(url))
          .finally(() => { pending = undefined; advance(); });
        return;
      }
      void fetch(url, {signal: controller.signal, priority: 'low'}).then(async response => {
        if (!response.ok || !response.body) throw new Error('Video preload failed');
        // Drain to EOF without keeping another copy of the video in JS memory.
        await response.body.pipeTo(new WritableStream());
        prepared.add(url);
      }).catch(() => {
        if (controller.signal.aborted) return;
        unavailable.add(url);
        if (videos.some(asset => asset.av1?.url === url && asset.url !== url)) failedAv1.add(url);
      }).finally(() => { pending = undefined; advance(); });
    }

    for (const type of ['loadstart', 'progress', 'loadedmetadata', 'loadeddata', 'suspend', 'canplaythrough', 'ended', 'error']) {
      player.addEventListener(type, advance, {signal});
    }
    document.addEventListener('visibilitychange', advance, {signal});
    window.addEventListener('offline', advance, {signal});
    window.addEventListener('online', () => { unavailable.clear(); advance(); }, {signal});
    signal.addEventListener('abort', () => pending?.controller.abort(), {once: true});
    advance();
  });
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
    if (event.type === 'click' && event instanceof MouseEvent && !event.defaultPrevented &&
        event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      warmVideo(entry);
    }
    void warmPage(card!.href);
  };
  for (const type of ['pointerover', 'focusin', 'touchstart', 'click']) {
    root.addEventListener(type, prioritize, {signal: pending.signal, passive: true});
  }
  const run = async () => {
    // Warm detail HTML after the list paints. Media starts on a card's click.
    for (const card of cards.slice(0, 4)) {
      if (pending.signal.aborted || !canPreload()) return;
      await warmPage(card.href);
    }
  };
  let idle: number | undefined;
  let timer: number | undefined;
  const frame = requestAnimationFrame(() => {
    if (pending.signal.aborted) return;
    if ('requestIdleCallback' in window) idle = window.requestIdleCallback(() => { void run(); }, {timeout: 600});
    else timer = window.setTimeout(() => { void run(); }, 150);
  });
  pending.signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    if (timer !== undefined) window.clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }, {once: true});
  return stop;
}
