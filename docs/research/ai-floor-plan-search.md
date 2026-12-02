# Reliable bounded floor-plan search

Research date: 2026-10-11. Primary-source investigation for the repeated
zero-option AI Plan result. This is a geometric search review, not approval,
structural design or certified accessibility.

## Decision

There is no universally best residential-plan algorithm. The native default
now uses a real local **OR-Tools CP-SAT 9.14.6206** backend for bounded
rectangular feasibility. The existing greedy/beam portfolio remains an
explicitly selected browser alternative, never a silent fallback.
Both independently compile actual walls/doors and validate complete layouts
before Pareto/diversity ranking. CP-SAT is a Python dependency, not a
JavaScript/browser solver.

Medjdoub and Yannou's architectural constraint-programming work separates
topology from geometry, uses constraint propagation and checks geometric
consistency. Its conceptual model excludes structural elements, windows and
furniture; its example communication widths must not become application/code
minimums. [Author manuscript, sections 4.1-4.5 and limitations](https://arxiv.org/pdf/1303.4017).

Stockmeyer's polynomial orientation result is for a specified slicing
floorplan, not unrestricted room layout. Templates can efficiently construct
restricted topologies but cannot prove infeasibility outside their family.
[First-party IBM publication abstract](https://research.ibm.com/publications/optimal-orientations-of-cells-in-slicing-floorplan-designs).

## Comparison

| Method | Useful role | Limitation |
| --- | --- | --- |
| Seeded greedy packing | Fast proposal and baseline | An early commitment can block later rooms; changing seeds is not backtracking. |
| Beam search with forward checks | Browser-compatible bounded alternatives | Discarded branches can contain solutions; no completeness or optimality guarantee. |
| Finite-domain exhaustive backtracking | Small reproducible reference cases | Complete only for its catalog if fully explored. |
| Slicing/strip/entrance-backbone templates | Constructive topology-first seeds | Restricts topology and dimensions. |
| CP-SAT | Integer-domain constraint solving and reference counterexamples | Requires explicit connectivity, wall semantics and discretization. |
| Pareto/diversity ranking | Select accepted alternatives | Does not make invalid candidates feasible. |

These are engineering recommendations and limits, not measured claims that one
method outperforms every alternative.

## Verified CP-SAT contract

The official [CP-SAT guide](https://developers.google.com/optimization/cp/cp_solver)
requires integer constraints and distinguishes `FEASIBLE`, `OPTIMAL`,
`INFEASIBLE`, `MODEL_INVALID` and `UNKNOWN`. A timeout/unknown result is not
infeasibility. A proof on a quantized model is not a proof for unrestricted
continuous layouts or construction feasibility.

API verification is pinned to OR-Tools **v9.14**, not claimed as the latest:

- [`new_interval_var` and `add_no_overlap_2d`](https://github.com/google/or-tools/blob/v9.14/ortools/sat/python/cp_model.py)
  create axis-aligned interval rectangles. Containment, adjacency, door spans
  and root reachability require additional constraints.
- [`knapsack_2d_sat.py`](https://github.com/google/or-tools/blob/v9.14/examples/python/knapsack_2d_sat.py)
  demonstrates optional orientation alternatives. Its at-most-one condition
  permits omission; mandatory rooms need exactly one orientation/presence.
- Do not assume `NoOverlap2D.only_enforce_if` is supported. In this version,
  non-fixed enforcement is rejected by the
  [model checker](https://github.com/google/or-tools/blob/v9.14/ortools/sat/cp_model_checker.cc).
  Use the supported optional-interval formulation where appropriate and
  validate the model before solving.
- [`cp_model.proto`](https://github.com/google/or-tools/blob/v9.14/ortools/sat/cp_model.proto)
  documents circuit and status semantics. A circuit is not generic room
  reachability. The shipped model uses an acyclic, ranked parent tree from
  a frontage public-room root, with sufficient shared-wall overlap.
  Bedrooms/bathrooms are not common transit; ensuites require their
  actual requested bedroom. This is a restricted topology model, not an
  existing OR-Tools floor-plan API.
- [`sat_parameters.proto`](https://github.com/google/or-tools/blob/v9.14/ortools/sat/sat_parameters.proto)
  documents seeds, worker counts, deterministic work limits and enumeration.
  Deterministic time is not literal elapsed seconds; all-solution enumeration
  is for satisfaction models without an objective.
- The [official installation guide](https://developers.google.com/optimization/install)
  does not establish an official JavaScript/browser distribution.

Publish a lattice resolution, preserve half-wall offsets consistently, reject
empty rounded dimension domains, and independently revalidate converted output.
Do not silently alter the actual envelope or wall thickness to fit a grid.

## Implemented browser improvement

`planner-layout-generator.js` retains the existing generator and now exposes
`packBeam`. It replays bounded placement prefixes through the same candidate,
module, collision, balcony and adjacency checks. It keeps eight states per
depth, explores up to four placement choices per state and limits prefix
replays to `min(768, max(192, roomCount * 32))`. Ordinary candidates additionally
sample alignment/contact coordinates from placed module edges.

A necessary remaining-minimum-module-area check prunes some impossible states.
Complete retained leaves are individually compiled/validated, not accepted
solely because their heuristic score is best. Sizes remain sampled and beam
truncation still loses branches; this is not exhaustive continuous search.
AI variants use the final validator's same positive-length pooja/bathroom
contact rule during placement. The incumbent's shorter-contact allowance no
longer admits a known-to-be-rejected branch into these variants; the legacy
non-AI generator contract is unchanged.

The campaign first tries the incumbent/seeded greedy portfolio. After eight
unsuccessful attempts it uses beam attempts until a valid option exists, then
returns to the cheaper portfolio. The 64-attempt/15-second campaign boundary
remains a between-attempt guard, not a worker or hard preemptive deadline.

The failure investigation also found that an incumbent frontage entrance marker
is not a physical aperture. With perimeter bands, a complete room packing could
have no compiled exterior entry despite an apparent entrance. The AI adapter now
constructs actual door records on eligible compiled frontage/common-space walls
and shared room walls. Public/common transit excludes bedrooms and bathrooms;
ensuites connect only to their requested bedroom. No open edge or nearby wall
is substituted for a real host.

Generated windows may be omitted on a required doorway host if otherwise no
door interval fits; this affects only the detached proposal and is explicitly
reported for opening/daylight review. Existing authored openings are not edited
during generation. A source-matching, independently validated explicit **Use
plan** command is still the only adoption path.

## Acceptance and remaining work

Required rooms must appear exactly once with positive supplied clear dimensions.
Pack wall-inclusive modules, not carpets followed by guessed walls. Actual
hosted doors define reachability; corner contact/proximity is not a door.
Shared bathrooms must remain reachable when bedrooms are blocked; each ensuite
needs its own direct parent-bedroom door.

Regression coverage includes a greedy-blocked placement recovered by beam,
determinism, all unmet rooms on failure, budgets, and actual native campaigns
with default/compact/fixed-band sites. These do not prove success for every
unknown user brief. Unsatisfied necessary area bounds should explain required
versus available area; otherwise a zero result remains search-budget unknown.

## Shipped CP-SAT contract

`backend/ai_plans.py` has mandatory positive X/Y interval rectangles,
`NoOverlap2D`, explicit containment, paired dimensional/rotation domains,
fixed balcony hosts and direct door-contact witnesses. The root is living
when requested, otherwise the first kitchen/pooja. Each nonroot has exactly
one permitted parent with strictly lower rank; an ensuite's only parent is
its requested bedroom. This excludes residual-passage layouts and some
other legitimate topologies. Pooja/bath separation conservatively requires
one lattice-step gap, excluding some allowable corner-only configurations.
Geographic preferences from the incumbent true-north mapping provide soft
position hints, not hard directions or a preference-optimality certificate.

The finite resolution is **0.0001 m (approximately 0.000328084 ft)**.
Exact core origin is retained. Clear minima round up, maxima and envelope
extent round down; empty lattice domains report discrete infeasibility.
Wall thickness and fixed balcony attachment boundaries must be exactly
representable or refuse explicitly. Half-wall offsets are preserved.
SI transport is converted only at the existing feet UI boundary.

A campaign supports at most 20 mandatory rooms and 12 proposals, uses
one solver worker, stops each search at its first feasible solution and
has 3-second per-solve / 12-second total solver time limits. Subsequent
models exclude prior layouts within a 0.04 normalized mean geometry
distance, ahead of the UI's 0.03 selection threshold. This is bounded
feasibility sampling, not global architectural optimization. `INFEASIBLE`
after diversity exclusions applies only to the remaining represented
domain; accepted earlier solutions retain `FEASIBLE` campaign status.
`UNKNOWN` is not infeasibility. Solver budget excludes transport and browser
physical compilation; seeds do not guarantee identical timeout results.

The authenticated, CSRF-protected project-owned
`POST /api/v1/projects/{id}/ai-plans/solve` route performs no project writes
and permits one active campaign per API application process. It receives
only bounded geometry/brief inputs and an opaque request ID, never full
project/source JSON. Install `requirements-platform.txt` in the local backend
environment and restart that API to load the route. Missing route/dependency
errors are explicit. Cancel aborts browser transport and rejects late
responses; an already running backend solve remains bounded, not guaranteed
instantaneously terminated.

Solved geometry passes through the same detached runtime compiler, actual
door creation, physical validator, sidecar selection and one-step adoption
command as the browser path. Regression evidence includes real CP-SAT API
and native browser campaigns on default, compact 30-by-40-ft and fixed-band
fixtures, pending drafts, explicit adoption and exact Undo/Redo. These do
not prove success for an unknown live user brief or construction feasibility.

Future work remains explicit topology/template catalogs, residual-passage
solver topology, independent per-room dimension controls, architectural
optimization objectives and immediate server-side cancellation.
