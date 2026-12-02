import type { DrawingSceneSnapshot, JsonObject, JsonValue, ProjectSnapshot } from '../project/types'

type Point = readonly [number, number, number]
type Rect = { x: number; y: number; w: number; h: number }
type Surface = { name: string; type: 'Floor' | 'RoofCeiling' | 'Wall'; vertices: readonly Point[] }
type Part = { name: string; floorId: string; roomId: string; areaM2: number; volumeM3: number; surfaces: Surface[] }

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const object = (value: JsonValue | undefined, label: string): JsonObject => {
  if (!isObject(value)) throw new Error(`${label} is unavailable.`)
  return value
}
const number = (value: JsonValue | undefined, label: string, positive = false): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || (positive && value <= 0))
    throw new Error(`${label} must be a ${positive ? 'positive ' : ''}finite number; no value was inferred.`)
  return value
}
const text = (value: JsonValue | undefined, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is unavailable.`)
  return value
}
const array = (value: JsonValue | undefined, label: string): readonly JsonValue[] => {
  if (!Array.isArray(value)) throw new Error(`${label} is unavailable.`)
  return value
}
const rectangle = (value: JsonValue, label: string): Rect => {
  const r = object(value, label)
  return { x: number(r.x, `${label} X`), y: number(r.y, `${label} Y`),
    w: number(r.w, `${label} width`, true), h: number(r.h, `${label} depth`, true) }
}

export function buildOpenStudioHandoff(project: ProjectSnapshot, drawing: DrawingSceneSnapshot) {
  if (drawing.projectId !== project.id || drawing.revision !== project.revision || !drawing.inputFingerprint)
    throw new Error('Design export requires one current project/geometry snapshot.')
  if (drawing.diagnostics.some(d => ['missing-geometry', 'invalid-geometry', 'missing-plot', 'inconsistent-site-frame'].includes(d.code)))
    throw new Error('Some floors have unavailable or unregistered geometry. Repair the floor diagnostics before export.')
  const parts: Part[] = [], rooms: { id: string; floorId: string; name: string; areaM2: number; volumeM3: number }[] = []
  const findings: { code: string; entityId: string; message: string }[] = []
  const seenFloors = new Set<string>(), seenRooms = new Set<string>()
  for (const value of drawing.scenes) {
    const scene = object(value, 'Floor scene'), floorId = text(scene.floorId, 'Floor identity')
    if (scene.coordinateSpace !== 'site-local') throw new Error('Export requires registered site-local geometry.')
    if (seenFloors.has(floorId)) throw new Error('Duplicate floor identity in the geometry snapshot.')
    seenFloors.add(floorId)
    const height = number(scene.wallHeightM, `Floor ${floorId} height`, true)
    const base = number(scene.floorElevationM, `Floor ${floorId} elevation`)
    const angle = number(scene.headingDeg, `Floor ${floorId} true-north heading`) * Math.PI / 180
    const point = (x: number, y: number, z: number): Point => {
      const result: Point = [x * Math.cos(angle) - y * Math.sin(angle),
        -x * Math.sin(angle) - y * Math.cos(angle), z]
      if (!result.every(Number.isFinite)) throw new Error('Export coordinates exceed the finite numerical range.')
      return result
    }
    for (const entry of array(scene.rooms, 'Room inventory')) {
      const room = object(entry, 'Room'), id = text(room.id, 'Room identity')
      if (seenRooms.has(id)) throw new Error('Duplicate room identity in the geometry snapshot.')
      seenRooms.add(id)
      const name = typeof room.label === 'string' ? room.label : id
      let regions: Rect[]
      if (room.usableRegions !== undefined) {
        regions = array(room.usableRegions, `Room ${id} regions`).map((r, i) => rectangle(r, `${id} region ${i + 1}`))
      } else {
        if (room.rect === undefined || room.outline !== undefined || room.derivedSpace ||
          room.reservesSpace || (room.reservationRoomIds !== undefined && array(room.reservationRoomIds, 'Reservation identities').length) ||
          (room.reservedAreaM2 !== undefined && room.reservedAreaM2 !== 0))
          throw new Error(`Room ${id} has no exact usable regions; shaped/reserved bounding-box export is not supported.`)
        regions = [rectangle(room.rect, `Room ${id} rectangular clear footprint`)]
      }
      for (let i = 0; i < regions.length; i++) for (let j = 0; j < i; j++) {
        const a = regions[i], b = regions[j]
        if (Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) &&
          Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y))
          throw new Error(`Room ${id} regions overlap; export would double-count floor area.`)
      }
      const area = regions.reduce((sum, r) => sum + r.w * r.h, 0)
      if (!Number.isFinite(area * height)) throw new Error(`Room ${id} quantities exceed the finite numerical range.`)
      if (typeof room.usableAreaM2 === 'number' && Math.abs(area - room.usableAreaM2) > 1e-7 * Math.max(1, area))
        throw new Error(`Room ${id} area does not match its exact usable geometry.`)
      rooms.push({ id, floorId, name, areaM2: area, volumeM3: area * height })
      if (!regions.length) findings.push({ code: 'zero-usable-area', entityId: id,
        message: 'Room retained in the handoff inventory; no replacement space was created.' })
      if (regions.length > 1) findings.push({ code: 'fragmented-room', entityId: id,
        message: 'Exact region cells share one provisional thermal zone. Artificial cell faces require review/removal before simulation.' })
      regions.forEach((r, i) => {
        if (parts.length >= 1024) throw new Error('The handoff exceeds the 1024 exact-region space limit.')
        const bottom = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]
          .map(([x, y]) => point(x, y, base))
        const top = bottom.map(([x, y]) => [x, y, base + height] as const)
        const partName = `HP ${floorId} ${id} part ${i + 1}`
        const surfaces: Surface[] = [
          { name: `${partName} floor`, type: 'Floor', vertices: bottom },
          { name: `${partName} top`, type: 'RoofCeiling', vertices: [...top].reverse() },
          ...bottom.map((p, edge): Surface => ({ name: `${partName} side ${edge + 1}`, type: 'Wall',
            vertices: [p, top[edge], top[(edge + 1) % 4], bottom[(edge + 1) % 4]] })),
        ]
        parts.push({ name: partName, floorId, roomId: id, areaM2: r.w * r.h, volumeM3: r.w * r.h * height, surfaces })
      })
    }
  }
  if (project.floors.some(f => !seenFloors.has(f.id)) || seenFloors.size !== project.floors.length)
    throw new Error('Every project floor must have registered geometry; no floors were silently omitted.')
  if (!parts.length) throw new Error('The current Design has no usable room geometry to export.')
  const report = {
    format: 'homeplanner-openstudio-geometry-handoff', version: 1, status: 'geometry-only-not-simulation-ready',
    sdkReferenceVersion: '3.9.0', source: { projectId: project.id, revision: project.revision, inputFingerprint: drawing.inputFingerprint },
    units: { length: 'm', area: 'm2', volume: 'm3' }, coordinateFrame: 'site-origin east/north/up; true-north rotation applied once',
    zoning: 'One provisional thermal zone per scene room, including passage; not a reviewed HVAC zoning decision.',
    boundaries: 'All generated surfaces use explicit Adiabatic/NoSun/NoWind placeholders. These are not physical boundary evidence.',
    openings: 'Canonical walls/openings retained in the source sidecar, not auto-rehosted onto clear-region faces. OSM fenestration requires review.',
    missingInputs: ['Reviewed thermal zoning and interzone/air-boundary topology', 'Physical wall/roof/floor constructions and material layers',
      'Window/door subsurfaces and sourced U-value, SHGC and visible transmittance', 'Ground and exterior boundary assignments',
      'EPW weather and simulation period', 'Occupancy, lighting and equipment gains/schedules', 'Infiltration and ventilation',
      'HVAC systems, controls, setpoints and sizing criteria', 'Artificial region-cell face removal and adjacency review'],
    omittedFromOsm: ['Furniture/appliances, electrical/service intent and assumed device loads', 'Physical wall thickness/solid mesh',
      'Door/window apertures, frames and operating states', 'Site shading/vegetation, stairs/roof construction details'],
    rooms, findings, sourceDiagnostics: drawing.diagnostics, parts,
  }
  const payload = JSON.stringify({ report, drawing, project }, null, 2)
  if (payload.length > 16_000_000) throw new Error('The handoff exceeds the 16 MB text budget.')
  const script = `# HomePlanner geometry-only handoff. No simulation is run.
# Run with the OpenStudio SDK CLI: openstudio homeplanner-openstudio.rb NEW_OUTPUT_DIRECTORY
require 'openstudio'
require 'json'
require 'fileutils'
data = JSON.parse(DATA.read)
report = data.fetch('report')
destination = ARGV.fetch(0) { raise 'Supply a new output directory; existing files are never overwritten.' }
raise 'Output directory already exists; choose a new directory.' if File.exist?(destination)
model = OpenStudio::Model::Model.new
model.getBuilding.setName('HomePlanner geometry-only - boundary review required')
zones = {}
report.fetch('rooms').each do |room|
  zone = OpenStudio::Model::ThermalZone.new(model)
  zone.setName("HP #{room.fetch('id')}")
  zones[room.fetch('id')] = zone
end
report.fetch('parts').each do |part|
  space = OpenStudio::Model::Space.new(model)
  space.setName(part.fetch('name'))
  raise 'Could not assign provisional zone' unless space.setThermalZone(zones.fetch(part.fetch('roomId')))
  part.fetch('surfaces').each do |record|
    vertices = OpenStudio::Point3dVector.new
    record.fetch('vertices').each { |p| vertices << OpenStudio::Point3d.new(*p) }
    surface = OpenStudio::Model::Surface.new(vertices, model)
    surface.setName(record.fetch('name'))
    raise 'Could not assign space' unless surface.setSpace(space)
    raise 'Could not assign surface type' unless surface.setSurfaceType(record.fetch('type'))
    raise 'Could not assign review boundary' unless surface.setOutsideBoundaryCondition('Adiabatic')
    raise 'Could not assign sun exposure' unless surface.setSunExposure('NoSun')
    raise 'Could not assign wind exposure' unless surface.setWindExposure('NoWind')
  end
end
FileUtils.mkdir_p(destination)
path = OpenStudio::Path.new(File.join(destination, 'homeplanner-geometry.osm'))
raise 'OpenStudio model save failed' unless model.save(path, false)
File.write(File.join(destination, 'missing-inputs.json'), JSON.pretty_generate(report))
File.write(File.join(destination, 'homeplanner-source.json'), JSON.pretty_generate(data.reject { |key, _| key == 'report' }))
puts 'Geometry-only OSM written. Review missing-inputs.json; NOT ready for energy simulation.'
__END__
${payload}
`
  return { script, report }
}
