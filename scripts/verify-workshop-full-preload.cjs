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
const topicBackground = /^\/prints\/expedition-33\/Dusk33-4K-Swell(?:\.[a-f\d]+)?\.html$/i;
const expeditionIntro = /^\/prints\/expedition-33\/PetalFarewell\.[a-f\d]+\.html$/;
const topicPoster = /\/prints\/(?:madoka|expedition-33)\/intro-(?:wide|tall)\b/;
const topicAudio = '/prints/expedition-33/lumiere-aac-v3.m4a';
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'workshop/catalog.json')));
const catalogHTML = fs.readFileSync(path.join(root,'prints/index.html'),'utf8');
const expeditionCover = catalogHTML.match(/\/prints\/expedition-33\/dusk33-cover\.[a-f0-9]+\.avif/)?.[0];
const madokaCover = catalogHTML.match(/\/prints\/madoka\/cover\.[a-f0-9]+\.avif/)?.[0];
assert.ok(expeditionCover, 'missing fingerprinted Expedition cover');
assert.ok(madokaCover, 'missing fingerprinted Madoka cover');
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.avif':'image/avif','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.mp4':'video/mp4','.webm':'video/webm','.m4a':'audio/mp4','.mp3':'audio/mpeg','.glb':'model/gltf-binary','.woff2':'font/woff2'};
let server, browser;
let streamBarrier, videoBarrier, coverOrigin;
before(async () => {
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, base).pathname);
    let file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) && file !== root) {res.writeHead(403).end();return;}
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {res.writeHead(404).end();return;}
    const size = fs.statSync(file).size;
    const headers = {'Content-Type':mime[path.extname(file)] || 'application/octet-stream','Cache-Control':'public, max-age=3600','Accept-Ranges':'bytes'};
    // A cached response would hide a second request from the same origin.
    if (coverOrigin && [expeditionCover,madokaCover].includes(pathname)) headers['Cache-Control'] = 'no-store';
    if (coverOrigin && pathname === '/workshop/catalog.json') {
      const json = fs.readFileSync(file,'utf8').replaceAll('"/workshop/media/', '"'+coverOrigin+'/workshop/media/');
      res.writeHead(200,headers).end(json);
      return;
    }
    if (coverOrigin && pathname.endsWith('/')) {
      const html = fs.readFileSync(file,'utf8').replaceAll(base+'/workshop/media/',coverOrigin+'/workshop/media/')
        .replaceAll(base+expeditionCover,coverOrigin+expeditionCover)
        .replaceAll(base+madokaCover,coverOrigin+madokaCover);
      res.writeHead(200,headers).end(html);
      return;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const barrier = pathname === topicAudio ? streamBarrier : videoBarrier?.path === pathname ? videoBarrier : null;
    if (barrier) {
      const start = range ? Number(range[1]) : 0;
      const end = Math.min(range ? Number(range[2] || size-1) : size-1, size-1);
      res.writeHead(range ? 206 : 200, {...headers,'Content-Length':end-start+1,
        ...(range ? {'Content-Range':`bytes ${start}-${end}/${size}`} : {})});
      const cut = Math.min(end+1, barrier.cut ?? Math.floor(size*.45));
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
  assert.equal((await page.locator(frame).getAttribute('src')).split('#')[0], cached, 'background did not use the cached HTML');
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
        'fish cover preload and displayed image must share one request');
      assert.deepEqual(requests.filter(url=>url.includes('workshop-fish-pose-')),[]);
      assert.equal(await page.locator('.home-workshop-link:visible img').count(),1);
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
      const videoEntry = catalog.entries.find(e=>e.videos?.length);
      const variants = [videoEntry.videos[0].url,videoEntry.videos[0].av1.url].map(path=>mediaOrigin+path);
      const videoSource = streams.find(key=>variants.includes(key));
      assert.ok(videoSource, 'the native product stream was not started');
      assert.ok(variants.every(key=>!keys.includes(key)), 'a video was queued for a full Blob download');
      assert.equal(status.streaming, 2);
      assert.deepEqual(streams, [base + topicAudio,videoSource]);
      assert.equal(requests.filter(url=>url.startsWith('/prints/detail/')).length,1);
      await page.evaluate(url=>window.__firstVideo=window.__workshopStreams.get(url),videoSource);
      assert.ok(keys.every(url => !topicBackground.test(new URL(url).pathname)));
      assert.deepEqual(requests.filter(url => topicBackground.test(url)), [], 'home fetched the topic animation');
      assert.deepEqual(requests.filter(url => expeditionIntro.test(url) || topicPoster.test(url)), []);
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
      assert.match(await detail.locator('[data-stage-image]').getAttribute('src'), /^blob:/);
      // Expedition instantiates its viewer only when the visitor selects 3D.
      await detail.locator('[data-view="model"]').click();
      await page.waitForFunction(() => [...document.querySelectorAll('[data-viewer]')].some(v=>v.src?.startsWith('blob:')));
      await page.waitForFunction(() => [...document.querySelectorAll('[data-viewer]')].some(v=>v.loaded), null, {timeout:15000});
      await page.evaluate(id => window.swup.navigate('/prints/detail/?id='+id+'&color=unrecognized&infill=20'), videoEntry.id);
      await page.locator('[data-workshop="detail"] [data-stage-video]').waitFor({state:'visible'});
      await page.waitForFunction(() => document.querySelector('[data-stage-video]')?.readyState>=2);
      assert.equal(await page.locator('[data-stage-video]').getAttribute('src'),videoSource);
      assert.ok(await page.evaluate(()=>window.__firstVideo===document.querySelector('[data-stage-video]')));
      assert.equal(requests.filter(url=>expeditionIntro.test(url)).length,1);
      assert.deepEqual([...requests,...cdnRequests].filter(url=>topicPoster.test(url)),[]);
      const extra = requests.slice(before).filter(url=>base+url!==videoSource && !topicBackground.test(url) &&
        !expeditionIntro.test(url) && (/^\/prints\/(?:detail\/|expedition-33\/|$)|^\/workshop\/media\//.test(url)));
      assert.deepEqual(extra,[], 'navigation fetched warmed content again');
      assert.deepEqual(cdnRequests.slice(cdnBefore).filter(url=>url!==videoSource), [], 'navigation fetched CDN media again');
      if (device === 'Pixel 7') assert.deepEqual(requests.filter(url=>url.startsWith('/workshop/media/')), []);
      assert.deepEqual(errors,[]);
      console.log(device, JSON.stringify(status));
    } finally {await context.close();}
  });
}

