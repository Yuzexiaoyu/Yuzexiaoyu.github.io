// Build with baseURL http://127.0.0.1:48216/ before running this focused browser check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {test, before, after} = require('node:test');
const {chromium, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(process.env.HUGO_BUILD_DIR || '.local/workshop-full-preload/site');
const base = 'http://127.0.0.1:48216';
const cdn = 'https://cdn.yuzexiaoyu.space';
const topicBackground = /^\/prints\/expedition-33\/Dusk33-4K-Autoplay(?:\.[a-f\d]+)?\.html$/i;
const topicAudio = '/prints/expedition-33/lumiere-aac-v3.m4a';
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'workshop/catalog.json')));
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.mp4':'video/mp4','.webm':'video/webm','.m4a':'audio/mp4','.mp3':'audio/mpeg','.glb':'model/gltf-binary','.woff2':'font/woff2'};
let server, browser;
let streamBarrier;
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
    const barrier = streamBarrier;
    if (barrier && pathname === topicAudio) {
      const start = range ? Number(range[1]) : 0;
      const end = Math.min(range ? Number(range[2] || size-1) : size-1, size-1);
      res.writeHead(range ? 206 : 200, {...headers,'Content-Length':end-start+1,
        ...(range ? {'Content-Range':`bytes ${start}-${end}/${size}`} : {})});
      const cut = Math.min(end+1, Math.floor(size*.45));
      const finish = async () => {
        await barrier.promise;
        if (res.destroyed) return;
        if (cut <= end) fs.createReadStream(file,{start:Math.max(start,cut),end}).pipe(res);
        else res.end();
      };
      if (start < cut) fs.createReadStream(file,{start,end:cut-1}).on('end',finish).pipe(res,{end:false});
      else void finish();
      return;
    }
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
  const errors = [], requests = [], cdnRequests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {if(r.url().startsWith(base)) requests.push(new URL(r.url()).pathname + new URL(r.url()).search);});
  page.on('request', r => {if(r.url().startsWith(cdn+'/')) cdnRequests.push(r.url());});
  await page.addInitScript(() => {
    if (navigator.connection) Object.defineProperty(navigator.connection,'effectiveType',{get:()=>'3g'});
  });
  return {context,page,errors,requests,cdnRequests};
}

function backgroundPath(requests) {
  const backgrounds = requests.filter(url => topicBackground.test(url));
  assert.equal(backgrounds.length, 1, 'the topic must share one background HTML request');
  assert.deepEqual(requests.filter(url => url.startsWith('/prints/expedition-33/scene-loop')), []);
  assert.deepEqual(requests.filter(url => url.includes('/dusk33-still.')), []);
  return backgrounds[0];
}

async function checkBackground(page, requests) {
  const frame = 'iframe[data-topic-background]';
  await page.frameLocator(frame).locator('#dusk.ready:is([data-renderer="webgl2"],[data-renderer="canvas"])').waitFor();
  const url = base + backgroundPath(requests);
  const cached = await page.evaluate(key => window.__workshopResources.get(key)?.url, url);
  assert.match(cached, /^blob:/);
  assert.equal(await page.locator(frame).getAttribute('src'), cached, 'background did not use the cached HTML');
}

