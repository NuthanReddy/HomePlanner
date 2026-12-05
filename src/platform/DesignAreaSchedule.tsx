import { useEffect, useState } from 'react'
import type { PlannerApi } from '../domain/project/planner-api'
import type { JsonObject, JsonValue, PlannerSceneSnapshot } from '../domain/project/types'
import { errorMessage } from './api'

export function designAreaRows(scenes: readonly PlannerSceneSnapshot[]) {
  return scenes.map(scene => {
    const isObject = (value: JsonValue | undefined): value is JsonObject =>
      value !== null && typeof value === 'object' && !Array.isArray(value)
    if (!isObject(scene.metrics))
      throw new Error(`Floor ${scene.floorId} has no current area inventory.`)
    const metrics = scene.metrics
    function area(key: string, optional = false) {
      const value = metrics[key]
      if (optional && value === undefined) return 0
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        throw new Error(`Floor ${scene.floorId} needs a valid ${key} area.`)
      return value
    }
    const total = area('roomCarpetM2')
    const residual = area('residualCarpetM2', true)
    const passage = area('passageCarpetM2', true)
    const store = area('storeCarpetM2', true)
    const living = area('livingExtensionCarpetM2', true)
    if (residual > total + 1e-7 || Math.abs(residual - passage - store - living) > 1e-7)
      throw new Error(`Floor ${scene.floorId} has inconsistent leftover-space accounting.`)
    return { floorId: scene.floorId, total, rooms: Math.max(0, total - residual), passage, store, living }
  })
}

function read(planner: PlannerApi | null | undefined) {
  if (!planner) return { rows: [], error: '' }
  try { return { rows: designAreaRows(planner.getScenes()), error: '' } }
  catch (failure) { return { rows: [], error: errorMessage(failure) } }
}

export function DesignAreaSchedule({ planner }: { planner?: PlannerApi | null }) {
  const [state, setState] = useState(() => read(planner))
  useEffect(() => {
    setState(read(planner))
    return planner?.subscribe(() => setState(read(planner)))
  }, [planner])
  return <section aria-label="Current Design usable area">
    <h3>Current Design usable area</h3>
    <p>Actual compiled-floor interiors, including connected passage and assigned living
      extensions. Walls and reserved service footprints are not counted twice.
      These net areas do not replace the separate site-based cost or plot-split estimates.</p>
    {state.error ? <p role="alert">{state.error}</p> : state.rows.length ? <table>
      <thead><tr><th scope="col">Floor</th><th scope="col">Rooms &amp; service clear area</th>
        <th scope="col">Passage</th><th scope="col">Store room</th><th scope="col">Living extension</th><th scope="col">Total usable</th></tr></thead>
      <tbody>{state.rows.map(row => <tr key={row.floorId}><th scope="row">{row.floorId}</th>
        {[row.rooms, row.passage, row.store, row.living, row.total].map((value, index) =>
          <td key={index}>{value.toLocaleString(undefined, { maximumFractionDigits: 2 })} m²</td>)}</tr>)}</tbody>
    </table> : <p role="status">Open Design to load the current room inventory. No room areas have been assumed.</p>}
  </section>
}