async function checkImageTransfers(verify) {
  // Route interception disables the browser HTTP cache. Count actual requests at a second origin.
  const {context,page,errors} = await makePage('Desktop Chrome');
  const hits = [];
  const edge = http.createServer((req,res) => {
    const url = new URL(req.url,base);
    hits.push([url.pathname,req.headers.origin,req.headers['if-none-match']]);
    const headers = {'Access-Control-Allow-Origin':base,'Vary':'Origin','Cache-Control':'public, max-age=3600',ETag:'"cover"'};
    if (req.headers['if-none-match']) return res.writeHead(304,headers).end();
    for (const [name,value] of Object.entries(headers)) res.setHeader(name,value);
    // Serve the same fixtures and byte ranges on the second origin.
    server.emit('request',req,res);
  });
  await new Promise(resolve=>edge.listen(0,'127.0.0.1',resolve));
  coverOrigin = 'http://127.0.0.1:'+edge.address().port;
  try {
    await verify(page,hits);
    assert.deepEqual(errors,[]);
  } finally {
    coverOrigin=undefined;
    await context.close();
    edge.closeAllConnections();
    await new Promise(resolve=>edge.close(resolve));
  }
}

async function checkTopicCovers(page,hits) {
  const images = await page.locator('[data-workshop-topic-link] img').evaluateAll(images =>
    Promise.all(images.map(async image => {
      await image.decode();
      return {
        url: image.dataset.cover,
        shared: image.currentSrc === window.__workshopResources.get(image.dataset.cover)?.url,
        size: [image.naturalWidth,image.naturalHeight],
        declared: [Number(image.getAttribute('width')),Number(image.getAttribute('height'))]
      };
    })));
  assert.deepEqual(images.map(image => image.url),[coverOrigin+expeditionCover,coverOrigin+madokaCover]);
  for (const image of images) {
    assert.ok(image.shared,image.url);
    assert.deepEqual(image.size,[814,720]);
    assert.deepEqual(image.declared,image.size);
    const path = new URL(image.url).pathname;
    assert.deepEqual(hits.filter(hit => hit[0] === path),[[path,base,undefined]]);
  }
}

