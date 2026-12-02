# Building physics: reduced numerical scenarios

`building-physics.js` exposes its numerical entry points through
`window.BuildingPhysics` and CommonJS. It needs no framework, DOM, network,
astronomy implementation, dependencies, account or solver service. Inputs are
not mutated. Numerical results contain ordinary JSON-compatible objects, arrays,
finite numbers, strings, booleans and nulls. The additive `createSunlightStudy`
factory returns a frozen object with accumulator methods; its `getResult()`
returns an independent, plain JSON snapshot.

The additive `createReceiverKernel` factory shares the optical intersections
with room workplane studies; its contract is below. Existing `shadowAt`,
`surfaceExposure`, whole-house sunlight and airflow behavior is unchanged.

**These are uncalibrated numerical scenarios, not actual-site indoor-temperature
predictions, CFD, daylight lux, structural analysis, HVAC sizing, moisture
analysis, comfort certification or code compliance.** Numerical conservation
and equation-based tests are not empirical calibration or external-solver
validation.

## Input and error conventions

- Use metres, seconds, pascals, W, J, Celsius and the explicit compound SI units
  in the property names. Numeric strings, `null`, `NaN`, infinities and missing
  required properties are rejected, not coerced to zero.
- Thickness, conductivity, density, specific heat, zone volume and heat capacity
  must be positive. Conductances, film resistances, radiation and free opening
  area may be zero. A zero-area airflow link is explicitly closed.
- IDs must be nonempty strings and unique within their namespace. Unknown
  linked nodes/hosts and thermal/airflow self-links are rejected.
- Unsupported numerical-input fields are rejected rather than silently
  interpreting, for example, a two-way opening as a one-way link. Scene metadata
  outside the geometry contract is not a new physical model.
- Errors are `TypeError`/`RangeError` with field/context messages. Derived
  overflow, underflow of required positive coefficients, and unresolved thermal
  matrix conditioning fail explicitly; there is no broad catch-and-default.
- UI callers must display errors and warnings, obtain acknowledgement of their
  complete scenario inputs, and retain their own source/condition/operation
  provenance. No material selection is silently mapped to a room temperature.

## `assemblyProperties(layers, films?)`

Each layer requires:

```js
{
  thicknessM: 0.2,
  conductivityW_MK: 0.4,
  densityKgM3: 1000,
  specificHeatJ_KgK: 900,
  label: "Hypothetical homogeneous layer", // optional
  source: "Explicit analytical fixture"   // optional
}
```

These numbers are a test example, **not a recommended construction**.
Optional `films` is `{inside, outside}` in m² K/W. Both entries must be supplied
when the object is present. Omission explicitly assumes `0.13` inside and `0.04`
outside, with a warning and a returned copy under `films`; these are not
universal coefficients for every direction or boundary condition.

```text
R = Rinside + Σ(d/k) + Routside               [m² K/W]
U = 1/R                                     [W/(m² K)]
Careal = Σ(rho * c * d)                      [J/(m² K)]
```

Returns `resistanceM2K_W`, `uValueW_M2K`,
`arealHeatCapacityJ_M2K`, `films` and `warnings`. For the example layer and
default films, R = 0.67, U = 1/0.67 and Careal = 180000.

Unknown density/specific heat causes an error even if resistance could otherwise
be evaluated. There is no guessed universal Cp, material-by-name lookup, or
implicit kJ-to-J conversion. Only homogeneous, one-dimensional layer conduction
is included. Cavity resistance models, bridges, contact/mortar effects, moisture,
whole-window U/SHGC and dynamic layer-order/time-lag effects are not calculated.
This capacity descriptor is **not automatically the effective zone capacity**.

## `shadowAt(scene, sunENU, options?)`

### Coordinates and supported scene geometry

Provide the contract's **unit vector toward the sun**, `{east,north,up}`, from
the existing SunCalc/HomeSun adapter. Norm is checked within `1e-6`; only its
roundoff is normalized. Angles, degrees, downward light-travel vectors or Three.js
coordinates are not accepted as substitutes. No solar ephemeris is implemented.

All geometry and returned polygon points stay in building-local coordinates:
x right, y rear, z up. `headingDeg` is the road/front true-north-clockwise bearing.
The contract's position transformation is:

```text
dx = local.x - floor.w/2
dy = local.y - floor.h/2
east  = dx*cos(heading) - dy*sin(heading)
north = -(dx*sin(heading) + dy*cos(heading))
```

Ray direction uses its inverse exactly once; vectors have no centre translation:

```text
localSun.x = east*cos(heading) - north*sin(heading)
localSun.y = -(east*sin(heading) + north*cos(heading))
localSun.z = up
```

The module supports:

