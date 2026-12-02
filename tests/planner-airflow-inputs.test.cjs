const test = require('node:test');
const assert = require('node:assert/strict');
const Inputs = require('../planner-airflow-inputs.js');
const Airflow = require('../planner-airflow.js');
const { createFixture, controllerFor } = require('./fixtures/drawing-fixtures.cjs');
const copy = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const project = createFixture('multiple-floors').project;
  for (const floor of project.floors)
    floor.legacy.context.plate.sitePlot = { x: -1, y: -2, w: 12, h: 12 };
  project.legacy = copy(project.floors[0].legacy);
  const planner = controllerFor(project);
  return { project: planner.getProject(), scene: copy(planner.getDrawingScene()) };
}
const draft = () => ({ version: 1, id: 'whole-house', zones: [], links: [], densityKgM3: null });

test('whole-house inputs select every actual floor room and use reservation-aware area and supplied per-floor height', () => {
  const { project, scene } = fixture();
  const first = scene.scenes[0].rooms[0];
  first.usableRegions = [{ ...first.rect, w: first.rect.w / 2 }];
  scene.scenes[0].wallHeightM = 2.8; scene.scenes[1].wallHeightM = 3.1;
  const inventory = Airflow.discover(scene), before = JSON.stringify({ scene, inventory, project });
  const result = Inputs.build(inventory, scene, project, draft());
  assert.equal(result.scenario.zones.length, inventory.rooms.length);
  for (const room of inventory.rooms) {
    const zone = result.scenario.zones.find(zone => zone.room.floorId === room.ref.floorId && zone.room.entityId === room.ref.entityId);
    const height = scene.scenes.find(floor => floor.floorId === room.ref.floorId).wallHeightM;
    assert.equal(zone.volumeM3, room.usableAreaM2 * height);
    assert.match(zone.volumeSource, /Plan estimate: usable area .*supplied wall height .*not measured clear volume/);
  }
  assert.equal(result.scenario.zones[0].volumeM3, first.rect.w * first.rect.h / 2 * 2.8);
  assert.equal(result.physicalFingerprint, inventory.physicalFingerprint);
  assert.equal(result.scenario.densityKgM3, null);
  assert.equal(JSON.stringify({ scene, inventory, project }), before);
  assert.deepEqual(Airflow.normalizeScenario(result.scenario), result.scenario);
});

test('missing floor height and empty usable area are not invented or replaced by a room rectangle', () => {
  const { project, scene } = fixture();
  scene.scenes[0].wallHeightM = null;
  scene.scenes[1].rooms[0].usableRegions = [];
  const result = Inputs.build(Airflow.discover(scene), scene, project, draft());
  assert.equal(result.scenario.zones[0].volumeM3, null);
  assert.ok(result.issues.some(issue => /wall height in Design/.test(issue.message)));
  assert.ok(result.issues.some(issue => /No usable air area/.test(issue.message)));
});

test('refresh rederives only tracked estimates and preserves manual overrides, stable IDs and unresolved records', () => {
  const { project, scene } = fixture();
  const first = Inputs.build(Airflow.discover(scene), scene, project, draft());
  const edited = copy(first.scenario), manual = edited.zones[0], auto = edited.zones[1];
  manual.volumeM3 = 123; manual.volumeSource = 'Measured clear volume';
  edited.zones.push({ id: 'unresolved', room: { floorId: 'missing', entityId: 'retain' }, volumeM3: 10 });
  scene.scenes[0].wallHeightM += 1;
  const next = Inputs.build(Airflow.discover(scene), scene, project, edited, first);
  assert.deepEqual(next.scenario.zones[0], manual);
  assert.notEqual(next.scenario.zones.find(zone => zone.id === auto.id).volumeM3, auto.volumeM3);
  assert.deepEqual(next.scenario.zones.at(-1), edited.zones.at(-1));
  assert.deepEqual(next.scenario.zones.map(zone => zone.id), edited.zones.map(zone => zone.id));
  assert.notEqual(first.physicalFingerprint, next.physicalFingerprint);
});

