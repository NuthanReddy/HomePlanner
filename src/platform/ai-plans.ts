import type { ProjectSnapshot } from '../domain/project/types'
import aiPlannerDefaults from '../../configs/ai-planner-defaults.json'

export const aiRoomTypes = ['living', 'dining', 'bedroom', 'kitchen', 'bathroom', 'pooja', 'lift', 'staircase'] as const
export type AIRoomType = typeof aiRoomTypes[number]
export type AIRange = { minW: number; minD: number; maxW: number; maxD: number }
const metresPerFoot = 0.3048
export const aiFeet = (metres: number): number => metres / metresPerFoot
export const aiSquareFeet = (squareMetres: number): number => squareMetres / (metresPerFoot * metresPerFoot)
export function aiRangesInFeet(ranges: Record<AIRoomType, AIRange>): Record<AIRoomType, AIRange> {
  return Object.fromEntries(aiRoomTypes.map(type => [type, Object.fromEntries(
    Object.entries(ranges[type]).map(([key, value]) => [key, aiFeet(value)]),
  )])) as Record<AIRoomType, AIRange>
}
export function aiRangesInMetres(ranges: Record<AIRoomType, AIRange>): Record<AIRoomType, AIRange> {
  return Object.fromEntries(aiRoomTypes.map(type => [type, Object.fromEntries(
    Object.entries(ranges[type]).map(([key, value]) => [key, value * metresPerFoot]),
  )])) as Record<AIRoomType, AIRange>
}
export type AIRect = { x: number; y: number; w: number; h: number }
export const aiObjectives = [
  { id: 'vastu', label: 'Vastu', description: 'Require the kitchen at the geographic southeast corner of the planning core; rank remaining room-direction preferences. Cultural guidance, not certification.', available: true },
  { id: 'light', label: 'Light', description: 'Unavailable: candidate-level photometric simulation and sourced sky, glazing and shading inputs are not integrated.', available: false },
  { id: 'energy', label: 'Energy', description: 'Unavailable: candidate-level energy simulation with constructions, weather, schedules and HVAC inputs is not integrated.', available: false },
  { id: 'space', label: 'Usable room area', description: 'Prefer greater clear room area within the fixed planning core.', available: true },
  { id: 'perimeter', label: 'Outer-wall rooms', description: 'Built-in preference for more rooms with a physical outer wall; bathrooms always require one.', available: true },
  { id: 'plumbing', label: 'Plumbing proximity', description: 'Prefer shorter distances between kitchen and bathroom centres as a shared-services proxy. This is not distance to the building centre and does not override exterior-wall placement. No pipe sizing or routing is calculated.', available: true },
] as const
export type AIObjective = typeof aiObjectives[number]['id']
export type AIAdjacency = { fromType: AIRoomType; toType: AIRoomType; relation: 'required' | 'forbidden' }
export const aiDefaultAdjacency: AIAdjacency = { fromType: 'kitchen', toType: 'bathroom', relation: 'forbidden' }
export const isAIAdjacencyActive = (rule: AIAdjacency, counts: AIPlanInput['counts']): boolean =>
  counts[rule.fromType] > 0 && counts[rule.toType] > 0
