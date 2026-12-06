// Build with baseURL http://127.0.0.1:48216/ before running this focused browser check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {test, before, after} = require('node:test');
const {chromium, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(process.env.HUGO_BUILD_DIR || '.local/workshop-full-preload/site');
const base = 'http://127.0.0.1:48216';
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'workshop/catalog.json')));
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.mp4':'video/mp4','.webm':'video/webm','.m4a':'audio/mp4','.mp3':'audio/mpeg','.glb':'model/gltf-binary','.woff2':'font/woff2'};
let server, browser;
before(async () => {
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, base).pathname);
    let file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) && file !== root) {res.writeHead(403).end();return;}
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {res.writeHead(404).end();return;}
    const size = fs.statSync(file).size;
    const headers = {'Content-Type':mime[path.extname(file)] || 'application/octet-stream','Cache-Control':'public, max-age=3600','Accept-Ranges':'bytes'};
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]), end = Math.min(Number(range[2] || size - 1), size - 1);
      res.writeHead(206, {...headers,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${size}`});
      fs.createReadStream(file,{start,end}).pipe(res);
    } else {
      res.writeHead(200, {...headers,'Content-Length':size});
      fs.createReadStream(file).pipe(res);
    }
  });
  await new Promise(resolve => server.listen(48216, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome', args:['--enable-unsafe-swiftshader']});
});
after(async () => {await browser?.close(); await new Promise(resolve => server?.close(resolve));});

async function makePage(device) {
  const context = await browser.newContext(devices[device]);
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {if(r.url().startsWith(base)) requests.push(new URL(r.url()).pathname + new URL(r.url()).search);});
  await page.addInitScript(() => {
    if (navigator.connection) Object.defineProperty(navigator.connection,'effectiveType',{get:()=>'3g'});
  });
  return {context,page,errors,requests};
}

for (const device of ['Desktop Chrome','Pixel 7']) {
  test(device + ': all published content warms on 3G and navigation reuses bytes', {timeout:90000}, async () => {
    const {context,page,errors,requests} = await makePage(device);
    try {
      // Production rewrites catalog media and rendered card images to the CDN.
      // Keep those URLs in the page while verifying they share the same resource keys.
      if (device === 'Pixel 7') {
        const cdn = 'https://cdn.yuzexiaoyu.space';
        await page.route('**/workshop/catalog.json', async route => {
          const response = await route.fetch();
          const body = (await response.text()).replaceAll('"/workshop/media/', '"'+cdn+'/workshop/media/');
          await route.fulfill({response, body});
        });
        await page.route('**/prints/**', async route => {
          if (!new URL(route.request().url()).pathname.endsWith('/')) return route.continue();
          const response = await route.fetch();
          const body = (await response.text()).replaceAll(base+'/workshop/media/', cdn+'/workshop/media/');
          await route.fulfill({response, body});
        });
        await page.route(cdn+'/**', route => route.abort('failed'));
      }
      await page.goto(base + '/', {waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => window.__workshopPreloadStatus, null, {timeout:60000});
      const status = await page.evaluate(() => window.__workshopPreloadStatus);
      assert.equal(status.failures, 0, JSON.stringify(status));
      assert.equal(status.complete, true);
      const keys = await page.evaluate(() => [...window.__workshopResources.keys()]);
      for (const entry of catalog.entries.filter(e=>e.status==='published')) {
        for (const image of entry.images) assert.ok(keys.includes(base+image.url), image.url);
        if(entry.model) assert.ok(keys.includes(base+entry.model.url), entry.model.url);
      }
      assert.equal(keys.filter(url=>/scene-loop.*\.(mp4|webm)$/.test(url)).length,1);
      assert.ok(keys.some(url=>url.endsWith('lumiere-aac-v3.m4a')));
      const before = requests.length;
      await page.evaluate(() => window.swup.navigate('/prints/'));
      await page.locator('[data-workshop="catalog"] [data-workshop-item]').first().waitFor();
      await page.locator('[data-catalog-topic]').click();
      await page.waitForFunction(() => document.querySelector('[data-topic-video]')?.readyState>=2);
      assert.match(await page.locator('[data-topic-video]').getAttribute('src'), /^blob:/);
      assert.match(await page.locator('[data-topic-music]').getAttribute('src'), /^blob:/);
      await page.locator('[data-topic-item]').first().click();
      const detail = page.locator(device === 'Desktop Chrome' ? '[data-topic-detail]' : '[data-topic-inline]');
      await detail.locator('[data-stage-image]').waitFor({state:'visible'});
      await page.waitForFunction(() => [...document.querySelectorAll('[data-viewer]')].some(v=>v.src?.startsWith('blob:')));
      await page.waitForFunction(() => [...document.querySelectorAll('[data-viewer]')].some(v=>v.loaded), null, {timeout:15000});
      assert.match(await detail.locator('[data-stage-image]').getAttribute('src'), /^blob:/);
      const videoEntry = catalog.entries.find(e=>e.videos?.length);
      await page.evaluate(id => window.swup.navigate('/prints/detail/?id='+id+'&color=unrecognized&infill=20'), videoEntry.id);
      await page.locator('[data-workshop="detail"] [data-stage-video]').waitFor({state:'visible'});
      await page.waitForFunction(() => document.querySelector('[data-stage-video]')?.readyState>=2);
      assert.match(await page.locator('[data-stage-video]').getAttribute('src'),/^blob:/);
      const extra = requests.slice(before).filter(url=>/^\/prints\/(?:detail\/|expedition-33\/|$)|^\/workshop\/media\//.test(url));
      assert.deepEqual(extra,[], 'navigation fetched warmed content again');
      assert.deepEqual(errors,[]);
      console.log(device, JSON.stringify(status));
    } finally {await context.close();}
  });
}

test('cover completion gates workshop; a click shares a pending media request; other pages wait', {timeout:90000}, async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  let heldCover, heldMedia;
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (!heldCover && /workshop-cover-layered-fish.*\.webp$/.test(url.pathname)) {heldCover=route;return;}
      if (url.pathname === catalog.entries.at(-1).images[0].url) {heldMedia=route;return;}
      return route.continue();
    });
    await page.goto(base+'/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.swupReady);
    await page.waitForTimeout(2100);
    assert.ok(heldCover,'homepage cover was not held');
    assert.equal(requests.includes('/workshop/catalog.json'),false);
    await heldCover.continue();
    await page.waitForFunction(() => window.__workshopResources?.size>10);
    await page.waitForTimeout(300);
    assert.ok(heldMedia,'workshop media was not held');
    assert.deepEqual(requests.filter(url=>/^\/(p\/[^?]+|novel|search)\/(?:\?|$)/.test(url)),[]);
    await page.evaluate(() => window.swup.navigate('/prints/'));
    await page.locator('[data-workshop-item]').first().waitFor();
    assert.equal(requests.filter(url=>url===catalog.entries.at(-1).images[0].url).length,1);
    await heldMedia.continue();
    await page.waitForFunction(() => window.__workshopPreloadStatus?.complete);
    await page.waitForFunction(() => document.querySelector('[data-workshop-item] img')?.naturalWidth>0);
    assert.equal(requests.filter(url=>url===catalog.entries.at(-1).images[0].url).length,1);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

for (const entryPath of ['/', '/prints/']) {
  test(entryPath + ': every catalog card image finishes before detail, topic and media preloads', {timeout:90000}, async () => {
    const {context,page,errors,requests} = await makePage('Desktop Chrome');
    const visible = catalog.entries.filter(entry => entry.status==='published' && !entry.topic_only);
    const covers = new Set(visible.map(entry => entry.images[0].url));
    covers.add('/prints/expedition-33/key-art-cover.webp');
    const heldPath = visible[1].images[0].url;
    const held = [];
    let released = false;
    try {
      // Reveal all cards, including those absent from the static first-card HTML.
      await page.route('**/prints/', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace(/data-catalog-hidden="[^"]*"/, 'data-catalog-hidden=""');
        await route.fulfill({response,body});
      });
      await page.route('**'+heldPath, route => {
        if (released) return route.continue();
        held.push(route);
      });
      await page.goto(base+entryPath, {waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => window.__workshopResources?.size>10);
      await page.waitForTimeout(500);
      assert.ok(held.length, 'an additional catalog cover must load in the first batch');
      for (const cover of covers) assert.ok(requests.includes(cover), 'missing priority cover: '+cover);
      if (entryPath === '/') await page.evaluate(() => window.swup.navigate('/prints/'));
      await page.locator('[data-workshop-item]').first().waitFor();
      await page.locator('[data-catalog-topic]').focus();
      await page.waitForTimeout(300);
      const early = requests.filter(url => /^\/workshop\/media\/|^\/prints\/(?:detail\/|expedition-33\/)/.test(url) && !covers.has(url));
      assert.deepEqual(early, [], 'secondary content started before all catalog covers finished');
      assert.equal(await page.evaluate(() => window.__workshopScope.catalogImagesReady), false);
      if (entryPath === '/') {
        // A deliberate visit still starts its own media while the background queue waits.
        await page.locator('[data-catalog-topic]').click();
        await page.waitForFunction(() => document.querySelector('[data-topic-video]')?.readyState>=2);
        assert.equal(await page.evaluate(() => window.__workshopScope.catalogImagesReady), false);
      }
      released = true;
      await Promise.all(held.map(route => route.continue()));
      await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:60000});
      assert.ok(requests.some(url => url.endsWith('.glb')));
      assert.ok(requests.some(url => url.endsWith('lumiere-aac-v3.m4a')));
      assert.deepEqual(errors, []);
    } finally {await context.close();}
  });
}

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  test(device + ': topic video and audio both finish before other workshop content', {timeout:90000}, async () => {
    const {context,page,errors,requests} = await makePage(device);
    const topicVideo = /\/prints\/expedition-33\/scene-loop.*\.(mp4|webm)$/;
    const topicAudio = '/prints/expedition-33/lumiere-aac-v3.m4a';
    const held = new Map();
    try {
      await page.route('**/*', route => {
        const url = new URL(route.request().url()).pathname;
        if (topicVideo.test(url) || url === topicAudio) {held.set(url, route); return;}
        return route.continue();
      });
      await Promise.all([
        page.waitForRequest(request => topicVideo.test(new URL(request.url()).pathname)),
        page.waitForRequest(request => new URL(request.url()).pathname === topicAudio),
        page.goto(base+'/prints/', {waitUntil:'domcontentloaded'})
      ]);
      await page.locator('[data-workshop-item]').first().waitFor();
      const covers = new Set(await page.locator('[data-catalog-grid] img').evaluateAll(images =>
        images.map(image => new URL(image.getAttribute('data-resource-src') || image.src).pathname)));
      const otherRequests = () => requests.filter(url =>
        (/^\/workshop\/media\//.test(url) && !covers.has(url)) ||
        url.startsWith('/prints/detail/') || /expedition-imprint|\/lib\/model-viewer\//.test(url) ||
        /scene-loop.*poster\.webp$/.test(url));
      await page.locator('[data-workshop-item]').first().focus();
      await page.locator('[data-catalog-topic]').focus();
      await page.waitForTimeout(250);
      assert.deepEqual(otherRequests(), [], 'other content competed with topic media');
      assert.equal(held.size, 2, 'only one selected video and one audio should download');
      const videoPath = [...held.keys()].find(url => topicVideo.test(url));
      const first = device === 'Desktop Chrome' ? videoPath : topicAudio;
      const last = first === topicAudio ? videoPath : topicAudio;
      await held.get(first).continue();
      await page.waitForFunction(url => !!window.__workshopResources.get(url)?.url, base+first);
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => window.__workshopScope.topicMediaReady), false);
      assert.deepEqual(otherRequests(), [], 'one finished track released the next phase too early');
      await held.get(last).continue();
      await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:60000});
      assert.ok(requests.some(url => url.endsWith('.glb')));
      await page.locator('[data-catalog-topic]').click();
      await page.waitForFunction(() => document.querySelector('[data-topic-video]')?.readyState>=2);
      assert.match(await page.locator('[data-topic-video]').getAttribute('src'), /^blob:/);
      assert.match(await page.locator('[data-topic-music]').getAttribute('src'), /^blob:/);
      assert.equal(requests.filter(url => url === videoPath).length, 1);
      assert.equal(requests.filter(url => url === topicAudio).length, 1);
      assert.deepEqual(errors, []);
    } finally {await context.close();}
  });
}

test('hidden and offline postpone work; resume retries a failed resource and releases blog work', {timeout:90000}, async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  let failures = 0;
  const failedPath = catalog.entries[0].images[1].url;
  try {
    await page.addInitScript(() => {
      window.__preloadHidden = true;
      window.__preloadOffline = true;
      Object.defineProperty(document,'hidden',{get:()=>window.__preloadHidden});
      Object.defineProperty(navigator,'onLine',{get:()=>!window.__preloadOffline});
    });
    await page.route('**'+failedPath, route => {
      if (!failures++) return route.fulfill({status:503,contentType:'text/plain',body:'temporary'});
      return route.continue();
    });
    await page.goto(base+'/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.swupReady);
    assert.equal(requests.includes('/workshop/catalog.json'),false);
    await page.evaluate(()=>{window.__preloadHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForTimeout(150);
    assert.equal(requests.includes('/workshop/catalog.json'),false);
    await page.evaluate(()=>{window.__preloadOffline=false;window.dispatchEvent(new Event('online'));});
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete,null,{timeout:60000});
    assert.equal(failures,2);
    await page.waitForFunction(()=>window.swup.cache.has('/novel/'));
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

test('direct workshop entry remains usable and a failed preferred codec warms its fallback', {timeout:90000}, async () => {
  const {context,page,errors} = await makePage('Desktop Chrome');
  const entry = catalog.entries.find(e=>e.videos?.[0]?.av1?.url);
  try {
    await page.route('**'+entry.videos[0].av1.url, route => route.fulfill({status:503,body:'codec unavailable'}));
    await page.goto(base+'/prints/',{waitUntil:'domcontentloaded'});
    await page.locator('[data-workshop-item]').first().waitFor();
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete,null,{timeout:60000});
    await page.evaluate(id=>window.swup.navigate('/prints/detail/?id='+id),entry.id);
    await page.waitForFunction(()=>document.querySelector('[data-stage-video]')?.readyState>=2);
    assert.match(await page.locator('[data-stage-video]').getAttribute('src'),/^blob:/);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
