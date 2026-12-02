const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const UI = require('../planner-airflow-ui.js');
const A = require('../planner-airflow.js');
const Display = require('../planner-airflow-display.js');
const Inputs = require('../planner-airflow-inputs.js');
const { createFixture, controllerFor } = require('./fixtures/drawing-fixtures.cjs');
const copy = value => JSON.parse(JSON.stringify(value));
const ref = (floorId, entityId) => ({ floorId, entityId });
const living = ref('ground', 'ground:living');
const entry = ref('ground', 'ground:entry');
const windowRef = ref('ground', 'ground:living-window');
function projectFixture() {
  const project = createFixture('multiple-floors').project;
  for (const floor of project.floors) {
    floor.legacy.context.plate.sitePlot = { x: -1, y: -2, w: 12, h: 12 };
    for (const opening of [...floor.legacy.context.plan.openings.doors, ...floor.legacy.context.plan.openings.windows])
      opening.openFraction = 1;
    floor.doorEdits = {}; floor.windowEdits = {};
  }
  project.legacy = copy(project.floors[0].legacy); project.doorEdits = {}; project.windowEdits = {};
  return project;
}
function setup({ pending = false, subscribed = true, timers = false, wholeHouseOnly = false, ...options } = {}) {
  const planner = controllerFor(projectFixture()), requests = [], captures = [], calls = { cancel: 0, dispose: 0 };
  const bridge = { ...planner, subscribe: subscribed ? planner.subscribe : undefined,
    getDrawingScene() { const value = planner.getDrawingScene(); captures.push(value); return value; } };
  const jobs = new Map(); let timerId = 0;
  const runtime = { Blob, HomePlannerAirflow: A, HomePlannerAirflowDisplay: Display, HomePlannerAirflowInputs: Inputs,
    HomePlannerBridge:require('../planner-bridge.js'),HomePlannerModel:require('../planner-model.js'),
    HomePlannerAirflowRunner: { createRunner() {
      return {
        run(input) {
          if (pending) return new Promise((resolve, reject) => requests.push({ input, resolve, reject }));
          requests.push({ input }); return Promise.resolve(A.run(input.scene, input.scenario,
            { expectedPhysicalFingerprint: input.expectedPhysicalFingerprint }));
        },
        cancel() { calls.cancel++; }, dispose() { calls.dispose++; }
      };
    } }
  };
  if (timers) Object.assign(runtime, {
    setTimeout(fn) { jobs.set(++timerId, fn); return timerId; }, clearTimeout(id) { jobs.delete(id); }
  });
  const ui = UI.createController(bridge, runtime, { wholeHouseOnly, ...options });
  return { ui, planner, bridge, runtime, requests, captures, calls, jobs };
}
function author(ui) {
  assert.ok(ui.prepare(), ui.getState().error);
  assert.ok(ui.addRoom(living), ui.getState().error);
  const zone = ui.getState().draft.zones[0];
  ui.updateZone(zone.id, { volumeM3: 30, volumeSource: 'Explicit test volume' });
  ui.setDraft({ densityKgM3: 1.2 });
  assert.ok(ui.addOpening(entry), ui.getState().error);
  assert.ok(ui.addOpening(windowRef), ui.getState().error);
  const [incoming, outgoing] = ui.getState().draft.links;
  ui.updateLink(incoming.id, { from: 'outside', to: zone.id, enabled: true, freeAreaM2: .5, cd: .6, pressurePa: 12 });
  ui.updateLink(outgoing.id, { from: zone.id, to: 'outside', enabled: true, freeAreaM2: .5, cd: .6, pressurePa: 0 });
  return { zone: zone.id, incoming: incoming.id, outgoing: outgoing.id };
}
function resolve(request) {
  request.resolve(A.run(request.input.scene, request.input.scenario,
    { expectedPhysicalFingerprint: request.input.expectedPhysicalFingerprint }));
}
test('explicit window comparisons use detached shared commands and retain all floors, baseline, overrides and project',async()=>{
  const {ui,planner,requests}=setup({wholeHouseOnly:true});
  ui.useWholeHouse(true);
  ui.setDraft({densityKgM3:1.2,links:ui.getState().draft.links.map((link,index)=>({
    ...link,cd:.6,pressurePa:index===0?12:0}))});
  const baseline=await ui.run(),before=planner.exportProject(),draftBefore=ui.getState().draft;
  assert.equal(baseline.status,'converged',ui.getState().error);
  const study=await ui.compareWindows(.1,.3);
  assert.ok(study,ui.getState().error);
  assert.equal(study.status,'complete');
  ui.setCoverageBand(.1,.3);
  assert.ok(study.rows.some(row=>row.result),'At least one geometrically valid sampled rerun');
  assert.ok(study.rows.some(row=>row.kind==='resize'&&row.outdoorDeltaLps>0),'An enlarged tracked aperture changes the actual network flow, not just the label');
  assert.ok(study.rows.filter(row=>row.kind==='move'&&row.result).every(row=>Math.abs(row.outdoorDeltaLps)<1e-8),
    'Same-host movement with identical surface forcing does not invent a network-flow gain');
  assert.ok(study.rows.some(row=>row.status==='invalid-geometry'),'Invalid sampled geometry is visible, not silently clamped');
  assert.equal(planner.exportProject(),before);
  assert.deepEqual(ui.getState().result,baseline);
  assert.deepEqual(ui.getState().draft,draftBefore);
  for(const request of requests.slice(1)){
    assert.equal(request.input.scenario.zones.length,baseline.scenario.zones.length);
    assert.equal(request.input.scenario.densityKgM3,1.2);
    assert.ok(request.input.scenario.links.every(link=>link.cd===.6));
  }
  const evidence=JSON.parse(await ui.exportData('json').blob.text());
  assert.deepEqual(evidence.windowStudy,study);
  assert.equal(evidence.speedBandCoverage.minimumMps,.1);
  assert.equal(evidence.speedBandCoverage.rooms.length,baseline.zoneResults.length);
  ui.setDisplayFloor('upper');assert.deepEqual(ui.getState().windowStudy,study);
  ui.setDraft({densityKgM3:1.21});assert.equal(ui.getState().windowStudy,null);
  ui.dispose();
});
test('window worker cancellation, scenario edits and inactive-floor replacement reject late comparison publication',async()=>{
  for(const change of ['cancel','draft','inactive-floor']){
    const {ui,planner,requests}=setup({wholeHouseOnly:true,pending:true,timers:true});
    ui.useWholeHouse(true);
    ui.setDraft({densityKgM3:1.2,links:ui.getState().draft.links.map((link,index)=>({...link,cd:.6,pressurePa:index===0?12:0}))});
    const running=ui.run();resolve(requests[0]);await running;
    const comparing=ui.compareWindows(.1,.3);
    assert.ok(requests.length>1,'The first valid candidate reaches the worker');
    if(change==='cancel')ui.cancel();
    if(change==='draft')ui.setDraft({densityKgM3:1.21});
    if(change==='inactive-floor'){
      const next=copy(planner.getProject()),floor=next.floors.find(floor=>floor.id==='upper');
      floor.wallHeightM+=.1;floor.legacy.context.cfg.ceilingHeight=floor.wallHeightM;
      planner.importProject(JSON.stringify(next));
    }
    assert.equal(await comparing,null,change);
    resolve(requests.at(-1));await Promise.resolve();
    assert.equal(ui.getState().windowStudy,null,change);
    assert.equal(ui.getState().busy,false,change);
    ui.dispose();
  }
});
test('mount/controller construction and navigation do no discovery or analysis; explicit prepare captures once', () => {
  const { ui, planner, captures, requests } = setup();
  assert.deepEqual(ui.getState().draft.zones, []); assert.deepEqual(ui.getState().draft.links, []);
  assert.equal(ui.getState().draft.densityKgM3, null);
  planner.execute({ type: 'select-floor', id: 'upper' });
  assert.equal(captures.length, 0); assert.equal(requests.length, 0);
  ui.prepare(); assert.equal(captures.length, 1); assert.equal(requests.length, 0);
  assert.ok(ui.getState().preview.svg); assert.equal(ui.getState().result, null); ui.dispose();
});
test('accessible authoring uses real inventory references, no duplicate rooms/openings and blank is null', async () => {
  const { ui, planner, captures, requests } = setup(), before = planner.exportProject();
  const ids = author(ui);
  assert.equal(ui.addRoom(living), null); assert.match(ui.getState().error, /only one/i);
  assert.equal(ui.addOpening(entry), null); assert.match(ui.getState().error, /duplicate/i);
  ui.updateZone(ids.zone, { volumeM3: UI.numeric('') }); assert.equal(ui.getState().draft.zones[0].volumeM3, null);
  ui.updateZone(ids.zone, { volumeM3: 30 });
  const count = captures.length, result = await ui.run();
  assert.equal(captures.length, count + 2, 'exactly one run snapshot and one publication verification');
  assert.equal(requests.length, 1); assert.ok(Object.isFrozen(requests[0].input.scene));
  assert.equal(result.status, 'converged'); assert.equal(result.balanced, true);
  assert.equal(planner.exportProject(), before, 'scenarios and calculation do not mutate physical project');
  const forward = result.flowResults[0].m3s;
  ui.updateLink(ids.incoming, { pressurePa: -12 }); assert.equal(ui.getState().result, null);
  const reverse = await ui.run();
  assert.ok(Math.abs(reverse.flowResults[0].m3s + forward) < 1e-9);
  assert.deepEqual(reverse.flowResults[0].direction, { from: ids.zone, to: 'outside' });
  ui.dispose();
});
test('closed modeled operation blocks, cannot scenario override; explicit confirmed bridge update works and invalidates', async () => {
  const { ui, planner } = setup(); const ids = author(ui); await ui.run();
  assert.equal(ui.applyOperation(entry, 0), null); assert.match(ui.getState().error, /Confirm/);
  assert.equal(ui.applyOperation(entry, 0, true), true, ui.getState().error);
  assert.equal(ui.getState().result, null);
  const closed = await ui.run();
  assert.equal(closed.status, 'blocked');
  assert.ok(closed.findings.some(f => f.code === 'closed-opening-positive-area'));
  ui.updateLink(ids.incoming, { openFraction: 1 });
  const mismatch = await ui.run();
  assert.ok(mismatch.findings.some(f => f.code === 'operating-state-mismatch'));
  ui.updateLink(ids.incoming, { openFraction: null });
  assert.equal(ui.applyOperation(entry, 1, true), true);
  assert.equal((await ui.run()).status, 'converged');
  planner.execute({ type: 'select-floor', id: 'upper' });
  assert.equal(ui.applyOperation(entry, .5, true), true);
  assert.equal(planner.getProject().activeFloorId, 'upper');
  assert.equal(ui.getState().floorId, 'upper'); ui.dispose();
});
test('exact physical adjacency, disabled missing links and room removal retain repairable references', async () => {
  const { ui } = setup(); ui.prepare();
  assert.equal(ui.addOpening(entry), null); assert.match(ui.getState().error, /adjacent rooms/);
  ui.addRoom(living); ui.addOpening(entry);
  assert.equal(ui.getState().draft.links[0].enabled, false);
  assert.deepEqual(new Set(ui.openingEndpoints(entry)), new Set(['outside', ui.getState().draft.zones[0].id]));
  const draft = ui.getState().draft, oldId = draft.zones[0].id;
  ui.removeZone(oldId);
  assert.ok([draft.links[0].from, draft.links[0].to].includes(oldId));
  assert.deepEqual(ui.getState().draft.links[0], draft.links[0], 'links are retained, never silently rebound');
  assert.equal((await ui.run()).status, 'blocked'); ui.dispose();
});
test('manual connection requires explicit per-anchor floors and absolute numeric points; no inferred shaft', async () => {
  const { ui } = setup(); author(ui); ui.addManual();
  const id = ui.getState().draft.links.at(-1).id;
  assert.equal(ui.getState().draft.links.at(-1).anchors, undefined);
  for (const side of ['from', 'to']) {
    assert.ok(ui.setAnchor(id, side, 'floorId', side === 'from' ? 'ground' : 'upper'), ui.getState().error);
    for (const [axis, value] of [['x', '3'], ['y', '4'], ['z', side === 'from' ? '.45' : '3.65']])
      assert.ok(ui.setAnchor(id, side, axis, value), ui.getState().error);
  }
  const link = ui.getState().draft.links.at(-1);
  assert.equal(link.anchors.to.point.z, 3.65); assert.equal(link.enabled, false);
  ui.setAnchor(id, 'to', 'z', ''); assert.equal(ui.getState().draft.links.at(-1).anchors.to.point.z, null);
  assert.equal(ui.setAnchor(id, 'to', 'x', '0x10'), null); ui.dispose();
});
test('atomic scenario import/append/rename/clone/delete preserves old draft on invalid JSON, types, duplicates or size', () => {
  const { ui } = setup(); author(ui);
  const before = ui.getState().draft, selected = ui.getState().selectedScenarioId;
  for (const text of ['{', JSON.stringify({ ...before, densityKgM3: '1' }), ' '.repeat(UI.IMPORT_LIMIT + 1),
    JSON.stringify({ ...before, zones: [before.zones[0], before.zones[0]] })]) {
    assert.equal(ui.importScenario(text), null); assert.deepEqual(ui.getState().draft, before);
  }
  const imported = copy(before); delete imported.notes; imported.label = 'Imported';
  assert.ok(ui.importScenario(JSON.stringify(imported), true));
  assert.equal(ui.getState().scenarios.length, 2); assert.notEqual(ui.getState().selectedScenarioId, selected);
  assert.equal(Object.hasOwn(ui.getState().draft, 'notes'), false);
  ui.renameScenario('Named trial'); assert.equal(ui.getState().draft.label, 'Named trial');
  const clone = ui.addScenario('Clone', true); assert.ok(clone); assert.equal(ui.getState().scenarios.length, 3);
  assert.deepEqual(ui.getState().draft.links, before.links);
  assert.equal(ui.deleteScenario(clone), null);
  assert.equal(ui.deleteScenario(clone, true), true);
  ui.selectScenario(selected); assert.deepEqual(ui.getState().draft, before); ui.dispose();
});
test('project switch restores only its session scenarios/history and never leaks a current result', async () => {
  const { ui, planner } = setup(); author(ui); await ui.run();
  ui.renameScenario('Project one'); await ui.run();
  const first = planner.exportProject(), history = ui.getState().history.length;
  const second = projectFixture(); second.id = 'second-project';
  planner.importProject(JSON.stringify(second));
  assert.equal(ui.getState().projectId, second.id); assert.equal(ui.getState().result, null);
  assert.equal(ui.getState().history.length, 0); assert.equal(ui.getState().draft.zones.length, 0);
  ui.renameScenario('Project two');
  planner.importProject(first);
  assert.equal(ui.getState().draft.label, 'Project one'); assert.equal(ui.getState().history.length, history);
  assert.equal(ui.getState().result, null); ui.dispose();
});
test('floor selection reuses results, same-ID same-revision physical replacement invalidates and forbids comparison', async () => {
  const { ui, planner } = setup(); author(ui); const result = await ui.run();
  const baseline = ui.getState().history.at(-1).id; ui.pinBaseline(baseline);
  planner.execute({ type: 'select-floor', id: 'upper' });
  assert.equal(ui.getState().result, result); assert.equal(ui.getState().preview.floorId, 'upper');
  planner.execute({ type: 'select-floor', id: 'ground' });
  const replacement = copy(planner.getProject());
  replacement.doorEdits[entry.entityId] = { openFraction: .8 };
  replacement.floors[0].doorEdits = copy(replacement.doorEdits);
  planner.importProject(JSON.stringify(replacement));
  assert.equal(ui.getState().result, null);
  await ui.run(); assert.equal(ui.getState().comparison.comparable, false);
  assert.ok(ui.getState().comparison.reasons.includes('physical-inputs-changed')); ui.dispose();
});
test('comparison is explicit, matches physical rooms and refuses changed room sets', async () => {
  const { ui } = setup(); const ids = author(ui); await ui.run();
  ui.pinBaseline(ui.getState().history[0].id);
  ui.addScenario('Lower forcing', true); ui.updateLink(ids.incoming, { pressurePa: 3 });
  await ui.run();
  assert.equal(ui.getState().comparison.comparable, true);
  assert.ok(ui.getState().comparison.zoneDeltas[0].directOutsideInflowM3s < 0);
  ui.addRoom(ref('ground', 'ground:kitchen')); const kitchen = ui.getState().draft.zones.at(-1);
  ui.updateZone(kitchen.id, { volumeM3: 20 }); await ui.run();
  assert.equal(ui.getState().comparison.comparable, false);
  assert.ok(ui.getState().comparison.reasons.includes('zone-selection-changed')); ui.dispose();
});
test('cancel, draft edits and out-of-order completion never publish obsolete worker snapshots', async () => {
  const { ui, requests, calls } = setup({ pending: true }); const ids = author(ui);
  const first = ui.run(); assert.equal(ui.getState().busy, true);
  ui.updateLink(ids.incoming, { pressurePa: 6 });
  assert.equal(ui.getState().busy, false); assert.equal(await first, null);
  const second = ui.run(); resolve(requests[0]);
  assert.equal(ui.getState().busy, true); resolve(requests[1]);
  assert.equal((await second).scenario.links[0].pressurePa, 6);
  const third = ui.run(); ui.cancel();
  assert.equal(await third, null); resolve(requests[2]);
  await Promise.resolve(); assert.equal(ui.getState().result, null);
  assert.ok(calls.cancel >= 2); ui.dispose(); assert.equal(calls.dispose, 1);
});
test('same scene physical changes at publication without subscription veto stale output', async () => {
  const { ui, planner, requests } = setup({ pending: true, subscribed: false }); author(ui);
  const pending = ui.run(); planner.execute({ type: 'update-door', id: entry.entityId, openFraction: 0 });
  resolve(requests[0]); assert.equal(await pending, null);
  assert.equal(ui.getState().result, null); assert.equal(ui.getState().busy, false); ui.dispose();
});
test('worker timeout and missing dependency are actionable; never fallback to main-thread solver', async () => {
  const { ui, runtime, jobs, calls } = setup({ pending: true, timers: true }); author(ui);
  const pending = ui.run(); [...jobs.values()][0]();
  assert.equal(await pending, null); assert.match(ui.getState().error, /timed out/); assert.ok(calls.cancel);
  ui.dispose();
  const missing = setup(); delete missing.runtime.HomePlannerAirflowRunner;
  assert.ok(missing.ui.prepare()); assert.ok(missing.ui.addRoom(living));
  assert.equal(await missing.ui.run(), null); assert.match(missing.ui.getState().error, /worker runner unavailable/);
  assert.equal(missing.requests.length, 0); missing.ui.dispose();
  delete runtime.HomePlannerAirflowDisplay;
});
test('real nonconverged and numerical range failures remain diagnostic, with original solver evidence and no ACH', async () => {
  const { ui } = setup(); const ids = author(ui);
  ui.updateLink(ids.incoming, { pressurePa: 1, freeAreaM2: 1 });
  ui.updateLink(ids.outgoing, { freeAreaM2: 5e-9 });
  const stalled = await ui.run();
  assert.equal(stalled.status, 'nonconverged'); assert.equal(stalled.balanced, false);
  assert.equal(stalled.solver.status, 'stalled');
  assert.equal(stalled.zoneResults[0].directOutsideInflowACH, null);
  assert.match(ui.getState().message, /diagnostic only/);
  assert.ok(ui.getState().preview.openingRows.every(row => row.directionVector === null));
  ui.setDraft({ densityKgM3: Number.MIN_VALUE });
  const failed = await ui.run();
  assert.equal(failed.status, 'numerical-error'); assert.equal(failed.solver, null);
  assert.match(ui.getState().message, /diagnostic only/); ui.dispose();
});
test('unknown modeled operation and unknown adjacency require explicit inputs, never exterior or open defaults', async () => {
  const { ui: old, planner, runtime } = setup(); old.dispose();
  let unknownAdjacency = false;
  const bridge = { ...planner, getDrawingScene() {
    const scene = copy(planner.getDrawingScene());
    const opening = scene.scenes[0].openings.find(item => item.id === entry.entityId);
    delete opening.openFraction;
    if (unknownAdjacency) opening.wallId = 'missing-wall';
    return scene;
  } };
  const ui = UI.createController(bridge, runtime); const ids = author(ui);
  const blocked = await ui.run();
  assert.ok(blocked.findings.some(finding => finding.code === 'missing-openFraction'));
  ui.updateLink(ids.incoming, { openFraction: 1 }); assert.equal((await ui.run()).status, 'converged');
  unknownAdjacency = true; ui.sync();
  assert.equal(ui.getState().result, null);
  assert.deepEqual(ui.openingEndpoints(entry), []);
  assert.equal((await ui.run()).status, 'blocked'); ui.dispose();
});
test('project switches and disposal cancel pending generations, late results cannot populate another project history', async () => {
  const { ui, planner, requests } = setup({ pending: true }); author(ui);
  const pending = ui.run(), second = projectFixture(); second.id = 'switch-during-worker';
  planner.importProject(JSON.stringify(second));
  assert.equal(await pending, null); resolve(requests[0]); await Promise.resolve();
  assert.equal(ui.getState().projectId, second.id);
  assert.equal(ui.getState().history.length, 0); assert.equal(ui.getState().result, null);
  const again = ui.run(); ui.dispose(); assert.equal(await again, null);
  resolve(requests[1]); await Promise.resolve();
});
test('mismatched worker output is rejected rather than attached or silently rerun', async () => {
  const { ui, requests } = setup({ pending: true }); author(ui);
  const pending = ui.run(), request = requests[0];
  const bad = copy(A.run(request.input.scene, request.input.scenario));
  bad.scenario.densityKgM3 = 999;
  request.resolve(bad); assert.equal(await pending, null);
  assert.match(ui.getState().error, /mismatched snapshot/);
  assert.equal(ui.getState().history.length, 0); ui.dispose();
});
test('failed physical recapture revokes existing output and lazy display recovery needs no additional analysis', async () => {
  const { ui, bridge, runtime, requests } = setup(); author(ui); await ui.run();
  const realCapture = bridge.getDrawingScene;
  bridge.getDrawingScene = () => { throw new Error('Drawing scene unavailable'); };
  assert.equal(ui.prepare(), null); assert.equal(ui.getState().result, null);
  assert.equal(ui.getState().inventory, null);
  bridge.getDrawingScene = realCapture;
  delete runtime.HomePlannerAirflowDisplay;
  ui.prepare(); assert.ok(ui.getState().inventory); assert.equal(ui.getState().preview, null);
  runtime.HomePlannerAirflowDisplay = Display;
  ui.prepare(); assert.ok(ui.getState().preview); assert.equal(requests.length, 1);
  ui.dispose();
});
test('no-op scenario edits do not invalidate results; actual changes do; result JSON is the full immutable snapshot', async () => {
  const { ui } = setup(); author(ui); const result = await ui.run();
  ui.replaceDraft(copy(ui.getState().draft)); assert.equal(ui.getState().result, result);
  const exported = ui.exportData('json');
  assert.deepEqual(JSON.parse(await exported.blob.text()), result);
  assert.ok(Object.isFrozen(result.solver));
  ui.setDraft({ notes: 'Changed input provenance' });
  assert.equal(ui.exportData('json'), null); assert.match(ui.getState().error, /Run the current/); ui.dispose();
});
test('CSV preserves signed numeric flow, unknown blanks, qualified findings, units and formula-safe string quoting', async () => {
  assert.equal(UI.csvCell(null), ''); assert.equal(UI.csvCell(undefined), '');
  assert.equal(UI.csvCell(-1.2), '"-1.2"'); assert.equal(UI.csvCell(' =HYPERLINK("x")'), '"\' =HYPERLINK(""x"")"');
  assert.equal(UI.csvCell('@sum(1,2)'), '"\'@sum(1,2)"'); assert.equal(UI.csvCell('line\n"quote"'), '"line\n""quote"""');
  const { ui } = setup(); const ids = author(ui);
  ui.updateLink(ids.incoming, { pressurePa: -12 }); const result = await ui.run();
  const text = await ui.exportData('csv').blob.text();
  assert.ok(text.includes(String(result.flowResults[0].m3s))); assert.match(text, /mass residual \(kg\/s\)/);
  assert.match(text, /signed from → to flow \(m³\/s\)/); assert.match(text, /original|Original/);
  ui.dispose();
});