export function validateAIPlanningPreferences(input: Pick<AIPlanInput, 'counts' | 'objectives' | 'adjacency'>): void {
  const objectives = input.objectives ?? []
  if (new Set(objectives).size !== objectives.length || objectives.some(id => !aiObjectives.some(item => item.id === id && item.available)))
    throw new Error('Select supported objectives only. Light and Energy require simulation integration; no proxy fallback is used.')
  const rules = input.adjacency ?? []
  if (rules.length > 20) throw new Error('At most 20 adjacency rules are supported.')
  const pairs = new Set<string>()
  for (const rule of rules) {
    if (!aiRoomTypes.includes(rule.fromType) || !aiRoomTypes.includes(rule.toType) || rule.fromType === rule.toType ||
      !['required', 'forbidden'].includes(rule.relation)) throw new Error('Adjacency needs two different supported room types and a required/forbidden relation.')
    if (!isAIAdjacencyActive(rule, input.counts)) continue
    if (rule.fromType === 'staircase' || rule.toType === 'staircase')
      throw new Error('Open staircases have no enclosing shared walls. Use their required corridor attachment, not a room-wall adjacency rule.')
    const key = [rule.fromType, rule.toType].sort().join(':')
    if (pairs.has(key)) throw new Error('Only one adjacency rule per room-type pair is supported; remove duplicate or conflicting rules.')
    pairs.add(key)
    if (key === 'bathroom:pooja' && rule.relation === 'required')
      throw new Error('Required pooja/bathroom adjacency conflicts with the existing separation constraint.')
    if (key === 'bathroom:kitchen' && rule.relation === 'required')
      throw new Error('Required kitchen/bathroom adjacency conflicts with mandatory kitchen/bathroom separation.')
  }
}
export type AIStairPlacement = 'external' | 'internal'
export type AICorridorMode = 'auto' | 'none' | 'edge' | 'internal'
export type AIBedHeadPreference = 'SEWN' | 'ESWN' | 'WSEN' | 'NEWS'
export const aiBedHeadOptions: readonly { value: AIBedHeadPreference; label: string }[] = [
  { value: 'SEWN', label: 'South > East > West > North (Default)' },
  { value: 'ESWN', label: 'East > South > West > North' },
  { value: 'WSEN', label: 'West > South > East > North' },
  { value: 'NEWS', label: 'North > East > West > South' },
]
export const aiDefaultRoomCounts: Record<AIRoomType, number> = {
  living: aiPlannerDefaults.defaultRoomCounts.living,
  dining: aiPlannerDefaults.defaultRoomCounts.dining,
  bedroom: aiPlannerDefaults.defaultRoomCounts.bedroom,
  kitchen: aiPlannerDefaults.defaultRoomCounts.kitchen,
  bathroom: aiPlannerDefaults.defaultRoomCounts.bathroom,
  pooja: aiPlannerDefaults.defaultRoomCounts.pooja,
  lift: aiPlannerDefaults.defaultRoomCounts.lift,
  staircase: aiPlannerDefaults.defaultRoomCounts.staircase,
}
export const aiDefaultAdjacencyRules: AIAdjacency[] = aiPlannerDefaults.defaultAdjacency.map(rule => ({
  fromType: rule.fromType as AIRoomType,
  toType: rule.toType as AIRoomType,
  relation: rule.relation === 'required' ? 'required' : 'forbidden',
}))
export const aiDefaultStairPlacement: AIStairPlacement =
  aiPlannerDefaults.circulation.stairPlacement === 'internal' ? 'internal' : 'external'
export const aiDefaultPassageWidthM: number = aiPlannerDefaults.circulation.passageWidthM
export const aiDefaultBedHeadPreference: AIBedHeadPreference =
  (['SEWN', 'ESWN', 'WSEN', 'NEWS'] as const).includes(aiPlannerDefaults.architecturalRules.bedHeadDirectionPreference as AIBedHeadPreference)
    ? (aiPlannerDefaults.architecturalRules.bedHeadDirectionPreference as AIBedHeadPreference)
    : 'SEWN'
export const aiDefaultObjectives: AIObjective[] = aiPlannerDefaults.defaultObjectives.filter((id): id is AIObjective =>
  aiObjectives.some(item => item.id === id && item.available))