- A bounded rectangular `scene.floor` ground receiver, and an opaque, flat roof
  over `scene.building`. Its underside is at
  `scene.floorElevationM + scene.wallHeightM`. When additive
  `scene.roofThicknessM` is supplied as a finite nonnegative number, the roof
  receiver is on the top at `underside + roofThicknessM`; a positive thickness
  produces a solid rectangular slab for ray intersections and projection of
  both underside/top vertices. Missing thickness explicitly assumes a
  zero-thickness plane with a warning; an explicit zero also requests a plane.
  Roof-edge/underside areas are not separate irradiance receivers. No thickness,
  thermal assembly properties, parapets or other storeys are inferred.
- Straight **vertical** walls with positive length, thickness and height, and
  explicit `baseM`, `removed` and `exterior`. Walls may have any planar direction.
  Masonry is partitioned into 3D rectangular prisms around openings. Rays
  intersect actual finite thickness, so sill/lintel/jamb reveals can cast shade.
- Canonical `scene.openings` joined by `wallId`, with kind `hinged`, `sliding`,
  `window` or `passage`; `offsetM`, `widthM`, `sillM`, `heightM` and
  `openFraction` are required. Apertures must fit the host wall; a `1e-9` m
  boundary tolerance accommodates floating-point edge roundoff. Overlapping
  apertures on the same host are ambiguous and rejected.
- `wall.solidSegments` is the model's **2D width-only** summary. It is not
  interpreted as missing full-height masonry: the canonical openings provide
  the actual sill/lintel geometry. `removed` suppresses masonry, not a separately
  declared opaque door leaf in a full-wall opening.
- Rectangular building/tree obstacle prisms with local `x,y,w,h,heightM,baseM`
  and **explicit** `transmittance` from 0 to 1.
- Flat, above-ground scenarios only: building floor, wall and obstacle bases
  must not be below the declared ground plane. Sloping roofs, terrain,
  subsurface effects and arbitrary mesh objects are unsupported.

Exterior wall orientation points away from its single adjacent room's centre
when available, otherwise away from the rectangular building centre. An
ambiguous coplanar centre is rejected. The fallback is not a courtyard/enclosure
inference algorithm: such scenes require valid physical adjacency.

### Receivers, opacity and samples

Receiver IDs/types:

| Receiver | ID | Type |
|---|---|---|
| Exterior masonry face | wall ID | `wall` |
| Exterior aperture plane | opening ID | `window` or `opening` |
| Interior wall/aperture faces | ID + `:side-a` / `:side-b` | same corresponding type |
| Main roof | floor ID + `:roof`, or `roof` without floor ID | `roof` |
| Outdoor plot ground | floor ID + `:ground`, or `ground` | `ground` |
| External building faces | obstacle ID + `:roof`, `:west`, `:east`, `:front`, `:rear` | `obstacle-roof` / `obstacle-wall` |
| Rectangular tree envelope faces | same obstacle face suffixes | `canopy` |

Obstacle face names are **local**, not geographic. Ground area excludes the main
building footprint and ground-touching building obstacle footprints; overlapping
exclusions are counted once. Elevated blockers can shade ground below them.
Zero-area material/ground receivers are omitted.

Each receiver consists of rectangular patches. Each patch has an area-weighted
midpoint grid; its row/column counts scale with its size relative to that
receiver's full spans. More samples refine the geometric estimate, but thin
features/off-grid shadow edges can alias. There is no claimed universal
fraction-error bound. Repeat with a finer grid for a scenario convergence check.
Rays use a `1e-7` m intersection tolerance and a `4e-7` m outward receiver bias;
this is building-scale geometry, not submicron modelling.

`sunlitFraction` is in [0,1] and means **effective direct-beam transmission**
averaged over the receiver area, including its facing direction. It is not always
the binary fraction seeing an unobstructed solar disk:

- Opaque objects have zero transmission. Multiple overlapping opaque shadows
  cannot subtract the same receiver area twice.
- Each intersected tree/prism applies its supplied angle-independent
  transmittance once; distinct overlapping objects multiply their transmissions.
  This is a rectangular-canopy scenario, not foliage-area or evapotranspiration
  modelling.
- A window's transmission through its aperture is
  `openFraction + (1-openFraction)*windowTransmittance`. Default closed glazing
  is **explicitly assumed ideal clear, 1**, for geometry only. This is not a
  measured optical property, VLT, SHGC or permission to infer airflow.
- For hinged/sliding doors and passages, optical aperture transmission is
  `openFraction`: the remaining area is assumed opaque. Fractional opening is
  spatially averaged over the aperture, not a reconstructed hinged leaf/sash.
  A displayed swing/hinge angle is not the operating state.
- Transmission applies once per aperture ID, including rays on shared boundaries
  of its sill/lintel tessellation; partitioning does not invent extra panes.
- An exterior window/door receiver reports irradiance incident **before**
  crossing its glazing/leaf. Changing its transmission changes receivers behind
  it, not the irradiance arriving at its outward face.
- Tree receiver area is rectangular-envelope area, not actual leaf area.

Return value:

