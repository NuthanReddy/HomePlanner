import type { JsonValue, PlannerSceneSnapshot } from '../domain/project/types'

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
export interface Entity { id: string; label: string; type: string; rect: Rect; roomId?: string }
export interface Room extends Entity { usableRegions: Rect[]; service: boolean; reservationFootprint?: Rect | null }
export interface Opening { id: string; kind: string; wallId: string; offsetM: number; widthM: number; sillM: number; source: Record<string, JsonValue> }
export interface Wall { id: string; start: Point; end: Point; thicknessM: number }
export interface Floor { id: string; rooms: Room[]; furniture: Entity[]; walls: Wall[]; openings: Opening[]; errors: string[]; electricalInputs?: JsonValue; electricalEvidence?: readonly JsonValue[] }
export interface RegionTools { subtractRectangle(rect: Rect, cutters: Rect[]): Rect[]; union(rects: Rect[]): Rect[] }
export interface DoorShape { hinge: Point; closedEnd: Point; openEnd: Point; radiusM: number; leaves?: DoorShape[] }
export interface GeometryTools { doorGeometry(opening: Record<string, JsonValue>, wall: Wall): DoorShape | null }
export interface Endpoint extends Entity { floorId: string; roomLevel: boolean; declaredActivities?: string[] }
export const activities = {
  fridge: 'Food storage / fridge', clean: 'Wash / clean', prepare: 'Prepare', cook: 'Cook',
  dine: 'Dine', bath: 'Bath', closet: 'Clothes storage', bed: 'Bed',
  work: 'Work', tools: 'Access tools', rest: 'Rest',
} as const
export type Activity = keyof typeof activities
export type Mappings = Record<string, string>
export interface Leg {
  from: Activity; to: Activity; start?: Endpoint; end?: Endpoint
  status: 'estimated' | 'unknown' | 'blocked' | 'unsupported'
  reason: string; distanceM: number | null; turns: number | null; path: Point[]
  floorId: string; conflicts: string[]
}
export interface Flow { id: string; label: string; floorId: string; legs: Leg[] }
export interface Review { floors: Floor[]; flows: Flow[]; conflicts: string[] }

