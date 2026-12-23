/* Run against the Hugo site with local media. */
const assert = require('node:assert/strict');
const {after, before, test} = require('node:test');
const {chromium, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.argv[2] || 'http://localhost:48174';
const topic = base + '/prints/expedition-33/';
let browser;

before(async () => { browser = await chromium.launch({channel:'chrome', ignoreDefaultArgs:['--hide-scrollbars']}); });
after(async () => { await browser?.close(); });

const backgroundURL = /\/prints\/expedition-33\/Dusk33-4K-Swell(?:\.[a-f\d]+)?\.html$/i;
const frameSelector = 'iframe[data-topic-background]';

async function backgroundReady(page) {
  const scene = page.frameLocator(frameSelector).locator('#dusk.ready');
  await scene.waitFor({timeout:15000});
  assert.match(await scene.getAttribute('data-renderer'), /^(webgl2|canvas)$/);
  return scene;
}

function trackBackground(page) {
  const requests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (backgroundURL.test(path) || path.startsWith('/prints/expedition-33/scene-loop') || path.includes('/dusk33-still.')) requests.push(path);
  });
  return requests;
}

async function visiblePhoto(scope, expectedUrl) {
  const photo = scope.locator('[data-stage-image]');
  await photo.waitFor({state:'visible'});
  const handle = await photo.elementHandle();
  await scope.page().waitForFunction(image => image.complete && image.naturalWidth > 0 &&
    image.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}), handle);
  const paths = await photo.evaluate(async (image, expected) => {
    await image.decode();
    const original = url => new URL(window.__workshopResourceOriginals?.get(url) ?? url, document.baseURI).pathname;
    return [original(image.currentSrc), original(expected)];
  }, expectedUrl);
  assert.equal(paths[0], paths[1]);
}

async function dragTouch(page, from, to) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[from]});
    for (let step = 1; step <= 6; step++) {
      const x = from.x + (to.x - from.x) * step / 6;
      const y = from.y + (to.y - from.y) * step / 6;
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x, y}]});
    }
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  } finally {
    await cdp.detach();
  }
}

test('workshop navigation still works when the preload plugin fails to load', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    let blocked = 0;
    await page.route(/\/js\/swup-preload\.min\.[0-9a-f]+\.js$/, route => { blocked++; return route.abort(); });
    await page.goto(base + '/prints/');
    await page.waitForFunction(() => window.swupReady);
    assert.equal(blocked, 1);
    await page.evaluate(() => { window.workshopNavigationProbe = document; });
    await page.locator('[data-catalog-topic]').click();
    await page.waitForURL(topic);
    await page.locator('[data-topic-item]').first().waitFor();
    assert.equal(await page.evaluate(() => window.workshopNavigationProbe === document), true);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('expedition imprint follows mouse clicks through dialogs and workshop navigation', async () => {
  const page = await browser.newPage({hasTouch:true});
  const mark = page.locator('.exp33-imprint');
  const layer = page.locator('.exp33-imprint-layer');
  const card = page.locator('[data-topic-item]').first();
  const detail = page.locator('[data-topic-detail][open]');
  try {
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await card.waitFor();
    await page.waitForFunction(() => window.swupReady);
    await page.evaluate(() => { window.imprintDocument = document; });
    const samples = [];
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await page.emulateMedia({reducedMotion});
      await page.mouse.click(640, 160);
      assert.equal(await mark.count(), 1, reducedMotion);
      assert.equal(await mark.locator(':scope > .exp33-brush:only-child > .exp33-numerals:only-child').count(), 1);
      const sample = await mark.evaluate(node => {
        const {x, y} = node.getBoundingClientRect();
        const brush = node.querySelector('.exp33-brush');
        const arcs = ['::before', '::after'].map(side => getComputedStyle(brush, side).clipPath);
        const animations = node.getAnimations({subtree:true}).map(animation => {
          animation.currentTime = 260;
          const effect = animation.effect;
          const style = getComputedStyle(effect.target);
          return {name:animation.animationName, timing:effect.getTiming(), end:effect.getComputedTiming().endTime, frames:effect.getKeyframes(),
            transform:style.transform, opacity:style.opacity};
        });
        const scale = new DOMMatrixReadOnly(getComputedStyle(node).transform);
        return {point:[x, y], scale:[scale.a, scale.d], arcs, animations};
      });
      assert.deepEqual(sample.point, [640, 160]);
      assert.ok(sample.scale.every(axis => Math.abs(axis - .7) < .0001));
      assert.ok(sample.arcs.every(path => path.startsWith('path(')));
      assert.notEqual(sample.arcs[0], sample.arcs[1]);
      assert.deepEqual(sample.animations.map(a => a.name).sort(), ['exp33-brush-turn', 'exp33-imprint-fade']);
      assert.ok(sample.animations.every(a => a.timing.duration === 400 && a.end === 400 && a.frames.length > 1));
      const turn = sample.animations.find(a => a.name === 'exp33-brush-turn');
      assert.deepEqual(turn.frames.map(frame => frame.computedOffset), [0, 1]);
      assert.doesNotMatch(turn.frames[0].easing, /step/);
      assert.notEqual(turn.frames[0].transform, turn.frames[1].transform);
      samples.push(sample);
      await layer.waitFor({state:'detached', timeout:3000});
    }
    assert.deepEqual(samples[1], samples[0]);

    await page.mouse.click(640, 160, {button:'right'});
    assert.equal(await mark.count(), 0);
    await page.touchscreen.tap(640, 160);
    assert.equal(await mark.count(), 0);
    await card.press('Enter');
    await detail.waitFor();
    assert.equal(await mark.count(), 0);
    await page.keyboard.press('Escape');
    await card.click();
    assert.equal(await detail.locator('.exp33-imprint').count(), 1);
    const photo = detail.locator('[data-view="photo"]').nth(1);
    await photo.click();
    assert.equal(await photo.getAttribute('aria-pressed'), 'true');

    await page.keyboard.press('Escape');
    await page.locator('[data-topic-back-workshop]').click();
    await page.locator('.wk-catalog-notice').click();
    assert.equal(await mark.count(), 0);
    await page.locator('[data-catalog-topic]').click();
    await card.waitFor();
    assert.equal(await page.evaluate(() => window.imprintDocument === document), true);
    await page.mouse.click(640, 160);
    assert.equal(await mark.count(), 1);
  } finally { await page.close(); }
});

