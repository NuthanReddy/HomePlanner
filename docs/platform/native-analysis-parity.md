# Native Analyze reuse parity

## Scope and sign-off

`src/platform/AnalysisTabs.tsx` retains **the existing environmental analysis
workbenches** and adds the focused read-only ergonomic activity review.
There is no iframe, hidden full application, alternate project or sample-plan
fallback. The supplied `PlannerApi` remains the authority for all
registered floors, shared Site and applied Environment inputs. The component
must remain mounted while the parent changes its `activeTab`; inactive hosts are
hidden. No worker, weather request, geolocation or GPU starts on navigation.

The incumbent tabs have working bounded native adapters. Ergonomics adds the
read-only current-project activity review described below. This is **not** a claim that
every service and account workflow has end-to-end parity. The explicit remaining
integration gaps below prevent an unconditional whole-product sign-off.

| Tab | Incumbent capability inventory and retained adapter | Evidence / intentional difference |
| --- | --- | --- |
| Light | `HomePlannerLightUI.mount`: whole-house sky map; all-floor inventory; floor/metric/interval/model-only/electrical display; named session scenarios, clone/delete/rename; history/pinned comparison; cancel/clear; config import and config/JSON/CSV/SVG exports | Native uses `wholeHouseOnly:true`: no custom room/workplane picker or custom-run form. The existing controller and classic custom-study APIs remain available, including interval/DST, optical/sky and explicit shared Materials/Solar copying. Browser check calculated six workplanes across two fixture floors and exported SVG. Physical blockers remain visible inline and open the reading guide; a fixture success is not evidence that a user's blocked saved house is repaired. |
| Airflow | `HomePlannerAirflowUI.mount`: mandatory whole-house inventory/volumes; one-action weather-assisted Run; current Site wind/density or complete saved-record density; sourced/reviewed Cp/terrain/Cd and geometric-area estimates; optional manual overrides; exact opening operation commands; manual connections/anchors; numerical field; display-floor/scenario/history/compare; scenario/JSON/CSV/SVG exports; cancel/clear | Original controller, dedicated local worker and field/display modules. Disposable browser calculated six rooms on two floors with nonzero weather-driven flow/field and unchanged authored geometry. Native API is owner/CSRF/pre/post applied-version guarded; no fetch on navigation. Actual operation, adjacency, missing heights and unsupported exteriors stay explicit. Regional wind and coefficient presets are not measured or calibrated facade conditions. |
| Pressure / CFD | `HomePlannerCFDUI.mount`: active-room selection; physical geometry findings; all numeric material/boundary/mesh/time/receiver inputs; source notes and acknowledgements; fully-open/closed commands; explicit saved-input conflict handling; Save inputs; availability; Prepare/download case; retained standalone Run/cancel/result controls | Native **preparation/package** now use the authenticated project API, with cookie/CSRF and saved-Design version guards. No service call on mount and no pressure-network fallback. Native engine jobs remain unavailable; standalone lifecycle/result support is retained. Real OpenFOAM execution is not verified. |
| Expert pressure (disclosure within Pressure / CFD) | Environment's older current-floor JSON network template, null-required inputs, sources/acknowledgement, save unevaluated draft, explicit solve, signed flow table/residual diagnostics | Narrow `HomePlannerReducedUI` presentation/controller extraction reuses `EnvironmentUI.buildAirflowTemplate`, `validatePressureInput`, `geometryKey`, `reducedResultMarkup` and the exact `BuildingPhysics.solveAirflow`. No hidden Environment workspace or copied physical equations. Original input/result schema and one-command transaction retained. |
| Thermal & energy | Environment's current-floor RC template; null capacities/temperatures/conductances/gains; explicit source notes/acknowledgement; save draft; run; modeled temperature/time table; residual/warnings; saved matching result restoration; analysis JSON evidence | Same bounded adapter uses incumbent `buildThermalTemplate`, `validateThermalInput`, `simulateThermal` and shared result markup. Actual numerical output includes the energy ledger in JSON. Desktop shows output beside the editor; mobile stacks them. Table displays first plus final 239 samples when bounded, with all samples retained in export. No EnergyPlus, annual energy, humidity/HVAC or calibrated indoor prediction is claimed. |
| Ergonomics | `ErgonomicsStudy`: explicit whole-house food, bath/clothes/bed, workstation/tool and dining/rest activity review; session-only endpoint mapping; all-floor access findings, exact-region map, canonical single/double-door operating-bound screen and shared electrical evidence | Uses immutable shared scenes and `HomePlannerRegions`, not an editable model. Point-route estimates exclude furniture/full reservations and cross walls only at actual ground-level apertures; concave regions and corner-only contact retain exact semantics. Unknown endpoints and unsupported cross-floor travel remain explicit. No universal score, body clearance or certification; see [method and lifecycle](../analysis/ergonomics.md). |

