# Airflow scenario workbench

Phase 8's local selected-network workbench consumes the
[pure airflow foundation](airflow-visualizer.md),
[dedicated worker runner](airflow-worker.md), and
[plan display](airflow-display.md) and [optional 2D potential-flow estimate](airflow-field.md).
It reuses the existing pressure solver without persisting a second physical
model or running analysis on navigation. Native weather retrieval is explicit.
This is **not validated CFD**, measured occupant-level airspeed, complete fresh-air delivery, or a ventilation
compliance assessment. Report package integration remains a later phase.

## Browser integration

The shared shell owns the `environment/airflow` route and its
`<section id="workspaceAirflow">` host. Include `planner-airflow-ui.css`.
Load the existing project bridge, `planner-regions.js`, `building-physics.js`,
`planner-airflow-field.js`, `planner-airflow.js`,
`planner-airflow-runner.js`, `planner-airflow-display.js`, then
`planner-airflow-inputs.js` and `planner-airflow-ui.js`. Serve the worker and its dependencies over same-origin
HTTP(S). No new package dependency is required.

```js
const controller = HomePlannerAirflowUI.mount(document);
// Idempotent: repeated mount returns exactly the same live instance.
controller === document.getElementById('workspaceAirflow').homePlannerAirflow;
```

The browser entry mounts on DOM ready when the host exists. A host inserted later
must call `mount(document)` explicitly. `mount()` defaults to the global document;
an absent host returns null without work. A missing bridge yields an actionable
message instead of a partial controller. Foundation, display and runner globals
are resolved lazily: the empty form can mount before they are loaded. Preparing
or editing requires the foundation; running requires the worker runner; a missing
display retains the native forms, inventory tables and explicit error guidance.
There is no alternate renderer-derived model or main-thread solver fallback.

Stable integration IDs:

* `workspaceAirflow` → `host.homePlannerAirflow`
* `hp-airflow-prepare`, `hp-airflow-run`, `hp-airflow-cancel`, `hp-airflow-clear`, `hp-airflow-inputs`
* `hp-airflow-whole-house`, `hp-airflow-plan-areas`, `hp-airflow-project-weather`
* `hp-airflow-scenario`, `hp-airflow-floor`
* `hp-airflow-status`, `hp-airflow-view-status` (live statuses), `hp-airflow-error` (alert)
* `hp-airflow-preview` (image-only Blob SVG)
* `hp-airflow-add-room`, `hp-airflow-add-opening`, `hp-airflow-add-manual`
* `hp-airflow-json`, `hp-airflow-import`, `hp-airflow-pin`
* `hp-airflow-export-json`, `hp-airflow-export-csv`, `hp-airflow-export-svg`

Dynamic fields have associated native labels; they are not public stable IDs.
The host listens to bridge notifications, document
`homeplanner:workspace-change`, and window `popstate`. These perform read-only
synchronization, never automatic analysis. `dispose()` cancels the owned run,
disposes the runner, unsubscribes listeners, revokes owned URLs, clears session
drafts/snapshots and removes the host controller property. Remount is then safe.

## Explicit authoring workflow

### Native Analyze: always whole house

`AnalysisTabs` mounts Airflow with `{wholeHouseOnly:true}`. Native mounting
prepares a read-only inventory and labelled plan-volume estimates; it does not
start a worker. **Run whole-house airflow** always refreshes every current room
across all registered floors, including active edits, new scenarios and partial
scenario imports. There is no room picker, add/remove-room control, exact-room
rebinding or prerequisite selection action. Classic mounts and controller APIs
without this option retain custom selected-network authoring.

The native **Display floor** changes only the preview via `setDisplayFloor`;
it does not switch the authored active floor, change inputs, cancel a pending
run or run again. Whole-house scope does not establish a cross-storey shaft:
only actual opening adjacency and explicitly supplied manual links connect zones.
Native **Run whole-house airflow** fills missing inputs through the weather-assisted
path below. Custom/classic runs retain their explicit-input contract. Missing
physical operation, geometry and unsupported forcing produce named Findings,
not a room-selection prompt. Closed modeled openings are never silently opened.
Volumes and free areas remain labelled estimates, with manual overrides preserved.

