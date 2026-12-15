// Run against a Hugo build served at its configured base URL.
const assert = require('node:assert/strict');
const {after, before, test} = require('node:test');
const {chromium, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.SITE_URL || 'http://127.0.0.1:1313';
let browser;
before(async () => { browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'}); });
after(async () => { await browser?.close(); });

async function newPage(device) {
  const page = await browser.newPage(devices[device]);
  await page.addInitScript(() => Object.defineProperty(navigator.connection, 'effectiveType', {value:'4g'}));
  return page;
}

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  test(device + ' only warms workshop links on direct entry and restores the blog on exit', async () => {
    const page = await newPage(device);
    const requests = [], errors = [];
    page.on('request', r => requests.push(new URL(r.url()).pathname));
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(base + '/prints/');
      const detail = page.locator('[data-workshop-item]').first();
      const href = await detail.getAttribute('href');
      await page.waitForFunction(url => window.swup?.cache.has(url), href);
      await page.evaluate(async () => {
        const back = document.querySelector('.wk-catalog-home');
        for (const type of ['mouseenter','focus','touchstart']) back.dispatchEvent(new Event(type));
        await window.swup.preload(['/novel/', '/search/']);
      });
      assert.deepEqual(requests.filter(p => /^\/(?:$|p\/|music\/|novel\/|search\/|lib\/aplayer\/|ts\/(?:search|music-uploads))/.test(p)), []);
      await detail.click();
      await page.locator('[data-workshop="detail"] h1').waitFor();
      await page.goBack();
      await page.locator('[data-workshop="catalog"]').waitFor();
      await page.evaluate(() => document.querySelector('.wk-catalog-home').click());
      await page.waitForFunction(() => !window.__workshopScope.blogSignal.aborted && window.swup.cache.has('/novel/'));
      if (device === 'Desktop Chrome') await page.waitForFunction(() => window.aplayerInstance?.audio);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });

  test(device + ' cancels in-flight blog preloads and drops queued links on workshop entry', async () => {
    const page = await newPage(device);
    const pending = [], errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.route('**/p/**?scope-check=*', route => { pending.push(route); });
      await page.goto(base + '/');
      await page.waitForFunction(() => window.swup?.cache.has('/prints/') && (window.__isMobileUI()
        ? performance.getEntriesByType('resource').some(r => r.name.includes('/novel/covers/'))
        : window.__warmVideoEl?.currentSrc));
      const dispatched = page.waitForRequest(r => r.url().endsWith('scope-check=3'));
      await page.evaluate(() => {
        window.shelfVideo = window.__warmVideoEl;
        const path = document.querySelector('a[href*="/p/"]').pathname;
        window.oldPreloads = window.swup.preload(Array.from({length:7}, (_, i) => path + '?scope-check=' + i));
      });
      await page.waitForFunction(() => window.swup.findPlugin('SwupPreloadPlugin').preloadPromises.size >= 7);
      await dispatched;
      await page.evaluate(() => window.swup.navigate('/prints/'));
      await page.locator('[data-workshop-item]').first().waitFor();
      await page.evaluate(() => window.oldPreloads);
      assert.equal(pending.length, 4);
      assert.ok(await page.evaluate(() => !window.__warmVideoEl && (window.__isMobileUI()
        ? !window.shelfVideo : !window.shelfVideo.hasAttribute('src'))));
      if (device === 'Desktop Chrome') assert.equal(await page.evaluate(() => window.aplayerInstance.audio.hasAttribute('src')), false);
      assert.deepEqual(errors, []);
    } finally {
      for (const route of pending) await route.abort().catch(() => {});
      await page.close();
    }
  });
}