test('actual opening adjacency is reused; geometric area stays an explicit upper-bound proposal, never Cd or pressure', () => {
  const { project, scene } = fixture();
  const inventory = Airflow.discover(scene);
  const result = Inputs.build(inventory, scene, project, draft());
  assert.equal(result.scenario.links.length, inventory.openings.filter(opening => opening.adjacencyStatus === 'known').length);
  for (const link of result.scenario.links) {
    const opening = inventory.openings.find(opening => opening.ref.floorId === link.opening.floorId && opening.ref.entityId === link.opening.entityId);
    const endpoint = side => side.kind === 'outside' ? 'outside' : result.scenario.zones.find(zone =>
      zone.room.floorId === side.floorId && zone.room.entityId === side.entityId).id;
    assert.deepEqual([link.from, link.to], opening.candidateAdjacency.map(endpoint));
    assert.equal(link.enabled, opening.operation.openFraction !== 0);
    assert.equal(link.freeAreaM2, null); assert.equal(link.cd, null); assert.equal(link.pressurePa, null);
  }
  result.scenario.links[0].freeAreaM2 = .12;
  const applied = Inputs.useOpeningAreas(result);
  assert.equal(applied.scenario.links[0].freeAreaM2, .12);
  for (const proposal of applied.openingAreas.filter(row => row.applied)) {
    const link = applied.scenario.links.find(link => link.id === proposal.linkId);
    assert.equal(link.freeAreaM2, proposal.geometricCapM2);
    assert.match(link.notes, /upper bound, not verified aerodynamic/);
  }
  assert.deepEqual(Airflow.normalizeScenario(applied.scenario), applied.scenario);
  const unknown = copy(inventory); unknown.openings[0].adjacencyStatus = 'unknown'; unknown.openings[0].candidateAdjacency = null;
  const refused = Inputs.build(unknown, scene, project, draft());
  assert.equal(refused.scenario.links.length, result.scenario.links.length - 1);
  assert.ok(refused.issues.some(issue => /no outside connection/.test(issue.message)));
});

test('saved normalized weather is reused with source/time and calm zero, never converted into pressure', () => {
  const project = { environment: { weather: { id: 'saved-weather', kind: 'reanalysis',
    units: { windSpeedMps: 'm/s', windFromDeg: 'deg' }, source: { label: 'Saved grid', windReferenceHeightM: 10 },
    records: [
      { timestamp: '2026-09-16T00:00:00Z', windSpeedMps: 3, windFromDeg: 90 },
      { timestamp: '2026-09-17T00:00:00Z', windSpeedMps: 0, windFromDeg: null },
      { timestamp: '2026-09-18T00:00:00Z', windSpeedMps: 999, windFromDeg: 45 }
    ] } } };
  const before = JSON.stringify(project), value = Inputs.weather(project);
  assert.equal(value.windSpeedMps, 0); assert.equal(value.windFromDeg, null);
  assert.equal(value.timestamp, '2026-09-17T00:00:00Z');
  assert.equal(value.referenceHeightM, 10); assert.equal(value.source.label, 'Saved grid');
  assert.match(value.message, /not live house wind/);
  assert.equal(Object.hasOwn(value, 'pressurePa'), false);
  assert.equal(JSON.stringify(project), before);
  project.environment.weather.records = [{ timestamp: '2026-09-17T00:00:00Z', windSpeedMps: null, windFromDeg: 90 }];
  assert.equal(Inputs.weather(project).status, 'unavailable');
  project.environment.wind = { source: 'manual', windSpeedMps: 0, windFromDeg: 0 };
  const manual = Inputs.weather(project);
  assert.equal(manual.kind, 'hypothetical');
  assert.equal(manual.windSpeedMps, 0);
  assert.equal(manual.timestamp, null);
  assert.match(manual.message, /Not measured weather/);
});

