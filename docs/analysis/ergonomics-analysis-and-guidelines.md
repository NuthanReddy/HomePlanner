# HomePlanner Ergonomics Analysis & Residential Guidelines

> **Scope & Evidence Boundary:** This document audits HomePlanner's existing **Analyze → Ergonomics** subsystem (informed by an independent code-level review on `python-react-platform`) and defines a primary-source-grounded framework for daily residential activity ergonomics, electrical-point ergonomics, and the prioritized engineering roadmap.
>
> **Important disclaimer:** Spatial screening, clearance checks, and household plug budgets are design-decision aids — **never** clinical advice, code compliance, electrical safety, fire-egress approval, or accessibility certification. Missing dimensions, elevations, door-hardware thicknesses, and appliance specs must remain explicit **unknowns** rather than assumed passes.

---

## 1. Independent Audit of Current HomePlanner Ergonomics

An independent code-level audit of `src/platform/analysis-ergonomics.ts`, `src/platform/ErgonomicsStudy.tsx`, `src/platform/ergonomics-study.css`, `electrical-planner.js`, and `docs/analysis/ergonomics.md` reproduced **seven concrete defects** that should be resolved before expanding activity scoring:

| # | Severity | Location | Defect & Reproduced Behavior | Required Fix |
|---|---|---|---|---|
| **1** | **High** | `src/platform/analysis-ergonomics.ts:176–188, 212–223, 272–295` | **Zero-metre routes & discontinuous sequences:** Any free cell touching any edge of an object counts as an access point. A single large cell touching two objects 4.5 m apart returned `0.00 m` and 1 point. Consecutive legs pick access sides independently, allowing a sequence to arrive on the left of a wall-to-wall wardrobe and depart from its impassable right side. | Separate **point connectivity**, **use-face distance**, and **continuous multi-leg sequence**. Suppress distance when use faces are unknown; anchor routes to reachable use-face points and carry arrival component/position into the next leg. |
| **2** | **High** | `src/platform/analysis-ergonomics.ts:95–113, 261–270, 299` | **Over-broad role matching across rooms:** Mixing type and free-text label with floor-wide uniqueness let a composite `kitchen-counter` label resolve both `prepare` and `cook` (producing a `0 m` leg, contradicting `docs/analysis/ergonomics.md`), let a bathroom `wash-basin` resolve food washing, and let a kitchen cupboard resolve bedroom clothes storage. | Resolve roles only from explicit user binding, explicit electrical/device activity links, or compatible typed objects **in the matching activity context**. Keep food wash, personal wash, clothes storage, and tool storage strictly separate. |
| **3** | **High** | `electrical-planner.js:387–392, 500–512, 598–610` | **Assumed orientation treated as observed geometry:** Headboard checks and bedside suggestions accept `headLocal` even when `planner-model.js` sets `headDirectionAssumed: true`. Door-latch suggestions similarly ignore `handingAssumed` and `clearWidthVerified`. | Require confirmed polarity/handing for side-specific conflict/clear findings; report unconfirmed orientation explicitly and include confirmation flags in the geometry fingerprint. |
| **4** | **Medium** | `src/platform/analysis-ergonomics.ts:261–274, 299–305` | **Floor-wide override hijacks per-instance flows:** `resolve` checks floor-wide mapping before the pinned instance, so mapping `bed = Bed A` silently rewrote both "Bed A" and "Bed B" flows to end at Bed A while retaining the old flow label. | Keep the named flow instance authoritative; scope overrides for supporting roles to `(floor, flowInstanceId, role)`. |
| **5** | **Medium** | `electrical-planner.js:329–346, 464–484` | **Concave L-room face mismatch:** `resolveAnchor` selects the room-facing wall side using `room.rect` centre, which can fall in the empty notch of an L-shaped room, flagging a valid inward-facing socket as `room-face-mismatch`. | Test local wall-face normal contact against `room.usableRegions` directly; report ambiguous contact as unknown rather than using bounding-box centre. |
| **6** | **Medium** | `electrical-planner.js:458–465`; `scripts/design-runtime-host.js` | **False `suggestion-stale` on fresh AI plug points:** Generated points using `origin.kind: 'suggestion'` without a baseline `geometryFingerprint` triggered `suggestion-stale` immediately on an unchanged scene. *(Baseline fingerprint recording added in `scripts/design-runtime-host.js`.)* | Always record `geometryFingerprint` at generation/acceptance time; treat absent legacy baselines as **baseline unknown** rather than changed geometry. |
| **7** | **Medium** | `src/platform/ErgonomicsStudy.tsx:144–182`; `src/platform/analysis-ergonomics.ts:152–159` | **Stale disclosures & raised-opening map mismatch:** When geometry becomes stale, the map hides but operating-envelope and electrical disclosure tables stay readable without a stale marker. Meanwhile the map cuts a white gap for every non-window opening even when the router blocks raised passages. | Gate all result tables and disclosures on the captured snapshot key (or label them explicitly historical); render only solver-admitted ground-level portals as traversable gaps and depict raised openings distinctly. |