function documentFor(bridge, runtime) {
  let document;
  class Element {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {};
      this.listeners = new Map(); this.classList = { add() {} }; this.value = ''; this.textContent = ''; this.open = false;
    }
    append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, fn) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(fn); }
    removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); }
    dispatch(name) { for (const fn of this.listeners.get(name) || []) fn({ preventDefault() {} }); }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    querySelectorAll(selector) {
      const tags = selector.split(',').map(value => value.toUpperCase());
      const collect = node => node.children.flatMap(child => [...(tags.includes(child.tagName) ? [child] : []), ...collect(child)]);
      return collect(this);
    }
    querySelector(selector) {
      const control = selector.match(/data-control="([^"]+)"/)?.[1];
      return this.querySelectorAll('input,select,button').find(node => node.dataset.control === control) || null;
    }
    focus() { document.activeElement = this; }
    click() { this.dispatch('click'); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
  }
  const find = (node, fn) => fn(node) ? node : node.children.map(child => find(child, fn)).find(Boolean);
  const host = new Element('section'), urls = [], revoked = [], view = new Element('window');
  document = new Element('document'); document.createElement = tag => new Element(tag);
  document.getElementById = id => id === 'workspaceAirflow' ? host : find(host, node => node.id === id);
  document.defaultView = view;
  Object.assign(view, runtime, { HomePlanner: bridge, confirm: () => true,
    URL: { createObjectURL() { const url = `blob:airflow-${urls.length}`; urls.push(url); return url; },
      revokeObjectURL(url) { revoked.push(url); } } });
  return { document, host, urls, revoked, find };
}
test('native mounted form controls, idempotency, preview priority, labels, draft preservation and Blob revocation', async () => {
  const setupState = setup(); setupState.ui.dispose();
  const { bridge, runtime, planner, captures } = setupState;
  const { document, host, find, urls, revoked } = documentFor(bridge, runtime);
  const ui = UI.mount(document);
  assert.equal(ui, host.homePlannerAirflow); assert.equal(UI.mount(document), ui);
  assert.equal(captures.length, 0);
  const byId = id => document.getElementById(`hp-airflow-${id}`);
  const layout = find(host, node => node.className === 'hp-airflow-study-layout');
  assert.equal(layout.children[0].className, 'hp-airflow-study-setup');
  assert.equal(layout.children[1].className, 'hp-airflow-study-map');
  assert.ok(find(layout.children[0], node => node.tagName === 'DETAILS'));
  assert.ok(find(layout.children[1], node => node === byId('preview')));
  assert.equal(byId('status').attributes.role, 'status');
  byId('prepare').click(); assert.equal(captures.length, 1);
  const changeLabel = (label, value, checked = false) => {
    const wrapper = find(host, node => node.tagName === 'LABEL' && node.textContent === label);
    assert.ok(wrapper, label);
    const input = wrapper.children[0]; assert.equal(wrapper.htmlFor, input.id);
    if (checked) input.checked = value; else input.value = value;
    input.dispatch('change'); return input;
  };
  changeLabel('Room to add', JSON.stringify(['ground', 'ground:living'])); byId('add-room').click();
  changeLabel('Clear room volume (m³) · blank = unknown', '30');
  changeLabel('Air density (kg/m³) · blank = unknown', '1.2');
  changeLabel('Known opening to add', JSON.stringify(['ground', 'ground:entry'])); byId('add-opening').click();
  changeLabel('Enabled — include this link', true, true);
  changeLabel('Operating free area (m²) · blank = unknown', '.5');
  changeLabel('Discharge coefficient (0 < Cd ≤ 1) · blank = unknown', '.6');
  changeLabel('Signed from → to forcing (Pa) · blank = unknown', '12');
  assert.equal((await ui.run()).status, 'converged');
  const firstURL = urls.at(-1);
  assert.match(find(host, node => node.tagName === 'IMG').alt, /Computed 2D.*potential-flow/);
  assert.equal(ui.getState().result.planField.status, 'complete');
  changeLabel('Scenario notes / assumptions', 'Explicit source');
  assert.equal(ui.getState().draft.notes, 'Explicit source'); assert.ok(revoked.includes(firstURL));
  const invalid = changeLabel('Air density (kg/m³) · blank = unknown', 'not-numeric');
  assert.equal(Number(invalid.value), 1.2, 'invalid visible edit returns to actual controlled draft');
  assert.equal(ui.getState().draft.densityKgM3, 1.2);
  const source = fs.readFileSync(require.resolve('../planner-airflow-ui.js'), 'utf8');
  assert.doesNotMatch(source, /\.innerHTML|insertAdjacentHTML|<iframe|\.run\(scene/);
  planner.execute({ type: 'select-floor', id: 'upper' });
  assert.equal(ui.getState().draft.notes, 'Explicit source');
  ui.dispose(); assert.equal(host.homePlannerAirflow, undefined);
  assert.equal(document.listeners.get('homeplanner:workspace-change').size, 0);
  assert.equal(new Set(revoked).size, urls.length);
});
test('browser global and narrow responsive CSS retain native controls without page horizontal overflow', () => {
  const sandbox = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../planner-airflow-ui.js'), 'utf8'), sandbox);
  assert.equal(typeof sandbox.HomePlannerAirflowUI.mount, 'function');
  assert.equal(UI.mount({ getElementById() { return null; } }), null);
  const css = fs.readFileSync(require.resolve('../planner-airflow-ui.css'), 'utf8');
  assert.match(css, /min-height: 44px/); assert.match(css, /max-width: 600px/);
  assert.match(css, /overflow-x: auto/); assert.match(css, /min-width: 0/);
  assert.match(css, /focus-visible/);
});

test('display status distinguishes absent rooms, blocked inputs, another floor and legitimate zero flow', async () => {
  const { ui, planner } = setup();
  assert.equal(ui.getState().displayStatus.code, 'not-prepared');
  const ids = author(ui);
  await ui.run();
  assert.equal(ui.getState().displayStatus.code, 'result');
  assert.match(ui.getState().displayStatus.message, /2 signed opening-flow arrows/);
  planner.execute({ type: 'select-floor', id: 'upper' });
  assert.equal(ui.getState().displayStatus.code, 'other-floor');
  planner.execute({ type: 'select-floor', id: 'ground' });
  ui.updateLink(ids.incoming, { pressurePa: 0 });
  await ui.run();
  assert.equal(ui.getState().displayStatus.code, 'zero-flow');
  assert.ok(ui.getState().preview.openingRows.every(row => row.directionVector === null));
  ui.updateLink(ids.incoming, { pressurePa: null });
  await ui.run();
  assert.equal(ui.getState().displayStatus.code, 'blocked');
  assert.match(ui.getState().displayStatus.message, /inputs are needed/);
  assert.doesNotMatch(ui.getState().displayStatus.message, /pressurePa/);
  planner.importProject(JSON.stringify(createFixture('sparse-unknown').project));
  ui.prepare();
  assert.equal(ui.getState().displayStatus.code, 'empty');
  assert.match(ui.getState().displayStatus.message, /Add and place rooms in Design/);
  assert.equal(ui.getState().result, null);
  ui.dispose();
});

test('clear revokes arrows and pending publication, retains inputs and permits explicit recalculation', async () => {
  const { ui, planner } = setup(), before = planner.exportProject();
  author(ui); const result = await ui.run(), draft = ui.getState().draft;
  const history = ui.getState().history.length;
  ui.clearResult();
  assert.equal(ui.getState().result, null);
  assert.match(ui.getState().message, /Result cleared/);
  assert.deepEqual(ui.getState().draft, draft);
  assert.equal(ui.getState().history.length, history);
  assert.doesNotMatch(ui.getState().preview.svg, /data-flow=/);
  assert.equal(ui.exportData('svg'), null);
  assert.deepEqual((await ui.run()).flowResults, result.flowResults);
  assert.equal(planner.exportProject(), before);
  ui.dispose();
  const pending = setup({ pending: true }); author(pending.ui);
  const run = pending.ui.run(); pending.ui.clearResult();
  assert.equal(await run, null);
  resolve(pending.requests[0]); await Promise.resolve();
  assert.equal(pending.ui.getState().result, null);
  assert.ok(pending.calls.cancel);
  pending.ui.dispose();
});

test('renderer errors survive successful edits and recover without rerunning numerical work', async () => {
  const { ui, runtime, requests } = setup(); author(ui); const result = await ui.run();
  runtime.HomePlannerAirflowDisplay = {
    createInventoryView() { throw new Error('readable diagram budget exceeded'); },
    createView() { throw new Error('readable diagram budget exceeded'); }
  };
  assert.ok(ui.prepare());
  assert.equal(ui.getState().result, result);
  assert.match(ui.getState().previewError, /diagram budget exceeded/);
  assert.equal(ui.getState().displayStatus.code, 'unavailable');
  assert.equal(ui.getState().preview, null);
  ui.replaceDraft(ui.getState().draft);
  assert.match(ui.getState().previewError, /diagram budget exceeded/);
  delete runtime.HomePlannerAirflowDisplay; ui.prepare();
  assert.match(ui.getState().previewError, /renderer unavailable/);
  runtime.HomePlannerAirflowDisplay = Display; ui.prepare();
  assert.equal(ui.getState().previewError, '');
  assert.ok(ui.getState().preview.svg.includes('data-flow='));
  assert.equal(requests.length, 1);
  ui.dispose();
});

test('new reserved-area geometry revokes old results and remains available for explicit recalculation', async () => {
  const { ui, bridge } = setup(); author(ui); await ui.run();
  const original = bridge.getDrawingScene;
  bridge.getDrawingScene = () => {
    const drawing = copy(original()), room = drawing.scenes[0].rooms[0];
    room.reservedAreaM2 = room.rect.w * room.rect.h / 2;
    room.usableRegions = [{ ...room.rect, w: room.rect.w / 2 }];
    return drawing;
  };
  assert.equal(ui.sync(), true);
  assert.equal(ui.getState().result, null);
  assert.equal(ui.getState().displayStatus.code, 'not-run');
  assert.match(ui.getState().message, /stale.*review clear volumes/i);
  assert.ok(ui.getState().inventory.rooms.some(room => room.geometry.usableRegions[0].w < room.geometry.rect.w));
  assert.equal((await ui.run()).status, 'converged');
  bridge.getDrawingScene = original; ui.prepare();
  assert.equal((await ui.run()).status, 'converged');
  ui.dispose();
});

test('failed publication recapture is reported even when revocation changes the worker generation', async () => {
  const { ui, bridge, requests } = setup({ pending: true, subscribed: false }); author(ui);
  const notifications = []; ui.subscribe(value => notifications.push(value));
  const pending = ui.run();
  bridge.getDrawingScene = () => { throw new Error('Current floor geometry is unavailable. Repair it in Design.'); };
  resolve(requests[0]);
  assert.equal(await pending, null);
  assert.equal(notifications.at(-1).busy, false);
  assert.equal(notifications.at(-1).result, null);
  assert.match(notifications.at(-1).displayStatus.message, /Repair it in Design/);
  ui.dispose();
});

test('mounted setup, image failure and clear controls never leave an unexplained blank panel', async () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find, revoked } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document), byId = id => document.getElementById(`hp-airflow-${id}`);
  assert.match(byId('preview').textContent, /Prepare inventory/);
  byId('inputs').click();
  const inputs = find(host, node => node.tagName === 'DETAILS' &&
    node.children[0].textContent === 'Scenario, rooms & opening inputs');
  assert.equal(inputs.open, true);
  author(ui); await ui.run();
  const img = find(host, node => node.tagName === 'IMG'), url = img.src;
  img.dispatch('error');
  assert.match(byId('preview').children[0].textContent, /image unavailable/);
  assert.match(byId('error').textContent, /result tables/);
  assert.ok(revoked.includes(url));
  ui.prepare();
  assert.ok(find(host, node => node.tagName === 'IMG'));
  assert.equal(byId('error').hidden, true);
  byId('clear').click();
  assert.equal(ui.getState().result, null);
  assert.doesNotMatch(ui.getState().preview.svg, /data-flow=/);
  ui.dispose();
});

