import assert from 'node:assert/strict'
import test from 'node:test'
import { rankAIPlans, planDistance, validateAIPlanningPreferences, aiFeet, aiSquareFeet, aiRangesInFeet, aiRangesInMetres, aiRoomTypes, parseAISolveResult, type AIPlan, type AIRange, type AIRoomType } from '../src/platform/ai-plans'

test('CP-SAT transport refuses mismatched identity, invalid status and malformed geometry', () => {
  const valid = { requestId: 'current', status: 'FEASIBLE', searchStatus: 'UNKNOWN',
    engine: { name: 'OR-Tools CP-SAT', version: '9.14.6206', gridM: .0001 },
    candidates: [{ placements: [{ id: 'bed-1', rotated: false, carpet: { x: 1, y: 2, w: 3, h: 4 } }] }],
    messages: ['Finite lattice only.'], wallTimeSeconds: 1 }
  assert.deepEqual(parseAISolveResult(valid, 'current').candidates, valid.candidates)
  assert.throws(() => parseAISolveResult(valid, 'stale'), /mismatched/)
  assert.throws(() => parseAISolveResult({ ...valid, status: 'INFEASIBLE' }, 'current'), /incompatible/)
  assert.throws(() => parseAISolveResult({ ...valid, status: 'made-up' }, 'current'), /Invalid/)
  assert.throws(() => parseAISolveResult({ ...valid, candidates: [{ placements: [
    { ...valid.candidates[0].placements[0], carpet: { x: NaN, y: 0, w: 0, h: 1 } },
  ] }] }, 'current'), /geometry/)
  assert.throws(() => parseAISolveResult({ ...valid, engine: { ...valid.engine, name: 'greedy' } }, 'current'), /Invalid/)
  const passage = { x: 2, y: 0, w: .9144, h: 12 }
  assert.deepEqual(parseAISolveResult({ ...valid, candidates: [{ ...valid.candidates[0], passage }] }, 'current').candidates[0].passage, passage)
  assert.throws(() => parseAISolveResult({ ...valid, candidates: [{ ...valid.candidates[0], passage: { ...passage, w: NaN } }] }, 'current'), /passage/)
})

test('AI measurements use feet and square feet with a single conversion into solver SI', () => {
  assert.equal(aiFeet(3.048), 10)
  assert(Math.abs(aiSquareFeet(9.290304) - 100) < 1e-12)
  const ranges = Object.fromEntries(aiRoomTypes.map(type => [type, {
    minW: 10, minD: 12, maxW: 15, maxD: 18,
  }])) as Record<AIRoomType, AIRange>
  const si = aiRangesInMetres(ranges)
  assert.equal(si.bedroom.minW, 3.048)
  assert(Math.abs(si.bedroom.minD - 3.6576) < 1e-12)
  const restored = aiRangesInFeet(si)
  for (const type of aiRoomTypes) for (const key of ['minW', 'minD', 'maxW', 'maxD'] as const)
    assert(Math.abs(restored[type][key] - ranges[type][key]) < 1e-12)
  assert.equal(ranges.bedroom.minW, 10)
})

