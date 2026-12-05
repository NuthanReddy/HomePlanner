# Circulation, openings, and components

## Internal access model

The planner creates an access graph after room placement:

- Living and Dining are distinct room types. Existing combined rooms remain
  Living without automatic splitting or geometry changes.
- Living or Dining receives the dwelling entrance.
- Ordinary rooms connect to Living or Dining or a reachable internal
  passage/flex space.
- The perimeter corridor is entry-only for the dwelling; it is not used as a
  fake detour to make internal rooms appear connected.
- The first bathroom uses shared access and must open to reachable internal
  passage/flex space; all bathrooms remain ordinary bathroom requests.
- Later bathrooms are assigned one per bedroom as ensuites.
- A bedroom receives at most one ensuite.
- Requests above one shared-access bathroom plus one per bedroom remain unplaced and
  are reported.
- Lifts and stairs can move inside the dwelling and reserve footprints within
  ordinary rooms. Their full wall-inclusive footprints are removed from host
  usable floor regions and cannot overlap another service reservation.
- Corridors are optional room-library addons, initially absent. Click or drag
  **Corridor** to add one without moving existing rooms; use the ordinary
  move, resize, numeric inspector and delete controls. A corridor has no
  generated enclosure of its own. Existing external perimeter bands remain
  separate saved settings; new projects default those bands to zero.
- New stairs require a corridor and a positive supplied entry-approach depth.
  Their short entry end snaps to a corridor edge with the whole approach inside
  its clear footprint. A connected corridor is not proof of a reachable escape
  route: the access graph also checks its internal connection.
- Moving a corridor carries its attached stairs by the same offset in one Undo
  step. Previews do not edit either object; cancellation or a blocked group
  destination retains both. Resizing cannot strand an attached stair.
- Deleting a corridor keeps its stairs, unresolved corridor references and
  missing-access warnings. Add a replacement corridor and drag the stair onto
  it to reconnect. Undo restores the original connection. Existing unflagged
  stairs keep free placement; lifts remain freely placed. Shafts, floor
  openings, landings and compliant escape routes still require professional design.
- New lift proposals prefer the side of a staircase's bounded entry approach.
  The full footprint cannot block that approach. An advisory side guide and
  an entire generic circulation flex-space are not hard exclusion regions. Move/resize rejection
  preserves the old plan and does not shift another room or passage to make
  space. Manual non-adjacent positions remain available where valid.
- New open stairs have no generated room door or masonry enclosure. Older
  saved enclosures remain until an explicit property edit; independent door
  and wall references remain saved if the enclosure changes. The plan's
  flight/landing/UP symbol is schematic, not an engineered stair schedule.

Shared-wall openings use the actual overlap segment. Small gaps up to one
internal-wall thickness may be bridged when packing has left a wall module
between otherwise adjacent spaces.

## 3D walkthrough and presentation

The optional 3D view uses the current compiled active-floor geometry. Guided
travel, room-legend selection and previous/next stops follow collision-checked
routes through floor-level door/passage apertures, including intermediate
rooms. Windows, unresolved openings, raised/low apertures, furniture and full
lift/stair footprints block camera travel. No available route pauses the tour
with an explicit message rather than crossing a wall or teleporting. WASD
movement uses the same segment checks. Empty usable regions are not room stops.

Travel eases in/out with a maximum 0.8 m/s camera speed, stationary eased turns
and 2.4-second room pauses. Pausing mid-route retains the destination; resuming
replans from the current camera position. A project refresh cancels the old
animation and rebuilds routes; a camera position invalidated by an edit exits
walkthrough. Camera padding and 1.8 m passage height are visual-navigation
defaults, not human-clearance standards. Door apertures are assumed open for
navigation; saved door operation remains unchanged.

Wood, stone, plaster and upholstery are deterministic local presentation
textures, not saved material specifications. Rounded furniture, door panels,
handles and window mullions are illustrative details tied to existing object
IDs, not new authored objects. Studio reflections, neutral fill and softened
shadows improve inspection; they do not calculate indoor illumination.
The current plan, exact usable-floor fragments, opening hosts, operating
fractions, storey elevations, selection and shared editing commands remain
authoritative. Closing 3D releases textures and studio render targets.

## Furniture components

| Component | Allowed rooms | Editing |
|---|---|---|
| Bed | Bedroom | Move, rotate, delete |
| Cupboard | Bedroom, living | Move, resize, rotate, delete |
| Sofa | Living | Move, rotate, delete |
| Dining table | Dining, living, kitchen | Move, rotate, delete |
| Study table | Bedroom, living | Move, rotate, delete |
| Chair | Dining, living, bedroom, kitchen | Move, rotate, delete |
| Kitchen counter | Kitchen | Move, resize, rotate, delete |

New-item dimensions are read when the item is added. Changing a component
default does not resize furniture already on the plan.
Rotation first tries the current centre. If blocked, it searches valid
same-room positions based on room/obstacle edges and door-sweep boundaries,
keeping the swapped dimensions and the requested head direction. It does not
rotate only in place or change another component to make room. No valid found
placement leaves the original item intact. Rotation/repositioning is one
Undoable edit.

## Doors and windows

The older room-edge door/window components are dragged to a room wall and
snapped to the nearest valid segment. Their placement rules are:

- Custom doors require a valid internal or access relationship.
- Custom windows are restricted to exterior room walls.
- Window width/height and door width come from the active component controls.
- A custom window replaces generated windows for that room so manual or
  checklist-driven exposure decisions remain authoritative.
- Custom openings survive re-rendering in the current in-memory layout.
- Each custom opening has an SVG delete control.

The shared inspector and 2D/3D **Add door / Add window** actions use the
separate canonical wall-hosted path. It supports eligible internal or exterior
walls, exact offset/width/sill/height and the existing host-role/overlap guards;
do not apply the older palette's exterior-only window rule to that API.
Generated and added openings share the same selected-opening Delete action.
Deletion suppresses their effective geometry while retaining sources and
prior edits for Undo and JSON restoration.

Window targets use effective openable area:

| Window type | Operability |
|---|---:|
| Casement | 90% |
| Two-pane sliding | 50% |
| Three-pane sliding | 67% |

Gross glazing area and effective openable area are reported separately.

## Open-plan connection

The **Open-plan connection** component represents a deliberate wall opening,
not a door leaf.

Valid direct use:

- Remove the shared partition between living/dining and kitchen.
- Open a room partition onto a usable internal passage/flex space.

If living and kitchen face the same internal passage instead of sharing a wall,
the planner creates a grouped pair of passage-facing openings so the three
spaces read as one open-plan zone. Deleting either member restores the complete
group. Exterior walls cannot be removed.

## Keyboard and pointer controls

- Drag a room/component to preview its destination, then release to commit.
  Objects may cross blocked intermediate positions; only the final position
  is committed. Invalid destinations or cancellation retain the old placement.
- Drag a room edge, cupboard edge, or kitchen-counter edge to resize.
- Use arrow keys for incremental movement.
- Use Shift+arrow on resizable furniture to resize.
- Press `R` on furniture to rotate 90 degrees.
- Press Delete/Backspace on deletable furniture or custom openings to remove.
- Use the red SVG control to delete and the blue control to rotate.

"Clear added components" removes custom furniture, doors, windows, and wall
openings while leaving the requested room program available for regeneration.