function ordinaryText(node) {
  if (node.tagName === 'DETAILS' && node.children[0]?.textContent.startsWith('Technical details')) return '';
  return [node.textContent, ...node.children.map(ordinaryText)].join('\n');
}
test('same-named spaces have distinct plan keys and zero dilution shows its cause, not just seven days',async()=>{
  const state=setup();state.ui.dispose();
  const original=state.bridge.getDrawingScene;
  state.bridge.getDrawingScene=()=>{
    const scene=copy(original());
    scene.scenes[0].rooms.slice(0,2).forEach(room=>{room.label='Passage';});
    return scene;
  };
  const {document,host,find}=documentFor(state.bridge,state.runtime);
  const ui=UI.mount(document,document.defaultView,state.bridge,{wholeHouseOnly:true});
  ui.useWholeHouse(true);
  ui.setDraft({densityKgM3:1.2,links:ui.getState().draft.links.map(link=>({...link,cd:.6,pressurePa:0}))});
  const result=await ui.run();assert.equal(result.status,'converged',ui.getState().error);
  const details=host.querySelectorAll('details').filter(node=>node.dataset.roomKey);
  const labels=details.map(node=>node.children[0].textContent);
  assert.equal(details.length,result.metrics.rooms.length,'One detail section per analysed room');
  assert.equal(new Set(labels).size,labels.length,'No indistinguishable row labels');
  const passages=labels.filter(label=>label.includes('Passage'));
  assert.equal(passages.length,2);
  assert.ok(passages.every(label=>/R\d+/.test(label)));
  for(const detail of details){
    assert.equal(detail.open,false,'Room details are initially collapsed');
    const tables=detail.querySelectorAll('table');
    assert.equal(tables.length,1,'One room-specific table, not repeated whole-house tables');
    assert.equal(tables[0].children[1].children[0].children.length,2,'Metric/value columns');
    const rows=tables[0].children[2].children;
    assert.equal(rows.filter(row=>row.children[0].textContent==='Outdoor ACH (1/h)').length,1);
    assert.equal(rows.find(row=>row.children[0].textContent==='95% removal (minutes)').children[1].textContent,
      'No dilution — zero solved inflow');
    assert.match(ordinaryText(detail),/Zero solved inflow/);
    for(const other of labels.filter(label=>label!==detail.children[0].textContent))
      assert.ok(!ordinaryText(detail).includes(other),'Other rooms are not repeated in this section');
  }
  for(const title of ['Rooms —','Room ventilation and','Source-free, perfectly mixed','2D room model depths'])
    assert.ok(!find(host,node=>node.tagName==='TABLE'&&node.children[0]?.textContent.startsWith(title)),
      `No duplicate ${title} table`);
  details[0].open=true;
  ui.setCoverageBand(0,.5);
  const refreshed=host.querySelectorAll('details').filter(node=>node.dataset.roomKey);
  assert.equal(refreshed[0].open,true,'Expanded room survives presentation updates');
  assert.equal(refreshed[1].open,false);
  assert.equal(state.requests.length,1,'Presentation updates do not rerun airflow');
  assert.equal(result.zoneResults.length,result.inventory.rooms.length);
  ui.dispose();
});

