// The blog and the workshop share a Swup document. A signal belongs to one
// stay outside the workshop, including work still reading a response body.
(() => {
  const isWorkshop = href => {
    const url = new URL(href, location.href);
    return url.origin === location.origin && /^\/prints(?:\/|$)/.test(url.pathname);
  };
  let blog = new AbortController();
  function setPage(href) {
    if (isWorkshop(href)) {
      if (blog.signal.aborted) return;
      blog.abort();
      // During a slow Swup visit the outgoing DOM can remain on screen. Release
      // its unfinished images, embeds and media as soon as the destination is known.
      const outgoing = document.querySelector('.main-container');
      if (!outgoing || outgoing.querySelector('[data-workshop]')) return;
      document.querySelectorAll('link[rel="preload"][as="image"]').forEach(link => link.remove());
      outgoing.querySelectorAll('picture source[srcset]').forEach(source => source.removeAttribute('srcset'));
      outgoing.querySelectorAll('img').forEach(img => {
        if (!img.complete) { img.removeAttribute('srcset'); img.removeAttribute('src'); }
      });
      outgoing.querySelectorAll('video, audio').forEach(media => {
        media.pause();
        media.removeAttribute('src');
        media.querySelectorAll('source').forEach(source => source.remove());
        media.load();
      });
      outgoing.querySelectorAll('iframe').forEach(frame => frame.remove());
    } else if (blog.signal.aborted) blog = new AbortController();
  }
  setPage(location.href);
  window.__workshopScope = {
    isWorkshop, setPage,
    priority: location.pathname === '/',
    catalogImagesReady: false,
    topicMediaStarted: false,
    topicCoversReady: false,
    topicPages: new Set(),
    get blogSignal() { return blog.signal; },
    allows(href) {
      if (isWorkshop(href)) {
        const path = new URL(href, location.href).pathname;
        return this.topicCoversReady || path === '/prints/' || (this.catalogImagesReady && this.topicPages.has(path));
      }
      return !blog.signal.aborted && !this.priority;
    }
  };
})();