test('accepted geometric-area estimates refresh with the model, while supplied areas remain unchanged', () => {
  const { project, scene } = fixture();
  for (const floor of scene.scenes) for (const opening of floor.openings) opening.openFraction = 1;
  const first = Inputs.useOpeningAreas(Inputs.build(Airflow.discover(scene), scene, project, draft()));
  const nextDraft = copy(first.scenario), [automatic, manual] = nextDraft.links;
  manual.freeAreaM2 = .13; manual.notes = 'Measured aerodynamic free area';
  for (const floor of scene.scenes) for (const opening of floor.openings) opening.openFraction = .5;
  const next = Inputs.build(Airflow.discover(scene), scene, project, nextDraft, first);
  assert.equal(next.scenario.links.find(row => row.id === automatic.id).freeAreaM2, automatic.freeAreaM2 / 2);
  assert.deepEqual(next.scenario.links.find(row => row.id === manual.id), manual);
  assert.ok(next.scenario.links.every(link => link.pressurePa === null && link.cd === null));
});
test('whole-house managed enabled states follow explicit physical opening edits while manual disables survive', () => {
  const { project, scene } = fixture();
  for (const floor of scene.scenes) for (const opening of floor.openings) opening.openFraction = 0;
  const first = Inputs.useOpeningAreas(Inputs.build(Airflow.discover(scene), scene, project, draft()));
  assert.ok(first.scenario.links.every(link => link.enabled === false && link.freeAreaM2 === 0));
  for (const floor of scene.scenes) for (const opening of floor.openings) opening.openFraction = 1;
  const second = Inputs.build(Airflow.discover(scene), scene, project, first.scenario, first);
  assert.ok(second.scenario.links.every(link => link.enabled === true && link.freeAreaM2 > 0));
  const manual = copy(second);
  manual.scenario.links[0].enabled = false;
  manual.openingStates = manual.openingStates.filter(row => row.linkId !== manual.scenario.links[0].id);
  const next = Inputs.build(Airflow.discover(scene), scene, project, manual.scenario, manual);
  assert.equal(next.scenario.links[0].enabled, false);
});