---

## 2. Primary Reference Framework & Jurisdiction Boundaries

All dimensional targets in HomePlanner ergonomics distinguish **user-supplied household targets**, **design-planning guidelines**, and **jurisdiction-specific accessibility standards**. Never transplant one country's regulatory number as a universal residential code rule.

| Reference | Scope & Applicability | Key Ergonomic Principles Used | Explicit Limitations |
|---|---|---|---|
| **MoHUA Harmonised Guidelines & Standards for Universal Accessibility in India (2021)** | Indian accessible-environment guidance (RPwD framework). | Clear door opening target **900 mm** (800 mm minimum retrofit; typically requires ~1000 mm door leaf because frame/stops/hinges consume 50–90 mm); latch-side pull clearance **450–600 mm**; turning circle **1500 mm** (1200 mm working approach); bevelled thresholds `<= 12–15 mm`; comfortable operable control band **900–1100 mm** for switches and `>= 400–500 mm` for sockets; frequently used storage **400–1200 mm**. | Applies to accessible design contexts; private-dwelling legal applicability varies by municipal building rules. Do not claim statutory compliance from spatial screening alone. |
| **ISO 9241-5:2024** (*Ergonomics of human-system interaction — Part 5: Workstation layout and postural requirements*) | International workstation & VDT postural principles. | Accommodate posture variation (upright, leaning, reclined, standing); adequate leg/knee/foot volume; display positioning to avoid sustained neck rotation and glare; clear reach envelopes for input devices. | Guiding principles for design/procurement; user anthropometry and task mix must be supplied for exact sizing. |
| **OSHA / NIOSH Computer Workstation eTool** | Occupational workstation guidance (US). | Minimum monitor viewing distance **20–40 in (0.51–1.02 m)**; top of screen at or slightly below eye level (10–15° downward gaze); dual monitors matched in height/distance (primary centred if asymmetric, or symmetric V-angle if balanced); under-desk knee depth `>= 17.6 in (0.45 m)`, foot depth `>= 24 in (0.61 m)`, knee width `>= 20.8 in (0.53 m)`; position screens perpendicular to windows to mitigate direct/reflected glare. | Occupational guideline, not Indian residential code; screen glare also depends on glazing, blinds, and sun angle. |
| **NKBA Kitchen & Bath Planning Guidelines (2021 / 2022)** | Residential kitchen & bathroom planning heuristics (North America). | Work aisle `>= 42 in (1.07 m)` for one cook, `>= 48 in (1.22 m)` for two cooks; landing areas: sink **24 in + 18 in (0.61 m + 0.46 m)**, cooktop **15 in + 12 in (0.38 m + 0.30 m)**, refrigerator **15 in (0.38 m)** adjacent or across, oven **15 in (0.38 m)** clear of walkway; cooktop-to-hood clearance `>= 24 in (0.61 m)` (check manufacturer specs); work triangle sums & unobstructed legs. | Industry planning guidelines, not local statutory codes; Indian wet/heavy cooking also adds chimney ducting, gas-cylinder/piped-gas clearance, and spice/vessel storage needs. |
| **US Access Board — ADA Guides (Ch. 3 Operable Parts, Ch. 4 Entrances/Doors)** | US federal accessibility guide (methodological reference). | Clear opening is measured with the door at 90° between door face and opposite stop — never nominal leaf width; reach must be evaluated at the **operable part** with actual forward/side approach and obstruction depth (counter, bed, desk). | US-specific jurisdiction; used strictly for measurement methodology, never imported as Indian residential legal minima. |
| **W3C/WAI WCAG 2.2 (SC 2.5.7 Dragging Movements & SC 2.1.1 Keyboard)** | HomePlanner UI & interactive editor ergonomics. | Every drag operation must have a single-pointer non-drag alternative (click-to-place + numeric inspector); keyboard navigation must preserve text-entry shortcuts and focus order. | Applies to UI interaction quality; does not imply physical building accessibility. |

