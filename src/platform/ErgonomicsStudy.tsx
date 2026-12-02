import { useEffect, useRef, useState } from 'react'
import type { PlannerApi } from '../domain/project/planner-api'
import { activities, analyzeActivities, candidates, electricalRows, endpoints, readFloors, type Activity, type Floor, type GeometryTools, type Mappings, type RegionTools, type Review } from './analysis-ergonomics'
import type { JsonValue, PlannerSceneSnapshot } from '../domain/project/types'
import './ergonomics-study.css'

interface Tools {
  HomePlannerRegions?: RegionTools; HomePlannerModel?: GeometryTools
  HomePlannerElectrical?: { activityEndpoints(scene: PlannerSceneSnapshot, electrical: JsonValue | undefined, model: GeometryTools | undefined): readonly JsonValue[] }
}
interface Captured { key: string; inputKey: string; floors: Floor[]; names: Record<string, string>; revision: number }
let evidenceLoading: Promise<void> | undefined
function loadElectricalEvidence(): Promise<void> {
  const tools = window as Window & Tools
  if (typeof tools.HomePlannerElectrical?.activityEndpoints === 'function') return Promise.resolve()
  if (evidenceLoading) return evidenceLoading
  evidenceLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL(`${import.meta.env.BASE_URL}classic/electrical-planner.js`, document.baseURI).href
    script.setAttribute('data-homeplanner-manual', '')
    script.dataset.ergonomicsEvidence = ''
    script.onload = () => typeof (window as Window & Tools).HomePlannerElectrical?.activityEndpoints === 'function'
      ? resolve() : reject(new Error('The local Electrical module did not expose its shared activity evidence projection.'))
    script.onerror = () => { script.remove(); reject(new Error('Shared Electrical evidence could not load. Restore the local asset and run again; the saved plan was kept.')) }
    document.head.append(script)
  }).catch(error => { evidenceLoading = undefined; throw error })
  return evidenceLoading
}
function capture(planner: PlannerApi, mappings: Mappings): Captured {
  const project = planner.getProject(), tools = window as Window & Tools
  const floors = readFloors(planner.getScenes(), tools.HomePlannerElectrical ?
    scene => tools.HomePlannerElectrical!.activityEndpoints(scene, scene.electrical, tools.HomePlannerModel) : undefined)
  return { key: JSON.stringify({ projectId: project.id, floors, mappings }),
    inputKey: JSON.stringify({ projectId: project.id, floors: floors.map(({ electricalEvidence: _evidence, ...floor }) => floor), mappings }), floors,
    revision: project.revision, names: Object.fromEntries(project.floors.map(f => [f.id, f.name])) }
}
export function ErgonomicsStudy({ planner, active }: { planner: PlannerApi | null; active: boolean }) {
  const [mappings, setMappings] = useState<Mappings>({})
  const mappingRef = useRef(mappings); mappingRef.current = mappings
  const [source, setSource] = useState<Captured | null>(null)
  const [result, setResult] = useState<{ captured: Captured; review: Review } | null>(null)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const [floorId, setFloorId] = useState('')
  const job = useRef(0)
  const owner = useRef('')
  useEffect(() => {
    job.current++; setRunning(false); setResult(null); setError('')
    if (!planner) { setSource(null); return }
    const sync = () => {
      try {
        const id = planner.getProject().id
        if (owner.current && owner.current !== id) {
          mappingRef.current = {}; setMappings({}); setResult(null); job.current++; setRunning(false)
        }
        owner.current = id
        setSource(capture(planner, mappingRef.current))
      } catch (failure) { setSource(null); setError(failure instanceof Error ? failure.message : 'The shared plan could not be captured.') }
    }
    sync()
    const unsubscribe = planner.subscribe(event => { if (event.type !== 'selection') sync() })
    return () => { job.current++; unsubscribe() }
  }, [planner])
  useEffect(() => {
    if (!planner) return
    try { setSource(capture(planner, mappings)) }
    catch (failure) { setSource(null); setError(failure instanceof Error ? failure.message : 'Endpoint mapping could not be captured.') }
  }, [planner, mappings])
  const stale = !!result && result.captured.key !== source?.key
  const run = async () => {
    if (!planner) return
    const tools = window as Window & Tools
    if (!tools.HomePlannerRegions || !tools.HomePlannerModel) { setError('Open Design to load the shared region and door geometry tools.'); return }
    const regions = tools.HomePlannerRegions, geometry = tools.HomePlannerModel, id = ++job.current
    setError(''); setRunning(true)
    let captured: Captured
    try {
      const before = capture(planner, mappingRef.current)
      await loadElectricalEvidence()
      if (id !== job.current) return
      captured = capture(planner, mappingRef.current)
      if (before.inputKey !== captured.inputKey) throw new Error('Inputs changed before review. Run again on the current plan.')
    } catch (failure) {
      if (id === job.current) { setRunning(false); setSource(null); setError(failure instanceof Error ? failure.message : 'Snapshot capture failed.') }
      return
    }
    // Yield for the pending state, then reject a replaced project or mapping.
    setTimeout(() => {
      if (id !== job.current) return
      try {
        if (capture(planner, mappingRef.current).key !== captured.key) throw new Error('Inputs changed before review. Run again on the current plan.')
        const review = analyzeActivities(captured.floors, mappingRef.current, regions, geometry)
        if (id !== job.current) return
        if (capture(planner, mappingRef.current).key !== captured.key) throw new Error('Inputs changed during review. Stale completion was discarded.')
        setResult({ captured, review }); setSource(captured)
      } catch (failure) {
        if (id === job.current) setError(failure instanceof Error ? failure.message : 'Activity review failed.')
      } finally { if (id === job.current) setRunning(false) }
    }, 0)
  }
  const floors = source?.floors ?? [], items = endpoints(floors)
  const shownId = floors.some(f => f.id === floorId) ? floorId : floors[0]?.id ?? ''
  const displayed = result?.review.floors.find(f => f.id === shownId)
  const shapes = displayed?.rooms.flatMap(r => r.usableRegions) ?? []
  const bounds = shapes.length ? {
    x: Math.min(...shapes.map(r => r.x)) - .4, y: Math.min(...shapes.map(r => r.y)) - .4,
    w: Math.max(...shapes.map(r => r.x + r.w)) - Math.min(...shapes.map(r => r.x)) + .8,
    h: Math.max(...shapes.map(r => r.y + r.h)) - Math.min(...shapes.map(r => r.y)) + .8,
  } : null
  const legCount = result?.review.flows.flatMap(flow => flow.legs).filter(leg => leg.status === 'estimated').length ?? 0
  return <section className="ergonomics-study analysis-surface" hidden={!active} aria-label="Ergonomics activity analysis">
    <header className="study-heading"><h2>Ergonomics</h2><p>Whole-house activity flows on the current authored plan. Review access relationships without moving any objects.</p></header>
    {!planner ? <div className="study-empty" role="status"><h3>Open the shared Design project first</h3><p>Rooms, furniture and openings are required. No demonstration plan is substituted.</p></div> :
      <div className="study-layout">
        <div className="study-setup">
          <h3>Activity review</h3>
          <p>{floors.length} floors · {items.filter(item => !item.roomLevel).length} furniture endpoints. Food preparation, bathing and clothes storage, work and tools, dining and rest.</p>
          {!error && source && !floors.some(f => f.rooms.length) && <p role="status">Place rooms in Design before running an activity review. Empty floors do not acquire invented activities.</p>}
          <button type="button" className="primary" onClick={run} disabled={running || (!!source && !floors.some(f => f.rooms.length))}>Run ergonomic analysis</button>
          {running && <p role="status">Reviewing the captured whole-house plan…</p>}
          {error && <p role="alert">{error}</p>}
          <details><summary>Resolve activity endpoints</summary>
            <p>Automatic mapping requires a unique identifiable object or explicit electrical device activity attached to existing furniture. Assign an actual object explicitly when its use is known. A generic counter is preparation only, not automatically a sink, fridge or hob. Bath may use bathroom-level access, not an invented bathing fixture. Mappings are session-only and never alter the saved plan.</p>
            {floors.map(floor => <fieldset key={floor.id}><legend>{source?.names[floor.id] ?? floor.id}</legend>
              {(Object.keys(activities) as Activity[]).map(activity => {
                const key = `${floor.id}:${activity}`, choices = candidates(items.filter(item => item.floorId === floor.id), activity)
                const allowed = items.filter(item => !item.roomLevel || (activity === 'bath' && item.type === 'bathroom'))
                const mapped = mappings[key] ?? ''
                return <label key={key}>{activities[activity]}<select aria-label={`${source?.names[floor.id] ?? floor.id}: ${activities[activity]}`}
                  value={mapped} onChange={event => setMappings(current => ({ ...current, [key]: event.target.value }))}>
                  <option value="">Automatic · {choices.length === 1 ? choices[0].label : choices.length ? `${choices.length} candidates; ${activity === 'closet' || activity === 'tools' ? 'per-room review' : 'unresolved'}` : 'missing'}</option>
                  {mapped && !allowed.some(item => item.id === mapped) && <option value={mapped}>Unresolved saved selection: {mapped}</option>}
                  {allowed.map(item => <option key={item.id} value={item.id}>{source?.names[item.floorId] ?? item.floorId} · {item.label} · {item.type}{item.roomLevel ? ' (room-level)' : ''}</option>)}
                </select></label>
              })}
            </fieldset>)}
          </details>
          <details><summary>Method & evidence limits</summary><p>Exact orthogonal usable regions exclude full service reservations and furniture. Ground-level doors/passages bridge wall thickness. Windows do not connect circulation. Rectilinear routes join free-cell centres adjacent to object footprints; distances do not include an established working position or functional approach.</p>
            <p>Doors are assumed operable, independently of ventilation open fraction. Their conservative 90-degree operating bounds are reported separately, not certified clearances. Body width, chair use, cupboard travel, turning space, floor level, headroom, measured clear openings and cross-floor stair/lift travel remain unknown. No ergonomic score, regulatory threshold, accessibility or medical certification is applied.</p>
            <p>Distance is a descriptive arrangement estimate, not the globally shortest walking path. Floors over 40,000 arrangement cells or physical scene errors are unsupported.</p></details>
        </div>
        <div className="study-result" aria-live="polite">
          {!result ? <div className="study-empty"><h3>Review the everyday sequence</h3><p>Run explicitly to identify missing endpoints, disconnected access and descriptive distances. Navigation does not start a study.</p></div> : <>
            <p role="status">{stale ? 'Stale review: geometry or endpoint mappings changed. Run again; old paths are hidden.' : `Captured revision ${result.captured.revision} · ${legCount} estimated connections. Unknowns are not passes.`}</p>
            {!stale && <>
              <label>Display floor<select aria-label="Display floor" value={shownId} onChange={event => setFloorId(event.target.value)}>{floors.map(f => <option key={f.id} value={f.id}>{source?.names[f.id] ?? f.id}</option>)}</select></label>
              {bounds && displayed && <svg className="ergonomics-map" viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`} role="img" aria-label="Estimated activity routes in exact usable floor regions">
                {displayed.rooms.map(room => <g key={room.id}>{(room.service ? [room.reservationFootprint ?? room.rect] : room.usableRegions).map((rect, i) => <rect key={i} {...{ x: rect.x, y: rect.y, width: rect.w, height: rect.h }} className={room.service ? 'ergo-reservation' : 'ergo-region'}><title>{room.label}{room.service ? ' · full service reservation; not a vertical route' : ''}</title></rect>)}</g>)}
                {displayed.furniture.map(item => <rect key={item.id} x={item.rect.x} y={item.rect.y} width={item.rect.w} height={item.rect.h} className="ergo-furniture"><title>{item.label}</title></rect>)}
                {displayed.walls.map(wall => <line key={wall.id} x1={wall.start.x} y1={wall.start.y} x2={wall.end.x} y2={wall.end.y} strokeWidth={wall.thicknessM} className="ergo-wall" />)}
                {displayed.openings.filter(o => o.kind !== 'window').map(o => {
                  const wall = displayed.walls.find(w => w.id === o.wallId)
                  if (!wall) return null
                  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y)
                  if (!length) return null
                  const point = (offset: number) => ({ x: wall.start.x + (wall.end.x - wall.start.x) * offset / length, y: wall.start.y + (wall.end.y - wall.start.y) * offset / length })
                  const a = point(o.offsetM), b = point(o.offsetM + o.widthM)
                  return <line key={o.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={wall.thicknessM + .01} className="ergo-aperture"><title>{o.id} · schematic aperture</title></line>
                })}
                {result.review.flows.filter(flow => flow.floorId === shownId).flatMap(flow => flow.legs.map((leg, i) => leg.path.length ? <polyline key={`${flow.id}:${i}`} points={leg.path.map(p => `${p.x},${p.y}`).join(' ')} className="ergo-route"><title>{flow.label}: {activities[leg.from]} to {activities[leg.to]} · {leg.distanceM?.toFixed(2)} m estimate</title></polyline> : null))}
              </svg>}
              <p>Blue: point-route estimates · grey: furniture obstacles · dark: walls · pale: exact usable floor. No lines represent unsupported vertical travel.</p>
            </>}
            <div className="table-scroll" role="region" aria-label="Whole-house activity flow findings" tabIndex={0}>
              <table><thead><tr><th>Floor / flow</th><th>Activity / actual endpoints</th><th>Result</th><th>Evidence / next review</th></tr></thead>
                <tbody>{result.review.flows.flatMap(flow => flow.legs.map((leg, i) => <tr key={`${flow.id}:${i}`}>
                  <td>{result.captured.names[flow.floorId] ?? flow.floorId}<br />{flow.label}</td>
                  <td>{activities[leg.from]} → {activities[leg.to]}<br />{leg.start?.label ?? 'Unknown'} → {leg.end?.label ?? 'Unknown'}</td>
                  <td>{stale ? 'Stale' : leg.status}{leg.distanceM !== null && !stale && <><br />{leg.distanceM.toFixed(2)} m · {leg.turns} turns</>}</td>
                  <td>{leg.reason}{leg.conflicts.length > 0 && <p>Route intersects conservative door operating bounds: {leg.conflicts.join(', ')}. Review door operation separately.</p>}</td>
                </tr>))}</tbody></table>
            </div>
            <details><summary>Operating-envelope findings ({result.review.conflicts.length})</summary>{result.review.conflicts.length ? result.review.conflicts.map((finding, i) => <p key={i}>{finding}</p>) : <p>No furniture overlap found in the conservative hinged-door bound screen. Actual functional clearance remains unverified.</p>}</details>
            <details><summary>Shared electrical / equipment access evidence ({electricalRows(result.review.floors).length})</summary>
              <p>Read-only projection of Electrical's authored ports and equipment intents. A port position or unlocated appliance need is not a walking endpoint. Only explicitly linked existing furniture supplies a footprint; power/data/control and access findings are not electrical safety or reach certification.</p>
              {electricalRows(result.review.floors).length ? <div className="table-scroll" role="region" aria-label="Electrical endpoint evidence" tabIndex={0}><table>
                <thead><tr><th>Floor / intent</th><th>Physical evidence</th><th>Electrical-owned findings</th></tr></thead>
                <tbody>{electricalRows(result.review.floors).map(row => <tr key={`${row.floorId}:${row.id}`}>
                  <td>{result.captured.names[row.floorId] ?? row.floorId}<br />{row.purpose || row.id}<br />{row.connectionKind}{row.activity ? ` · ${row.activity}` : ''}</td>
                  <td>{row.endpoint}<br />{row.located ? 'Port host position resolved (not a use location)' : 'Port / use position unknown'}</td>
                  <td>{row.findings.join('; ') || 'No supplied access evidence.'}</td>
                </tr>)}</tbody></table></div> : <p>No shared electrical access evidence is available for this snapshot. Author reviewed equipment/port intents in Design → Electrical; missing equipment is not created by this study.</p>}
            </details>
          </>}
        </div>
      </div>}
  </section>
}