test('home queues catalog covers without speculative image loads and reuses them on navigation', async () => {
  await checkImageTransfers(async (page,hits) => {
    await page.goto(base+'/');
    const covers = await page.locator('template[data-workshop-covers]').evaluate(template => {
      // Firefox can request images inside a template before the queue starts.
      if (template.content.querySelector('img[src], [srcset]')) throw new Error('Fetchable cover in home template');
      return [...template.content.querySelectorAll('[data-cover]')].map(item => item.dataset.cover);
    });
    assert.ok(covers.includes(coverOrigin+expeditionCover));
    assert.ok(covers.some(url => url.startsWith(coverOrigin+'/workshop/media/')));
    await page.waitForFunction(() => window.__workshopScope.catalogImagesReady);
    const cached = await page.evaluate(urls => urls.map(url => window.__workshopResources.get(url)?.url), covers);
    for (const src of cached) assert.match(src,/^blob:/);
    await page.evaluate(() => window.swup.navigate('/prints/'));
    await page.locator('[data-workshop-item]').first().waitFor();
    await checkTopicCovers(page,hits);
    const images = await page.locator('[data-catalog-grid] .wk-card-image img').evaluateAll(images => images.map(img => img.src));
    for (const [index,url] of covers.entries()) {
      assert.ok(images.includes(cached[index]),url);
      const path = new URL(url).pathname;
      assert.deepEqual(hits.filter(hit => hit[0] === path), [[path,base,undefined]]);
    }
  });
});

test('direct catalog entry downloads each topic cover once even with no-store', async () => {
  await checkImageTransfers(async (page,hits) => {
    await page.goto(base+'/prints/');
    await page.waitForFunction(()=>window.__workshopScope.catalogImagesReady);
    await checkTopicCovers(page,hits);
    const covers = await page.locator('[data-catalog-entries] .wk-card-image img').evaluateAll(async images =>
      Promise.all(images.map(async image=>{
        await image.decode();
        return {path:new URL(image.src).pathname,cached:window.__workshopResources.get(image.src)?.url};
      })));
    assert.equal(covers.length,1);
    for (const {path,cached} of covers) {
      assert.match(cached,/^blob:/);
      assert.deepEqual(hits.filter(hit=>hit[0]===path),[[path,base,undefined]]);
    }
  });
});

test('direct catalog still displays both topic covers without JavaScript', async () => {
  const page = await browser.newPage({javaScriptEnabled:false});
  try {
    await page.goto(base+'/prints/');
    const covers = page.locator('[data-workshop-topic-link] img:visible');
    assert.deepEqual(await covers.evaluateAll(images => images.map(image => new URL(image.src).pathname)),
      [expeditionCover,madokaCover]);
    for (const image of await covers.all()) await image.evaluate(img => img.decode());
  } finally { await page.close(); }
});