---

## 3. Residential Daily Activity Ergonomics Catalogue

HomePlanner should evaluate **real daily residential activities** as complete operational sequences (use posture + operating envelopes + carried loads + electrical access), not merely disconnected point-to-point walks.

### 3.1 Office Work / Work-From-Home
* **Typical sequence:** Enter workspace → pull out chair → sit/adjust dual monitors → power on PC/dock/peripherals → reach reference/storage → stand/exit without colliding with bed/door.
* **Key furniture & household target:** **3 × 5 ft (0.914 × 1.524 m) desk**, **two arm-mounted monitors** (desk-clamped to free surface depth), and an **ergonomic swivel office chair**.
* **Geometric & ergonomic checks:**
  1. **Desktop fit:** Verify authored desktop dimensions against the user's `5 × 3 ft` target (flag compact fallbacks like `4.5 × 2.5 ft` explicitly).
  2. **Chair pull-back & swivel zone:** Reserve `>= 0.90 m (3 ft)` behind the desk working edge for seated pull-back + swivel, and `>= 1.15–1.20 m` if a circulation path passes behind the occupied chair.
  3. **Door swing & bed conflict:** Verify room door sweep and adjacent bed/wardrobe edges do not collide with the occupied chair zone.
  4. **Monitor viewing & daylight glare cue:** Screen orientation should preferably sit **perpendicular to windows** (neither facing direct exterior glare nor putting a bright window directly behind the user reflecting off glossy screens). Note: geometric window alignment is a glare cue, not measured photometric glare.
  5. **Cable & power access:** **3 dedicated plug points** (monitors/PC, dock/laptop, peripherals/task lamp) hosted on the wall immediately behind or beside the desk, clear of chair wheels and crossing walkways.

### 3.2 Cooking & Food Serving
* **Typical sequence:** Store groceries (Fridge / Pantry / Store Room) → retrieve ingredients → wash (Sink) → chop/prep (Counter frontage) → cook (Stove / Chimney / OTG oven / Air fryer / Rice cooker / Mixer grinder) → plate & carry hot dishes to Dining → return soiled cookware to Sink.
* **Appliances covered:** **Fridge**, **Stove (4-burner hob)**, **Chimney**, **OTG oven**, **Air fryer**, **Rice cooker**, **Mixer grinder**.
* **Geometric & ergonomic checks:**
  1. **Work aisle & multi-person clearance:** Minimum **1.07 m (3.5 ft)** clear aisle for one cook; **1.22 m (4.0 ft)** for two cooks or pass-behind circulation.
  2. **Unobstructed work triangle & landing space:** Fridge ↔ Sink ↔ Stove should be reachable without crossing main thoroughfare or colliding with an open fridge/OTG door. Preserve heat-safe landing frontage beside Stove, OTG, and Air fryer.
  3. **Countertop appliance zoning & thermal/steam clearance:**
     - **Chimney** aligned vertically above **Stove** with manufacturer clearance (`~0.65–0.75 m` above gas burners).
     - **OTG oven** and **Air fryer** need rear/top heat-exhaust clearance and safe front pull-open zone (never opening directly into a narrow doorway).
     - **Rice cooker** needs unobstructed overhead steam clearance (avoid placing directly under low wall-cabinet undersides).
     - **Mixer grinder** needs stable dry prep counter near a reachable switched socket, away from open flames and water splash.
  4. **Fridge door swing & Dining fallback:** Verify `>= 0.90 m` front clearance to open fridge doors fully (and pull crisper drawers out). If Fridge sits in Dining, verify carry distance to Kitchen prep counter and non-interference with pulled-out dining chairs.
  5. **Kitchen/Dining appliance power:** **5 appliance plug points** distributed across Chimney/Stove ignition, OTG oven, Air fryer, Rice cooker, and Mixer/Fridge (with high-load qualitative tagging for OTG/Air fryer requiring dedicated circuit review by an electrician).