for (const device of ['Desktop Chrome','Pixel 7']) {
  test(device + ': all published content warms on 3G and navigation reuses bytes', {timeout:90000}, async () => {
    const {context,page,errors,requests,cdnRequests} = await makePage(device);
    try {
      // Production rewrites catalog media and rendered card images to the CDN.
      // Fulfill the real CDN requests locally; navigation must reuse those bytes.
      if (device === 'Pixel 7') {
        await page.route('**/workshop/catalog.json', async route => {
          const response = await route.fetch();
          const body = (await response.text()).replaceAll('"/workshop/media/', '"'+cdn+'/workshop/media/');
          await route.fulfill({response, body});
        });
        await page.route(base+'/**', async route => {
          if (!new URL(route.request().url()).pathname.endsWith('/')) return route.fallback();
          const response = await route.fetch();
          const body = (await response.text()).replaceAll(base+'/workshop/media/', cdn+'/workshop/media/');
          await route.fulfill({response, body});
        });
        await page.route(cdn+'/**', async route => {
          const url = new URL(route.request().url());
          const response = await route.fetch({url:base+url.pathname+url.search});
          await route.fulfill({response, headers:{...response.headers(),
            'access-control-allow-origin':base,
            'access-control-expose-headers':'Content-Length,Content-Range,Accept-Ranges'}});
        });
      }
      await page.goto(base + '/', {waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => window.__workshopPreloadStatus, null, {timeout:60000});
      const status = await page.evaluate(() => window.__workshopPreloadStatus);
      assert.equal(status.failures, 0, JSON.stringify(status));
      assert.equal(status.complete, true);
      assert.equal(requests.filter(url=>/workshop-cover-layered-fish.*\.webp$/.test(url)).length,1,
        'first fish cover preload and displayed image must share one request');
      if (device === 'Pixel 7') assert.deepEqual(requests.filter(url=>/workshop-fish-pose-[2-5].*\.webp$/.test(url)),[]);
      const keys = await page.evaluate(() => [...window.__workshopResources.keys()]);
      const mediaOrigin = device === 'Pixel 7' ? cdn : base;
      for (const entry of catalog.entries.filter(e=>e.status==='published')) {
        for (const image of entry.images) assert.ok(keys.includes(mediaOrigin+image.url), image.url);
        if(entry.model) assert.ok(keys.includes(mediaOrigin+entry.model.url), entry.model.url);
      }
      if (device === 'Pixel 7') {
        assert.ok(cdnRequests.some(url=>url.includes('/workshop/media/')), 'preloads bypassed the CDN');
        assert.deepEqual(requests.filter(url=>url.startsWith('/workshop/media/')), [], 'media fetched from main origin');
        const aliases = await page.evaluate(({path,base,cdn}) => {
          const template = document.createElement('template');
          template.innerHTML = [path,base+path,cdn+path].map(src=>`<img src="${src}">`).join('');
          const root = template.content;
          window.__reuseWorkshopResources(root);
          return [...root.children].map(img=>img.getAttribute('src'));
        }, {path:catalog.entries[0].images[0].url,base,cdn});
        assert.ok(aliases.every(url=>url.startsWith('blob:')));
        assert.equal(new Set(aliases).size,1, 'relative, main-site and CDN forms did not share bytes');
      }
      const streams = await page.evaluate(() => [...window.__workshopStreams.keys()]);
      assert.equal(status.streaming, 1);
      assert.deepEqual(streams, [base + topicAudio]);
      assert.ok(keys.includes(base + backgroundPath(requests)));
      const before = requests.length;
      const cdnBefore = cdnRequests.length;
      await page.evaluate(() => window.swup.navigate('/prints/'));
      await page.locator('[data-workshop="catalog"] [data-workshop-item]').first().waitFor();
      await page.locator('[data-catalog-topic]').click();
      await checkBackground(page, requests);
      assert.ok(await page.evaluate(() => {
        const media = document.querySelector('[data-topic-music]');
        return window.__workshopStreams.get(media.src) === media;
      }));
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
      assert.equal(cdnRequests.length, cdnBefore, 'navigation fetched CDN media again');
      if (device === 'Pixel 7') assert.deepEqual(requests.filter(url=>url.startsWith('/workshop/media/')), []);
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

test('home loads one fish cover; four hover frames wait for the entire workshop even on hover', {timeout:90000}, async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  const held = [];
  const frameRequests = () => requests.filter(url=>/workshop-fish-pose-[2-5].*\.webp$/.test(url));
  let released = false;
  try {
    // A final-phase model holds the workshop open after all catalog images finish.
    const model = catalog.entries.find(entry=>entry.model).model.url;
    await page.route('**'+model, route => {
      if (released) return route.continue();
      held.push(route);
    });
    await page.goto(base+'/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.__workshopScope.topicMediaStarted);
    await page.locator('.home-workshop-link').filter({visible:true}).hover();
    await page.waitForTimeout(400);
    assert.ok(held.length, 'a remaining workshop resource must still be loading');
    assert.equal(requests.filter(url=>/workshop-cover-layered-fish.*\.webp$/.test(url)).length,1);
    assert.deepEqual(frameRequests(),[], 'decorative fish frames competed with workshop preloads');
    released = true;
    await Promise.all(held.map(route=>route.continue()));
    await page.waitForFunction(() => window.__workshopPreloadStatus?.complete);
    await page.waitForFunction(() => document.querySelector('.home-workshop-link[data-swim-state="ready"]'));
    assert.equal(new Set(frameRequests()).size,4, 'four remaining fish frames did not load');
    assert.equal(frameRequests().length,4, 'a fish frame loaded more than once');
    const qr = await page.evaluate(url => window.__workshopResources.get(new URL(url,document.baseURI).href)?.url,
      catalog.settings.qq_image.url);
    assert.ok(catalog.settings.qq_image.url.endsWith('.webp'));
    assert.match(qr,/^blob:/, 'compressed contact QR was not preloaded');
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
        await checkBackground(page, requests);
        assert.equal(await page.evaluate(() => window.__workshopScope.catalogImagesReady), false);
      }
      released = true;
      await Promise.all(held.map(route => route.continue()));
      await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:60000});
      backgroundPath(requests);
      assert.ok(requests.some(url => url.endsWith('.glb')));
      assert.ok(requests.some(url => url.endsWith('lumiere-aac-v3.m4a')));
      assert.deepEqual(errors, []);
    } finally {await context.close();}
  });
}

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  test(device + ': background and music start, topic covers finish, then details and remaining content load before music EOF', {timeout:90000}, async () => {
    const {context,page,errors,requests} = await makePage(device);
    const topicCovers = catalog.entries.filter(entry => entry.status === 'published' && entry.topic)
      .map(entry => entry.images[0]?.url).filter(Boolean);
    const heldPath = catalog.entries.find(entry => entry.status === 'published' && entry.topic_only).images[0].url;
    const held = [];
    let coversReleased = false;
    let releaseBackground;
    const holdBackground = new Promise(resolve => { releaseBackground = resolve; });
    let release;
    streamBarrier = {promise:new Promise(resolve => {release=resolve;})};
    try {
      await page.route(url => topicBackground.test(url.pathname), async route => {
        await holdBackground;
        await route.continue();
      });
      await page.route('**'+heldPath, route => {
        if (coversReleased) return route.continue();
        held.push(route);
      });
      await Promise.all([
        page.waitForRequest(request => topicBackground.test(new URL(request.url()).pathname)),
        page.waitForRequest(request => new URL(request.url()).pathname === topicAudio),
        page.goto(base+'/prints/', {waitUntil:'domcontentloaded'})
      ]);
      await page.waitForFunction(() => window.__workshopScope.topicMediaStarted);
      await page.waitForFunction(url => [...window.__workshopResources.keys()].some(key => key.endsWith(url)), heldPath);
      await page.locator('[data-workshop-item]').first().focus();
      // Neither automatic queueing nor focus-triggered prefetch may pass a held topic cover.
      await page.waitForTimeout(300);
      assert.ok(held.length, 'topic item cover was not requested');
      assert.equal(await page.evaluate(() => window.__workshopScope.topicCoversReady), false);
      assert.equal(await page.evaluate(() => window.__workshopScope.allows('/prints/detail/?id=example')), false);
      assert.deepEqual(requests.filter(url => url.startsWith('/prints/detail/')), [], 'details raced topic covers');
      const secondaryImages = new Set(catalog.entries.flatMap(entry => entry.images.slice(1).map(image => image.url)));
      assert.deepEqual(requests.filter(url => secondaryImages.has(url) || url.endsWith('.glb')), [], 'remaining assets raced topic covers');
      // Downloads for the HTML background and the music must not hold the detail queue.
      const detailStarted = page.waitForRequest(request => new URL(request.url()).pathname.startsWith('/prints/detail/'));
      coversReleased = true;
      await Promise.all(held.map(route => route.continue()));
      await detailStarted;
      releaseBackground();
      await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:15000});
      assert.equal(await page.evaluate(() => window.__workshopScope.topicCoversReady), true);
      for (const cover of topicCovers) {
        assert.equal(requests.filter(url => url === cover).length, 1, 'topic cover fetched again in the remaining queue');
      }
      const background = backgroundPath(requests);
      const firstDetail = requests.findIndex(url => url.startsWith('/prints/detail/'));
      assert.ok(requests.indexOf(background) < requests.indexOf(heldPath));
      assert.ok(firstDetail > requests.indexOf(background));
      assert.ok(firstDetail > requests.indexOf(topicAudio));
      assert.ok(requests.some(url => url.endsWith('.glb')));
      await page.evaluate(url => {
        window.__preheatedMusic = window.__workshopStreams.get(url);
        window.__streamReloads = 0;
        window.__preheatedMusic.addEventListener('loadstart', () => window.__streamReloads++);
      }, base + topicAudio);
      await page.locator('[data-catalog-topic]').click();
      await checkBackground(page, requests);
      await page.waitForFunction(() => {
        const music = document.querySelector('[data-topic-music]');
        return music?.currentTime > .1 && !music.paused && window.__preheatedMusic === music;
      }, null, {timeout:10000});
      // Music is already playing with more than half its bytes withheld.
      release();
      streamBarrier = undefined;
      await page.evaluate(() => window.swup.navigate('/prints/'));
      await page.locator('[data-catalog-topic]').waitFor();
      await page.locator('[data-catalog-topic]').click();
      await checkBackground(page, requests);
      assert.ok(await page.evaluate(() => window.__preheatedMusic === document.querySelector('[data-topic-music]')));
      assert.equal(await page.evaluate(() => window.__streamReloads), 0, 'navigation restarted a preheated stream');
      assert.deepEqual(errors, []);
    } finally {releaseBackground();release();streamBarrier=undefined;await context.close();}
  });
}

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  test(device + ': topic covers become visible when pending shared downloads finish after navigation', {timeout:30000}, async () => {
    const {context,page,errors,requests} = await makePage(device);
    const topicCovers = catalog.entries.filter(entry => entry.status === 'published' && entry.topic)
      .map(entry => entry.images[0]?.url).filter(Boolean);
    const held = [];
    let released = false;
    try {
      await page.route('**/*', route => {
        if (!released && topicCovers.includes(new URL(route.request().url()).pathname)) {
          held.push(route);
          return;
        }
        return route.continue();
      });
      await page.goto(base+'/prints/', {waitUntil:'domcontentloaded'});
      await page.waitForFunction(() => window.__workshopScope.topicMediaStarted);
      await page.locator('[data-catalog-topic]').click();
      await page.locator('[data-topic-item][data-no-swup]').first().waitFor();
      // Finish the page reveal while the shared covers are still downloading.
      // Late load events must reveal their images without another navigation.
      await page.waitForFunction(() => !window.WorkshopIntro.active());
      const before = await page.locator('[data-topic-item] .wk-card-image > img').evaluateAll(images => images.map(img => ({
        src:img.getAttribute('src'),complete:img.complete,width:img.naturalWidth,pending:img.dataset.workshopCoverPending,
        unavailable:img.dataset.topicCover,opacity:getComputedStyle(img).opacity
      })));
      assert.ok(held.length, 'topic covers must still be downloading on entry');
      assert.ok(before.length, 'topic must contain item covers');
      for (const image of before) {
        assert.equal(image.src,null,'pending shared cover must not have a source yet');
        assert.equal(image.complete,true,'an image without a source reports complete');
        assert.equal(image.width,0,'pending shared cover must not be decoded yet');
        assert.equal(image.unavailable,undefined,'pending shared cover was mistaken for a failed image');
        assert.equal(image.pending,'true','pending shared cover must wait for its load event');
      }
      released = true;
      await Promise.all(held.map(route => route.continue()));
      await page.waitForFunction(() => [...document.querySelectorAll('[data-topic-item] .wk-card-image > img')]
        .every(img => img.complete && img.naturalWidth > 0));
      await page.waitForFunction(() => !window.WorkshopIntro.active());
      const after = await page.locator('[data-topic-item] .wk-card-image > img').evaluateAll(images => images.map(img => ({
        src:img.getAttribute('src'),width:img.naturalWidth,pending:img.dataset.workshopCoverPending,
        unavailable:img.dataset.topicCover,opacity:getComputedStyle(img).opacity
      })));
      console.log(JSON.stringify({device,case:'pending-topic-covers',before,after}));
      if (process.env.WORKSHOP_SCREENSHOTS) {
        fs.mkdirSync(process.env.WORKSHOP_SCREENSHOTS,{recursive:true});
        await page.screenshot({path:path.join(process.env.WORKSHOP_SCREENSHOTS,device.replaceAll(' ','-')+'-topic-covers.png'),fullPage:true});
      }
      for (const image of after) {
        assert.equal(image.unavailable,undefined,'decoded image retained the unavailable flag');
        assert.equal(image.pending,undefined,'decoded image retained the pending flag');
        assert.equal(Number(image.opacity),1,'downloaded topic cover stayed transparent');
      }
      for (const cover of topicCovers) assert.equal(requests.filter(url => url === cover).length,1,'navigation duplicated a shared cover request');
      assert.deepEqual(errors,[]);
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
