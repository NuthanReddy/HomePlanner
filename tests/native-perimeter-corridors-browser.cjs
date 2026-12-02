'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/api/v1/**', route => route.fulfill({ status: 401, body: '{}' }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/index.html`);
    await page.waitForFunction(() => window.HomePlanner?.getScene()?.rooms.length);
    const fixture = await page.evaluate(() => {
      const project = window.HomePlanner.getProject();
      for (const id of ['frontCorr', 'backCorr', 'sideCorr'])
        if (project.legacy.controls[id].value !== '0') throw new Error('A fresh project adds a perimeter corridor.');
      window.HomePlanner.execute({
        type: 'update-room-controls', projectId: project.id, floorId: project.activeFloorId,
        patch: { frontCorr: 3, backCorr: 3, sideCorr: 3 },
        expected: Object.fromEntries(['frontCorr', 'backCorr', 'sideCorr'].map(id => [id, project.legacy.controls[id].value])),
      });
      window.HomePlanner.execute({ type: 'add-floor', name: 'Independent empty floor' });
      window.HomePlanner.execute({ type: 'select-floor', id: project.activeFloorId });
      return JSON.parse(window.HomePlanner.exportProject());
    });
    await page.goto(`${origin}/platform.html`);
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden = true;
      const host = document.createElement('main');
      host.style.cssText = 'padding:16px;max-width:1300px;margin:auto';
      document.body.append(host);
      window.bandCache = { document: project };
      DOM.createRoot(host).render(React.createElement(NativeDesign, {
        cache: window.bandCache, onPlannerChange: planner => { window.bandPlanner = planner; },
      }));
    }, fixture);
    await page.waitForFunction(() => !!window.bandPlanner);
    const library = page.getByRole('button', { name: 'Rooms & settings', exact: true });
    if (await library.getAttribute('aria-expanded') === 'true') await library.click();
    const compass = await page.locator('.native-design-north').boundingBox();
    const viewport = await page.locator('.native-design-viewport').boundingBox();
    assert(compass.y >= viewport.y && compass.y + compass.height <= viewport.y + viewport.height,
      'North compass protrudes above the drawing viewport.');
    const floorPicker = page.getByRole('combobox', { name: 'Planning floor', exact: true });
    const otherFloor = fixture.floors.find(floor => floor.id !== fixture.activeFloorId);
    const floorGeometry = await page.evaluate(() => {
      const scene = window.bandPlanner.getScene();
      return { rooms: scene.rooms.map(room => ({ id: room.id, rect: room.rect })).sort((a, b) => a.id.localeCompare(b.id)),
        furniture: scene.furniture, controls: window.bandPlanner.getProject().legacy.controls };
    });
    await floorPicker.selectOption(otherFloor.id);
    assert.equal(await page.evaluate(() => window.bandPlanner.getScene().rooms.length), 0);
    await floorPicker.selectOption(fixture.activeFloorId);
    assert.deepEqual(await page.evaluate(() => {
      const scene = window.bandPlanner.getScene();
      return { rooms: scene.rooms.map(room => ({ id: room.id, rect: room.rect })).sort((a, b) => a.id.localeCompare(b.id)),
        furniture: scene.furniture, controls: window.bandPlanner.getProject().legacy.controls };
    }), floorGeometry,
      'Planning-floor navigation changed saved geometry.');
    for (const [id, label] of [['frontCorr', 'Front corridor'], ['backCorr', 'Rear corridor'], ['sideCorr', 'Side corridor']]) {
      const band = page.locator(`#roomPlan [data-perimeter-control="${id}"]`);
      assert.equal(await band.count(), 1, `${label} cannot be selected on the canvas.`);
      const before = await page.evaluate(() => window.bandPlanner.exportProject());
      if (id === 'sideCorr') { await band.focus(); await band.press('Enter'); }
      else await band.click();
      await page.getByRole('button', { name: `Remove ${label.toLowerCase()}…`, exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await page.evaluate(() => window.bandPlanner.exportProject()), before);
      await page.getByRole('button', { name: `Remove ${label.toLowerCase()}…`, exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Remove corridor', exact: true }).click();
      assert.equal(await page.evaluate(id => window.bandPlanner.getProject().legacy.controls[id].value, id), '0');
      assert.equal(await band.count(), 0, `${label} remains drawn after removal.`);
      const after = await page.evaluate(() => window.bandPlanner.getProject());
      const previous = JSON.parse(before);
      assert.equal(after.revision, previous.revision + 1, 'Removal must be one Undo step.');
      const placements = plan => Object.fromEntries(plan.placed.map(room => [room.req.id, room]));
      assert.deepEqual(placements(after.legacy.context.plan), placements(previous.legacy.context.plan), 'Removing a band moved existing rooms.');
      assert.deepEqual(after.legacy.context.plan.furniture, previous.legacy.context.plan.furniture, 'Removing a band moved furniture.');
      assert.deepEqual(after.floors.find(floor => floor.id === otherFloor.id),
        previous.floors.find(floor => floor.id === otherFloor.id), 'Removal changed an inactive floor.');
      await page.locator('.native-design-toolbar').getByRole('button', { name: 'Undo', exact: true }).click();
      assert.deepEqual((await page.evaluate(() => window.bandPlanner.getProject())).legacy, previous.legacy);
      await page.locator('.native-design-toolbar').getByRole('button', { name: 'Redo', exact: true }).click();
      assert.equal(await band.count(), 0);
    }
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await page.waitForFunction(() => !!document.fullscreenElement);
    const fullscreenCompass = await page.locator('.native-design-north').boundingBox();
    const fullscreenViewport = await page.locator('.native-design-viewport').boundingBox();
    assert(fullscreenCompass.y >= fullscreenViewport.y &&
      fullscreenCompass.y + fullscreenCompass.height <= fullscreenViewport.y + fullscreenViewport.height);
    await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click();
    console.log('Perimeter corridors: zero new-project defaults, canvas selection/removal, Cancel, preserved rooms/furniture and exact Undo/Redo passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