```js
{
  receivers: [{ id, type, areaM2, sunlitFraction }],
  groundPolygons: [{ obstacleId, points: [{x, y}], transmittance }],
  directSunStatus: "daylight", // or statuses below
  sampling: {method: "area-weighted midpoint rays", samplesPerAxis: 16},
  warnings: [...]
}
```

### Projection bounds and options

Ground polygons are convex projected supports of individual rectangular
casters, not a union and not an energy estimator. Wall pieces can return several
polygons with the same wall ID. For a point at elevation z:

```text
xGround = x - (z-groundElevationM) * localSun.x/localSun.z
yGround = y - (z-groundElevationM) * localSun.y/localSun.z
```

For an upright block touching ground, projection includes both base and top
vertices, producing the footprint plus its shadow. An elevated block's bottom is
also projected, not incorrectly dropped vertically onto the ground.
At height 3 m and elevations 30°, 45°, 60°, the added horizontal extents are
approximately 5.196, 3, 1.732 m.

| `options` field | Default | Allowed/support meaning |
|---|---:|---|
| `samplesPerAxis` | 16 | Integer 1–128; refinement of each receiver's patch grid |
| `groundElevationM` | 0 | Finite elevation of the flat ground plane |
| `minSunAltitudeDeg` | 1 | Greater than 0, less than 90 |
| `maxShadowDistanceM` | 1000 | Positive maximum **horizontal projection displacement** |
| `windowTransmittance` | 1 | Explicit closed-window geometric beam transmission, [0,1] |

- `up <= 0`: status `below-horizon`, fractions zero, polygons empty.
- Positive altitude at/below the cutoff: `near-horizon-suppressed`, fractions
  zero and polygons empty with an explicit warning. Zero here is a numerical
  cutoff, **not a resolved low-sun estimate**.
- Above the cutoff, a caster polygon exceeding the distance bound is omitted
  with a named warning, never replaced by a tiny/clipped fake shadow. Receiver
  rays still use the real supplied geometry. The bound is displacement, not an
  arbitrary constraint on local map coordinates.

Do not sum polygon areas or repeatedly alpha-paint overlapping pieces to infer
energy. Use the independently sampled receiver fractions. No GPU/screenshot
shadow maps enter the calculation.

## `createSunlightStudy(scenes, options)`

Incrementally integrate **potential direct sunlight on the planned house's
exposed roofs/terraces and opaque exterior wall faces**, accounting for the
supplied floor scenes, existing obstacles and all four neighbouring sides.
This is geometric potential, optionally area/transmission-weighted, **not
observed sunshine, weather-adjusted duration, PV production, daylight lux or
indoor illumination**.

This additive API shares the geometry, ENU rotation, aperture-transmission and
ray-intersection helpers with `shadowAt`. Geometry and area-weighted sample
points are compiled **once**, when the study is created, not for each interval.
The existing `shadowAt` and `surfaceExposure` APIs remain single-scene and their
results are unchanged; multi-storey accumulation belongs to this new API.

### Plot frame and supported storeys

- `scenes` is a nonempty array using the geometry contract above.
  **`scene.floor` must be the actual selected Plot Planner plot rectangle**,
  not the buildable floor plate. Building, wall, room and obstacle coordinates
  must already describe their real placement in that plot-local frame, including
  setbacks. If `scene.plot` is supplied, it must be a valid rectangle equal to
  `scene.floor`; a missing/unknown plot cannot be repaired by inventing one.
- Every scene must have exactly the same plot `x,y,w,h` and equivalent
  `headingDeg` modulo 360. No recentering, per-storey offset or orientation is
  guessed. The heading convention is unchanged: local x right, y rear, z up.
  Sun vectors undergo the existing inverse ENU rotation exactly once; returned
  normals remain local.
- Multiple scenes require unique nonempty `floorId` values. A single scene may
  omit `floorId`, producing `floorId: null` and roof ID `roof`. Other geometry IDs
  retain their supplied values; floor-prefixed wall/opening/obstacle IDs and
  generated roof IDs must be globally unique, not ambiguously reused between
  scenes.
- Elevations are absolute metres relative to the shared datum. Buildings must
  lie inside the plot. Wall centerlines must lie within their declared building
  rectangle and their vertical extent within that floor's
  `[floorElevationM, floorElevationM + wallHeightM]` band. Exterior receiver
  faces, including their half-wall-thickness offset, must remain inside the plot.
  Invalid offsets are rejected rather than silently treated as clear space
  outside a neighbouring screen.
- Where building footprints overlap, an upper floor's base cannot intersect
  the lower roof slab: it must be at or above the lower roof top, within the
  existing `1e-7` m intersection tolerance. Inconsistent stacked volumes fail.
  Explicit vertical gaps and projecting storey footprints produce warnings.
  Only supplied walls and roof slabs cast rays; connecting floor slabs,
  projecting floor undersides and structural supports are not inferred.
  Unspecified projecting undersides can add shade that this geometry does not
  resolve.
