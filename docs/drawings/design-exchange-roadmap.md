# Design exchange and simulation handoffs

## First delivery: OpenStudio editable geometry handoff

Design > Project files > **EnergyPlus / OpenStudio geometry handoff** exports
`homeplanner-openstudio.rb`. It captures committed current/all-floor geometry
through `getDrawingScene()`, not renderer boxes or a stale sample.

This is an **SDK import script**, not an already-encoded OSM/IDF and not a runnable
energy model. Use a separately installed OpenStudio SDK CLI:

```text
openstudio homeplanner-openstudio.rb NEW_OUTPUT_DIRECTORY
```

The script refuses an existing output directory and creates:

- `homeplanner-geometry.osm`: editable spaces and provisional thermal zones.
- `missing-inputs.json`: units, source identity/fingerprint, quantities,
  limitations, explicit missing simulation inputs and region-cell findings.
- `homeplanner-source.json`: the captured original project/DrawingScene,
  retaining canonical walls, openings, labels and unresolved source records.

The application does not install the SDK, execute a solver, upload private
geometry, overwrite the project or claim the download was saved.

### Implemented geometry subset

Each exact nonoverlapping `usableRegions` rectangle is extruded through its
supplied floor `wallHeightM`, at the supplied floor elevation. Ordinary
unreserved rectangular rooms use their canonical clear `rect` when no region
list is published; shaped, derived and reserved rooms require exact regions.
Every scene room,
including derived passage/living classification, has one provisional zone;
its rectangular region cells become spaces in that zone. Full lift/stair
reservation deductions and concave cutouts are never filled by bounding boxes.
Zero-area rooms remain in the inventory with a finding and no replacement space.
Missing required exact regions, unavailable floor heights, unregistered/incomplete floor
geometry, overlaps and mismatched areas fail explicitly.

Coordinates are metres in site-origin east/north/up. Heading is applied once;
surface winding points outward. The original fingerprint remains opaque text.
One region cell yields six planar surfaces. This is **clear usable-volume
geometry**, not a solid wall-thickness mesh or a reviewed thermal-envelope model.

All generated surfaces deliberately use **Adiabatic, NoSun and NoWind review
placeholders**. No construction, HVAC, gains, infiltration, ventilation, weather
or sizing inputs are invented. SDK defaults and these placeholders are not
physical evidence. Artificial region-cell walls, interzone adjacencies,
ground/top/exterior boundaries and thermal zoning must be reviewed before any
EnergyPlus forward translation or simulation.

Canonical apertures remain in the source sidecar. Automatic mapping onto clear
room/cell faces is **not implemented**: those faces differ from physical wall
axes, so attaching windows to the nearest face would fabricate a thermal host.
OSM windows/doors, their constructions, U/SHGC/VLT, shading and operating
conditions require explicit mapping/review. Furniture/appliance symbols do not
become thermal loads.

The source-backed API reference is OpenStudio SDK **3.9.0**. The script uses
`Model`, `Space`, `ThermalZone`, `Surface`, `Point3dVector` and the model's save
operation. OpenStudio/EnergyPlus are not installed in this development
environment: actual SDK execution and reopening the resulting OSM remain an
external validation prerequisite, not a claimed test result.

## Roadmap: support all requested destinations

These are planned capabilities, not existing export buttons.

| Stage | Target / formats | Required semantics | Acceptance gate |
| --- | --- | --- | --- |
| 1 | OpenStudio geometry script/OSM | Current/all-floor clear-space geometry, provenance, explicit missing-input report | Real SDK creates and reopens model; areas, normals, floor registration and identity verified |
| 2 | Blender: GLB/glTF and OBJ/MTL | Physical compiled wall solids and aperture voids; separate floor/room/object nodes; metre units and axis mapping; materials only when supplied | Import in a declared Blender version, inspect bounding extents, holes, transforms, identities and materials |
| 2 | SketchUp: DAE/COLLADA | Same authoritative geometry; metre units, Z-up, group hierarchy and material references | Import in declared SketchUp edition/version; verify holes, face direction, scale and group hierarchy |
| 3 | CAD: 2D DXF | Versioned entity subset, model-space metres, layers, closed room outlines, wall/opening geometry, text/dimension conventions | Reopen in a reference CAD reader/application; measure known distances and check Unicode/layer support |
| 4 | BIM: IFC | Declared IFC version/MVD, project/site/building/storeys, placements, GUID lineage, spaces, walls, opening voids and host relations; quantities with correct net/gross semantics | Schema validation plus two independent BIM readers; inspect spatial hierarchy, void/host relations and properties |
| 5 | OpenStudio / EnergyPlus runnable model: OSM and versioned IDF/epJSON | Reviewed thermal zoning, merged cell geometry, matched interzone surfaces, aperture thermal-face mapping, constructions, weather, schedules, ground boundary and HVAC inputs | Actual forward translation and EnergyPlus run; diagnostics, conservation and benchmark/refinement evidence |
| 6 | Radiance: RAD plus material/sensor bundle | Explicit radiometric/optical material definitions, exact apertures, workplane/sensor coordinates, sky/weather method and units | Actual Radiance parse/run; verified normals, material assignment, sensor exclusion and method-specific reference cases |
| 6 | OpenFOAM CFD geometry/case bundle | Declared supported zone domain, watertight physical surfaces, patch identities, operating openings, fluid properties, turbulence/mesh/boundary data | Real mesher/checkMesh and solver run, conservation and mesh refinement; retain existing concave-domain unsupported states |
| 7 | Additional tools, e.g. gbXML/other solver adapters | Target-specific geometry/schema/subset and a capability matrix; preserve source sidecars | Round-trip/import in declared target, with unsupported content explicitly accounted for |