test('direct detail entry shares every gallery image with its poster and the background queue', async () => {
  const entry = catalog.entries.find(item=>item.status==='published' && item.videos?.length && item.kind==='work');
  await checkImageTransfers(async (page,hits) => {
    await page.goto(base+'/prints/detail/?id='+entry.id);
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete);
    const poster = await page.locator('[data-stage-video]').evaluate(video=>video.poster);
    assert.match(poster,/^blob:/);
    assert.equal(poster,await page.locator('[data-stage-image]').evaluate(image=>image.src));
    for (const path of new Set(catalog.entries.filter(e=>e.status==='published').flatMap(e=>e.images.map(img=>img.url)))) {
      assert.deepEqual(hits.filter(hit=>hit[0]===path),[[path,base,undefined]]);
    }
  });
});

for (const codec of ['webm','mp4']) {
  test(codec+': native player starts before EOF and survives navigation', {timeout:30000}, async () => {
    const {context,page,errors} = await makePage(codec==='webm'?'Desktop Chrome':'Pixel 7');
    const asset = catalog.entries.find(entry=>entry.videos?.[0]?.av1).videos[0];
    const path = codec==='webm'?asset.av1.url:asset.url;
    if (codec==='mp4') await page.addInitScript(()=>{
      const canPlay = HTMLMediaElement.prototype.canPlayType;
      HTMLMediaElement.prototype.canPlayType = function(type) {
        return type.includes('av01')?'':canPlay.call(this,type);
      };
    });
    const transfers = [];
    page.on('request',request=>{
      if (new URL(request.url()).pathname===path) transfers.push([request.resourceType(),request.headers().range]);
    });
    let release;
    videoBarrier = {path,cut:512*1024,promise:new Promise(resolve=>{release=resolve;})};
    try {
      await page.goto(base+'/prints/',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(url=>window.__workshopPreloadStatus?.complete && window.__workshopStreams.get(url)?.readyState>=2,base+path);
      await page.evaluate(url=>{window.__firstVideo=window.__workshopStreams.get(url);},base+path);
      await page.locator('[data-workshop-item]').first().click();
      await page.waitForFunction(()=>{
        const video = document.querySelector('[data-stage-video]');
        return video===window.__firstVideo && video.currentTime>.05 && !video.paused && video.buffered.end(0)<video.duration;
      });
      assert.deepEqual(transfers,[['media','bytes=0-']]);
      release();
      await page.evaluate(()=>window.swup.navigate('/prints/'));
      await page.locator('[data-workshop-item]').first().waitFor();
      assert.ok(await page.evaluate(()=>window.__firstVideo.paused));
      await page.locator('[data-workshop-item]').first().click();
      await page.waitForFunction(()=>document.querySelector('[data-stage-video]')===window.__firstVideo && window.__firstVideo.currentTime>.05);
      assert.equal(transfers.filter(([,range])=>range==='bytes=0-').length,1);
      assert.ok(transfers.every(([kind])=>kind==='media'));
      assert.deepEqual(errors,[]);
    } finally {release();videoBarrier=undefined;await context.close();}
  });
}

for (const failFirst of [false,true]) {
  test('a click shares the pending detail shell'+(failFirst?' and retries a failed preload':''), async () => {
    const {context,page,errors,requests} = await makePage('Desktop Chrome');
    let release;
    const held = new Promise(resolve=>{release=resolve;});
    const details = requests.filter.bind(requests,url=>url.startsWith('/prints/detail/'));
    try {
      await page.route(base+'/prints/detail/', async route=>{
        await held;
        if (failFirst) await route.fulfill({status:503,body:'temporary'});
        else await route.continue();
      },{times:1});
      await Promise.all([page.waitForRequest(base+'/prints/detail/'),page.goto(base+'/prints/')]);
      const link = page.locator('[data-workshop-item]').first();
      const href = await link.getAttribute('href');
      const id = new URL(href,base).searchParams.get('id');
      await link.click();
      await page.waitForFunction(()=>window.swup.visit.to.url.startsWith('/prints/detail/'));
      assert.deepEqual(details(),['/prints/detail/']);
      release();
      await page.locator('[data-stage-video]').waitFor();
      assert.equal(new URL(page.url()).searchParams.get('id'),id);
      await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete);
      assert.equal(details().length,failFirst?2:1);
      assert.deepEqual(errors,[]);
    } finally {release();await context.close();}
  });
}

