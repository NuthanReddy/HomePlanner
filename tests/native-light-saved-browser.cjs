'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const { createFixture } = require('./fixtures/drawing-fixtures.cjs');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';
const copy = value => JSON.parse(JSON.stringify(value));

async function main() {
  const project = createFixture('multiple-floors').project;
  for (const floor of project.floors) floor.legacy.context.plate.sitePlot = { x: -1, y: -2, w: 12, h: 12 };
  const study = project.floors[1].legacy.context.plan.placed[1], r = study.carpet;
  study.outline = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h * .4 }, { x: r.x + r.w * .6, y: r.y + r.h * .4 },
    { x: r.x + r.w * .6, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  project.floors[0].legacy.context.plan.placed.push({
    req: { id: 'lift', type: 'lift', label: 'Reserved lift', reserveFootprint: true },
    module: { x: 1.5, y: 2, w: 1, h: 1 },
    carpet: { x: 1.56, y: 2.06, w: .88, h: .88 }
  });
  project.legacy = copy(project.floors[0].legacy);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await context.route('**/api/v1/**', route => route.fulfill({
    status: 401, contentType: 'application/json', body: '{"detail":"Isolated fixture"}'
  }));
  await context.route('**/__analysis-fixture.json', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify(project)
  }));
  try {
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(`${origin}/tests/fixtures/native-analysis-browser.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#light-whole-house').waitFor();
    const before = await page.evaluate(() => window.__analysisFixture.planner.exportProject());
    const state = () => page.evaluate(() => document.getElementById('workspaceLightStudy').lightController.getState());
    const run = async () => {
      await page.locator('#light-whole-house').click();
      await page.waitForFunction(() => !document.getElementById('workspaceLightStudy').lightController.getState().busy);
      return state();
    };
    const result = await run();
    assert.equal(result.error, '');
    assert.notEqual(result.result.status, 'blocked', JSON.stringify(result.result.findings));
    assert.equal(result.result.config.workplanes.length, result.inventory.rooms.length);
    assert.equal(new Set(result.result.config.workplanes.map(plane => plane.room.floorId)).size, 2);
    assert.equal(result.result.context.status, 'unknown-context');
    assert(result.result.sky.sensorResults.every(row => row.cosineWeightedSkyAccess === null));
    assert(result.result.sky.sensorResults.every(row => Number.isFinite(row.modeledCosineWeightedSkyAccess)));
    for (const room of result.inventory.rooms) {
      const sensors = result.result.sensors.filter(sensor => sensor.room.entityId === room.ref.entityId);
      assert(sensors.length > 0, `Missing ${room.label}`);
      assert(Math.abs(sensors.reduce((area, sensor) => area + sensor.areaWeightM2, 0) - room.usableAreaM2) < 1e-8,
        `Wrong usable area for ${room.label}`);
    }
    assert.match(result.message, /numerical grid spacing.*limited spatial resolution/i);
    assert.equal(await page.locator('#light-room, #light-input-section-rooms').count(), 0);
    await page.locator('#light-viewport img').waitFor();
    assert(await page.locator('#light-viewport img').evaluate(image => image.complete && image.naturalWidth > 0));
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), before);
    await page.evaluate(() => {
      const controller = document.getElementById('workspaceLightStudy').lightController;
      controller.runWholeHouse(); controller.cancel();
    });
    assert.equal((await state()).result, null);
    const replacement = JSON.parse(before);
    replacement.windowEdits['ground:living-window'] = { openFraction: .2 };
    await page.evaluate(project => window.__analysisFixture.planner.importProject(JSON.stringify(project)), replacement);
    assert.equal((await state()).result, null);
    assert.equal((await run()).error, '');
    await page.locator('#light-clear').click();
    assert.equal((await state()).result, null);
    replacement.floors[1].legacy.context = null;
    await page.evaluate(project => window.__analysisFixture.planner.importProject(JSON.stringify(project)), replacement);
    const blocked = await run();
    assert.equal(blocked.error, '');
    assert.equal(blocked.result.status, 'blocked');
    assert.equal(blocked.result.progress.processedRays, 0);
    assert.match(blocked.displayStatus.message, /Upper studio floor.*no current layout geometry/i);
    assert.equal(await page.locator('#light-reading-guide').evaluate(node => node.open), true);
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('Saved edited multi-floor Light: exact L-region/lift/passages, unknowns, cancellation, replacement, clear and missing-floor blocker passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