### 3.3 Freshening Up (`Bathing → Getting Dressed → Getting Ready`)
* **Typical sequence:** Enter bathroom → bathe/shower (wet zone) → towel dry (transition zone) → exit bathroom to bedroom/dressing area → access wardrobe/drawers (getting dressed) → mirror / grooming / vanity (getting ready) → exit to living/work.
* **Geometric & ergonomic checks:**
  1. **Wet-zone vs dry-zone separation:** Separate shower/bathing footprint from WC and wash basin so daily handwashing/brushing does not force walking through wet floor.
  2. **Master bathroom sizing & ensuite priority:** The **Master Bedroom's attached bathroom** should generally be the largest bathroom on the floor to comfortably separate wet shower, WC, and vanity zones.
  3. **Fixture standing & door clearances:**
     - Wash basin front standing clearance `>= 0.75–0.90 m`.
     - WC front clearance `>= 0.60–0.75 m` and side centreline clearance `>= 0.38–0.45 m`.
     - Bathroom door swing must not trap the user against WC, basin, or shower partition.
  4. **Bath → Wardrobe → Mirror continuity:** Measure continuous dry travel from the ensuite bathroom doorway to the bedroom wardrobe working face (`>= 0.90 m` door/drawer opening strip) without weaving through a public hallway.
  5. **Visual privacy screen:** Check sightlines from main entrance/living doorway into the bath-to-wardrobe path under open/ajar bedroom door states (reported as sightline cue when door states are specified).
  6. **Ventilation & wet-area electrical safety:** Bathrooms must have an exterior wall for exhaust/ventilation; any geyser/exhaust/shaver electrical point stays under mandatory **wet-area professional review**.

### 3.4 Cleaning & Maintenance
* **Typical sequence:** Retrieve broom / mop / bucket / vacuum from **Store Room** (or utility closet) → carry through doorways & turns → sweep/vacuum every room (including along walls, corners, and around/under furniture) → empty/wash mop → return tools to Store Room.
* **Geometric & ergonomic checks:**
  1. **Tool storage accessibility:** Store Room door (`>= 0.75 m` aperture) must open cleanly without blocking circulation and provide reachable shelf/floor space for long-handled mops/vacuum.
  2. **Sweep-head & turn clearance:** Identify narrow dead traps (`< 0.30–0.45 m` gaps between wardrobe/bed/wall or sofa/wall) where a mop head or vacuum nozzle cannot enter, causing permanent dust traps.
  3. **Under-furniture clearance (explicitly bounded):** Under-bed and under-sofa cleaning depends on actual underside clearance height and leg spacing — report as **unknown** unless furniture underside height is supplied.
  4. **Corded vacuum power reach:** Check whether every room's usable floor lies within a configurable vacuum cord radius (e.g., `5–7 m` along walkable paths, never through closed walls) of an accessible, non-blocked general wall socket (outside behind-TV/behind-bed obstructions).

### 3.5 Washing Clothes / Laundry
* **Typical sequence:** Collect hamper from bedrooms/bathrooms → carry to washing machine / utility zone → open washer door/lid & load → transfer heavy wet laundry basket → carry to drying balcony / open verandah / utility line → return folded laundry to wardrobes.
* **Geometric & ergonomic checks:**
  1. **Carried-load passage width:** Carrying a laundry hamper requires `>= 0.80–0.90 m` clear passage and comfortable 90° turns without bumping door frames or sharp counter corners.
  2. **Washer loading & door/lid envelope:**
     - Front-load washer: `>= 0.95–1.10 m` front clearance for door swing + kneeling/bending stance + basket set-down.
     - Top-load washer: unobstructed vertical lid lift clearance (no low wall cabinets or shelves directly above).
  3. **Drying route & threshold access:** Verify walkable connection to drying balcony or open verandah when present; flag missing threshold step/drainage info explicitly.
  4. **Wet-appliance electrical & plumbing separation:** Flag dedicated appliance plug + water supply/drainage review (never assume safe wet-zone spacing without electrician/plumber sign-off).

