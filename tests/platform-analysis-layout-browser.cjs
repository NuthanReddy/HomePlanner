'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  const requests = [], errors = [], workers = [];
  const site = {
    width: 10, depth: 12, units: 'm', facing: 'N', roads: { N: 12, E: null, S: null, W: null },
    road_units: { N: 'm', E: 'm', S: 'm', W: 'm' }, category: 'B', use: 'res', height_m: 9,
    floor_height_m: 3, floors: 3, stilt: false, tdr: false, compounding: false, custom_setbacks: false,
    setback_front_m: null, setback_rear_m: null, setback_left_m: null, setback_right_m: null,
    split_edge: null, split_fraction: null, latitude: 40.7128, longitude: -74.006,
    time_zone: 'America/New_York', location_source: 'manual', location_accuracy_m: null,
    weather_source: 'location', obstacles: [],
  };
  const costs = {
    land_inr_m2: null, construction_inr_m2: null, stilt_inr_m2: null, land_sro_inr_m2: null,
    registration_percent: null, gst_percent: null, estimate_scope: 'partial', flat_sro_inr_m2: null,
    lrs_mode: null, lrs_rebate: null, brs_mode: null, brs_violated_m2: null, stilt_rate_mode: 'explicit',
  };
  let project;
  let savedVersion=1, savedPayload=null;
  let resolveMaterials;
  const materials = new Promise(resolve => { resolveMaterials = resolve; });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.route('**/api/v1/**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    requests.push({ pathname, method: request.method() });
    let body, status = 200;
    if (pathname.endsWith('/auth/session')) body = { user_id: 'fixture', csrf_token: 'fixture' };
    else if (pathname === '/api/v1/projects') body = { items: [{
      id: 'fixture', name: 'Analysis Layout Fixture', version: 1, created_at: 1700000000, updated_at: 1700000000,
    }] };
    else if (pathname.endsWith('/design')) {
      if(request.method()==='POST'){
        savedPayload=request.postDataJSON();
        assert.equal(savedPayload.expected_version,savedVersion);
        assert.equal(request.headers()['x-csrf-token'],'fixture');
        project=savedPayload.document;savedVersion++;
      }
      body = { project_id: 'fixture', version: savedVersion, document: project };
    }
    else if (pathname.endsWith('/workspace')) body = {
      project_id: 'fixture', version: 1, can_undo: true, can_redo: false,
      document: { schema_version: 1, site, costs, materials: await materials },
    };
    else if (pathname.endsWith('/evaluation')) body = {
      project_id: 'fixture', version: 1,
      feasibility: { status: 'computed', messages: [], gross_area_m2: 120, net_area_m2: 120,
        built_up_m2: 180, usable_m2: 60, floors: 3, effective_road_m: 12 },
      costs: { status: 'prerequisites', messages: ['Enter reviewed rates to calculate costs.'] },
      utilization: { status: 'prerequisites', messages: ['Apply a split scenario to compare frontage.'] },
    };
    else if (pathname.endsWith('/site/options')) body = { time_zones: [], time_zone_labels: {}, sources: [] };
    else if (pathname.endsWith('/plot-options')) body = { heights: [9], max_floors: 3, message: '' };
    else if (pathname.endsWith('/workspace/solar')) {
      const inputs = request.postDataJSON();
      const program = [
        'import json',
        'from backend.solar import calculate_site_solar,SolarInput',
        'from backend.workspace import Site',
        `r=calculate_site_solar(Site(**json.loads(${JSON.stringify(JSON.stringify(site))})),SolarInput(**json.loads(${JSON.stringify(JSON.stringify(inputs))})))`,
        "print(json.dumps({'project_id':'fixture','version':1,'scope':'site-solar-position-not-shading','result':r}))",
      ].join('\n');
      const output = spawnSync('.\\.venv-platform\\Scripts\\python.exe', ['-B', '-c', program],
        { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
      assert.equal(output.status, 0, output.stderr);
      body = JSON.parse(output.stdout);
    } else { status = 503; body = { detail: 'Isolated fixture: service unavailable.' }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    const legacy = await context.newPage();
    await legacy.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await legacy.waitForFunction(() => window.HomePlanner?.getScene()?.rooms?.length > 0, null, { timeout: 120000 });
    project = await legacy.evaluate(() => JSON.parse(window.HomePlanner.exportProject()));
    resolveMaterials(await legacy.evaluate(async () => (await import('/src/platform/materials-api.ts')).emptyMaterials()));
    await legacy.close();
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('worker', worker => workers.push(worker.url()));
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      const runtime = await (await import('/src/platform/design-runtime.ts')).loadDesignRuntime();
      const mount = runtime.Design.mount;
      runtime.Design.mount = (...args) => {
        const mounted = mount(...args);
        window.analysisLayoutPlanner = mounted.planner;
        return mounted;
      };
    });
    await page.getByRole('button', { name: /Analysis Layout Fixture Last saved/ }).click();
    await page.getByRole('heading', { name: 'Buildable Area', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    await page.waitForFunction(() => !!window.analysisLayoutPlanner).catch(async error => {
      throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
    });
    const original = await page.evaluate(() => window.analysisLayoutPlanner.exportProject());
    assert.equal(await page.getByRole('button',{name:'Undo Site workspace change'}).isVisible(),false,'Site history must not imply Design history.');
    await page.getByRole('navigation', { name: 'Project workspaces' }).getByRole('button', { name: 'Analyze', exact: true }).click();
    const tabs = page.getByRole('navigation', { name: 'Analyze sections' });
    const choose = async name => { await tabs.getByRole('button', { name, exact: true }).click(); };
    const shot = async name => {
      if (process.env.HOMEPLANNER_SCREENSHOT_DIR) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR, `analysis-${name}.png`) });
      }
    };
    await page.getByLabel('Civil date', { exact: true }).fill('2026-03-08');
    await page.getByLabel('Local clock time', { exact: true }).fill('03:30');
    const atmosphere = page.getByText('Atmosphere & pole shadow inputs', { exact: true });
    await atmosphere.click();
    await page.getByLabel('Vertical pole height').fill('0.3048');
    await page.getByLabel(/Use reference values only/).check();
    await page.getByLabel('Pole low-sun cutoff').fill('11');
    await atmosphere.click();
    await page.getByRole('button', { name: 'Calculate site solar charts & analysis', exact: true }).click();
    assert.equal(await atmosphere.evaluate(node => node.parentElement.open), true, 'Invalid folded input must be revealed');
    assert.equal(requests.filter(request => request.pathname.endsWith('/workspace/solar')).length, 0);
    await page.getByLabel('Pole low-sun cutoff').fill('1');
    await atmosphere.click();
    assert.equal(await page.locator('.analysis-history').count(), 0);
    assert.equal(await page.locator('.project-header').getByRole('button',{name:'Reload server; keep drafts'}).count(),0);
    assert(await page.locator('.site-workspace-tools').getByRole('button',{name:'Reload server; keep drafts'}).isVisible());
    await page.getByRole('button', { name: 'Calculate site solar charts & analysis', exact: true }).click();
    await page.locator('.solar-output').waitFor();
    await shot('solar-desktop');
    const beforeViews = requests.length;
    for (const name of ['Daily elevation', 'Annual elevation', 'Daylight phases', 'Pole shadow', 'Reference tables', 'Sky diagram']) {
      await page.getByRole('navigation', { name: 'Solar result views' }).getByRole('button', { name, exact: true }).click();
      assert.equal(await page.getByRole('navigation', { name: 'Solar result views' }).getByRole('button', { name, exact: true }).getAttribute('aria-pressed'), 'true');
    }
    await page.getByRole('button', { name: 'House sunlight & shading', exact: true }).click();
    await page.getByLabel('House study location source').selectOption('design');
    await shot('house-desktop');
    await page.getByRole('button', { name: 'Site sun paths', exact: true }).click();
    assert(await page.locator('.solar-output').isVisible(), 'Switching scope lost computed result');
    assert.equal(await page.getByLabel('Civil date', { exact: true }).inputValue(), '2026-03-08');
    assert.equal(requests.length, beforeViews, 'Views or scopes started a calculation');
    const widths = [];
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const name of ['Solar', 'Light', 'Materials', 'Airflow', 'Pressure / CFD', 'Thermal & energy', 'Ergonomics', 'Costs', 'Utilization']) {
        await choose(name);
        if (name === 'Light') await page.locator('#light-whole-house').waitFor().catch(async error => {
          throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
        });
        if (name === 'Airflow') await page.locator('#hp-airflow-run').waitFor();
        if (name === 'Pressure / CFD') await page.locator('[data-cfd-action="save"]').waitFor();
        if (name === 'Thermal & energy') await page.locator('#native-thermal-input').waitFor();
        assert.equal(await page.getByRole('button',{name:'Undo Site workspace change'}).isVisible(),
          ['Solar','Materials','Airflow','Costs','Utilization'].includes(name),`${name} shows the wrong history scope`);
        if(name==='Airflow'){
          assert.equal(await page.getByRole('button',{name:'Wind & windows',exact:true}).count(),0);
          assert(await page.locator('summary').filter({hasText:'Weather & wind · historical series and wind rose'}).isVisible());
        }
        const measured = await page.evaluate(() => ({ viewport: innerWidth, scroll: document.documentElement.scrollWidth }));
        assert(measured.scroll <= width + 1, `${name} overflows ${width}px: ${measured.scroll}`);
        widths.push({ name, ...measured });
        await shot(`${name.toLowerCase().replace(/[^a-z]+/g, '-')}-${width}`);
      }
    }
    await choose('Light');
    assert.equal(await page.locator('#light-room, #light-run').count(), 0);
    assert.equal(await page.locator('.light-study-setup').isVisible(), false);
    await choose('Solar');
    await page.getByRole('button', { name: 'House sunlight & shading', exact: true }).click();
    assert.equal(await page.getByLabel('House study location source').inputValue(), 'design');
    assert.equal(workers.length, 0, 'Tab navigation started a study worker');
    assert.equal(requests.filter(request => request.method !== 'GET' && !request.pathname.endsWith('/plot-options')).length, 1,
      'Presentation sent an unexpected mutation/calculation');
    assert.equal(await page.evaluate(() => window.analysisLayoutPlanner.exportProject()), original);
    const saveButton=page.locator('.project-header').getByRole('button',{name:'Save Design',exact:true});
    assert(await saveButton.isDisabled());
    await page.evaluate(()=>window.analysisLayoutPlanner.execute({type:'rename-project',name:'Isolated toolbar save'}));
    await page.waitForFunction(()=>!document.querySelector('.project-header button[aria-label="Save Design"]').disabled);
    const edited=await page.evaluate(()=>JSON.parse(window.analysisLayoutPlanner.exportProject()));
    await saveButton.click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Design save"] [role="status"]')?.title.startsWith('Saved Design version 2'));
    assert.deepEqual(savedPayload.document,edited);
    assert(await saveButton.isDisabled());
    assert.equal(await page.locator('summary').filter({hasText:'Design Save & Version'}).count(),0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ widths, solarResultAndDraftRetention: true, explicitSolarRequests: 1, errors }, null, 2));
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
