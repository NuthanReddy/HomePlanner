# Selection inspector and independent floors

`planner-editor.js` is a plain JavaScript feature module. It initializes as soon
as its mounting elements and `window.HomePlanner` are available. It does not
replace the plan renderer, register plan drag handlers, maintain editable copies
of scene geometry, or introduce a framework, network request or storage service.

## Integration

The component library uses labelled icon tiles grouped by Bedroom, Living &
dining, Study & office, Kitchen & utility, Bathroom, and Openings & comfort.
Tiles retain click-to-place and full-tile drag. Their separate defaults button
opens optional new-placement settings; it does not start placement. Library help
and room-default draft controls are closed disclosures rather than permanent
instructions above the icons. Pending drafts appear in the disclosure summary;
validation errors open the draft controls. Apply, Discard and conflict review
remain the same live controls and do not commit merely because a panel opens.

Properties lists Saved objects as icon tiles grouped into rooms/spaces and their
associated room, with explicit fallback groups for unassigned objects. Selecting
a tile shares selection with the plan and 3D without changing authored geometry
or history. The original selects remain visually clipped compatibility adapters,
outside keyboard and accessibility navigation; they are not the visible UI.
The grouped gallery scrolls within its own bounded area, keeping the selected
object's editable fields and action buttons reachable below it.

### Right-angle shapes, connected passage and double doors

The Components list includes Fan, Refrigerator, Washing machine, Dishwasher,
Cooker, Microwave, TV and Air conditioner. These are editable standalone
schematic plan envelopes using the same click/drag, move, rotate, edge resize,
copy/paste, delete and history contracts as furniture. Suggested dimensions are
not product specifications. No ceiling/wall host, mounting height, countertop
stacking, appliance-door sweep, service connections, electrical rating, cooling
capacity or fan airflow is inferred. Confirm actual dimensions in Properties;
placement does not establish installation safety.

The library also includes Table / workstation, Office chair, Projector,
Table rack / shelving, Stool, Kitchen sink, Wash basin, Commode / WC and Shower.
Sofa and Dining/Study tables remain available; the Bed tile's size selector
includes Single cot. New items use suggested dimensions immediately and can be
resized in Properties or using edge grips. Table racks are standalone shelving
envelopes, not stacked tabletop objects. Plumbing symbols remain furniture
envelopes: placement creates no authored fixture ports, water/waste routes,
drainage fall, waterproofing or installation/access approval. Projectors have
no inferred ceiling host or throw-distance calculation.

Door and Window tiles work immediately with preset schematic sizes: 3 × 7 ft
for doors, 4 × 4 ft with a 7 ft head for windows. Choose the tile and click the
wall; the aperture centres on that click and fits within the wall ends.
No typed offset is required. Optional collapsed size/type overrides in the
component list affect new placements only; existing apertures retain their
dimensions. Properties provides later width/height/offset edits, and windows
also retain edge-resize gestures. Too-short walls and conflicting apertures
show an explicit placement reason without committing. Legacy saved
`manualDoorOffset` is retained for backup compatibility but no longer controls
new palette placement. Window palette placement remains exterior-wall-only.

Ordinary rooms have **Rectangle**, **L shape** and **T shape** actions in
Properties. An authored shape has numeric X/Y controls for every corner;
editing one coordinate carries the adjoining parallel-edge endpoint to retain
right angles. Coordinates are metres, not screen pixels. Diagonal, crossing,
touching or collapsed outlines, insufficient wall allowances and cutouts that
exclude retained furniture fail explicitly without replacing the plan.
Position edits translate the outline; bounding width/depth edits scale it.
Furniture retains its supplied size and room-local offsets. Rectangle is an
explicit shape reset. Drafts, Escape, Undo/Redo and JSON restore retain the
same ownership rules as other inspector fields.
Lift/stair reservations deduct only intersecting exact regions of shaped rooms;
a service in a concave cutout is not assigned to the room's bounding rectangle.
Wall adjacency follows each real outline edge, including inset notch faces,
whether the reservation is in the same room or another room.

The shared compiler inventories each connected leftover clear-floor portion
as **Passage**, excluding room walls and full service reservations. Click its
floor fill or choose it in the object selector, then use **Count this space as**
to assign it to an adjoining living room. This changes its area classification,
not walls, doors or pressure-zone connectivity. It stays a separate exact
region in whole-house studies. Empty floors without any placed rooms remain
empty programmes, rather than automatically becoming a furnished living room.
Saved assignments retain exact region geometry and boundary lineage: if either
changes, they remain saved with a review finding while the current portion
returns to passage. No nearest-region remapping occurs.

Moving shaped rooms snaps actual opposing wall segments, not their bounding
box sides. Rectangular edge-resize snapping is unchanged; shaped bounding-edge
resize scales the outline without wall snapping. Corner editing is numerical,
not arbitrary angled drawing or pointer vertex editing. Existing openings
whose actual hosts disappear remain unresolved rather than being rebound to a
notch. Added door/window palette actions pick actual canonical wall geometry;
legacy palette windows remain exterior-only.

The Door palette and selected hinged-door Properties distinguish **Single leaf**
and **Double leaf - opens at centre**. A double door remains one aperture with
two equal schematic leaves and opposite pivots. Its total width and operating
fraction are not doubled. Both plan/export swing glyphs, 3D leaves and electrical
sweep reviews use the shared two-leaf geometry. Its single-hinge selector is
disabled; automatic latch-side electrical suggestions require an explicitly
supplied active leaf/hardware arrangement and are not fabricated.
Detached door copy/paste retains leaf count, handing, swing and operating state.
This is not a measured clear opening, hardware specification or access certification.

