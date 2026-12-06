(() => {
  // Swup's link preloads use absolute hrefs. Navigation looks up pathname + search.
  function requestKey(href) {
    const url = new URL(href, document.baseURI);
    if (url.origin === location.origin && url.protocol === location.protocol) {
      if (url.pathname === '/prints/detail/' && url.searchParams.has('id')) {
        return url.pathname + '?id=' + encodeURIComponent(url.searchParams.get('id'));
      }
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

    shouldPreload(href, options) {
      if (window.__workshopScope.isWorkshop(href)) {
        const url = requestKey(href);
        return window.__workshopScope.allows(href) && !document.hidden && navigator.onLine !== false &&
          !this.swup.cache.has(url) && !this.preloadPromises.has(url) &&
          !this.swup.shouldIgnoreVisit(href, options);
      }
      return window.__workshopScope.allows(href) && super.shouldPreload(href, options);
    }

    performPreload(href) {
      // The vendor queue may have accepted this link before the workshop visit.
      if (!window.__workshopScope.allows(href)) return Promise.resolve();
      return super.performPreload(href);
    }

    mount() {
      // Swup 4.8 caches response bodies for some HTTP errors, including 503.
      this.replace('fetch:request', async (visit, args, send) => {
        const scope = window.__workshopScope;
        if (visit !== this.swup.visit && !scope.isWorkshop(args.url)) {
          // Keep navigation independent. Only speculative blog HTML is cancellable here.
          const blog = scope.blogSignal;
          args.options.signal = AbortSignal.any ? AbortSignal.any([args.options.signal, blog]) : blog;
        }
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
