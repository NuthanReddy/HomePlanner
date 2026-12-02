"""Detached finite-lattice CP-SAT plans. No database or project mutation."""
from itertools import combinations
import math
from time import monotonic
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

SCALE = 10000  # 0.1 mm. The exact core origin is retained, not quantized.
TOTAL_SECONDS = 12
PER_SOLVE_SECONDS = 3


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Rect(Input):
    x: float = Field(ge=-1000, le=1000)
    y: float = Field(ge=-1000, le=1000)
    w: float = Field(gt=0, le=100)
    h: float = Field(gt=0, le=100)


class Range(Input):
    minW: float = Field(ge=.1, le=100)
    minD: float = Field(ge=.1, le=100)
    maxW: float = Field(ge=.1, le=100)
    maxD: float = Field(ge=.1, le=100)

    @model_validator(mode="after")
    def ordered(self):
        if self.minW > self.maxW or self.minD > self.maxD:
            raise ValueError("Room dimensional ranges must be ordered.")
        return self


class Room(Input):
    id: str = Field(min_length=1, max_length=100, pattern=r"^[\w:.-]+$")
    type: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja"]
    range: Range
    accessMode: Literal["shared", "ensuite"] | None = None
    bedroomId: str | None = Field(default=None, max_length=100)
    preferredEdges: list[list[Literal["N", "S", "E", "W"]]] = Field(default_factory=list, max_length=2)
    requiredEdges: list[Literal["N", "S", "E", "W"]] = Field(default_factory=list, max_length=2)


class Balcony(Input):
    roomId: str = Field(min_length=1, max_length=100)
    edge: Literal["N", "E", "S", "W"]
    coordinate: float = Field(ge=-1000, le=1000)
    lo: float = Field(ge=-1000, le=1000)
    hi: float = Field(ge=-1000, le=1000)

class Adjacency(Input):
    fromType: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja"]
    toType: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja"]
    relation: Literal["required", "forbidden"]


class SolveInput(Input):
    requestId: str = Field(min_length=1, max_length=100)
    core: Rect
    internalWallM: float = Field(ge=.01, le=1)
    doorWidthM: float = Field(ge=.3, le=2)
    bathroomDoorWidthM: float = Field(ge=.3, le=2)
    balconyDoorWidthM: float = Field(ge=.3, le=3)
    rooms: list[Room] = Field(min_length=1, max_length=20)
    balconies: list[Balcony] = Field(default_factory=list, max_length=8)
    allowRotation: StrictBool
    requireAccess: StrictBool
    seed: StrictInt = Field(ge=0, le=4294967295)
    maxCandidates: StrictInt = Field(default=8, ge=1, le=12)
    adjacency: list[Adjacency] = Field(default_factory=list, max_length=20)
    passageWidthM: float | None = Field(default=None, ge=.3, le=5)

    @model_validator(mode="after")
    def references(self):
        ids = {room.id for room in self.rooms}
        if len(ids) != len(self.rooms):
            raise ValueError("Room IDs must be unique.")
        by_id = {room.id: room for room in self.rooms}
        for room in self.rooms:
            if room.requiredEdges and (room.type != "kitchen" or len(set(room.requiredEdges)) != 2
                                       or not set(room.requiredEdges).intersection({"N", "S"})
                                       or not set(room.requiredEdges).intersection({"E", "W"})):
                raise ValueError("Required corner edges need one horizontal and one vertical edge for a kitchen.")
            if any(not choice or len(choice) > 2 for choice in room.preferredEdges):
                raise ValueError("Directional hints require one or two local edges per choice.")
            if room.accessMode and room.type != "bathroom":
                raise ValueError("Bathroom access mode is only valid for bathrooms.")
            if room.accessMode == "ensuite" and (
                room.bedroomId not in by_id or by_id[room.bedroomId].type != "bedroom"
            ):
                raise ValueError("An ensuite requires its requested bedroom.")
            if room.bedroomId and room.accessMode != "ensuite":
                raise ValueError("Only an ensuite can reference a bedroom.")
        parents = [room.bedroomId for room in self.rooms if room.accessMode == "ensuite"]
        if len(parents) != len(set(parents)):
            raise ValueError("At most one ensuite per bedroom is supported.")
        for balcony in self.balconies:
            if balcony.roomId not in ids or balcony.lo >= balcony.hi:
                raise ValueError("A fixed balcony must have a requested host and a positive span.")
        pairs = set()
        types = {room.type for room in self.rooms}
        if {"kitchen", "bathroom"}.issubset(types) and not any(
            {rule.fromType, rule.toType} == {"kitchen", "bathroom"} for rule in self.adjacency
        ):
            self.adjacency.append(Adjacency(fromType="kitchen", toType="bathroom", relation="forbidden"))
        for rule in self.adjacency:
            pair = tuple(sorted((rule.fromType, rule.toType)))
            if rule.fromType == rule.toType:
                raise ValueError("Adjacency must reference two different room types.")
            if not set(pair).issubset(types):
                continue
            if pair in pairs:
                raise ValueError("Duplicate or conflicting adjacency rules.")
            pairs.add(pair)
            if set(pair) == {"pooja", "bathroom"} and rule.relation == "required":
                raise ValueError("Pooja/bathroom adjacency conflicts with existing separation.")
            if set(pair) == {"kitchen", "bathroom"} and rule.relation == "required":
                raise ValueError("Required kitchen/bathroom adjacency conflicts with mandatory kitchen/bathroom separation.")
        return self