function plan(id: string, x: number, area: number, exposure: number): AIPlan {
  return { id, sourceKey: 'unchanged', floorId: 'ground', seed: Number(id) || 1,
    core: { x: 0, y: 0, w: 10, h: 10 }, warnings: [], accessChecked: true,
    rooms: [{ id: 'bed-1', type: 'bedroom', label: 'Bedroom', rect: { x, y: 1, w: 3, h: 3 }, areaM2: 9 }],
    metrics: { usableAreaM2: area, unassignedAreaM2: 0, exteriorExposureM: exposure, plumbingDistanceM: null, exteriorRoomCount: 1 } }
}
test('ranking removes duplicates and labels lower Pareto tiers without padding the result', () => {
  const a = plan('1', 1, 9, 3), duplicate = plan('2', 1, 9, 3), dominated = plan('3', 6, 8, 2)
  assert.equal(rankAIPlans([a, duplicate, dominated]).length, 2)
  assert.equal(rankAIPlans([a, duplicate, dominated])[1].paretoRank, 1)
  assert.equal(rankAIPlans([a, duplicate], 3).length, 1)
  assert.equal(rankAIPlans([a, dominated], 1)[0].paretoRank, 0)
  assert.equal(planDistance(a, duplicate), 0)
})
test('ranking returns a bounded diverse Pareto set and does not mutate candidates', () => {
  const candidates = [plan('1', 1, 10, 1), plan('2', 4, 9, 3), plan('3', 7, 8, 5)]
  const before = JSON.stringify(candidates)
  assert.equal(rankAIPlans(candidates).length, 3)
  assert.equal(rankAIPlans(candidates, 2).length, 2)
  assert.equal(JSON.stringify(candidates), before)
  assert.deepEqual(rankAIPlans(candidates).map(item => item.id), rankAIPlans(candidates).map(item => item.id))
})
test('selected objectives alone govern Pareto ranking, with no light/energy fallback', () => {
  const area = plan('1', 1, 12, 1), direction = plan('2', 7, 9, 20)
  area.metrics.vastuPenalty = 2; direction.metrics.vastuPenalty = 0
  assert.equal(rankAIPlans([area, direction], 1, ['vastu'])[0].id, direction.id)
  assert.equal(rankAIPlans([area, direction], 1, ['space'])[0].id, area.id)
  assert.deepEqual(rankAIPlans([area, direction], 3, ['vastu', 'space']).map(p => p.paretoRank), [0, 0])
  assert.deepEqual(rankAIPlans([area, direction], 3, []).map(p => p.paretoRank), [0, 0])
  assert.throws(() => rankAIPlans([area], 1, ['light']), /simulation-backed/)
  assert.throws(() => rankAIPlans([area], 1, ['energy']), /simulation-backed/)
  delete area.metrics.vastuPenalty
  assert.throws(() => rankAIPlans([area], 1, ['vastu']), /no candidate evidence/)
  area.metrics.exteriorRoomCount = 3; direction.metrics.exteriorRoomCount = 1
  assert.equal(rankAIPlans([area, direction], 1, [])[0].id, area.id,'Outer-wall preference could be disabled by clearing additional objectives.')
  delete area.metrics.exteriorRoomCount
  assert.throws(() => rankAIPlans([area], 1, []), /Built-in outer-wall preference has no candidate evidence/)
})
test('preflight refuses unavailable/conflicting rules but leaves optional and zero-count types unconstrained', () => {
  const input = { counts: { living: 1, dining: 1, bedroom: 2, kitchen: 1, bathroom: 1, pooja: 1, lift: 1, staircase: 1 },
    objectives: ['vastu', 'space'] as const, adjacency: [] }
  const valid = { ...input, objectives: [...input.objectives],
    adjacency: [{ fromType: 'kitchen', toType: 'living', relation: 'required' }] as const }
  validateAIPlanningPreferences({ ...valid, adjacency: [...valid.adjacency] })
  assert.throws(() => validateAIPlanningPreferences({ ...input, objectives: ['energy'] }), /simulation/)
  validateAIPlanningPreferences({ ...valid, objectives: ['space'], counts: { ...input.counts, kitchen: 0 },
    adjacency: [...valid.adjacency] })
  validateAIPlanningPreferences({ ...input, objectives: [], adjacency: [] })
  assert.throws(() => validateAIPlanningPreferences({ ...input, objectives: [], adjacency: [
    { fromType: 'pooja', toType: 'bathroom', relation: 'required' },
  ] }), /separation/)
  assert.throws(() => validateAIPlanningPreferences({ ...input, objectives: [], adjacency: [
    { fromType: 'bathroom', toType: 'kitchen', relation: 'required' },
  ] }), /mandatory/)
  assert.throws(() => validateAIPlanningPreferences({ ...input, objectives: [], adjacency: [
    ...valid.adjacency, { fromType: 'living', toType: 'kitchen', relation: 'forbidden' },
  ] }), /conflicting/)
  assert.throws(() => validateAIPlanningPreferences({ ...input, objectives: [], adjacency: [
    { fromType: 'staircase', toType: 'living', relation: 'required' },
  ] }), /no enclosing shared walls/)
  validateAIPlanningPreferences({ ...input, counts: { ...input.counts, staircase: 0 }, objectives: [], adjacency: [
    { fromType: 'staircase', toType: 'living', relation: 'required' },
  ] })
})