### Shared prerequisites, not one generic “Export everything”

Maintain one source capture and a reusable immutable physical geometry
projection. Do not repurpose the schematic 3D preview's assumed slab, roof,
furniture heights or default frame dimensions as engineered solids.

Mesh, CAD, BIM and simulation exports are different products:

- GLB/OBJ/DAE exchange appearance and geometry, not complete BIM or solver inputs.
- DXF exchanges CAD entities; a layer name is not a structural/thermal role.
- IFC exchanges semantic objects/relationships only when explicitly implemented.
- IDF/epJSON/OSM need versioned physical and operational inputs for simulation.
- RAD/OpenFOAM require distinct optical/fluid boundary data, not generic material names.

Do not promise native `.skp`, `.blend`, `.dwg` or `.fbx` output until a supported
writer/library, licensing/provenance and target validation exist. An interoperable
import format is a valid handoff, but should be named accurately.

## Missing-input workflow for runnable thermal export

Keep the geometry-only path available. A separate reviewed scenario should
collect, preserve and validate:

1. Thermal-zone-to-room mapping, heights, envelope/adjacency review and cell-face removal.
2. Complete wall/roof/floor assemblies and door/window performance properties.
3. EPW file and fixed local-standard-time provenance, site and simulation period.
4. Occupancy, lighting/equipment gains and schedules; explicit unknown/zero distinction.
5. Infiltration, ventilation, shading, ground and exterior boundary conditions.
6. HVAC/control/sizing intent and acknowledged scenario assumptions.

Store scenario intent through shared versioned commands, not exporter state.
Export only after required values are reviewed; incomplete drafts stay incomplete.
Do not silently reuse RC capacities, CFD shell temperatures, appliance symbols or
VLT as substitutes for EnergyPlus constructions, HVAC or SHGC.

## Validation and publication

Validate export content, not its extension: exact areas/volumes and reservation
exclusions, outward normals, host/void relations, site coordinates applied once,
all-floor registration and identifiers. Recheck project/revision/fingerprint
before offering a staged artifact. Reject partial/unavailable floors rather than
publishing an apparently successful subset.

Keep a manifest recording implemented subset, omitted/unresolved entities,
format/SDK versions, units/axes, source identity and assumptions. Round-trip
testing must inspect real target-reader output, not just generated strings.
Downloads do not prove disk persistence. No external converters or cloud uploads
are part of this plan.

## Primary-source references

- OpenStudio SDK 3.9.0 `Space`, `Surface` and `Model` public APIs:
  https://github.com/NREL/OpenStudio/blob/v3.9.0/src/model/Space.hpp
  https://github.com/NREL/OpenStudio/blob/v3.9.0/src/model/Surface.hpp
  https://github.com/NREL/OpenStudio/blob/v3.9.0/src/model/Model.hpp
- EnergyPlus 24.2 geometry/zone reference (version-specific reference, not a
  claim of compatibility with every installed engine):
  https://bigladdersoftware.com/epx/docs/24-2/input-output-reference/group-thermal-zone-description-geometry.html
- Blender official import/export overview:
  https://docs.blender.org/manual/en/latest/files/import_export/index.html
- SketchUp official COLLADA import/export:
  https://help.sketchup.com/en/sketchup/importing-and-exporting-collada-files

These retrieved references establish API/format scope, not that the target
applications were executed here. IFC, DXF, Radiance and expanded OpenFOAM
implementation additionally require their exact chosen standards/versions and
primary-source review before code.