The Airflow canvas exposes **D** (door) and **W** (window) buttons at the actual
apertures: click or keyboard-activate to open/close the modeled opening.
Accessible names identify floor, room, opening and the impending action.
**Open all doors** and **Open all windows** independently set supported hosted
openings to fully open across all registered floors. Each bulk action is one
Undoable shared `set-opening-operations` command; it preserves the active floor,
dimensions, drafts and unrelated edits. Unresolved hosts remain visible and are
reported, not repaired or silently connected. These are physical project edits,
not scenario overrides. They revoke stale analysis but never auto-run it.
Run again to refresh managed areas/pressures; deliberate manual overrides survive.
Closed paths and single-opening dead ends can legitimately have zero velocity:
the blue-only scale then says **Known zero**, with no invented bands or arrows.
Nonzero fields show computed spectral bands and direction vectors. This is a
steady-state reduced model, not an animated time-dependent CFD simulation.

### Weather and wind on the same page

Native Analyze no longer has a separate **Wind & windows** tab. Airflow retains
an optional **Weather & wind · historical series and wind rose** disclosure
above its pressure-network workbench. Importing, fetching and sharing historical
weather remain explicit; **Use imported weather in all Design studies** uses
the existing shared environment command and Undo. Opening the tab does not
fetch weather, run airflow or replace the current project. The historical
distribution is distinct from the current weather sample used for pressure
forcing; a wind rose alone is not a solved airflow field. The retained old
NativeWorkspace study name still displays its inputs for compatibility.

### Coverage and ideal dilution metrics

Every converged result includes `metrics` from the existing `planner-airflow.js`
worker dependency; no new browser asset or server restart is required.
The independent **Coverage, ventilation & ideal dilution** disclosure shows
outdoor and transfer inflow in L/s, direct-outdoor ACH, whole-house outdoor ACH,
field-evaluated area, and area-weighted speed mean/P10/P50/P90. Whole-house
outdoor inflow counts exterior crossings once, not internal transfer.
Whole-house totals and method assumptions appear once. Each collapsed **Room
details** section contains a single metric/value table for that room only,
combining ventilation, coverage, dilution, pressure/conservation diagnostics and
model depth. Expanded rooms remain expanded during presentation updates.
Separate all-room ventilation, dilution and model-depth tables are not repeated;
opening flows and cell-level evidence remain available alongside full exports.

The user supplies an **exploratory minimum/maximum speed band**, initially
blank. Area-weighted within/below/above-band percentages are computed only over
evaluated usable cells; field-evaluated percentage is shown separately.
Unavailable living/corridor fields remain unknown, not low-speed or passing
area. There is no universal speed band establishing an optimal or compliant
home; the current field is depth-averaged, not occupant-height comfort evidence.
Changing this display criterion or the display floor does not re-run the solver.
JSON evidence includes supplied coverage criteria and per-room fractions;
CSV includes ventilation, speed-distribution and dilution reference metrics.

The source-free **ideal multizone dilution reference** starts every zone with
normalized concentration excess 1 and outside excess 0, assuming perfectly
mixed rooms, constant volumes, no continuing sources and current steady solved
flows. Internal transfer transports the upstream concentration: it is not
treated as clean outdoor air. A positive matrix-exponential propagator uses
uniformization with scaling/squaring and a one-second threshold resolution.
It reports 90/95/99% removal times for each room and the time for every included
room to reach 95%. A null threshold means **not reached within seven days**;
invalid numerical reference conditions instead produce an explicit metric
finding. Closed recirculation can redistribute without removing excess.
Exact 100% exponential removal has no finite time. These are declared normalized
reference conditions, not measured contaminant clearance, actual "full flushing",
infection safety, CO2 predictions, age of air or ventilation certification.