test('mobile touches leave an expedition imprint while a gallery swipe does not', async () => {
  const page = await browser.newPage(devices['iPhone 13']);
  const mark = page.locator('.exp33-imprint');
  const card = page.locator('[data-topic-item]').first();
  const inline = page.locator('[data-topic-inline]');
  try {
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await card.waitFor();

    await page.touchscreen.tap(195, 160);
    await mark.waitFor({state:'attached'});
    assert.deepEqual(await mark.evaluate(node => [node.style.left, node.style.top]), ['195px', '160px']);
    await mark.waitFor({state:'detached'});

    await card.tap();
    await inline.waitFor({state:'visible'});
    assert.equal(await mark.count(), 1);
    await mark.waitFor({state:'detached'});

    const stage = inline.locator('.wk-stage');
    const box = await stage.boundingBox();
    const y = box.y + box.height * .5;
    await dragTouch(page, {x:box.x + box.width * .8, y}, {x:box.x + box.width * .3, y});
    assert.equal(await mark.count(), 0);
    const secondPhoto = inline.locator('[data-view="photo"]').nth(1);
    await secondPhoto.and(inline.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(await mark.count(), 0);

    await inline.locator('[data-view="photo"]').first().tap();
    assert.equal(await mark.count(), 1);
    assert.equal(await inline.locator('[data-view="photo"]').first().getAttribute('aria-pressed'), 'true');
  } finally { await page.close(); }
});

test('a vertical drag rotates the mobile model and its edge still scrolls the page', async () => {
  const page = await browser.newPage(devices['iPhone 13']);
  try {
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await page.locator('[data-topic-item]').first().tap();
    const inline = page.locator('[data-topic-inline]');
    await inline.locator('[data-view="model"]').tap();
    await page.waitForFunction(() => !!document.querySelector('[data-topic-inline] [data-viewer]')?.model);
    await page.evaluate(() => window.scrollTo({top:0, behavior:'instant'}));
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 90));

    const viewer = inline.locator('[data-viewer]');
    const box = await viewer.boundingBox();
    const y = box.y + box.height * .6;
    const x = box.x + box.width / 2;
    const before = await viewer.evaluate(model => model.getCameraOrbit().phi);
    await dragTouch(page, {x, y}, {x, y:y - 90});
    await page.waitForFunction(angle => {
      const viewer = document.querySelector('[data-topic-inline] [data-viewer]');
      return Math.abs(viewer.getCameraOrbit().phi - angle) > .1;
    }, before);
    assert.equal(await page.evaluate(() => scrollY), 0);

    const edge = box.x + 12;
    await dragTouch(page, {x:edge, y}, {x:edge, y:y - 90});
    await page.waitForFunction(() => scrollY > 0);
    assert.equal(await inline.locator('[data-view="model"]').getAttribute('aria-pressed'), 'true');
  } finally { await page.close(); }
});

test('desktop animates Dusk even with reduced motion and never requests a still', async () => {
  const page = await browser.newPage({reducedMotion:'reduce'});
  const requests = trackBackground(page);
  try {
    await page.goto(topic);
    const scene = await backgroundReady(page);
    const frame = page.locator(frameSelector);
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(await frame.evaluate(el => el.contentDocument === null), true);
    assert.equal(await frame.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    assert.equal(requests.length, 1);
    assert.match(requests[0], backgroundURL);
    // The foreground canvas is repainted as the petals drift, even without WebGL.
    assert.ok(await scene.evaluate(async box => {
      const layer = box.querySelector('canvas:last-child');
      const sample = document.createElement('canvas');
      sample.width = 160;
      sample.height = 90;
      const ctx = sample.getContext('2d');
      function snapshot() {
        ctx.clearRect(0, 0, 160, 90);
        ctx.drawImage(layer, 0, 0, 160, 90);
        return sample.toDataURL();
      }
      const start = snapshot();
      for (let i = 0; i < 15; i++) {
        await new Promise(resolve => setTimeout(resolve, 80));
        if (snapshot() !== start) return true;
      }
      return false;
    }));
  } finally { await page.close(); }
});

test('direct mobile entry renders and rotates while the workshop requests fail', async () => {
  const page = await browser.newPage(devices['iPhone 13']);
  try {
    await page.route(/\/ts\/print-workshop\.|\/workshop\/catalog\.json/, route => route.abort());
    await page.goto(topic);
    const scene = await backgroundReady(page);
    const layer = await scene.locator('canvas:last-child').elementHandle();
    assert.ok(await layer.evaluate(canvas => canvas.height > canvas.width));
    await page.getByText('工坊脚本加载失败，请刷新页面重试。').waitFor();
    const fallback = page.locator('[data-topic-grid] a[data-topic-item]').first();
    assert.match(await fallback.getAttribute('href'), /\/prints\/detail\/\?id=/);
    await page.setViewportSize({width:844,height:390});
    await page.waitForFunction(() => {
      const bounds = document.querySelector('iframe[data-topic-background]').getBoundingClientRect();
      return bounds.width > bounds.height;
    });
    const context = await layer.ownerFrame();
    await context.waitForFunction(canvas => canvas.isConnected && canvas.width > canvas.height, layer);
  } finally { await page.close(); }
});

test('only the cover triggers image hover and zoom never extends its hit area', async () => {
  const page = await browser.newPage({viewport:{width:1440, height:900}});
  try {
    await page.goto(topic);
    const card = page.locator('[data-topic-item]').first();
    const cover = card.locator('.wk-card-image');
    await cover.waitFor();
    await card.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const bounds = await cover.boundingBox();
    const highlighted = () => cover.evaluate(el => getComputedStyle(el).outlineStyle === 'solid');
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await page.emulateMedia({reducedMotion});
      await cover.hover();
      assert.ok(await highlighted());
      const zoom = await cover.evaluate(async el => {
        const image = el.querySelector('img');
        await Promise.all(image.getAnimations().map(animation => animation.finished));
        return image.getBoundingClientRect().width / el.getBoundingClientRect().width;
      });
      assert.equal(zoom > 1, reducedMotion === 'no-preference');
      await page.mouse.move(bounds.x + bounds.width + 2, bounds.y + bounds.height / 2);
      assert.equal(await highlighted(), false);
      assert.equal(await card.evaluate(el => el.matches(':hover')), false);
      for (const selector of ['h3', '.wk-card-price']) {
        await card.locator(selector).hover();
        assert.equal(await highlighted(), false);
      }
    }
  } finally { await page.close(); }
});

