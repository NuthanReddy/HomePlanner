import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { PlannerApi } from '../domain/project/planner-api'
import { loadDesignRuntime } from './design-runtime'
import { aiRoomTypes, aiObjectives, aiDefaultAdjacency, aiDefaultRoomCounts, aiDefaultAdjacencyRules, aiDefaultStairPlacement, aiDefaultPassageWidthM, aiDefaultBedHeadPreference, aiDefaultObjectives, aiBedHeadOptions, isAIAdjacencyActive, validateAIPlanningPreferences, aiFeet, aiSquareFeet, aiRangesInFeet, aiRangesInMetres, rankAIPlans, parseAISolveResult, type AIPlan, type AIPlanInput, type AIPlanOwner, type AIRoomType, type AIRange, type AIRect, type AIBedHeadPreference } from './ai-plans'
import { request, ApiError } from './api'
import { AIPlanPreviewCard } from './AIPlanPreview'
import './ai-plans.css'

const names: Record<AIRoomType, string> = { living: 'Living', dining: 'Dining', bedroom: 'Bedrooms', kitchen: 'Kitchens', bathroom: 'Bathrooms', pooja: 'Pooja rooms', lift: 'Lifts', staircase: 'Staircases' }
const limits = { living: 1, dining: 2, bedroom: 8, kitchen: 3, bathroom: 8, pooja: 2, lift: 3, staircase: 2 }

