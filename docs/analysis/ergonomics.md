# Whole-house ergonomic activity review

Native **Analyze → Ergonomics** reviews the current authored Design on an
explicit **Run ergonomic analysis** action. Navigation does not run a solver,
request weather, fetch an account service or save a project. The analysis
never moves or creates rooms, equipment, furniture, doors or electrical points.

## Supported activities and evidence

The all-floor default reviews food storage/fridge → wash/clean → prepare →
cook → dine, bath → clothes storage → bed, work → tool access → work, and
dining → rest. Each actual bed/workstation receives its own review. A unique
clothes/tool object in that endpoint's room is preferred; this is co-location,
not proof of a functional approach. Other ambiguous roles remain unresolved.

Identifiable actual furniture/fixture types and labels supply automatic
endpoints. Refrigerators, sinks, counters, cooking appliances, dining tables,
showers, wardrobes, beds, workstations and explicitly identified tool storage
are examples. A generic room label does not create an appliance or fixture.
Bath uses an actual bathing fixture when uniquely identified, otherwise
explicitly labelled bathroom-level access, not an invented bath location.
A counter alone establishes preparation, not a sink, fridge or hob.

**Resolve activity endpoints** optionally associates an activity with an
existing physical object. These review mappings are session-only and do not
change the saved document. Deleted references remain unknown; there is no
nearest-object remapping. Cross-floor mappings are retained but report
unsupported vertical circulation. Missing and ambiguous roles are unknown,
not failures against a score.

Electrical's read-only `HomePlannerElectrical.activityEndpoints` projection
supplies equipment/port evidence and explicitly authored device activity
annotations attached to existing furniture. Unlocated inventory needs and port
positions never become furniture/use footprints. Power/data/control, unresolved
references, access/reach prerequisites and electrical-owned findings remain
visible in the evidence disclosure. These findings are not wiring, mounting,
load, electrical safety or accessibility certification.
Explicit Run loads the bounded local Electrical projection module if it was
not already opened; it never mounts the Electrical authoring workbench.
Missing local assets or projection failures are reported rather than silently
omitting saved device evidence. Input changes during loading reject that run.

## Geometric method

`analysis-ergonomics.ts` captures all immutable `PlannerApi.getScenes()` floors,
including inactive floors. `room.usableRegions` is authoritative; explicit
empty regions remain empty. `HomePlannerRegions` performs union/subtraction.
Full service reservation footprints and all furniture footprints are obstacles.
Actual wall strips remain barriers except for valid ground-level door/passage
apertures. Windows and raised openings do not connect floor circulation.

An exact orthogonal coordinate arrangement partitions remaining floor space.
Only edge-adjacent free cells connect; corner-only contact is not travel.
Machine-resolution duplicate coordinates are merged to avoid floating-point
seams in shared compiler output. A weighted shortest-path search on this
arrangement joins cell centres adjacent to endpoint footprints. It does not
draw wall-crossing Euclidean routes or use concave-room bounding boxes as floor.
Retained endpoint footprints outside their exact usable host are unsupported.

Displayed metres and turns describe this rectilinear **point-route estimate**,
not a globally shortest walking path or measured functional position.
Doors are assumed operable, separately from ventilation open fraction.
Canonical `HomePlannerModel.doorGeometry` supplies single/double hinged leaf
geometry. Overlap/intersection with conservative 90-degree operating bounds
is reported for review, not an exact swept-volume clash or verified clearance.
Sliding doors do not receive hinged sweep bounds.

No body width, turning-space target, cabinet travel, chair-use envelope,
measured clear aperture, headroom, level/slope, stair/lift connectivity or
universal ergonomic threshold is inferred. Stair/lift reservation boxes are
not traversable vertical connections. Physical scene errors and floors over
40,000 arrangement cells report unsupported estimates, never success-shaped
fallback paths. No aggregate ergonomic/accessibility/medical/code score exists.

## Snapshot lifecycle and presentation

The review key retains project identity, all relevant floor geometry,
openings, electrical evidence and explicit mappings as opaque JSON text.
Revision is displayed as provenance, not used alone to establish freshness.
Geometry/mapping changes hide old paths and distances and label the retained
finding table stale. Pending runs check their captured inputs before and
after calculation; replaced/unmounted jobs cannot attach results.
Presentation-only floor selection does not invalidate an all-floor review.
Undo restoring the exact inputs can restore matching retained evidence without
running again.

The compact setup/results layout includes an all-floor findings table,
presentation-only map-floor selector, exact-region map, operating-envelope
and electrical evidence disclosures. Mobile stacks the surfaces; tables
scroll within labelled keyboard-focusable regions. All mapping/run controls
use native keyboard-accessible controls with no drag-only operation.

## Evidence

- `npx tsx --tsconfig tsconfig.app.json --test tests\platform-ergonomics.test.ts`
  covers immutable multi-floor authored snapshots, unknown/ambiguous/deleted
  roles, complete food/work sequences, walls versus actual apertures, windows
  and raised openings, L/T regions, corner-only contact, reservations,
  furniture blockage, empty usable regions, invalid endpoints, cross-floor
  limits, double-leaf operating bounds and electrical-owned annotations.
- `node tests\platform-ergonomics-browser.cjs` uses Edge/Playwright, a fresh
  disposable context and mocked account APIs. It constructs a real editable
  Room Planner fixture with duplicated floors and explicit electrical intents,
  then observes native navigation, explicit Run, unknown results, actual
  shared electrical evidence, map-floor selection, session-mapping retention,
  geometric staleness/Undo, narrow-screen overflow and keyboard focus.
  It does not use or clear a live browser profile, account or saved project.
  Set `HOMEPLANNER_BROWSER_ORIGIN` for an isolated Vite server and
  `HOMEPLANNER_PLAYWRIGHT_MODULE` if Playwright is installed outside the repo.
- Production validation uses the existing `npm run build`; this feature adds
  no dependency or application installation requirement.
