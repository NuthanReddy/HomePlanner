import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOpenStudioHandoff } from '../src/domain/export/openstudio-handoff'
import type { DrawingSceneSnapshot, ProjectSnapshot } from '../src/domain/project/types'

function fixture(regions = [{ x: 1, y: 2, w: 4, h: 2 }], headingDeg = 0) {
  const project = { id: 'test-project', revision: 7, floors: [{ id: 'ground' }] } as ProjectSnapshot
  const drawing = {
    projectId: project.id, revision: project.revision, inputFingerprint: '{"opaque":"not-a-hash"}',
    scenes: [{ floorId: 'ground', coordinateSpace: 'site-local', floorElevationM: 3,
      wallHeightM: 2.8, headingDeg, rooms: [{ id: 'ground:living', label: 'Living', usableRegions: regions,
        usableAreaM2: regions.reduce((area, r) => area + r.w * r.h, 0) }] }],
    diagnostics: [],
  } as unknown as DrawingSceneSnapshot
  return { project, drawing }
}

test('exports exact regions, dimensions, world coordinates and unchanged provenance', () => {
  const input = fixture(), before = JSON.stringify(input)
  const { script, report } = buildOpenStudioHandoff(input.project, input.drawing)
  assert.equal(JSON.stringify(input), before)
  assert.equal(report.status, 'geometry-only-not-simulation-ready')
  assert.equal(report.source.inputFingerprint, input.drawing.inputFingerprint)
  assert.equal(report.rooms[0].areaM2, 8)
  assert.equal(report.rooms[0].volumeM3, 22.4)
  const part = report.parts[0]
  assert.equal(part.surfaces.length, 6)
  assert.deepEqual(part.surfaces[0].vertices, [[1, -2, 3], [5, -2, 3], [5, -4, 3], [1, -4, 3]])
  assert.match(script, /OpenStudio::Model::Surface\.new/)
  assert.match(script, /Output directory already exists/)
  assert.match(script, /model\.save\(path, false\)/)
  const embedded = JSON.parse(script.split('__END__\n')[1])
  assert.deepEqual(embedded.drawing, input.drawing)
  assert.equal(embedded.report.missingInputs.length, 9)
  assert.match(report.openings, /not auto-rehosted/)
})

test('surface winding points outward including rotated floors and elevations', () => {
  const input = fixture(undefined, 90), { report } = buildOpenStudioHandoff(input.project, input.drawing)
  const part = report.parts[0]
  const centre = [-3, -3, 4.4]
  for (const surface of part.surfaces) {
    const [a, b, c] = surface.vertices
    const u = b.map((n, i) => n - a[i]), v = c.map((n, i) => n - a[i])
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const outward = a.map((n, i) => n - centre[i])
    assert(normal.reduce((sum, n, i) => sum + n * outward[i], 0) > 0, `${surface.type} points inward`)
  }
})

test('L regions and reservation exclusions never fill their bounding box', () => {
  const input = fixture([{ x: 0, y: 0, w: 4, h: 2 }, { x: 0, y: 2, w: 2, h: 2 }])
  const { report } = buildOpenStudioHandoff(input.project, input.drawing)
  assert.equal(report.rooms[0].areaM2, 12)
  assert.equal(report.parts.length, 2)
  assert.equal(new Set(report.parts.map(p => p.roomId)).size, 1)
  assert.equal(report.findings[0].code, 'fragmented-room')
  assert.equal(report.parts.reduce((sum, p) => sum + p.areaM2, 0), 12)
})

test('empty usable rooms stay zero; absent exact regions fail instead of rectangle fallback', () => {
  const input = fixture()
  const scene = input.drawing.scenes[0] as Record<string, unknown>
  const rooms = scene.rooms as Record<string, unknown>[]
  rooms.push({ id: 'ground:empty', usableRegions: [], usableAreaM2: 0 })
  const { report } = buildOpenStudioHandoff(input.project, input.drawing)
  assert.equal(report.rooms[1].areaM2, 0)
  assert.equal(report.parts.length, 1)
  delete rooms[0].usableRegions
  assert.throws(() => buildOpenStudioHandoff(input.project, input.drawing), /no exact usable regions/)
})

test('ordinary rectangular clear footprints export, but shaped or reserved bounding boxes never do', () => {
  const input = fixture()
  const room = (input.drawing.scenes[0] as { rooms: Record<string, unknown>[] }).rooms[0]
  delete room.usableRegions
  room.rect = { x: 1, y: 2, w: 4, h: 2 }
  assert.equal(buildOpenStudioHandoff(input.project, input.drawing).report.rooms[0].areaM2, 8)
  for (const [key, value] of Object.entries({ outline: [], reservesSpace: true,
    reservationRoomIds: ['ground:lift'], reservedAreaM2: 1, derivedSpace: true })) {
    room[key] = value
    assert.throws(() => buildOpenStudioHandoff(input.project, input.drawing), /no exact usable regions/)
    delete room[key]
  }
})

test('rejects stale, unavailable, overlapping and silently omitted floors', () => {
  const input = fixture()
  assert.throws(() => buildOpenStudioHandoff(input.project, { ...input.drawing, revision: 8 }), /snapshot/)
  assert.throws(() => buildOpenStudioHandoff(input.project, { ...input.drawing,
    diagnostics: [{ code: 'invalid-geometry', reference: null }] }), /Repair/)
  const overlap = fixture([{ x: 0, y: 0, w: 4, h: 2 }, { x: 1, y: 0, w: 4, h: 2 }])
  assert.throws(() => buildOpenStudioHandoff(overlap.project, overlap.drawing), /overlap/)
  assert.throws(() => buildOpenStudioHandoff({ ...input.project,
    floors: [...input.project.floors, { ...input.project.floors[0], id: 'upper' }] }, input.drawing), /Every project floor/)
  const room = (input.drawing.scenes[0] as { rooms: Record<string, unknown>[] }).rooms[0]
  room.usableAreaM2 = 99
  assert.throws(() => buildOpenStudioHandoff(input.project, input.drawing), /area does not match/)
})
