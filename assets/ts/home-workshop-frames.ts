const device = window as Window & {
  __isMobileUI?: () => boolean;
  __isMobileDevice?: () => boolean;
};

export async function loadWorkshopFrames(link: HTMLElement): Promise<void> {
  if (link.dataset.swimState || device.__isMobileUI?.() || device.__isMobileDevice?.() ||
      !matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const cover = link.querySelector<HTMLImageElement>('.home-workshop-cover');
  const frames = link.querySelectorAll<HTMLImageElement>('.home-workshop-frames img[data-frame-src]');
  const loading = link.querySelector<HTMLElement>('.home-workshop-loading');
  const progress = loading?.querySelector('progress');
  const count = loading?.querySelector('.home-workshop-loading-count');
  if (!cover || !frames.length || !loading || !progress || !count) return;

  const images = [cover, ...frames];
  let decoded = 0;
  const updateProgress = () => {
    progress.value = decoded;
    count.textContent = `${decoded}/${images.length}`;
  };

  link.dataset.swimState = 'loading';
  cover.loading = 'eager';
  updateProgress();
  loading.hidden = false;
  await Promise.allSettled(images.map(async image => {
    if (image.dataset.frameSrc) image.src = image.dataset.frameSrc;
    await image.decode();
    decoded++;
    updateProgress();
  }));

  loading.hidden = true;
  if (decoded === images.length) link.dataset.swimState = 'ready';
  else delete link.dataset.swimState;
}