### 3.6 Sleeping, Bed-Making & Bedroom Circulation
* **Typical sequence:** Enter bedroom → walk to sleeping side → plug in phone/lamp → sleep → make bed from sides/foot → access wardrobe.
* **Geometric & ergonomic checks:**
  1. **Bed head orientation preference:** Support configurable geographic head direction preference — default **`South > East > West > North`** (mapped through plot road frontage so true geographic cardinal directions are honored, never screen-up assumptions).
  2. **Side & foot circulation:** Target `>= 0.60–0.75 m` on primary sleeping sides (minimum `>= 0.50 m` tight side) and `>= 0.75–0.90 m` at foot of bed for bed-making and clear passage.
  3. **Wardrobe opening strip:** `>= 0.90 m` clear strip in front of hinged wardrobe doors (or `>= 0.75 m` for sliding wardrobes) clear of bed corners and office chair.
  4. **Bedroom power (4 plug points total):** When a workstation is present in the bedroom, allocate **3 workstation plugs + 1 bedside plug = 4 total**; otherwise allocate **2 opposite-side bedside plugs + 2 general bedroom plugs = 4 total**.

### 3.7 Dining & Meal Service
* **Typical sequence:** Carry hot dishes from Kitchen → set Dining table → pull out chairs & sit → pass behind seated diners → clear dishes back to Kitchen sink.
* **Geometric & ergonomic checks:**
  1. **Chair pull-back & pass-behind:** `>= 0.75–0.90 m` from table edge to wall/obstacle to sit and push back; `>= 1.05–1.20 m` where another person must walk behind a seated diner.
  2. **Kitchen-to-Dining serving path:** Direct, unobstructed route with minimal sharp turns and zero crossing through bathroom/bedroom thresholds.

### 3.8 Living Room, Media & Socializing
* **Typical sequence:** Enter from Main Entrance → sit on Sofa → watch TV / socialize → charge devices / use floor lamp → circulate to bedrooms/dining/kitchen.
* **Geometric & ergonomic checks:**
  1. **Sofa-to-TV sightline & distance:** Clear direct sightline from Sofa seating edge to opposite TV wall (`~2.0–3.5 m` typical residential viewing range depending on screen size), avoiding main circulation cutting directly between viewer and screen where possible.
  2. **Window reflection cue:** Flag direct window opposite TV screen as a potential glare cue.
  3. **Living power (5 plug points total):** **3 plug points behind/at the TV unit** (TV display, media/set-top box, soundbar/router) + **2 sofa/general plug points** (accessible without dragging cords across the main living walkway).

### 3.9 Main Entrance, Drop-Zone & Egress
* **Typical sequence:** Approach from open front verandah/corridor (or stair/open lift) → unlock & swing Main Entrance door → step inside with groceries/bags → reach light switch on latch side → drop keys/footwear → enter Living.
* **Geometric & ergonomic checks:**
  1. **Door sweep & threshold clearance:** Unobstructed interior landing inside the entrance door (`>= 1.20 × 1.20 m` desirable); door swing must not strike sofa, TV console, or partition corner.
  2. **Ground-floor verandah continuity:** Open front verandah on ground floor stays free of unnecessary perimeter railings for open approach, while upper-floor open edges keep schematic guarding.
  3. **Latch-side switch reach:** Primary entrance light switch belongs on the **confirmed latch side** of the entrance door, never trapped behind an open door leaf.

### 3.10 Multi-Floor, Staircase & Open-Lift Circulation
* **Typical sequence:** Arrive at external/internal staircase or open lift → wait/enter from corridor → ascend/descend to upper floor → step onto upper corridor/verandah.
* **Geometric & ergonomic checks:**
  1. **Dedicated non-overlapping footprints:** Staircase and open lift occupy dedicated clear spaces beside the corridor (never carved inside bedrooms/living), with clear entry frontage (`>= 0.91 m / 3 ft` corridor approach).
  2. **Vertical circulation boundary:** Stair/lift footprints never prove engineered riser/tread geometry, headroom, handrail continuity, or shaft clearances — flag these as architectural/structural design items.