`tests\native-shapes-spaces-doors-browser.cjs` exercises actual native controls,
corner drafts, move/resize, pointer cancellation, shape reset, passage assignment,
double-door type changes/copy/real palette drag, history, JSON and floor duplication.

### Native React floor-plan workbench

`src/platform/NativeDesign.tsx` keeps the incumbent renderer, live generated
library, numeric inspector and shared Undo history mounted. The plan is the
primary surface; Rooms, Components and Settings switch visibility of the same
controls rather than cloning them or discarding unapplied inputs. Dynamically
added room tiles participate in Rooms automatically. The selected-object
inspector opens on selection and can be closed without clearing the selection.
The shared Site Environment / Design Layout canvas language uses compact,
icon-led tools inside the canvas at its top-left, static categories/settings
in that left palette, and Saved objects plus selected-object properties on
the right. A fixed north compass sits at the top-right; camera, fit, fullscreen
and history controls sit at the bottom-right. Icon controls retain accessible
names and focus states. At narrower widths, properties become a closable overlay,
not a stack above the plan. Close either panel to recover the full canvas.
Room/component icons decorate the existing live buttons, never replace their
handlers or IDs. Starting a tile drag collapses the palette after the browser
captures the tile, uncovering its drop target. Clicking a component also collapses the palette
to expose its placement target; the same retained controls reopen afterward.
Saved objects selects the existing shared scene identities, not a second store.

Confirmation dialogs have an opaque theme surface and appear within the active
fullscreen subtree when applicable. Cancel and Escape retain geometry/history;
confirm still uses the existing revision-checked command.

With focus inside the editor, Delete opens the shared removal confirmation for
the current deletable selection. Ctrl/Cmd+C keeps a detached copy of supported
furniture, hinged doors or windows; Ctrl/Cmd+V enters click-to-place mode.
Furniture is centred exactly on the clicked point in a compatible room.
Openings require clicking an actual surviving canonical wall; their copied
width is centred at that point. Bounds, existing apertures and component
clearances are checked without moving the target to a different location.
An invalid target reports its reason and keeps placement active. Escape
cancels without an edit. Valid placement allocates a new identity and one Undo
entry, retaining dimensions, actual bed head/pin, door handing and sourced
window metadata (including nullable optical values). Starting paste closes
the retained palette and exits camera pan. Floor, project or revision changes
cancel an active placement. The internal object buffer is not the operating
system text clipboard; text/numeric/select/contenteditable inputs retain their
native Copy, Paste, Delete and Undo, as do controls outside the editor.
Room, balcony, wall, passage and sliding-door cloning is explicitly unsupported;
use library placement or independent floor duplication rather than copying
defaults or fabricating a new host.

Balcony removal reads and commits its programme quantity through
`HomePlannerRoomInputs` in both adapters, preserving stable surviving IDs.
Generated beds/cupboards can be selected on the canvas and removed through the
same confirmation/history path as added furniture. A valid furniture move
clears its old relocation flag and corresponding retained-geometry warning;
actual conflicts are still rejected rather than recoloured as successes.
Door and window palette placement resolves the room's floor-scoped canonical
host. Windows use shared `add-window` validation so an overlapping drop cannot
silently replace an existing aperture and make subsequent deletion restore a
different layout. The legacy window palette remains exterior-only; shared
wall-inspector placement still supports eligible internal walls.

The header's Planning floor selector uses the shared `select-floor` command;
independent floors and parked drafts remain owned by the existing controller.
Empty floors remain selectable and show their empty plate and guidance, without
copying another floor or generating starter rooms. Runtime setting listeners
bind only identified legacy controls, excluding the React floor selector and
inspector/project tools: navigation must not regenerate a layout, change its
revision or create an Undo transaction.
The fixed compass is anchored inside the drawing viewport, below the header.
Saved front/rear/side perimeter corridor bands are selectable on the plan with
click or Enter/Space. Native Properties offers an explicit removal review;
Cancel/Escape changes nothing, and confirmation sets only the selected band's
width/depth to zero through `update-room-controls`. Reducing bands to expand the
room core carries the existing manual snapshot into the new layout signature,
retaining room/furniture geometry rather than repacking. One Undo restores the
prior band and layout. Fresh corridor quantities and perimeter widths remain
zero; loading a saved nonzero band does not silently remove it. Classic band
selection opens its existing numeric settings, where zero plus Apply removes it.