export function AIPlans({ planner, active, onUse, projectId, csrf }: { planner: PlannerApi | null; active: boolean; onUse(): void; projectId?: string; csrf?: string }) {
  const [owner, setOwner] = useState<AIPlanOwner | null>(null)
  const [input, setInput] = useState<AIPlanInput | null>(null)
  const [core, setCore] = useState<AIRect | null>(null)
  const [attempts, setAttempts] = useState('64')
  const [seed, setSeed] = useState('1')
  const [engine, setEngine] = useState<'cpsat' | 'browser'>('cpsat')
  const [plans, setPlans] = useState<AIPlan[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [status, setStatus] = useState('No alternatives generated. Your current Design is unchanged.')
  const [error, setError] = useState('')
  const [failures, setFailures] = useState<string[]>([])
  const sequence = useRef(0)
  const source = useRef('')
  const transport = useRef<AbortController | null>(null)
  useEffect(() => {
    let live = true
    transport.current?.abort()
    source.current = ''
    sequence.current++; setBusy(false); setOwner(null); setInput(null); setCore(null); setPlans([]); setSelected(null)
    setStale(false); setConfirmation(false)
    if (!planner) return
    loadDesignRuntime().then(runtime => {
      if (!live) return
      const api = runtime.Design.getAIPlans(planner)
      if (!api) throw new Error('This Design runtime cannot generate detached AI plans. Reload the updated application.')
      if (api.apiVersion !== 6) throw new Error('The open editor uses an older AI runtime without current Dining, lift/stair and passage controls. Save or export your Design, then reload the application. Your current Design was not changed.')
      const brief = api.describe()
      setCore(brief.core)
      setOwner(api); setInput({
        ...brief,
        ranges: aiRangesInFeet(brief.ranges),
        counts: { ...brief.counts, ...aiDefaultRoomCounts },
        seed: 1,
        allowRotation: true,
        requireAccess: true,
        passageWidthM: aiDefaultPassageWidthM,
        stairPlacement: aiDefaultStairPlacement,
        bedHeadPreference: aiDefaultBedHeadPreference,
        fillCore: true,
        objectives: [...aiDefaultObjectives],
        adjacency: aiDefaultAdjacencyRules.map(rule => ({ ...rule }))
      })
      setError('')
    }).catch(failure => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    const unsubscribe = planner.subscribe(() => {
      if (source.current && source.current !== planner.exportProject()) {
        sequence.current++; setBusy(false); setStale(true); setConfirmation(false)
        transport.current?.abort()
        setStatus('Design changed. These detached previews are stale; generate fresh options before using one.')
      }
    })
    return () => { live = false; sequence.current++; transport.current?.abort(); unsubscribe() }
  }, [planner, projectId, csrf])
  function change(next: AIPlanInput) {
    sequence.current++; transport.current?.abort(); setBusy(false); setInput(next); setStale(true); setConfirmation(false)
  }
  async function generate(event: FormEvent) {
    event.preventDefault()
    if (!owner || !planner || !input) return
    try { validateAIPlanningPreferences(input) }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return }
    const count = Number(attempts), initialSeed = Number(seed)
    if (!Number.isSafeInteger(count) || count < 4 || count > 64 || !Number.isSafeInteger(initialSeed) ||
        initialSeed < 0 || initialSeed > 0xffffffff) {
      setError('Enter 4-64 attempts and an unsigned 32-bit seed.'); return
    }
    const run = ++sequence.current, currentSource = planner.exportProject()
    const confirmed = { ...structuredClone(input), ranges: aiRangesInMetres(input.ranges), sourceKey: currentSource, seed: initialSeed }
    source.current = currentSource
    owner.clear(); setBusy(true); setError(''); setPlans([]); setFailures([]); setSelected(null); setConfirmation(false); setStale(false)
    const candidates: AIPlan[] = [], rejected = new Set<string>(), start = performance.now()
    let completed = 0
    let minimumAreaBlocked = false
    try {
      setCore(owner.describe().core)
      if (engine === 'cpsat') {
        if (!projectId || !csrf) throw new Error('Local CP-SAT requires an authenticated project. Open AI Plans in your project workspace, or explicitly select the browser search engine.')
        const requestId = crypto.randomUUID()
        const brief = owner.solverRequest(confirmed, requestId, Math.min(12, count))
        const abort = new AbortController()
        transport.current = abort
        setStatus('Solving with local OR-Tools CP-SAT. Current Design unchanged.')
        let data: unknown
        try {
          data = await request(`/projects/${encodeURIComponent(projectId)}/ai-plans/solve`, 'POST', brief, csrf, abort.signal)
        } catch (failure) {
          if (failure instanceof ApiError && failure.status === 404) {
            throw new Error('The running local API has no CP-SAT route. Restart the local backend after installing requirements-platform.txt. No browser fallback was run.')
          }
          if (failure instanceof ApiError && failure.status === 422 && failure.message.includes('Extra inputs are not permitted')) {
            throw new Error('The running API has an older AI request schema and rejected the updated passage/Dining fields. Restart the local backend to load the matching schema. No plan was applied and no fallback was run.')
          }
          throw failure
        }
        if (sequence.current !== run || planner.exportProject() !== currentSource) return
        const result = parseAISolveResult(data, requestId)
        for (const solution of result.candidates) {
          await new Promise<void>(resolve => window.setTimeout(resolve, 0))
          if (sequence.current !== run || planner.exportProject() !== currentSource) return
          const accepted = owner.acceptSolved(confirmed, solution)
          completed++
          if (accepted.candidate) candidates.push(accepted.candidate)
          for (const message of accepted.failures) rejected.add(message)
        }
        const ranked = rankAIPlans(candidates, 3, confirmed.objectives)
        setPlans(ranked)
        setFailures([...result.messages, ...rejected])
        const outcome = result.status === 'INFEASIBLE'
          ? 'No solution exists in this represented finite-lattice/direct-contact model; this is not a proof for all architectural layouts.'
          : result.status === 'UNKNOWN'
            ? 'Budget reached without a solution; infeasibility was not proved.'
            : result.status === 'MODEL_INVALID'
              ? 'The solver rejected the model; no plan is usable.'
              : ranked.length
                ? 'Select an option, then Use plan.'
                : 'Solver packings failed physical validation or diversity selection. See explanations; no invalid option was accepted.'
        setStatus(`Local OR-Tools CP-SAT ${result.engine.version}: ${result.status}; enumeration ended ${result.searchStatus ?? result.status}. ${ranked.length} distinct options ranked by sampled Pareto tiers; ${completed} solver candidates, ${candidates.length} independently valid. ${outcome}`)
        return
      }
      for (let index = 0; index < count; index++) {
        await new Promise<void>(resolve => window.setTimeout(resolve, 0))
        if (sequence.current !== run) return
        if (planner.exportProject() !== currentSource) throw new Error('Design changed during generation. No option was applied.')
        if (performance.now() - start >= 15000) break
        const result = owner.attempt({ ...confirmed, baseline: index === 0,
          strategy: index >= 8 && candidates.length === 0 ? 'beam' : 'greedy',
          seed: (initialSeed + Math.imul(index, 2654435761)) >>> 0 })
        completed++
        if (result.candidate) candidates.push(result.candidate)
        for (const message of result.failures) rejected.add(message)
        setStatus(`Searching ${completed}/${count} attempts. ${candidates.length} passed validation. Current Design unchanged.`)
        if (result.stopReason === 'minimum-area') { minimumAreaBlocked = true; break }
      }
      if (sequence.current !== run || planner.exportProject() !== currentSource) return
      const ranked = rankAIPlans(candidates, 3, confirmed.objectives)
      setPlans(ranked); setFailures([...rejected])
      setStatus(`${ranked.length} distinct options ranked by sampled Pareto tiers from ${completed}/${count} attempts (${candidates.length} valid). ${minimumAreaBlocked ? 'The supplied minimum room modules exceed the fixed planning area. See the constraint explanation; current Design unchanged.' : `${completed < count ? 'Time budget reached. ' : ''}${ranked.length ? 'Select an option, then Use plan.' : 'None found within this budget; this does not prove infeasibility.'}`}`)
    } catch (failure) {
      if (sequence.current === run) { setError(failure instanceof Error ? failure.message : String(failure)); setStale(true) }
    } finally { if (sequence.current === run) setBusy(false) }
  }
  function usePlan() {
    if (!owner || !selected || stale || !confirmation) return
    try {
      owner.use(selected)
      setConfirmation(false); setStale(true)
      setStatus('Selected AI plan applied to the active floor in one Undo step. Other floors were kept. Save Design explicitly to persist it.')
      setError(''); onUse()
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const chosen = plans.find(plan => plan.id === selected)
  const requestedTypes = aiRoomTypes.filter(type => type !== 'staircase' && (input?.counts[type] ?? 0) > 0)
  return <section hidden={!active} className="ai-plans" aria-labelledby="ai-plans-title">
    <header className="ai-header">
      <div>
        <h2 id="ai-plans-title">AI plans</h2>
        <p className="ai-subtitle">Generate separate architectural options for the active floor. Preview and selection never overwrite your Design.</p>
      </div>
      {core && <div className="ai-core-pill" aria-label="Current planning core">
        <span>Planning core</span>
        <strong>{aiFeet(core.w).toFixed(1)} × {aiFeet(core.h).toFixed(1)} ft</strong>
        <small>{aiSquareFeet(core.w * core.h).toFixed(0)} ft²</small>
      </div>}
    </header>
    {core && <p className="ai-core-note">Current planning core: {aiFeet(core.w).toFixed(2)} × {aiFeet(core.h).toFixed(2)} ft ({aiSquareFeet(core.w * core.h).toFixed(1)} ft² before room-wall allowances). Room counts must fit this fixed space and the dimensions in Advanced constraints.</p>}
    {!planner && <p className="ai-empty-banner">Create or open a Design from Site first.</p>}
    {error && <p role="alert" className="error ai-alert">{error}</p>}
    {input && <form className="ai-form" onSubmit={generate}>
      <fieldset disabled={busy} className="ai-card"><legend>Number of rooms</legend>
        <div className="ai-counts">{aiRoomTypes.map(type => <label key={type} className={`ai-count-field ai-count-${type}`}>
          <span className="ai-count-label"><i className={`ai-swatch ai-room-${type}`} aria-hidden="true"/>{names[type]}</span>
          <input type="number" min={0} max={limits[type]} step={1} required value={Number.isFinite(input.counts[type]) ? input.counts[type] : ''}
            onChange={event => change({ ...input, counts: { ...input.counts, [type]: event.target.value === '' ? NaN : Number(event.target.value) } })}/>
        </label>)}</div>
        <div className="ai-service-options">
          {(input.counts.staircase ?? 0) > 0 && <label className="ai-stair-mode">Staircase placement
            <select aria-label="Staircase placement" value={input.stairPlacement ?? 'external'}
              onChange={event => change({ ...input, stairPlacement: event.target.value === 'internal' ? 'internal' : 'external' })}>
              <option value="external">External (open front-edge corridor, opens to entrance &amp; Living)</option>
              <option value="internal">Internal (compact interior passage, opens to entrance &amp; Living)</option>
            </select>
          </label>}
          {(input.counts.bedroom ?? 0) > 0 && <label className="ai-stair-mode">Bed head direction preference
            <select aria-label="Bed head direction preference" value={input.bedHeadPreference ?? 'SEWN'}
              onChange={event => change({ ...input, bedHeadPreference: event.target.value as AIBedHeadPreference })}>
              {aiBedHeadOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </label>}
        </div>
      </fieldset>
      <p className="ai-policy-note">Built-in rules: bathrooms and pooja rooms require an exterior wall (pooja receives an exterior smoke-vent window); the master bedroom prioritizes the largest attached bathroom; stairs and open lifts use dedicated non-overlapping enclosures beside the corridor. Defaults are configured in <code>configs/ai-planner-defaults.json</code>.</p>
      <details className="ai-optimization"><summary>Optimize for — select multiple</summary>
      <fieldset disabled={busy}><legend>Additional optimization objectives</legend>
        <div className="ai-objectives">{aiObjectives.filter(objective => objective.id !== 'perimeter').map(objective => <div key={objective.id}>
          <label><input type="checkbox" disabled={!objective.available}
            checked={input.objectives?.includes(objective.id) ?? false}
            aria-describedby={`ai-objective-${objective.id}`}
            onChange={event => change({ ...input, objectives: event.target.checked
              ? [...(input.objectives ?? []), objective.id] : input.objectives?.filter(id => id !== objective.id) })}/>
            {objective.label}{!objective.available && ' — unavailable'}
          </label>
          <p id={`ai-objective-${objective.id}`}>{objective.description}</p>
        </div>)}</div>
        <p>Selected objectives rank independently validated candidates as trade-offs within this sample, not a global optimum.
          With no additional objectives selected, exterior-wall preference still applies.
          Light/Energy are not replaced with exterior-exposure scores.</p>
        {input.objectives?.includes('vastu') && <p>Vastu selected: every kitchen must occupy the geographic southeast corner of the fixed planning core.
          Conflicting dimensions, access, balconies or multiple kitchens may leave no feasible option; this rule is never relaxed.</p>}
      </fieldset>
      </details>
      <details className="ai-adjacency"><summary>Adjacency constraints</summary>
      <fieldset disabled={busy}><legend>Adjacency constraints — checked before a plan is accepted</legend>
        <p>Bathrooms must have a physical outer wall. Without stairs or lifts, the main entrance opens directly into Living;
          with stairs/lifts, a 3 ft clear open front-edge corridor (external stair) or compact interior passage (internal stair) connects
          the staircase, open lift (beside stairs), entrance, and Living. Attached bathrooms open to their assigned bedroom, and kitchens
          may open through Dining. Doors and circulation are shown in each preview. Other-room outer-wall preference is always built into ranking.</p>
        <p>Required: every room of the first type must share a door-sized wall span with at least one room of the second type.
          Forbidden: no pair of these types may share a wall. These rules do not themselves add a door.
          Existing pooja/bathroom separation and selected entrance/ensuite access checks still apply.</p>
        <p>Default, mandatory: Kitchens must not adjoin Bathrooms. This applies to every kitchen/bathroom pair
          whenever both types are requested; it does not alter your current Design.</p>
        <p>Additional adjacency rules are optional. Room types with no rule remain unconstrained by this section.
          A retained rule referencing a zero-count type is visibly inactive for this campaign; it reactivates when both types are requested.</p>
        <p>A disabled room type has count 0 in Number of rooms and is not included in this proposal.
          Increase its count above to use it in a rule. Dining is separate from Living; saved Living rooms are never automatically split.</p>
        <p>Lift wall-adjacency rules are checked after reservation placement. Open stairs have no enclosing shared walls;
          their access is enforced by actual corridor attachment instead.</p>
        {(input.adjacency ?? []).map((rule, index) => <div className="ai-adjacency-row" key={index}>
          <label>From room type<select aria-label={`Adjacency ${index + 1} from room type`} value={rule.fromType}
            onChange={event => change({ ...input, adjacency: input.adjacency?.map((item, i) => i === index
              ? { ...item, fromType: event.target.value as AIRoomType } : item) })}>
            {aiRoomTypes.map(type => <option key={type} value={type} disabled={!requestedTypes.includes(type)}>
              {names[type]}{type === 'staircase' ? ' (open stair; no enclosing walls)' : !requestedTypes.includes(type) && ' (count 0; increase above)'}</option>)}
          </select></label>
          <label>Rule<select aria-label={`Adjacency ${index + 1} relation`} value={rule.relation}
            onChange={event => change({ ...input, adjacency: input.adjacency?.map((item, i) => i === index
              ? { ...item, relation: event.target.value === 'required' ? 'required' : 'forbidden' } : item) })}>
            <option value="required">Must adjoin</option><option value="forbidden">Must not adjoin</option>
          </select></label>
          <label>To room type<select aria-label={`Adjacency ${index + 1} to room type`} value={rule.toType}
            onChange={event => change({ ...input, adjacency: input.adjacency?.map((item, i) => i === index
              ? { ...item, toType: event.target.value as AIRoomType } : item) })}>
            {aiRoomTypes.map(type => <option key={type} value={type} disabled={!requestedTypes.includes(type)}>
              {names[type]}{type === 'staircase' ? ' (open stair; no enclosing walls)' : !requestedTypes.includes(type) && ' (count 0; increase above)'}</option>)}
          </select></label>
          <button type="button" aria-label={`Remove adjacency ${index + 1}`}
            onClick={() => change({ ...input, adjacency: input.adjacency?.filter((_, i) => i !== index) })}>Remove</button>
          {!isAIAdjacencyActive(rule, input.counts) && <p className="ai-adjacency-inactive" role="note">
            Inactive for this campaign: one or both room types have count zero. This saved rule is retained, not imposed on other rooms.</p>}
        </div>)}
        <button type="button" disabled={(input.adjacency?.length ?? 0) >= 20 || requestedTypes.length < 2}
          onClick={() => {
            const fromType = requestedTypes.includes('kitchen') ? 'kitchen' : requestedTypes[0]
            const toType = requestedTypes.includes('living') && fromType !== 'living'
              ? 'living' : requestedTypes.find(type => type !== fromType)!
            const defaultPair = [fromType, toType].sort().join(':') === 'bathroom:kitchen'
            change({ ...input, adjacency: [...(input.adjacency ?? []), defaultPair
              ? { ...aiDefaultAdjacency } : { fromType, toType, relation: 'required' }] })
          }}>Add adjacency constraint</button>
        {requestedTypes.length < 2 && <p>Request two different room types to add a rule; generation without adjacency rules is still available.</p>}
      </fieldset>
      </details>
      <details className="ai-advanced"><summary>Advanced constraints and search</summary>
        <p>Feet of clear room space; areas are in square feet. Initial sizes are your committed Design settings, not code minimums. The current Site plate, outer walls, balconies and perimeter bands stay fixed.</p>
        <fieldset disabled={busy}><legend>Room dimensions</legend>
          <label>Plan generation engine<select aria-label="Plan generation engine" value={engine} onChange={event => {
            setEngine(event.target.value === 'browser' ? 'browser' : 'cpsat'); change(input)
          }}>
            <option value="cpsat">Local OR-Tools CP-SAT</option>
            <option value="browser">Browser greedy / beam search</option>
          </select></label>
          {aiRoomTypes.map(type => <div className="ai-range" key={type}><strong>{names[type]}</strong>
            {(['minW', 'minD', ...(['living', 'dining', 'bathroom', 'lift', 'staircase'].includes(type) ? [] : ['maxW', 'maxD'])] as (keyof AIRange)[]).map(key =>
              <label key={key}>{key === 'minW' ? 'Minimum width' : key === 'minD' ? 'Minimum depth' : key === 'maxW' ? 'Maximum width' : 'Maximum depth'} (ft)
                <input type="number" min={aiFeet(.1)} step="any" required value={Number.isFinite(input.ranges[type][key]) ? Number(input.ranges[type][key].toFixed(10)) : ''}
                  onChange={event => {
                    const value = event.target.value === '' ? NaN : Number(event.target.value)
                    const range = { ...input.ranges[type], [key]: value }
                    if (['bathroom', 'dining', 'lift', 'staircase'].includes(type)) { range.maxW = range.minW; range.maxD = range.minD }
                    if (type === 'living') { range.maxW = range.minW * 1.5; range.maxD = range.minD * 1.45 }
                    change({ ...input, ranges: { ...input.ranges, [type]: range } })
                  }}/>
              </label>)}
          </div>)}
          <p>When "Expand flexible rooms to fill buildup area" is checked, upper bounds expand above your minimums (up to 3× Living, 2.5× Dining/Bedroom, 2.2× Kitchen, and +4 ft Bathroom, plus open front-edge corridor width) to absorb remaining gaps; uncheck it to lock your exact displayed maxima and fixed bathroom sizes. Lifts and staircases always stay fixed; one shared bathroom plus at most one ensuite per bedroom.</p>
          <label><input type="checkbox" checked={input.fillCore ?? true} onChange={event => change({ ...input, fillCore: event.target.checked })}/> Expand flexible rooms to fill buildup area</label>
          <label><input type="checkbox" checked={input.allowRotation} onChange={event => change({ ...input, allowRotation: event.target.checked })}/> Allow room rotation</label>
          <label><input type="checkbox" checked={input.requireAccess} onChange={event => change({ ...input, requireAccess: event.target.checked })}/> Require modeled entrance and door access</label>
          {!input.requireAccess && <p>Conceptual packing only: disconnected rooms may remain. Access is unverified, not accessible or approved.</p>}
          <div className="ai-search">
            <label>Search attempts<input type="number" min={4} max={64} step={1} value={attempts} onChange={event => { setAttempts(event.target.value);change(input) }}/></label>
            <label>Reproducible seed<input type="number" min={0} max={0xffffffff} step={1} value={seed} onChange={event => { setSeed(event.target.value);change(input) }}/></label>
          </div>
        </fieldset>
        <p>CP-SAT is the default local backend engine: mandatory wall-inclusive room, staircase and open-lift rectangles, rotation, containment, non-overlap, fixed balconies and entrance-corridor access. At most 20 requested rooms, 12 solver candidates and a 12-second solver budget. The finite lattice is approximately 0.000328 ft; no minimum dimension is silently relaxed. Browser search is an explicit alternative, never a silent fallback. Both paths generate actual hosted doors and undergo independent physical validation and Pareto/diversity filtering. No LLM, remote solver or approval claim.</p>
        <p>Without stairs or lifts, the main entrance opens directly into Living with no unnecessary middle corridor. With an external staircase, an open front-edge corridor connects the staircase, open lift (beside stairs), and Living main entrance; with an internal staircase, a compact interior passage connects them. Stairs and open lifts use dedicated non-overlapping footprints (never inside ordinary rooms) with open corridor access rather than enclosed lift walls. Unfit requests reject that candidate, never disappear. These are schematic layouts, not engineered shafts, stairs or certified escape routes.</p>
      </details>
      <div className="actions ai-run-bar"><button className="primary" disabled={busy || !owner}>{busy ? 'Generating options…' : 'Generate plans'}</button>
        {busy && <button type="button" onClick={() => { sequence.current++;transport.current?.abort();setBusy(false);setPlans([]);setStatus('Generation cancelled. Current Design unchanged. An already-running backend solve remains bounded to its solver budget; its late result will not be accepted.') }}>Cancel generation</button>}
      </div>
    </form>}
    <p role="status" className="ai-status-bar">{status}</p>
    {failures.length > 0 && <details className="ai-failures" open={plans.length === 0}><summary>Rejected attempts and constraint explanations</summary>
      <ul>{failures.map(message => <li key={message}>{message}</li>)}</ul>
    </details>}
    {plans.length > 0 && <div className="ai-options" role="group" aria-label="Separate AI plan options">
      {plans.map((plan, index) => (
        <AIPlanPreviewCard
          key={plan.id}
          plan={plan}
          index={index}
          selected={selected === plan.id}
          showVastu={Boolean(input?.objectives?.includes('vastu'))}
          onSelect={() => { setSelected(plan.id); setConfirmation(false) }}
        />
      ))}
    </div>}
    {chosen && <div className="ai-adoption">
      <p>Use plan replaces rooms, furniture, openings and wall edits on the active floor only, including lifts/stairs according to the requested counts. Other floors and Site are kept.</p>
      <div className="ai-adoption-actions">
        <label><input type="checkbox" disabled={busy || stale} checked={confirmation} onChange={event => setConfirmation(event.target.checked)}/> I confirm replacing the active floor with the selected option</label>
        <button type="button" className="primary" disabled={!confirmation || busy || stale} onClick={usePlan}>Use plan</button>
      </div>
      {stale && <p>Generate fresh options before adoption. The existing Design has not been overwritten by preview or selection.</p>}
    </div>}
  </section>
}
