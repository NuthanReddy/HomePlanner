'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  await context.routeWebSocket(/.*/, () => {});
  let count = 1;
  let signedIn = true;
  let logouts = 0;
  const offsets = [];
  await context.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    let status = 200;
    let body;
    if (url.pathname === '/api/v1/auth/session') {
      status = signedIn ? 200 : 401;
      body = signedIn ? { user_id: 'fixture-user', csrf_token: 'fixture-csrf' } : { detail: 'Signed out' };
    } else if (url.pathname === '/api/v1/projects') {
      const offset = Number(url.searchParams.get('offset'));
      offsets.push(offset);
      body = { items: Array.from({ length: Math.min(50, Math.max(0, count - offset)) }, (_, index) => ({
        id: `project-${offset + index}`, name: `Project ${offset + index + 1}`,
        version: 1, created_at: 1700000000, updated_at: 1700000000,
      })) };
    } else if (url.pathname === '/api/v1/auth/logout') {
      assert.equal(route.request().headers()['x-csrf-token'], 'fixture-csrf');
      signedIn = false; logouts++;
      status = 204;
    } else if (url.pathname === '/api/v1/auth/delivery') body = { mode: 'local-inbox' };
    else { status = 404; body = { detail: 'Not part of this isolated fixture' }; }
    await route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) });
  });
  try {
    const page = await context.newPage();
    const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5175';
    await page.goto(`${origin}/platform.html`);
    await page.getByRole('button', { name: /Project 1 Last saved/ }).waitFor();
    assert.equal(await page.locator('.account-controls').count(), 0, 'Standalone sign-out strip remains.');
    assert.equal(await page.getByRole('navigation', { name: 'Project pages' }).count(), 0);
    assert(await page.locator('.projects-header').getByRole('button', { name: 'Sign out' }).isVisible());
    const header = await page.locator('.projects-header').boundingBox();
    assert(header.y <= 24, `Project header wastes ${header.y}px at the top.`);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    count = 51;
    await page.reload();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: /Project 51 Last saved/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Next', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await page.getByRole('button', { name: /Project 1 Last saved/ }).waitFor();
    assert.deepEqual(offsets.slice(-3), [0, 50, 0]);
    count = 0;
    await page.reload();
    await page.getByText('No projects yet. Create one to begin.').waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Project pages' }).count(), 0);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('heading', { name: 'Sign in to your projects' }).waitFor();
    assert.equal(logouts, 1);
    console.log('Compact project header, empty/single-page pagination, multi-page navigation, mobile width and sign-out passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
