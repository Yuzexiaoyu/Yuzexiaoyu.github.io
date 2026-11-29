import {canPreload, cancelPreloadOnPause} from './preload-policy';
import type {Asset} from './workshop-shared';

const MAX_PRELOAD_PHOTO_BYTES = 1024 * 1024;

export function bindGalleryPhotos(stage: HTMLImageElement, status: HTMLElement, photos: Asset[],
                                  signal: AbortSignal, visible: (index: number) => boolean) {
  const loaded = new Map<string, HTMLImageElement>();
  const loading = new Map<string, {photo: HTMLImageElement; ready: Promise<void>}>();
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
    photo.fetchPriority = priority;
    photo.decoding = 'async';
    photo.src = url;
    const ready = photo.decode().then(() => {
      if (loading.get(url)?.photo !== photo) return;
      loaded.set(url, photo);
      if (loaded.size > 6) loaded.delete(loaded.keys().next().value!);
    }).finally(() => {
      if (loading.get(url)?.photo === photo) loading.delete(url);
    });
    loading.set(url, {photo, ready});
    return ready;
  }

  function discardRequests(keep?: string, onlySpeculative = false) {
    for (const [url, {photo}] of loading) {
      if (url === keep || (onlySpeculative && photo.fetchPriority !== 'low')) continue;
      loading.delete(url);
      photo.removeAttribute('src');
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
    selectedIndex = -1;
    pending = failed = false;
    discardRequests();
    window.clearTimeout(timer);
    status.hidden = true;
  }

  async function select(index: number) {
    const url = photos[index]?.url;
    if (!url || (selectedIndex === index && pending)) return;
    if (selectedIndex !== index) discardRequests(url);
    selectedIndex = index;
    const current = ++selection;
    const isCurrent = () => current === selection && !signal.aborted;
    pending = failed = false;
    try {
      if (stage.getAttribute('src') === url && stage.complete && !stage.naturalWidth) {
        stage.removeAttribute('src');
      }
      if (stage.getAttribute('src') !== url) {
        if (!loaded.has(url)) {
          pending = true;
          updateStatus();
          await request(url, 'high');
          if (!isCurrent()) return;
        }
        stage.src = url;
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
    if (!isCurrent() || stage.hidden || !canPreload() || !visible(index)) return;
    const next = photos.find((_, candidate) => candidate > index && visible(candidate));
    if (next?.url && next.size <= MAX_PRELOAD_PHOTO_BYTES && !loaded.has(next.url) && !loading.has(next.url)) {
      void request(next.url, 'low').catch(() => {});
    }
  }

  stage.addEventListener('load', updateStatus, {signal});
  stage.addEventListener('error', updateStatus, {signal});
  cancelPreloadOnPause(() => discardRequests(undefined, true), signal);
  signal.addEventListener('abort', () => { hide(); loaded.clear(); }, {once: true});
  return {updateStatus, select, hide};
}