test('blocked mounted findings are actionable once per input, name rooms and retain original evidence privately', async () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document), before = state.planner.exportProject();
  ui.prepare(); ui.addRoom(living); ui.addOpening(entry);
  ui.updateLink(ui.getState().draft.links[0].id, { enabled: true });
  const result = await ui.run();
  assert.equal(result.status, 'blocked');
  const section = find(host, node => node.tagName === 'DETAILS' && node.children[0]?.textContent === 'Findings & limitations');
  const items = section.children[1].children.map(node => node.textContent);
  for (const text of ['positive clear room volume', 'positive constant density', 'explicit operating free area',
    'explicit discharge coefficient', 'explicit signed pressure forcing'])
    assert.equal(items.filter(message => message.includes(text)).length, 1, text);
  assert.equal(items.filter(message => message.startsWith('Needed to run')).length, 5);
  assert.ok(items.some(message => /Living/i.test(message) && message.includes('signed pressure forcing')));
  assert.equal(section.open, true);
  const text = ordinaryText(host);
  assert.doesNotMatch(text, /\[object Object\]|"floorId"|missing-pressurePa|sourceDiagnostics\[|zones\[\d+\]|links\[\d+\]|\bnull\b/);
  assert.match(text, /No airflow inputs are needed to export a floor plan/);
  assert.match(text, /Needed to run/);
  const technical = find(host, node => node.tagName === 'DETAILS' &&
    node.children[0]?.textContent.startsWith('Technical details — exact'));
  assert.equal(technical.open, false);
  assert.match(technical.children[2].textContent, /missing-pressurePa/);
  assert.match(technical.children[2].textContent, /"floorId": "ground"/);
  assert.equal(result.scenario.densityKgM3, null);
  assert.equal(result.scenario.zones[0].volumeM3, null);
  assert.equal(state.planner.exportProject(), before);
  ui.dispose();
});