function weatherEstimate(overrides = {}) {
  return { acknowledged: true, terrain: 'open', densityKgM3: 1.18, densitySource: 'PsychroLib fixture with supplied atmosphere',
    weather: { id: 'fixture-weather', kind: 'current-model',
      source: { label: 'Regional fixture', windReferenceHeightM: 10 },
      units: { windSpeedMps: 'm/s', windFromDeg: 'deg', temperatureC: 'C', rhPct: '%', pressurePa: 'Pa' },
      records: [{ timestamp: '2026-09-17T12:00:00Z', windSpeedMps: 4, windFromDeg: 0,
        temperatureC: 25, rhPct: 60, pressurePa: 100000, missing: [] }] }, ...overrides };
}
function estimateFixture() {
  const value = fixture();
  for (const floor of value.scene.scenes) for (const opening of floor.openings) opening.openFraction = 1;
  const inventory = Airflow.discover(value.scene);
  return { ...value, inventory, prepared: Inputs.build(inventory, value.scene, value.project, draft()) };
}
test('weather-assisted whole house computes signed rectangular facade pressures and exact usable volumes without mutation', () => {
  const { project, scene, inventory, prepared } = estimateFixture(), before = JSON.stringify({ project, scene, inventory });
  const estimate = weatherEstimate(), value = Inputs.estimateWeather(prepared, inventory, scene, estimate);
  assert.equal(value.weatherEstimate.applicable, true);
  assert.equal(value.scenario.zones.length, inventory.rooms.length);
  assert.equal(value.scenario.densityKgM3, 1.18);
  assert.equal(JSON.stringify({ project, scene, inventory }), before);
  assert.deepEqual(Airflow.normalizeScenario(value.scenario), value.scenario);
  for (const link of value.scenario.links) {
    assert.equal(link.cd, .65);
    const evidence = value.weatherEstimate.links.find(row => row.id === link.id);
    if (link.from !== 'outside' && link.to !== 'outside') assert.equal(link.pressurePa, 0);
    else {
      assert.ok(Number.isFinite(link.pressurePa));
      assert.ok(Math.abs(evidence.localWindMps - 4 * (evidence.heightAboveGroundM / 10) ** .14) < 1e-12);
      const signed = evidence.cp * 1.18 * evidence.localWindMps ** 2 / 2 * (link.from === 'outside' ? 1 : -1);
      assert.ok(Math.abs(link.pressurePa - signed) < 1e-12);
    }
  }
  const result = Airflow.run(scene, value.scenario);
  assert.equal(result.status, 'converged');
  assert.ok(result.flowResults.some(row => Math.abs(row.m3s) > 1e-5));
  assert.ok(result.zoneResults.every(row => Math.abs(row.netOutflowM3s) <= result.solver.toleranceM3s));
  assert.match(value.scenario.notes, /No local shielding, buoyancy, leakage/);
  assert.match(value.scenario.sources.pressurePa, /fixture-weather/);
});
test('Cp interpolation respects windward/leeward bearings and rotation exactly once', () => {
  assert.ok(Math.abs(Inputs.pressureCoefficient(0, 9, 7) - .6 * Math.log(2.734)) < 1e-12);
  assert.ok(Inputs.pressureCoefficient(180, 9, 7) < 0);
  assert.equal(Inputs.pressureCoefficient(90, 9, 7), Inputs.pressureCoefficient(270, 9, 7));
  assert.ok(Math.abs(Inputs.pressureCoefficient(15, 9, 7) -
    (Inputs.pressureCoefficient(0, 9, 7) + Inputs.pressureCoefficient(30, 9, 7)) / 2) < 1e-12);
  const { project, scene, inventory, prepared } = estimateFixture(), estimate = weatherEstimate();
  const first = Inputs.estimateWeather(prepared, inventory, scene, estimate);
  for (const floor of scene.scenes) floor.headingDeg = 90;
  estimate.weather.records[0].windFromDeg = 90;
  const rotated = Inputs.estimateWeather(prepared, Airflow.discover(scene), scene, estimate);
  assert.deepEqual(rotated.scenario.links.map(row => row.pressurePa), first.scenario.links.map(row => row.pressurePa));
  const reversed = copy(first.scenario);
  for (const link of reversed.links) [link.from, link.to] = [link.to, link.from];
  const next = Inputs.estimateWeather(Inputs.build(inventory, scene, project, reversed, first),
    inventory, scene, estimate, first.weatherEstimate);
  assert.deepEqual(next.scenario.links.map(row => row.pressurePa), first.scenario.links.map(row =>
    row.pressurePa === 0 ? 0 : -row.pressurePa));
});
test('calm is explicit zero; missing atmosphere, wind height and unreviewed assumptions remain failures', () => {
  const { scene, inventory, prepared } = estimateFixture(), estimate = weatherEstimate();
  estimate.weather.records[0].windSpeedMps = 0; estimate.weather.records[0].windFromDeg = null;
  const calm = Inputs.estimateWeather(prepared, inventory, scene, estimate);
  assert.ok(calm.scenario.links.every(row => row.pressurePa === 0));
  estimate.weather.records[0].windSpeedMps = null;
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, estimate), /No complete weather record/);
  estimate.weather.records[0].windSpeedMps = 4;
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, estimate), /No complete weather record/);
  estimate.weather.records[0].windFromDeg = 0; estimate.weather.source.windReferenceHeightM = null;
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, estimate), /reference height is unknown/);
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate({ acknowledged: false })), /accept/);
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate({ densityKgM3: null })), /density/);
});
test('unsupported exterior envelopes and missing aperture heights never get guessed pressures', () => {
  const { scene, project, prepared } = estimateFixture();
  scene.scenes[1].walls.find(wall => wall.exterior).start.x -= .5;
  const inventory = Airflow.discover(scene);
  const result = Inputs.estimateWeather(Inputs.build(inventory, scene, project, prepared.scenario),
    inventory, scene, weatherEstimate());
  assert.equal(result.weatherEstimate.applicable, false);
  assert.ok(result.scenario.links.filter(link => [link.from, link.to].includes('outside')).every(link => link.pressurePa === null));
  assert.ok(result.issues.some(row => /no bounding-envelope fallback/.test(row.message)));
  const tall = estimateFixture();
  tall.scene.scenes[1].floorElevationM = 30;
  const unsupported = Inputs.estimateWeather(tall.prepared, tall.inventory, tall.scene, weatherEstimate());
  assert.equal(unsupported.weatherEstimate.applicable, false);
});
test('reviewed per-floor approximation fills stepped exterior pressures without changing scope or geometry', () => {
  const { scene, project } = estimateFixture(), upper = scene.scenes[1];
  upper.building.y += 1;
  for (const wall of upper.walls) { wall.start.y += 1; wall.end.y += 1; }
  for (const opening of upper.openings) { opening.segment.y1 += 1; opening.segment.y2 += 1; }
  for (const room of upper.rooms) {
    room.rect.y += 1;
    for (const region of room.usableRegions || []) region.y += 1;
  }
  const wall = upper.walls.find(wall => wall.exterior && wall.roomIds.length &&
    Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y) > 1);
  const vertical = wall.start.x === wall.end.x;
  upper.openings.push({ id: 'upper:stepped-window', wallId: wall.id, roomId: wall.roomIds[0],
    kind: 'window', exterior: true, openFraction: 1, offsetM: 0, widthM: .8, heightM: 1.2, sillM: 1,
    segment: { x1: wall.start.x, y1: wall.start.y,
      x2: wall.start.x + (vertical ? 0 : .8), y2: wall.start.y + (vertical ? .8 : 0) } });
  wall.openings.push(upper.openings.at(-1));
  const inventory = Airflow.discover(scene), prepared = Inputs.build(inventory, scene, project, draft());
  const before = JSON.stringify({ scene, project, inventory });
  const strict = Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate());
  assert.equal(strict.weatherEstimate.applicable, false);
  const value = Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate({ envelopeMode: 'per-floor' }));
  assert.equal(value.weatherEstimate.applicable, true);
  assert.equal(value.weatherEstimate.envelopeMode, 'per-floor');
  assert.equal(value.scenario.zones.length, inventory.rooms.length);
  assert.ok(value.scenario.links.every(link => Number.isFinite(link.pressurePa)));
  assert.ok(Number.isFinite(value.scenario.links.find(link => link.opening.entityId === 'upper:stepped-window').pressurePa));
  assert.match(value.scenario.sources.pressurePa, /Per-floor rectangular approximation/);
  assert.ok(value.issues.some(issue => /step shelter.*turbulence.*not resolved/.test(issue.message)));
  assert.equal(JSON.stringify({ scene, project, inventory }), before);
  const result = Airflow.run(scene, value.scenario);
  assert.equal(result.status, 'converged');
  assert.ok(result.zoneResults.every(row => Math.abs(row.netOutflowM3s) <= result.solver.toleranceM3s));
  const back = Inputs.estimateWeather(Inputs.build(inventory, scene, project, value.scenario, value),
    inventory, scene, weatherEstimate(), value.weatherEstimate);
  assert.ok(back.scenario.links.filter(link => [link.from, link.to].includes('outside')).every(link => link.pressurePa === null));
});
test('per-floor approximation still rejects nonrectangular, incomplete, tall or missing-height exteriors', () => {
  for (const damage of [
    scene => { scene.scenes[1].walls.find(wall => wall.exterior).start.x -= .5; },
    scene => { scene.scenes[1].walls = scene.scenes[1].walls.filter(wall => !wall.exterior); },
    scene => { scene.scenes[1].floorElevationM = 30; },
    scene => { scene.scenes[1].wallHeightM = null; }
  ]) {
    const { scene, project } = estimateFixture();
    damage(scene);
    const inventory = Airflow.discover(scene);
    const value = Inputs.estimateWeather(Inputs.build(inventory, scene, project, draft()),
      inventory, scene, weatherEstimate({ envelopeMode: 'per-floor' }));
    assert.equal(value.weatherEstimate.applicable, false);
    assert.ok(value.scenario.links.filter(link => [link.from, link.to].includes('outside')).every(link => link.pressurePa === null));
  }
  const { scene, inventory, prepared } = estimateFixture();
  assert.throws(() => Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate({ envelopeMode: 'guess' })), /envelope/);
});
test('managed estimates refresh but manual density, area, Cd and pressure overrides survive', () => {
  const { project, scene, inventory, prepared } = estimateFixture();
  const first = Inputs.estimateWeather(prepared, inventory, scene, weatherEstimate());
  const edited = copy(first.scenario);
  edited.densityKgM3 = 1.1; edited.sources.densityKgM3 = 'Measured test state';
  edited.links[0].cd = .44; edited.links[0].pressurePa = 2; edited.links[0].freeAreaM2 = .05;
  const estimate = weatherEstimate({ densityKgM3: 1.22 });
  estimate.weather.records[0].windSpeedMps = 6;
  const next = Inputs.estimateWeather(Inputs.build(inventory, scene, project, edited, first),
    inventory, scene, estimate, first.weatherEstimate);
  assert.equal(next.scenario.densityKgM3, 1.1);
  assert.equal(next.scenario.links[0].cd, .44);
  assert.equal(next.scenario.links[0].pressurePa, 2);
  assert.equal(next.scenario.links[0].freeAreaM2, .05);
  const again = Inputs.estimateWeather(Inputs.build(inventory, scene, project, next.scenario, next),
    inventory, scene, weatherEstimate(), next.weatherEstimate);
  assert.equal(again.scenario.densityKgM3, 1.1);
  assert.equal(again.scenario.links[0].cd, .44);
});

