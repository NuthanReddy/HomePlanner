'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

async function main(mode) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/api/v1/**', route => route.fulfill({ status: 401, body: '{}' }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  try {
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/index.html`);
    await page.waitForFunction(() => window.HomePlanner?.getScene()?.rooms.length);
    const project = await page.evaluate(mode => {
      document.getElementById('face').value = 'N'; buildRoadInputs();
      for (const [id, value] of Object.entries({ dunit: '1', pEW: '24', pNS: '24', livingCount: '1',
        bedCount: '1', kitchenCount: '0', bathCount: '0', poojaCount: '0', liftCount: mode === 'reserved' ? '1' : '0', stairCount: '0', balconyCount: '0' })) {
        const input = document.getElementById(id);
        if (HomePlannerRoomInputs.isSetting(input)) HomePlannerRoomInputs.writeCommitted(input, value);
        else input.value = value;
      }
      render();
      const ctx = window.__roomPlanner, c = ctx.g.core, half = INT_WALL / 2;
      roomSaveManualLayout(ctx);
      const saved = roomManualLayouts.get(ctx.signature), x = c.x + half + 1, y = c.y + half + 1;
      saved.rooms = { 'living-1': { x, y, w: 6, h: 6 }, 'bed-1': { x: x + 8, y, w: 4, h: 4 } };
      if (mode === 'reserved') {
        const lift = ctx.plan.placed.find(p => p.req.type === 'lift');
        if (!lift || lift.carpet.w > 2 || lift.carpet.h > 2) throw new Error('Synthetic fixture requires the existing small lift footprint.');
        saved.rooms[lift.req.id] = { x: x + 8.8, y: y + .8, w: lift.carpet.w, h: lift.carpet.h };
      }
      saved.furniture = {}; saved.preserveRooms = true; saved.preserveFurniture = true;
      renderRoomPlanner(window.__last); HomePlanner.acceptLegacy();
      return JSON.parse(HomePlanner.exportProject());
    }, mode);
    await page.goto(`${origin}/platform.html`);
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      const { DesignDisciplineTabs } = await import('/src/platform/DesignDisciplineTabs.tsx');
      document.getElementById('root').hidden = true;
      const host = document.createElement('main'); document.body.append(host);
      const cache = { document: project };
      function Fixture() {
        const [planner, setPlanner] = React.useState(null);
        const ready = React.useCallback(value => { window.electricalPlanner = value; setPlanner(value); }, []);
        return React.createElement(React.Fragment, null,
          React.createElement('div', { hidden: true }, React.createElement(NativeDesign, { cache, onPlannerChange: ready })),
          React.createElement(DesignDisciplineTabs, { planner, activeTab: 'electrical' }));
      }
      DOM.createRoot(host).render(React.createElement(Fixture));
    }, project);
    try { await page.locator('#elec-plan-label').waitFor(); }
    catch (error) { throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('[role="alert"]').allTextContents()}\n${await page.locator('body').innerText()}`); }
    const diagramPaint = await page.locator('.elec-diagram').evaluate(svg => ({
      firstRectFill: getComputedStyle(svg.querySelector('rect')).fill,
      firstRectClass: svg.querySelector('rect').getAttribute('class'),
      textFill: getComputedStyle(svg.querySelector('text')).fill,
      panelToken: getComputedStyle(svg).getPropertyValue('--panel'),
      themeSheetPresent: [...document.styleSheets].some(sheet => [...sheet.cssRules].some(rule => rule.cssText.includes('.elec-floor-outline')))
    }));
    assert.notEqual(diagramPaint.firstRectFill, 'rgb(0, 0, 0)', `Electrical floor diagram renders as a black block: ${JSON.stringify(diagramPaint)}`);
    assert.equal(diagramPaint.firstRectFill, 'rgb(255, 255, 255)');
    assert.equal(diagramPaint.textFill, 'rgb(87, 96, 106)');
    assert.equal(diagramPaint.themeSheetPresent, true);
    const roomPaint = await page.locator('.elec-room-outline').first().evaluate(el => ({
      fill: getComputedStyle(el).fill, stroke: getComputedStyle(el).stroke
    }));
    assert.equal(roomPaint.fill, 'rgb(246, 248, 250)');
    assert.equal(roomPaint.stroke, 'rgb(208, 215, 222)');
    const fixture = await page.evaluate(mode => {
      const planner = window.electricalPlanner;
      for (const f of planner.getScene().furniture) planner.execute({ type: 'delete-furniture', id: f.id });
      const room = planner.getScene().rooms.find(r => r.sourceId === 'living-1'), { x, y, w, h } = room.rect;
      if (mode === 'concave') planner.execute({ type: 'update-room', id: room.id, rect: room.rect,
        outline: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h / 2 },
          { x: x + w / 2, y: y + h / 2 }, { x: x + w / 2, y: y + h }, { x, y: y + h }] });
      planner.execute({ type: 'paste-furniture', floorId: planner.getProject().activeFloorId,
        properties: { type: 'workstation', label: 'Supplied workstation fixture', w: .6, h: .6 }, point: { x: x + 1, y: y + 1 } });
      const furniture = planner.getScene().furniture.find(f => f.label === 'Supplied workstation fixture');
      return { roomId: room.id, furnitureId: furniture.id, floorId: planner.getProject().activeFloorId };
    }, mode);
    // Reload explicit geometry before entering the reviewed planning draft.
    await page.getByRole('button', { name: 'Cancel pending planning fields', exact: true }).click();
    const state = () => page.evaluate(() => window.electricalPlanner.getProject());
    const before = await state();
    await page.locator('#elec-plan-label').fill('Workstation power, LAN and automation needs');
    await page.locator('#elec-plan-category').selectOption('workstation');
    await page.locator('#elec-plan-roomId').selectOption(fixture.roomId);
    await page.locator('#elec-plan-furnitureId').selectOption(fixture.furnitureId);
    await page.locator('#elec-plan-needs').fill('power,data,control');
    await page.locator('#elec-plan-activity').fill('work');
    assert.equal((await state()).revision, before.revision);
    await page.getByRole('button', { name: 'Save reviewed planning intent', exact: true }).click();
    let current = await state();
    assert.equal(current.revision, before.revision + 1);
    assert.equal(current.electricalPlans.length, 1);
    assert.equal(current.electrical.length, before.electrical.length);
    const reservation = mode === 'reserved' ? await page.evaluate(() => {
      const s = window.electricalPlanner.getScene(), room = s.rooms.find(r => r.sourceId === 'bed-1');
      const service = s.rooms.find(r => r.reservesSpace);
      if (!room.reservationRoomIds.includes(service.id)) throw new Error('Lift must be reserved inside the authored bedroom.');
      return service.reservationFootprint;
    }) : null;
    const deviceId = current.electricalPlans[0].id;
    const projection = await page.evaluate(() => HomePlannerElectrical.activityEndpoints(
      window.electricalPlanner.getScene(), undefined, HomePlannerModel));
    assert.equal(projection[0].furnitureId, fixture.furnitureId);
    assert.equal(projection[0].position, null);
    assert(projection[0].findings.some(c => c.code === 'device-port-missing'));
    await page.getByRole('button', { name: 'Undo project edit', exact: true }).click();
    assert.equal((await state()).electricalPlans.length, 0);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    assert.equal((await state()).electricalPlans[0].id, deviceId);
    await page.locator('#elec-plan-select').selectOption(deviceId);
    await page.locator('#elec-plan-label').fill('Pending workstation rename');
    const savedLabel = (await state()).electricalPlans[0].label;
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByRole('button', { name: 'Cancel pending planning fields', exact: true }).click();
    assert.equal(await page.locator('#elec-plan-label').inputValue(), 'Pending workstation rename');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Cancel pending planning fields', exact: true }).click();
    assert.equal(await page.locator('#elec-plan-label').inputValue(), savedLabel);

    const ports = await page.evaluate(() => {
      const planner = window.electricalPlanner, scene = planner.getScene(), room = scene.rooms.find(r => r.sourceId === 'living-1');
      const found = [];
      for (const wall of scene.walls.filter(w => w.roomIds.includes(room.id) && !w.removed)) {
        const span = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
        for (const face of ['left', 'right']) {
          const point = { version: 1, id: `${scene.floorId}:electrical:fixture-${found.length}`, floorId: scene.floorId,
            roomId: room.id, type: 'socket', label: `Supplied port ${found.length}`, purpose: 'Synthetic workstation power',
            connectionKind: 'power', loadCategory: 'unknown', elevationM: .4, elevationReference: 'operable-part-centre',
            anchor: { kind: 'wall', wallId: wall.id, face, offsetM: span / 2, basis: { start: wall.start, end: wall.end } },
            envelope: {}, inputs: { wetArea: 'unknown', furnitureId: scene.furniture[0].id }, origin: { kind: 'manual' } };
          const resolved = HomePlannerElectrical.resolveAnchor(point, scene, HomePlannerModel);
          if (resolved.drawable && (room.usableRegions ?? [room.rect]).some(r => resolved.position.x >= r.x && resolved.position.x <= r.x + r.w &&
              resolved.position.y >= r.y && resolved.position.y <= r.y + r.h)) {
            HomePlannerElectrical.savePoint(planner, point, HomePlannerModel); found.push(point.id); break;
          }
        }
        if (found.length === 2) break;
      }
      if (found.length !== 2) throw new Error('Synthetic fixture must supply two supported inward wall-face ports.');
      return found;
    });
    await page.locator('#elec-plan-select').selectOption('');
    await page.getByRole('button', { name: 'Cancel pending planning fields', exact: true }).click();
    await page.locator('#elec-plan-kind').selectOption('connection');
    await page.locator('#elec-plan-label').fill('Explicit schematic workstation connection');
    await page.locator('#elec-plan-fromPointId').selectOption(ports[0]);
    await page.locator('#elec-plan-toPointId').selectOption(ports[1]);
    let rev = (await state()).revision;
    await page.getByRole('button', { name: 'Save reviewed planning intent', exact: true }).click();
    current = await state();
    assert.equal(current.revision, rev + 1);
    const connection = current.electricalPlans.find(p => p.kind === 'connection');
    assert.deepEqual(connection.waypoints, []);
    assert.equal(connection.elevationM, null);
    assert.equal(await page.locator('.elec-route').count(), 0);
    if (reservation) {
      await page.locator('#elec-plan-waypoints').fill(`${reservation.x + reservation.w / 2},${reservation.y + reservation.h / 2}`);
      await page.getByRole('button', { name: 'Save reviewed planning intent', exact: true }).click();
      const reservedFinding = await page.evaluate(() => {
        const s = window.electricalPlanner.getScene(), record = s.electricalPlans.find(p => p.kind === 'connection');
        return HomePlannerElectrical.reviewPlan(record, s, HomePlannerModel).checks;
      });
      assert(reservedFinding.some(c => c.code === 'route-outside-usable'));
    }
    const waypoint = await page.evaluate(() => {
      const room = window.electricalPlanner.getScene().rooms.find(r => r.sourceId === 'living-1'), r = (room.usableRegions ?? [room.rect])[0];
      return `${r.x + .5},${r.y + .5}`;
    });
    await page.locator('#elec-plan-waypoints').fill(waypoint);
    await page.locator('#elec-plan-routeElevationM').fill('0');
    rev = (await state()).revision;
    await page.getByRole('button', { name: 'Save reviewed planning intent', exact: true }).click();
    assert.equal((await state()).revision, rev + 1);
    assert.equal(await page.locator('.elec-route-power').count(), 1);
    await page.locator('#elec-plan-select').selectOption(deviceId);
    await page.locator('#elec-plan-pointIds').fill(ports.join(','));
    await page.getByRole('button', { name: 'Save reviewed planning intent', exact: true }).click();
    const persisted = await page.evaluate(() => {
      const p = window.electricalPlanner, text = p.exportProject();
      const roundtrip = HomePlannerModel.parseProject(text);
      p.importProject(text);
      return { before: JSON.parse(text), after: p.getProject(), roundtrip };
    });
    assert.deepEqual(persisted.after.electricalPlans, persisted.before.electricalPlans);
    assert.deepEqual(persisted.roundtrip.electricalPlans, persisted.before.electricalPlans);
    assert.equal(persisted.after.electrical.length, 2);
    const groundRecords = persisted.after.electricalPlans;
    await page.locator('#elec-plan-label').fill('Parked input, not authored truth');
    const upper = await page.evaluate(() => {
      const p = window.electricalPlanner; p.execute({ type: 'add-floor', copyFromId: p.getProject().activeFloorId, name: 'Upper fixture' });
      return p.getProject().activeFloorId;
    });
    assert.equal((await state()).electricalPlans[0].floorId, upper);
    await page.locator('[data-elec-floor]').selectOption(fixture.floorId);
    assert.deepEqual((await state()).electricalPlans, groundRecords);
    await page.locator('#elec-plan-select').selectOption(deviceId);
    assert.equal(await page.locator('#elec-plan-label').inputValue(), 'Parked input, not authored truth');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Cancel pending planning fields', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#elec-plan-label').focus();
    await page.locator('#elec-plan-label').press('Backspace');
    assert.deepEqual((await state()).electricalPlans, groundRecords);
    assert.deepEqual(errors, []);
    console.log(`PASS native electrical planning (${mode}): readable diagram, edited geometry, reviewed inventory/ports/routes, shared evidence, Undo/Redo, cancelled/parked drafts, multi-floor and JSON roundtrip; isolated browser.`);
  } finally { await context.close(); await browser.close(); }
}
(async () => { for (const mode of ['concave', 'reserved']) await main(mode); })()
  .catch(error => { console.error(error); process.exitCode = 1; });
