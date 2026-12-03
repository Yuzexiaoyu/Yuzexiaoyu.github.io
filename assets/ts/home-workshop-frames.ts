const device = window as Window & {
  __isMobileUI?: () => boolean;
  __isMobileDevice?: () => boolean;
};

export async function loadWorkshopFrames(link: HTMLElement): Promise<void> {
  if (link.dataset.swimState || device.__isMobileUI?.() || device.__isMobileDevice?.() ||
      !matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const cover = link.querySelector<HTMLImageElement>('.home-workshop-cover');
  const frames = link.querySelectorAll<HTMLImageElement>('.home-workshop-frames img[data-frame-src]');
  if (!cover || !frames.length) return;

  link.dataset.swimState = 'loading';
  cover.loading = 'eager';
  const decoded = await Promise.allSettled([cover, ...frames].map(async image => {
    if (image.dataset.frameSrc) image.src = image.dataset.frameSrc;
    return image.decode();
  }));

  if (decoded.every(result => result.status === 'fulfilled')) link.dataset.swimState = 'ready';
  else delete link.dataset.swimState;
}