Each room's dilution metrics explicitly distinguish **zero solved inflow** and
**no directed outdoor-air supply path** from a genuine seven-day horizon cutoff.
The first two have no dilution of the uniform initial excess under the current
steady flows; extending the horizon cannot fix them. Directed paths use the
actual signed positive flows, including reversed links, without an arbitrary
small-flow threshold. A positively supplied but very slow zone can still hit
the horizon limit. Separate same-named spaces retain distinct geometry and IDs;
their displayed labels include the corresponding plan **R key** when names
would otherwise collide on the same floor. No zones are merged or removed
merely because they share the label Passage.

See [primary-source research](../../research/calculators/airflow-metrics.md)
for CDC mixing/source assumptions and ASHRAE/NIST scope boundaries. CDC's
healthcare ACH table is not used as a residential target.

### Explicit sampled window improvements

**Compare window improvements** requires a current balanced baseline.
It samples each open hosted window at two same-host quarter-span positions and
25%/50% width increases at its existing centre. Each candidate uses a detached
project and the incumbent `select-floor`/`update-window` command checks, followed
by fresh shared projection and a real pressure/field worker run. Overlaps,
retained-wall bounds, protected/unclassified hosts and adapter limitations are
shown as rejected samples, not clamped or bypassed.

The baseline, active floor, saved geometry, Undo history and scenario draft
remain unchanged. Comparisons use the same weather sample and boundary
assumptions; manually overridden free areas, Cd, forcing and volumes survive.
Only tracked plan estimates are refreshed. Outputs show host-start offset,
width/height, geometric square-foot area, actual operating free area, outdoor
flow gain, comparable selected-band coverage gain, ideal dilution time and
all-room trade-offs. Missing fields remain visible; changed evaluated area is
not presented as comparable coverage. A same-facade move can alter the potential
field while leaving network flow unchanged. Larger area does not guarantee
higher room speed or improved coverage.

There is no automatic apply or promise of global/annual optimality. Accepted
changes must be made deliberately in Design and reanalysed, with appropriate
structural, regulatory and product review. The explicit budget is 64 candidates
and ten minutes; larger houses receive a visible refusal, never silent room
or window truncation. Cancellation, draft/source changes, project replacement
and active/inactive-floor geometry changes reject stale comparison completion.
JSON evidence retains the completed comparison and its baseline fingerprint.

### Native one-action weather-assisted Run

`PlatformApp` supplies the applied account workspace, CSRF and pending-edit guard
through `airflowContext`. Run first includes every current room/opening and uses
the latest **complete saved weather record**, including its historical timestamp,
when available. Otherwise the visibly disclosed Run action requests current
weather from the applied location-based Site. Navigation/mount/terrain selection
never request weather or run a worker. A complete manually supplied scenario
needs neither Python nor a weather lookup.

The authenticated `POST /api/v1/projects/{id}/workspace/airflow/weather` accepts
only `inputs.expected_version` and `inputs.acknowledgeOpenMeteo:true`. It checks
ownership, CSRF, applied version before and after the fetch and uses the same
bounded credential-free Open-Meteo transport as the existing density/weather
path. The request adds 10 m wind speed/direction to temperature, RH and absolute
surface pressure. PsychroLib calculates one constant scenario density from that
same atmospheric record. No project geometry is sent to the provider. Saved
weather uses the existing supplied-input density utility, without a provider
request. Fetched samples remain session-only; imported annual weather is not
replaced or saved.

Run accepts the adjacent labelled presets; **Weather source & estimate
assumptions** allows review/change without requiring room selection:

- Clear volumes use exact usable area times each supplied floor height, including
  nonrectangular internal rooms and classified residual spaces. Free areas use
  actual aperture area times known operation, once, as an upper-bound estimate.
- Missing/managed Cd uses the LBL Buildings 12 generic-orifice preset **0.65**,
  not a window/door product rating. Screens, louvers and actual opening losses
  require an applicable override.