test('another item opens even before the previous dialog dispatches close', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(topic);
    const cards = page.locator('[data-topic-item][aria-haspopup="dialog"]');
    await cards.nth(1).waitFor();
    const name = await cards.nth(1).locator('h3').textContent();
    await cards.evaluateAll(([first, second]) => {
      first.click();
      document.querySelector('[data-topic-detail][open]').close();
      second.click();
    });
    const dialog = page.getByRole('dialog', {name, exact:true});
    await dialog.locator('[data-price]').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement === document.querySelectorAll('[data-topic-item]')[1]);
  } finally { await page.close(); }
});

test('mobile wallpaper keeps its crop when the visible area grows or shrinks', async () => {
  const page = await browser.newPage(devices['iPhone 13']);
  try {
    await page.goto(topic);
    const sceneLayer = (await backgroundReady(page)).locator('canvas:last-child');
    const frame = page.locator(frameSelector);
    const bounds = await frame.boundingBox();
    const source = await frame.getAttribute('src');
    const size = await sceneLayer.evaluate(canvas => [canvas.width, canvas.height]);

    // Change the fixed positioning area without resizing the large viewport, as a toolbar does.
    const scene = page.locator('.wk-topic-scene');
    await scene.evaluate(element => {
      element.style.transform = 'translate(0)';
      element.style.position = 'fixed';
      element.style.inset = '0 0 auto';
      element.style.minHeight = '0';
    });
    for (const height of [784, 844, 784]) {
      await scene.evaluate((element, pixels) => { element.style.height = pixels + 'px'; }, height);
      assert.equal((await scene.boundingBox()).height, height);
      assert.deepEqual(await frame.boundingBox(), bounds);
      assert.equal(await frame.getAttribute('src'), source);
      assert.deepEqual(await sceneLayer.evaluate(canvas => [canvas.width, canvas.height]), size);
    }
  } finally { await page.close(); }
});