- Each roof receiver is the rectangular remainder after subtracting the union
  of **all higher-storey building footprints**. Fully covered intermediate slabs
  are omitted, not reported as sunlit roofs. Covered portions are excluded even
  across an explicitly supplied vertical gap. The full supplied roof slabs
  remain casters, and casters from every floor can shade other floors' walls and
  exposed terraces.
- Wall receivers include only exterior **opaque masonry faces**, excluding all
  window, door and passage aperture areas. No aperture, internal wall, ground or
  obstacle face is returned as a receiver. Missing/removed walls are not invented;
  a floor without opaque exterior wall receivers produces a warning.
  Interior walls, apertures and explicitly supplied obstacles still cast rays.
- Planner environment obstacles may be copied into several floor scenes with
  different floor-prefixed IDs. Copies carrying the **same explicit `sourceId`**
  and identical type, rectangle, base, height and transmission are applied once.
  Inconsistent copies fail. Distinct obstacle identities without a shared
  `sourceId` are not merged merely because their footprints overlap; their
  supplied transmissions multiply as in `shadowAt`.

### Four-side neighbour approximation and options

`options.neighbors` is required, with **every** key `front`, `right`, `rear`,
`left` explicitly supplied. Each side is exactly one of:

```js
{ state: 'clear' }
{ state: 'block', heightM: 9, gapM: 2 } // illustrative supplied metres, not defaults
```

An unknown, absent or malformed side is an error, not clear space. A block needs
a positive finite `heightM` and nonnegative finite `gapM`; numeric strings,
missing dimensions, negative values and nonfinite values fail. Width/depth
inputs and other unsupported fields are rejected.

A block is approximated by a **continuous opaque vertical side screen**, from
`groundElevationM` to `groundElevationM + heightM`, extending indefinitely in
both directions along that side. Its position is:

```text
front: y = plot.y - gapM
rear:  y = plot.y + plot.h + gapM
left:  x = plot.x - gapM
right: x = plot.x + plot.w + gapM
```

Thus gap is measured from the **plot boundary**, not the house wall. House
setbacks add their actual distance to the blocker. There is no finite neighbour
footprint/depth, opening, individual roof shape or terrain invented. Unlimited
along-side extent is a conservative obstruction approximation compared with
finite buildings of that height and boundary gap, not a reconstructed survey.
Existing explicitly supplied scene obstacles are additional geometry, not a
reason to omit any of the four side declarations.

| `options` field | Default | Allowed/support meaning |
|---|---:|---|
| `neighbors` | Required | Complete four-side declarations above |
| `samplesPerAxis` | 8 | Integer 1–128; patch-grid refinement as for `shadowAt` |
| `groundElevationM` | 0 | Finite shared flat ground datum, metres |
| `minSunAltitudeDeg` | 1 | Greater than 0, less than 90 |
| `windowTransmittance` | 1 | Existing closed-window geometric transmission, [0,1] |

There is no new arbitrary maximum building dimension, neighbour height or gap.
Finite numerical range and coordinate-resolution checks still apply. This API
does not project ground polygons, so `maxShadowDistanceM` is not an option and
does not truncate distant neighbour rays.

### Interval contract and duration units

```js
const study = BuildingPhysics.createSunlightStudy(scenes, {
  neighbors: {
    front: { state: 'block', heightM: 9, gapM: 2 },
    right: { state: 'clear' },
    rear: { state: 'clear' },
    left: { state: 'clear' }
  },
  samplesPerAxis: 8
});
study.addInterval({
  startUTC: '2026-09-15T06:00:00Z',
  endUTC: '2026-09-15T06:05:00Z',
  sunENU: midpointSunENU // unit vector toward the sun at 06:02:30 UTC
});
const result = study.getResult();
```

`addInterval` accepts only `startUTC`, `endUTC` and `sunENU`. Times must be valid
UTC ISO calendar strings with seconds and `Z`, optionally 1–3 fractional-second
digits. Each duration must be positive and finite. Intervals must be
chronological and non-overlapping; adjacent endpoints are allowed. Gaps are
allowed but warned about and excluded from **all** time totals, including
`elapsedHours`, which sums supplied durations rather than their enclosing span.
Rejected intervals leave the accumulated result unchanged.

The caller supplies a unit ENU vector at each interval's **midpoint**, using the
same norm/roundoff validation as `shadowAt`. No ephemeris, calendar, time zone,
DST inference, weather or interpolation is added here. The caller owns interval
selection, yields between calls and cancellation by discarding its study.

For each outward-facing sampled point above the numerical altitude cutoff:

```text
pointHours += intervalDurationHours * beamTransmission
averageHours = sum(pointHours * sampleArea) / receiverArea
```

The direction-facing test uses the existing dot-product tolerance. There is
**no cosine or irradiance weighting of time**: an unobstructed facing point gets
the whole interval duration. Partial-transmission obstacles/apertures instead
contribute fractional equivalent hours, explicitly identified in warnings.
Area weights matter when different-sized roof remainders or masonry patches
contain different numbers of samples.