test('native input help is associated, names quantities and does not introduce physical defaults', () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document);
  ui.prepare(); ui.addRoom(living); ui.addOpening(entry);
  const roomTable = find(host, node => node.tagName === 'TABLE' && node.children[0]?.textContent.startsWith('Rooms —'));
  const selectedRoom = roomTable.children[2].children.find(row => /Living/i.test(row.children[1].textContent));
  assert.equal(selectedRoom.children[2].textContent, 'Yes');
  assert.equal(selectedRoom.children[3].textContent, 'Needed to run');
  assert.equal(selectedRoom.children[4].textContent, 'Not run');
  for (const label of ['Air density', 'Clear room volume', 'Operating free area', 'Discharge coefficient', 'Signed from → to forcing']) {
    const wrapper = find(host, node => node.tagName === 'LABEL' && node.textContent.startsWith(label));
    const [input, note] = wrapper.children;
    assert.ok(note.textContent.length > 35, label);
    assert.equal(input.attributes['aria-describedby'], note.id);
    assert.equal(input.placeholder, 'Not supplied');
    assert.equal(input.value, '');
  }
  assert.match(ordinaryText(host), /positive drives from → to, negative reverses it/);
  assert.equal(state.requests.length, 0);
  ui.dispose();
});

test('ordinary result tables have named columns, rounded signed values and distinguish zero from unavailable', async () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document), ids = author(ui);
  ui.setDraft({ planField: { enabled: false, spacingM: .5 } });
  ui.updateLink(ids.incoming, { pressurePa: -12 });
  const result = await ui.run(), flow = result.flowResults.find(row => row.id === ids.incoming).m3s;
  assert.ok(flow < 0);
  const table = find(host, node => node.tagName === 'TABLE' && node.children[0]?.textContent.startsWith('Links —'));
  const headers = table.children[1].children[0].children;
  assert.ok(headers.every(cell => cell.tagName === 'TH' && cell.scope === 'col'));
  const flowColumn = headers.findIndex(cell => cell.textContent === 'Signed flow (m³/s)');
  assert.ok(table.children[2].children.some(row => row.children[flowColumn].textContent === String(Number(flow.toPrecision(7)))));
  assert.doesNotMatch(ordinaryText(host), /"entityId"|"floorId"|\["zone"|outside-zero-Pa|arbitrary-zero-Pa/);
  for (const table of host.querySelectorAll('table'))
    assert.doesNotMatch(ordinaryText(table), /\[object Object\]|\{"|ground:entry|ground:living-window|ground:living/);
  const exported = JSON.parse(await ui.exportData('json').blob.text());
  assert.deepEqual(exported, result, 'formatting does not round or remove exported evidence');
  ui.updateLink(ids.incoming, { pressurePa: 0 }); await ui.run();
  const zeroTable = find(host, node => node.tagName === 'TABLE' && node.children[0]?.textContent.startsWith('Links —'));
  assert.ok(zeroTable.children[2].children.some(row => row.children[flowColumn].textContent === '0'));
  assert.ok(zeroTable.children[2].children.some(row => row.children[flowColumn].textContent === 'Not selected'));
  assert.equal(ui.getState().displayStatus.code, 'zero-flow');
  ui.dispose();
});

test('source and preview diagnostic copies collapse into one finding with floor context', async () => {
  const state = setup(); state.ui.dispose();
  const original = state.bridge.getDrawingScene;
  state.bridge.getDrawingScene = () => {
    const scene = copy(original());
    scene.scenes[0].diagnostics.push({ level: 'error', code: 'test-enclosure', message: 'Repair this enclosure in Design.' });
    return scene;
  };
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document); author(ui);
  const result = await ui.run();
  assert.equal(result.status, 'blocked');
  const section = find(host, node => node.tagName === 'DETAILS' && node.children[0]?.textContent === 'Findings & limitations');
  const issues = section.children[1].children.filter(node => node.textContent.includes('Repair this enclosure in Design.'));
  assert.equal(issues.length, 1);
  assert.match(issues[0].textContent, /Needed to run/);
  assert.ok(result.inventory.sourceFloorDiagnostics[0].diagnostics.some(item => item.code === 'test-enclosure'));
  ui.dispose();
});