## Compact Analyze presentation

Native Analyze tabs retain their calculation/data owners. The presentation
uses a compact setup/results split, consistent field/action hierarchy and
explicit empty/prerequisite states, rather than interleaving forms, tables and
diagrams in one long column.

- **Solar:** Site sun paths and House sunlight & shading are separate scopes.
  Both stay mounted, preserving session drafts and results. The Site result
  defaults to its sky diagram; daily/annual elevation, daylight phases, pole
  shadows and reference tables switch views without a new request. Time
  scrubbing previews already-calculated samples. Atmosphere and method notes
  are disclosures; invalid folded inputs are opened by native form validation.
  House trends lead the detailed surface table; geometry/source prerequisites
  and errors remain visible.
- **Light / Airflow:** existing DOM nodes and controllers are grouped into
  setup/map surfaces, not cloned or reimplemented. Native whole-house Light
  occupies the full result width without an empty setup column. Airflow keeps
  mandatory all-room/all-floor scope (`wholeHouseOnly:true`) and required physical
  inputs, without a room-selection/setup step. Its display-floor selector is
  presentation-only and does not navigate Design or rerun analysis.
  Native Run fills missing weather/density/area/coefficient inputs together under
  disclosed assumptions; it no longer requires manual entry of every such value.
- **Weather & wind within Airflow / Materials / Costs / Utilization:** compact input and
  result regions retain nullable values, units, review/apply actions and
  source-owned results. The wind rose is not a ventilation prediction.
  Wind offers explicit Open-Meteo ERA5 historical-year retrieval for the applied
  Site into its existing session weather draft, retaining EPW/JSON import.
  Retrieval never starts on navigation or invents local sheltering/window inputs.
  Assembly descriptors are not indoor temperatures; cost/regulatory scenarios
  do not establish current fees or legal approval.
- **Pressure / CFD / Thermal & energy:** grouped physical input fields and
  input-before-result reading order retain service availability, required
  source notes/acknowledgements and hypothetical-method labels. Native CFD
  jobs remain unsupported; no successful runtime result is invented.
- Site workspace Undo/Redo/Reload appear below the tabs only in Site-backed
  studies; Design Save remains a labelled icon in the sticky project header.
  Revision, drafts and conflicts retain their
  existing state guards and separate ownership. Analyze's
  redundant visible workspace heading is removed, retaining its focusable
  accessible heading. At phone widths the navigation rails scroll horizontally
  without wrapping into multiple rows. Input/result columns stack; readable
  charts and tables scroll inside labelled keyboard-focusable regions, not the
  whole page. There are no nested capped vertical table scrollbars.

`tests/platform-analysis-layout-browser.cjs` observes the actual native
tabs at 1366 px and 390 px in a disposable context. Account routes are mocked;
Solar transport uses real local Python pvlib output. It covers hidden-input
validation, scope/view draft and result retention, no automatic worker/study
requests, page width and unchanged authored project JSON.
`tests/platform-analysis-browser.cjs` separately exercises actual retained
Light/Airflow workers, exports, reduced-model Undo/Redo, remount and unavailable
CFD status. Optional `HOMEPLANNER_SCREENSHOT_DIR` stores inspection screenshots
outside the repository. These checks do not contact live accounts or repair an
unobserved saved-project blocking condition.

## Shared inputs, drafts and persistence

- Project Site is reused by Light's explicit **Use project site** action; physical
  scene geometry is already shared. Analysis does not autosynchronize account
  coordinates or resize imported geometry.
- The parent owns the explicit saved-Materials/imported-weather bridge. Applied
  `project.environment.weather`, `materials` and `glazing` are available directly:
  Airflow reads the saved wind reference; Light can copy VLT/source; reduced-model
  tabs expose current Site, weather coverage/first interval and construction data
  read-only. There is no duplicate weather/Material entry form here.
- Weather availability alone does not establish verified pressure boundaries, zone capacity,
  gains or interval-start thermal forcing. Material areal heat capacity is not
  automatically an effective room RC capacity. These genuinely missing inputs
  remain required, not silently inferred.
  Airflow's explicit native Run may use sourced low-rise-rectangular wind-pressure
  and generic-orifice assumptions; unsupported applicability remains a visible
  prerequisite, not guessed numerical success.