test('a catalog response cannot become the shared detail page', async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  try {
    await page.route(base+'/prints/detail/', route=>route.fulfill({
      status:200,contentType:'text/html',body:'<main data-workshop="catalog"></main>'
    }),{times:1});
    await page.goto(base+'/prints/');
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete);
    await page.locator('[data-workshop-item]').first().click();
    await page.locator('[data-workshop="detail"] [data-stage-video]').waitFor();
    assert.equal(requests.filter(url=>url.startsWith('/prints/detail/')).length,2);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

test('details share the initial shell across IDs, query parameters and history', async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  const first = catalog.entries.find(e=>e.topic && e.kind==='work');
  const other = catalog.entries.find(e=>e.videos?.length);
  const target = '/prints/detail/?id='+first.id+'&from='+first.topic+'&color='+first.colors[0].id+'&infill='+first.fixed_infill;
  try {
    await page.goto(base+target);
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete);
    await page.evaluate(id=>window.swup.navigate('/prints/detail/?id='+id),other.id);
    await page.waitForFunction(name=>document.querySelector('[data-detail-breadcrumb]')?.textContent===name,other.name);
    assert.equal(new URL(page.url()).searchParams.get('id'),other.id);
    await page.goBack();
    await page.waitForFunction(name=>document.querySelector('[data-detail-breadcrumb]')?.textContent===name,first.name);
    assert.equal(page.url(),base+target);
    assert.equal(await page.locator('[data-detail-back]').getAttribute('href'),'/prints/'+first.topic+'/');
    assert.deepEqual(requests.filter(url=>url.startsWith('/prints/detail/')),[target]);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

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

test('home keeps one fixed fish cover before and after workshop preload, including on hover', {timeout:90000}, async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  const held = [];
  const frameRequests = () => requests.filter(url=>url.includes('workshop-fish-pose-'));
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
    const card = page.locator('.home-workshop-link:visible');
    const cover = card.locator('img');
    const src = await cover.evaluate(image=>image.currentSrc);
    assert.match(src,/workshop-cover-layered-fish\..*\.webp$/);
    await card.hover();
    await page.waitForTimeout(400);
    assert.ok(held.length, 'a remaining workshop resource must still be loading');
    assert.equal(requests.filter(url=>/workshop-cover-layered-fish.*\.webp$/.test(url)).length,1);
    assert.deepEqual(frameRequests(),[], 'decorative fish frames competed with workshop preloads');
    released = true;
    await Promise.all(held.map(route=>route.continue()));
    await page.waitForFunction(() => window.__workshopPreloadStatus?.complete);
    await page.mouse.move(0,0);
    await card.hover();
    await page.waitForTimeout(550);
    assert.equal(await cover.count(),1);
    assert.equal(await cover.evaluate(image=>image.currentSrc),src);
    assert.equal(requests.filter(url=>url.includes('workshop-cover-layered-fish')).length,1);
    assert.deepEqual(frameRequests(),[], 'hover or preload completion requested another fish image');
    const qr = await page.evaluate(url => window.__workshopResources.get(new URL(url,document.baseURI).href)?.url,
      catalog.settings.qq_image.url);
    assert.ok(catalog.settings.qq_image.url.endsWith('.webp'));
    assert.match(qr,/^blob:/, 'compressed contact QR was not preloaded');
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});

test('failed catalog HTML still waits for the first covers before starting topics', {timeout:30000}, async () => {
  const {context,page,errors,requests} = await makePage('Desktop Chrome');
  const cover = expeditionCover;
  let release;
  const held = new Promise(resolve=>{release=resolve;});
  try {
    await page.route(base+cover, async route=>{await held;await route.continue();});
    let attempts = 0;
    await page.route(base+'/prints/', route=>{
      attempts++;
      return route.fulfill({status:503,body:'temporary'});
    });
    await Promise.all([
      page.waitForRequest(base+cover),
      page.waitForResponse(response=>response.url()===base+'/prints/' && attempts===2),
      page.goto(base+'/',{waitUntil:'domcontentloaded'})
    ]);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(()=>window.__workshopScope.catalogImagesReady),false);
    assert.ok(!requests.includes('/prints/expedition-33/'));
    release();
    await page.waitForFunction(()=>window.__workshopPreloadStatus);
    assert.ok(requests.includes('/prints/expedition-33/'));
    assert.equal(attempts,2);
    assert.equal(requests.filter(path=>path===cover).length,1);
    assert.deepEqual(errors,[]);
  } finally {release();await context.close();}
});