const EPS = 1e-7
const object = (value: JsonValue | undefined): Record<string, JsonValue> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, JsonValue> : {}
const array = (value: JsonValue | undefined): readonly JsonValue[] => Array.isArray(value) ? value : []
const text = (value: JsonValue | undefined) => typeof value === 'string' ? value : ''
const numeric = (value: JsonValue | undefined) => typeof value === 'number' && Number.isFinite(value) ? value : NaN
function rectangle(value: JsonValue | undefined): Rect | null {
  const r = object(value), result = { x: numeric(r.x), y: numeric(r.y), w: numeric(r.w), h: numeric(r.h) }
  return Object.values(result).every(Number.isFinite) && result.w > 0 && result.h > 0 ? result : null
}
function entity(value: JsonValue): Entity | null {
  const item = object(value), rect = rectangle(item.rect)
  return rect && text(item.id) ? { id: text(item.id), label: text(item.label) || text(item.id), type: text(item.type), rect, roomId: text(item.roomId) } : null
}
export function readFloors(scenes: readonly PlannerSceneSnapshot[], electrical?: (scene: PlannerSceneSnapshot) => readonly JsonValue[]): Floor[] {
  return scenes.map(scene => {
    const errors = array(scene.diagnostics).flatMap(value => {
      const item = object(value)
      return item.level === 'error' || item.severity === 'error' ? [text(item.message) || 'Unresolved physical scene geometry.'] : []
    })
    const rooms = array(scene.rooms).flatMap(value => {
      const item = entity(value), source = object(value)
      if (!item) { errors.push('A room has invalid geometry or identity.'); return [] }
      const regions = source.usableRegions === undefined ? [item.rect] : array(source.usableRegions).flatMap(r => {
        const parsed = rectangle(r)
        if (!parsed) errors.push(`Invalid usable region: ${item.label}.`)
        return parsed ? [parsed] : []
      })
      return [{ ...item, usableRegions: regions, service: source.service === true || source.reservesSpace === true,
        reservationFootprint: rectangle(source.reservationFootprint) }]
    })
    const furniture = array(scene.furniture).flatMap(value => {
      const item = entity(value)
      if (!item) errors.push('Furniture with invalid geometry cannot be reviewed.')
      return item ? [item] : []
    })
    const walls = array(scene.walls).flatMap(value => {
      const w = object(value), a = object(w.start), b = object(w.end)
      const wall = { id: text(w.id), start: { x: numeric(a.x), y: numeric(a.y) }, end: { x: numeric(b.x), y: numeric(b.y) }, thicknessM: numeric(w.thicknessM) }
      if (!wall.id || ![wall.start.x, wall.start.y, wall.end.x, wall.end.y, wall.thicknessM].every(Number.isFinite) ||
        wall.thicknessM <= 0 || (wall.start.x !== wall.end.x && wall.start.y !== wall.end.y)) {
        errors.push('Unsupported or invalid wall geometry.'); return []
      }
      return [wall]
    })
    const openings = array(scene.openings).flatMap(value => {
      const o = object(value)
      const opening = { id: text(o.id), kind: text(o.kind), wallId: text(o.wallId), offsetM: numeric(o.offsetM), widthM: numeric(o.widthM), sillM: numeric(o.sillM), source: o }
      return opening.id && [opening.offsetM, opening.widthM, opening.sillM].every(Number.isFinite) ? [opening] : []
    })
    return { id: scene.floorId, rooms, furniture, walls, openings, errors,
      electricalInputs: { points: scene.electrical ?? [], plans: scene.electricalPlans ?? [] },
      electricalEvidence: electrical?.(scene) ?? [] }
  })
}
export function endpoints(floors: Floor[]): Endpoint[] {
  return floors.flatMap(floor => [
    ...floor.furniture.map(item => ({ ...item, floorId: floor.id, roomLevel: false,
      declaredActivities: (floor.electricalEvidence ?? []).flatMap(value => {
        const evidence = object(value)
        return evidence.furnitureId === item.id && evidence.pointId === null && typeof evidence.activity === 'string' ? [evidence.activity] : []
      }) })),
    ...floor.rooms.filter(room => !room.service).map(room => ({ ...room, floorId: floor.id, roomLevel: true })),
  ])
}
const autoTypes: Partial<Record<Activity, string[]>> = {
  prepare: ['kitchenCounter', 'kitchen-counter', 'counter'], dine: ['dining', 'diningTable', 'dining-table'],
  bath: ['bathroom'], closet: ['cupboard', 'wardrobe', 'closet'], bed: ['bed'],
  work: ['study', 'studyTable', 'study-table', 'desk', 'workstation'], rest: ['sofa'],
}
export function candidates(items: Endpoint[], activity: Activity): Endpoint[] {
  const bathingFixtures = items.filter(item => !item.roomLevel && ['shower', 'bathtub', 'bath'].includes(item.type))
  if (activity === 'bath' && bathingFixtures.length) return bathingFixtures
  return items.filter(item => {
    if (item.roomLevel) return activity === 'bath' && item.type === 'bathroom'
    if (item.declaredActivities?.includes(activity)) return true
    if (autoTypes[activity]?.includes(item.type)) return true
    const name = `${item.type} ${item.label}`.toLowerCase()
    const expressions: Partial<Record<Activity, RegExp>> = {
      fridge: /\b(fridge|refrigerator|food storage)\b/, clean: /\b(sink|wash-basin|wash station|cleaning station)\b/,
      cook: /\b(hob|stove|cooker|cooktop|oven|microwave)\b/, tools: /\b(tool storage|tool cabinet|tools)\b/,
    }
    return expressions[activity]?.test(name) ?? false
  })
}
export function electricalRows(floors: Floor[]) {
  return floors.flatMap(floor => (floor.electricalEvidence ?? []).map(value => {
    const row = object(value), linked = text(row.furnitureId), item = floor.furniture.find(f => f.id === linked)
    return { id: text(row.id), floorId: floor.id, purpose: text(row.purpose), connectionKind: text(row.connectionKind) || 'unknown',
      endpoint: item ? item.label : linked ? `Unresolved furniture reference: ${linked}` : 'No physical furniture endpoint',
      located: row.position != null, activity: text(row.activity),
      findings: array(row.findings).map(finding => {
        const check = object(finding)
        return `${text(check.code) || text(check.label)}: ${text(check.status)}${text(check.message) ? ` - ${text(check.message)}` : ''}`
      }),
    }
  }))
}
function contains(r: Rect, p: Point) { return p.x > r.x - EPS && p.x < r.x + r.w + EPS && p.y > r.y - EPS && p.y < r.y + r.h + EPS }
const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
function strip(wall: Wall, lo: number, hi: number): Rect {
  const t = wall.thicknessM
  if (wall.start.y === wall.end.y) {
    const direction = Math.sign(wall.end.x - wall.start.x)
    const a = wall.start.x + lo * direction, b = wall.start.x + hi * direction
    return { x: Math.min(a, b), y: wall.start.y - t / 2, w: Math.abs(b - a), h: t }
  }
  const direction = Math.sign(wall.end.y - wall.start.y)
  const a = wall.start.y + lo * direction, b = wall.start.y + hi * direction
  return { x: wall.start.x - t / 2, y: Math.min(a, b), w: t, h: Math.abs(b - a) }
}

