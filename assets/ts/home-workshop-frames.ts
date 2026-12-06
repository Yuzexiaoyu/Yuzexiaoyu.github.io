import { canPreload } from './preload-policy';

const device = window as Window & {
  __isMobileUI?: () => boolean;
  __isMobileDevice?: () => boolean;
  __workshopPreloadStatus?: {complete: boolean};
  __workshopScope?: {blogSignal: AbortSignal};
};

export async function loadWorkshopFrames(link: HTMLElement): Promise<void> {
  // Decorative frames must never compete with the workshop, including on hover.
  if (!device.__workshopPreloadStatus?.complete || !canPreload() ||
      device.__workshopScope?.blogSignal.aborted || !link.isConnected) return;
  if (link.dataset.swimState || device.__isMobileUI?.() || device.__isMobileDevice?.() ||
      !matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const cover = link.querySelector<HTMLImageElement>('.home-workshop-cover');
  const frames = link.querySelectorAll<HTMLImageElement>('.home-workshop-frames img[data-frame-src]');
  if (!cover || !frames.length) return;

  link.dataset.swimState = 'loading';
  cover.loading = 'eager';
  const decoded = await Promise.allSettled([cover, ...frames].map(async image => {
    if (image.dataset.frameSrc) {
      image.fetchPriority = 'low';
      image.src = image.dataset.frameSrc;
    }
    return image.decode();
  }));

  if (decoded.every(result => result.status === 'fulfilled')) link.dataset.swimState = 'ready';
  else delete link.dataset.swimState;
}