- `elapsedHours`: total duration of accepted supplied intervals.
- `aboveHorizonHours`: intervals with positive sun altitude, **including** the
  separately excluded low-sun band.
- `nearHorizonExcludedHours`: positive altitude at/below the configured cutoff;
  zero exposure there is a numerical exclusion, not a resolved obstruction.
- Per surface, `averageHours`, `minHours`, `maxHours`: respectively the
  area-weighted mean, minimum and maximum of integrated sampled-point hours.
- `unobstructedHours`: facing/horizon/cutoff opportunity with **all** casters and
  neighbours removed. `blockedHours = unobstructedHours - averageHours`; the
  near-horizon exclusion is not counted as time blocked by geometry.
- `firstSunUTC` / `lastSunUTC`: canonical UTC start/end bounds of the first/last
  interval with any positive sample transmission, or `null` if never lit.
  There may be arbitrarily many shaded gaps between these bounds; they are
  neither exact shadow-transition instants nor a continuous-sun duration.

Exact result shape:

```js
{
  elapsedHours, aboveHorizonHours, nearHorizonExcludedHours,
  sampling: {
    method: 'area-weighted midpoint rays',
    samplesPerAxis, sampleCount, intervalCount,
    timeIntegration: 'duration-weighted midpoint sun vectors',
    minSunAltitudeDeg
  },
  assumptions: [/* strings */],
  warnings: [/* strings */],
  surfaces: [{
    id, floorId, type, // type: 'roof' or 'wall'; floorId is null only for an unnamed single scene
    normal: { x, y, z }, // local outward unit normal
    areaM2, sampleCount,
    averageHours, minHours, maxHours, unobstructedHours, blockedHours,
    firstSunUTC, lastSunUTC
  }]
}
```

`sampling.sampleCount` totals the compiled receiver points;
`sampling.intervalCount` counts accepted intervals. Before any interval,
all hours are zero and first/last bounds are null. `getResult()` produces a fresh,
finite plain-JSON snapshot; changing it cannot change the accumulator. Spatial
and temporal midpoint sampling can alias thin features or brief shadow events.
Refine both grids and interval lengths for a convergence check; no universal
hour-error bound or measured sunshine accuracy is claimed.

## `createReceiverKernel(scenes, {windowTransmittance})`

This additive pure factory compiles **all supplied floors** for arbitrary
point receivers. It returns a frozen `{trace, metadata}` handle, not a JSON
result. `trace({x,y,z}, directionENU)` returns the [0,1] path-transmission product
using the exact existing `localSunVector`, `intersectsBox`, `intersectsPanel`
and `beamTransmission` implementations. Directions are unit vectors toward the
source; points are physical coordinates, not normal-biased surface probes.
Each physical aperture/obstacle applies once per ray, with finite sill/lintel/
jamb reveals. No second intersection or wall-tessellation model is introduced.

Unlike the legacy exterior shadow receiver factory, this API:

- Requires nonempty scenes with unique `floorId`, `coordinateSpace:"site-local"`,
  identical projected `plot` rectangles and heading. No translation or floor
  stacking is performed. Floor/wall/obstacle bases remain absolute project-local
  z. The minimum supplied base is used only for the existing geometry validator's
  flat reference; no terrain or ground obstruction is inserted.
- Builds no outdoor ground/wall receiver grids. All supplied canonical walls,
  apertures, rectangular obstacles and explicit roofs remain casters.
- Requires explicit `windowTransmittance` [0,1] (no implicit clear default).
  Its interpretation belongs to the consumer: the light study explicitly passes
  ideal-clear geometric or visible optical transmission, never inferred VLT
  from the irradiance module's solar setting.
- Creates a roof only when both `wallHeightM` and `roofThicknessM` are supplied.
  Explicit zero thickness means an opaque plane. Unknown height or missing/null
  thickness does **not** create the legacy assumed roof. The caller must preserve
  that uncertainty; `metadata.omittedRoofFloorIds` identifies those floors.
- Namespaces caster IDs by exact floor ID. Identical obstacles across floors
  with the same explicit `sourceId` are applied once; differing geometry/
  transmission or same-floor repetition is rejected. Generated roof-ID
  collisions and ambiguous physical IDs are rejected.
- Caps preparation at 64 floors, 32,768 physical entities, 100,000 potential
  wall-tessellation pieces and 8,000,000 preparation comparisons; rejects before
  tessellation, never truncates. Callers separately preflight total receiver
  rays × `metadata.casterCount`.

Metadata is frozen JSON: `{casterCount,preparationPieceUpperBound,
preparationComparisons,rayEpsilonM,receiverBiasM,omittedRoofFloorIds,headingDeg}`.
Tolerance is 1e-7 m; `receiverBiasM` is 0. No daylight value, horizon cutoff,
ray-distance clipping, time integration or sunshine-hour semantics are assigned
by this low-level trace API. `planner-light.js` owns those explicit definitions
and chunked execution; see [Room light foundation](daylight/light-visualizer.md).