test('topic cards and details stay over the animated wallpaper on desktop and mobile', async () => {
  const cases = [
    devices['Desktop Chrome'],
    {...devices['iPhone 13'], viewport:{width:320,height:568}},
    {...devices['iPhone 13'], viewport:{width:844,height:390}},
  ];
  for (const device of cases) {
    const page = await browser.newPage(device);
    try {
      await page.goto(topic);
      const cards = page.locator('[data-topic-grid] [data-workshop-item]');
      await cards.nth(1).waitFor();
      assert.equal(await page.getByText('相关物品', {exact:true}).count(), 0);
      assert.equal(await cards.locator('.wk-badge').count(), 0);
      assert.deepEqual(await cards.locator('.wk-card-price').allTextContents(), ['¥15', '¥15']);
      const scene = await backgroundReady(page);
      // Dusk maps the painting to 16:9, then crops around the image's vertical anchor.
      const waterline = await scene.evaluate(root => {
        const height = Math.max(root.clientHeight, root.clientWidth * 9 / 16);
        const anchor = parseFloat(root.querySelector('img').style.objectPosition.split(' ')[1]) / 100;
        return height * 602 / 941 - (height - root.clientHeight) * anchor;
      });
      assert.ok(await cards.evaluateAll((items, horizon) => {
        const backdrop = document.querySelector('iframe[data-topic-background]').getBoundingClientRect();
        const cart = document.querySelector('[data-open-cart]').getBoundingClientRect();
        return window.scrollY === 0 && items.every(item => {
          const card = item.getBoundingClientRect();
          const clearsMonolith = card.top >= backdrop.top + horizon || card.right <= backdrop.left + backdrop.width * .35;
          const clearsCart = card.bottom <= cart.top || card.right <= cart.left;
          return card.top >= Math.max(0, backdrop.top) && card.bottom <= Math.min(innerHeight, backdrop.bottom) + 1 &&
            card.left >= backdrop.left && card.right <= backdrop.right && clearsMonolith && clearsCart;
        });
      }, waterline));
      const first = cards.first();
      const coverWidth = (await first.locator('img').boundingBox()).width;
      const desktop = await page.locator('html').getAttribute('data-ui') !== 'mobile';
      const name = await first.locator('h3').innerText();
      const cover = await first.locator('img').getAttribute('src');
      const wallpaper = await page.locator(frameSelector).elementHandle();
      const wallpaperBounds = await wallpaper.boundingBox();
      assert.equal(wallpaperBounds.width, await page.evaluate(() => innerWidth));
      const layer = await scene.locator('canvas:last-child').elementHandle();
      await first.click();
      const detailRole = desktop ? 'dialog' : 'region';
      const panel = page.getByRole(detailRole, {name, exact:true});
      await panel.waitFor();
      assert.equal(page.url(), topic);
      assert.equal(await panel.getByRole('heading', {name, exact:true}).textContent(), name);
      assert.doesNotMatch(await panel.locator('.wk-description').textContent(), /实拍为黑色|切换到 3D 预览查看/);
      assert.equal(await panel.locator('[data-price]').textContent(), '¥15');
      assert.equal(await panel.locator('[data-infill-value]').textContent(), '100%');
      assert.equal(await panel.locator('[data-weight]').textContent(), '约 45 g');
      assert.deepEqual(await panel.locator('[data-color-id]').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))),
        ['黑色 · PLA', '浅灰色 · PLA', '纯白 · PLA']);
      assert.deepEqual(await panel.locator('.wk-config').evaluate(config => {
        const style = getComputedStyle(config);
        return [style.backgroundColor, style.backgroundImage, style.borderWidth];
      }), ['rgba(0, 0, 0, 0)', 'none', '0px']);
      assert.ok(await panel.locator('.wk-config-section:has(.wk-swatches)').evaluate(section=>{
        const palette=section.querySelector('.wk-swatches');
        const material=section.querySelector('.wk-material');
        return getComputedStyle(material).borderTopWidth==='0px'&&material.getBoundingClientRect().top>=palette.getBoundingClientRect().bottom;
      }));
      await visiblePhoto(panel, cover);
      assert.equal(await panel.locator('model-viewer').count(), 0, 'Photo detail should not construct a 3D viewer');
      for (const card of await cards.all()) assert.equal(await card.isVisible(), false);
      assert.deepEqual(await wallpaper.boundingBox(), wallpaperBounds);
      if (desktop) {
        assert.equal(await panel.evaluate(element => getComputedStyle(element).scrollbarWidth), 'none');
        assert.ok(await panel.locator('.wk-detail-grid').evaluate((grid, previousWidth) => {
          const media = grid.querySelector('.wk-stage').getBoundingClientRect();
          const info = grid.querySelector('.wk-config').getBoundingClientRect();
          return media.width > previousWidth * 1.5 && info.left > media.right && info.width >= 350;
        }, coverWidth));
      } else {
        assert.equal(await page.locator('dialog[open]').count(), 0);
        assert.ok(await panel.evaluate(section => section.parentElement.classList.contains('wk-topic-scene')));
        assert.equal(await panel.evaluate(section => getComputedStyle(section).overflowY), 'visible');
        assert.equal(await page.getByRole('button', {name:/返回物品/}).count(), 0);
        assert.equal(await page.locator('.wk-topic-inner').evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
        await page.evaluate(() => window.scrollTo({top:80, behavior:'instant'}));
        assert.ok(await page.evaluate(() => window.scrollY > 0));
        assert.deepEqual(await wallpaper.boundingBox(), wallpaperBounds);
      }
      await panel.locator('[data-view="photo"]').nth(1).click();
      await page.waitForFunction(url => document.querySelector('[data-stage-image]')?.getAttribute('src') !== url, cover);
      assert.ok(await layer.evaluate(canvas => canvas.isConnected));

      await panel.getByRole('button', {name:'加入购物车'}).click();
      await page.locator('[data-open-cart]').click();
      const cart = page.getByRole('dialog', {name:'购物车'});
      await cart.getByRole('button', {name:/生成清单/}).click();
      const contact = page.getByRole('dialog', {name:'QQ 联系'});
      await contact.waitFor();
      assert.match(await contact.locator('[data-contact-text]').inputValue(), /合计：¥15/);
      assert.match(await contact.locator('[data-contact-text]').inputValue(), /材质：PLA\n颜色：黑色\n填充比例：100%/);
      await contact.getByRole('button', {name:'关闭', exact:true}).click();
      await contact.waitFor({state:'hidden'});
      await cart.getByRole('button', {name:'关闭购物车'}).click();

      if (desktop) {
        await page.getByRole('button', {name:'关闭物品详情'}).click();
      } else {
        await page.goBack();
        await panel.waitFor({state:'hidden'});
        await first.waitFor();
        await page.goForward();
        await panel.waitFor();
        assert.equal(page.url(), topic);
        await page.goBack();
      }
      await panel.waitFor({state:'hidden'});
      assert.equal(await first.isVisible(), true);
      assert.deepEqual(await wallpaper.boundingBox(), wallpaperBounds);
      assert.equal(await first.evaluate(card => card === document.activeElement), true);
      const second = cards.nth(1);
      await second.click();
      const secondDetail = page.getByRole(detailRole, {name:await second.locator('h3').textContent(), exact:true});
      await secondDetail.waitFor();
      assert.equal(await secondDetail.locator('[data-price]').textContent(), '¥15');
      assert.equal(await secondDetail.locator('[data-infill-value]').textContent(), '100%');
      assert.equal(await secondDetail.locator('[data-weight]').textContent(), '约 7 g');
      assert.equal(await secondDetail.locator('[data-material]').textContent(), '黑金 PLA + 丝绸金 PLA');
      assert.deepEqual(await secondDetail.locator('.wk-description').evaluate(element => [element.firstChild.textContent, element.firstChild.nextSibling.tagName, element.firstChild.nextSibling.nextSibling.tagName]),
        ['致后来者！', 'BR', 'BR']);
      assert.equal(await secondDetail.locator('.wk-description :is(em, hr)').count(), 0);
      assert.equal(await secondDetail.locator('.wk-stock-specs .wk-material > span').first().textContent(), '材质');
      assert.equal(await secondDetail.locator('.wk-stock-specs .wk-config-section--fixed-infill h2').textContent(), '固定填充比例');
      await page.keyboard.press('Escape');
      await secondDetail.waitFor({state:'hidden'});
      assert.equal(page.url(), topic);
      assert.ok(await wallpaper.evaluate(frame => frame.isConnected));
      assert.ok(await layer.evaluate(canvas => canvas.isConnected));
    } finally { await page.close(); }
  }
});