test('Use whole house selects real rooms and openings with plan volumes, without a worker or project mutation', () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document), before = state.planner.exportProject();
  document.getElementById('hp-airflow-whole-house').click();
  const current = ui.getState();
  assert.equal(current.draft.zones.length, current.inventory.rooms.length);
  assert.ok(current.draft.zones.every(zone => zone.volumeM3 > 0));
  assert.ok(current.draft.zones.every(zone => /Plan estimate/.test(zone.volumeSource)));
  assert.equal(current.draft.links.length, current.inventory.openings.filter(row => row.adjacencyStatus === 'known').length);
  assert.equal(current.draft.densityKgM3, null);
  assert.ok(current.draft.links.every(link => link.cd === null && link.pressurePa === null && link.freeAreaM2 === null));
  assert.equal(state.requests.length, 0);
  assert.equal(state.planner.exportProject(), before);
  assert.ok(find(host, node => node.tagName === 'INPUT' && node.value === current.draft.zones[0].volumeM3));
  document.getElementById('hp-airflow-plan-areas').click();
  assert.ok(ui.getState().draft.links.some(link => link.freeAreaM2 > 0));
  assert.equal(state.requests.length, 0);
  ui.dispose();
});

test('explicit run refreshes whole-house plan estimates, but never overwrites manual volume and area overrides', async () => {
  const { ui, bridge, requests, planner } = setup(), before = planner.exportProject();
  ui.useWholeHouse(); ui.useOpeningAreaEstimates();
  const [manual, automatic] = ui.getState().draft.zones, link = ui.getState().draft.links[0];
  ui.updateZone(manual.id, { volumeM3: 123 });
  ui.updateLink(link.id, { freeAreaM2: .1 });
  const original = bridge.getDrawingScene;
  bridge.getDrawingScene = () => {
    const scene = copy(original());
    for (const floor of scene.scenes) floor.wallHeightM *= 1.5;
    return scene;
  };
  ui.sync();
  assert.equal(requests.length, 0, 'geometry notifications do not run');
  assert.equal(ui.getState().draft.zones.find(zone => zone.id === automatic.id).volumeM3, automatic.volumeM3);
  const result = await ui.run();
  assert.equal(result.scenario.zones.find(zone => zone.id === manual.id).volumeM3, 123);
  assert.ok(Math.abs(result.scenario.zones.find(zone => zone.id === automatic.id).volumeM3 - automatic.volumeM3 * 1.5) < 1e-10);
  assert.equal(result.scenario.links.find(row => row.id === link.id).freeAreaM2, .1);
  assert.ok(result.scenario.zones.find(zone => zone.id === manual.id).volumeSource.includes('override'));
  assert.equal(result.status, 'blocked', 'geometry alone cannot invent pressure, density or Cd');
  assert.ok(!result.findings.some(item => item.code === 'missing-volume'));
  assert.equal(requests.length, 1);
  assert.equal(planner.exportProject(), before);
  ui.dispose();
});