export interface AIPlanInput {
  sourceKey: string
  counts: Record<AIRoomType, number>
  ranges: Record<AIRoomType, AIRange>
  seed: number
  allowRotation: boolean
  requireAccess: boolean
  passageWidthM?: number
  stairPlacement?: AIStairPlacement
  bedHeadPreference?: AIBedHeadPreference
  corridorMode?: AICorridorMode
  fillCore?: boolean
  objectives?: AIObjective[]
  adjacency?: AIAdjacency[]
  baseline?: boolean
  strategy?: 'greedy' | 'beam'
}
export interface AIPlan {
  id: string
  sourceKey: string
  floorId: string
  seed: number
  core: AIRect
  directions?: Record<'N' | 'E' | 'S' | 'W', 'N' | 'E' | 'S' | 'W'>
  corridorRole?: 'none' | 'edge' | 'internal'
  passageRegions?: AIRect[]
  doors?: { id: string; roomId: string; targetRoomId: string | null; start: { x: number; y: number }; end: { x: number; y: number } }[]
  rooms: { id: string; label: string; type: AIRoomType; rect: AIRect; areaM2: number; stairEntryEdge?: 'N' | 'E' | 'S' | 'W'; liftEnclosure?: 'open' | 'enclosed' }[]
  metrics: { usableAreaM2: number; unassignedAreaM2: number; fillRatio?: number; exteriorExposureM: number; plumbingDistanceM: number | null; vastuPenalty?: number; exteriorRoomCount?: number }
  warnings: string[]
  accessChecked: boolean
  paretoRank?: number
}
export interface AIPlanOwner {
  apiVersion: number
  describe(): Pick<AIPlanInput, 'sourceKey' | 'counts' | 'ranges'> & { floorId: string; core: AIRect }
  attempt(input: AIPlanInput): { candidate: AIPlan | null; failures: string[]; stopReason?: 'minimum-area' }
  solverRequest(input: AIPlanInput, requestId: string, maxCandidates: number): AISolveRequest
  acceptSolved(input: AIPlanInput, solution: AISolution): { candidate: AIPlan | null; failures: string[] }
  clear(): void
  use(id: string): ProjectSnapshot
}
export type AISolution = { placements: { id: string; rotated: boolean; carpet: AIRect; stairEntryEdge?: 'N' | 'E' | 'S' | 'W' }[]; passage?: AIRect }
export interface AISolveRequest {
  requestId: string
  core: AIRect
  internalWallM: number
  doorWidthM: number
  bathroomDoorWidthM: number
  balconyDoorWidthM: number
  rooms: { id: string; type: AIRoomType; range: AIRange; accessMode?: 'shared' | 'ensuite'; bedroomId?: string | null; preferredEdges?: ('N' | 'S' | 'E' | 'W')[][]; requiredEdges?: ('N' | 'S' | 'E' | 'W')[] }[]
  balconies: { roomId: string; edge: 'N' | 'S' | 'E' | 'W'; coordinate: number; lo: number; hi: number }[]
  allowRotation: boolean
  requireAccess: boolean
  passageWidthM?: number | null
  stairPlacement?: AIStairPlacement
  corridorMode?: AICorridorMode
  seed: number
  maxCandidates: number
  adjacency?: AIAdjacency[]
}
export type AISolverStatus = 'FEASIBLE' | 'OPTIMAL' | 'INFEASIBLE' | 'UNKNOWN' | 'MODEL_INVALID'
export interface AISolveResult {
  requestId: string
  status: AISolverStatus
  searchStatus?: AISolverStatus
  candidates: AISolution[]
  engine: { name: string; version: string; gridM: number }
  messages: string[]
  wallTimeSeconds: number
}
export function parseAISolveResult(value: unknown, requestId: string): AISolveResult {
  const record = (item: unknown): Record<string, unknown> => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid CP-SAT response.')
    return item as Record<string, unknown>
  }
  const data = record(value), engine = record(data.engine)
  const statuses: readonly unknown[] = ['FEASIBLE', 'OPTIMAL', 'INFEASIBLE', 'UNKNOWN', 'MODEL_INVALID']
  if (data.requestId !== requestId || !statuses.includes(data.status) ||
      data.searchStatus !== undefined && !statuses.includes(data.searchStatus) ||
      !Array.isArray(data.candidates) || data.candidates.length > 12 ||
      !Array.isArray(data.messages) || !data.messages.every(message => typeof message === 'string') ||
      engine.name !== 'OR-Tools CP-SAT' || typeof engine.version !== 'string' ||
      typeof engine.gridM !== 'number' || engine.gridM !== .0001 ||
      typeof data.wallTimeSeconds !== 'number' || !Number.isFinite(data.wallTimeSeconds) || data.wallTimeSeconds < 0) {
    throw new Error('Invalid or mismatched CP-SAT response. Current Design unchanged.')
  }
  if (data.candidates.length > 0 && !['FEASIBLE', 'OPTIMAL'].includes(String(data.status))) {
    throw new Error('CP-SAT returned candidates with an incompatible status.')
  }
  const candidates: AISolution[] = data.candidates.map(candidate => {
    const item = record(candidate)
    if (!Array.isArray(item.placements) || item.placements.length > 20) throw new Error('Invalid CP-SAT room set.')
    const placements = item.placements.map(placement => {
      const room = record(placement), carpet = record(room.carpet)
      if (typeof room.id !== 'string' || typeof room.rotated !== 'boolean' ||
          !['x', 'y', 'w', 'h'].every(key => typeof carpet[key] === 'number' && Number.isFinite(carpet[key])) ||
          Number(carpet.w) <= 0 || Number(carpet.h) <= 0) throw new Error('Invalid CP-SAT room geometry.')
      const edge = room.stairEntryEdge
      if (edge !== undefined && edge !== 'N' && edge !== 'E' && edge !== 'S' && edge !== 'W')
        throw new Error('Invalid CP-SAT stair entry edge.')
      return { id: room.id, rotated: room.rotated, carpet: {
        x: Number(carpet.x), y: Number(carpet.y), w: Number(carpet.w), h: Number(carpet.h),
      }, ...(edge ? { stairEntryEdge: edge as 'N' | 'E' | 'S' | 'W' } : {}) }
    })
    const passage = item.passage === undefined ? undefined : record(item.passage)
    if (passage && (!['x', 'y', 'w', 'h'].every(key => typeof passage[key] === 'number' && Number.isFinite(passage[key]))
        || Number(passage.w) <= 0 || Number(passage.h) <= 0)) throw new Error('Invalid CP-SAT passage geometry.')
    return { placements, ...(passage ? { passage: { x: Number(passage.x), y: Number(passage.y), w: Number(passage.w), h: Number(passage.h) } } : {}) }
  })
  return { requestId, status: data.status as AISolverStatus, searchStatus: data.searchStatus as AISolverStatus | undefined,
    candidates, engine: { name: engine.name, version: engine.version, gridM: engine.gridM },
    messages: data.messages, wallTimeSeconds: data.wallTimeSeconds }
}
const canonical = (plan: AIPlan) => JSON.stringify(plan.rooms.map(room => [
  room.type, ...['x', 'y', 'w', 'h'].map(key => Number(room.rect[key as keyof AIRect].toFixed(4))),
]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))