for (const [name, device, effectiveType] of [
  ['desktop', devices['Desktop Chrome'], '4g'],
  ['mobile', devices['Pixel 7'], '3g'],
]) {
  test(`${name} item detail automatically loads every color photo behind the visible cover`, async () => {
    const page = await browser.newPage(device);
    page.setDefaultTimeout(10000);
    let release;
    const held = new Promise(resolve => { release = resolve; });
    try {
      await page.addInitScript(type => Object.defineProperty(navigator.connection,'effectiveType',{get:()=>type}), effectiveType);
      // Isolate the gallery's two slots from the six-slot workshop queue on
      // both pages. The full-preload tests exercise the queues together.
      await page.route('**/js/swup-preload.min.*.js', route => route.abort());
      const visits = [];
      page.on('request', request => { if (request.resourceType() === 'image') visits.push(new URL(request.url()).pathname); });
      await page.goto(base+'/prints/');
      const listed = page.locator('[data-catalog-entries] [data-workshop-item]').first();
      await listed.waitFor();
      const detail = new URL(await listed.getAttribute('href'),base);
      const staticCatalog = await page.locator('[data-workshop-source]').getAttribute('data-workshop-source') === 'static';
      const response = await page.request.get(base+(staticCatalog?'/workshop/catalog.json':'/api/catalog'));
      const entry = (await response.json()).entries.find(item => item.id === detail.searchParams.get('id'));
      const gallery = new Set(entry.images.map(photo => new URL(photo.url,base).pathname));
      const lead = new URL(entry.images[0].url,base).pathname;
      assert.deepEqual(visits.filter(path => gallery.has(path) && path !== lead), []);

      const color = entry.colors.find(color => {
        const preview = entry.color_previews[color.id];
        return preview.image_ids.length >= 2 && !preview.video_ids.length && !preview.image_ids.includes(entry.images[0].id);
      });
      const selected = entry.images.filter(photo => entry.color_previews[color.id].image_ids.includes(photo.id));
      const first = new URL(selected[0].url,base).pathname;
      detail.searchParams.set('color', color.id);

      const seen = [];
      const completed = new Set();
      let inFlight = 0, peakWhileHeld = 0;
      page.on('requestfinished', request => {
        const path = new URL(request.url()).pathname;
        if (gallery.has(path)) completed.add(path);
      });
      await page.route(url => gallery.has(url.pathname), async route => {
        const path = new URL(route.request().url()).pathname;
        seen.push(path);
        if (path !== first) {
          peakWhileHeld = Math.max(peakWhileHeld, ++inFlight);
          await held;
          inFlight--;
        }
        await route.continue().catch(() => {});
      });
      const waitForBackground = page.waitForRequest(request => {
        const path = new URL(request.url()).pathname;
        return path !== first && gallery.has(path);
      });
      await Promise.all([waitForBackground, page.goto(detail.href, {waitUntil:'domcontentloaded'})]);
      await visiblePhoto(page.locator('[data-workshop="detail"]'),first);
      assert.equal(await page.locator('[data-add-cart]').isEnabled(), true);
      assert.ok(peakWhileHeld >= 1 && peakWhileHeld <= 2, `unexpected gallery concurrency: ${peakWhileHeld}`);
      const finished = Promise.all([...gallery].filter(path => !completed.has(path)).map(path =>
        page.waitForEvent('requestfinished', {predicate:request => new URL(request.url()).pathname === path, timeout:10000})));
      release();
      await finished;
      assert.equal(completed.size, gallery.size);
      assert.equal(seen.length, gallery.size, 'Each photo should be requested once');
      assert.deepEqual(new Set(seen),gallery);
    } finally {
      release();
      await page.close();
    }
  });
}

test('the workshop lists one Malorian card and its detail has no link to the other record', async () => {
  const page = await browser.newPage();
  try {
    const html = await page.request.get(base+'/prints/');
    assert.doesNotMatch(await html.text(), /玛埃尔镂空立牌|33号远征队钥匙扣|href="[^"]*id=6c4c0fadb83a48e4a3f0e4736630786c/);
    await page.goto(base+'/prints/');
    await page.locator('[data-catalog-entries] [data-workshop-item]').first().waitFor();
    assert.deepEqual(await page.locator('[data-workshop-item] h2').allTextContents(), ['马洛里安-序曲']);
    await page.getByRole('link', {name:/马洛里安-序曲/}).click();
    await page.getByRole('heading', {name:'马洛里安-序曲', exact:true, level:1}).waitFor();
    assert.equal(await page.getByRole('link', {name:/查看现货/}).count(), 0);
    await page.locator('[data-detail-back]').click();
    await page.locator('[data-catalog-topic]').click();
    await page.getByRole('heading', {name:'玛埃尔镂空立牌', exact:true}).waitFor();
    await page.getByRole('heading', {name:'33号远征队钥匙扣', exact:true}).waitFor();
  } finally { await page.close(); }
});

test('Dusk downloads only on first topic entry and is reused without keeping a frame alive', async () => {
  const page = await browser.newPage(devices['Pixel 7']);
  const requests = trackBackground(page);
  try {
    await page.goto(base+'/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.__workshopPreloadStatus?.complete, null, {timeout:60000});
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(frameSelector).count(), 0);
    await page.locator('.m-home-track [aria-hidden="false"] .home-pinned-card .article-image a').tap();
    const link = page.locator('[data-catalog-topic]');
    let cached, sourcePath;
    for (let visit = 0; visit < 2; visit++) {
      await link.focus();
      assert.equal(requests.length, visit ? 1 : 0);
      const pending = visit === 0 ? page.waitForResponse(backgroundURL) : null;
      await link.tap();
      await backgroundReady(page);
      if (pending) {
        const response = await pending;
        assert.equal(response.request().resourceType(), 'fetch');
        assert.ok(response.ok());
        cached = await page.evaluate(url => window.__workshopResources.get(url)?.url, response.url());
        sourcePath = new URL(response.url()).pathname;
        assert.match(cached, /^blob:/);
      }
      const frame = await page.locator(frameSelector).elementHandle();
      assert.equal(await frame.getAttribute('src'), cached + '#quality=low');
      assert.deepEqual(requests, [sourcePath]);
      await page.waitForFunction(() => {
        const music = document.querySelector('[data-topic-music]');
        return music && !music.paused && music.currentTime > .2;
      });
      const music = await page.locator('[data-topic-music]').elementHandle();
      await page.locator('[data-topic-back-workshop]').tap();
      await link.waitFor();
      assert.ok(await frame.evaluate(el => !el.isConnected && !el.hasAttribute('src')));
      assert.ok(await music.evaluate(el => el.paused));
    }
  } finally { await page.close(); }
});

