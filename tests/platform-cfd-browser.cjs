'use strict';
// Disposable real account/API/compiler workflow; never uses the user's database or an engine.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { inputs, fillBrowser } = require('./fixtures/planner-cfd-fixtures.cjs');

async function runNativeCfdBrowser(browser, baseURL, apiURL) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
  const page = await context.newPage(), errors = [], cfdRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/cfd/')) cfdRequests.push({
      url: request.url(), method: request.method(), headers: request.headers(), body: request.postDataJSON(),
    });
  });
  page.on('dialog', dialog => dialog.accept());
  const endpoint = path => `${apiURL}/api/v1${path}`;
  const origin = { Origin: baseURL };
  try {
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    // Forward the actual same-origin native routes only to our disposable API, never the live dev database.
    await context.route('**/api/v1/**', async route => {
      const incoming = new URL(route.request().url());
      const response = await route.fetch({ url: `${apiURL}${incoming.pathname}${incoming.search}` });
      await route.fulfill({ response });
    });
    const issued = await context.request.post(endpoint('/auth/challenges'), {
      headers: origin, data: { phone: `+120255501${String(Math.floor(Math.random() * 100)).padStart(2, '0')}` },
    });
    assert.equal(issued.status(), 202);
    const verified = await context.request.post(endpoint('/auth/verify'), {
      headers: origin, data: { challenge_id: (await issued.json()).challenge_id, code: '123456' },
    });
    assert.equal(verified.status(), 200);
    const account = await verified.json(), headers = { ...origin, 'X-CSRF-Token': account.csrf_token };
    const created = await context.request.post(endpoint('/projects'), {
      headers, data: { name: `Isolated native CFD ${Date.now()}` },
    });
    assert.equal(created.status(), 201);
    const record = await created.json();
    const legacy = await context.newPage();
    await legacy.goto(`${baseURL}/index.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await legacy.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0);
    const fixture = await legacy.evaluate(() => JSON.parse(window.HomePlanner.exportProject()));
    await legacy.close();
    fixture.nativeCfdPreservation = { unknown: [null, 0, false], source: 'synthetic browser fixture, not a measured building' };
    await page.goto(`${baseURL}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button').filter({ has: page.getByText(record.name, { exact: true }) }).click();
    const workspace = name => page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name, exact: true }).click();
    await workspace('Design');
    await page.locator('.native-design input[type="file"]').setInputFiles({
      name: 'synthetic-cfd.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
    });
    await page.waitForFunction(() => document.querySelector('#roomPlan')?.innerHTML.length > 100);
    await workspace('Analyze');
    await page.getByRole('navigation', { name: 'Analyze sections' }).getByRole('button', { name: 'Pressure / CFD', exact: true }).click();
    const host = page.locator('#workspaceCfd');
    await page.waitForFunction(() => !!document.getElementById('workspaceCfd')?.homePlannerCFD);
    assert.equal(await page.evaluate(() => !!window.HomePlanner), false);
    assert.equal(cfdRequests.length, 0, 'Native mount/navigation must not make CFD requests');
    assert.equal(await host.locator('[data-cfd-action="run"]').isDisabled(), true);
    const roomId = await page.evaluate(() => {
      const controller = document.getElementById('workspaceCfd').homePlannerCFD;
      for (const room of controller.getState().inventory.rooms) {
        if (room.service) continue;
        controller.selectRoom(room.id);
        if (!controller.getState().inventory.findings.length) return room.id;
      }
      return null;
    });
    assert.ok(roomId, 'The complete current Room Planner fixture must have a supported enclosure');
    await host.locator('[data-cfd-room]').selectOption(roomId);
    const initial = await page.evaluate(() => document.getElementById('workspaceCfd').homePlannerCFD.getState());
    assert.deepEqual(initial.inventory.findings, []);
    await fillBrowser(host, inputs(initial.inventory.geometry));
    assert.equal((await (await context.request.get(endpoint(`/projects/${record.id}/design`))).json()).document, null);
    const prepare = async expectedVersion => {
      const event = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/projects/${record.id}/cfd/prepare`));
      await host.locator('[data-cfd-action="prepare"]').click();
      const response = await event, body = await response.json();
      assert.equal(response.status(), 200, JSON.stringify(body));
      await page.waitForFunction(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().status === 'prepared');
      assert.equal(body.native_context.project_id, record.id);
      assert.equal(body.native_context.design_version, expectedVersion);
      assert.equal(body.native_context.scope, 'design-working-copy');
      assert.equal(body.manifest.source.projectId, fixture.id);
      assert.deepEqual(body.manifest.geometry, initial.inventory.geometry);
      assert.equal(body.manifest.runtimeVerification, 'pending');
      return body;
    };
    const first = await prepare(0);
    assert.match(await host.locator('[data-cfd-binding]').innerText(), /saved Design version 0/);
    const downloadEvent = page.waitForEvent('download');
    await host.locator('[data-cfd-action="download"]').click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'homeplanner-openfoam-case.zip');
    const inspect = spawnSync(process.env.HOMEPLANNER_PLATFORM_PYTHON || '.\\.venv-platform\\Scripts\\python.exe', [
      '-B', '-c', 'import sys,json,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({k:json.loads(z.read(k)) for k in ("manifest.json","request.json","native-context.json")}))',
      await download.path(),
    ], { encoding: 'utf8' });
    assert.equal(inspect.status, 0, inspect.stderr);
    const archive = JSON.parse(inspect.stdout);
    assert.deepEqual(archive['manifest.json'], first.manifest);
    assert.deepEqual(archive['native-context.json'], first.native_context);
    assert.equal(archive['request.json'].source.projectId, fixture.id);
    await host.locator('[data-cfd-action="checkEngine"]').click();
    await page.waitForFunction(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().engine.status !== 'checking');
    assert.match(await host.locator('[data-cfd-engine]').innerText(), /account ownership/);
    assert.equal(await host.locator('[data-cfd-action="run"]').isDisabled(), true);
    assert.equal(await host.locator('[data-cfd-output]').isVisible(), false);
    const form = await page.evaluate(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().form);
    await host.locator('[data-cfd-action="save"]').click();
    await page.getByRole('button', { name: 'Save Design', exact: true }).click();
    await page.getByText('Saved Design version 1; unapplied fields are not included', { exact: true }).waitFor();
    await page.waitForFunction(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().manifest === null);
    assert.deepEqual(await page.evaluate(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().form), form);
    const saved = await (await context.request.get(endpoint(`/projects/${record.id}/design`))).json();
    assert.deepEqual(saved.document.nativeCfdPreservation, fixture.nativeCfdPreservation);
    assert.deepEqual(saved.document.legacy, fixture.legacy);
    assert.equal(saved.document.id, fixture.id);
    assert.equal(saved.document.environment.coupledCfd.scenarios[0].scenario.air.pressurePa, 101325);
    await prepare(1);
    const external = structuredClone(saved.document);
    external.nativeCfdPreservation.external = 'concurrent saved metadata';
    const changed = await context.request.post(endpoint(`/projects/${record.id}/design`), {
      headers, data: { expected_version: 1, document: external },
    });
    assert.equal(changed.status(), 200);
    const stale = page.waitForResponse(response => response.url().endsWith(`/projects/${record.id}/cfd/prepare`));
    await host.locator('[data-cfd-action="prepare"]').click();
    assert.equal((await stale).status(), 409);
    await page.waitForFunction(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().status === 'failed');
    assert.match(await host.locator('[data-cfd-status]').innerText(), /Saved Design changed/);
    assert.deepEqual(await page.evaluate(() => document.getElementById('workspaceCfd').homePlannerCFD.getState().form), form);
    assert.equal(await host.locator('[data-cfd-action="download"]').isDisabled(), true);
    assert.equal((await (await context.request.get(endpoint(`/projects/${record.id}/design`))).json()).version, 2);
    assert.ok(cfdRequests.every(request => new URL(request.url).pathname.startsWith(`/api/v1/projects/${record.id}/cfd/`)));
    assert.ok(cfdRequests.filter(request => request.method === 'POST').every(request =>
      request.headers['x-csrf-token'] === account.csrf_token && request.body.scope === 'design-working-copy'));
    assert.equal(cfdRequests.some(request => /\/(runtime|jobs)(\/|$)/.test(new URL(request.url).pathname)), false);
    await page.setViewportSize({ width: 390, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    return { authenticatedNativeApi: true, actualCompiler: true, boundCaseZip: true,
      workingCopyIdsPreserved: true, saveVersionInvalidatesCase: true, concurrentSaveRejected: true,
      draftsRetained: true, noEngineExecution: true, mobileFits: true };
  } catch (error) {
    throw new Error(`${error.message}\nBrowser errors: ${errors.join('; ')}\n${(await page.locator('body').innerText()).slice(0, 10000)}`, { cause: error });
  } finally { await context.close(); }
}

module.exports = { runNativeCfdBrowser };
if (require.main === module) {
  const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
  (async () => {
    const browser = await chromium.launch({ channel: process.env.HOMEPLANNER_BROWSER_CHANNEL || 'msedge' });
    try {
      console.log(JSON.stringify(await runNativeCfdBrowser(browser,
        process.env.HOMEPLANNER_PLATFORM_URL || 'http://127.0.0.1:5176',
        process.env.HOMEPLANNER_FIXTURE_API || 'http://127.0.0.1:8004'), null, 2));
    } finally { await browser.close(); }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