export function planDistance(a: AIPlan, b: AIPlan): number {
  const rooms = [...a.rooms].sort((x, y) => x.id.localeCompare(y.id))
  return rooms.reduce((sum, room) => {
    const other = b.rooms.find(item => item.id === room.id)
    if (!other) return sum + 1
    return sum + Math.abs(room.rect.x - other.rect.x) / a.core.w +
      Math.abs(room.rect.y - other.rect.y) / a.core.h +
      Math.abs(room.rect.w - other.rect.w) / a.core.w + Math.abs(room.rect.h - other.rect.h) / a.core.h
  }, 0) / Math.max(1, rooms.length)
}
export function rankAIPlans(plans: readonly AIPlan[], limit = 3, objectives?: readonly AIObjective[]): AIPlan[] {
  if (objectives?.some(id => !aiObjectives.some(item => item.id === id && item.available)))
    throw new Error('Light and Energy cannot rank plans without simulation-backed evidence.')
  const unique = [...new Map(plans.map(plan => [canonical(plan), plan])).values()]
  const values = (plan: AIPlan): (number | null)[] => {
    if (!Number.isFinite(plan.metrics.exteriorRoomCount))
      throw new Error('Built-in outer-wall preference has no candidate evidence. No fabricated score was used.')
    const additional = objectives === undefined
    ? [plan.metrics.usableAreaM2, plan.metrics.exteriorExposureM,
      plan.metrics.plumbingDistanceM === null ? null : -plan.metrics.plumbingDistanceM]
    : objectives.filter(id => id !== 'perimeter').map(id => {
      if (id === 'space') return plan.metrics.usableAreaM2
      if (id === 'plumbing') return plan.metrics.plumbingDistanceM === null ? null : -plan.metrics.plumbingDistanceM
      if (id === 'vastu' && typeof plan.metrics.vastuPenalty === 'number' && Number.isFinite(plan.metrics.vastuPenalty))
        return -plan.metrics.vastuPenalty
      throw new Error('A selected objective has no candidate evidence. No fabricated score was used.')
    })
    return [plan.metrics.exteriorRoomCount!, ...additional]
  }
  const scores = new Map(unique.map(plan => [plan, values(plan)]))
  const dominates = (a: AIPlan, b: AIPlan) => {
    const left: number[] = [], right: number[] = []
    scores.get(a)!.forEach((value, i) => {
      const other = scores.get(b)![i]
      if (value !== null && other !== null) { left.push(value); right.push(other) }
    })
    return left.every((value, i) => value >= right[i]) && left.some((value, i) => value > right[i])
  }
  const ranked: AIPlan[] = []
  let unranked = unique, tier = 0
  while (unranked.length) {
    const front = unranked.filter(plan => !unranked.some(other => dominates(other, plan)))
    ranked.push(...front.map(plan => ({ ...plan, paretoRank: tier })))
    const ids = new Set(front.map(plan => plan.id))
    unranked = unranked.filter(plan => !ids.has(plan.id)); tier++
  }
  const selected: AIPlan[] = []
  const remaining = [...ranked]
  while (remaining.length && selected.length < limit) {
    remaining.sort((a, b) => (a.paretoRank ?? 0) - (b.paretoRank ?? 0) || (selected.length
      ? Math.min(...selected.map(item => planDistance(b, item))) - Math.min(...selected.map(item => planDistance(a, item))) || a.seed - b.seed
      : b.metrics.exteriorRoomCount! - a.metrics.exteriorRoomCount! ||
        (objectives === undefined || objectives.includes('space') ? b.metrics.usableAreaM2 - a.metrics.usableAreaM2 : 0) || a.seed - b.seed))
    const next = remaining.shift()!
    if (!selected.length || selected.every(item => planDistance(item, next) >= .03)) selected.push(next)
  }
  return selected
}
