'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';
  const python = spawnSync('.\\.venv-platform\\Scripts\\python.exe', ['-B', '-c', [
    'import sys,json',
    "sys.path.insert(0,'tests')",
    'from test_platform_wind import archive',
    'from backend.wind import fetch_wind_weather,WindFetchInput,calculate_wind,WindInput',
    'from backend.workspace import Site',
    'from unittest.mock import patch',
    'site=Site(latitude=17,longitude=78,time_zone="Asia/Kolkata")',
    'with patch("python_analysis.read_open_meteo",return_value=archive()):',
    '    fetched=fetch_wind_weather(site,WindFetchInput(expected_version=4,year=2024,acknowledge_open_meteo=True))',
    'result=calculate_wind(site,WindInput(expected_version=4,format="json",text=fetched["text"]))',
    'print(json.dumps({"fetched":{"project_id":"fixture","version":4,**fetched},"calculation":{"project_id":"fixture","version":4,"scope":"imported-weather-not-ventilation","result":result}}))',
  ].join('\n')], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000 });
  assert.equal(python.status, 0, python.stderr);
  const fixture = JSON.parse(python.stdout);
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage(), calls = [], errors = [], external = [];
  let mode = 'ok', pending, release;
  const gate = () => new Promise(resolve => { release = resolve; });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  await context.route('**/api/v1/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    calls.push({ pathname, body });
    assert.equal(route.request().headers()['x-csrf-token'], 'fixture-csrf');
    if (pathname.endsWith('/wind/weather')) {
      assert.deepEqual(body, { expected_version: 4, year: 2024, acknowledge_open_meteo: true });
      if (mode === 'pending') { pending = gate(); await pending; }
      if (mode === 'fail') return route.fulfill({ status: 504, contentType: 'application/json', body: JSON.stringify({ detail: 'Provider timed out; previous weather kept.' }) });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(fixture.fetched) });
    }
    assert(pathname.endsWith('/wind'));
    assert.equal(body.text, fixture.fetched.text);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(fixture.calculation) });
  });
  await context.route('**/__wind-browser-fixture.html', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module">
    import RefreshRuntime from '/@react-refresh';
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;
    window.__vite_plugin_react_preamble_installed__=true;
  </script><script type="module">
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOMClient from '/node_modules/.vite/deps/react-dom_client.js';
    import {WindStudy,emptyWindDraft} from '/src/platform/WindStudy.tsx';
    import '/src/platform/analysis-surface.css';
    import '/src/platform/platform.css';
    let draft={...emptyWindDraft},blocked=false;
    let record={project_id:'fixture',version:4,document:{site:{latitude:17,longitude:78,time_zone:'Asia/Kolkata',weather_source:'location'}}};
    const root=ReactDOMClient.createRoot(document.getElementById('root'));
    const render=()=>root.render(React.createElement(WindStudy,{record,csrf:'fixture-csrf',draft,blocked,onChange:value=>{draft=value;render();}}));
    window.windFixture={read:()=>({draft,record}),block:()=>{blocked=true;render();},site:()=>{record={...record,version:5,document:{site:{...record.document.site,latitude:18}}};render();},reset:()=>{record={...record,version:4};blocked=false;render();},unmount:()=>root.unmount()};
    render();
  </script></body></html>` }));
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`${origin}/__wind-browser-fixture.html`, { waitUntil: 'networkidle' });
    const fetchButton = page.getByRole('button', { name: 'Fetch location weather series', exact: true });
    await fetchButton.waitFor().catch(error => { throw new Error(`${error.message}\n${errors.join('\n')}`); });
    assert.equal(calls.length, 0, 'Mount fetched automatically');
    await page.getByLabel('Historical year (UTC hourly samples)').fill('2024');
    await fetchButton.click();
    await page.getByText('open-meteo-era5-2024.json.', { exact: false }).waitFor();
    assert.equal(await page.getByLabel('File format').inputValue(), 'json');
    await page.getByRole('button', { name: 'Calculate wind & weather', exact: true }).click();
    await page.getByRole('img', { name: /16-sector wind rose/ }).waitFor();
    assert((await page.locator('.study-result').innerText()).includes('8784'));
    assert((await page.locator('.study-result').innerText()).includes('reanalysis'));
    const before = await page.evaluate(() => window.windFixture.read());
    mode = 'fail'; await fetchButton.click(); await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /timed out/);
    assert.deepEqual(await page.evaluate(() => window.windFixture.read()), before, 'Failed refresh replaced draft or Site');
    mode = 'pending'; await fetchButton.click();
    await page.getByRole('button', { name: 'Fetching historical weather…', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear weather draft', exact: true }).click();
    release(); await page.waitForLoadState('networkidle');
    assert.equal(await page.evaluate(() => window.windFixture.read().draft.text), '', 'Cleared request attached late');
    mode = 'pending'; await fetchButton.click();
    await page.getByRole('button', { name: 'Fetching historical weather…', exact: true }).waitFor();
    await page.evaluate(() => window.windFixture.site());
    release(); await page.waitForLoadState('networkidle');
    assert.equal(await page.evaluate(() => window.windFixture.read().draft.text), '', 'Changed Site received stale weather');
    await page.evaluate(() => window.windFixture.block());
    assert(await fetchButton.isDisabled());
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(() => window.windFixture.reset());
    mode = 'pending'; await fetchButton.click();
    await page.getByRole('button', { name: 'Fetching historical weather…', exact: true }).waitFor();
    await page.evaluate(() => window.windFixture.unmount());
    release(); await page.waitForLoadState('networkidle');
    assert.equal(await page.evaluate(() => window.windFixture.read().draft.text), '', 'Unmount attached late weather');
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(JSON.stringify({ explicitFetchAndRealPythonRose: true, failedRefreshRetained: true,
      clearSiteAndUnmountStaleGuards: true, blockedDrafts: true, mobileWidth: true, requests: calls.length }));
  } finally { if (release) release(); await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
