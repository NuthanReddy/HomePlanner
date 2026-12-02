'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5175';

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const failures = [];
  // This component fixture needs no account API. Never fall through to Vite's live proxy.
  await context.route('**/api/v1/**', route => route.fulfill({
    status: 401, contentType: 'application/json', body: '{"detail":"Isolated component fixture"}',
  }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  try {
    const legacy = await context.newPage();
    await legacy.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
    await legacy.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0);
    const project = await legacy.evaluate(() => JSON.parse(window.HomePlanner.exportProject()));
    const classicLegacyBackup = structuredClone(project);
    for (const legacyState of [classicLegacyBackup.legacy, ...classicLegacyBackup.floors.map(floor => floor.legacy)]) {
      for (const key of ['corridorCount', 'corridorW', 'corridorD']) delete legacyState.controls[key];
    }
    const classicImported = await legacy.evaluate(backup => {
      window.HomePlanner.replaceProject(backup);
      return JSON.parse(window.HomePlanner.exportProject());
    }, classicLegacyBackup);
    assert.deepEqual(classicImported, classicLegacyBackup, 'Classic import added absent optional corridor controls.');
    await legacy.close();
    const page = await context.newPage();
    await page.routeWebSocket('**/*', socket => socket.close());
    page.on('pageerror', error => failures.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden = true;
      const host = document.createElement('main');
      host.style.cssText = 'padding:16px;max-width:1200px;margin:auto';
      document.body.append(host);
      window.nativeCache = { document: project };
      window.nativeRoot = DOM.createRoot(host);
      window.nativeRoot.render(React.createElement(NativeDesign, {
        cache: window.nativeCache, onPlannerChange: planner => { window.nativePlanner = planner; },
      }));
    }, project);
    await page.waitForFunction(() => !!document.querySelector('#hp-editor-object-select')).catch(async error => {
      throw new Error(`${error.message}\n${await page.evaluate(() => document.body.innerText)}\n${failures.join('\n')}`);
    });
    await page.waitForFunction(() => window.nativePlanner && document.querySelector('#roomPlan').getAttribute('viewBox') !== '0 0 800 560');
    await page.getByText('Project files', { exact: true }).click();
    const baseline = await page.evaluate(() => window.nativePlanner.exportProject());
    const viewport = await page.evaluate(() => {
      const svg = document.querySelector('#roomPlan');
      const box = svg.getBoundingClientRect();
      const rectangles = [...svg.querySelectorAll(':scope > rect:not(:first-child)')]
        .map(node => node.getBoundingClientRect());
      const width = Math.max(...rectangles.map(rect => rect.right)) - Math.min(...rectangles.map(rect => rect.left));
      const height = Math.max(...rectangles.map(rect => rect.bottom)) - Math.min(...rectangles.map(rect => rect.top));
      return { y: box.y, height: box.height, occupancy: Math.max(width / box.width, height / box.height) };
    });
    assert(viewport.y < 180, `Plan starts too low: ${viewport.y}px`);
    assert(viewport.height >= 420, `Plan viewport too short: ${viewport.height}px`);
    assert(viewport.occupancy > .82, `Fit leaves the actual floor plate too small: ${viewport.occupancy}`);
    assert.equal(await page.locator('.native-design-plan-caption').textContent(),
      await page.locator('#roomPlan > text').last().textContent(), 'The renderer envelope/warning caption was lost during fit.');

    const library = page.getByRole('button', { name: 'Rooms & settings', exact: true });
    if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
    await page.getByRole('button', { name: 'Expand Bedroom settings', exact: true }).click();
    await page.locator('#bedMaxW').fill('12.75');
    await page.getByRole('button', { name: 'Components', exact: true }).click();
    await page.getByRole('button', { name: 'Rooms', exact: true }).click();
    assert.equal(await page.locator('#bedMaxW').inputValue(), '12.75', 'Library navigation lost an unapplied draft.');
    await page.locator('#bedMaxW').press('Escape');
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), baseline,
      'Camera, disclosures, or library navigation authored the project.');

    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({
      kind: 'room', id: `${project.activeFloorId}:bed-1`,
    }));
    const frame = await page.locator('.native-design-canvas').boundingBox();
    const palette = await page.locator('.native-design-library').boundingBox();
    const camera = await page.locator('.native-design-toolbar').boundingBox();
    const compass = await page.locator('.native-design-north').boundingBox();
    const cameraViewport = await page.locator('.native-design-viewport').boundingBox();
    assert(palette.x >= frame.x && palette.x - frame.x < 20, 'Tools are not inside the canvas top-left.');
    assert(camera.x + camera.width <= frame.x + frame.width && frame.x + frame.width - camera.x - camera.width < 20,
      'Camera controls are not aligned to the canvas right.');
    assert(camera.y + camera.height <= cameraViewport.y + cameraViewport.height,
      'Camera controls cover the status text below the viewport.');
    assert(compass.x > frame.x + frame.width / 2 && compass.y - cameraViewport.y >= 0 &&
      compass.y - cameraViewport.y < 20, 'Compass is not inside the viewport top-right.');
    assert(await page.locator('.library-add [data-plan-tool-icon]').count() > 0, 'Room tools have no icons.');
    assert(await page.locator('.native-design-saved button').count() > 0, 'Saved objects are missing.');
    for (const fullscreen of [false, true]) {
      if (fullscreen) {
        await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
        await page.waitForFunction(() => !!document.fullscreenElement);
      }
      await page.getByRole('button', { name: 'Delete selected…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Delete this room?', exact: true });
      await dialog.waitFor();
      const surface = await dialog.evaluate(node => {
        const box = node.getBoundingClientRect();
        return { background: getComputedStyle(node).backgroundColor,
          front: node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
          insideFullscreen: !document.fullscreenElement || document.fullscreenElement.contains(node) };
      });
      assert.notEqual(surface.background, 'rgba(0, 0, 0, 0)', 'Confirmation is transparent.');
      assert(surface.front && surface.insideFullscreen, 'Confirmation is behind the plan or outside fullscreen.');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      if (fullscreen) {
        await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click();
        await page.waitForFunction(() => !document.fullscreenElement);
      }
    }
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), baseline,
      'Cancelling a confirmation changed the project.');
    await page.locator('#hp-editor-room-w').fill('-');
    await page.locator('#hp-editor-room-w').press('Backspace');
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), baseline,
      'Deleting field text removed geometry.');
    await page.locator('#hp-editor-room-w').press('Escape');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.getByRole('button', { name: 'Fit plan', exact: true }).click();
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), baseline);

    await page.getByRole('button', { name: 'Pan view', exact: true }).click();
    const svg = page.locator('#roomPlan');
    const cameraBefore = await svg.getAttribute('viewBox');
    const svgBox = await svg.boundingBox();
    await page.mouse.move(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(svgBox.x + svgBox.width / 2 + 35, svgBox.y + svgBox.height / 2 + 15);
    await page.mouse.up();
    assert.notEqual(await svg.getAttribute('viewBox'), cameraBefore, 'Pan did not move the camera.');
    assert.equal(await page.evaluate(() => window.nativePlanner.exportProject()), baseline, 'Pan authored geometry.');
    await svg.focus();
    await svg.press('ArrowRight');
    await svg.press('Escape');
    await page.getByRole('button', { name: 'Fit plan', exact: true }).click();
    const resetCamera = (await svg.getAttribute('viewBox')).split(' ').map(Number);
    assert(resetCamera.every((value, index) => Math.abs(value - Number(cameraBefore.split(' ')[index])) < 1),
      'Fit failed to reset pan to measured geometry.');

    const roomsBefore = await page.evaluate(() => window.nativePlanner.getScene().rooms.filter(room => !room.derivedSpace).map(room => ({ id: room.id, rect: room.rect })));
    const livingCountBefore = await page.locator('#livingCount').inputValue();
    const livingSummaryBefore = await page.locator('#livingCountEcho').textContent();
    const revision = () => page.evaluate(() => window.nativeCache.document.revision);
    const undo = () => page.locator('.native-design-toolbar').getByRole('button', { name: 'Undo', exact: true }).click();
    const beforeRoomAdd = await revision();
    await page.getByRole('button', { name: 'Add Living / Dining', exact: true }).click();
    assert.equal(await revision(), beforeRoomAdd + 1, 'Room tile click did not add exactly once.');
    assert.equal(await page.evaluate(() => window.nativePlanner.getScene().rooms.filter(room => !room.derivedSpace).length), roomsBefore.length + 1,
      'Room tile click changed the programme but did not place its room.');
    for (const room of roomsBefore) {
      const actual = await page.evaluate(id => window.nativePlanner.getScene().rooms.find(room => room.id === id)?.rect, room.id);
      assert.deepEqual(actual, room.rect, 'Room addition moved an existing room.');
    }
    await undo();
    assert.equal(await page.locator('#livingCount').inputValue(), livingCountBefore, 'Undo restored rooms but not the committed room quantity.');
    assert.equal(await page.locator('#livingCountEcho').textContent(), livingSummaryBefore, 'Undo left a stale room quantity on the add tile.');
    const beforeRoomDrop = await revision();
    await page.getByRole('button', { name: 'Add Living / Dining', exact: true }).dragTo(svg);
    assert.equal(await revision(), beforeRoomDrop + 1, 'Full room tile drag/drop did not add exactly once.');
    assert.equal(await page.evaluate(() => window.nativePlanner.getScene().rooms.filter(room => !room.derivedSpace).length), roomsBefore.length + 1,
      'Room tile drop changed the programme but did not place its room.');
    for (const room of roomsBefore) {
      const actual = await page.evaluate(id => window.nativePlanner.getScene().rooms.find(room => room.id === id)?.rect, room.id);
      assert.deepEqual(actual, room.rect, 'Room drop moved an existing room.');
    }
    await undo();

    await page.evaluate(() => window.nativePlanner.execute({ type: 'add-floor' }));
    await page.getByText('This floor has no rooms yet.', { exact: false }).waitFor();
    assert(await page.locator('#roomPlan > rect').count() > 1, 'Empty floor lost its rendered plate.');
    await undo();
    assert.equal(await page.getByText('This floor has no rooms yet.', { exact: false }).count(), 0);

    const legacyBackup = structuredClone(project);
    legacyBackup.name = 'Legacy backup without corridor controls';
    for (const legacy of [legacyBackup.legacy, ...legacyBackup.floors.map(floor => floor.legacy)]) {
      for (const key of ['corridorCount', 'corridorW', 'corridorD']) delete legacy.controls[key];
    }
    await page.locator('.native-design input[type="file"]').setInputFiles({
      name: 'legacy-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacyBackup)),
    });
    await page.waitForFunction(() => window.nativePlanner.getProject().name === 'Legacy backup without corridor controls',
      null, { timeout: 5000 }).catch(async error => {
      throw new Error(`${error.message}\n${await page.locator('.native-design > [role="alert"]').allTextContents()}`);
    });
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.nativePlanner.exportProject())), legacyBackup,
      'Import added optional corridor defaults or changed legacy geometry.');

    if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
    await page.getByRole('button', { name: 'Components', exact: true }).click();
    await page.locator('#componentPicker').selectOption('chair');
    const chair = page.locator('.component-item[data-component="chair"]');
    const hostRoom = page.locator('#roomPlan .room-draggable[data-room-id="bed-1"]').last();
    const roomBox = await hostRoom.boundingBox();
    const target = { x: roomBox.x + roomBox.width * .75, y: roomBox.y + roomBox.height * .65 };
    const furnitureBefore = await page.evaluate(() => window.nativeCache.document.legacy.context.plan.furniture);
    const beforeClick = await revision();
    await chair.click();
    await page.mouse.click(target.x, target.y);
    const created = await page.evaluate(ids => window.nativeCache.document.legacy.context.plan.furniture.find(item => !ids.includes(item.id)),
      furnitureBefore.map(item => item.id));
    assert(created, `Component click placement failed: ${await page.locator('#componentStatus').textContent()}`);
    assert.equal(await revision(), beforeClick + 1, 'Component click placement authored more than one revision.');
    const placed = page.locator(`#roomPlan .room-furniture[data-room-id="${created.id}"]`);
    const chairBox = await placed.boundingBox();
    const center = { x: chairBox.x + chairBox.width / 2, y: chairBox.y + chairBox.height / 2 };
    await page.mouse.click(center.x, center.y);
    assert((await page.locator('#hp-editor-selected-id').textContent()).endsWith(created.id), 'Clicking the component did not select it.');
    await page.waitForFunction(id => !!document.querySelector(`g[data-room-id="${id}"][data-editor-selected=true]`), created.id);
    const beforeDrag = await revision();
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 8, center.y + 3, { steps: 3 });
    assert.equal(await revision(), beforeDrag, 'Component drag preview authored geometry.');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await revision(), beforeDrag, 'Escape committed a component drag.');
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 8, center.y + 3, { steps: 3 });
    await page.mouse.up();
    assert.equal(await revision(), beforeDrag + 1, 'Component drag failed or authored more than once.');
    await undo();
    const restored = await page.evaluate(id => window.nativeCache.document.legacy.context.plan.furniture.find(item => item.id === id), created.id);
    assert.deepEqual(restored, created, 'Undo did not restore the exact component.');
    await undo();
    const beforeDrop = await revision();
    if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
    const dropRoomBox = await hostRoom.boundingBox();
    const dropTarget = { x: dropRoomBox.x + dropRoomBox.width * .75, y: dropRoomBox.y + dropRoomBox.height * .65 };
    const tileBox = await chair.boundingBox();
    const tileCenter = { x: tileBox.x + tileBox.width / 2, y: tileBox.y + tileBox.height / 2 };
    await page.mouse.move(tileCenter.x, tileCenter.y);
    await page.mouse.down();
    await page.mouse.move(tileCenter.x + 12, tileCenter.y + 12, { steps: 3 });
    await page.waitForFunction(() => document.querySelector('#native-design-library').hidden);
    await page.mouse.move(dropTarget.x, dropTarget.y, { steps: 3 });
    await page.mouse.up();
    assert.equal(await revision(), beforeDrop + 1, `Component drag/drop failed: ${await page.locator('#componentStatus').textContent()}`);
    assert.equal(await page.evaluate(() => window.nativeCache.document.legacy.context.plan.furniture.length), furnitureBefore.length + 1);
    await undo();

    await page.evaluate(() => { window.libraryTile = document.querySelector('[data-room-source="livingCount"]'); });
    const replacement = { ...project, name: 'Isolated reimport check' };
    await page.locator('.native-design input[type="file"]').setInputFiles({
      name: 'reimport.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replacement)),
    });
    await page.waitForFunction(() => window.nativePlanner.getProject().name === 'Isolated reimport check');
    assert(await page.evaluate(() => window.libraryTile === document.querySelector('[data-room-source="livingCount"]')),
      'Import replaced the palette DOM and detached its handlers.');
    assert.equal(await page.locator('#componentStatus').count(), 1, 'Placement feedback is duplicated.');
    if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
    await page.getByRole('button', { name: 'Rooms', exact: true }).click();
    const afterImport = await revision();
    await page.getByRole('button', { name: 'Add Living / Dining', exact: true }).click();
    assert.equal(await revision(), afterImport + 1, 'Room tile handlers stopped working after valid JSON import.');
    await undo();

    const multiFloorBackup = await page.evaluate(() => {
      const planner = window.nativePlanner, first = planner.getProject().activeFloorId;
      planner.execute({ type: 'add-floor', copyFromId: first });
      planner.execute({ type: 'select-floor', id: first });
      return JSON.parse(planner.exportProject());
    });
    multiFloorBackup.name = 'Independent legacy floors';
    for (const legacy of [multiFloorBackup.legacy, ...multiFloorBackup.floors.map(floor => floor.legacy)])
      for (const key of ['corridorCount', 'corridorW', 'corridorD']) delete legacy.controls[key];
    await page.locator('.native-design input[type="file"]').setInputFiles({
      name: 'legacy-floors.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(multiFloorBackup)),
    });
    await page.waitForFunction(() => window.nativePlanner.getProject().name === 'Independent legacy floors');
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.nativePlanner.exportProject())), multiFloorBackup);
    const second = multiFloorBackup.floors[1];
    await page.evaluate(id => window.nativePlanner.execute({ type: 'select-floor', id }), second.id);
    assert.deepEqual(await page.evaluate(() => window.nativePlanner.getProject().legacy), second.legacy,
      'Floor switch authored optional controls on an inactive legacy floor.');
    await page.evaluate(id => window.nativePlanner.execute({ type: 'select-floor', id }), multiFloorBackup.activeFloorId);
    const afterFloorSwitch = await page.evaluate(() => JSON.parse(window.nativePlanner.exportProject()));
    await page.getByRole('button', { name: 'Add Corridor', exact: true }).click();
    assert.equal(await page.evaluate(() => window.nativePlanner.getProject().legacy.controls.corridorCount.value), '1');
    const addedCorridor = await page.evaluate(() => JSON.parse(window.nativePlanner.exportProject()));
    await undo();
    const afterCorridorUndo = await page.evaluate(() => JSON.parse(window.nativePlanner.exportProject()));
    assert.deepEqual(afterCorridorUndo.legacy, afterFloorSwitch.legacy,
      'Undo did not restore the original absent corridor controls.');
    assert.deepEqual(afterCorridorUndo.floors, afterFloorSwitch.floors,
      'Corridor edit or Undo changed independent floor data.');
    await page.locator('.native-design-toolbar').getByRole('button', { name: 'Redo', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.nativePlanner.getProject().legacy), addedCorridor.legacy);
    await undo();

    if (process.env.HOMEPLANNER_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.HOMEPLANNER_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR, 'editor-desktop.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    if (await library.getAttribute('aria-expanded') === 'true') await library.click();
    const properties = page.getByRole('button', { name: 'Properties', exact: true });
    if (await properties.getAttribute('aria-expanded') === 'true') await properties.click();
    const mobile = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, viewport: innerWidth,
      height: document.querySelector('#roomPlan').getBoundingClientRect().height,
    }));
    assert.equal(mobile.width, mobile.viewport, 'Mobile editor horizontally overflows.');
    assert(mobile.height >= 360, `Mobile canvas is too short: ${mobile.height}px.`);
    await library.click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const overflow = await page.locator('.native-design-library').evaluate(node => node.scrollWidth > node.clientWidth);
    assert.equal(overflow, false, 'Settings panel has a horizontal scrollbar.');
    const mobilePalette = await page.locator('.native-design-library').boundingBox();
    const mobileCamera = await page.locator('.native-design-toolbar').boundingBox();
    assert(mobilePalette.y + mobilePalette.height <= mobileCamera.y, 'Camera controls cover mobile palette inputs.');
    assert.equal(await page.locator('.native-design-library').evaluate(node => getComputedStyle(node).backgroundColor),
      'rgb(255, 255, 255)', 'The palette allows plan labels to show through.');
    if (process.env.HOMEPLANNER_SCREENSHOT_DIR)
      await page.screenshot({ path: path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR, 'editor-mobile.png'), fullPage: true });
    assert.deepEqual(failures, [], 'Browser runtime errors.');
    console.log('Native editor workbench: fitted canvas, preserved drafts, scoped keys, camera pan, room addition, component click/drag/drop, legacy corridor imports, independent floor preservation, exact Undo/Redo, and responsive panels passed.');
    const smoke = eval(`(${fs.readFileSync(path.join(__dirname, 'native-design-browser.js'), 'utf8')})`);
    console.log('Existing native editor regression:', await smoke(page));
  } finally {
    await context.close();
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
