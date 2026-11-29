(() => {
  // Swup's link preloads use absolute hrefs. Navigation looks up pathname + search.
  function requestKey(href) {
    const url = new URL(href, document.baseURI);
    if (url.origin === location.origin && url.protocol === location.protocol) {
      return url.pathname + url.search;
    }
    return href;
  }

  class PendingPages extends Map {
    has(href) { return super.has(requestKey(href)); }
    get(href) { return super.get(requestKey(href)); }
    set(href, request) { return super.set(requestKey(href), request); }
    delete(href) { return super.delete(requestKey(href)); }
  }

  window.SwupPreloadPlugin = class extends window.SwupPreloadPlugin {
    constructor(options) {
      super(options);
      this.preloadPromises = new PendingPages();
      this.onPageLoad = (visit, args, load) => {
        const pending = this.preloadPromises.get(visit.to.url);
        if (!pending) return load(visit, args);
        // The vendor resolves a failed preload with no page. Retry the actual navigation.
        return pending.then(page => page ?? load(visit, args));
      };
    }

    mount() {
      // Swup 4.8 caches response bodies for some HTTP errors, including 503.
      this.replace('fetch:request', async (visit, args, send) => {
        const response = await send(visit, args);
        if (!response.ok && visit !== this.swup.visit && this.preloadPromises.has(args.url)) {
          throw new Error(`Page preload failed (HTTP ${response.status})`);
        }
        return response;
      });
      super.mount();
    }
  };
})();