test('internal shaped and classified residual rooms retain exact usable regions while the actual exterior rectangle governs Cp', () => {
  const { project, scene } = estimateFixture(), room = scene.scenes[0].rooms[0], { x, y, w, h } = room.rect;
  room.usableRegions = [{ x, y, w, h: h / 2 }, { x, y: y + h / 2, w: w / 2, h: h / 2 }];
  scene.scenes[0].rooms.push({ id: 'derived-passage', label: 'Authored residual circulation',
    derivedSpace: true, type: 'passage', rect: { x: x + w / 2, y: y + h / 2, w: w / 2, h: h / 2 },
    usableRegions: [{ x: x + w / 2, y: y + h / 2, w: w / 2, h: h / 2 }] });
  const inventory = Airflow.discover(scene);
  const value = Inputs.estimateWeather(Inputs.build(inventory, scene, project, draft()), inventory, scene, weatherEstimate());
  assert.equal(value.weatherEstimate.applicable, true);
  assert.equal(value.scenario.zones.length, 7);
  assert.equal(value.scenario.zones.find(zone => zone.room.entityId === room.id).volumeM3, w * h * .75 * scene.scenes[0].wallHeightM);
  assert.equal(value.scenario.zones.find(zone => zone.room.entityId === 'derived-passage').volumeM3, w * h * .25 * scene.scenes[0].wallHeightM);
  assert.notDeepEqual(inventory.rooms.find(item => item.ref.entityId === room.id).geometry.usableRegions, [room.rect]);
  const previous = inventory.physicalFingerprint;
  scene.scenes[0].building.w += .5;
  assert.notEqual(Airflow.discover(scene).physicalFingerprint, previous, 'envelope dimensions are pressure-estimate inputs');
});