- Exterior pressure uses EnergyPlus 25.1's low-rise rectangular Swami/Chandra
  surface-average Cp, evaluated/interpolated at **30-degree** intervals.
  Native Run defaults to the disclosed **per-floor rectangular approximation**:
  each actual floor exterior is treated as an isolated rectangular prism, so
  rectangular setbacks can receive rough wind forcing. This is a heuristic
  extension, **not** validated EnergyPlus applicability for stepped houses.
  Step shelter, inter-floor interference and turbulence are not resolved.
  The optional **strict constant rectangular whole-building envelope** preserves
  the original applicability gate and rejects setbacks. Classic estimator API
  calls default to strict mode (`envelopeMode:'constant'`); the reviewed rough
  mode is `envelopeMode:'per-floor'`.
  Both modes require complete actual rectangular exterior wall coverage,
  consistent headings, supplied heights and **total house height less than three
  times every shorter floor footprint side**. Actual wall thickness is respected;
  shaped *interior* rooms are allowed. Concave, incomplete, missing-height or tall
  exteriors remain unsupported; no bounding-rectangle fallback is used.
- `p_external = Cp * rho * Vlocal^2 / 2` uses true-north FROM wind, actual wall
  orientation and actual aperture-center height above the site ground plane.
  The EnergyPlus/ASHRAE power-law profile uses the selected terrain (open-country
  preset: alpha 0.14, delta 270 m; rough 0.22/370 m; city 0.33/460 m;
  ocean 0.10/210 m). The regional weather reference is **assumed open-country**,
  at its documented reference height, not inferred local exposure from a city.
- Outside-to-room forcing is `+p_external`; room-to-outside is `-p_external`.
  Internal forcing **0 Pa** is an explicit wind-only/no-fan/no-buoyancy assumption.
  Actual obstacles remain in geometry, but shelter/wakes, leakage, stack effects,
  shafts and single-sided/two-way exchange are not synthesized.

Sources, timestamp, model provenance, assumptions and unsupported conditions stay
in the scenario/evidence and Findings. A current sample is regional model weather,
not facade wind or measured indoor airspeed. Complete manual overrides survive.
Managed estimates rederive against current edited geometry on explicit Run.
Applied-version, Site, saved-weather, geometry, scenario, cancellation and
supersession guards reject stale retrieval/worker results. Display-floor changes
remain presentation-only. **Refresh weather inputs & run** explicitly replaces
the retained sample; it is not polled.

