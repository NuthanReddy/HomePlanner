import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { analyzeActivities, readFloors, candidates, electricalRows, endpoints, type Floor, type Rect, type Room, type Review } from '../src/platform/analysis-ergonomics'
import type { PlannerSceneSnapshot } from '../src/domain/project/types'
const require = createRequire(import.meta.url)
const regions = require('../planner-regions.js'), geometry = require('../planner-model.js')
const { createFixture, controllerFor } = require('./fixtures/drawing-fixtures.cjs')

function room(id: string, rect: Rect, usableRegions = [rect]): Room {
  return { id, label: id, type: 'living', rect, usableRegions, service: false }
}
function floor(): Floor {
  return { id: 'ground', rooms: [room('room', { x: 0, y: 0, w: 8, h: 5 })], walls: [], openings: [], errors: [],
    furniture: [
      { id: 'dining', roomId: 'room', label: 'Dining table', type: 'dining-table', rect: { x: .5, y: .5, w: 1, h: 1 } },
      { id: 'sofa', roomId: 'room', label: 'Sofa', type: 'sofa', rect: { x: 6, y: .5, w: 1, h: 1 } },
    ] }
}
const dining = (review: Review) => review.flows.find(flow => flow.label === 'Dining to rest')!.legs[0]
const review = (f: Floor) => analyzeActivities([f], {}, regions, geometry)

test('whole-house edited multi-floor snapshots are immutable; absent appliances/tools remain unknown', () => {
  const planner = controllerFor(createFixture('multiple-floors').project)
  const before = planner.exportProject(), floors = readFloors(planner.getScenes())
  const result = analyzeActivities(floors, {}, regions, geometry)
  assert.equal(result.floors.length, 2)
  assert(result.flows.some(flow => flow.floorId === 'upper' && /tool access/.test(flow.label)))
  assert.equal(result.flows[0].legs[0].status, 'unknown')
  assert.equal(candidates(endpoints(floors), 'fridge').length, 0)
  assert.equal(candidates(endpoints(floors), 'cook').length, 0)
  const bath = result.flows.find(flow => flow.label.startsWith('Bath to clothes'))!
  assert.equal(bath.legs[0].status, 'estimated', bath.legs[0].reason)
  assert.match(bath.legs[0].reason, /Room-level/)
  assert.equal(planner.exportProject(), before)
})

test('solid walls and windows block connections; actual ground-level apertures restore point routes', () => {
  const f = floor()
  f.rooms = [room('left', { x: 0, y: 0, w: 3.9, h: 5 }), room('right', { x: 4.1, y: 0, w: 3.9, h: 5 })]
  f.furniture[0].roomId = 'left'; f.furniture[1].roomId = 'right'
  f.walls = [{ id: 'wall', start: { x: 4, y: 0 }, end: { x: 4, y: 5 }, thicknessM: .2 }]
  assert.equal(dining(review(f)).status, 'blocked')
  const opening = { id: 'door', wallId: 'wall', kind: 'passage', offsetM: 3, widthM: 1, sillM: 0, source: {} }
  f.openings = [{ ...opening, kind: 'window' }]
  assert.equal(dining(review(f)).status, 'blocked')
  f.openings = [{ ...opening, sillM: .5 }]
  assert.equal(dining(review(f)).status, 'blocked')
  f.openings = [opening]
  const leg = dining(review(f))
  assert.equal(leg.status, 'estimated', leg.reason)
  assert(leg.path.some(p => p.y >= 3 && p.y <= 4), 'must detour through actual aperture')
  assert(leg.turns! >= 2)
  assert(leg.distanceM! > 5)
})

test('concave exact regions do not admit bounding-box shortcuts; reservations and furniture break or detour routes', () => {
  const f = floor()
  f.rooms[0].usableRegions = [{ x: 0, y: 0, w: 2, h: 5 }, { x: 0, y: 3, w: 8, h: 2 }]
  f.furniture[1].rect.y = 3.5
  const leg = dining(review(f))
  assert.equal(leg.status, 'estimated')
  assert(leg.path.some(p => p.y >= 3))
  for (let i = 1; i < leg.path.length; i++) {
    const a = leg.path[i - 1], b = leg.path[i]
    for (let t = 0; t <= 1; t += .02) {
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      assert(f.rooms[0].usableRegions.some(r => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h))
    }
  }
  f.rooms.push({ ...room('lift', { x: 3.1, y: 3.1, w: 1, h: 1.8 }), service: true,
    reservationFootprint: { x: 3, y: 3, w: 1.2, h: 2 } })
  assert.equal(dining(review(f)).status, 'blocked')
  f.rooms.pop()
  f.furniture.push({ id: 'obstacle', type: 'cupboard', label: 'Blocker', roomId: 'room', rect: { x: 3, y: 3, w: 1, h: 2 } })
  assert.equal(dining(review(f)).status, 'blocked')
  f.rooms[0].usableRegions = []
  assert.equal(dining(review(f)).status, 'unsupported')
})

test('cross-floor mappings, deleted references, ambiguous objects and physical errors are explicit', () => {
  const f = floor(), upper = { ...floor(), id: 'upper', furniture: floor().furniture.map(item => ({ ...item, id: `upper:${item.id}` })) }
  const cross = analyzeActivities([f, upper], { 'ground:rest': 'upper:sofa' }, regions, geometry)
  assert.equal(dining(cross).status, 'unsupported')
  assert.equal(dining(cross).path.length, 0)
  assert.equal(dining(analyzeActivities([f], { 'ground:rest': 'deleted' }, regions, geometry)).status, 'unknown')
  f.furniture.push({ ...f.furniture[1], id: 'second-sofa' })
  assert.equal(dining(review(f)).status, 'unknown')
  f.furniture.pop(); f.errors = ['Invalid overlapping physical rooms']
  assert.equal(dining(review(f)).status, 'unsupported')
  const parsed = readFloors([{ floorId: 'ground', revision: 1, rooms: [], walls: [], openings: [], furniture: [],
    diagnostics: [{ level: 'error', message: 'bad scene' }] } as PlannerSceneSnapshot])
  assert.deepEqual(parsed[0].errors, ['bad scene'])
})