test('native whole-house run includes every floor even after partial import or new scenario, with explicit missing inputs', async () => {
  const { ui, planner, requests } = setup({ wholeHouseOnly: true }), before = planner.exportProject();
  const result = await ui.run();
  assert.equal(result.status, 'blocked');
  assert.equal(result.scenario.zones.length, result.inventory.rooms.length);
  assert.deepEqual(new Set(result.scenario.zones.map(zone => zone.room.floorId)), new Set(['ground', 'upper']));
  assert.ok(result.findings.some(finding => finding.code === 'missing-density'));
  assert.ok(result.findings.some(finding => finding.code === 'missing-pressurePa'));
  assert.ok(result.scenario.links.every(link => link.cd === null && link.pressurePa === null && link.freeAreaM2 === null));
  const partial = { ...result.scenario, zones: result.scenario.zones.slice(0, 1), links: [] };
  ui.importScenario(JSON.stringify(partial));
  assert.equal((await ui.run()).scenario.zones.length, result.inventory.rooms.length);
  ui.addScenario();
  assert.equal((await ui.run()).scenario.zones.length, result.inventory.rooms.length);
  assert.equal(requests.length, 3);
  assert.equal(planner.exportProject(), before);
  ui.dispose();
});

test('native whole-house display-floor selection retains running and published snapshots without physical navigation', async () => {
  const { ui, planner, requests, calls } = setup({ pending: true, wholeHouseOnly: true });
  ui.prepare(); ui.useOpeningAreaEstimates();
  ui.setDraft({ densityKgM3: 1.2, links: ui.getState().draft.links.map(link => ({ ...link, cd: .6, pressurePa: 0 })) });
  const before = planner.exportProject(), draft = ui.getState().draft;
  const pending = ui.run();
  ui.setDisplayFloor('upper');
  assert.equal(ui.getState().busy, true);
  assert.equal(calls.cancel, 0);
  resolve(requests[0]);
  const result = await pending;
  assert.equal(result.status, 'converged');
  assert.equal(result.zoneResults.length, result.inventory.rooms.length);
  assert.equal(ui.getState().preview.floorId, 'upper');
  ui.setDisplayFloor('ground');
  assert.equal(ui.getState().result, result);
  assert.deepEqual(ui.getState().draft, draft);
  assert.equal(requests.length, 1);
  assert.equal(planner.exportProject(), before);
  assert.equal(ui.setDisplayFloor('unknown'), null);
  ui.dispose();
});

test('native mounting exposes input review but no room-selection or inventory setup requirement', () => {
  const state = setup(); state.ui.dispose();
  const { document, host } = documentFor(state.bridge, state.runtime);
  const before = state.planner.exportProject();
  const ui = UI.mount(document, document.defaultView, state.bridge, { wholeHouseOnly: true });
  for (const id of ['whole-house', 'prepare', 'add-room', 'add-opening'])
    assert.equal(document.getElementById(`hp-airflow-${id}`), undefined);
  assert.doesNotMatch(ordinaryText(host), /Room to add|Exact room reference|Remove room|Choose a room first/);
  assert.equal(document.getElementById('hp-airflow-run').textContent, 'Run whole-house airflow');
  assert.equal(ui.getState().draft.zones.length, ui.getState().inventory.rooms.length);
  assert.equal(state.requests.length, 0);
  assert.equal(state.planner.exportProject(), before);
  ui.dispose();
});

test('native whole-house pending runs reject active and inactive geometry edits and explicit cancellation', async () => {
  const { ui, bridge, requests } = setup({ pending: true, wholeHouseOnly: true });
  const original = bridge.getDrawingScene;
  const pending = ui.run();
  bridge.getDrawingScene = () => {
    const scene = copy(original()); scene.scenes[1].wallHeightM *= 1.5; return scene;
  };
  ui.sync(); resolve(requests[0]);
  assert.equal(await pending, null);
  const rerun = ui.run(); resolve(requests[1]);
  const result = await rerun;
  const room = result.inventory.rooms.find(room => room.ref.floorId === 'upper');
  assert.ok(Math.abs(result.scenario.zones.find(zone => refKeyForTest(zone.room) === refKeyForTest(room.ref)).volumeM3
    - room.usableAreaM2 * original().scenes[1].wallHeightM * 1.5) < 1e-9);
  const cancelled = ui.run(); ui.cancel(); resolve(requests[2]);
  assert.equal(await cancelled, null);
  assert.equal(ui.getState().result, null);
  ui.dispose();
});

function refKeyForTest(ref) { return JSON.stringify([ref.floorId, ref.entityId]); }

test('blocked native map names missing physical inputs beside the preview, not only below it', async () => {
  const state = setup(); state.ui.dispose();
  const { document, host, find } = documentFor(state.bridge, state.runtime);
  const ui = UI.mount(document, document.defaultView, state.bridge, { wholeHouseOnly: true });
  await ui.run();
  const needed = document.getElementById('hp-airflow-required-inputs');
  assert.ok(needed, 'Blocked preview needs inline missing-input guidance.');
  assert.equal(needed.hidden, false);
  const text = ordinaryText(needed);
  assert.match(text, /No velocity heatmap.*inputs are missing/i);
  assert.match(text, /air density/i);
  assert.match(text, /operating free area/i);
  assert.match(text, /discharge coefficient/i);
  assert.match(text, /pressure forcing/i);
  const map = find(host, node => node.className === 'hp-airflow-study-map');
  assert.ok(map.children.indexOf(needed) < map.children.indexOf(document.getElementById('hp-airflow-preview')));
  ui.clearResult();
  assert.equal(needed.hidden, true);
  ui.dispose();
});