Primary references:
[EnergyPlus Cp](https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/airflownetwork-model.html),
[applicability](https://bigladdersoftware.com/epx/docs/25-1/input-output-reference/group-airflow-network.html#field-building-type),
[wind-height profile](https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/outside-surface-heat-balance.html#local-wind-speed-calculation),
[LBL generic orifice](https://simulationresearch.lbl.gov/modelica/releases/v12.0.0/help/Buildings_Airflow_Multizone.html#Buildings.Airflow.Multizone.Orifice).

Regression selectors: `node --test tests\planner-airflow-inputs.test.cjs
tests\planner-airflow-ui.test.cjs`; `npx tsx --tsconfig tsconfig.app.json --test
tests\platform-analysis-airflow.test.ts`; `.\.venv-platform\Scripts\python.exe -m
unittest discover -s tests -p test_platform_airflow_weather.py`. The disposable
native browser selector below verifies one-action retrieval and a nonzero
whole-house worker field, not just a zero-pressure success.

A blocked run keeps the actual room geometry visible, with a missing-input
summary immediately above the map and a shortcut to its input editor/complete
Findings. Gray rooms and an unavailable scale are not zero airflow or a computed
velocity heatmap. Required density guidance does not point native users to an
absent Python density card.

`node tests\native-whole-house-airflow-browser.cjs` checks the actual native
component/local worker in a disposable browser with mocked account routes.
Set `HOMEPLANNER_PLAYWRIGHT_MODULE` to an existing Playwright installation and
optionally `HOMEPLANNER_BROWSER_ORIGIN` to the local Vite server.

Airflow is an **optional study**: you do not need to supply any airflow inputs
to export a floor plan. If you do want an estimate, prepare the current geometry,
review the selected room/opening inputs, then explicitly run. Preparation and
navigation never calculate or change the project.

**Use whole house** selects all discovered rooms across registered floors and
their known adjacent openings in one action. It fills room volumes from the
existing net usable area × that floor’s supplied wall height. These are labelled
plan estimates, not measured clear volumes. No room-by-room entry is required.
Missing height is requested in Design only when absent; an empty usable region
does not become a bounding-box room.

Tracked estimates refresh on another **Use whole house** or explicit **Run**,
not navigation. Manual volume and opening-area overrides remain untouched.
Removing a room/link returns that scenario to manual selection. Imported
scenarios retain their supplied volumes; whole-house clones retain estimate
tracking. Physical edits still invalidate old results immediately.

**Use geometric opening areas (estimate)** optionally fills missing areas from
the current aperture size × modeled fraction, with an upper-bound source note.
It does not claim verified aerodynamic free area or overwrite supplied areas.
Whole-house selection includes open links and disables modeled-closed openings;
it never physically opens a door/window or invents unknown adjacency.

**Project wind reference** reads the latest valid normalized record already
saved in `project.environment.weather`, showing its speed, FROM direction,
timestamp and source. It makes no request and is not live site wind or a wind-rose
average. If no valid weather record is available, a saved explicit Environment
wind scenario is shown as hypothetical, without inventing a timestamp.
Location/weather alone cannot verify facade pressure coefficients or opening
losses. Native weather-assisted Run adds disclosed applicable model assumptions;
the reference action itself does not. Wind speed is never passed off as indoor airspeed.

Adjacent input help explains what each quantity means, why the model needs it,
and where to enter a supplied value/source. Clear room volume (m³) can use the
labelled plan estimate or a user-supplied override. Air density (kg/m³) is a documented scenario
constant. Opening free area (m²) describes the current aerodynamic opening, not
glass area; Cd is a dimensionless, applicable discharge coefficient, not a
material preset. Signed imposed pressure (Pa) is additional from → to forcing:
positive and negative signs matter, and explicit zero is not a missing input.
A wind rose supplies neither these pressure boundaries nor the other inputs.

1. **Prepare inventory** captures one detached DrawingScene and discovers all
   registered floors. The preview shows geometry and unknown results, no arrows.
   No rooms or links are automatically selected. Empty geometry directs the user
   to place rooms in Design and prepare again; it is not a ready numerical study.
2. **Scenario, rooms & opening inputs** opens after preparation; the always-visible
   **Review scenario inputs** shortcut opens it again. Supply density in kg/m³. Use
   **Add room** for each exact floor/room reference, and enter its clear volume
   in m³. Optional sources and notes describe assumptions without verifying them.
   Blank numbers are null/unknown, never zero.
3. Add a known physical opening. Both of its actual adjacent room zones must
   already be selected; outside is offered only for known exterior adjacency.
   Exact physical references are mapped through zone room references, never
   inferred from wall or identifier prefixes. New links are **disabled**.
4. Choose from/to orientation, explicitly enable the link, and supply operating
   free area (m²), coefficient `0 < Cd ≤ 1`, and signed forcing (Pa). Positive
   numerical flow means from → to; negative flow reverses the actual direction.
   Reversing endpoints does not silently negate the supplied forcing.
5. Review modeled operation and the read-only gross area / current fraction /
   aperture cap. Known compiled operation cannot be overridden by the scenario.
   Positive area on a closed modeled opening blocks rather than leaking.
6. Press **Run scenario**. Missing inputs return qualified blocking findings.
   The UI never repairs unknown physical values by guessing numbers.
   The exposed **Calculate a 2D potential-flow velocity estimate** option uses
   actual solved opening flows to calculate a bounded cell field. Its uniform
   model depth is declared clear volume / supplied usable area, not a measured
   clear height. New scenarios enable this option with 0.5 m numerical spacing;
   older imports without it remain network-only until explicitly enabled.

At most one zone per physical room and one link per physical opening are allowed,
including disabled links. Removing a room retains its links for explicit repair;
missing imported references are not silently rehosted or discarded. Invalid
native edits revert to the accepted draft and report the failure.

### Physical operation is a separate, explicit model edit

**Edit modeled operation — physical project change** shows a new fraction field
and **Apply operation to model…** with confirmation of old versus new state.
Only this confirmed action changes the project. It uses the existing bridge
`execute({type:'update-door', id, openFraction})` for compiled `hinged`/`sliding`
openings or `update-window` for windows, and only on the already active floor.
It does not fabricate an `adjust-opening` or `editAction` API.
The exact inventory reference is rechecked immediately before execution.

Other floors, passages or an unavailable command require the adjacent Design /
Layout navigation link. There is no hidden floor switch or assumed editable
passage. The model change applies across **all** scenarios, is undoable through
the existing project bridge, invalidates current numerical output, and does not
derive or silently resize aerodynamic free area. Review and run explicitly.
When modeled operation is unknown, a separate scenario fraction field is
available. A retained imported fraction cannot override a known model fraction.

### Manual cross-floor connections

**Add explicit manual connection** starts disabled with no guessed anchors.
Choose from/to zone endpoints (or explicit outside), operating fraction and
physical inputs. Each anchor needs its own registered floor plus all three
numeric site-local coordinates in metres. `z` is absolute site-local elevation,
not height above the selected floor. This records user intent only: it does not
establish a shaft, penetration, containment, internal route, buoyancy, or forcing
from elevation. The foundation diagnoses incomplete/incompatible anchors.

## Scenarios, cancellation and staleness

New, clone, rename, delete and selection operate only on session drafts, grouped
by exact project ID. There are at most 24 scenarios per project and 12 recent
explicit-run snapshots per project; an explicitly pinned baseline may retain an
older snapshot. Switching projects restores its scenarios and history, never
the other project's current numerical result. A page reload intentionally loses
session drafts; use explicit JSON export to keep them.

Run captures one immutable DrawingScene and normalized scenario, records their
actual canonical keys and a request generation, then calls
`HomePlannerAirflowRunner.createRunner(runtime).run({scene,scenario,
expectedPhysicalFingerprint})`. It never calls the synchronous foundation solver.
On publication it captures geometry again and compares actual project,
physical fingerprint, normalized draft key and generation before accepting the
complete returned snapshot. Same ID/revision content replacement and operation
changes are therefore detected. Supplied scene keys/revision alone are not proof.

Actual draft changes cancel and invalidate output; canonical no-op edits do not.
Physical input changes cancel and revoke current output. Floor navigation with
identical physical inputs only updates the display; it does not rerun or cancel
the network. Preparation, publication and export failures revoke unverifiable
output. Both runner and UI have bounded 120-second timeouts; cancellation and
timeout produce no fallback result. Out-of-order callbacks cannot publish.
**Clear result** cancels an outstanding run and returns to inventory-only
geometry without discarding the scenario, history or comparison pin. Old arrows
and numerical exports are revoked immediately. Run explicitly to recalculate.

Pin a historical run explicitly, clone/select another scenario, then run it.
`HomePlannerAirflow.compare` decides comparability: different projects, changed
physical inputs/operation, unbalanced results or changed selected room sets
refuse numerical deltas and show the reasons. Accepted deltas are current minus
baseline, matched by exact physical room references.

## Evidence and accessibility

Run/Cancel, compact status, scenario/floor selection and the plan precede long
forms, tables and provenance. Native keyboard disclosures collapse secondary
controls. Controls have 44px touch targets; wide tables scroll inside their own
named regions rather than forcing page overflow. SVG is rendered as an `<img>`
using a local Blob URL, never injected as interactive markup. Its `R`/`O` keys
resolve to complete names and exact references in accessible tables, including
unknown inventory values before solving.

Converged, blocked, nonconverged and numerical-error status remains explicit.
Unbalanced output is diagnostic, not a successful ventilation assessment.
Ordinary findings use room/floor names and actionable input names. Repeated
structured, source and preview copies are shown once per issue/location;
blocking issues say **Needed to run**. Missing supplied values say **Not supplied**,
while results distinguish **Not selected**, **Not run**, **Not calculated — inputs
needed**, and unavailable outputs. Known numerical zero remains zero. Native
input labels retain “blank = unknown” to describe the unchanged null contract;
blank controls display “Not supplied.”

All ordinary tables use room/opening and floor names, not JSON references.
Unnamed entities use a numbered room/opening label; unresolved references remain
explicitly unavailable, with their retained IDs only in Technical details.
Inline field help stays short; the full method and input cautions remain here.
Tables use named column headers and explicit units, with up to seven significant
digits for display only. Exact IDs, configuration keys, original diagnostic
codes, full reference objects, unrounded rows, captured inputs and solver state
are in the closed **Technical details** disclosure and unchanged JSON/CSV exports,
not serialized into ordinary table cells. Direct outside ACH excludes transfer inflow;
aperture-mean speed is not room or occupant airspeed.

The visible plan status separately explains **no inventory**, **no rooms**,
**not run**, **blocked inputs**, **another preview floor**, **zero net flow** and
**display unavailable**. A balanced zero-flow network has no arrows; this is not
a missing result or a prediction of single-sided exchange. Disabled/zero-area
links and a single-opening dead end must not be illustrated as moving room air.
The input/finding disclosures are exposed on a blocked run. The compact status
points to the findings rather than repeating each issue above them. All original
qualified findings remain available in Technical details.

Rendering errors live in `state.previewError`, independently of form validation;
a successful edit or preparation cannot accidentally erase them. Missing display
scripts, blocked Blob URLs and failed SVG image loads show viewport recovery
instructions while native inputs and tables remain usable. Prepare again to retry.
The plan does not require WebGL, and no 3D layer is enabled automatically.

**Reserved geometry is supported:** supplied `usableRegions` define host room
area and air cells, with lift/stair footprints excluded. The architectural plan
retains the actual service walls; no generic room-overlap conflict substitutes
for this supported case. A completely reserved room has no usable zone to solve.
The potential field refuses disconnected/unbalanced air regions, interior walls
absent from the supplied partition, or a port that cannot be mapped to its actual
usable boundary. Its network tables remain available; no connection is invented.

The primary 2D field has physical walls/openings, spectral speed cells, small
black computed vectors and a vertical numeric **Velocity [m s⁻¹]** scale.
The scale uses the actual computed maximum; no example-image values are copied.
Clear/edits remove both cells and vectors. Field assumptions and exact cell
values are included in evidence tables and exports, with 100-row pagination.

The expert disclosure supplements, rather than replaces, the room/link forms.
JSON replacement or append is atomic through `normalizeScenario`; malformed,
duplicate, unsupported or oversized inputs preserve the old draft. Input text
is bounded to 1,000,000 characters and foundation budgets still apply. Missing
versus null properties survive untouched import/export.

Downloads occur only on explicit clicks:

* Scenario JSON: complete session draft.
* Result JSON: entire immutable foundation snapshot, including physical inventory,
  normalized scenario, solverInput, original solver output, provenance and findings.
* CSV: unit-labeled room/link metrics, signed flows, findings, provenance and full
  captured scenario/inventory/solver input and original solver evidence. Unknowns
  remain blank; textual spreadsheet formulas are apostrophe-prefixed and CSV
  quoting escapes quotes/newlines. Signed numeric values remain numeric.
  Full input cells can exceed spreadsheet display limits: prefer JSON for
  machine round-trip or large inventories; nothing is silently truncated.
* SVG: the same current plan/field preview, not a physical-scale construction sheet.

Canonical fingerprints are equality encodings, **not cryptographic hashes**.
Their potentially long text is confined to a collapsed provenance disclosure and
local exports. Result download controls are invalidated with their snapshot;
Blob URLs are revoked after download, on invalidation and on disposal.
The Report link navigates only; it does not claim current Report package support.

## Controller API and focused validation

CommonJS: `require('./planner-airflow-ui.js')`. Browser:
`HomePlannerAirflowUI`. Exports are `createController(bridge,runtime)`,
`mount(document?)`, `numeric(value)`, `csvCell(value)`, `csv(result)`,
and `IMPORT_LIMIT`.

Controller methods: `getState`, `subscribe`, `sync`, `prepare`, `useWholeHouse`,
`useOpeningAreaEstimates`, `useProjectWeather`, async `run`,
`cancel`, `clearResult`, `dispose`, `setDraft(patch)`, `replaceDraft(value)`,
`selectScenario(id)`, `addScenario(label,clone=false)`, `renameScenario(label)`,
`deleteScenario(id,confirmed=false)`, `importScenario(text,append=false)`,
`addRoom(ref)`, `updateZone(id,patch)`, `removeZone(id)`,
`openingEndpoints(ref)`, `addOpening(ref)`, `addManual()`,
`updateLink(id,patch)`, `removeLink(id)`,
`setAnchor(id,'from'|'to','floorId'|'x'|'y'|'z',value)`,
`applyOperation(ref,fraction,confirmed=false)`, `pinBaseline(snapshotId)`,
`clearBaseline()`, and `exportData('scenario'|'json'|'csv'|'svg')`.
Mutating commands return null on validation failure and set `state.error`.
`exportData` returns `{blob,fileName}` without starting a download.

State includes project/floor metadata, scenario summaries/current draft,
inventory, current immutable result/preview, busy/error/previewError/message,
`displayStatus: {code,message}`,
history summaries, baselineId and comparison. Scenario selection IDs are
session-local handles, not necessarily imported scenario document IDs.

`preparedInputs` holds the session-only whole-house estimate records and their
physical fingerprint; `projectWeather` is read-only saved-weather context.
Neither changes the project schema or creates an authored geometry transaction.

The pure helper is `HomePlannerAirflowInputs` in browsers and
`require('./planner-airflow-inputs.js')` in CommonJS:
`build(inventory, drawingScene, project, draft, previousPreparedInputs?)` returns
`{scenario, projectId, physicalFingerprint, volumes, openingAreas, issues, weather}`.
`useOpeningAreas(prepared)` returns a detached candidate with missing areas filled
from explicit geometric proposals; `weather(project)` returns saved-wind context.
The controller validates the candidate with the unchanged `normalizeScenario`.
Volume provenance uses existing `zone.volumeSource`; area provenance uses
existing `link.notes`, so full scenario/result exports retain the assumptions.
This extends the older Environment template’s area × wall-height estimate to the
all-floor inventory without calling that separate active-floor expert workflow.

```powershell
node --test tests\planner-airflow-inputs.test.cjs tests\planner-airflow-ui.test.cjs tests\planner-airflow-runner.test.cjs
```

Tests exercise the real bridge/foundation/display with deterministic async runner
fixtures and a native-DOM harness. `tests\planner-studies-browser.cjs` additionally
authors a synthetic network through native forms in a fresh headless browser
context, executes actual workers and checks visible SVG loading, signed/reversed
arrows, zero flow, clear/rerun, stale operation changes, missing dependencies and
390 px layout. It never attaches to or changes the user's live browser project.
See [the Light workbench browser command](../daylight/light-workbench.md#parent-browser-integration-checklist)
for the external Playwright validation dependency, local-server and screenshot
options. The controlled analytical fixture is not a measured wind result.
