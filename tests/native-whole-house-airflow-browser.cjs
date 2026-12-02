'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const { createFixture } = require('./fixtures/drawing-fixtures.cjs');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

async function main() {
  const project = createFixture('multiple-floors').project;
  for (const floor of project.floors) {
    floor.legacy.context.plate.sitePlot = { x: -1, y: -2, w: 12, h: 12 };
    for (const opening of [...floor.legacy.context.plan.openings.doors, ...floor.legacy.context.plan.openings.windows])
      opening.openFraction = 1;
    floor.doorEdits = {}; floor.windowEdits = {};
  }
  project.legacy = structuredClone(project.floors[0].legacy);
  project.doorEdits = {}; project.windowEdits = {};
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await context.route('**/api/**', route => route.fulfill({
    status: 401, contentType: 'application/json', body: '{"detail":"Disposable fixture"}',
  }));
  await context.route('**/__analysis-fixture.json', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify(project),
  }));
  const page = await context.newPage(), workers = [], errors = [];
  const weatherRequests = [];
  const weather = { id: 'browser-current', kind: 'current-model',
    requestedSite: { latitude: 17.385, longitude: 78.4867 },
    units: { temperatureC: 'C', rhPct: '%', pressurePa: 'Pa', windSpeedMps: 'm/s', windFromDeg: 'deg' },
    source: { label: 'Disposable model fixture', windReferenceHeightM: 10, attribution: 'Mocked, no external lookup' },
    records: [{ timestamp: new Date().toISOString(), temperatureC: 25, rhPct: 60, pressurePa: 100000,
      windSpeedMps: 4, windFromDeg: 0, missing: [] }] };
  await context.route('**/api/v1/projects/disposable/workspace/airflow/weather', route => {
    weatherRequests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      project_id: 'disposable', version: 5, scope: 'weather-inputs-not-indoor-airflow',
      result: { status: 'ok', kind: 'air-density', output: { densityKgM3: 1.18 },
        engine: { name: 'PsychroLib', version: 'mocked-browser' },
        inputs: { temperatureC: 25, rhPct: 60, pressurePa: 100000,
          source: { weatherId: weather.id, recordTimestamp: weather.records[0].timestamp } }, weather }
    }) });
  });
  page.on('worker', worker => workers.push(worker.url()));
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  const state = () => page.evaluate(() => document.getElementById('workspaceAirflow').homePlannerAirflow.getState());
  const run = async () => {
    await page.locator('#hp-airflow-run').click();
    await page.waitForFunction(() => {
      const state = document.getElementById('workspaceAirflow').homePlannerAirflow.getState();
      return !state.busy && (state.result || state.error);
    });
    return state();
  };
  try {
    await page.goto(`${origin}/tests/fixtures/native-analysis-browser.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('workspaceAirflow')?.homePlannerAirflow);
    await page.getByRole('navigation').getByRole('button', { name: 'Airflow', exact: true }).click();
    const before = await page.evaluate(() => window.__analysisFixture.planner.exportProject());
    assert.equal(workers.length, 0);
    assert.equal(await page.locator('#hp-airflow-whole-house, #hp-airflow-prepare, #hp-airflow-add-room, #hp-airflow-add-opening').count(), 0);
    assert.equal(await page.getByLabel('Room to add', { exact: true }).count(), 0);
    const blocked = await run();
    assert.equal(blocked.error, '');
    assert.equal(blocked.result.status, 'blocked');
    assert.equal(blocked.result.scenario.zones.length, 6);
    assert.deepEqual(new Set(blocked.result.scenario.zones.map(zone => zone.room.floorId)), new Set(['ground', 'upper']));
    assert.ok(blocked.result.findings.some(finding => finding.code === 'missing-pressurePa'));
    const visible = await page.locator('#workspaceAirflow').innerText();
    assert.match(visible, /Needed to run/);
    assert.equal(await page.locator('#hp-airflow-required-inputs').isVisible(), true);
    assert.match(await page.locator('#hp-airflow-required-inputs').innerText(), /air density/);
    assert.doesNotMatch(visible, /Room to add|Choose a room first|Add both adjacent rooms first/);
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), before);

    await page.locator('#hp-airflow-plan-areas').click();
    await page.evaluate(() => {
      const controller = document.getElementById('workspaceAirflow').homePlannerAirflow;
      controller.setDraft({ densityKgM3: 1.2,
        links: controller.getState().draft.links.map(link => ({ ...link, cd: .6, pressurePa: 0 })) });
    });
    const complete = await run();
    assert.equal(complete.result.status, 'converged', complete.error);
    assert.equal(complete.result.zoneResults.length, 6);
    assert.ok(complete.result.zoneResults.every(zone => Math.abs(zone.netOutflowM3s) <= complete.result.solver.toleranceM3s));
    assert.equal(complete.result.planField.status, 'complete');
    assert.equal(complete.result.metrics.rooms.length,6);
    assert.equal(complete.result.metrics.status,'complete');
    await page.locator('#hp-airflow-coverage-min').fill('0.1');
    await page.locator('#hp-airflow-coverage-min').dispatchEvent('change');
    await page.locator('#hp-airflow-coverage-max').fill('0.3');
    await page.locator('#hp-airflow-coverage-max').dispatchEvent('change');
    assert.match(await page.locator('#workspaceAirflow').innerText(),/Whole-house selected-band coverage/);
    await page.locator('summary').filter({hasText:'Test window position & size improvements'}).click();
    await page.locator('#hp-airflow-compare-windows').click();
    await page.waitForFunction(()=>{
      const state=document.getElementById('workspaceAirflow').homePlannerAirflow.getState();
      return !state.busy&&(state.windowStudy||state.error);
    });
    const comparison=await state();
    assert.ok(comparison.windowStudy,comparison.error);
    assert.ok(comparison.windowStudy.rows.some(row=>row.result));
    assert.deepEqual(comparison.result,complete.result);
    assert.equal(await page.evaluate(()=>window.__analysisFixture.planner.exportProject()),before);
    const count = workers.length;
    await page.locator('#hp-airflow-floor').selectOption('upper');
    const switched = await state();
    assert.equal(switched.preview.floorId, 'upper');
    assert.equal(switched.activeFloorId, 'ground');
    assert.deepEqual(switched.result, complete.result);
    assert.equal(workers.length, count);
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), before);

    await page.evaluate(() => {
      const planner = window.__analysisFixture.planner;
      planner.execute({ type: 'select-floor', id: 'upper' });
      const project = JSON.parse(planner.exportProject());
      project.building.wallHeightM = 3.1;
      project.legacy.context.cfg.ceilingHeight = 3.1;
      project.legacy.context.plan.placed[0].carpet.w -= .2;
      const floor = project.floors.find(floor => floor.id === project.activeFloorId);
      floor.wallHeightM = 3.1; floor.legacy = structuredClone(project.legacy);
      planner.importProject(JSON.stringify(project));
    });
    assert.equal((await state()).result, null);
    const editedBefore = await page.evaluate(() => window.__analysisFixture.planner.exportProject());
    const edited = await run();
    assert.equal(edited.error, '');
    assert.equal(edited.result.scenario.zones.length, 6);
    const actual = await page.evaluate(() => window.__analysisFixture.planner.getDrawingScene());
    const room = actual.scenes.find(floor => floor.floorId === 'upper').rooms[0];
    const inventoryRoom = edited.result.inventory.rooms.find(item => item.ref.entityId === room.id);
    assert.deepEqual(inventoryRoom.geometry.rect, room.rect);
    assert.notDeepEqual(inventoryRoom.geometry.rect, complete.result.inventory.rooms.find(item => item.ref.entityId === room.id).geometry.rect);
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), editedBefore);
    await page.evaluate(() => {
      const site = window.__analysisFixture.planner.getProject().site;
      window.__analysisFixture.setAirflowContext({ csrf: 'disposable-only', blocked: false,
        record: { project_id: 'disposable', version: 5, document: {
          site: { latitude: site.latitude, longitude: site.longitude, weather_source: 'location' }
        } } });
    });
    await page.waitForFunction(() => document.getElementById('hp-airflow-weather-source'));
    assert.equal(weatherRequests.length, 0, 'mount must not fetch weather');
    const auto = await run();
    assert.equal(auto.error, '', auto.error);
    assert.equal(auto.result.status, 'converged');
    assert.equal(auto.result.scenario.zones.length, 6);
    assert.ok(auto.result.flowResults.some(row => Math.abs(row.m3s) > 1e-5), 'actual nonzero pressure-driven flow');
    assert.equal(auto.result.planField.status, 'complete');
    assert.ok(auto.result.planField.cells.some(cell => cell.speedMps > 1e-5), 'heatmap cells derive from solved flow');
    assert.deepEqual(weatherRequests, [{ inputs: { expected_version: 5, acknowledgeOpenMeteo: true } }]);
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), editedBefore);
    const workerCount = workers.length;
    await page.locator('#hp-airflow-floor').selectOption('ground');
    const presentation = await state();
    assert.deepEqual(presentation.result, auto.result);
    assert.equal(weatherRequests.length, 1); assert.equal(workers.length, workerCount);
    const repeated = await run();
    assert.equal(repeated.result.status, 'converged'); assert.equal(weatherRequests.length, 1, 'reuse the explicit sample until refreshed');
    const diagnosticPath = process.env.HOMEPLANNER_AIRFLOW_DIAGNOSTIC_PROJECT;
    const steppedProject = diagnosticPath
      ? JSON.parse(require('node:fs').readFileSync(diagnosticPath, 'utf8'))
      : await page.evaluate(() => {
        const project = JSON.parse(window.__analysisFixture.planner.exportProject());
        const ctx = project.floors.find(floor => floor.id === 'upper').legacy.context;
        ctx.plate.depth += .8; ctx.g.D += .8;
        ctx.g.outerY += .8; ctx.g.coreY += .8;
        for (const room of ctx.plan.placed) { room.module.y += .8; room.carpet.y += .8; }
        for (const item of ctx.plan.furniture) item.y += .8;
        for (const opening of [...ctx.plan.openings.doors, ...ctx.plan.openings.windows]) {
          opening.segment.y1 += .8; opening.segment.y2 += .8;
        }
        project.legacy = structuredClone(project.floors.find(floor => floor.id === 'upper').legacy);
        return project;
      });
    weather.requestedSite = { latitude: steppedProject.site.latitude, longitude: steppedProject.site.longitude };
    await page.evaluate(project => {
      const planner = window.__analysisFixture.planner;
      planner.importProject(JSON.stringify(project));
      const site = planner.getProject().site;
      window.__analysisFixture.setAirflowContext({ csrf: 'disposable-only', blocked: false,
        record: { project_id: 'disposable', version: 5, document: {
          site: { latitude: site.latitude, longitude: site.longitude, weather_source: 'location' }
        } } });
    }, steppedProject);
    const steppedBefore = await page.evaluate(() => window.__analysisFixture.planner.exportProject());
    const stepped = await run();
    assert.equal(stepped.error, '', stepped.error);
    assert.equal(stepped.result.status, 'converged');
    const roomCount = await page.evaluate(() =>
      window.__analysisFixture.planner.getDrawingScene().scenes.reduce((total, floor) => total + floor.rooms.length, 0));
    assert.equal(stepped.result.zoneResults.length, roomCount);
    assert.ok(!stepped.result.findings.some(finding => finding.code === 'missing-pressurePa'));
    assert.match(stepped.result.scenario.sources.pressurePa, /Per-floor rectangular approximation/);
    assert.match(await page.locator('#workspaceAirflow').innerText(), /step shelter.*turbulence omitted/);
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), steppedBefore);
    await page.getByText('Weather source & estimate assumptions', { exact: true }).click();
    await page.locator('#hp-airflow-weather-envelope').selectOption('constant');
    const strict = await run();
    assert.equal(strict.result.status, 'blocked');
    assert.ok(strict.result.findings.some(finding => finding.code === 'missing-pressurePa'));
    await page.locator('#hp-airflow-weather-envelope').selectOption('per-floor');
    assert.equal((await run()).result.status, 'converged');
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()), steppedBefore);
    const activeFloor = await page.evaluate(() => window.__analysisFixture.planner.getProject().activeFloorId);
    assert.ok(await page.locator('.hp-airflow-opening-control').count() > 0, 'exact canvas opening controls');
    const control = page.locator('.hp-airflow-opening-control').first();
    const controlName = await control.getAttribute('aria-label');
    await control.focus(); await page.keyboard.press('Enter');
    assert.equal((await state()).result, null, 'operation edit clears stale result');
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.getProject().activeFloorId), activeFloor);
    await page.evaluate(() => window.__analysisFixture.planner.undo());
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.exportProject()).then(text => {
      const actual = JSON.parse(text), expected = JSON.parse(steppedBefore);
      return JSON.stringify(actual.floors) === JSON.stringify(expected.floors) &&
        JSON.stringify(actual.doorEdits) === JSON.stringify(expected.doorEdits) &&
        JSON.stringify(actual.windowEdits) === JSON.stringify(expected.windowEdits);
    }), true, `Canvas action must Undo: ${controlName}`);
    await page.locator('#hp-airflow-open-doors').click();
    await page.locator('#hp-airflow-open-windows').click();
    assert.equal(await page.evaluate(() => window.__analysisFixture.planner.getProject().activeFloorId), activeFloor);
    const opened = await run();
    assert.equal(opened.result.status, 'converged', opened.error);
    assert.ok(opened.result.flowResults.some(row => Math.abs(row.m3s) > 1e-5), 'explicit open paths drive nonzero flow');
    assert.ok(opened.result.planField.cells.some(cell => cell.speedMps > 1e-5));
    assert.match(opened.preview.svg, /data-field-vector=/);
    const roomDetails=page.locator('.hp-airflow-metrics details[data-room-key]');
    assert.equal(await roomDetails.count(),opened.result.metrics.rooms.length);
    for(const detail of await roomDetails.all()){
      assert.equal(await detail.locator('table').count(),1,'Only this room is listed in its detail section');
      assert.equal(await detail.getAttribute('open'),null,'Room details start collapsed');
    }
    await roomDetails.first().locator('summary').click();
    assert.notEqual(await roomDetails.first().getAttribute('open'),null);
    if(process.env.HOMEPLANNER_AIRFLOW_DIAGNOSTIC_PROJECT){
      const living=opened.result.inventory.rooms.find(room=>room.ref.entityId.endsWith(':living-1')&&
        opened.result.inventory.floors.find(f=>f.floorId===room.ref.floorId)?.elevationM>0);
      const corridor=opened.result.inventory.rooms.find(room=>room.ref.entityId.endsWith(':corridor-1'));
      const livingZone=opened.result.zones.find(zone=>zone.roomRef.entityId===living.ref.entityId);
      const corridorZone=opened.result.zones.find(zone=>zone.roomRef.entityId===corridor.ref.entityId);
      assert.equal(opened.result.planField.status,'complete',JSON.stringify(opened.result.planField.findings));
      assert.ok(opened.result.planField.cells.some(cell=>cell.zoneId===livingZone.id&&cell.speedMps>0),
        'Living has computed velocity, not a merely coloured room');
      assert.equal(opened.result.planField.rooms.find(room=>room.zoneId===corridorZone.id).status,'complete');
      assert.ok(opened.result.planField.cells.filter(cell=>cell.zoneId===corridorZone.id).every(cell=>cell.speedMps===0),
        'The current rear corridor has a single connected door and no resolved through-flow path; no arrows invented');
      assert.equal(opened.result.zoneResults.find(zone=>zone.id===corridorZone.id).deadEnd,true);
      assert.equal(opened.result.metrics.rooms.find(room=>room.zoneId===corridorZone.id).dilution.limitation,'no-inflow');
      const labels=await roomDetails.locator(':scope > summary').allTextContents();
      assert.equal(labels.length,opened.result.zoneResults.length);
      assert.equal(new Set(labels).size,labels.length,'All same-named spaces are distinguishable by plan key');
      assert.ok(labels.some(label=>/Passage.*R13/.test(label)));
      assert.ok(labels.some(label=>/Passage.*R14/.test(label)));
      const corridorDetail=roomDetails.filter({has:page.locator('summary').filter({hasText:'Corridor 1'})});
      await corridorDetail.locator('summary').click();
      assert.match(await corridorDetail.innerText(),/No dilution — zero solved inflow/);
      assert.doesNotMatch(await corridorDetail.innerText(),/Not reached within seven days/);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    console.log('Native whole-house airflow: all-floor weather run, nonzero field, edited geometry, display-only floor, stepped-envelope approximation/strict switching and immutable project passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