---

## 4. Electrical Points as First-Class Ergonomic Contributors

Electrical placement directly drives everyday physical comfort, posture, safety from tripping, and workspace usability. In HomePlanner, **`electrical-planner.js` remains the single authority** for point anchors, wall-face resolution, and electrical findings, while **Ergonomics consumes structured electrical evidence** to score activity usability.

### 4.1 Household Plug-Point Targets (Configurable Household Budgets, Not Legal Minima)

| Space / Activity | Target Plug Count | Functional Allocation | Ergonomic Failure Modes to Detect |
|---|---|---|---|
| **Workstation (each)** | **3** | 1. Dual monitors / PC<br>2. Dock / laptop charger<br>3. Peripherals / task lamp | Fewer than 3 power points assigned; socket behind inaccessible desk leg or blocked by chair; cord crossing room walkway; missing operable height. |
| **Kitchen / Dining Appliances** | **5** | 1. Chimney & Stove ignition<br>2. OTG oven *(high load)*<br>3. Air fryer *(high load)*<br>4. Rice cooker & small prep<br>5. Fridge & Mixer grinder *(in Kitchen or Dining)* | Countertop appliances forced onto one overloaded corner; cord crossing stove flame or sink water; socket trapped behind deep fridge without unplugging clearance; missing high-load circuit review flag. |
| **Bedroom (each)** | **4 total** | *With workstation:* **3 workstation + 1 bedside**<br>*Without workstation:* **2 opposite-side bedside + 2 general** | Over-counting 7 plugs when a workstation is inside a bedroom; both "bedside" plugs clustered on one side of the bed; plug blocked by headboard (`headLocal`) or wardrobe. |
| **Living Room** | **5 total** | **3 at TV unit** (TV, set-top/media, soundbar/router)<br>**2 sofa / general** (charging, floor lamp, vacuum) | Missing TV cluster forcing power-strip clutter; general plug blocked behind sofa back; extension cord crossing main entrance-to-living path. |

### 4.2 Four Ergonomic Dimensions of Every Electrical Point

1. **Funnel Transparency (`requested → recorded → host located → access assessed`):**
   Never collapse plug checks into a single "5/5 pass" badge. Report:
   - *Requested:* user/household target count for that room/activity,
   - *Recorded:* power-classified points assigned to that room/activity (data jacks do not fill power slots),
   - *Host located:* points resolved onto an actual solid wall segment facing into the served room's `usableRegions`,
   - *Access assessed:* points whose operable-part height, furniture/headboard obstruction, and approach zone have actually been evaluated.
2. **Operable-Part Reach & Obstruction Depth:**
   - Distinguish **plate centre**, **plate bottom**, and **operable-part centre** (`elevationReference`).
   - Reaching across a `0.60 m` kitchen counter or `0.91 m` workstation desk shrinks comfortable vertical reach compared to an unobstructed wall approach.
   - Distinguish **permanent plug-in points** (behind TV console or Fridge — acceptable behind movable equipment with service pull-out) from **frequent-access points** (phone charger, mixer, air fryer, vacuum — must remain clear of furniture and door sweeps).
3. **Cord-Crossing Trip-Hazard Screening:**
   - When an electrical plan links a device to a wall socket via authored waypoints (or crosses an active walkway/door threshold), distinguish **fixed concealed routing** from **loose floor-level appliance cords**. A loose floor-level lead crossing an activity path generates a `cord-trip-conflict` finding.
4. **Door-Latch Switch Ergonomics:**
   - Every room entry light switch should be screened against the confirmed door hinge/swing (`HomePlannerModel.doorGeometry`) so it sits on the latch side within comfortable reach upon entering — never behind the opened door leaf.
5. **Strict Safety & Certification Boundary:**
   - Wet-area points (bathrooms, near kitchen sink, utility washer) and high-load appliances (OTG oven, air fryer, geyser, AC) **always** retain an explicit professional electrical review finding (`circuit-protection-review` / `wet-area-review`) that cannot be cleared or averaged away by an ergonomic score.

---

## 5. Target Architecture & Prioritized Engineering Roadmap

