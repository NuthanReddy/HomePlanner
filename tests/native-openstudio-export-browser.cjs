'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await context.route('**/api/v1/**', route => route.fulfill({ status: 401, body: '{}' }));
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.HomePlanner?.getScene()?.rooms.length);
    const project = await page.evaluate(() => {
      window.HomePlanner.execute({ type: 'add-floor', copyFromId: window.HomePlanner.getProject().activeFloorId,
        name: 'Handoff upper floor' });
      return JSON.parse(window.HomePlanner.exportProject());
    });
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden = true;
      const host = document.createElement('main'); document.body.append(host);
      DOM.createRoot(host).render(React.createElement(NativeDesign, {
        cache: { document: project }, onPlannerChange: planner => { window.exportPlanner = planner; },
      }));
    }, project);
    await page.waitForFunction(() => !!window.exportPlanner?.getScene());
    const roomId = await page.evaluate(() => window.exportPlanner.getScene().rooms.find(r => !r.derivedSpace).id);
    const properties = page.getByRole('button', { name: 'Properties', exact: true });
    if (await properties.getAttribute('aria-expanded') !== 'true') await properties.click();
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind: 'room', id: roomId }));
    const width = page.locator('#hp-editor-room-w');
    const draft = String(Number(await width.inputValue()) + .125);
    await width.fill(draft);
    const before = await page.evaluate(() => window.exportPlanner.exportProject());
    await page.locator('.native-design-files > summary').click();
    await page.getByText('EnergyPlus / OpenStudio geometry handoff', { exact: true }).click();
    const pending = page.waitForEvent('download').catch(async error => {
      throw new Error(`${error.message}\nExporter alerts: ${await page.getByRole('alert').allTextContents()}`);
    });
    await page.getByRole('button', { name: 'Export OpenStudio geometry handoff', exact: true }).click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), 'homeplanner-openstudio.rb');
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const script = Buffer.concat(chunks).toString('utf8');
    const payload = JSON.parse(script.split('__END__\n')[1]);
    assert.equal(payload.report.status, 'geometry-only-not-simulation-ready');
    assert.equal(payload.report.source.projectId, project.id);
    assert.equal(payload.report.source.revision, project.revision);
    assert(payload.report.parts.length > 0);
    assert.equal(new Set(payload.report.parts.map(part => part.floorId)).size, 2);
    assert(payload.report.missingInputs.length > 0);
    assert.deepEqual(payload.drawing, await page.evaluate(() => window.exportPlanner.getDrawingScene()));
    assert.equal(await page.evaluate(() => window.exportPlanner.exportProject()), before);
    assert.equal(await width.inputValue(), draft, 'Export replaced an unapplied properties draft.');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ download: download.suggestedFilename(), floors: 2, rooms: payload.report.rooms.length,
      parts: payload.report.parts.length, unchangedProject: true, sourceSnapshotRetained: true, draftRetained: true }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