for (const entryPath of ['/', '/prints/']) {
  test(entryPath + ': every catalog card image finishes before detail, topic and media preloads', {timeout:90000}, async () => {
    const {context,page,errors,requests} = await makePage('Desktop Chrome');
    const visible = catalog.entries.filter(entry => entry.status==='published' && !entry.topic_only);
    const covers = new Set(visible.map(entry => entry.images[0].url));
    covers.add(expeditionCover);
    covers.add(madokaCover);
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
      // Like Carrousel, focus may prepare the loading page after critical covers.
      // No topic background, full page, music or item media may jump the queue.
      assert.equal(requests.filter(url=>expeditionIntro.test(url)).length,1);
      const early = requests.filter(url => /^\/workshop\/media\/|^\/prints\/(?:detail\/|expedition-33\/)/.test(url) && !covers.has(url) && !expeditionIntro.test(url));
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
      if (entryPath === '/') backgroundPath(requests);
      else assert.deepEqual(requests.filter(url => topicBackground.test(url)), []);
      assert.ok(requests.some(url => url.endsWith('.glb')));
      assert.ok(requests.some(url => url.endsWith('lumiere-aac-v3.m4a')));
      assert.deepEqual(errors, []);
    } finally {await context.close();}
  });
}

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  test(device + ': music starts and covers finish before details; the animation loads only on entry', {timeout:90000}, async () => {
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
      // A pending native audio stream must not hold the detail queue.
      const detailStarted = page.waitForRequest(request => new URL(request.url()).pathname.startsWith('/prints/detail/'));
      coversReleased = true;
      await Promise.all(held.map(route => route.continue()));
      await detailStarted;
      await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:15000});
      assert.equal(await page.evaluate(() => window.__workshopScope.topicCoversReady), true);
      for (const cover of topicCovers) {
        assert.equal(requests.filter(url => url === cover).length, 1, 'topic cover fetched again in the remaining queue');
      }
      assert.deepEqual(requests.filter(url => topicBackground.test(url)), []);
      const firstDetail = requests.findIndex(url => url.startsWith('/prints/detail/'));
      assert.ok(firstDetail > requests.indexOf(heldPath));
      assert.ok(firstDetail > requests.indexOf(topicAudio));
      assert.ok(requests.some(url => url.endsWith('.glb')));
      await page.evaluate(url => {
        window.__preheatedMusic = window.__workshopStreams.get(url);
        window.__streamReloads = 0;
        window.__preheatedMusic.addEventListener('loadstart', () => window.__streamReloads++);
      }, base + topicAudio);
      await page.locator('[data-catalog-topic]').click();
      await page.locator('[data-topic-item]').first().waitFor({state:'attached'});
      assert.ok(await page.locator('[data-topic-item]').first().isHidden());
      releaseBackground();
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
    assert.equal(await page.locator('[data-stage-video]').getAttribute('src'),base+entry.videos[0].url);
    assert.ok(await page.evaluate(()=>{
      const player=document.querySelector('[data-stage-video]');
      return window.__workshopStreams.get(player.src)===player;
    }));
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
});