Fit measures the renderer's actual floor/projection geometry and road annotation,
excluding the fixed background, footer, compass and temporary drag preview.
The renderer's envelope/dimension caption and non-compliance warning are retained
as readable HTML below the canvas; the true-north indicator remains in its header.
Zoom, pan, panel toggles and fullscreen are presentation changes only, not
project commands. Pan view temporarily separates camera movement from object
editing; drag the view or focus the SVG and use arrow keys. Escape cancels an
active pan and returns to editing. Fit resets camera offset and zoom. The
existing room/component gestures continue to use the SVG's transformed
coordinates, with previews non-mutating and one completed gesture per Undo.
Ordinary room pointer movement and edge resizing magnetise nearby wall-centreline
interfaces within **10 CSS pixels**, converted through the current camera mapping.
The shared clear-carpet faces stay one configured internal-wall thickness apart,
not coincident: the existing scene compiler merges the aligned interface into
one physical partition rather than drawing or counting two walls. Adjacent
corners also align when a shared interface exists. Snap candidates must pass
the same containment, collision and adjacency checks; neighbours are never
moved or resized. Resize snapping changes only the grabbed edge.
The preview reports when wall lines align. Hold **Alt** to bypass this gesture
magnet, or use the numeric inspector/keyboard nudges for exact unsnapped edits.
The pixel radius is an interaction aid, not a relaxed physical geometry tolerance.
Existing saved gaps are not silently repaired on load. Lift/stair reservations,
open circulation corridors, furniture and balconies retain their separate
placement contracts. Missing authored wall/opening references after a topology
change remain reviewable; snapping never rehosts them to a nearest wall.
`tests/native-room-wall-snap-browser.cjs` checks actual fit/zoom drags and edge
resize, the 10-pixel radius and Alt bypass, exact shared wall thickness/span,
unchanged neighbours, preview/Escape, one Undo/Redo and strict JSON retention.
Resize edges use a 24 CSS-pixel, non-scaling stroke clipped to its exterior
half, giving a 12-pixel target outside the footprint without intercepting the
object's interior move/select area. The selected room,
balcony or resizable component shows short edge grips above the furniture
layer, so nearby objects do not hide its resize target. Opening controls remain
above those grips; the numeric inspector remains the no-drag alternative.
`tests/native-resize-targets-browser.cjs` verifies hits 10 pixels outside
all four selected edges at Fit, zoom, fullscreen and a narrow viewport, plus
non-mutating previews, Escape cancellation and one-step Undo.

Local classic assets are loaded in dependency order, including the optional
corridor helper before the model and generator. A successful script download
is not sufficient: the loader checks that each asset published its required
API before caching the runtime. Missing/broken assets identify their filename
and retain the current project. Retry loading saved Design retries account
loading; Retry editor retries a failed working-copy mount without replacing
its document. Already registered dependencies are retained on retry, including
the shared draft registry. Neither action regenerates a saved plan.

Older backups may omit the optional `corridorCount`, `corridorW` and
`corridorD` controls. Both classic and native adapters display their defaults
without inserting those absent fields into an imported document. Explicitly
stored values and changed controls remain authored. Import and floor switching
therefore preserve the exact backup; adding a corridor remains a deliberate
edit, and Undo restores the original absence of those optional fields.
The strict replacement-snapshot check remains enabled for genuine adapter
changes to geometry, metadata or existing control values.

Project files contains working-copy JSON import/export; account Save remains
the persistence action. Files, independent Floors & history, and the collapsed
Design Save & Version controls are below the editor, not over its canvas.
The canvas label uses the saved account project name without rewriting the
imported design document's name. An empty active floor explicitly directs users
to add rooms or choose an existing floor; it never copies or regenerates a layout.
Whole-plan Reset and review/apply Site changes live under Settings, away
from ordinary selection and placement actions.

Run `tests/native-editor-workbench-browser.cjs` with
`HOMEPLANNER_PLAYWRIGHT_MODULE` pointing to the installed Playwright module and,
optionally, `HOMEPLANNER_BROWSER_ORIGIN` pointing to the disposable Vite origin.
It blocks all account API requests and external resources in a fresh context;
it never uses the live proxy or browser profile. The existing
`tests/native-design-browser.js` function fixture also checks real
fullscreen/zoom resizing, exact Undo/Redo, independent floors and optional 3D.
`tests/native-editor-lifecycle-browser.cjs` exercises the actual PlatformApp
saved-design path, including its initially hidden editor, navigation with a
pending inspector draft, missing asset/API failures and mount retry. Every
account API response is intercepted in its disposable browser context.
`tests/native-empty-ground-browser.cjs` checks navigation from a populated upper
floor to an empty Ground floor and back without changing the saved layout or
revision.
`tests/native-component-operations-browser.cjs` exercises the actual native
UI in a disposable context, not calls to a proxy adapter. Its operation matrix
covers both palette click and real HTML5 drag/drop for all ten component types:

| Components | Additional exercised operations | Current limitations |
| --- | --- | --- |
| Bed, cupboard, sofa, dining table, study table, chair, kitchen counter | Canvas selection; numeric movement/size; rotation; real pointer move, preview and Escape; copy/paste and invalid targets; confirmed deletion, Cancel, Undo/Redo and strict JSON restoration | Pointer edge resize is supported/tested for cupboard and counter only; other sizes use numeric fields |
| Hinged door | Actual wall click/drop; numeric offset/width/height/operation/handing; real along-wall move and cancellation; copy/paste; deletion/history/JSON | Cannot drag freely away from its host; pointer width resizing is not implemented |
| Window | Actual exterior wall click/drop; numeric aperture properties; real endpoint resizing and cancellation; nullable optical-copy preservation; deletion/history/JSON | Along-wall movement uses numeric offset; no free XY move |
| Open-plan connection | Actual compatible partition click/drop; host selection/properties; Cancel/confirmed wall restoration, Undo/Redo and JSON | No object cloning or free XY move/resize; edit the shared host-wall span instead |

The fixture separately checks generated bed/cupboard and balcony deletion,
stale cupboard conflict colouring, text/outside-editor/composing/handled-key
protection and paste freshness. The matrix is explicit about supported paths;
it is not a claim that every state of the application or every room/floor
authoring operation has been exhaustively tested.

### Interaction references

