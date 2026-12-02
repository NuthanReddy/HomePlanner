'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/api/v1/**', route => route.fulfill({
    status: 401, contentType: 'application/json', body: '{"detail":"Isolated fixture"}',
  }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0);
    } catch (error) {
      throw new Error(`${error.message}\n${errors.join('\n')}`);
    }
    const project = await page.evaluate(() => JSON.parse(window.HomePlanner.exportProject()));
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      const { AnalysisTabs } = await import('/src/platform/AnalysisTabs.tsx');
      document.getElementById('root').hidden = true;
      const design = document.createElement('main'), analysis = document.createElement('main');
      document.body.append(design, analysis);
      window.nativeCache = { document: project };
      const analysisRoot = DOM.createRoot(analysis);
      DOM.createRoot(design).render(React.createElement(NativeDesign, {
        cache: window.nativeCache, onPlannerChange: planner => {
          window.nativePlanner = planner;
          analysisRoot.render(React.createElement(AnalysisTabs, { planner, activeTab: 'Light' }));
        },
      }));
    }, project);
    try {
      await page.waitForFunction(() => window.nativePlanner && document.getElementById('light-whole-house'));
    } catch (error) {
      throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`);
    }
    const before = await page.evaluate(() => window.nativePlanner.exportProject());
    await page.locator('[data-native-three] [data-hp3d="open"]').click();
    await page.locator('[data-native-three] canvas').waitFor();
    const size = () => page.evaluate(() => {
      const canvas = document.querySelector('[data-native-three] canvas');
      const box = canvas.getBoundingClientRect();
      return { width: box.width, height: box.height, pixels: canvas.width,
        viewportHeight: canvas.parentElement.clientHeight };
    });
    await page.waitForTimeout(300);
    const first = await size();
    await page.waitForTimeout(500);
    assert.deepEqual(await size(), first, '3D canvas grows while idle.');
    assert.equal(first.viewportHeight, 478, 'Desktop viewport must stay 480px including its border.');
    assert(Math.abs(first.height - first.viewportHeight) < 2);
    const idleImage = await page.locator('[data-native-three] canvas').screenshot();
    await page.waitForTimeout(300);
    assert.deepEqual(await page.locator('[data-native-three] canvas').screenshot(), idleImage,
      '3D rendered image moves without input.');
    const canvas = page.locator('[data-native-three] canvas');
    const drag = async () => {
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 65, box.y + box.height / 2 + 25, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    };
    const assertCameraChanged = async (before, action, label) => {
      await action();
      assert.notDeepEqual(await canvas.screenshot(), before, `${label} did not change the view.`);
      assert.deepEqual(await size(), first, `${label} changed the canvas dimensions.`);
    };
    await assertCameraChanged(idleImage, drag, 'Rotate');
    await page.locator('[data-native-three] [data-hp3d="pan"]').click();
    assert.equal(await page.locator('[data-native-three] [data-hp3d="pan"]').getAttribute('aria-pressed'), 'true');
    await assertCameraChanged(await canvas.screenshot(), drag, 'Pan');
    await assertCameraChanged(await canvas.screenshot(),
      () => page.locator('[data-native-three] [data-hp3d="in"]').click(), 'Zoom');
    await page.locator('[data-native-three] [data-hp3d="reset"]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const mobile = await size();
    assert.equal(mobile.viewportHeight, 358, 'Mobile viewport must stay 360px including its border.');
    assert(mobile.width <= 390 && mobile.height <= 640, JSON.stringify(mobile));
    await page.waitForTimeout(300);
    assert.deepEqual(await size(), mobile, 'Mobile 3D canvas grows while idle.');
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.locator('[data-native-three] [data-hp3d="close"]').click();
    await page.locator('#light-whole-house').click();
    await page.waitForFunction(() => {
      const state = document.getElementById('workspaceLightStudy').lightController.getState();
      return !state.busy && (state.result || state.error);
    });
    const state = await page.evaluate(() => {
      const state = document.getElementById('workspaceLightStudy').lightController.getState();
      return { status: state.result?.status, error: state.error,
        findings: state.result?.findings, inventory: state.inventory?.findings,
        rooms: state.inventory?.rooms.map(room => ({ label: room.label, area: room.usableAreaM2 })),
        spacingM: state.draft.workplanes[0]?.spacingM, message: state.message };
    });
    assert.notEqual(state.status, 'blocked', JSON.stringify(state));
    assert.equal(state.error, '', JSON.stringify(state));
    assert(state.rooms.some(room => room.label === 'Passage' && room.area > 100),
      'The native regression must exercise the large residual passage, not only selected programmed rooms.');
    assert(state.spacingM > .5 && state.spacingM <= 4, 'Whole-house grid did not fit the reproduced sampling budget.');
    assert.match(state.message, /numerical grid spacing.*limited spatial resolution/i);
    assert.equal(await page.locator('#light-input-section-rooms').count(), 0);
    await page.locator('#light-viewport img').waitFor();
    const map = await page.locator('#light-viewport img').evaluate(img => ({
      loaded: img.complete && img.naturalWidth > 0, width: img.getBoundingClientRect().width,
    }));
    assert(map.loaded && map.width > 300, 'Whole-house map did not render.');
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), before);
    console.log(`Native residual-passage whole-house map (${state.spacingM} m grid) and stable bounded 3D viewport passed.`);
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
