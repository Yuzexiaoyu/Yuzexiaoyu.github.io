(() => {
  const detailPath = '/prints/detail/';
  // This deferred script runs before DOMContentLoaded mounts the selected item.
  // Keep a pristine copy on direct entry, never a rendered gallery or cart.
  let initialDetail = location.pathname === detailPath && document.querySelector('[data-workshop="detail"]')
    ? '<!doctype html>' + document.documentElement.outerHTML : null;

  // Swup's link preloads use absolute hrefs. Navigation looks up pathname + search.
  function requestKey(href) {
    const url = new URL(href, document.baseURI);
    if (url.origin === location.origin && url.protocol === location.protocol) {
      if (url.pathname === detailPath) return detailPath;
      return url.pathname + url.search;
    }
    return href;
  }

  // Swup treats a different response URL as a redirect. Only the HTML is shared.
  function detailPage(page, href) {
    if (!page || requestKey(page.url) !== detailPath) return page;
    const url = new URL(href, document.baseURI);
    return {...page, url: url.pathname + url.search};
  }

  class PendingPages extends Map {
    has(href) { return super.has(requestKey(href)); }
    get(href) {
      const key = requestKey(href);
      const pending = super.get(key);
      return pending && key === detailPath ? pending.then(page => detailPage(page, href)) : pending;
    }
    set(href, request) { return super.set(requestKey(href), request); }
    delete(href) { return super.delete(requestKey(href)); }

    shareDetail(request) {
      // Preloads may consume the navigation, but only the visit handles its errors.
      const shared = Promise.resolve(request).catch(() => undefined).finally(() => {
        if (super.get(detailPath) === shared) super.delete(detailPath);
      });
      super.set(detailPath, shared);
    }
  }

  window.SwupPreloadPlugin = class extends window.SwupPreloadPlugin {
    constructor(options) {
      super(options);
      this.preloadPromises = new PendingPages();
      this.onPageLoad = async (visit, args, load) => {
        const href = visit.to.url;
        const pending = this.preloadPromises.get(href);
        if (pending) {
          const page = await pending;
          if (page) return page;
          // The plugin clears the failed preload as it resolves. A concurrent
          // click or the queue may already have registered its replacement.
          const retry = this.preloadPromises.get(href);
          if (retry) return (await retry) ?? load(visit, args);
        }
        const request = load(visit, args);
        if (requestKey(href) === detailPath && !args.cache) this.preloadPromises.shareDetail(request);
        return request;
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
      // Cache.resolve is local to the page store. Swup.resolveUrl must still
      // distinguish visits and history entries for every product and selection.
      const cache = this.swup.cache;
      const {resolve, get} = cache;
      cache.resolve = href => requestKey(href) === detailPath ? detailPath : resolve.call(cache, href);
      cache.get = href => detailPage(get.call(cache, href), href);
      this.handlersToUnregister.push(() => { cache.resolve = resolve; cache.get = get; });
      if (initialDetail) {
        cache.set(detailPath, {html: initialDetail});
        initialDetail = null;
      }
      // Swup 4.8 caches response bodies for some HTTP errors, including 503.
      this.replace('fetch:request', async (visit, args, send) => {
        const scope = window.__workshopScope;
        if (visit !== this.swup.visit && !scope.isWorkshop(args.url)) {
          // Keep navigation independent. Only speculative blog HTML is cancellable here.
          const blog = scope.blogSignal;
          args.options.signal = AbortSignal.any ? AbortSignal.any([args.options.signal, blog]) : blog;
        }
        const response = await send(visit, args);
        if (!response.ok && (requestKey(args.url) === detailPath ||
            (visit !== this.swup.visit && this.preloadPromises.has(args.url)))) {
          throw new Error(`Page preload failed (HTTP ${response.status})`);
        }
        return response;
      });
      super.mount();
    }
  };
})();