for (const device of ['Desktop Chrome', 'Pixel 7']) {
  for (const fromHome of [false, true]) {
    test(`${device} requests both catalog covers before warming expedition item covers (${fromHome ? 'Swup' : 'direct'})`, async () => {
      const page = await browser.newPage({...devices[device], reducedMotion:'reduce'});
      // Count HTTP transfers, including fetch() preloads, without counting a
      // memory-cache hit or a decoded Blob as another download.
      const transfers = covers => page.evaluate(paths => performance.getEntriesByType('resource')
        .filter(entry => entry.transferSize > 0)
        .map(entry => new URL(entry.name).pathname).filter(path => paths.includes(path)), covers);
      try {
        const snapshot = await (await page.request.get(base + '/workshop/catalog.json')).json();
        const itemCovers = snapshot.entries.filter(entry => entry.topic === 'expedition-33' && entry.status === 'published')
          .slice(0, 2).map(entry => new URL(entry.images[0].url, base).pathname);
        assert.equal(itemCovers.length, 2);
        if (fromHome) {
          await page.goto(base + '/');
          await page.waitForFunction(() => window.swupReady && window.__workshopScope.catalogImagesReady);
          await page.evaluate(() => window.swup.navigate('/prints/'));
        } else {
          await page.goto(base + '/prints/');
        }
        const topicCover = await page.locator('[data-catalog-topic] img').evaluate(async image => {
          await image.decode();
          return new URL(window.__workshopResourceOriginals.get(image.currentSrc) ?? image.currentSrc).pathname;
        });
        assert.match(topicCover, /^\/prints\/expedition-33\/dusk33-cover\.[a-f0-9]+\.avif$/);
        const item = page.locator('[data-catalog-entries] [data-workshop-item] img').first();
        const itemCover = await item.evaluate(async image => {
          await image.decode();
          return new URL(window.__workshopResourceOriginals.get(image.currentSrc) ?? image.currentSrc).pathname;
        });
        await page.waitForFunction(covers => {
          const loaded = new Set(performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
          return covers.every(cover => loaded.has(cover));
        }, itemCovers);
        const firstCovers = [topicCover, itemCover].sort();
        const allCovers = [...firstCovers, ...itemCovers];
        const order = await transfers(allCovers);
        assert.deepEqual(order.slice(0, 2).sort(), firstCovers);
        assert.deepEqual(order.slice(2).sort(), [...itemCovers].sort());

        await page.locator('[data-catalog-topic]').click();
        await page.waitForURL(topic);
        const topicItems = page.locator('[data-topic-item] img');
        await topicItems.first().waitFor();
        assert.deepEqual(await topicItems.evaluateAll(async images => Promise.all(images.slice(0, 2).map(async image => {
          await image.decode();
          return new URL(window.__workshopResourceOriginals.get(image.currentSrc) ?? image.currentSrc).pathname;
        }))), itemCovers);
        assert.deepEqual(await transfers(allCovers), order);
      } finally { await page.close(); }
    });
  }
}

test('the petal dissolve hides products and cart until the background and reveal both finish', async () => {
  const page = await browser.newPage(devices['Pixel 7']);
  const requests = trackBackground(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    await page.route(backgroundURL, async route => {
      await held;
      await route.continue().catch(() => {});
    });
    await page.goto(base+'/prints/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.__workshopScope.catalogImagesReady);
    const card = page.locator('[data-catalog-topic]');
    await card.focus();
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(frameSelector).count(), 0);
    const [request] = await Promise.all([page.waitForRequest(backgroundURL), card.tap()]);
    assert.equal(request.resourceType(), 'fetch');
    await page.waitForURL(topic);
    const product = page.locator('[data-topic-item]').first();
    const cart = page.locator('[data-open-cart]');
    await product.waitFor({state:'attached'});
    await page.frameLocator('[data-topic-intro]').locator('#meter').waitFor();
    assert.ok(await product.isHidden() && await cart.isHidden());
    assert.ok(await page.locator('[data-topic-back-workshop]').isVisible());
    release();
    await backgroundReady(page);
    await page.frameLocator('[data-topic-intro]').locator('#meter[aria-valuenow="100"]').waitFor();
    assert.ok(await product.isHidden() && await cart.isHidden());
    await product.waitFor();
    await cart.waitFor();
    assert.equal(await page.locator('[data-topic-intro]').getAttribute('src'),null);
    assert.match(await page.locator(frameSelector).getAttribute('src'), /^blob:/);
    assert.deepEqual(requests, [new URL(request.url()).pathname]);
  } finally { release(); await page.close(); }
});

test('topic cards stay visible without JavaScript or a static background', async () => {
  const page = await browser.newPage({javaScriptEnabled:false});
  const requests = trackBackground(page);
  try {
    await page.goto(topic, {waitUntil:'load'});
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(frameSelector).getAttribute('src'), null);
    const cards = page.locator('[data-topic-item]');
    assert.ok(await cards.count() >= 2);
    assert.ok(await cards.evaluateAll(nodes => nodes.every(card =>
      getComputedStyle(card).opacity === '1' && getComputedStyle(card).animationName === 'none')));
  } finally { await page.close(); }
});

async function sampleCardEntrance(page, start = 0) {
  const sample = await page.waitForFunction(start => {
    const cards = [...document.querySelectorAll('.wk-grid > .wk-card:not([data-workshop-topic-link="madoka"]), [data-catalog-entries] > .wk-card')];
    if (cards.length !== 2) return;
    const animated = cards.slice(start);
    const styles = animated.map(card => getComputedStyle(card));
    if (!styles.every(style => Number(style.opacity) > 0 && Number(style.opacity) < 1)) return;
    const effects = animated.map(card => card.getAnimations().find(animation => animation.id === 'workshop-reveal')?.effect);
    if (effects.some(effect => !effect)) return;
    return effects.map((effect, i) => {
      const {delay, duration, easing} = effect.getTiming();
      return {delay, duration, easing, frames:effect.getKeyframes(), cssAnimation:styles[i].animationName};
    });
  }, start, {timeout:5000});
  return sample.jsonValue();
}