- Reduced-model drafts are registered in `HomePlannerDrafts` and owned by
  project/floor. Concurrent saved changes block submission until the user keeps
  the draft for review or reloads saved input. Geometry changes revoke evidence
  and acknowledgement. Failed validation leaves the prior saved pair untouched.
- Template preparation retains the incumbent explicit one-command authored
  template behavior. Save/Evaluate commits only its own scenario and merges other
  Environment results. Undo/Redo restores matching evidence without rerunning.
- Light/Airflow named scenarios and histories remain session-only, as before.
  Export their config/scenario explicitly. Reduced-model/CFD committed inputs and
  reduced results are included in Design JSON and the parent's Design Save flow;
  this component does not independently claim a successful durable save.
- Reduced analysis exports use the explicit
  `homeplanner.reduced-analysis` envelope, retaining all scenes, shared environment,
  current-result status and an explicitly identified unapplied raw draft. This is
  a **tab-scoped download**, not a replacement for the incumbent all-Environment
  Report export. A stale saved output remains in source environment with
  `currentResult:null`/`resultCurrent:false`; it is not exported as current success.

## Lifecycle and integration contract

```tsx
<AnalysisTabs
  planner={designPlanner}
  activeTab={workspace === 'Analyze' ? study : ''}
  cfdContext={{
    projectId: accountProject.id,
    designVersion: savedDesignState.version,
    blocked: savedDesignState.blocked,
    csrf: accountSession.csrf_token
  }}
  onNavigate={() => navigateToDesign()}
  solarSource={appliedRecord ? {
    record: appliedRecord, result: currentSolarResult, blocked: appliedBlocked
  } : null}
/>
```

Exact `AnalysisTabs` values: `Light`, `Airflow`, `Pressure / CFD`,
`Thermal & energy`, `Ergonomics`. Solar, Materials, Costs and Utilization retain
their separate native owners. Historical Weather & wind is a disclosure within
Airflow, not an additional visible tab.
The optional navigation callback receives `design/layout`; wire it to native
Design navigation rather than the classic hash/router.

### Native Solar selection wiring (parent-owned files)

`analysis-solar.ts` exports `AnalysisSolarSource` and `nativeSolarSelection`.
The parent should expose SolarStudy's already-derived `current` response rather
than reconstructing a result from its editable draft:

1. Add optional `onCurrentResultChange?: (result: SolarResult | null) => void` to
   `SolarStudy`. Immediately after deriving `current`, publish it in an effect
   keyed by `[current, onCurrentResultChange]`; clean up by publishing null. This
   means clear, pending calculation, rejected input, changed draft, changed
   workspace version/project, blocked source, and unmount withdraw the source.
2. Forward that callback unchanged through `NativeWorkspace` to a stable
   `setCurrentSolarResult` in `PlatformApp`.
3. Pass `solarSource` as above using the existing applied record/blocked state.
   Clear parent result when switching account project even before new record load.
   Do not pass an old result merely because its civil date matches.

The explicit Light copy action reads the **latest** source ref, without
remounting any workbench or replacing other scenario inputs. It checks account
project/version, result coordinates and exact shared Design Site. Mismatched
imported geometry/Site is not silently rewritten. It then verifies the selected
UTC instant independently with `HomeSun.resolveLocal`, including earlier/later
and skipped-clock rejection. It copies date, start clock, occurrence and Site
provenance only, clearing previously prepared samples/period and old end time.
The user supplies an end time and explicitly prepares/runs the Light study.
The original spacing, optics, room selection, context and other scenarios remain
untouched. Native pvlib directions, atmosphere, pole cutoff and sampling defaults
are **not** repurposed as Light physical/numerical inputs.

The three incumbent `mount` functions accept an optional third `planner`
argument; their original defaults remain compatible. Light has an optional fourth
options object for native navigation and Sun Path copy availability. CFD accepts
an optional fourth `{transport}` object, which also supplies account/version
freshness and the preparation-only availability label. A
`data-homeplanner-manual` script attribute suppresses their startup auto-mount and
Environment's full-workspace auto-mount. All runner calls receive the original
Window, not an object inheriting from Window. CFD disposal now removes its own
delegated listeners, pagehide listener, URLs and host controller so remounts do
not return disposed controllers or duplicate Save commands.

The parent must serve/copy these same-origin **classic** assets in addition to the
Design model/projection/regions/drafts and existing SunCalc/HomeSun/physics assets:

```text
environment-data.js
environment-ui.js
environment-ui.css
planner-light.js
planner-light-runner.js
planner-light-worker.js
planner-light-display.js
planner-light-ui.js
planner-light-ui.css
planner-airflow-field.js
planner-airflow.js
planner-airflow-runner.js
planner-airflow-worker.js
planner-airflow-display.js
planner-airflow-inputs.js
planner-airflow-ui.js
planner-airflow-ui.css
planner-cfd.js
planner-cfd-ui.js
planner-cfd-ui.css
planner-reduced-ui.js
```

Workers import their local foundation/model dependencies from the same directory.
An HTML fallback is not a successful JavaScript asset. Production copy/worker
transport must be checked after parent integration, not inferred from a Vite
TypeScript build.

## Verified evidence

Commands:

```powershell
node --test tests\planner-reduced-ui.test.cjs tests\environment-ui-state.test.cjs tests\planner-light-ui.test.cjs tests\planner-airflow-ui.test.cjs tests\planner-cfd-ui.test.cjs
npx tsc -b --pretty false
npx tsx --tsconfig tsconfig.app.json --test tests\platform-analysis-solar.test.ts
node tests\platform-analysis-browser.cjs
```

The standalone browser check accepts `HOMEPLANNER_PLAYWRIGHT_MODULE`,
`HOMEPLANNER_BROWSER_CHANNEL` (default installed Edge), and
`HOMEPLANNER_PLATFORM_URL` (default local Vite 5173). It opens and closes a fresh
context and synthetic current-project bridge; no account requests, browser
storage import or live project mutation is used.

Scoped controller regression outcome: **100 tests passed**; TypeScript build
typecheck passed.

The browser check was executed through the available Playwright connector against
the actual React component, original workers and classic source modules:

- Six Light workplanes and six Airflow rooms across two registered fixture floors.
- Real local worker result/map and SVG/CSV export availability.
- No worker or `/api/` request on mounting/navigation; one explicitly clicked,
  synthetic unavailable-CFD-runtime response. No fake CFD output.
- Thermal JSON input, explicit evaluation, result export request, Undo/Redo and
  retained unapplied draft when navigating away/back.
- CFD Save as one shared command; disposed/remounted controller handles one Save.
- All four tabs fit a 390 px viewport (375 px document content), with no page
  errors; numerical views are also exercised at 1280 px.
- Clear revokes Light evidence. Unit regressions cover same-revision physical
  invalidation, stale workers, missing dependencies, output scope, known zeros,
  nullable inputs, multi-floor ownership and concurrent draft conflicts.

The first browser verification temporarily routed classic assets to exact local
source. After parent integration the full browser suite **passed without asset
routes on fresh Vite 5175**, including real local workers. The expanded browser
suite additionally verified native Solar copying and rejection after its source
was cleared, without starting a worker/request. Its computed-selection envelope
is explicitly synthetic; the browser test does not pretend to execute pvlib.
Three focused Solar bridge tests cover source ownership/version, matching Site,
no project mutation, retained inputs, repeated DST UTC matching and skipped times.
No numerical conservation, browser or equation test establishes CFD, lux or
whole-building energy validation.

## Explicit remaining gaps / blockers

1. **CFD runtime/jobs:** native authenticated case preparation/package is
   connected as specified below. Native runtime probing, durable account-owned
   jobs, polling/results and cancellation remain unimplemented. The standalone
   local `/api/cfd/*` workflow remains separate. Preparation is never reported
   as a successful solver run.
2. **Native Solar callback wiring is integrated:** `NativeWorkspace` publishes
   the current computed response through `PlatformApp` into `solarSource`.
   Missing/stale selections still leave Light drafts intact; the earlier wiring
   recipe above describes the implemented ownership boundary, not pending work.
3. **Native 3D overlay consumer is integrated:** migrated Design uses the same
   `homeplanner:light-result` consumer, with explicit layer opt-in. No GPU starts
   in this analysis host, and a missing/stale result is not a visible valid mesh.
4. **Account persistence / shared-source application / packaged assets are
   integrated:** the parent supplies explicit Design Save, shared commands and
   classic asset delivery. This does not add automatic saves or make this adapter
   an independent source-sync authority. See the
   [platform storage contract](python-react-platform.md).
5. **External engine migration:** Light/airflow/RC remain plainly labeled local
   JavaScript reuse adapters. No actual Python Radiance/EnergyPlus replacement was
   supplied, and working incumbent capabilities were not replaced by placeholders.