Functional inspiration follows public documentation, not copied assets or
source: [RoomSketcher's keyboard reference](https://help.roomsketcher.com/hc/en-us/articles/115005652169-Hotkeys-and-Keyboard-Shortcuts)
documents distinct editing modes, Undo/Redo and best-fit commands.
[Sweet Home 3D's official guide](https://www.sweethome3d.com/users-guide/)
describes its Online version, a category-based furniture catalog, drag/drop
onto the plan, pane-scoped focus and reversible editing. This workbench retains
those familiar interaction principles through its existing shared controls:
library categories, direct placement/selection, numeric properties, camera
tools and shared history. It does not add arbitrary wall drawing, free-form
rooms or another editable model, and account saving remains explicit rather
than adopting those tools' persistence behavior.

### Classic runtime integration

The coordinator must include `planner-editor.css` and retain the existing
startup prerequisites. The relevant dependency sequence is:

1. `planner-features.js`
2. `planner-drafts.js`
3. `planner-model.js`
4. `planner-bridge.js`, after its legacy application dependencies
5. `planner-editor.js`

Load the draft registry before **every** consumer, including electrical,
environment and persistence modules. Their factories can capture the
dependency at script evaluation time; adding it only immediately before the
bridge/editor is too late for earlier consumers.

Provide these existing mounting elements:

| Selector | Purpose |
| --- | --- |
| `#plannerInspector` | Inspector inside the **same** `.component-pane` that moves into normal, native-fullscreen or pseudo-fullscreen views. |
| `#plannerProjectTools` | Floor selector, independent-floor actions and edit history above the plan. |
| `#plannerPersistence` | Not used by this module; persistence controls belong to their separate feature. |

Missing bridge methods or the draft registry produce a visible initialization error instead of an
apparently functional but disconnected inspector. `HomePlanner.subscribe` is
registered once, with an explicit initial render. The optional
`window.HomePlannerEditorInstance.render()` refreshes the interface;
`.destroy()` removes the subscription and document history-key listener.
It does not discard pending inputs: a remount against the same planner reuses
the existing registry store. Empty stores are disposed during teardown.

### Shared 2D / 3D action requests

The live `HomePlannerEditorInstance` exposes:

| Method | Contract |
| --- | --- |
| `requestEditSelection({section:'properties'} = {})` | Open the existing inspector and focus an editable field, or its persistent heading for read-only properties. `section:'wall-span'` opens the retained-end numeric controls for an eligible internal partition. |
| `requestAddOpening('door' \| 'window')` | Begin/resume that selected wall's staged aperture form. Doors and windows require a surviving, classified, unprotected **internal or exterior** host. No geometry is authored by this request. |
| `requestDeleteSelection()` | Open the same in-app selected room/balcony/component/opening/internal-wall confirmation used by inspector buttons. Confirmation, not the request, executes the bridge command. |
| `requestChooseFloor()` | Reveal and focus the existing active-floor selector. It never chooses a floor automatically. |
| `getActionState()` | Read `canEdit`, `canDelete`, `canAddDoor`, `canAddWindow`, `canEditWallSpan`, `canUndo`, `canRedo`, `projectId`, `floorId`, `selection`, `selectionFloorId` and `reason`. No mutation or private history. |
| `getPendingDrafts()` | Detached, read-only inventory of this inspector's scoped registry entries, including retained values and errors. |

Requests return `true` when staged/focused, `false` with local feedback when
unavailable. Both toolbars should call these requests, not duplicate their
commands or simulate clicks on generated inspector markup. Opening the live
inspector does not close 3D, navigate workspaces or switch floors. Undo/Redo
buttons use the same bridge history directly.

The inspector includes its own compact Undo/Redo buttons so those actions remain
available when only the component pane is moved into fullscreen. The module does
not move or clone that pane.

The 2D canvas toolbar's `#roomUndo` / `#roomRedo` use the same
`HomePlanner.undo/redo/canUndo/canRedo` contract. The 3D toolbar must expose
equivalent visible shared-history controls; it must not introduce a private
3D history or require opening the property inspector just to reverse a move.
Standalone inspector controls remain the fallback, while the consolidated
workspace may hide duplicate inspector buttons outside fullscreen.

Useful integration/test selectors:

- `#hp-editor-selected-kind`, `#hp-editor-selected-id`
- `#hp-editor-object-select`
- `#hp-editor-floor-select`, `#hp-editor-floor-name`, `#hp-editor-floor-height`
- `#hp-editor-stair-enclosure` (staircase room selections only)
- `#hp-editor-floor-allowance`
- `[data-hp-editor-field="x"]`, `"y"`, `"w"`, `"h"`, `"headLocal"`, `"pinned"`,
  `"hinge"`, `"swing"`, `"widthM"`, `"sillM"`, `"headM"`, `"heightM"`,
  `"openFraction"` within the corresponding inspector
- `[data-hp-editor-action="undo"]` / `"redo"` in either mount
- `[data-hp-editor-action="add-floor"]`, `"duplicate-floor"`, `"delete-floor"`
- `[data-hp-editor-action="delete-room"]` in the selected-room inspector
- `[data-hp-editor-action="delete-balcony"]` in the selected-balcony inspector
- `[data-hp-editor-action="delete-opening"]` for both generated and added apertures
- `[data-hp-editor-action="delete-wall"]`, `"review-trim-wall"` for internal partitions
- `[data-hp-editor-action="configure-door"]` / `"configure-window"`, then
  `"add-door"` / `"add-window"` for wall-hosted apertures
- `#hp-editor-wall-span`: `full`, `partial`, `to-end`;
  `#hp-editor-retainedStartM`, `#hp-editor-retainedEndM`
- `[data-hp-editor-readout="remaining-wall-span"]`
- `#hp-editor-new-opening-offsetM`, `-widthM`, `-heightM`, `-sillM`,
  `-headM`, `-openFraction`, `-hinge`, `-swing` for staged placement
- `[data-hp-editor-action="review-open-wall"]`, `"review-restore-wall"`,
  `"confirm"`, `"cancel-confirmation"`
- `[data-hp-editor-action="review-field-draft"]`, `"apply-field-draft"`,
  `"discard-field-draft"`, `"review-staged-draft"`, `"discard-staged-draft"`,
  `"review-owner-draft"` and `"discard-owner-draft"`

All stylesheet selectors are scoped to `hp-editor` classes and use the
application's existing theme variables and system-font stack.

## Selection, numeric edits and focus

Room, balcony, furniture, door, window and wall selections use the bridge's stable
`{kind, id}` reference. The object chooser is a click/keyboard alternative for
small or overlapping plan elements. Electrical selections are identified but
direct users to the separate Electrical workspace.

Selections from a stacked 3D view may belong to a non-active storey. A read-only
`getScenes()` lookup identifies that storey without switching floors or editing
its geometry. The inspector retains the shared selection ID, names its floor
and offers a button that focuses the ordinary active-floor selector. Choosing a
floor remains an explicit user action.

An empty inspector explains how to click a room, component or wall. Invalid
geometry, deleted IDs and unresolved opening hosts have explicit states. A
missing host disables opening edits without hiding the retained attachment.
The inspector displays matching scene diagnostics even when an unresolved
opening is excluded from active scene apertures but retained in the project.

- Room/furniture X, Y, width and depth are building-local **metres**.
- Enter, change or ordinary field blur commits a modified field, once. Typing
  alone does not execute geometry commands. Pointer navigation to an object,
  floor, toolbar action or workspace parks the draft instead of committing it
  merely because focus moved; shared request methods also retain pending inputs.
  Compatibility mouse focus events emitted after a touch `pointerup` use the
  same guard. Keyboard commits and ordinary field-to-field blur remain available.
  Escape discards a field draft.
- Empty, incomplete, non-finite, unit-bearing and out-of-range numbers are
  rejected before command execution. There is no implicit zero or clamping.
- Edits merge only the committed coordinate into the **latest** scene rectangle;
  unrelated coordinates changed by another control are not overwritten.
- Rejected bridge commands display their message locally and retain the draft.
- Same-selection scene events retain input DOM nodes, focus, caret and drafts.
  On an actual selection/type change or deletion, any focus inside removed
  property controls moves to the persistent inspector heading. Inspecting an
  object never automatically focuses a text field.
- Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y use bridge history only outside
  inputs, selects, textareas and editable content. Native text undo, arrow keys,
  Delete and composing input are not hijacked.

Controls use native buttons, labels, fieldsets and decimal-input-mode text
fields with strict numeric validation, visible focus
rings, local error feedback and live status messages. Confirmation panels are
in-app groups, not browser dialogs. Their Cancel button or Escape cancels the
pending action and returns focus to the available trigger. Successful deletion
returns focus to the persistent inspector heading even when a synchronous scene
refresh has already removed Confirm and the selected object's controls.
Failed/stale confirmations remain available for review or Cancel; a new
confirmation is not dismissed by completion of an older one.
No document-wide arrow/Delete or SVG pointer handlers are added.

### Pending inputs and conflict review

Every editable inspector field uses the existing `HomePlannerDrafts` registry,
scoped by **project / floor / collection / entity**. Room and furniture
coordinates, stair enclosure, bed direction/pin, door/window properties and floor name/height
retain independent field drafts. Wall connection, retained-end trim, new-door
and new-window forms have separate scoped entries even on the same wall.
Typing or staging is not an authored project revision.

Decimal text entry deliberately preserves incomplete strings such as `-`,
empty fields and rejected values: native `type=number` would sanitize some
of those strings when selection rebuilds the controls. Validation still rejects
nonfinite, unit-bearing and out-of-range values; it does not clamp or turn them
into zero. Same-selection refreshes retain DOM nodes, caret and native text
Undo. A successful field commit clears only that field, not pending sibling
coordinates or another owner's inputs. Explicit Apply can retry a rejected
field; Enter followed by change/blur does not repeat the failed attempt.

Drafts retain the original source value and, for hosted edits, the host geometry
and wall edit base. Changed sources produce an explicit conflict instead of
silently replacing current geometry. **Review current source/host** confirms
keeping the draft against the new base without authoring it; the ordinary
Apply/geometry-review action is still required afterward. Unchanged rectangle
coordinates continue to merge from the latest shared scene.

Selection/floor/project changes park drafts on their original owners. The
**Pending inspector inputs** disclosure exposes their values, including
unavailable/deleted owners, with individual Review and Discard actions.
Reviewing another floor only focuses the existing floor selector; it does not
silently switch. Discard buttons require confirmation; Cancel keeps the values.
Field Escape discards only that field. **Close placement · keep draft** hides
the staged aperture form without erasing it. Deletion of an object, a different
successful action and closing 3D do not discard unapplied inputs.

Persistence save status, replacement guards and before-unload protection see
these same registry entries, including parked drafts. They are session-only
inputs, **not** included in project JSON/browser saves and not durable backups.
Apply wanted inputs before saving. A failing draft observer is reported to the
console without starving later persistence observers or turning a completed
edit into a reported command failure.

## Components and physical partitions

### Rooms

**Delete room** opens a confirmation naming the selected room. Confirmation
issues one `delete-room` command with `confirmRemoval: true`; it decrements that
room type's quantity, removes its room-owned furniture/openings, and clears the
selection. Surviving room identities and saved positions remain unchanged.
Undo/Redo restores the complete edit, and other floors are unaffected.

Source IDs are not reused after a deletion. The optional per-floor
`legacy.roomIdentities` record retains active IDs and the next suffix so deleting
Bedroom 2 does not relabel Bedroom 3 or attach old records to a new bedroom.
Independent electrical, authored structure and annotation references remain
repairable, not automatically deleted/rehosted. An adjoining bathroom is not
silently deleted or reassigned; lost access remains an explicit layout issue.
Project JSON and local saves retain the same identity state.

Direct room/component/wall/opening commands verify that all unrelated room
IDs, clear rectangles and wall-centreline modules remain unchanged after the
adapter renders. A room move may change only its selected room footprint;
deleting a room may remove only that room. Unexpected regeneration/repacking
is rejected and the transaction rolls back rather than accepting a new layout.
Reserved staircase/lift moves may legitimately update host `usableRegions`,
net areas and physical wall cutouts without moving the host's editable
rectangle; those derived changes are not mistaken for a room re-layout.

Undo/Redo verifies the recorded room, balcony, furniture and aperture geometry
after restoration. A renderer that substitutes a newly packed suggestion
cannot silently replace the saved history snapshot; the current project,
selection and history entry remain available after a failed restore.
Re-entrant Undo/Redo from a command's render notification is rejected.

Room-sector preferences are suggestion-only: kitchen SE, bedrooms NE/NW and
bathrooms South/West do not add hard snapping or travel-path checks to manual
moves. Room position preferences are separate from a bed's actual head
polarity, which still supports all four stored directions.

### Staircase enclosure

Only staircase room selections offer **Open staircase / Enclosed stairwell**.
An absent `stairEnclosure` displays the legacy enclosed state without writing a
default into the project. An explicit selection sends
`{type:'update-room', id, rect:currentRect, stairEnclosure:value}`, with `value`
equal to `'open'` or `'enclosed'`, through the bridge as one reversible edit;
rendering does not change geometry.
The field uses the existing project/floor/room draft scope and source guards.
The bridge receiver must persist the per-room enclosure; the selector never
writes legacy request or saved-layout records directly.

Open mode omits automatic perimeter walls and the room door. Existing custom
opening records and metadata stay saved and may become unresolved; the selector
warns users to review their hosts. This is schematic enclosure intent, not
engineered stair, clearance or construction approval.

### Beds

The inspector displays the actual `headLocal` value and geographic bearing
derived from that value plus `scene.headingDeg`. It never infers a head from the
bed's aspect ratio, including square beds.

Selecting N/E/S/W submits `update-furniture` with the explicit `headLocal` and
`pinned: true`. The pin control shows manual/automatic-eligible state.
“Reorient head +90°” delegates to `rotate-furniture`; the bridge/model own
collision checks, packing and preservation of all four polarities.

### Balconies

The object chooser and the legacy plan's `selectSource('balcony', sourceId)`
resolve the same floor-namespaced `scene.balconies` entity as a 3D
`select({kind:'balcony',id})` pick. **Delete balcony** names the selected
balcony in an in-app confirmation, then executes
`{type:'delete-balcony',id,confirmRemoval:true}`. The bridge updates its
programme quantity and saved layout, preserving the surviving identities and
positions. Undo/Redo, JSON import and floor duplication retain the same IDs.
New empty floors have no balcony identities or balconies.

Index adapter integration uses `roomStableIds('balcony', count)` during
`deriveRoomGeometry`, including stable labels from the ID suffix. Replacing
an array element's pixels or regenerating `balcony-${index+1}` after deletion
does not satisfy this contract. The transaction rolls back if surviving
balconies cannot retain their IDs and rectangles.

### Doors and windows

Hinged-door controls use canonical opening start/end hinge endpoints and left/
right swing relative to the host wall direction. A small read-only sketch uses
`HomePlannerModel.doorGeometry`, not a second door geometry implementation.
Swing options identify the adjoining room when the shared model's open leaf
unambiguously lies inside that room. Otherwise canonical side labels remain.
Sliding doors retain their own semantics and never receive hinge controls.

Door width, wall offset, opening height and operating open fraction are editable
through `update-door`. When supplied by the model,
requested clear width and nominal leaf width appear as separate unverified/
schematic readouts. Schematic opening width is not certified clear passage.

Window offset, width, sill, head, height and open fraction are editable. Head height is
above this floor and translates into `heightM = headM - current sillM`; no
undocumented `headM` command is sent. Changing the sill preserves opening height.
Head/height edits must fit the actual host wall.

Open fraction ranges from 0 (closed) to 1 (fully open). It is not the drawing
angle; a quarter-circle preview does not declare a door operationally open.
Glazing is not automatically an open airflow aperture.

**Delete door/window…** uses `{type:'delete-opening', id}` for generated and
added records alike. It reviews the exact selected ID before executing; the
bridge suppresses the original input source IDs for both generated and added
openings, retaining their source records and existing edit metadata in the
project/backup. Merged source aliases and any fragments sharing those sources
are suppressed together; Undo/Redo restores/reapplies that intent.
Delete availability follows the bridge's classified, unprotected host and
current canonical-aperture requirements; closing an exterior opening is
allowed, unlike removing an exterior partition. `wall.removed` describes
masonry quantity: a full-wall ordinary aperture can remain editable/deletable
when no masonry survives. New aperture placement still requires surviving
masonry. The wall readout distinguishes this from partition removal and does
not offer Restore wall without an actual wall override or passage.
A missing/protected/unclassified host or an unresolved ordinary opening remains
unavailable; source records are retained for review.
The inspector does not erase meshes, invent a replacement opening or rehost
independent references. Review access and ventilation after deletion.

Selecting a wall in **either 2D or 3D** exposes **Add door…** and **Add
window…**. Those buttons reveal a staged metre-based form, not a pixels-only
placement mode. Dimensions are required; a door requires explicit hinge/swing
choices. Window head minus sill becomes the actual aperture height. Add is one
canonical command/Undo entry, and selects the new opening after verifying its
physical host interval. End, height and collision failures retain the draft
and the existing project; the command does not clear generated windows or
unrelated custom openings/furniture.

The shared inspector and bridge use the same canonical wall-hosted eligibility
for internal and exterior windows. The legacy room-edge palette is a separate
placement path and remains exterior-only. Existing imports and internal-window
records are unchanged; this does not introduce a schema migration or bypass
host, aperture-fit or overlap checks.

`roomApplySavedOpenings` must keep wall-hosted saved records outside its
legacy fraction/clamping and generated-window replacement branches, retain
them in `plan.customOpenings`, and call
`HomePlanner.prepareHostedOpenings(g,plan,cfg)` before `preparePartitions`
and `applyOpeningEdits`. That bridge helper projects only valid apertures
into the existing legacy door/window lists for downstream consumers; missing
hosts stay saved and diagnosed. The shared scene remains authoritative for
material and visual cutouts.

### Internal walls

**Delete internal wall…** is a direct selected-wall action, available from both
view selections. It reviews and submits the existing full-height `open-wall`
semantics; it is not structural demolition or arbitrary topology authoring.

The compact connection control offers **Full retained span**, **Partial ·
enter width**, and **To wall end · exact remaining span**. Partial spans
require deliberate offset/width values; blank fields do not acquire generated
defaults. To-end requires only offset and stores `toEnd:true`, recomputing the
remaining width when the effective host changes. The remaining-span readout
shows both available width and an intentionally retained fragment. A 3.7255 m
wall with 1 m offset therefore offers an exact 2.7255 m to-end opening; typing
2.7 m deliberately keeps 25.5 mm.

**Adjust retained wall ends within the original span** provides numeric
start/end trim controls in an optional disclosure. Offsets stay relative to
the original wall start; neither the wall origin nor adjoining rooms move.
Out-of-original-span and reversed ends are rejected. End cuts are physical
full-height passages, so they cannot leave a 2D/3D ghost pier. Openings and
independent attachments in removed material stay saved/unresolved for review,
not silently moved or deleted.

Review shows the exact span and selected wall ID before executing
`open-wall` or `trim-wall` with `confirmConceptual:true`. Restoration also
requires review and `confirmConceptual:true`; it removes the complete wall
override, including trims, restoring valid original opening sources.

Exterior, protected and unclassified walls cannot be opened here. Unknown
structural status is prominently unverified, **never evidence of safe
demolition**. Both confirmation paths require professional review of structural,
fire, acoustic, service and attachment implications. An internal connection is
not automatically an outdoor inlet. Functional room labels remain.

A project revision, active-floor, relevant selection or source-content change
invalidates an outstanding confirmation, including replacement with the same
project ID and revision. Geometry and attachment preservation/restoration remain atomic
bridge responsibilities; this module does not erase SVG strokes to simulate
wall removal.

## Independent floors

The tools operate only on `project.floors` and `activeFloorId`, never the opaque
legacy regulatory controls:

- Select: `select-floor`.
- Add empty layout: `add-floor`, without copying an existing floor.
- Duplicate: `add-floor` with the exact active `copyFromId`.
- Rename / storey height: `update-floor` with one validated property.
- Remove: explicit in-app confirmation followed by `delete-floor`. The last
  floor is protected both by the UI and bridge.

Displayed elevation is building base elevation plus the heights of preceding
ordered storeys. Changing storey height does not change room ceiling height.
All heights/elevations remain assumed preview inputs, not surveyed data or
structural design.

### Regulatory allowance context

The shared model supplies additive read-only `scene.regulatory` metadata:

```text
{
  allowedFloors: number | null,
  basis: string,
  source: 'legacy-optimizer',
  plateId: string | null,
  selectedHeightM: number | null,
  floorToFloorM: number | null,
  stiltParking: boolean | null
}
```

The editor reads `allowedFloors` and `basis`. Its primary label explicitly says
**optimizer floor allowance estimate**, displays the actual editable count and,
when exceeded, the number of excess schematic floors. Study layouts remain
editable; being within the numeric allowance is explicitly not construction
approval.

The model's basis identifies the legacy optimizer's selected plate, height,
road-cap and TDR inputs. Its habitable-floor estimate excludes stilt parking and
is not independently validated planning permission. The editor displays that
basis rather than presenting an unqualified legal or structural conclusion.

When there is no valid scene or the metadata is absent, the tools explicitly
state that the allowance is unavailable. They do not read `project.legacy`, infer
a cap from existing floor count, or scrape another control's text. The exported
pure `floorAllowanceNotice(count, {allowedFloors, basis})` handles exceeding,
within-allowance and unavailable cases without implying safe/approved floors.

## Validation

Run the existing Node built-in runner:

```powershell
node --check .\planner-editor.js
node --test tests\planner-editor.test.cjs tests\planner-editor-r0.test.cjs tests\planner-drafts.test.cjs tests\planner-3d.test.cjs tests\planner-phase1-regressions.test.cjs
```

The helper tests cover strict number parsing, immutable rect updates, exact
selection identities, all bed polarities across cardinal headings, door/slider
commands, window head translation, wall protection and span validation, ordered
floor elevations, last-floor protection and text-safe keyboard shortcuts.
The mounted R0 tests use the real bridge/model with a disposable in-memory
adapter: all owner drafts, rejected fields, source conflicts, canceled discard,
same-ID replacement/remount, one-action commits, shared 3D requests/history,
inactive floors, camera retention and lifecycle cleanup. Local vendored Three.js
raycasts additionally cover balcony selection in floor-local and registered
site frames at rotated headings. Node DOM doubles are not native-input,
assistive-technology or real-GPU browser validation.

The focused native interaction runner serves production files unchanged on an
ephemeral loopback port and closes its disposable browser contexts afterward:

```powershell
node tests\planner-editor-interaction-browser.cjs
```

Set `HOMEPLANNER_PLAYWRIGHT_MODULE` to an existing Playwright or Playwright Core
installation; no install step is needed. The optional
`HOMEPLANNER_BROWSER_CHANNEL` selects an installed browser (default `chrome`).
The runner uses trusted mouse clicks and native touch taps, verifies the
touch-pointerup/compatibility-mousedown ordering, retained drafts after Cancel,
subsequent keyboard/ordinary-blur commits, real room/opening deletion focus,
Undo and failed source-review focus. It does not synthesize DOM pointer order,
replace production scripts, or use the user's live project/profile.

The direct-action slice adds:

```powershell
node --test tests\planner-direct-actions.test.cjs tests\planner-editor.test.cjs tests\planner-bridge.test.cjs tests\planner-model.test.cjs
```

`tests\planner-direct-actions-browser.cjs` runs a local fixture server and a
fresh browser context, never the user's shared page/storage. It exercises
real staircase pointer dragging with a non-mutating preview, one completed
gesture, visible canvas Undo/Redo and unchanged sibling room footprints;
real SVG wall selection, exact-to-end material, retained ends, door creation,
production 3D canvas raycast selection followed by window creation, physical
wall deletion, balcony Undo/Redo/import and inactive-floor read-only UI. Supply
the existing isolated Playwright installation via
`HOMEPLANNER_PLAYWRIGHT_MODULE`. The optional
standalone `browserSmoke` helper in `tests\planner-editor.test.cjs` exercises
isolated inspector fixtures. Production acceptance must serve the actual,
unmodified `index.html`; missing loader/action hooks are failures, not hunks
to inject into the served response. The production page must load
`planner-drafts.js` before all inspector/persistence/workbench consumers.

### Rotation adapter integration

`rotate-furniture` remains the single bridge command for both views and one
Undo entry. The legacy rotation helper should test the pivot-centred rotated
candidate first, then seek the nearest valid destination in the same room
when blocked. Build candidate X/Y coordinates from the room bounds, the
clamped pivot position, and the edges of other furniture plus
`roomFurnitureClearances` (including full service reservations and door
sweeps). For each blocker, the useful contact coordinates are its near edge
minus the rotated size and its far edge. Combine and deduplicate in-bounds
coordinates, order by squared distance to the pivot candidate with stable
X/Y tie-breakers, and validate through `roomEditableError` (or
`roomFurnitureCandidateValid` against a plan excluding only the rotating
item). Include current placement/wall candidates as appropriate for the
existing door-sector screening. Never validate the travel path.

Do not mutate or commit while searching. Commit the first accepted
destination once, retaining source ID, room, pin state and actual bed
head progression. If the bounded search finds no valid destination, report
that limitation and retain the entire old layout; do not promise an
exhaustive packing/accessibility solver or silently move other furniture.

`tests\planner-editor.test.cjs` also exports the optional self-contained
`browserSmoke(page, repositoryDirectory)` runner for the existing Playwright
environment. It creates and closes its own browser page, uses a contract-shaped
in-memory bridge fixture, and adds no npm dependency or test server. It checks
actual initialization, focus/draft preservation, single commits, displayed
errors, component controls, safety confirmations, floor operations, history
shortcuts, invalid/deleted/unresolved selection, pane moves and a narrow viewport.

Full packing, 64-way door geometry, physical attachment reconciliation and real
native-fullscreen integration remain in coordinator/model integration tests;
the editor smoke fixture does not claim to validate those implementations.

## 3D viewport styling

The optional 3D inspector scopes its styles to the shared `.hp3d` mount class,
not the classic page's `#planner3d` ID. Native and classic hosts therefore share
a bounded viewport; the canvas backing-buffer size cannot grow its container.
The viewport is 480 px high on desktop and 360 px on narrow screens, with
width constrained to its container. Rotate and Pan choose the one-pointer
drag/touch mode; Zoom buttons, wheel/pinch and Reset view remain available.
These camera changes do not author geometry or add project history.