for (const [name, device] of [['desktop', devices['Desktop Chrome']], ['mobile', devices['Pixel 7']]]) {
  test(name + ' topic slows the first card fade without delaying its start or changing the second', async () => {
    const page = await browser.newPage(device);
    try {
      await page.addInitScript(() => {
        const animate = Element.prototype.animate;
        window.cardAnimations = new WeakMap();
        Element.prototype.animate = function (...args) {
          const animation = animate.apply(this, args);
          window.cardAnimations.set(this, animation);
          return animation;
        };
      });
      await page.goto(base + '/prints/', {waitUntil:'domcontentloaded'});
      const catalog = await sampleCardEntrance(page);
      await page.locator('[data-catalog-topic]').click();
      await page.waitForURL(topic);
      const [second] = await sampleCardEntrance(page, 1);
      assert.deepEqual(second, catalog[1]);
      const first = page.locator('[data-topic-grid] [data-topic-item]').first();
      assert.deepEqual(await first.evaluate(card => {
        const animation = window.cardAnimations.get(card);
        const {delay, duration} = animation.effect.getTiming();
        return {id:animation.id, delay, duration};
      }), {id:'workshop-reveal', delay:0, duration:480});
    } finally { await page.close(); }
  });
}

test('the workshop topic is usable while its catalog and bundle requests are still pending', async () => {
  const page = await browser.newPage({...devices['iPhone 13'], reducedMotion:'no-preference'});
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let releaseLeftCover;
  let releaseRightCover;
  const leftCover = new Promise(resolve => { releaseLeftCover = resolve; });
  const rightCover = new Promise(resolve => { releaseRightCover = resolve; });
  try {
    const snapshot = await (await page.request.get(base + '/workshop/catalog.json')).json();
    const covers = snapshot.entries.filter(entry => entry.topic === 'expedition-33' && entry.status === 'published')
      .map(entry => new URL(entry.images[0].url, base).pathname);
    await page.route(url => covers.includes(url.pathname), async route => {
      await (new URL(route.request().url()).pathname === covers[0] ? leftCover : rightCover);
      await route.continue().catch(() => {});
    });
    await page.route(/\/ts\/print-workshop\.|\/workshop\/catalog\.json/, async route => {
      await held;
      await route.continue().catch(() => {});
    });
    await page.goto(base+'/prints/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.swupReady);
    assert.equal(await page.locator('[data-workshop-item]').count(),0);
    assert.equal(await page.evaluate(()=>typeof window.WorkshopApp),'undefined');
    const lead = page.locator('[data-catalog-lead]').first();
    await lead.waitFor({state:'visible'});
    assert.equal(await lead.locator('img').getAttribute('loading'), 'eager');
    assert.equal(await lead.locator('.wk-card-price').textContent(), '¥60起');
    await page.waitForFunction(()=>document.querySelector('[data-catalog-lead] img')?.naturalWidth>0);
    assert.match(await lead.getAttribute('href'),/\/prints\/detail\/\?id=/);
    await page.locator('[data-catalog-topic]').tap();
    await backgroundReady(page);
    await page.waitForFunction(()=>document.querySelector('[data-topic-music]')?.currentTime>.2);
    assert.match(await page.locator('[data-topic-music]').evaluate(audio=>audio.currentSrc),/\/lumiere-aac-v3\.m4a$/);
    const cards = page.locator('[data-topic-grid] a[data-topic-item]');
    await cards.first().waitFor();
    const before = await cards.evaluateAll(nodes => {
      window.topicSeeds = nodes.map(card => [card, card.querySelector('img')]);
      return nodes.map(card => ({url:card.href, price:card.querySelector('.wk-card-price').textContent}));
    });
    assert.deepEqual(before.map(item=>item.price), ['¥15', '¥15']);
    assert.ok(before.every(item=>new URL(item.url).searchParams.get('from') === 'expedition-33'));
    await page.waitForFunction(() => window.topicSeeds.every(([card]) => getComputedStyle(card).opacity === '1'));
    const placeholders = await cards.evaluateAll(nodes => nodes.map(card => {
      const image = card.querySelector('img');
      return [getComputedStyle(image).opacity, getComputedStyle(image.parentElement).backgroundImage];
    }));
    assert.ok(placeholders.every(([opacity, background]) => opacity === '0' && background.startsWith('radial-gradient(')));
    releaseRightCover();
    await page.waitForFunction(() => window.topicSeeds[1][1].naturalWidth > 0 && !window.topicSeeds[1][1].hasAttribute('data-workshop-cover-pending'));
    assert.equal(await cards.first().locator('img').getAttribute('data-workshop-cover-pending'), 'true');
    releaseLeftCover();
    await page.waitForFunction(() => window.topicSeeds[0][1].naturalWidth > 0 && !window.topicSeeds[0][1].hasAttribute('data-workshop-cover-pending'));
    assert.ok(await cards.first().locator('img').evaluate(image =>
      getComputedStyle(image).opacity === '1' && image.getAnimations().length === 0));
    release();
    await page.waitForFunction(()=>window.topicSeeds.every(([card])=>card.hasAttribute('aria-controls')));
    assert.ok(await cards.evaluateAll(nodes=>nodes.every((card,i)=>card === window.topicSeeds[i][0] &&
      card.querySelector('img') === window.topicSeeds[i][1])));
    await cards.first().tap();
    await page.locator('[data-topic-inline]').waitFor({state:'visible'});
    await page.goBack();
    await cards.first().waitFor({state:'visible'});
    assert.ok(await cards.evaluateAll(nodes => nodes.every(card => getComputedStyle(card).opacity === '1' && !card.getAnimations().length)));
  } finally { releaseLeftCover(); releaseRightCover(); release(); await page.close(); }
});

test('the catalog lead keeps its card and cover when priced and reuses the product stream on click', async () => {
  const page = await browser.newPage(devices['Pixel 7']);
  let releaseCatalog;
  const held = new Promise(resolve => { releaseCatalog = resolve; });
  const isItemVideo = request => /\/workshop\/media\/[^/]+\.(mp4|webm)$/.test(new URL(request.url()).pathname);
  const media = [];
  try {
    await page.addInitScript(()=>{
      Object.defineProperty(navigator.connection,'effectiveType',{get:()=> '4g'});
    });
    page.on('request',request=>{if(isItemVideo(request)) media.push({url:request.url(),kind:request.resourceType()});});
    await page.route('**/workshop/catalog.json',async route=>{
      await held;
      await route.continue().catch(()=>{});
    });
    await page.goto(base+'/prints/?tab=product',{waitUntil:'domcontentloaded'});
    const seed = page.locator('[data-catalog-lead]').first();
    await seed.waitFor({state:'visible'});
    assert.equal(await page.locator('[data-catalog-lead]').count(),1);
    assert.equal(await page.getByRole('tablist').count(),0);
    await page.waitForFunction(()=>document.querySelector('[data-catalog-lead] img')?.naturalWidth>0);
    await seed.evaluate(card=>{window.__catalogLead={card,cover:card.querySelector('img')};});
    releaseCatalog();

    const item = page.locator('[data-workshop-item]').first();
    await item.waitFor({state:'visible'});
    assert.ok(await item.evaluate(card=>card===window.__catalogLead.card &&
      card.querySelector('img')===window.__catalogLead.cover && !!card.querySelector('.wk-card-price').textContent.trim()));
    const detail = await item.evaluate(card=>card.pathname+card.search);
    await item.focus();
    await page.waitForFunction(href=>window.swup.cache.has(href),detail);
    await page.waitForFunction(()=>window.__workshopPreloadStatus?.complete);
    await page.evaluate(()=>{window.firstPlayer=[...window.__workshopStreams.values()].find(el=>el instanceof HTMLVideoElement);});
    await item.tap();
    await page.waitForFunction(()=>document.querySelector('[data-stage-video]')?.readyState >= 2);
    assert.ok(await page.locator('[data-stage-video]').evaluate(video=>video===window.firstPlayer));
    assert.ok(media.every(request=>request.kind==='media'));
    assert.deepEqual([...new Set(media.map(request=>request.url))], [await page.locator('[data-stage-video]').evaluate(video=>video.currentSrc)]);
  } finally {releaseCatalog();await page.close();}
});

test('a failed AV1 click preload hands its H.264 fallback to the detail player', async () => {
  const page = await browser.newPage(devices['Pixel 7']);
  const unavailable = '/workshop/media/qa-missing-av1.webm';
  try {
    await page.addInitScript(() => {
      const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
      window.itemSources = [];
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {...src, set(value) {
        if (this instanceof HTMLVideoElement && /\/workshop\/media\/.*\.(webm|mp4)$/.test(value))
          window.itemSources.push({element:this, url:value});
        src.set.call(this, value);
      }});
      Object.defineProperty(navigator.connection, 'effectiveType', {get:()=> '4g'});
    });
    await page.route('**/workshop/catalog.json', async route => {
      const response = await route.fetch();
      const catalog = await response.json();
      for (const entry of catalog.entries) {
        for (const video of entry.videos) video.av1 = {url:unavailable, size:2048};
      }
      await route.fulfill({response, json:catalog});
    });
    await page.route('**/qa-missing-av1.webm', route => route.abort('failed'));
    await page.goto(base+'/prints/');
    const item = page.locator('[data-workshop-item]').first();
    await item.waitFor();
    // Keep the catalog open until the click's offscreen video has tried both URLs.
    await item.evaluate(card => card.closest('[data-workshop]').addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
    }, {once:true}));
    await item.tap();
    await page.waitForFunction(()=>window.itemSources.length === 2 && window.itemSources[1].element.readyState >= 2);
    await item.tap();
    await page.waitForFunction(()=>document.querySelector('[data-stage-video]')?.currentTime > 0);
    const result = await page.evaluate(() => {
      const player = document.querySelector('[data-stage-video]');
      return {urls:window.itemSources.map(source=>source.url),
        reused:window.itemSources.every(source=>source.element === player),
        buttons:document.querySelectorAll('[data-view="video"]').length};
    });
    assert.equal(result.urls.length, 2);
    assert.equal(new URL(result.urls[0],base).pathname, unavailable);
    assert.match(result.urls[1], /\.mp4$/);
    assert.equal(result.reused, true);
    assert.equal(result.buttons, 1);
  } finally { await page.close(); }
});

