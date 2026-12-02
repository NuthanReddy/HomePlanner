import { useState } from 'react'
import type { PlannerApi } from '../domain/project/planner-api'
import { buildOpenStudioHandoff } from '../domain/export/openstudio-handoff'

export function OpenStudioExport({ planner }: { planner: PlannerApi | null }) {
  const [message, setMessage] = useState(''), [error, setError] = useState('')
  function download() {
    if (!planner) return
    try {
      const project = planner.getProject(), drawing = planner.getDrawingScene()
      const output = buildOpenStudioHandoff(project, drawing)
      if (planner.getProject().revision !== project.revision || planner.getDrawingScene().inputFingerprint !== drawing.inputFingerprint)
        throw new Error('Design changed during export. Retry from the current committed geometry.')
      const url = URL.createObjectURL(new Blob([output.script], { type: 'text/plain;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url; link.download = 'homeplanner-openstudio.rb'; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setError(''); setMessage(`Handoff prepared for ${output.report.rooms.length} rooms in ${output.report.parts.length} exact-region spaces. Download requested; local file save is not confirmed.`)
    } catch (failure) {
      setMessage(''); setError(failure instanceof Error ? failure.message : 'OpenStudio handoff failed. Current Design was kept.')
    }
  }
  return <details>
    <summary>EnergyPlus / OpenStudio geometry handoff</summary>
    <p>Committed geometry on all floors, with exact usable areas and a missing-input report. Not a runnable energy model.</p>
    <button type="button" disabled={!planner} onClick={download}>Export OpenStudio geometry handoff</button>
    <p>Requires a separately installed OpenStudio SDK. Run the downloaded Ruby script with its CLI to create an editable OSM and source/report sidecars in a new directory. No solver, installation or upload is started here.</p>
    <p>Region cells share provisional room zones. Boundary conditions are review placeholders; windows/doors remain in the source sidecar pending explicit thermal-face mapping. Materials, weather, loads and HVAC are not invented.</p>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </details>
}
