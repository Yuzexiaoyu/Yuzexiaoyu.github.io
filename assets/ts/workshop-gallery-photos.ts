import {canPreload, connection} from './preload-policy';
import type {Asset} from './workshop-shared';
import {readyResource, resourceSource, originalResource} from './workshop-resources';

export function bindGalleryPhotos(stage: HTMLImageElement, status: HTMLElement, photos: Asset[],
                                  signal: AbortSignal, visible: (index: number) => boolean) {
  photos = photos.map(photo => ({...photo, url: photo.url ? originalResource(photo.url) : null}));
  // Retain completed gallery images until the detail is closed so switching back
  // or changing color reuses the same fetch. The initial cover belongs to stage.
  const loaded = new Map<string, HTMLImageElement | null>();
  const loading = new Map<string, {photo: HTMLImageElement; ready: Promise<void>}>();
  const unavailable = new Set<string>();
  let markAllLoaded!: () => void;
  const allLoaded = new Promise<void>(resolve => { markAllLoaded = resolve; });
  let timer: number | undefined;
  let selection = 0;
  let selectedIndex = -1;
  let pending = false;
  let failed = false;

  function request(url: string, priority: 'high'|'low'): Promise<void> {
    const active = loading.get(url);
    if (active) {
      if (priority === 'high') active.photo.fetchPriority = priority;
      return active.ready;
    }
    const photo = new Image();
    photo.crossOrigin = 'anonymous';
    photo.fetchPriority = priority;
    photo.decoding = 'async';
    const ready = readyResource(url).then(source => {
      if (signal.aborted || loading.get(url)?.photo !== photo) return;
      photo.src = source;
      return photo.decode();
    }).then(() => {
      if (loading.get(url)?.photo !== photo) return;
      loaded.set(url, photo);
      unavailable.delete(url);
    }).catch(error => {
      if (loading.get(url)?.photo === photo) unavailable.add(url);
      throw error;
    }).finally(() => {
      if (loading.get(url)?.photo === photo) {
        loading.delete(url);
        fillQueue();
      }
    });
    loading.set(url, {photo, ready});
    return ready;
  }

  function discardRequests(onlyBackground: boolean) {
    for (const [url, {photo}] of loading) {
      if (onlyBackground && photo.fetchPriority !== 'low') continue;
      loading.delete(url);
      photo.removeAttribute('src');
    }
  }

  function fillQueue() {
    if (signal.aborted) return;
    if (document.hidden || navigator.onLine === false) {
      discardRequests(true);
      return;
    }
    const cover = resourceSource(stage);
    if (cover && stage.complete && stage.naturalWidth && !loaded.has(cover)) loaded.set(cover, null);
    if (photos.every(photo => !photo.url || loaded.has(photo.url))) {
      markAllLoaded();
      return;
    }
    const limit = canPreload() ? 2 : 1;
    const coverInFlight = Number(!!cover && !stage.complete && !loading.has(cover));
    for (const sameColor of [true, false]) {
      for (const [index, photo] of photos.entries()) {
        if (loading.size + coverInFlight >= limit) return;
        const url = photo.url;
        if (visible(index) !== sameColor || !url || url === cover || loaded.has(url) || loading.has(url) || unavailable.has(url)) continue;
        void request(url, 'low').catch(() => {});
      }
    }
  }

  function updateStatus() {
    window.clearTimeout(timer);
    status.hidden = true;
    if (stage.hidden) return;
    if (failed || (!pending && stage.complete && !stage.naturalWidth)) {
      status.textContent = '图片加载失败，点图片按钮重试';
      status.hidden = false;
    } else if (pending || !stage.complete) {
      timer = window.setTimeout(() => {
        status.textContent = '正在加载图片…';
        status.hidden = false;
      }, 150);
    }
  }

  function hide() {
    selection++;
    const current = loading.get(photos[selectedIndex]?.url ?? '');
    if (current) current.photo.fetchPriority = 'low';
    selectedIndex = -1;
    pending = failed = false;
    window.clearTimeout(timer);
    status.hidden = true;
  }

  async function select(index: number) {
    const url = photos[index]?.url;
    if (!url || (selectedIndex === index && pending)) return;
    const previous = loading.get(photos[selectedIndex]?.url ?? '');
    if (previous && selectedIndex !== index) previous.photo.fetchPriority = 'low';
    selectedIndex = index;
    stage.setAttribute('data-resource-src', originalResource(url));
    const current = ++selection;
    const isCurrent = () => current === selection && !signal.aborted;
    pending = failed = false;
    try {
      if (resourceSource(stage) === url && stage.complete && !stage.naturalWidth) {
        stage.removeAttribute('src');
      }
      if (!stage.getAttribute('src') || resourceSource(stage) !== url) {
        if (!loaded.has(url)) {
          pending = true;
          updateStatus();
          await request(url, 'high');
          if (!isCurrent()) return;
        }
        const source = await readyResource(url);
        if (!isCurrent()) return;
        // The initial binding can finish during request(). Reassigning the same
        // source interrupts decode() on an already visible image.
        if (stage.getAttribute('src') !== source) stage.src = source;
      }
      pending = false;
      updateStatus();
      await stage.decode();
    } catch {
      if (isCurrent()) {
        pending = false;
        failed = true;
        updateStatus();
      }
      return;
    }
    if (isCurrent()) fillQueue();
  }

  stage.addEventListener('load', updateStatus, {signal});
  stage.addEventListener('error', updateStatus, {signal});
  stage.addEventListener('load', fillQueue, {signal});
  stage.addEventListener('error', fillQueue, {signal});
  document.addEventListener('visibilitychange', fillQueue, {signal});
  connection?.addEventListener('change', fillQueue, {signal});
  window.addEventListener('offline', fillQueue, {signal});
  window.addEventListener('online', () => { unavailable.clear(); fillQueue(); }, {signal});
  signal.addEventListener('abort', () => { hide(); discardRequests(false); loaded.clear(); }, {once: true});
  // Let the detail renderer apply the initial color and select its cover first.
  queueMicrotask(fillQueue);
  return {updateStatus, select, hide, allLoaded};
}