### 5.1 Non-Misleading Finding & Scorecard Model
Do **not** collapse ergonomics into a single opaque percentage like `"82% ergonomic"`. Instead, emit structured per-activity findings using five explicit statuses:
- **`conflict`** — verified geometric, clearance, door-sweep, or electrical-access failure on supplied geometry.
- **`meets-target`** — supplied geometry satisfies the explicit user/guideline target (with source & dimension shown).
- **`unknown`** — required measurement (e.g., socket height, bed underside height, measured clear door width, appliance depth) is not supplied.
- **`unsupported`** — geometry error, cross-floor unlinked vertical route, or cell-limit exceeded.
- **`not-applicable`** — room/activity absent from current floor.

Display a transparent summary per activity such as:
> **Workstation 1 (Bedroom 1):** *3 of 5 checks assessed — 2 meet target (desk fit, 3 power plugs located), 1 conflict (chair pull-back intersects door sweep), 2 unknown (socket height, window glare).*

### 5.2 Phased Implementation Roadmap

| Phase | Scope | Key Files | Acceptance Gate |
|---|---|---|---|
| **Quick Win 1 — Fix Audit Bugs** | Fix shared-cell `0 m` routes & disconnected multi-leg handoffs; scope role resolution by room/activity context; keep per-instance bed/desk flows authoritative; require confirmed `headLocal`/`handingAssumed` in `electrical-planner.js`; fix L-room `usableRegions` face test; gate stale disclosures and raised-opening map gaps. | `src/platform/analysis-ergonomics.ts`, `src/platform/ErgonomicsStudy.tsx`, `electrical-planner.js`, `tests/platform-ergonomics.test.ts`, `tests/electrical-planner.test.cjs` | All 7 Astra 6.2 counterexample fixtures added as regression tests and passing; zero false `0 m` or `suggestion-stale` findings. |
| **Quick Win 2 — Actionable Activity UI & Electrical Integration** | Consume structured `HomePlannerElectrical.activityEndpoints` directly inside activity checks (not string-only disclosures); surface `requested → recorded → located → assessed` plug funnels for Workstation (3), Kitchen/Dining (5), Bedroom (4), and Living (5, 3 TV); show conflict + affected entity ID + reversible next action on one row; add single-flow map highlight with keyboard-accessible list. | `src/platform/analysis-ergonomics.ts`, `src/platform/ErgonomicsStudy.tsx`, `src/platform/ergonomics-study.css` | Blocked workstation plug or missing TV plug surfaces directly under its activity with one-click entity reference; stale invalidation marks all disclosures; narrow-screen/keyboard tests pass. |
| **Deep Engine Phase 1 — Workstation & Kitchen Activity Engines** | Add working-face definitions & operating envelopes (chair pull-back/swivel, desk size vs `3×5 ft`, window-glare orientation cue; kitchen aisle width, work triangle, landing zones, appliance door/heat/steam zones, 5-plug distribution). Cache scene projections per immutable fingerprint so hidden tabs incur zero background recompute. | `src/platform/analysis-ergonomics.ts`, `src/platform/ErgonomicsStudy.tsx`, `docs/analysis/ergonomics.md` | Single fixture simultaneously reports desk fit, chair pull-back conflict, 3 plugs located, height unknown, and glare unassessed without any check cancelling another. |
| **Deep Engine Phase 2 — Full Daily Activity Suite** | Add stateful carried-load & body-width routing for **Freshening up** (`bath → wardrobe → mirror`), **Cleaning** (Store Room tool sweep + narrow dust-trap screening + vacuum cord radius), **Washing clothes / Laundry** (hamper carry + washer loading + drying verandah/balcony route), **Sleep & bed-making** (bed-head preference `S > E > W > N`, two-sided + wardrobe clearances), **Dining** (seated + pass-behind), and **Entry/Drop-zone**. | `src/platform/analysis-ergonomics.ts`, `src/platform/ErgonomicsStudy.tsx`, `tests/platform-ergonomics.test.ts`, `tests/platform-ergonomics-browser.cjs`, `docs/analysis/ergonomics.md` | Multi-leg sequences maintain arrival-side continuity; carried-load width checks fail where point-only topology passes; every missing physical input produces a named `unknown`. |