test('a failed Dusk fetch retries on direct mobile entry', async () => {
  const page = await browser.newPage(devices['Pixel 7']);
  const requests = trackBackground(page);
  try {
    await page.route(backgroundURL, route => route.abort(), {times:1});
    await page.goto(topic, {waitUntil:'domcontentloaded'});
    await backgroundReady(page);
    assert.match(requests[0], backgroundURL);
    assert.ok(requests.length >= 2 && requests.every(path => path === requests[0]));
  } finally { await page.close(); }
});

test('denied audio autoplay leaves Dusk running and allows manual music playback', async () => {
  const page = await browser.newPage(devices['iPhone 13']);
  try {
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      // Browser automation can activate the page before the reveal. Block
      // exactly the automatic attempt and keep the real manual decoder.
      let blocked = false;
      HTMLMediaElement.prototype.play = function () {
        if (this.matches('[data-topic-music]') && !blocked) {
          blocked = true;
          return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
        }
        return play.call(this);
      };
    });
    await page.goto(topic);
    await backgroundReady(page);
    const retry = page.locator('[data-topic-music-play]');
    await retry.tap();
    await page.waitForFunction(() => document.querySelector('[data-topic-music]')?.currentTime > .2);
    assert.ok(await retry.isHidden());
  } finally { await page.close(); }
});
