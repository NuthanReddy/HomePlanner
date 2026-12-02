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
      const ground = window.HomePlanner.getProject().activeFloorId;
      window.HomePlanner.execute({ type: 'add-floor', name: 'Ground floor' });
      window.HomePlanner.execute({ type: 'select-floor', id: ground });
      const project = JSON.parse(window.HomePlanner.exportProject());
      project.floors.find(floor => floor.id === ground).name = 'Floor 1';
      project.floors.reverse();
      return project;
    });
    await page.goto(`${origin}/platform.html`);
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden = true;
      const host = document.createElement('main');
      document.body.append(host);
      window.emptyFloorCache = { document: project };
      DOM.createRoot(host).render(React.createElement(NativeDesign, {
        cache: window.emptyFloorCache, onPlannerChange: planner => { window.emptyFloorPlanner = planner; },
      }));
    }, fixture);
    await page.waitForFunction(() => !!window.emptyFloorPlanner || document.body.textContent.includes('Editor unavailable'));
    assert(await page.evaluate(() => !!window.emptyFloorPlanner),
      await page.locator('body').innerText());
    const ground = fixture.floors.find(floor => floor.name === 'Ground floor');
    const before = await page.evaluate(() => {
      const project = window.emptyFloorPlanner.getProject();
      return { revision: project.revision, legacy: project.legacy };
    });
    await page.getByRole('combobox', { name: 'Planning floor', exact: true }).selectOption(ground.id);
    const state = await page.evaluate(() => ({
      active: window.emptyFloorPlanner.getProject().activeFloorId,
      rooms: window.emptyFloorPlanner.getScene()?.rooms.length,
      text: document.querySelector('#roomPlan').textContent,
      error: [...document.querySelectorAll('.native-design > [role=alert]')].map(node => node.textContent),
    }));
    assert.equal(state.active, ground.id, JSON.stringify(state));
    assert.equal(state.rooms, 0, JSON.stringify(state));
    assert.deepEqual(state.error, []);
    await page.getByText('This floor has no rooms yet.', { exact: false }).waitFor();
    assert.equal(await page.locator('#roomPlan [data-room-id]').count(), 0);
    await page.getByRole('combobox', { name: 'Planning floor', exact: true }).selectOption(fixture.activeFloorId);
    assert.equal(await page.evaluate(() => window.emptyFloorPlanner.getProject().revision), before.revision,
      'Floor navigation was mistakenly captured as a layout edit.');
    assert.deepEqual(await page.evaluate(() => window.emptyFloorPlanner.getProject().legacy), before.legacy,
      'Returning to the populated floor changed its saved layout.');
    console.log('Empty Ground floor: selection, empty plate, no substituted layout and return to saved upper floor passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