interface Grid { cells: Map<number, Rect>; nx: number; points: Map<number, Point> }
function coordinates(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b).filter((value, i, sorted) =>
    i === 0 || value - sorted[i - 1] > 4 * Number.EPSILON * Math.max(1, Math.abs(value), Math.abs(sorted[i - 1])))
}
function freeGrid(floor: Floor, regions: RegionTools): Grid {
  const portals: Rect[] = [], blockers: Rect[] = [
    ...floor.furniture.map(item => item.rect),
    ...floor.rooms.filter(room => room.service).map(room => room.reservationFootprint ?? room.rect),
  ]
  for (const wall of floor.walls) {
    const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y)
    const openings = floor.openings.filter(o => o.wallId === wall.id && o.kind !== 'window' &&
      ['hinged', 'sliding', 'door', 'passage'].includes(o.kind) && Math.abs(o.sillM) < EPS &&
      o.offsetM >= 0 && o.widthM > 0 && o.offsetM + o.widthM <= length + EPS)
    const solid = regions.subtractRectangle(strip(wall, 0, length), openings.map(o => strip(wall, o.offsetM, o.offsetM + o.widthM)))
    blockers.push(...solid)
    portals.push(...openings.map(o => strip(wall, o.offsetM, o.offsetM + o.widthM)))
  }
  const surfaces = floor.rooms.filter(room => !room.service).flatMap(room => room.usableRegions)
  // Apertures bridge only the wall thickness, never a missing room or landing.
  const free = regions.union([...surfaces, ...portals].flatMap(r => regions.subtractRectangle(r, blockers)))
  const xs = coordinates(free.flatMap(r => [r.x, r.x + r.w]))
  const ys = coordinates(free.flatMap(r => [r.y, r.y + r.h]))
  if ((xs.length - 1) * (ys.length - 1) > 40000) throw new Error('Floor exceeds the 40,000-cell exact arrangement budget; route estimates are unsupported.')
  const nx = xs.length - 1, cells = new Map<number, Rect>(), points = new Map<number, Point>()
  for (let y = 0; y < ys.length - 1; y++) for (let x = 0; x < nx; x++) {
    const r = { x: xs[x], y: ys[y], w: xs[x + 1] - xs[x], h: ys[y + 1] - ys[y] }
    if (r.w <= EPS || r.h <= EPS || !free.some(f => contains(f, center(r)))) continue
    const id = y * nx + x
    cells.set(id, r); points.set(id, center(r))
  }
  return { cells, points, nx }
}
function access(grid: Grid, endpoint: Endpoint, floor: Floor): number[] {
  const room = floor.rooms.find(r => r.id === (endpoint.roomLevel ? endpoint.id : endpoint.roomId))
  if (!room || room.service || !room.usableRegions.length) return []
  return [...grid.cells].flatMap(([id, r]) => {
    const point = center(r)
    if (!room.usableRegions.some(region => contains(region, point))) return []
    if (endpoint.roomLevel) return [id]
    const e = endpoint.rect
    const vertical = (Math.abs(r.x + r.w - e.x) < EPS || Math.abs(r.x - e.x - e.w) < EPS) &&
      Math.min(r.y + r.h, e.y + e.h) - Math.max(r.y, e.y) > EPS
    const horizontal = (Math.abs(r.y + r.h - e.y) < EPS || Math.abs(r.y - e.y - e.h) < EPS) &&
      Math.min(r.x + r.w, e.x + e.w) - Math.max(r.x, e.x) > EPS
    return vertical || horizontal ? [id] : []
  })
}
class Queue {
  private heap: [number, number][] = []
  push(id: number, cost: number) {
    this.heap.push([id, cost]); let i = this.heap.length - 1
    while (i > 0) { const p = (i - 1) >> 1; if (this.heap[p][1] <= cost) break; this.heap[i] = this.heap[p]; i = p }
    this.heap[i] = [id, cost]
  }
  pop(): [number, number] | undefined {
    const first = this.heap[0], last = this.heap.pop()
    if (!last || !this.heap.length) return first
    let i = 0
    while (i * 2 + 1 < this.heap.length) {
      let c = i * 2 + 1
      if (c + 1 < this.heap.length && this.heap[c + 1][1] < this.heap[c][1]) c++
      if (this.heap[c][1] >= last[1]) break
      this.heap[i] = this.heap[c]; i = c
    }
    this.heap[i] = last
    return first
  }
}
function route(grid: Grid, starts: number[], ends: number[]): Point[] {
  const targets = new Set(ends), distance = new Map<number, number>(), previous = new Map<number, number>(), queue = new Queue()
  for (const id of starts) { distance.set(id, 0); queue.push(id, 0) }
  let next: [number, number] | undefined
  while ((next = queue.pop())) {
    const [id, cost] = next
    if (cost !== distance.get(id)) continue
    if (targets.has(id)) {
      const ids = [id]
      while (previous.has(ids[0])) ids.unshift(previous.get(ids[0])!)
      return ids.map(i => grid.points.get(i)!)
    }
    const x = id % grid.nx
    for (const neighbor of [x > 0 ? id - 1 : -1, x < grid.nx - 1 ? id + 1 : -1, id - grid.nx, id + grid.nx]) {
      if (!grid.cells.has(neighbor)) continue
      const a = grid.points.get(id)!, b = grid.points.get(neighbor)!
      const candidate = cost + Math.hypot(a.x - b.x, a.y - b.y)
      if (candidate >= (distance.get(neighbor) ?? Infinity)) continue
      distance.set(neighbor, candidate); previous.set(neighbor, id); queue.push(neighbor, candidate)
    }
  }
  return []
}
function simplify(path: Point[]): Point[] {
  return path.filter((p, i) => i === 0 || i === path.length - 1 ||
    !((path[i - 1].x === p.x && path[i + 1].x === p.x) || (path[i - 1].y === p.y && path[i + 1].y === p.y)))
}
function sweepBounds(shape: DoorShape): Rect {
  const xs = [shape.hinge.x, shape.closedEnd.x, shape.openEnd.x], ys = [shape.hinge.y, shape.closedEnd.y, shape.openEnd.y]
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}
const overlaps = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > EPS &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > EPS
export function analyzeActivities(floors: Floor[], mappings: Mappings, regions: RegionTools, geometry: GeometryTools): Review {
  const items = endpoints(floors), flows: Flow[] = [], conflicts: string[] = []
  for (const floor of floors) {
    let grid: Grid | undefined, failure = ''
    if (floor.errors.length) failure = `Physical scene errors: ${floor.errors.join(' ')}`
    else {
      try { grid = freeGrid(floor, regions) } catch (error) { failure = error instanceof Error ? error.message : 'Route arrangement failed.' }
    }
    const doorBounds = floor.openings.flatMap(opening => {
      const wall = floor.walls.find(w => w.id === opening.wallId)
      if (!wall || opening.kind !== 'hinged') return []
      const shape = geometry.doorGeometry(opening.source, wall)
      return shape ? (shape.leaves ?? [shape]).map(leaf => ({ id: opening.id, rect: sweepBounds(leaf) })) : []
    })
    for (const door of doorBounds) for (const item of floor.furniture) if (overlaps(door.rect, item.rect))
      conflicts.push(`${floor.id}: ${item.label} overlaps the conservative operating envelope of ${door.id}; confirm handing, leaf sweep and vertical extents.`)
    const resolve = (activity: Activity, pinned?: Endpoint, pinnedContext?: Endpoint): Endpoint | undefined => {
      const mapping = mappings[`${floor.id}:${activity}`]
      if (mapping) return items.find(item => item.id === mapping)
      if (pinned) return pinned
      if (activity === 'closet' || activity === 'tools') {
        const local = pinnedContext ? candidates(items.filter(item => item.floorId === floor.id && item.roomId === pinnedContext.roomId), activity) : []
        if (local.length === 1) return local[0]
      }
      const choices = candidates(items.filter(item => item.floorId === floor.id), activity)
      return choices.length === 1 ? choices[0] : undefined
    }
    const make = (label: string, sequence: Activity[], pinned?: Endpoint, pinActivity?: Activity) => {
      const legs = sequence.slice(1).map((to, i): Leg => {
        const from = sequence[i], start = resolve(from, from === pinActivity ? pinned : undefined, pinned), end = resolve(to, to === pinActivity ? pinned : undefined, pinned)
        const base = { from, to, start, end, floorId: floor.id, distanceM: null, turns: null, path: [], conflicts: [] }
        if (!start || !end) return { ...base, status: 'unknown', reason: 'Endpoint missing, ambiguous or unresolved. Map an actual object; room labels do not establish appliances, fixtures or tool stations.' }
        if (start.floorId !== end.floorId || start.floorId !== floor.id) return { ...base, status: 'unsupported', reason: 'Cross-floor circulation is not established. Stair/lift footprints do not supply a traversable vertical connection.' }
        if (!grid) return { ...base, status: 'unsupported', reason: failure }
        if ([start, end].some(endpoint => {
          if (endpoint.roomLevel) return false
          const room = floor.rooms.find(r => r.id === endpoint.roomId)
          return !room || regions.subtractRectangle(endpoint.rect, room.usableRegions).length > 0
        })) return { ...base, status: 'unsupported', reason: 'An endpoint footprint is not fully contained in its current exact usable host room; repair the retained geometry before reviewing access.' }
        const starts = access(grid, start, floor), ends = access(grid, end, floor)
        if (!starts.length || !ends.length) return { ...base, status: 'blocked', reason: 'No adjacent free-floor cell at an endpoint in its exact usable room regions.' }
        const path = simplify(route(grid, starts, ends))
        if (!path.length) return { ...base, status: 'blocked', reason: 'No connected point-route through current usable regions and ground-level door/passage apertures.' }
        const distanceM = path.slice(1).reduce((sum, p, j) => sum + Math.hypot(p.x - path[j].x, p.y - path[j].y), 0)
        const operating = doorBounds.filter(door => path.some((p, j) => {
          if (!j) return contains(door.rect, p)
          const a = path[j - 1]
          return overlaps(door.rect, { x: Math.min(a.x, p.x) - EPS, y: Math.min(a.y, p.y) - EPS, w: Math.abs(a.x - p.x) + 2 * EPS, h: Math.abs(a.y - p.y) + 2 * EPS })
        })).map(door => door.id)
        return { ...base, status: 'estimated', path, distanceM, turns: Math.max(0, path.length - 2), conflicts: [...new Set(operating)],
          reason: `${start.roomLevel || end.roomLevel ? 'Room-level access, not a fixture/use location. ' : ''}Rectilinear free-cell centreline between adjacent object-access cells; doors assumed operable. No body width, functional approach or measured clear opening is established.` }
      })
      flows.push({ id: `${floor.id}:${label}:${pinned?.id ?? ''}`, label, floorId: floor.id, legs })
    }
    make('Food preparation to dining', ['fridge', 'clean', 'prepare', 'cook', 'dine'])
    const beds = candidates(items.filter(item => item.floorId === floor.id), 'bed')
    if (!beds.length) make('Bath to clothes to bed', ['bath', 'closet', 'bed'])
    else beds.forEach(bed => make(`Bath to clothes to ${bed.label}`, ['bath', 'closet', 'bed'], bed, 'bed'))
    const desks = candidates(items.filter(item => item.floorId === floor.id), 'work')
    if (!desks.length) make('Work and tool access', ['work', 'tools', 'work'])
    else desks.forEach(desk => make(`${desk.label} and tool access`, ['work', 'tools', 'work'], desk, 'work'))
    make('Dining to rest', ['dine', 'rest'])
  }
  return { floors, flows, conflicts }
}