## Authenticated CFD case preparation (8 October 2026)

The native panel no longer sends standalone `/api/cfd/*` requests into a Vite
HTML fallback. `src/platform/cfd-api.ts` is an explicit transport, supplied by
`AnalysisTabs` and the account parent, using the existing `/api/v1` proxy.
It does not alter global fetch, weaken the standalone loopback guard or
instantiate a second project. `backend/api.py` and `backend/cfd.py` reuse the
real `CfdService.prepare/package` compiler with execution explicitly disabled,
even if the separate legacy `HOMEPLANNER_CFD_ENABLED` variable is set.

| Native route beneath `/api/v1/projects/{accountId}/cfd` | Incumbent service method |
| --- | --- |
| `GET /capabilities` | Cheap `capabilities()`; native execution is unavailable, no runtime process/probe |
| `POST /prepare` | `prepare(case)` -> `{status:"prepared",manifest,native_context}` |
| `POST /package` | `package(case)` -> `application/zip`, with separate account context |

There are **no** native `/runtime`, `/jobs`, poll, result or cancellation routes.
**Check CFD availability** reads the capabilities route rather than running a
local-runtime probe. Run stays disabled; an unavailable engine does not prevent
preparation or create a numerical field.

Mutations require the existing session, `X-CSRF-Token`, JSON media type, allowed
origin and `owned_project` check. CFD also rejects explicit cross-site fetches,
including capability reads. The wrapper is:

```json
{
  "expected_design_version": 0,
  "scope": "design-working-copy",
  "case": {"version": 1, "profile": "single-room-cht-v1", "...": "the full captured case"}
}
```

The full captured case keeps its **262,144-byte** limit. Only these two mutation
routes allow a separate 1,024-byte wrapper allowance; the ordinary 16,384-byte
API limit and other endpoint-specific budgets are unchanged. The strict JSON
reader rejects duplicate keys, nonfinite values, invalid encoding and excessive
nesting before compilation.

The saved Design version is checked before and after compilation/package
generation using a fresh read transaction. Account authorization is rechecked
before returning the artifact. A concurrent save or revoked session rejects
the response without altering either saved Design or the browser working copy.
Version zero explicitly means no saved Design record; preparation still accepts
the user's current working copy with its own stable imported ID.

`native_context` is exactly `{version:1,project_id,design_version,
scope:"design-working-copy"}`. Its account UUID is deliberately separate from
`manifest.source.projectId`. The original manifest, source fingerprint,
server case hash and `request.json` are not rewritten. ZIP packages add
`native-context.json`; matching project/version/scope/case-hash headers are
checked against the prior preparation before a browser download is offered.
This binding identifies the signed-in project and saved baseline, **not**
server validation that the working copy equals the stored Design.

`DesignStorage` publishes its loaded version and busy/conflict status to the
native parent. Changes invalidate prepared evidence without remounting study
controllers or losing input drafts. Generation guards also reject older
out-of-order preparation responses and late replies after account/version
changes. Preparing does not save anything: **Save inputs** commits to the
shared Design working copy; **Save Design** persists it separately.

One lazy application-lifetime preparation service retains its two-slot bounded
compiler budget; shutdown is called at lifespan exit. Preparation/package do
not create a case workspace, worker, OpenFOAM process or engine installation.
No engine/runtime limits or simulation method were relaxed.

Regression commands:

```powershell
.\.venv-platform\Scripts\python.exe -B -m unittest discover -s tests -p test_platform_cfd.py
npm exec -- tsx --tsconfig tsconfig.app.json --test tests\platform-cfd.test.ts
node --test tests\planner-cfd-ui.test.cjs
node tests\platform-cfd-browser.cjs
```

The browser workflow requires an explicitly disposable `platform_browser_server.py`
fixture, with `HOMEPLANNER_PLATFORM_URL`/`HOMEPLANNER_FIXTURE_API` selecting its
Vite/API ports. It signs in to a synthetic account, imports a synthetic Design,
uses the real compiler and ZIP, checks Save/version conflicts, and closes its
fresh browser context. It never calls a real engine or the user's project database.

Before later job integration, durably map `(account owner, account project,
job UUID)` to the server-owned case and enforce that mapping on poll, result and
cancel. Preserve resource limits, shutdown/restart behavior and explicit runtime
opt-in. Neither a local UUID nor a native prepared ZIP establishes job ownership,
successful engine execution or numerical verification.
