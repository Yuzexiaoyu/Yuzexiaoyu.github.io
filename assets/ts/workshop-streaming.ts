import {originalResource} from './workshop-resources';

type MediaKind = 'video' | 'audio';
const w = window as any;
const streams: Map<string, HTMLMediaElement> = w.__workshopStreams ??= new Map();

export function setStreamSource(media: HTMLMediaElement, url: string): void {
  const key = originalResource(url);
  for (const [previous, element] of streams) if (element === media) streams.delete(previous);
  streams.set(key, media);
  media.setAttribute('data-resource-src', key);
  media.preload = 'auto';
  if (media.src !== key || media.error) media.src = key;
}

export function getStream(url: string, kind: MediaKind, seed?: HTMLMediaElement): HTMLMediaElement {
  const key = originalResource(url);
  const cached = streams.get(key);
  if (cached && !cached.error && cached.src === key) return cached;
  const media = seed ?? document.createElement(kind);
  if (media instanceof HTMLVideoElement) { media.muted = true; media.playsInline = true; }
  setStreamSource(media, key);
  return media;
}

// Resolve when the browser starts selecting/loading the stream, never at EOF.
export async function startStream(url: string, kind: MediaKind): Promise<void> {
  return waitForStreamStart(getStream(url, kind));
}

export async function waitForStreamStart(media: HTMLMediaElement): Promise<void> {
  if (media.networkState === HTMLMediaElement.NETWORK_LOADING || media.readyState > 0) return;
  await new Promise<void>(resolve => {
    const started = () => {
      media.removeEventListener('loadstart', started);
      media.removeEventListener('error', started);
      resolve();
    };
    media.addEventListener('loadstart', started);
    media.addEventListener('error', started);
  });
}

export function reuseStream<T extends HTMLMediaElement>(placeholder: T, url: string): T {
  const media = getStream(url, placeholder instanceof HTMLVideoElement ? 'video' : 'audio', placeholder) as T;
  if (media !== placeholder) {
    for (const attribute of placeholder.attributes) {
      if (!['src', 'preload', 'data-resource-src', 'data-workshop-src'].includes(attribute.name)) {
        media.setAttribute(attribute.name, attribute.value);
      }
    }
    placeholder.replaceWith(media);
  }
  return media;
}

export function releaseStream(media: HTMLMediaElement): boolean {
  if (![...streams.values()].includes(media)) return false;
  // Keep this element and its buffered bytes for the next Swup visit.
  if (media instanceof HTMLVideoElement) media.autoplay = false;
  media.pause();
  return true;
}
