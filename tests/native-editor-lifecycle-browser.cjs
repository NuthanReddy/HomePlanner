'use strict';

const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';
const sourceOrigin = process.env.HOMEPLANNER_BROWSER_SOURCE_ORIGIN || origin;

async function run(browser, assetFailure) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  let project;
  let resolveMaterials;
  const materials = new Promise(resolve => { resolveMaterials = resolve; });
  const requests = [];
  let failedRuntime = false;
  if (assetFailure) {
    await context.route('**/classic/planner-design-runtime.js', async route => {
      if (!failedRuntime) {
        failedRuntime = true;
        if (assetFailure === 'network') {
          await route.abort();
          return;
        }
        if (assetFailure === 'mount') {
          const response = await route.fetch();
          await route.fulfill({ response, body: `${await response.text()}
            (() => {
              const mount = window.HomePlannerDesignRuntime.mount;
              let first = true;
              window.HomePlannerDesignRuntime.mount = (...args) => {
                if (first) { first = false; throw new Error('Isolated transient editor mount failure'); }
                return mount(...args);
              };
            })();` });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'text/javascript',
          body: '// Isolated stale asset: required Design API was not published.' });
      } else await route.continue();
    });
  }
  const site = {
    width: 10, depth: 12, units: 'm', facing: 'N', roads: { N: 12, E: null, S: null, W: null },
    road_units: { N: 'm', E: 'm', S: 'm', W: 'm' }, category: 'B', use: 'res', height_m: 9,
    floor_height_m: 3, floors: 3, stilt: false, tdr: false, compounding: false,
    custom_setbacks: false, setback_front_m: null, setback_rear_m: null, setback_left_m: null,
    setback_right_m: null, split_edge: null, split_fraction: null, latitude: 17.4, longitude: 78.5,
    time_zone: 'Asia/Kolkata', location_source: 'manual', location_accuracy_m: null,
    weather_source: 'location', obstacles: [],
  };
  const costs = {
    land_inr_m2: null, construction_inr_m2: null, stilt_inr_m2: null, land_sro_inr_m2: null,
    registration_percent: null, gst_percent: null, estimate_scope: 'partial', flat_sro_inr_m2: null,
    lrs_mode: null, lrs_rebate: null, brs_mode: null, brs_violated_m2: null, stilt_rate_mode: 'explicit',
  };
  await context.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push({ path, method: route.request().method() });
    let body, status = 200;
    if (path.endsWith('/auth/session')) body = { user_id: 'fixture', csrf_token: 'fixture' };
    else if (path === '/api/v1/projects') body = { items: [{
      id: 'fixture', name: 'Editor Fixture', version: 1, created_at: 1700000000, updated_at: 1700000000,
    }] };
    else if (path.endsWith('/design')) body = { project_id: 'fixture', version: 1, document: project };
    else if (path.endsWith('/workspace')) body = {
      project_id: 'fixture', version: 1, can_undo: false, can_redo: false,
      document: { schema_version: 1, site, costs, materials: await materials },
    };
    else if (path.endsWith('/evaluation')) body = {
      project_id: 'fixture', version: 1,
      feasibility: { status: 'computed', messages: [], gross_area_m2: 120, net_area_m2: 120,
        built_up_m2: 180, usable_m2: 60, floors: 3, effective_road_m: 12 },
      costs: { status: 'prerequisites', messages: [] }, utilization: { status: 'prerequisites', messages: [] },
    };
    else if (path.endsWith('/site/options')) body = { time_zones: [], time_zone_labels: {}, sources: [] };
    else if (path.endsWith('/plot-options')) body = { heights: [9], max_floors: 3, message: '' };
    else { status = 404; body = { detail: 'Not part of isolated editor fixture' }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    const legacy = await context.newPage();
    await legacy.goto(`${sourceOrigin}/index.html`, { waitUntil: 'domcontentloaded' });
    await legacy.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0);
    project = await legacy.evaluate(emptyGround => {
      if (emptyGround) {
        const upper = window.HomePlanner.getProject().activeFloorId;
        window.HomePlanner.execute({ type: 'add-floor', name: 'Ground floor' });
        window.HomePlanner.execute({ type: 'select-floor', id: upper });
        const saved = JSON.parse(window.HomePlanner.exportProject());
        saved.floors.find(floor => floor.id === upper).name = 'Floor 1';
        saved.floors.reverse();
        return saved;
      }
      return JSON.parse(window.HomePlanner.exportProject());
    }, !assetFailure);
    resolveMaterials(await legacy.evaluate(async () =>
      (await import('/src/platform/materials-api.ts')).emptyMaterials()));
    await legacy.close();
    const page = await context.newPage();
    const failures = [];
    const assetRequests = [];
    page.on('pageerror', error => failures.push(error.message));
    page.on('request', request => {
      if (request.url().includes('/classic/')) assetRequests.push(new URL(request.url()).pathname);
    });
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    if (!assetFailure) await page.evaluate(async () => {
      const runtime = await (await import('/src/platform/design-runtime.ts')).loadDesignRuntime();
      const mount = runtime.Design.mount;
      runtime.Design.mount = (...args) => {
        const mounted = mount(...args);
        window.lifecyclePlanner = mounted.planner;
        return mounted;
      };
    });
    await page.getByRole('button', { name: /Editor Fixture Last saved/ }).click();
    await page.waitForFunction(() => document.querySelector('#hp-editor-object-select') ||
      document.querySelector('.native-design > [role="alert"]') ||
      document.body.textContent.includes('Saved Design could not be loaded.'));
    await page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    if (assetFailure === 'mount') {
      await page.getByText('Editor unavailable', { exact: true }).waitFor();
      await page.getByRole('alert').filter({ hasText: 'Isolated transient editor mount failure' }).waitFor();
      await page.getByRole('button', { name: 'Retry editor', exact: true }).click();
    } else if (assetFailure) {
      await page.getByText('Saved Design could not be loaded. No working copy was replaced.', { exact: true }).waitFor();
      assert(await page.getByRole('alert').filter({ hasText: 'planner-design-runtime.js' }).count(),
        'An incomplete runtime must identify the asset, not cache an undefined adapter.');
      await page.getByRole('button', { name: 'Retry loading saved Design', exact: true }).click();
    }
    await page.waitForFunction(() => !!document.querySelector('#hp-editor-object-select'), null, { timeout: 15000 })
      .catch(async error => { throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${failures.join('\n')}`); });
    assert.equal(await page.getByText('Editor unavailable', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Fit plan', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.native-design-camera button:last-child').disabled);
    assert.equal(await page.locator('.native-design-project-name').textContent(), 'Editor Fixture');
    if (!assetFailure) {
      const before = await page.evaluate(() => ({
        document: window.lifecyclePlanner.getProject(),
        scene: window.lifecyclePlanner.getScene(),
        canUndo: window.lifecyclePlanner.canUndo(),
      }));
      const ground = project.floors.find(floor => floor.name === 'Ground floor');
      const picker = page.getByRole('combobox', { name: 'Planning floor', exact: true });
      await picker.focus();
      await picker.press('Home');
      await picker.press('Enter');
      assert.equal(await picker.inputValue(), ground.id, 'Selecting empty Ground floor left Floor 1 active.');
      assert.equal(await page.evaluate(() => window.lifecyclePlanner.getScene().rooms.length), 0);
      await page.getByText('This floor has no rooms yet.', { exact: false }).waitFor();
      assert.equal(await page.locator('#roomPlan [data-room-id]').count(), 0);
      await picker.selectOption(project.activeFloorId);
      const after = await page.evaluate(() => ({
        document: window.lifecyclePlanner.getProject(),
        scene: window.lifecyclePlanner.getScene(),
        canUndo: window.lifecyclePlanner.canUndo(),
      }));
      assert.deepEqual(after, before, 'Navigation edited the saved project or added an Undo transaction.');
    }
    const positions = await page.evaluate(() => {
      const bottom = document.querySelector('#roomPlan').getBoundingClientRect().bottom;
      return ['.native-design-floors', '.native-design-files', '.project-workspace > .workspace-history']
        .map(selector => ({ selector, top: document.querySelector(selector).getBoundingClientRect().top, bottom }));
    });
    assert(positions.every(position => position.top >= position.bottom),
      `Design files, floors and versioning must be below the editor: ${JSON.stringify(positions)}`);
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({
      kind: 'room', id: `${project.activeFloorId}:bed-1`,
    }));
    await page.locator('#hp-editor-room-w').fill('2.75');
    await page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name: 'Site', exact: true }).click();
    await page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    assert.equal(await page.locator('#hp-editor-room-w').inputValue(), '2.75', 'Navigation discarded the inspector draft.');
    await page.locator('#hp-editor-room-w').press('Escape');
    assert.deepEqual(failures, []);
    assert.equal(assetRequests.filter(path => path.endsWith('/planner-drafts.js')).length, 1,
      'Retry reloaded the draft registry instead of preserving registered dependencies.');
    assert(requests.every(request => request.method === 'GET' || request.path.endsWith('/plot-options')),
      'The fixture saved or edited an account document.');
    console.log(`Native editor actual PlatformApp (${assetFailure || 'normal'}): saved-project mount, recovery, selection and draft retention passed.`);
  } finally {
    await context.close();
  }
}
async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const failure of [null, 'registration', 'network', 'mount']) await run(browser, failure);
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
