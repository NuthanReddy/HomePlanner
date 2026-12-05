import { useEffect, useRef, useState } from 'react'
import type { PlannerApi } from '../domain/project/planner-api'
import { scopedDocument } from './design-discipline-scope'
import { loadDisciplineRuntime, type IncumbentController } from './design-disciplines-runtime'
import { DesignAreaSchedule } from './DesignAreaSchedule'
import { OpenStudioExport } from './OpenStudioExport'

export interface PackageSourceRequest {
  route: string
  floorId?: string | null
  entityId?: string | null
  discipline?: string | null
  authoredCollection?: string | null
  kind?: string | null
}

export interface ReportWorkspaceProps {
  planner: PlannerApi | null
  projectName: string
  active: boolean
  activeTab: string
  onOpenDesign(): void
  onOpenSource?(req: PackageSourceRequest): boolean
}

interface ElectricalRecord {
  id: string
  floorId?: string
  roomId?: string | null
  label?: string
  type?: string
  purpose?: string
  loadCategory?: string
  elevationM?: number | null
  elevationReference?: string
  anchor?: { kind?: string; wallId?: string; face?: string; offsetM?: number }
}

export function ReportWorkspace({ planner, projectName, active, activeTab, onOpenDesign, onOpenSource }: ReportWorkspaceProps) {
  const drawingsHost = useRef<HTMLDivElement>(null)
  const packageHost = useRef<HTMLDivElement>(null)
  const drawingsCtrl = useRef<IncumbentController | null>(null)
  const packageCtrl = useRef<IncumbentController | null>(null)
  const openSourceRef = useRef(onOpenSource); openSourceRef.current = onOpenSource
  const [opened, setOpened] = useState(active)
  const [runtime, setRuntime] = useState<Awaited<ReturnType<typeof loadDisciplineRuntime>> | null>(null)
  const [error, setError] = useState('')
  const [exportStatus, setExportStatus] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [, tick] = useState(0)

  useEffect(() => {
    if (active) setOpened(true)
  }, [active])

  useEffect(() => {
    if (!opened || !planner) return
    let live = true
    setError('')
    loadDisciplineRuntime()
      .then(value => { if (live) setRuntime(value) })
      .catch(cause => { if (live) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => { live = false }
  }, [opened, planner, attempt])

  useEffect(() => {
    if (!planner) return
    return planner.subscribe(() => tick(v => v + 1))
  }, [planner])

  useEffect(() => {
    return () => {
      drawingsCtrl.current?.dispose?.()
      drawingsCtrl.current = null
      packageCtrl.current?.dispose?.()
      packageCtrl.current = null
      drawingsHost.current?.replaceChildren()
      packageHost.current?.replaceChildren()
    }
  }, [planner])

  useEffect(() => {
    if (!opened || !planner || !runtime) return
    try {
      if (activeTab === 'Drawings' && drawingsHost.current && !drawingsCtrl.current) {
        drawingsHost.current.id = 'workspaceDrawings'
        const ctrl = runtime.HomePlannerDrawingUI.mount(scopedDocument(drawingsHost.current, planner, runtime))
        if (!ctrl) throw new Error('Drawing sheet exporter could not mount.')
        drawingsCtrl.current = ctrl
      }
      if (activeTab === 'Document Package' && packageHost.current && !packageCtrl.current) {
        packageHost.current.id = 'workspacePackage'
        const packageRuntime = new Proxy(runtime, {
          get(target, key) {
            if (key === 'HomePlannerWorkspace') {
              return {
                openSource: (req: PackageSourceRequest) =>
                  openSourceRef.current ? openSourceRef.current(req) : false,
                navigate: (route: string) => {
                  if (openSourceRef.current) openSourceRef.current({ route })
                  else onOpenDesign()
                },
              }
            }
            const value = Reflect.get(target, key, target)
            return typeof value === 'function' && typeof key === 'string' && /^[a-z]/.test(key)
              ? value.bind(target) : value
          },
        })
        const baseDoc = scopedDocument(packageHost.current, planner, packageRuntime)
        const globalHosts = new Set([
          'workspaceAirflow', 'workspaceLightStudy', 'workspaceStructure',
          'workspacePlumbing', 'workspaceDrainage', 'workspaceViews', 'workspaceFacades',
        ])
        // Allow HomePlannerPackageUI to read live analysis & discipline controllers across mounted React tabs.
        const packageDoc = new Proxy(baseDoc, {
          get(target, key) {
            if (key === 'getElementById') {
              return (id: string) =>
                globalHosts.has(id)
                  ? window.document.getElementById(id)
                  : target.getElementById(id)
            }
            return Reflect.get(target, key, target)
          },
        })
        const ctrl = runtime.HomePlannerPackageUI.mount(packageDoc)
        if (!ctrl) throw new Error('Coordinated document package workbench could not mount.')
        packageCtrl.current = ctrl
      }
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [opened, planner, runtime, activeTab])

  function downloadBlob(content: string, fileName: string, mime: string, label: string) {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setExportStatus(`${label} (${fileName}). Authored project is unchanged.`)
  }

  function downloadProjectJson() {
    if (!planner) return
    try {
      const json = planner.exportProject()
      const project = planner.getProject()
      const safeName = (projectName || project.name || 'homeplanner').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()
      downloadBlob(json, `${safeName}-r${project.revision}.json`, 'application/json;charset=utf-8', `Exported project JSON (revision ${project.revision})`)
    } catch (cause) {
      setExportStatus(`Could not export JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  function downloadEnvironmentJson() {
    if (!planner) return
    try {
      const project = planner.getProject() as ReturnType<PlannerApi['getProject']> & {
        site?: unknown
        building?: unknown
        environment?: unknown
      }
      const payload = {
        schema: 'homeplanner.environment-export.v1',
        projectId: project.id,
        projectName: projectName || project.name,
        revision: project.revision,
        site: project.site ?? null,
        building: project.building ?? null,
        environment: project.environment ?? null,
      }
      const safeName = (projectName || project.name || 'homeplanner').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()
      downloadBlob(JSON.stringify(payload, null, 2), `${safeName}-environment-r${project.revision}.json`, 'application/json;charset=utf-8', `Exported environment & materials JSON (revision ${project.revision})`)
    } catch (cause) {
      setExportStatus(`Could not export environment JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  function downloadElectricalCsv() {
    if (!planner) return
    const csvCell = (v: unknown) => {
      if (typeof v === 'number' && Number.isFinite(v)) return String(v)
      const raw = String(v ?? '')
      const safe = /^[\t\r ]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
      return `"${safe.replace(/"/g, '""')}"`
    }
    const rows = [
      ['ID', 'Label', 'Room', 'Type', 'Purpose', 'Load', 'Anchor', 'Elevation (m)', 'Datum'],
      ...electricalPoints.map(pt => [
        pt.id,
        pt.label || '',
        (pt.roomId && roomNames.get(pt.roomId)) || pt.roomId || 'Unassigned',
        pt.type || 'socket',
        pt.purpose || '',
        pt.loadCategory || 'unknown',
        pt.anchor?.kind === 'wall'
          ? `wall:${pt.anchor.face ?? '?'}@${typeof pt.anchor.offsetM === 'number' ? pt.anchor.offsetM.toFixed(3) : '?'}`
          : pt.anchor?.kind || 'unknown',
        typeof pt.elevationM === 'number' ? Number(pt.elevationM.toFixed(3)) : 'unknown',
        pt.elevationReference || '',
      ]),
    ]
    const csv = rows.map(r => r.map(csvCell).join(',')).join('\r\n')
    const safeName = (projectName || project?.name || 'homeplanner').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()
    downloadBlob(csv, `${safeName}-electrical-schedule-r${project?.revision ?? 0}.csv`, 'text/csv;charset=utf-8', `Exported electrical schedule CSV (${electricalPoints.length} points)`)
  }

  const project = planner?.getProject() as (ReturnType<PlannerApi['getProject']> & {
    electrical?: ElectricalRecord[]
    floors?: Array<{ id: string; name: string; electrical?: ElectricalRecord[] }>
  }) | undefined
  const scene = planner?.getScene() as {
    floorId?: string
    rooms?: Array<{ id: string; label: string; type: string; usableAreaM2?: number }>
    openings?: Array<{ id: string; kind: string; label?: string; widthM?: number; heightM?: number; sillM?: number; exterior?: boolean }>
  } | undefined

  const activeFloor = project?.floors?.find(f => f.id === project.activeFloorId)
  const roomNames = new Map((scene?.rooms ?? []).map(r => [r.id, r.label]))
  const electricalPoints: ElectricalRecord[] = Array.isArray(project?.electrical) ? project.electrical : []
  const openings = Array.isArray(scene?.openings) ? scene.openings : []

  return (
    <div className="native-design-disciplines report-workspace" hidden={!active}>
      {!planner ? (
        <div className="study-empty" role="status">
          <h2>Report · {activeTab}</h2>
          <p>Create or open the shared project in Design first. Drawings, coordinated packages, schedules, and JSON exports read directly from that active Room Planner project.</p>
          <button type="button" onClick={onOpenDesign}>Open Design</button>
        </div>
      ) : (
        <>
          <p className="discipline-source">
            {activeFloor?.name ?? 'Active floor'} · revision {project?.revision} · Reference sheets, schedules, and exports from the active Design snapshot (not engineered or approved documents).
          </p>
          {error && (
            <p role="alert" className="error">
              {error}{' '}
              <button type="button" onClick={() => setAttempt(v => v + 1)}>Retry assets</button>
            </p>
          )}
          {opened && !runtime && !error && (activeTab === 'Drawings' || activeTab === 'Document Package') && (
            <p role="status">Loading local drawing &amp; package modules…</p>
          )}

          <section hidden={activeTab !== 'Drawings'} aria-label="Scaled drawing sheets">
            <div ref={drawingsHost} />
          </section>

          <section hidden={activeTab !== 'Document Package'} aria-label="Coordinated document package">
            <div ref={packageHost} />
          </section>

          <section hidden={activeTab !== 'Schedules'} aria-label="Room, opening, and electrical schedules">
            <DesignAreaSchedule planner={planner} />

            <div className="report-schedule-card">
              <h3>Electrical point schedule ({electricalPoints.length} points on {activeFloor?.name ?? 'active floor'})</h3>
              <p className="report-note">Spatial placement intent only. Mounting heights, circuit sizing, earthing, and wet-area protection require qualified electrical review.</p>
              {electricalPoints.length > 0 && (
                <p><button type="button" onClick={downloadElectricalCsv}>Download Electrical Schedule CSV</button></p>
              )}
              {electricalPoints.length === 0 ? (
                <p role="status">No electrical points recorded on this floor yet. Add points in Design → Electrical or generate an AI plan.</p>
              ) : (
                <div className="table-scroll" tabIndex={0} role="region" aria-label="Electrical point schedule table">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Label</th>
                        <th>Room</th>
                        <th>Type</th>
                        <th>Purpose</th>
                        <th>Load</th>
                        <th>Anchor</th>
                        <th>Elevation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {electricalPoints.map(pt => (
                        <tr key={pt.id}>
                          <td>{pt.label || pt.id}</td>
                          <td>{(pt.roomId && roomNames.get(pt.roomId)) || pt.roomId || 'Unassigned'}</td>
                          <td>{pt.type || 'socket'}</td>
                          <td>{pt.purpose || '—'}</td>
                          <td>{pt.loadCategory || 'unknown'}</td>
                          <td>
                            {pt.anchor?.kind === 'wall'
                              ? `Wall (${pt.anchor.face ?? '?'} · ${typeof pt.anchor.offsetM === 'number' ? pt.anchor.offsetM.toFixed(2) : '?'} m)`
                              : pt.anchor?.kind || 'unknown'}
                          </td>
                          <td>
                            {typeof pt.elevationM === 'number'
                              ? `${pt.elevationM.toFixed(2)} m (${pt.elevationReference || 'datum'})`
                              : 'Unknown'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="report-schedule-card">
              <h3>Door &amp; window schedule ({openings.length} openings on {activeFloor?.name ?? 'active floor'})</h3>
              <p className="report-note">Schematic aperture dimensions from the active floor scene; measured clear passage depends on frame, stops, and hardware.</p>
              {openings.length === 0 ? (
                <p role="status">No openings on this floor.</p>
              ) : (
                <div className="table-scroll" tabIndex={0} role="region" aria-label="Door and window schedule table">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Label</th>
                        <th>Kind</th>
                        <th>Placement</th>
                        <th>Width</th>
                        <th>Height</th>
                        <th>Sill</th>
                      </tr>
                    </thead>
                    <tbody>
                      {openings.map(o => (
                        <tr key={o.id}>
                          <td>{o.label || o.id}</td>
                          <td>{o.kind}</td>
                          <td>{o.exterior ? 'Exterior' : 'Interior'}</td>
                          <td>{typeof o.widthM === 'number' ? `${o.widthM.toFixed(2)} m (${(o.widthM / 0.3048).toFixed(1)} ft)` : '—'}</td>
                          <td>{typeof o.heightM === 'number' ? `${o.heightM.toFixed(2)} m` : '—'}</td>
                          <td>{typeof o.sillM === 'number' ? `${o.sillM.toFixed(2)} m` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <section hidden={activeTab !== 'Exports'} aria-label="Project JSON and analysis exports">
            <div className="report-schedule-card">
              <h3>Project &amp; Environment JSON exports</h3>
              <p className="report-note">Download the full schema-1 HomePlanner project snapshot (all floors, geometry, furniture, openings, electrical intent, and saved metadata) or the site/building/environment analysis snapshot.</p>
              <div className="actions">
                <button type="button" className="primary" onClick={downloadProjectJson}>Download Project JSON</button>
                <button type="button" onClick={downloadEnvironmentJson}>Download Environment &amp; Materials JSON</button>
              </div>
              {exportStatus && <p role="status">{exportStatus}</p>}
            </div>

            <div className="report-schedule-card">
              <h3>Energy / OpenStudio export</h3>
              <OpenStudioExport planner={planner} />
            </div>
          </section>
        </>
      )}
    </div>
  )
}