## `surfaceExposure(scene, sunENU, radiation)`

Required nonnegative finite fields are `dniWm2`, `dhiWm2`, `ghiWm2`.
Optional `groundAlbedo` is [0,1], default **assumed 0.2**, disclosed in warnings.
Radiation must already represent the intended weather/scenario interval in W/m²;
the function does not fetch, interpolate, repair missing records or convert EPW
Wh/m².

This frozen three-argument API uses `shadowAt`'s **default** geometric settings,
not settings from a previous call. Internal faces are excluded: interior
aperture/diffuse view factors are unavailable and explicitly warned about.
For each exterior wall/aperture, roof, obstacle face or ground receiver:

```text
mu = max(0, normal dot localSun)
beam = DNI * mu * sunlitFraction
Fsky = (1 + normal.z)/2
Fground = (1 - normal.z)/2
skyDiffuse = DHI * Fsky
groundReflected = GHI * groundAlbedo * Fground
incident = beam + skyDiffuse + groundReflected       [W/m²]
```

**Separate view assumptions:** the isotropic diffuse and Lambertian ground terms
assume unobstructed sky/ground hemispheres according to tilt. Beam shade is not
reused as a diffuse-darkness fraction. Urban sky occlusion, ground shading,
anisotropy, near-field reflection, canopy diffuse scattering and multiple
reflections are not solved. These are upper-access screening assumptions, not
measured view factors. A shaded vertical face can retain diffuse/reflected
irradiance. Supplied positive diffuse radiation remains separate even when the
sun vector is below the horizon; records are not silently rewritten.

Returns `{surfaces, directSunStatus, warnings}`. Each surface contains
`id,type,areaM2,sunlitFraction,incidentWm2` and separate `beamWm2`,
`skyDiffuseWm2`, `groundReflectedWm2`, `skyViewFactor`, `groundViewFactor`.
This is incident irradiance, not absorbed heat, window solar gain, visible lux,
plant cooling, or automatically an input to `simulateThermal`.

## `solveAirflow(input)`

```js
{
  zones: [{id: "room", volumeM3: 30}],
  links: [
    {id: "in", from: "outside", to: "room", freeAreaM2: 0.5, cd: 0.6, pressurePa: 10},
    {id: "out", from: "room", to: "outside", freeAreaM2: 0.5, cd: 0.6, pressurePa: 0}
  ],
  outsideId: "outside", // optional; default shown
  densityKgM3: 1.2     // optional; assumed constant default is warned about
}
```

The numbers above are analytical fixtures, not inferred opening properties.
`0 < cd <= 1` is required explicitly for this orifice definition. Free area is
the aerodynamic operating area, not automatically glazing area or a plan-symbol
width. All wind/stack forcing is already provided in Pa with a **from-to sign**:

```text
deltaPij = pi - pj + pressurePa_ij
Qij = cd * freeAreaM2 * sign(deltaPij) * sqrt(2*abs(deltaPij)/rho)  [m³/s]
Σ outgoing Q - Σ incoming Q = 0                                [each zone]
```

Positive flow is from `from` to `to`. A consistent constant density on all links
makes mass residual rho times the volume-flow residual. `volumeM3` is validated
but does not enter a steady pressure balance; it cannot establish room airspeed.
No default facade Cp, discharge coefficient, stack forcing or leakage is inferred.

The solver:

1. Builds connected components using only positive-area links.
2. Fixes the external reference to 0 Pa. A disconnected component fixes its first
   listed zone to an arbitrary 0 Pa gauge with a warning. A sealed node has zero
   flow; no phantom outside link is inserted.
3. Peels non-reference degree-one nodes from the active solver graph. A steady
   dead-end branch must carry zero net flow, so it need not constrain its
   neighbour using a lagging pressure during iteration. Degrees count individual
   positive-area links, not distinct neighbours: parallel links remain active
   circulation paths. Outside and disconnected gauge references are never peeled.
4. Balances the remaining unknown nodes by cyclic safeguarded scalar bracketing. The monotone
   nodal residual is bracketed by neighbour-pressure/forcing targets, so no
   singular square-root derivative at zero pressure is needed. After each sweep,
   back-substitutes branch pressures in reverse peel order using the signed
   forcing and the updated parent pressure. Entire trees can be solved this way
   without an active core; references and isolated nodes remain at 0 Pa.
5. Checks the actual signed orifice flows on **all original links** and **every
   zone's residual**, including peeled nodes and the reference zone in a
   disconnected component. No branch flow is snapped to zero.

At most 4096 sweeps and 110 bisections per scalar root are attempted. Unchanged
pressures or 256 sweeps without residual improvement report `stalled`; exhaustion
reports `iteration-limit`. The flow tolerance is
`1e-9 + 1e-10*Qscale` m³/s, where Qscale is the largest absolute initial link
flow at zero gauge pressures. Returned diagnostics make this explicit:

