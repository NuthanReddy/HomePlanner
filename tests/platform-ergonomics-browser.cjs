'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';
  let project;
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  const errors = [], requests = [], workers = [];
  let materials;
  const site = { width: 10, depth: 8, units: 'm', facing: 'N', roads: { N: 12, E: null, S: null, W: null },
    road_units: { N: 'm', E: 'm', S: 'm', W: 'm' }, category: 'B', use: 'res', height_m: 9,
    floor_height_m: 3, floors: 3, stilt: false, tdr: false, compounding: false, custom_setbacks: false,
    setback_front_m: null, setback_rear_m: null, setback_left_m: null, setback_right_m: null,
    split_edge: null, split_fraction: null, latitude: 40.7, longitude: -74, time_zone: 'America/New_York',
    location_source: 'manual', location_accuracy_m: null, weather_source: 'location', obstacles: [] };
  const costs = { land_inr_m2: null, construction_inr_m2: null, stilt_inr_m2: null, land_sro_inr_m2: null,
    registration_percent: null, gst_percent: null, estimate_scope: 'partial', flat_sro_inr_m2: null,
    lrs_mode: null, lrs_rebate: null, brs_mode: null, brs_violated_m2: null, stilt_rate_mode: 'explicit' };
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.route('**/api/v1/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    requests.push({ pathname, method: route.request().method() });
    let body, status = 200;
    if (pathname.endsWith('/auth/session')) body = { user_id: 'fixture', csrf_token: 'fixture' };
    else if (pathname === '/api/v1/projects') body = { items: [{ id: 'fixture', name: 'Ergonomics Fixture', version: 1, created_at: 1700000000, updated_at: 1700000000 }] };
    else if (pathname.endsWith('/design')) body = { project_id: 'fixture', version: 1, document: project };
    else if (pathname.endsWith('/workspace')) body = { project_id: 'fixture', version: 1, can_undo: false, can_redo: false, document: { schema_version: 1, site, costs, materials } };
    else if (pathname.endsWith('/evaluation')) body = { project_id: 'fixture', version: 1,
      feasibility: { status: 'computed', messages: [], gross_area_m2: 80, net_area_m2: 80, built_up_m2: 120, usable_m2: 60, floors: 2, effective_road_m: 12 },
      costs: { status: 'prerequisites', messages: ['Synthetic unknown rates.'] }, utilization: { status: 'prerequisites', messages: ['Synthetic scenario.'] } };
    else if (pathname.endsWith('/site/options')) body = { time_zones: [], time_zone_labels: {}, sources: [] };
    else if (pathname.endsWith('/plot-options')) body = { heights: [9], max_floors: 3, message: '' };
    else { status = 503; body = { detail: 'Isolated fixture: service unavailable.' }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    const legacy = await context.newPage();
    await legacy.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await legacy.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0, null, { timeout: 120000 });
    project = await legacy.evaluate(() => {
      const p = window.HomePlanner, ground = p.getProject().activeFloorId;
      p.execute({ type: 'update-floor', id: ground, patch: { name: 'Ground floor' } });
      if (!p.getScene().furniture.length) {
        const room = p.getScene().rooms.find(room => room.type === 'living' && !room.derivedSpace);
        if (!room) throw new Error('Browser fixture requires an authored living room.');
        const region = (room.usableRegions ?? [room.rect]).find(r => r.w > 2 && r.h > 2);
        if (!region) throw new Error('Browser fixture requires free interior living floor.');
        const point = { x: region.x + region.w / 2, y: region.y + region.h / 2 };
        p.execute({ type: 'paste-furniture', floorId: ground, properties: { type: 'dining-table', label: 'Fixture dining table', w: .9, h: .6 }, point });
        p.execute({ type: 'paste-furniture', floorId: ground, properties: { type: 'sofa', label: 'Fixture sofa', w: .9, h: .6 },
          point: { x: point.x, y: point.y + .8 } });
      }
      const physical = p.getScene().furniture[0];
      p.execute({ type: 'set-electrical-plans', value: [
        { version: 1, id: `${ground}:ergonomic-equipment`, floorId: ground, kind: 'device', category: 'workstation',
          label: 'Fixture workstation intent', furnitureId: physical.id, roomId: physical.roomId,
          activity: 'work', needs: ['power', 'data'], pointIds: [], note: 'Synthetic explicit furniture link, not a new appliance footprint.' },
        { version: 1, id: `${ground}:unlocated-appliance`, floorId: ground, kind: 'device', category: 'appliance',
          label: 'Unlocated fridge intent', furnitureId: null, roomId: null,
          activity: 'fridge', needs: ['power'], pointIds: [], note: 'No position or dimensions supplied.' },
      ] });
      p.execute({ type: 'add-floor', copyFromId: ground });
      p.execute({ type: 'update-floor', id: p.getProject().activeFloorId, patch: { name: 'Upper studio floor' } });
      p.execute({ type: 'select-floor', id: ground });
      return JSON.parse(p.exportProject());
    });
    await legacy.close();
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('worker', worker => workers.push(worker.url()));
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    materials = await page.evaluate(async () => (await import('/src/platform/materials-api.ts')).emptyMaterials());
    await page.evaluate(async () => {
      const runtime = await (await import('/src/platform/design-runtime.ts')).loadDesignRuntime();
      const mount = runtime.Design.mount;
      runtime.Design.mount = (...args) => {
        const mounted = mount(...args);
        window.ergonomicsFixture = mounted.planner;
        return mounted;
      };
    });
    await page.getByRole('button', { name: /Ergonomics Fixture Last saved/ }).click();
    await page.getByRole('heading', { name: 'Buildable Area', exact: true }).waitFor();
    const workspaces = page.getByRole('navigation', { name: 'Project workspaces' });
    await workspaces.getByRole('button', { name: 'Design', exact: true }).click();
    await page.waitForFunction(() => !!window.ergonomicsFixture).catch(async error => {
      throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
    });
    const original = await page.evaluate(() => window.ergonomicsFixture.exportProject());
    const ids = await page.evaluate(() => {
      const p = window.ergonomicsFixture, f = p.getProject().floors;
      return { ground: f[0].id, upper: f[1].id,
        counter: p.getScenes()[0].furniture[0].id };
    });
    await workspaces.getByRole('button', { name: 'Analyze', exact: true }).click();
    const tabs = page.getByRole('navigation', { name: 'Analyze sections' });
    await tabs.getByRole('button', { name: 'Ergonomics', exact: true }).click();
    await page.getByRole('heading', { name: 'Ergonomics', exact: true }).waitFor();
    assert(await page.getByText('Review the everyday sequence', { exact: true }).isVisible());
    const requestCount = requests.length;
    const run = page.getByRole('button', { name: 'Run ergonomic analysis', exact: true });
    // Simulate an Analyze-first page with the Electrical discipline still lazy.
    await page.evaluate(() => { delete window.HomePlannerElectrical; });
    await page.route('**/classic/electrical-planner.js', route => route.abort(), { times: 1 });
    await run.click();
    await page.getByText(/Shared Electrical evidence could not load/).waitFor();
    assert.equal(await run.isEnabled(), true, 'A failed local asset must leave an explicit retry path');
    assert.equal(await page.evaluate(() => window.ergonomicsFixture.exportProject()), original);
    await run.click();
    await page.getByText(/Captured revision/).waitFor();
    assert.equal(await page.locator('script[data-ergonomics-evidence]').count(), 1);
    assert.equal(await page.evaluate(() => typeof window.HomePlannerElectrical.activityEndpoints), 'function');
    assert(await page.getByRole('img', { name: 'Estimated activity routes in exact usable floor regions' }).isVisible());
    const findings = page.getByRole('region', { name: 'Whole-house activity flow findings' });
    assert((await findings.innerText()).includes('unknown'));
    assert((await findings.innerText()).includes('Upper studio floor'));
    assert((await findings.innerText()).includes('estimated'));
    await page.getByText(/Shared electrical \/ equipment access evidence/).click();
    const electrical = page.getByRole('region', { name: 'Electrical endpoint evidence' });
    assert((await electrical.innerText()).includes('Fixture workstation intent'));
    assert((await electrical.innerText()).includes('Unlocated fridge intent'));
    assert((await electrical.innerText()).includes('No physical furniture endpoint'));
    assert((await electrical.innerText()).includes('Port / use position unknown'));
    await page.getByLabel('Display floor', { exact: true }).selectOption(ids.upper);
    await page.getByLabel('Display floor', { exact: true }).selectOption(ids.ground);
    assert.equal(await page.evaluate(() => window.ergonomicsFixture.exportProject()), original);
    assert.equal(workers.length, 0);
    assert.equal(requests.length, requestCount);
    const mappingDisclosure = page.locator('.ergonomics-study .study-setup details').first();
    await mappingDisclosure.locator('summary').focus();
    await mappingDisclosure.locator('summary').press('Enter');
    assert.equal(await mappingDisclosure.evaluate(node => node.open), true);
    await page.getByLabel('Ground floor: Food storage / fridge', { exact: true }).selectOption(ids.counter);
    await page.getByText(/Stale review/).waitFor();
    assert.equal(await page.locator('.ergo-route').count(), 0);
    assert.equal(await page.evaluate(() => window.ergonomicsFixture.exportProject()), original);
    await run.click();
    await page.getByText(/Captured revision/).waitFor();
    await tabs.getByRole('button', { name: 'Materials', exact: true }).click();
    await tabs.getByRole('button', { name: 'Ergonomics', exact: true }).click();
    assert.equal(await page.getByLabel('Ground floor: Food storage / fridge', { exact: true }).inputValue(), ids.counter);
    assert(await page.getByText(/Captured revision/).isVisible());
    await page.evaluate(upper => {
      const p = window.ergonomicsFixture;
      p.execute({ type: 'select-floor', id: upper });
    }, ids.upper);
    assert(await page.getByText(/Captured revision/).isVisible(), 'presentation floor selection incorrectly invalidated whole-house results');
    await page.evaluate(ground => {
      const p = window.ergonomicsFixture;
      p.execute({ type: 'select-floor', id: ground });
      document.querySelector('.ergonomics-study button.primary').click();
      const item = p.getScene().furniture[0];
      p.execute({ type: 'delete-furniture', id: item.id });
    }, ids.ground);
    await page.getByText(/Stale review/).waitFor();
    await page.getByText('Inputs changed before review. Run again on the current plan.', { exact: true }).waitFor();
    assert.equal(await page.locator('.ergo-route').count(), 0);
    await page.evaluate(() => window.ergonomicsFixture.undo());
    await page.getByText(/Captured revision/).waitFor();
    assert.equal(await page.evaluate(() => {
      const p = window.ergonomicsFixture.getProject(); return p.floors[0].legacy.context.plan.furniture[0].x;
    }), project.floors[0].legacy.context.plan.furniture[0].x);
    await run.click();
    await page.getByText(/Captured revision/).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const width = await page.evaluate(() => ({ viewport: innerWidth, scroll: document.documentElement.scrollWidth }));
    assert(width.scroll <= 391, `Mobile page overflow: ${width.scroll}`);
    await run.focus(); assert.equal(await run.evaluate(node => node === document.activeElement), true);
    await page.getByRole('region', { name: 'Whole-house activity flow findings' }).focus();
    assert.equal(requests.filter(r => r.method !== 'GET' && !r.pathname.endsWith('/plot-options')).length, 0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ wholeHouse: true, explicitRun: true, isolatedAccount: true, unknownEndpoints: true,
      navigationRetention: true, noMutation: true, staleGeometryAndMappings: true, floorNavigationFresh: true, width, errors }));
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
