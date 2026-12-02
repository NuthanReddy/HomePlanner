import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createRequire } from 'node:module'
import { createAirflowWeatherTransport, type AirflowContext } from '../src/platform/analysis-airflow'
import type { PlannerApi } from '../src/domain/project/planner-api'
import { emptyMaterials } from '../src/platform/materials-api'

const require = createRequire(import.meta.url)
const { createFixture, controllerFor } = require('./fixtures/drawing-fixtures.cjs')
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
function fixture() {
  const planner: PlannerApi = controllerFor(createFixture('multiple-floors').project)
  const context: AirflowContext = { csrf: 'synthetic-csrf', blocked: false, record: {
    project_id: 'account-fixture', version: 3, can_undo: true, can_redo: false,
    document: { schema_version: 1, materials: emptyMaterials(), site: {
      width: null, depth: null, units: 'm', facing: 'N', category: 'A', use: 'res',
      height_m: null, floor_height_m: null, floors: null, stilt: false,
      roads: { N: null, E: null, S: null, W: null }, road_units: { N: 'm', E: 'm', S: 'm', W: 'm' },
      tdr: false, compounding: false, custom_setbacks: false, setback_front_m: null,
      setback_rear_m: null, setback_left_m: null, setback_right_m: null, split_edge: null, split_fraction: null,
      latitude: 17.385, longitude: 78.4867, time_zone: 'Asia/Kolkata', location_source: 'manual',
      location_accuracy_m: null, weather_source: 'location', obstacles: [],
    }, costs: {
      land_inr_m2: null, construction_inr_m2: null, stilt_inr_m2: null, land_sro_inr_m2: null,
      registration_percent: null, gst_percent: null, estimate_scope: 'partial', flat_sro_inr_m2: null,
      lrs_mode: null, lrs_rebate: null, brs_mode: null, brs_violated_m2: null, stilt_rate_mode: 'explicit',
    } },
  } }
  return { planner, context }
}
function response() {
  const sample = { temperatureC: 25, rhPct: 60, pressurePa: 100000, timestamp: '2026-09-17T12:00:00Z',
    windSpeedMps: 4, windFromDeg: 0 }
  return { project_id: 'account-fixture', version: 3, scope: 'weather-inputs-not-indoor-airflow',
    result: { status: 'ok', kind: 'air-density', output: { densityKgM3: 1.18 },
      engine: { name: 'PsychroLib', version: 'test' },
      inputs: { temperatureC: 25, rhPct: 60, pressurePa: 100000,
        source: { weatherId: 'weather-test', recordTimestamp: sample.timestamp } },
      weather: { id: 'weather-test', kind: 'current-model', requestedSite: { latitude: 17.385, longitude: 78.4867 },
        records: [sample] } } }
}
test('native airflow explicitly sends only applied owner/version/acknowledgement with CSRF and validates weather-density correspondence', async () => {
  const { planner, context } = fixture(), before = planner.exportProject()
  let calls = 0
  globalThis.fetch = async (url, options) => {
    calls++
    assert.equal(url, '/api/v1/projects/account-fixture/workspace/airflow/weather')
    assert.equal(options?.credentials, 'same-origin'); assert.equal(options?.cache, 'no-store')
    assert.deepEqual(options?.headers, { 'Content-Type': 'application/json', 'X-CSRF-Token': 'synthetic-csrf' })
    assert.deepEqual(JSON.parse(String(options?.body)), { inputs: { expected_version: 3, acknowledgeOpenMeteo: true } })
    return Response.json(response())
  }
  const transport = createAirflowWeatherTransport(planner, () => context)
  assert.equal(calls, 0)
  const result = await transport('current')
  assert.equal(result.densityKgM3, 1.18)
  assert.match(result.densitySource, /PsychroLib test.*100000 Pa absolute/)
  assert.equal(planner.exportProject(), before)
})
test('pending Site, unmatched coordinates, stale identities and in-flight version changes cannot replace weather inputs', async () => {
  const { planner, context } = fixture()
  let current: AirflowContext | null = null, calls = 0
  globalThis.fetch = async () => { calls++; return Response.json(response()) }
  const transport = createAirflowWeatherTransport(planner, () => current)
  await assert.rejects(transport('current'), /pending Site/)
  current = { ...context, blocked: true }
  await assert.rejects(transport('current'), /pending Site/)
  current = { ...context, record: { ...context.record, document: { ...context.record.document,
    site: { ...context.record.document.site, latitude: 0 } } } }
  await assert.rejects(transport('current'), /Site differ/)
  assert.equal(calls, 0)
  current = context
  for (const malformed of [{ ...response(), version: 2 }, { ...response(), project_id: 'another' },
    { ...response(), result: { ...response().result, inputs: { ...response().result.inputs, pressurePa: 95000 } } }]) {
    globalThis.fetch = async () => Response.json(malformed)
    await assert.rejects(transport('current'), /older project|current weather sample/)
  }
  globalThis.fetch = async () => { current = { ...context, record: { ...context.record, version: 4 } }; return Response.json(response()) }
  await assert.rejects(transport('current'), /changed during weather calculation/)
})
test('saved atmospheric record goes only to the supplied-density utility, with historical timestamp and unknown weather ID preserved', async () => {
  const { planner, context } = fixture(), sample = {
    temperatureC: 20, rhPct: 55, pressurePa: 95000, timestamp: '2025-12-31T23:00:00Z',
    weatherId: null, label: 'Historical fixture',
  }
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/v1/projects/account-fixture/analysis/air-density')
    const { inputs } = JSON.parse(String(options?.body))
    assert.equal(inputs.temperatureC, 20); assert.equal(inputs.pressurePa, 95000)
    assert.equal(inputs.source.recordTimestamp, sample.timestamp)
    assert.equal(Object.hasOwn(inputs.source, 'weatherId'), false)
    return Response.json({ project_id: 'account-fixture', scope: 'supplied-input-utility-not-plan-study',
      result: { status: 'ok', kind: 'air-density', inputs, output: { densityKgM3: 1.1 },
        engine: { name: 'PsychroLib', version: 'test' } } })
  }
  const result = await createAirflowWeatherTransport(planner, () => context)('saved', sample)
  assert.equal(result.densityKgM3, 1.1)
  assert.equal(result.weather, undefined)
  assert.match(result.densitySource, /2025-12-31/)
})