def ceil_tick(value):
    return math.ceil(value * SCALE - 1e-7)


def floor_tick(value):
    return math.floor(value * SCALE + 1e-7)


def exact_tick(value, label):
    rounded = round(value * SCALE)
    if abs(rounded / SCALE - value) > 1e-8:
        raise HTTPException(422, f"{label} cannot be represented on the approximately 0.000328084 ft solver lattice. It was not rounded.")
    return rounded


def solve_plans(value: SolveInput):
    try:
        import ortools
        from ortools.sat.python import cp_model
    except ImportError as error:
        raise HTTPException(503, "Local CP-SAT is unavailable. Install requirements-platform.txt in the backend environment and restart the local API.") from error

    start = monotonic()
    model = cp_model.CpModel()
    wall = exact_tick(value.internalWallM, "Internal wall thickness")
    width, depth = floor_tick(value.core.w), floor_tick(value.core.h)
    rooms, ix, iy, variables = [], [], [], []
    messages = [
        "Finite approximately 0.000328084 ft lattice; exact core origin and wall thickness retained. Minimums round inward up and maximums down.",
        "Bathrooms require an outer-wall edge. With a supplied passage width, access reserves one straight front-to-rear internal spine; other passage topologies are not enumerated.",
        "Every result still requires the browser's exact physical-scene/door validator. Not construction or regulatory approval.",
        "Pooja/bathroom separation conservatively requires a lattice-step gap, excluding some corner-only contacts.",
        "Existing geographic preferences supply soft placement hints, not guaranteed or optimized directions.",
        "Bounded feasibility sampling, not a globally optimized architectural objective.",
    ]
    requested_types = {room.type for room in value.rooms}
    for rule in value.adjacency:
        if not {rule.fromType, rule.toType}.issubset(requested_types):
            messages.append(f"Inactive adjacency: {rule.fromType} -> {rule.toType}; a room type has count zero. Rule not imposed in this campaign.")
    domains = []
    for room in value.rooms:
        r = room.range
        bounds = [ceil_tick(r.minW), ceil_tick(r.minD), floor_tick(r.maxW), floor_tick(r.maxD)]
        domains.append(bounds)
        if bounds[0] > bounds[2] or bounds[1] > bounds[3]:
            return {"requestId": value.requestId, "status": "INFEASIBLE", "candidates": [],
                    "engine": {"name": "OR-Tools CP-SAT", "version": ortools.__version__, "gridM": 1 / SCALE},
                    "messages": messages + ["A supplied room range has no value on this finite lattice."],
                    "wallTimeSeconds": monotonic() - start}
    for index, (room, (lw, ld, hw, hd)) in enumerate(zip(value.rooms, domains)):
        x = model.new_int_var(0, width, f"x{index}")
        y = model.new_int_var(0, depth, f"y{index}")
        w = model.new_int_var(min(lw, ld), max(hw, hd), f"w{index}")
        d = model.new_int_var(min(lw, ld), max(hw, hd), f"d{index}")
        rotated = model.new_bool_var(f"rotated{index}")
        if not value.allowRotation:
            model.add(rotated == 0)
        for flag, low_w, high_w, low_d, high_d in (
            (rotated.Not(), lw, hw, ld, hd), (rotated, ld, hd, lw, hw)
        ):
            model.add(w >= low_w).only_enforce_if(flag)
            model.add(w <= high_w).only_enforce_if(flag)
            model.add(d >= low_d).only_enforce_if(flag)
            model.add(d <= high_d).only_enforce_if(flag)
        xe = model.new_int_var(0, width, f"xe{index}")
        ye = model.new_int_var(0, depth, f"ye{index}")
        ix.append(model.new_interval_var(x, w + wall, xe, f"ix{index}"))
        iy.append(model.new_interval_var(y, d + wall, ye, f"iy{index}"))
        rooms.append({"request": room, "x": x, "y": y, "w": w, "d": d, "xe": xe, "ye": ye, "rotated": rotated})
        variables.extend([x, y, w, d, rotated])
        exterior = []
        for edge, expression, inverse in (
            ("N", y == 0, y != 0), ("S", ye == depth, ye != depth),
            ("W", x == 0, x != 0), ("E", xe == width, xe != width),
        ):
            flag = model.new_bool_var(f"exterior{index}:{edge}")
            model.add(expression).only_enforce_if(flag)
            model.add(inverse).only_enforce_if(flag.Not())
            exterior.append(flag)
        if room.type == "bathroom":
            model.add_bool_or(exterior)
        for edge in room.requiredEdges:
            model.add({"N": y == 0, "S": ye == depth, "W": x == 0, "E": xe == width}[edge])
        if room.preferredEdges:
            edges = room.preferredEdges[(value.seed + index) % len(room.preferredEdges)]
            model.add_hint(x, max(0, width - lw - wall) if "E" in edges else 0)
            model.add_hint(y, max(0, depth - ld - wall) if "S" in edges else 0)
    passage = None
    if value.passageWidthM is not None:
        passage_width = ceil_tick(value.passageWidthM) + wall
        if passage_width >= width:
            model.add(False)
        px = model.new_int_var(0, max(0, width - passage_width), "passage-x")
        pxe = model.new_int_var(0, width + passage_width, "passage-xe")
        ix.append(model.new_interval_var(px, passage_width, pxe, "passage-ix"))
        iy.append(model.new_fixed_size_interval_var(0, depth, "passage-iy"))
        model.add(px >= wall)
        model.add(pxe <= width - wall)
        model.add_hint(px, max(0, (width - passage_width) // 2))
        passage = {"x": px, "xe": pxe, "y": 0, "ye": depth,
                   "w": passage_width - wall, "d": depth - wall}
    model.add_no_overlap_2d(ix, iy)

    def contact(a, b, span, prefix):
        options = []
        for side in range(4):
            flag = model.new_bool_var(f"{prefix}:{side}")
            if side < 2:
                model.add(a["xe"] == b["x"] if side == 0 else b["xe"] == a["x"]).only_enforce_if(flag)
                for first, second in ((a, b), (b, a)):
                    model.add(first["ye"] - second["y"] >= span).only_enforce_if(flag)
                    model.add(first["d"] + wall >= span).only_enforce_if(flag)
            else:
                model.add(a["ye"] == b["y"] if side == 2 else b["ye"] == a["y"]).only_enforce_if(flag)
                for first, second in ((a, b), (b, a)):
                    model.add(first["xe"] - second["x"] >= span).only_enforce_if(flag)
                    model.add(first["w"] + wall >= span).only_enforce_if(flag)
            options.append(flag)
        edge = model.new_bool_var(prefix)
        model.add(sum(options) == edge)
        return edge

    contacts = {}
    for i, j in combinations(range(len(rooms)), 2):
        a, b = rooms[i], rooms[j]
        types = {a["request"].type, b["request"].type}
        if types == {"pooja", "bathroom"}:
            # Conservative separation: not even a short shared wall is admitted.
            separated = [model.new_bool_var(f"separate{i}:{j}:{k}") for k in range(4)]
            for flag, expression in zip(separated, (
                a["xe"] + 1 <= b["x"], b["xe"] + 1 <= a["x"],
                a["ye"] + 1 <= b["y"], b["ye"] + 1 <= a["y"]
            )):
                model.add(expression).only_enforce_if(flag)
            model.add_bool_or(separated)
            continue
        door = value.bathroomDoorWidthM if "bathroom" in types else value.doorWidthM
        contacts[i, j] = contact(a, b, ceil_tick(door + value.internalWallM + .1), f"edge{i}:{j}")

    for rule_index, rule in enumerate(value.adjacency):
        first = [i for i, room in enumerate(value.rooms) if room.type == rule.fromType]
        second = [i for i, room in enumerate(value.rooms) if room.type == rule.toType]
        if not first or not second:
            continue
        for i in first:
            if rule.relation == "required":
                model.add_bool_or([contacts[min(i, j), max(i, j)] for j in second])
            else:
                for j in second:
                    a, b = rooms[i], rooms[j]
                    # Separate or allow corner contact only; a short wall is still forbidden.
                    flags = [model.new_bool_var(f"adjacency-separate{rule_index}:{i}:{j}:{k}") for k in range(8)]
                    for flag, expression in zip(flags[:4], (
                        a["xe"] + 1 <= b["x"], b["xe"] + 1 <= a["x"],
                        a["ye"] + 1 <= b["y"], b["ye"] + 1 <= a["y"],
                    )):
                        model.add(expression).only_enforce_if(flag)
                    for flag, (horizontal, vertical) in zip(flags[4:], (
                        (a["xe"] <= b["x"], a["ye"] <= b["y"]),
                        (a["xe"] <= b["x"], b["ye"] <= a["y"]),
                        (b["xe"] <= a["x"], a["ye"] <= b["y"]),
                        (b["xe"] <= a["x"], b["ye"] <= a["y"]),
                    )):
                        model.add(horizontal).only_enforce_if(flag)
                        model.add(vertical).only_enforce_if(flag)
                    model.add_bool_or(flags)

    if value.requireAccess:
        public = [i for i, room in enumerate(value.rooms) if room.type == "living"] if passage else [
            i for i, room in enumerate(value.rooms) if room.type in ("living", "kitchen", "pooja")]
        if passage:
            passage_contacts = {i: contact(room, passage, ceil_tick(
                (value.bathroomDoorWidthM if room["request"].type == "bathroom" else value.doorWidthM)
                + value.internalWallM + .1), f"passage-contact{i}") for i, room in enumerate(rooms)}
            by_id = {room.id: i for i, room in enumerate(value.rooms)}
            for i, room in enumerate(value.rooms):
                if room.accessMode == "ensuite":
                    j = by_id[room.bedroomId]
                    model.add(contacts[min(i, j), max(i, j)] == 1)
                elif room.type == "living":
                    model.add(passage_contacts[i] == 1)
                else:
                    model.add_bool_or([passage_contacts[i], *[
                        contacts[min(i, j), max(i, j)] for j, other in enumerate(value.rooms)
                        if j != i and (other.type == "living" or room.type == "kitchen" and other.type == "dining")]])
        else:
            if not public:
                raise HTTPException(422, "CP-SAT access requires a living, kitchen or pooja frontage root. No private room was treated as public transit.")
            root = next((i for i in public if value.rooms[i].type == "living"), public[0])
            model.add(rooms[root]["y"] == 0)
            model.add(rooms[root]["w"] >= ceil_tick(value.doorWidthM + .1))
            ranks = [model.new_int_var(0, len(rooms) - 1, f"rank{i}") for i in range(len(rooms))]
            model.add(ranks[root] == 0)
            by_id = {room.id: i for i, room in enumerate(value.rooms)}
            for i, room in enumerate(value.rooms):
                if i == root:
                    continue
                possible = [by_id[room.bedroomId]] if room.accessMode == "ensuite" else public
                parents = []
                for j in possible:
                    if i == j or (min(i, j), max(i, j)) not in contacts:
                        continue
                    parent = model.new_bool_var(f"parent{i}:{j}")
                    model.add_implication(parent, contacts[min(i, j), max(i, j)])
                    model.add(ranks[i] > ranks[j]).only_enforce_if(parent)
                    parents.append(parent)
                model.add(sum(parents) == 1)

    by_id = {room["request"].id: room for room in rooms}
    for i, balcony in enumerate(value.balconies):
        room = by_id[balcony.roomId]
        if room["request"].type not in ("living", "bedroom", "kitchen"):
            raise HTTPException(422, "The fixed balcony host is not eligible for a generated balcony door.")
        horizontal = balcony.edge in ("N", "S")
        origin = value.core.y if horizontal else value.core.x
        coordinate = exact_tick(balcony.coordinate - origin, "Fixed balcony boundary")
        edge = {"N": room["y"], "S": room["ye"], "W": room["x"], "E": room["xe"]}[balcony.edge]
        model.add(edge == coordinate)
        span_origin = value.core.x if horizontal else value.core.y
        lo, hi = ceil_tick(balcony.lo - span_origin), floor_tick(balcony.hi - span_origin)
        begin, end = (room["x"], room["xe"]) if horizontal else (room["y"], room["ye"])
        needed = ceil_tick(value.balconyDoorWidthM + .1)
        model.add(end - lo >= needed)
        model.add(hi - begin >= needed)
        model.add(end - begin >= needed)
        if hi - lo < needed:
            model.add(False)

    error = model.validate()
    if error:
        raise HTTPException(422, "CP-SAT model validation failed; no proposal was generated.")
    candidates = []
    statuses = []

    class FirstSolution(cp_model.CpSolverSolutionCallback):
        def on_solution_callback(self):
            self.stop_search()

    for attempt in range(value.maxCandidates):
        remaining = TOTAL_SECONDS - (monotonic() - start)
        if remaining <= 0:
            statuses.append("UNKNOWN")
            break
        solver = cp_model.CpSolver()
        solver.parameters.num_workers = 1
        solver.parameters.random_seed = (value.seed + attempt * 7919) % 2147483647
        solver.parameters.max_time_in_seconds = min(PER_SOLVE_SECONDS, remaining)
        solver.parameters.randomize_search = True
        status = solver.solve(model, FirstSolution())
        name = solver.status_name(status)
        statuses.append(name)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            break
        values = [solver.value(variable) for variable in variables]
        placements = []
        for room in rooms:
            placements.append({
                "id": room["request"].id, "rotated": bool(solver.value(room["rotated"])),
                "carpet": {
                    "x": value.core.x + (solver.value(room["x"]) + wall / 2) / SCALE,
                    "y": value.core.y + (solver.value(room["y"]) + wall / 2) / SCALE,
                    "w": solver.value(room["w"]) / SCALE, "h": solver.value(room["d"]) / SCALE,
                },
            })
        candidate = {"placements": placements, "status": name}
        if passage:
            candidate["passage"] = {
                "x": value.core.x + (solver.value(passage["x"]) + wall / 2) / SCALE,
                "y": value.core.y, "w": passage["w"] / SCALE, "h": depth / SCALE,
            }
        candidates.append(candidate)
        # Match the UI's normalized mean layout distance, with a small margin.
        distances = []
        bound = max(width, depth, max(max(b[2], b[3]) for b in domains))
        for index, (variable, actual) in enumerate(zip(variables, values)):
            if variable.name.startswith("rotated"):
                continue
            delta = model.new_int_var(0, bound, f"distance{attempt}:{index}")
            model.add_abs_equality(delta, variable - actual)
            distances.append(delta * (depth if index % 5 in (0, 2) else width))
        model.add(sum(distances) >= math.ceil(.04 * len(rooms) * width * depth))
    return {
        "requestId": value.requestId, "status": "FEASIBLE" if candidates else statuses[-1],
        "searchStatus": statuses[-1], "candidates": candidates,
        "engine": {"name": "OR-Tools CP-SAT", "version": ortools.__version__, "gridM": 1 / SCALE},
        "messages": messages + ["Solver statuses refer only to the direct-contact, finite-lattice model and subsequent diversity exclusions."],
        "wallTimeSeconds": monotonic() - start,
    }