```js
{
  converged, pressures: {outside: 0, room: 5},
  flows: [{id, from, to, m3s}],
  residualM3s, zoneResidualsM3s, toleranceM3s, iterations,
  status, references: [{id, pressurePa, connectedToOutside}], warnings
}
```

A nonconverged result is diagnostic only, not a balanced ventilation estimate.
Extreme coefficient ratios can make pressure loss too small to represent;
even a back-substituted branch can retain a nonzero residual when the original
`pi - pj + pressurePa` arithmetic cannot cancel at floating-point precision.
The solver reports these failures rather than inventing leakage or declaring
the reduced graph alone converged. Peeling does not change the equations or the
initial-zero-pressure flow scale used for tolerance.

For `K = cd*A`, series restrictions satisfy
`Kequivalent = (Σ(1/Ki²))^(-1/2)`. Two equal restrictions have K/√2, not 2K.
A disconnected forced circuit can circulate while conserving each zone; a
passive disconnected tree cannot. A single opening can reach zero steady net
flow without representing actual single-sided turbulent/two-way exchange.

Unsupported: two-way large openings, single-sided turbulence exchange, variable
upstream density, moisture transport, pressure-dependent fan models, wind-field
generation, wakes, occupant velocities and CFD. Explicitly supplying unsupported
link fields fails rather than implying that those processes were solved.

## `simulateThermal(input)`

```js
{
  zones: [{id: "room", capacityJ_K: 100000, initialC: 20, outsideConductanceW_K: 100}],
  links: [], // or {from, to, conductanceW_K} between known different zones
  steps: [{durationSeconds: 100, outdoorC: 30, gainsW: {room: 0}}]
}
```

Effective zone capacity must be supplied, not guessed from air volume, wall
conductivity, material names or density alone. Conductances are nonnegative W/K.
Gains are signed W, explicitly supplied for **every zone in every step**, including
zero; unknown gain keys fail. Outdoor temperature is required even for an
adiabatic interval. Temperatures below absolute zero are rejected.

Each zone is one lumped sensible-heat state:

```text
Ci * dTi/dt = Hi,out*(Tout - Ti) + ΣHij*(Tj - Ti) + Gi
```

Backward Euler uses interval-end temperatures in all exchange terms and constant
supplied gains/conductances/outdoor temperature over that interval:

```text
[diag(C/dt + Hout) + conductance-Laplacian] * ΔT
  = G + Hout*(Tout - Tprevious)
      + ΣHij*(Tprevious,j - Tprevious,i)
Tnew = Tprevious + ΔT
```

The symmetric positive-definite system uses Cholesky factorization. Unresolved
pivots (at or below `Number.EPSILON * zoneCount * diagonal`) fail explicitly.
Solving increments preserves an exactly uniform adiabatic/no-gain state and
avoids unnecessary cancellation of large absolute Celsius terms. Backward Euler
is stable for stiff passive RC networks, but has first-order timestep error.
It is not an exact continuous-time solver.

Samples start with the supplied initial condition at elapsed time zero, followed
by one sample per completed interval:

```js
{
  samples: [{elapsedSeconds, temperaturesC: {zoneId: Celsius}}],
  energyResidualJ,
  maxZoneEnergyResidualJ,
  energyBalances: [{
    elapsedSeconds, storedEnergyChangeJ, outdoorEnergyJ, gainsEnergyJ,
    interzoneTransfers: [{from, to, energyJ}],
    residualJ, zoneResidualsJ
  }],
  warnings: [...]
}
```

Each interzone transfer is computed once,
`Hij*(Ti,new-Tj,new)*dt`, and applied equal/opposite to the two nodes. The ledger
uses those same final temperatures:

```text
residual_i = Ci*(Ti,new-Ti,old)
             - dt*Hi,out*(Tout-Ti,new)
             - dt*Gi
             - netInterzoneHeatInto_i
```

`energyResidualJ` is the **signed sum of all nodal residuals over the run**.
`maxZoneEnergyResidualJ` prevents local errors being hidden by signed
cancellation. Per-step records let callers independently check stored, exterior,
gain and interzone energies. These are numerical diagnostics, not estimates of
modelling uncertainty. A nodal error greater than `1e-6 + 1e-10*scale` J, where
scale is the largest absolute stored/exterior/gain/interzone term for that node
and step, produces an explicit unresolved-energy warning. Such outputs are
diagnostic, not a balanced thermal solution; even a temperature increment lost
to floating-point resolution does not get a fabricated zero residual.

### Time, initial conditions and limits

The frozen duration-based interface is sufficient. As an optional additive
field, `steps[].timestamp` may specify each **interval start** in UTC ISO format
with seconds and `Z` (up to millisecond precision). Either every step supplies
one or none do. Starts must be contiguous according to the preceding duration;
gaps, overlap, invalid dates and sub-millisecond timestamped durations fail.
When supplied, initial and interval-end sample timestamps are returned too.
No timestamps are fabricated for duration-only scenarios.