const currentWeather = () => ({
  densityKgM3: 1.18, densitySource: 'PsychroLib fixture, known supplied state',
  weather: { id: 'fixture-model', kind: 'current-model',
    units: { temperatureC: 'C', rhPct: '%', pressurePa: 'Pa', windSpeedMps: 'm/s', windFromDeg: 'deg' },
    source: { label: 'Mocked regional model', windReferenceHeightM: 10 },
    records: [{ timestamp: '2026-09-17T12:00:00Z', temperatureC: 25, rhPct: 60, pressurePa: 100000,
      windSpeedMps: 4, windFromDeg: 0, missing: [] }] }
});
test('whole-house opening actions change exact floor records in one Undo step without navigation or analysis', async () => {
  const { ui, planner, requests } = setup({ wholeHouseOnly: true });
  ui.prepare();
  const before = planner.exportProject(), active = planner.getProject().activeFloorId;
  const revision = planner.getProject().revision;
  assert.equal(ui.openAll('door'), true, ui.getState().error);
  assert.equal(planner.getProject().revision, revision + 1);
  assert.equal(planner.getProject().activeFloorId, active);
  assert.equal(requests.length, 0);
  assert.ok(ui.getState().inventory.openings.filter(opening => ['hinged', 'sliding'].includes(opening.kind))
    .every(opening => opening.operation.openFraction === 1));
  planner.undo();
  const original = JSON.parse(before), restored = JSON.parse(planner.exportProject());
  for (const name of ['doorEdits', 'windowEdits', 'floors', 'legacy']) assert.deepEqual(restored[name], original[name]);
  assert.equal(ui.openAll('window'), true, ui.getState().error);
  assert.ok(ui.getState().inventory.openings.filter(opening => opening.kind === 'window')
    .every(opening => opening.operation.openFraction === 1));
  const unchanged = planner.exportProject();
  assert.throws(() => planner.execute({ type: 'set-opening-operations', openFraction: 0,
    openings: [entry, { floorId: 'missing', entityId: 'missing' }] }), /host.*missing/);
  assert.equal(planner.exportProject(), unchanged, 'mixed valid and invalid batch is atomic');
  ui.dispose();
});
test('native one Run action retrieves weather, fills estimates and computes all floors without asking for rooms or manual flow inputs', async () => {
  const lookups = [];
  const { ui, planner, requests } = setup({ wholeHouseOnly: true,
    getWeatherEstimate: async mode => { lookups.push(mode); return currentWeather(); } });
  const before = planner.exportProject();
  ui.prepare();
  assert.equal(lookups.length, 0);
  const output = await ui.runWithWeather();
  assert.equal(output?.status, 'converged', ui.getState().error);
  assert.deepEqual(lookups, ['current']);
  assert.equal(output.scenario.zones.length, 6);
  assert.ok(output.flowResults.some(row => Math.abs(row.m3s) > 1e-5));
  assert.equal(planner.exportProject(), before);
  const source = output.scenario.sources.pressurePa;
  assert.match(source, /Per-floor rectangular approximation/);
  ui.setDisplayFloor('upper');
  assert.equal(requests.length, 1); assert.equal(lookups.length, 1);
  const second = await ui.runWithWeather();
  assert.equal(second.status, 'converged'); assert.equal(lookups.length, 1);
  assert.equal(second.scenario.sources.pressurePa, source);
  const strict = await ui.runWithWeather('open', 'auto', false, 'constant');
  assert.equal(strict.status, 'converged');
  assert.equal(lookups.length, 2, 'changing the pressure method must not reuse the old managed estimate');
  assert.match(strict.scenario.sources.pressurePa, /Strict constant rectangular/);
  ui.dispose();
});
test('current weather failure and timeout preserve draft inputs; Clear, cancellation, edits and applied-source changes reject late responses', async () => {
  const failures = [
    async () => { throw new Error('Provider unavailable'); },
    async () => ({ ...currentWeather(), densityKgM3: null }),
  ];
  for (const getWeatherEstimate of failures) {
    const { ui, requests } = setup({ wholeHouseOnly: true, getWeatherEstimate });
    ui.prepare(); const before = ui.getState().draft;
    assert.equal(await ui.runWithWeather(), null);
    assert.deepEqual(ui.getState().draft, before); assert.equal(requests.length, 0);
    assert.ok(ui.getState().error); ui.dispose();
  }
  for (const change of ['clear', 'cancel', 'draft', 'source', 'display', 'timeout']) {
    let complete, contextKey = 'applied-1';
    const { ui, requests, jobs } = setup({ wholeHouseOnly: true, timers: true,
      getWeatherContextKey: () => contextKey,
      getWeatherEstimate: () => new Promise(resolve => { complete = resolve; }) });
    ui.prepare(); const before = ui.getState().draft;
    const running = ui.runWithWeather();
    assert.equal(ui.getState().busy, true);
    if (change === 'clear') ui.clearResult();
    if (change === 'cancel') ui.cancel();
    if (change === 'draft') ui.setDraft({ densityKgM3: 1.15 });
    if (change === 'source') { contextKey = 'applied-2'; ui.sync(); }
    if (change === 'display') ui.setDisplayFloor('upper');
    if (change === 'timeout') [...jobs.values()][0]();
    complete(currentWeather());
    const output = await running;
    if (change === 'display') {
      assert.equal(output.status, 'converged', ui.getState().error);
      assert.equal(ui.getState().floorId, 'upper');
    } else {
      assert.equal(output, null); assert.equal(requests.length, 0);
      assert.equal(ui.getState().busy, false);
      assert.deepEqual(ui.getState().draft, change === 'draft' ? { ...before, densityKgM3: 1.15 } : before);
    }
    ui.dispose();
  }
});
test('saved complete weather is reused with supplied-input density and source changes invalidate computed weather-forcing', async () => {
  let weatherCalls = 0;
  const { ui, planner } = setup({ wholeHouseOnly: true, getWeatherEstimate: async (mode, sample) => {
    weatherCalls++; assert.equal(mode, 'saved'); assert.equal(sample.timestamp, '2026-09-17T12:00:00Z');
    return { densityKgM3: 1.18, densitySource: 'PsychroLib saved fixture' };
  } });
  const project = JSON.parse(planner.exportProject());
  project.environment.weather = currentWeather().weather;
  planner.importProject(JSON.stringify(project));
  ui.prepare();
  const output = await ui.runWithWeather();
  assert.equal(output?.status, 'converged', ui.getState().error);
  assert.equal(weatherCalls, 1);
  const changed = JSON.parse(planner.exportProject());
  changed.environment.weather.records[0].windSpeedMps = 7;
  planner.importProject(JSON.stringify(changed));
  assert.equal(ui.getState().result, null);
  assert.equal(await ui.run(), null);
  assert.match(ui.getState().error, /stale forcing was not used/);
  assert.equal((await ui.runWithWeather()).status, 'converged');
  assert.equal(weatherCalls, 2);
  ui.dispose();
});

test('deliberate same-value weather-input overrides become manual, retain documented intent and no longer rederive', async () => {
  const { ui, planner } = setup({ wholeHouseOnly: true, getWeatherEstimate: async () => currentWeather() });
  ui.prepare(); await ui.runWithWeather();
  const state = ui.getState(), exterior = state.draft.links.find(link => [link.from, link.to].includes('outside'));
  ui.setDraft({ densityKgM3: state.draft.densityKgM3 });
  ui.updateLink(exterior.id, { pressurePa: exterior.pressurePa, cd: exterior.cd });
  assert.match(ui.getState().draft.sources.densityKgM3, /User-supplied/);
  const changed = JSON.parse(planner.exportProject());
  changed.building.wallHeightM = 3.3;
  changed.legacy.context.cfg.ceilingHeight = 3.3;
  changed.floors[0].wallHeightM = 3.3; changed.floors[0].legacy = copy(changed.legacy);
  planner.importProject(JSON.stringify(changed));
  const output = await ui.runWithWeather();
  assert.equal(output.status, 'converged', ui.getState().error);
  const link = output.scenario.links.find(row => row.id === exterior.id);
  assert.equal(link.pressurePa, exterior.pressurePa); assert.equal(link.cd, exterior.cd);
  assert.equal(output.scenario.densityKgM3, state.draft.densityKgM3);
  ui.dispose();
});