test('double hinged-door operation uses canonical leaves; screen is conservative and not clearance certification', () => {
  const f = floor()
  f.walls = [{ id: 'wall', start: { x: 0, y: 0 }, end: { x: 8, y: 0 }, thicknessM: .1 }]
  f.openings = [{ id: 'double', wallId: 'wall', kind: 'hinged', offsetM: 0, widthM: 2, sillM: 0,
    source: { kind: 'hinged', offsetM: 0, widthM: 2, hinge: 'start', swing: 'right', leafCount: 2 } }]
  const result = review(f)
  assert(result.conflicts.some(finding => /Dining table/.test(finding)))
  assert(result.conflicts.every(finding => /conservative/.test(finding)))
})

test('all supported food/work activities use real endpoints; explicit electrical intent only annotates existing furniture', () => {
  const f = floor()
  f.furniture.push(...['refrigerator', 'sink', 'kitchen-counter', 'oven', 'workstation', 'table-rack'].map((type, i) => ({
    id: type, type, label: type, roomId: 'room', rect: { x: .5 + i, y: 3, w: .5, h: .5 },
  })))
  f.electricalEvidence = [
    { id: 'device-tool', pointId: null, furnitureId: 'table-rack', activity: 'tools', purpose: 'Stored tools', position: null, connectionKind: 'unknown', findings: [] },
    { id: 'unlocated-fridge', pointId: null, furnitureId: 'missing', activity: 'fridge', purpose: 'Unlocated appliance', position: null, findings: [] },
    { id: 'power-port', pointId: 'power-port', furnitureId: null, purpose: 'Power', connectionKind: 'power', position: { x: 2, y: 2 }, findings: [] },
  ]
  const all = review(f)
  assert(all.flows.find(flow => flow.label === 'Food preparation to dining')!.legs.every(leg => leg.status === 'estimated'))
  const work = all.flows.find(flow => /tool access/.test(flow.label))!
  assert(work.legs.every(leg => leg.status === 'estimated'))
  assert.equal(work.legs[0].distanceM, work.legs[1].distanceM)
  assert.equal(candidates(endpoints([f]), 'fridge').length, 1)
  assert.equal(candidates(endpoints([f]), 'tools')[0].id, 'table-rack')
  assert.match(electricalRows([f])[1].endpoint, /Unresolved furniture/)
  assert.equal(electricalRows([f])[2].located, true)
  assert.equal(electricalRows([f])[2].endpoint, 'No physical furniture endpoint')
})

test('T-shaped region, touching-only components and invalid endpoint footprints retain truthful access states', () => {
  const f = floor()
  f.rooms[0].usableRegions = [{ x: 0, y: 0, w: 8, h: 2 }, { x: 3, y: 2, w: 2, h: 3 }]
  assert.equal(dining(review(f)).status, 'estimated')
  f.rooms[0].usableRegions = [{ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 2, w: 6, h: 3 }]
  f.furniture[1].rect.y = 3
  assert.equal(dining(review(f)).status, 'blocked', 'corner contact is not a route')
  f.furniture[1].rect.y = 1.5
  assert.equal(dining(review(f)).status, 'unsupported')
})

test('multiple bedrooms use their own identifiable clothes storage without a whole-house repeated picker', () => {
  const f = floor()
  f.rooms = [room('bedroom-one', { x: 0, y: 0, w: 4, h: 5 }), room('bedroom-two', { x: 4, y: 0, w: 4, h: 5 })]
  f.furniture = ['one', 'two'].flatMap((suffix, i) => [
    { id: `bed-${suffix}`, type: 'bed', label: `Bed ${suffix}`, roomId: `bedroom-${suffix}`, rect: { x: .5 + i * 4, y: .5, w: 1, h: 1 } },
    { id: `closet-${suffix}`, type: 'cupboard', label: `Clothes ${suffix}`, roomId: `bedroom-${suffix}`, rect: { x: .5 + i * 4, y: 3, w: 1, h: 1 } },
  ])
  const result = review(f), sleeping = result.flows.filter(flow => flow.label.startsWith('Bath to clothes'))
  assert.equal(sleeping.length, 2)
  for (const flow of sleeping) {
    assert.equal(flow.legs[1].status, 'estimated')
    assert.equal(flow.legs[1].start!.roomId, flow.legs[1].end!.roomId)
    assert.equal(flow.legs[0].status, 'unknown', 'no bathroom fixture/room is invented')
  }
})

test('the stated arrangement budget reports unsupported output rather than guessed paths', () => {
  const f = floor()
  f.rooms[0].rect = { x: 0, y: 0, w: 205, h: 205 }
  f.rooms[0].usableRegions = Array.from({ length: 101 }, (_, i) => ({ x: i * 2, y: i * 2, w: 1.5, h: 1.5 }))
  const leg = dining(review(f))
  assert.equal(leg.status, 'unsupported')
  assert.match(leg.reason, /40,000-cell/)
  assert.equal(leg.distanceM, null)
  assert.deepEqual(leg.path, [])
})