There is **no automatic warmup**. The initial condition is explicit, including
for an empty schedule. To use a warmed state, the caller must run an appropriate
schedule, verify convergence and supply the resulting state. A coarse scenario
cannot be made accurate by relabelling initial temperatures as measured.

No wall/air multilayer states, automatic weather interpolation, solar gains,
SHGC, ventilation-to-thermal Cp coupling, latent heat, longwave surface balance,
HVAC control, occupancy inference or comfort/health prediction is added.
Caller-supplied negative gains remain explicit signed heat extraction, not an
HVAC simulation. Removing a partition does not automatically combine thermal or
pressure zones; that mapping remains a scenario decision.

## Verification and references

Run the focused, dependency-free tests:

```powershell
node --test --test-reporter=spec .\tests\building-physics.test.cjs
```

Fixtures check:

- R/U/Careal equations and missing-property/unit failures.
- 30°/45°/60° rectangular projections, all cardinal directions and all four
  headings, elevated blocks, explicit roof-slab top/underside elevations,
  sampled partial/overlap shade, wall reveals,
  window/door operation, tree transmission, removed masonry, ground areas,
  cutoff bounds, diffuse/beam separation and grid refinement.
- Incremental sunlight hours on roofs/exterior masonry, complete four-side
  validation, actual plot-boundary gaps/setbacks, continuous neighbour screens,
  cardinal/noncardinal headings, unequal/fractional intervals, cutoff accounting,
  area-weighted point ranges, supplied/repeated obstacles, multi-storey roof
  coverage and mutual shading, invalid frames/times and immutable finite results.
- Zero forcing, sealed/closed paths, pressure reversal, equal/unequal/three-link
  series orifices, branched nodal balance, disconnected gauges/circulation,
  invalid links, unsupported physics and numerical stalling.
- Analytic single-zone RC decay with a continuous-time refinement bound,
  no-gain adiabatic invariance, Q·dt/C heating, equal/opposite interzone energy,
  actual per-step energy ledgers, stiff timesteps, invalid capacities,
  timestamp continuity and pure JSON/frozen-input behaviour.

For constant exterior/no-gain single-zone cooling or heating, the discrete
solution is `Tout + (T0-Tout)*(1+dt/tau)^(-n)`, with `tau=C/H`.
For `t=n*dt`, the continuous-solution error is bounded by
`abs(T0-Tout)*exp(-t/tau)*expm1((t/tau)*(dt/tau)/2)`, using
`log(1+r) >= r-r²/2`. Tests check the discrete formula, this bound and error
reduction on timestep halving—not an unjustified equality with continuous decay.

Primary equation/scope references:

1. [pvlib total plane-of-array irradiance](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.irradiance.get_total_irradiance.html),
   [isotropic sky](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.irradiance.isotropic.html),
   [ground diffuse](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.irradiance.get_ground_diffuse.html):
   separate direct, sky-diffuse and ground-reflected components and tilt factors.
2. [EnergyPlus shading source](https://github.com/NatLabRockies/EnergyPlus/blob/5b898844e92b3718ab91b858c77eaf8782eb56b6/doc/engineering-reference/src/climate-sky-and-solar-shading-calculations/shading-module.tex):
   3D surface shading/sunlit-area formulation. This implementation uses its own
   simpler ray-sampled supported geometry, not EnergyPlus's shading algorithm.
3. [EnergyPlus 25.1 AirflowNetwork engineering reference](https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/airflownetwork-model.html)
   and [versioned source](https://github.com/NREL/EnergyPlus/blob/v25.1.0/doc/engineering-reference/src/alternative-modeling-processes/airflownetwork-model.tex):
   pressure-link flow equations, nodal mass balance and the distinction from CFD
   and large-opening models.
4. [EnergyPlus zone/air-system integration basis](https://github.com/NatLabRockies/EnergyPlus/blob/v26.1.0/doc/engineering-reference/src/integrated-solution-manager/basis-for-the-zone-and-air-system-integration.tex)
   and [warmup convergence](https://github.com/NatLabRockies/EnergyPlus/blob/v26.1.0/doc/engineering-reference/src/overview/warmup-convergence.tex):
   heat-balance dynamics and the need to distinguish initialization from a
   converged warmed state.
5. [EnergyPlus outside-surface heat balance](https://github.com/NatLabRockies/EnergyPlus/blob/5b898844e92b3718ab91b858c77eaf8782eb56b6/doc/engineering-reference/src/surface-heat-balance-manager-processes/outside-surface-heat-balance.tex):
   the richer surface processes deliberately omitted from this lumped model.

**No EnergyPlus, CONTAM, pvlib solver comparison, BESTEST/Standard 140 run,
CFD run, site measurement or calibration was executed for this implementation.**
References justify equations and delimit scope; they do not transfer those
projects' validation status to this code.
