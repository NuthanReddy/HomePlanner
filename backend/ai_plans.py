"""Detached finite-lattice CP-SAT plans. No database or project mutation."""
from itertools import combinations
import math
from time import monotonic
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

SCALE = 10000  # 0.1 mm public lattice; internal model uses half-ticks (0.05 mm) for exact half-walls.
HALF = 2
UNIT = SCALE * HALF
TOTAL_SECONDS = 12
FIRST_SOLVE_SECONDS = 6.0
PER_SOLVE_SECONDS = 2.5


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
    type: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja", "lift", "staircase"]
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
    fromType: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja", "lift", "staircase"]
    toType: Literal["living", "dining", "bedroom", "kitchen", "bathroom", "pooja", "lift", "staircase"]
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
    stairPlacement: Literal["external", "internal"] = "external"
    corridorMode: Literal["auto", "none", "edge", "internal"] = "auto"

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
            if "staircase" in pair:
                raise ValueError("Open staircases attach to the corridor; room-wall adjacency is not supported for staircases.")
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
    wall_10k = exact_tick(value.internalWallM, "Internal wall thickness")
    wall = wall_10k * HALF
    hw = wall_10k
    width, depth = floor_tick(value.core.w) * HALF, floor_tick(value.core.h) * HALF
    rooms, variables = [], []
    ord_ix, ord_iy = [], []
    svc_ix, svc_iy = [], []
    messages = [
        "Finite approximately 0.000328084 ft lattice; exact core origin and wall thickness retained. Minimums round inward up and maximums down.",
        "Bathrooms require an outer-wall edge. Staircases and lifts use dedicated non-overlapping enclosures connected to the corridor (never placed inside rooms).",
        f"Staircase placement mode: {value.stairPlacement}. When both staircase and lift are requested, the lift is placed beside the staircase opening directly to the corridor.",
        "Corridor opens to the main entrance (frontage) and Living room, and terminates cleanly inside the plan without running along dead edges.",
        "CP-SAT optimizes buildup area fill and flush wall alignment within a bounded time budget to minimize unused gaps; this is bounded optimization, not a global proof.",
        "Every result still requires the browser's exact physical-scene/door validator. Not construction or regulatory approval.",
        "Pooja/bathroom and kitchen/bathroom separation forbid shared wall spans and wall-band overlaps while permitting corner-only contact.",
    ]
    requested_types = {room.type for room in value.rooms}
    for rule in value.adjacency:
        if not {rule.fromType, rule.toType}.issubset(requested_types):
            messages.append(f"Inactive adjacency: {rule.fromType} -> {rule.toType}; a room type has count zero. Rule not imposed in this campaign.")
    domains = []
    for room in value.rooms:
        r = room.range
        bounds = [ceil_tick(r.minW) * HALF, ceil_tick(r.minD) * HALF, floor_tick(r.maxW) * HALF, floor_tick(r.maxD) * HALF]
        domains.append(bounds)
        if bounds[0] > bounds[2] or bounds[1] > bounds[3]:
            return {"requestId": value.requestId, "status": "INFEASIBLE", "candidates": [],
                    "engine": {"name": "OR-Tools CP-SAT", "version": ortools.__version__, "gridM": 1 / SCALE},
                    "messages": messages + ["A supplied room range has no value on this finite lattice."],
                    "wallTimeSeconds": monotonic() - start}

    is_service = lambda room_type: room_type in ("lift", "staircase")
    min_useful = min(
        [min(b[0], b[1]) + wall for b in domains]
        + ([ceil_tick(value.passageWidthM) * HALF] if value.passageWidthM is not None else [])
    )
    min_useful = min(min_useful, ceil_tick(1.2) * HALF)

    objective_terms = []
    block = 1000  # 0.05 m (5 cm) coarse block for fast integer area optimization.
    max_cw = max(1, width // block + 1)
    max_cd = max(1, depth // block + 1)

    stair_indices = [i for i, room in enumerate(value.rooms) if room.type == "staircase"]
    lift_indices = [i for i, room in enumerate(value.rooms) if room.type == "lift"]
    if (stair_indices or lift_indices) and not value.requireAccess:
        raise HTTPException(422, "Lift/stair proposals require modeled entrance, corridor and door access.")
    passage_width_m = value.passageWidthM
    if value.corridorMode == "none":
        corr_mode = "none"
    elif value.corridorMode == "edge":
        corr_mode = "edge"
    elif value.corridorMode == "internal":
        corr_mode = "internal"
    else:  # auto: match host resolution identically
        if not value.requireAccess or not (stair_indices or lift_indices):
            corr_mode = "none"
        else:
            if passage_width_m is None:
                passage_width_m = 0.9144
            corr_mode = "edge" if value.stairPlacement == "external" else "internal"
    if (stair_indices or lift_indices) and value.requireAccess and corr_mode == "none":
        raise HTTPException(422, "Staircase and lift access requires a corridor passage width.")
    if corr_mode in ("edge", "internal") and passage_width_m is None:
        raise HTTPException(422, "Corridor placement requires a positive passage width.")

    for index, (room, (lw, ld, hw_r, hd_r)) in enumerate(zip(value.rooms, domains)):
        service = is_service(room.type)
        pad = 2 * wall if service else wall
        x = model.new_int_var(0, width, f"x{index}")
        y = model.new_int_var(0, depth, f"y{index}")
        w = model.new_int_var(min(lw, ld), max(hw_r, hd_r), f"w{index}")
        d = model.new_int_var(min(lw, ld), max(hw_r, hd_r), f"d{index}")
        rotated = model.new_bool_var(f"rotated{index}")
        if not value.allowRotation:
            model.add(rotated == 0)
        for flag, low_w, high_w, low_d, high_d in (
            (rotated.Not(), lw, hw_r, ld, hd_r), (rotated, ld, hd_r, lw, hw_r)
        ):
            model.add(w >= low_w).only_enforce_if(flag)
            model.add(w <= high_w).only_enforce_if(flag)
            model.add(d >= low_d).only_enforce_if(flag)
            model.add(d <= high_d).only_enforce_if(flag)
        xe = model.new_int_var(0, width, f"xe{index}")
        ye = model.new_int_var(0, depth, f"ye{index}")
        iv_x = model.new_interval_var(x, w + pad, xe, f"ix{index}")
        iv_y = model.new_interval_var(y, d + pad, ye, f"iy{index}")
        if service:
            svc_ix.append(iv_x)
            svc_iy.append(iv_y)
        else:
            ord_ix.append(iv_x)
            ord_iy.append(iv_y)
        entry = {
            "request": room, "service": service, "pad": pad,
            "x": x, "y": y, "w": w, "d": d, "xe": xe, "ye": ye, "rotated": rotated,
            "exterior": {}, "stairEntryFlags": {},
        }
        rooms.append(entry)
        variables.extend([x, y, w, d, rotated])

        # Track exterior wall contact and penalize useless narrow slivers along outer walls.
        for edge, gap_expr in (
            ("N", y), ("S", depth - ye), ("W", x), ("E", width - xe),
        ):
            flush = model.new_bool_var(f"exterior{index}:{edge}")
            model.add(gap_expr == 0).only_enforce_if(flush)
            model.add(gap_expr >= 1).only_enforce_if(flush.Not())
            entry["exterior"][edge] = flush
            objective_terms.append(120 * flush)

            far = model.new_bool_var(f"far{index}:{edge}")
            model.add(gap_expr >= min_useful).only_enforce_if(far)
            model.add(gap_expr <= min_useful - 1).only_enforce_if(far.Not())
            sliver = model.new_bool_var(f"sliver{index}:{edge}")
            # sliver == (not flush) and (not far)
            model.add_bool_and([flush.Not(), far.Not()]).only_enforce_if(sliver)
            model.add_bool_or([flush, far, sliver])
            objective_terms.append(-6000 * sliver)

        if room.type in ("bathroom", "pooja"):
            model.add_bool_or(list(entry["exterior"].values()))
        if room.type == "staircase" and value.stairPlacement == "external":
            model.add_bool_or(list(entry["exterior"].values()))
            objective_terms.append(900 * entry["exterior"]["N"])
        elif room.type == "staircase" and value.stairPlacement == "internal":
            objective_terms.append(250 * entry["exterior"]["N"].Not())

        for edge in room.requiredEdges:
            model.add(entry["exterior"][edge] == 1)

        if room.preferredEdges:
            edges = room.preferredEdges[(value.seed + index) % len(room.preferredEdges)]
            for edge in edges:
                objective_terms.append(160 * entry["exterior"][edge])
            model.add_hint(x, max(0, width - lw - pad) if "E" in edges else 0)
            model.add_hint(y, max(0, depth - ld - pad) if "S" in edges else 0)

        # Maximize room area (for rooms that can expand) to fill the buildup area.
        if not service and (hw_r > lw or hd_r > ld or room.type == "bathroom"):
            cw = model.new_int_var(0, max_cw, f"cw{index}")
            cd = model.new_int_var(0, max_cd, f"cd{index}")
            model.add_division_equality(cw, w + pad, block)
            model.add_division_equality(cd, d + pad, block)
            area = model.new_int_var(0, max_cw * max_cd, f"area{index}")
            model.add_multiplication_equality(area, [cw, cd])
            entry["area"] = area
            if hw_r > lw or hd_r > ld:
                objective_terms.append(45 * area)

    passage = None
    if corr_mode == "edge":
        # Open verandah/balcony-like corridor along front edge y = 0 .. pd!
        pd = ceil_tick(passage_width_m) * HALF
        if pd + 2 * wall >= depth:
            model.add(False)
        min_ew = min(width, ceil_tick(value.doorWidthM + value.internalWallM + .1) * HALF)
        px = model.new_int_var(0, max(0, width - min_ew), "edge-corr-x")
        pxe = model.new_int_var(min_ew, width, "edge-corr-xe")
        pw_var = model.new_int_var(min_ew, width, "edge-corr-w")
        model.add(pxe == px + pw_var)
        # Ordinary rooms see corridor padded by hw on W, E, S (clamped to core bounds).
        px_minus_hw = model.new_int_var(-hw, width, "edge-corr-xmhw")
        model.add(px_minus_hw == px - hw)
        ord_px = model.new_int_var(0, width, "edge-corr-ord-x")
        model.add_max_equality(ord_px, [0, px_minus_hw])
        pxe_plus_hw = model.new_int_var(0, width + hw, "edge-corr-xephw")
        model.add(pxe_plus_hw == pxe + hw)
        ord_pxe = model.new_int_var(0, width, "edge-corr-ord-xe")
        model.add_min_equality(ord_pxe, [width, pxe_plus_hw])
        ord_pw = model.new_int_var(0, width, "edge-corr-ord-w")
        model.add(ord_pw == ord_pxe - ord_px)
        ord_pye = min(depth, pd + hw)
        ord_ix.append(model.new_interval_var(ord_px, ord_pw, ord_pxe, "edge-corr-ord-ix"))
        ord_iy.append(model.new_fixed_size_interval_var(0, ord_pye, "edge-corr-ord-iy"))
        svc_ix.append(model.new_interval_var(px, pw_var, pxe, "edge-corr-svc-ix"))
        svc_iy.append(model.new_fixed_size_interval_var(0, pd, "edge-corr-svc-iy"))
        # In edge mode, prefer the open front-edge verandah spanning cleanly flush to adjacent rooms/edges (no dead front gap).
        for edge_name, gap_expr in (("W", px), ("E", width - pxe)):
            eflush = model.new_bool_var(f"edge-corr-flush:{edge_name}")
            model.add(gap_expr == 0).only_enforce_if(eflush)
            model.add(gap_expr >= 1).only_enforce_if(eflush.Not())
            efar = model.new_bool_var(f"edge-corr-far:{edge_name}")
            model.add(gap_expr >= min_useful).only_enforce_if(efar)
            model.add(gap_expr <= min_useful - 1).only_enforce_if(efar.Not())
            esliver = model.new_bool_var(f"edge-corr-sliver:{edge_name}")
            model.add_bool_and([eflush.Not(), efar.Not()]).only_enforce_if(esliver)
            model.add_bool_or([eflush, efar, esliver])
            objective_terms.append(-6000 * esliver)
        passage = {
            "mode": "edge", "x": px, "xe": pxe, "y": 0, "ye": pd, "w": pw_var, "h": pd,
            "ord_x": ord_px, "ord_xe": ord_pxe, "ord_ye": ord_pye,
        }
    elif corr_mode == "internal":
        pw = ceil_tick(passage_width_m) * HALF
        if pw + 2 * wall >= width:
            model.add(False)
        px = model.new_int_var(wall + hw, max(wall + hw, width - pw - wall - hw), "passage-x")
        pxe = model.new_int_var(wall + hw + pw, max(wall + hw + pw, width - wall - hw), "passage-xe")
        model.add(pxe == px + pw)
        min_pdepth = min(depth, ceil_tick(max(value.doorWidthM + value.internalWallM + .1, passage_width_m)) * HALF)
        pye = model.new_int_var(min_pdepth, depth, "passage-ye")
        ord_px = model.new_int_var(wall, max(wall, width - pw - wall), "passage-ord-x")
        ord_pxe = model.new_int_var(wall + pw + wall, max(wall + pw + wall, width - wall), "passage-ord-xe")
        model.add(ord_px == px - hw)
        model.add(ord_pxe == pxe + hw)
        pye_plus_hw = model.new_int_var(min_pdepth + hw, depth + hw, "passage-ye-hw")
        model.add(pye_plus_hw == pye + hw)
        ord_pye = model.new_int_var(min_pdepth, depth, "passage-ord-ye")
        model.add_min_equality(ord_pye, [depth, pye_plus_hw])
        ord_ix.append(model.new_interval_var(ord_px, pw + wall, ord_pxe, "passage-ord-ix"))
        ord_iy.append(model.new_interval_var(0, ord_pye, ord_pye, "passage-ord-iy"))
        svc_ix.append(model.new_interval_var(px, pw, pxe, "passage-svc-ix"))
        svc_iy.append(model.new_interval_var(0, pye, pye, "passage-svc-iy"))
        model.add_hint(px, max(wall + hw, (width - pw) // 2))
        p_cd = model.new_int_var(0, max_cd, "passage-cd")
        model.add_division_equality(p_cd, pye, block)
        objective_terms.append(-8 * max(1, pw // block) * p_cd)
        p_rear_flush = model.new_bool_var("passage-rear-flush")
        model.add(depth - pye == 0).only_enforce_if(p_rear_flush)
        model.add(depth - pye >= 1).only_enforce_if(p_rear_flush.Not())
        p_rear_far = model.new_bool_var("passage-rear-far")
        model.add(depth - pye >= min_useful).only_enforce_if(p_rear_far)
        model.add(depth - pye <= min_useful - 1).only_enforce_if(p_rear_far.Not())
        p_rear_sliver = model.new_bool_var("passage-rear-sliver")
        model.add_bool_and([p_rear_flush.Not(), p_rear_far.Not()]).only_enforce_if(p_rear_sliver)
        model.add_bool_or([p_rear_flush, p_rear_far, p_rear_sliver])
        objective_terms.append(-6000 * p_rear_sliver)
        passage = {
            "mode": "internal", "x": px, "xe": pxe, "y": 0, "ye": pye, "w": pw, "h": pye,
            "ord_x": ord_px, "ord_xe": ord_pxe, "ord_ye": ord_pye,
        }

    if ord_ix:
        model.add_no_overlap_2d(ord_ix, ord_iy)
    if svc_ix:
        model.add_no_overlap_2d(svc_ix, svc_iy)

    # Services never overlap ordinary rooms or their outer wall faces (zero host deduction, zero wall clipping).
    for i, svc in enumerate(rooms):
        if not svc["service"]:
            continue
        for j, other in enumerate(rooms):
            if other["service"]:
                continue
            sep = [model.new_bool_var(f"svc-sep{i}:{j}:{k}") for k in range(4)]
            for flag, expr in zip(sep, (
                svc["xe"] <= other["x"] - hw,
                svc["x"] >= other["xe"] + hw,
                svc["ye"] <= other["y"] - hw,
                svc["y"] >= other["ye"] + hw,
            )):
                model.add(expr).only_enforce_if(flag)
            model.add_bool_or(sep)

    def ordinary_contact(a, b, span, prefix):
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

    def box_flush_contact(a, b, span, prefix, offset=0):
        """Two boxes touch with separation `offset` (0 for service-service, hw for ordinary-service)."""
        options = []
        for side in range(4):
            flag = model.new_bool_var(f"{prefix}:{side}")
            if side == 0:
                model.add(a["xe"] + offset == b["x"]).only_enforce_if(flag)
                model.add(a["ye"] - b["y"] >= span).only_enforce_if(flag)
                model.add(b["ye"] - a["y"] >= span).only_enforce_if(flag)
            elif side == 1:
                model.add(b["xe"] + offset == a["x"]).only_enforce_if(flag)
                model.add(a["ye"] - b["y"] >= span).only_enforce_if(flag)
                model.add(b["ye"] - a["y"] >= span).only_enforce_if(flag)
            elif side == 2:
                model.add(a["ye"] + offset == b["y"]).only_enforce_if(flag)
                model.add(a["xe"] - b["x"] >= span).only_enforce_if(flag)
                model.add(b["xe"] - a["x"] >= span).only_enforce_if(flag)
            else:
                model.add(b["ye"] + offset == a["y"]).only_enforce_if(flag)
                model.add(a["xe"] - b["x"] >= span).only_enforce_if(flag)
                model.add(b["xe"] - a["x"] >= span).only_enforce_if(flag)
            options.append(flag)
        edge = model.new_bool_var(prefix)
        model.add(sum(options) == edge)
        return edge

    contacts = {}
    for i, j in combinations(range(len(rooms)), 2):
        a, b = rooms[i], rooms[j]
        types = {a["request"].type, b["request"].type}
        if types == {"pooja", "bathroom"}:
            # Separate with full wall clearance or allow corner-only contact (no shared wall span).
            flags = [model.new_bool_var(f"separate{i}:{j}:{k}") for k in range(8)]
            for flag, expression in zip(flags[:4], (
                a["xe"] + wall + 1 <= b["x"], b["xe"] + wall + 1 <= a["x"],
                a["ye"] + wall + 1 <= b["y"], b["ye"] + wall + 1 <= a["y"],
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
            continue
        if not a["service"] and not b["service"]:
            door = value.bathroomDoorWidthM if "bathroom" in types else value.doorWidthM
            edge = ordinary_contact(a, b, ceil_tick(door + value.internalWallM + .1) * HALF, f"edge{i}:{j}")
            contacts[i, j] = edge
            objective_terms.append(60 * edge)
        elif a["service"] and b["service"]:
            span = min(min(domains[i][0], domains[i][1]), min(domains[j][0], domains[j][1]))
            edge = box_flush_contact(a, b, max(1, span // 2), f"svc-edge{i}:{j}", offset=0)
            contacts[i, j] = edge
            objective_terms.append(60 * edge)
        else:
            ord_r, svc_r = (a, b) if not a["service"] else (b, a)
            door = value.bathroomDoorWidthM if ord_r["request"].type == "bathroom" else value.doorWidthM
            span = ceil_tick(door + value.internalWallM + .1) * HALF
            edge = box_flush_contact(ord_r, svc_r, span, f"mix-edge{i}:{j}", offset=hw)
            contacts[i, j] = edge
            objective_terms.append(45 * edge)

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
                    off = 0 if a["service"] == b["service"] else hw
                    wall_clear = wall if (not a["service"] and not b["service"]) else 0
                    flags = [model.new_bool_var(f"adjacency-separate{rule_index}:{i}:{j}:{k}") for k in range(8)]
                    for flag, expression in zip(flags[:4], (
                        a["xe"] + off + wall_clear + 1 <= b["x"], b["xe"] + off + wall_clear + 1 <= a["x"],
                        a["ye"] + off + wall_clear + 1 <= b["y"], b["ye"] + off + wall_clear + 1 <= a["y"],
                    )):
                        model.add(expression).only_enforce_if(flag)
                    for flag, (horizontal, vertical) in zip(flags[4:], (
                        (a["xe"] + off <= b["x"], a["ye"] + off <= b["y"]),
                        (a["xe"] + off <= b["x"], b["ye"] + off <= a["y"]),
                        (b["xe"] + off <= a["x"], a["ye"] + off <= b["y"]),
                        (b["xe"] + off <= a["x"], b["ye"] + off <= a["y"]),
                    )):
                        model.add(horizontal).only_enforce_if(flag)
                        model.add(vertical).only_enforce_if(flag)
                    model.add_bool_or(flags)

    # Staircase & lift circulation constraints.
    if passage:
        if passage["mode"] == "edge":
            # Open front-edge corridor (y = 0 .. pd): external staircase & lift sit directly south of corridor opening North into it.
            for i in stair_indices:
                stair = rooms[i]
                is_horiz = model.new_bool_var(f"stair-horiz{i}")
                model.add(stair["w"] >= stair["d"]).only_enforce_if(is_horiz)
                model.add(stair["d"] >= stair["w"] + 1).only_enforce_if(is_horiz.Not())
                # N entry: vertical stair south of front-edge corridor, flush on an outer side edge (W or E).
                n_flag = model.new_bool_var(f"stair-entry{i}:N")
                model.add(n_flag == 1)
                model.add(is_horiz == 0)
                model.add(stair["y"] == passage["ye"])
                model.add(stair["x"] >= passage["x"])
                model.add(stair["xe"] <= passage["xe"])
                model.add_bool_or([stair["exterior"]["W"], stair["exterior"]["E"]])
                stair["stairEntryFlags"]["N"] = n_flag

            lift_span = ceil_tick(value.doorWidthM + .1) * HALF
            for i in lift_indices:
                lift = rooms[i]
                l_opts = []
                ln_flag = model.new_bool_var(f"lift-corr{i}:N")
                model.add(lift["y"] == passage["ye"]).only_enforce_if(ln_flag)
                model.add(lift["xe"] - passage["x"] >= lift_span).only_enforce_if(ln_flag)
                model.add(passage["xe"] - lift["x"] >= lift_span).only_enforce_if(ln_flag)
                model.add(lift["w"] + 2 * wall >= lift_span).only_enforce_if(ln_flag)
                l_opts.append(ln_flag)
                if passage["h"] >= lift_span:
                    lw_flag = model.new_bool_var(f"lift-corr{i}:W")
                    model.add(lift["x"] == passage["xe"]).only_enforce_if(lw_flag)
                    model.add(passage["ye"] - lift["y"] >= lift_span).only_enforce_if(lw_flag)
                    model.add(lift["ye"] >= lift_span).only_enforce_if(lw_flag)
                    model.add(lift["d"] + 2 * wall >= lift_span).only_enforce_if(lw_flag)
                    l_opts.append(lw_flag)
                    le_flag = model.new_bool_var(f"lift-corr{i}:E")
                    model.add(lift["xe"] == passage["x"]).only_enforce_if(le_flag)
                    model.add(passage["ye"] - lift["y"] >= lift_span).only_enforce_if(le_flag)
                    model.add(lift["ye"] >= lift_span).only_enforce_if(le_flag)
                    model.add(lift["d"] + 2 * wall >= lift_span).only_enforce_if(le_flag)
                    l_opts.append(le_flag)
                model.add_bool_or(l_opts)
                if stair_indices:
                    model.add_bool_or([contacts[min(i, s), max(i, s)] for s in stair_indices])
        else:
            for i in stair_indices:
                stair = rooms[i]
                is_horiz = model.new_bool_var(f"stair-horiz{i}")
                model.add(stair["w"] >= stair["d"]).only_enforce_if(is_horiz)
                model.add(stair["d"] >= stair["w"] + 1).only_enforce_if(is_horiz.Not())
                options = []
                w_flag = model.new_bool_var(f"stair-entry{i}:W")
                model.add(is_horiz == 1).only_enforce_if(w_flag)
                model.add(stair["x"] == passage["xe"]).only_enforce_if(w_flag)
                model.add(stair["ye"] <= passage["ye"]).only_enforce_if(w_flag)
                stair["stairEntryFlags"]["W"] = w_flag
                options.append(w_flag)
                e_flag = model.new_bool_var(f"stair-entry{i}:E")
                model.add(is_horiz == 1).only_enforce_if(e_flag)
                model.add(stair["xe"] == passage["x"]).only_enforce_if(e_flag)
                model.add(stair["ye"] <= passage["ye"]).only_enforce_if(e_flag)
                stair["stairEntryFlags"]["E"] = e_flag
                options.append(e_flag)
                min_stair_short = min(domains[i][0], domains[i][1]) + 2 * wall
                if passage["w"] >= min_stair_short:
                    n_flag = model.new_bool_var(f"stair-entry{i}:N")
                    model.add(is_horiz == 0).only_enforce_if(n_flag)
                    model.add(stair["y"] == passage["ye"]).only_enforce_if(n_flag)
                    model.add(stair["x"] >= passage["x"]).only_enforce_if(n_flag)
                    model.add(stair["xe"] <= passage["xe"]).only_enforce_if(n_flag)
                    model.add(passage["ye"] >= passage["w"]).only_enforce_if(n_flag)
                    stair["stairEntryFlags"]["N"] = n_flag
                    options.append(n_flag)
                model.add(sum(options) == 1)

            lift_door_span = ceil_tick(value.doorWidthM + .1) * HALF
            for i in lift_indices:
                lift = rooms[i]
                l_opts = []
                lw_flag = model.new_bool_var(f"lift-corr{i}:W")
                model.add(lift["x"] == passage["xe"]).only_enforce_if(lw_flag)
                model.add(passage["ye"] - lift["y"] >= lift_door_span + wall).only_enforce_if(lw_flag)
                model.add(lift["ye"] >= lift_door_span + wall).only_enforce_if(lw_flag)
                model.add(lift["d"] >= lift_door_span).only_enforce_if(lw_flag)
                l_opts.append(lw_flag)
                le_flag = model.new_bool_var(f"lift-corr{i}:E")
                model.add(lift["xe"] == passage["x"]).only_enforce_if(le_flag)
                model.add(passage["ye"] - lift["y"] >= lift_door_span + wall).only_enforce_if(le_flag)
                model.add(lift["ye"] >= lift_door_span + wall).only_enforce_if(le_flag)
                model.add(lift["d"] >= lift_door_span).only_enforce_if(le_flag)
                l_opts.append(le_flag)
                if passage["w"] >= lift_door_span:
                    ln_flag = model.new_bool_var(f"lift-corr{i}:N")
                    model.add(lift["y"] == passage["ye"]).only_enforce_if(ln_flag)
                    model.add(lift["xe"] - passage["x"] >= lift_door_span + wall).only_enforce_if(ln_flag)
                    model.add(passage["xe"] - lift["x"] >= lift_door_span + wall).only_enforce_if(ln_flag)
                    model.add(lift["w"] >= lift_door_span).only_enforce_if(ln_flag)
                    l_opts.append(ln_flag)
                model.add_bool_or(l_opts)
                if stair_indices:
                    model.add_bool_or([contacts[min(i, s), max(i, s)] for s in stair_indices])

    if value.requireAccess:
        ordinary_indices = [i for i, room in enumerate(value.rooms) if not is_service(room.type)]
        if passage:
            def ordinary_passage_contact(room, span, prefix):
                opts = []
                clear_door = span - wall
                if passage["mode"] == "edge":
                    # South of front-edge corridor: room.y == pd + hw, horizontal overlap >= clear_door + hw
                    f_s = model.new_bool_var(f"{prefix}:S")
                    model.add(room["y"] == passage["ord_ye"]).only_enforce_if(f_s)
                    model.add(room["xe"] - passage["x"] >= clear_door + hw).only_enforce_if(f_s)
                    model.add(passage["xe"] - room["x"] >= clear_door + hw).only_enforce_if(f_s)
                    model.add(room["w"] + wall >= span).only_enforce_if(f_s)
                    opts.append(f_s)
                    if passage["h"] >= clear_door:
                        f_w = model.new_bool_var(f"{prefix}:W")
                        model.add(room["xe"] == passage["ord_x"]).only_enforce_if(f_w)
                        model.add(passage["x"] >= hw).only_enforce_if(f_w)
                        model.add(passage["ye"] - room["y"] >= clear_door + hw).only_enforce_if(f_w)
                        model.add(room["ye"] >= clear_door + hw).only_enforce_if(f_w)
                        opts.append(f_w)
                        f_e = model.new_bool_var(f"{prefix}:E")
                        model.add(room["x"] == passage["ord_xe"]).only_enforce_if(f_e)
                        model.add(passage["xe"] <= width - hw).only_enforce_if(f_e)
                        model.add(passage["ye"] - room["y"] >= clear_door + hw).only_enforce_if(f_e)
                        model.add(room["ye"] >= clear_door + hw).only_enforce_if(f_e)
                        opts.append(f_e)
                else:
                    f_w = model.new_bool_var(f"{prefix}:W")
                    model.add(room["xe"] == passage["ord_x"]).only_enforce_if(f_w)
                    model.add(passage["ye"] - room["y"] >= span).only_enforce_if(f_w)
                    model.add(room["ye"] >= span).only_enforce_if(f_w)
                    model.add(room["d"] + wall >= span).only_enforce_if(f_w)
                    opts.append(f_w)
                    f_e = model.new_bool_var(f"{prefix}:E")
                    model.add(room["x"] == passage["ord_xe"]).only_enforce_if(f_e)
                    model.add(passage["ye"] - room["y"] >= span).only_enforce_if(f_e)
                    model.add(room["ye"] >= span).only_enforce_if(f_e)
                    model.add(room["d"] + wall >= span).only_enforce_if(f_e)
                    opts.append(f_e)
                    if passage["w"] >= clear_door:
                        f_s = model.new_bool_var(f"{prefix}:S")
                        model.add(room["y"] == passage["ord_ye"]).only_enforce_if(f_s)
                        model.add(passage["ye"] <= depth - hw).only_enforce_if(f_s)
                        model.add(room["xe"] - passage["x"] >= clear_door + hw).only_enforce_if(f_s)
                        model.add(passage["xe"] - room["x"] >= clear_door + hw).only_enforce_if(f_s)
                        model.add(room["w"] + wall >= span).only_enforce_if(f_s)
                        opts.append(f_s)
                edge = model.new_bool_var(prefix)
                model.add(sum(opts) >= edge)
                model.add(sum(opts) <= len(opts) * edge)
                return edge

            passage_contacts = {}
            for i in ordinary_indices:
                room = value.rooms[i]
                door = value.bathroomDoorWidthM if room.type == "bathroom" else value.doorWidthM
                span = ceil_tick(door + value.internalWallM + .1) * HALF
                passage_contacts[i] = ordinary_passage_contact(rooms[i], span, f"passage-contact{i}")
                objective_terms.append(80 * passage_contacts[i])

            by_id = {room.id: i for i, room in enumerate(value.rooms)}
            for i in ordinary_indices:
                room = value.rooms[i]
                if room.accessMode == "ensuite":
                    j = by_id[room.bedroomId]
                    model.add(contacts[min(i, j), max(i, j)] == 1)
                elif room.type == "living":
                    model.add(passage_contacts[i] == 1)
                else:
                    # In edge-corridor mode, rooms enter through Living (or Dining for Kitchen, or Dining/Living from edge corridor) — not private bedrooms from exterior verandah!
                    can_use_corr = passage["mode"] != "edge" or room.type in ("living", "dining")
                    opts = ([passage_contacts[i]] if can_use_corr else []) + [
                        contacts[min(i, j), max(i, j)] for j in ordinary_indices
                        if j != i and (value.rooms[j].type == "living"
                                       or (room.type == "kitchen" and value.rooms[j].type == "dining")
                                       or (passage["mode"] == "edge" and value.rooms[j].type == "dining" and room.type in ("bedroom", "bathroom", "pooja")))]
                    model.add_bool_or(opts)
        else:
            public = [i for i in ordinary_indices if value.rooms[i].type in ("living", "dining", "kitchen", "pooja")]
            if not public:
                raise HTTPException(422, "CP-SAT access requires a living, kitchen or pooja frontage root. No private room was treated as public transit.")
            root = next((i for i in public if value.rooms[i].type == "living"), public[0])
            model.add(rooms[root]["y"] == 0)
            model.add(rooms[root]["w"] >= ceil_tick(value.doorWidthM + .1) * HALF)
            ranks = [model.new_int_var(0, len(rooms) - 1, f"rank{i}") for i in range(len(rooms))]
            model.add(ranks[root] == 0)
            by_id = {room.id: i for i, room in enumerate(value.rooms)}
            has_living = any(value.rooms[i].type == "living" for i in ordinary_indices)
            for i in ordinary_indices:
                room = value.rooms[i]
                if i == root:
                    continue
                if room.accessMode == "ensuite":
                    possible = [by_id[room.bedroomId]]
                elif has_living:
                    possible = [j for j in ordinary_indices if j != i and (
                        value.rooms[j].type == "living"
                        or (room.type == "kitchen" and value.rooms[j].type == "dining")
                        or (room.type in ("bedroom", "bathroom", "pooja") and value.rooms[j].type == "dining")
                    )]
                else:
                    possible = public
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
        coordinate = exact_tick(balcony.coordinate - origin, "Fixed balcony boundary") * HALF
        edge = {"N": room["y"], "S": room["ye"], "W": room["x"], "E": room["xe"]}[balcony.edge]
        model.add(edge == coordinate)
        span_origin = value.core.x if horizontal else value.core.y
        lo, hi = ceil_tick(balcony.lo - span_origin) * HALF, floor_tick(balcony.hi - span_origin) * HALF
        begin, end = (room["x"], room["xe"]) if horizontal else (room["y"], room["ye"])
        needed = ceil_tick(value.balconyDoorWidthM + .1) * HALF
        model.add(end - lo >= needed)
        model.add(hi - begin >= needed)
        model.add(end - begin >= needed)
        if hi - lo < needed:
            model.add(False)

    # Master bedroom (first bedroom) should generally have the biggest attached bathroom.
    master_bed = next((r["request"] for r in rooms if r["request"].type == "bedroom"), None)
    master_bath_idx = (
        next(
            (i for i, r in enumerate(rooms)
             if r["request"].type == "bathroom"
             and r["request"].accessMode == "ensuite"
             and r["request"].bedroomId == master_bed.id),
            None,
        )
        if master_bed is not None
        else None
    )
    if master_bath_idx is not None and "area" in rooms[master_bath_idx]:
        mb_area = rooms[master_bath_idx]["area"]
        objective_terms.append(25 * mb_area)
        for j, other in enumerate(rooms):
            if j == master_bath_idx or other["request"].type != "bathroom" or "area" not in other:
                continue
            mb_ge = model.new_bool_var(f"master-bath-ge:{j}")
            model.add(mb_area >= other["area"]).only_enforce_if(mb_ge)
            model.add(mb_area <= other["area"] - 1).only_enforce_if(mb_ge.Not())
            objective_terms.append(4000 * mb_ge)

    if objective_terms:
        model.maximize(sum(objective_terms))

    error = model.validate()
    if error:
        raise HTTPException(422, "CP-SAT model validation failed; no proposal was generated.")
    candidates = []
    statuses = []
    max_runs = min(value.maxCandidates, 6)

    forbidden_type_pairs = {frozenset(("pooja", "bathroom"))}
    for rule in value.adjacency:
        if rule.relation == "forbidden":
            forbidden_type_pairs.add(frozenset((rule.fromType, rule.toType)))
    balcony_pinned = {(next(idx for idx, r in enumerate(rooms) if r["request"].id == b.roomId), b.edge) for b in value.balconies}

    def close_gaps(boxes, corr_state):
        """Deterministically expand flexible rooms and open edge corridor flush into adjacent empty voids."""
        def conflicts_forbidden(idx, nx, ny, nxe, nye):
            t_i = rooms[idx]["request"].type
            for j, bj in enumerate(boxes):
                if j == idx:
                    continue
                t_j = rooms[j]["request"].type
                pair = frozenset((t_i, t_j))
                if pair not in forbidden_type_pairs:
                    continue
                off = hw if boxes[j][7] else 0
                wall_clear = wall if not boxes[j][7] else 0
                ox = min(nxe, bj[2] + off) - max(nx, bj[0] - off)
                oy = min(nye, bj[3] + off) - max(ny, bj[1] - off)
                if (ox >= -wall_clear and oy > 0) or (oy >= -wall_clear and ox > 0):
                    return True
            return False

        def corr_ord_box():
            if corr_state is None:
                return None
            cx, cw_c, cye = corr_state[0], corr_state[1], corr_state[2]
            cxe = cx + cw_c
            if corr_state[3] == "edge":
                return (max(0, cx - hw), 0, min(width, cxe + hw), min(depth, cye + hw))
            return (cx - hw, 0, cxe + hw, min(depth, cye + hw))

        # Expand primary rooms first (bedrooms/living/dining/kitchen/pooja), then master bathroom, then other bathrooms, then open edge corridor.
        order = (
            [i for i in range(len(boxes)) if not boxes[i][7] and rooms[i]["request"].type != "bathroom"]
            + ([master_bath_idx] if master_bath_idx is not None and not boxes[master_bath_idx][7] else [])
            + [i for i in range(len(boxes)) if not boxes[i][7] and rooms[i]["request"].type == "bathroom" and i != master_bath_idx]
        )
        for _ in range(6):
            moved = False
            cbox = corr_ord_box()
            for i in order:
                b = boxes[i]
                lw_i, ld_i, hw_i, hd_i = domains[i]
                rot = b[6]
                max_w = hd_i if rot else hw_i
                max_d = hw_i if rot else hd_i
                is_secondary_bath = (
                    master_bath_idx is not None
                    and i != master_bath_idx
                    and rooms[i]["request"].type == "bathroom"
                )
                mb_area_cap = boxes[master_bath_idx][4] * boxes[master_bath_idx][5] if is_secondary_bath else None
                for side in ("E", "W", "S", "N"):
                    if (i, side) in balcony_pinned:
                        continue
                    x, y, xe, ye, w, d = b[0], b[1], b[2], b[3], b[4], b[5]
                    if side in ("E", "W"):
                        budget = max_w - w
                        if budget <= 0:
                            continue
                        limit = (width - xe) if side == "E" else x
                        limit = min(limit, budget)
                        for j, bj in enumerate(boxes):
                            if j == i:
                                continue
                            off = hw if bj[7] else 0
                            oy0, oy1 = bj[1] - off, bj[3] + off
                            if y < oy1 and ye > oy0:
                                ox0, ox1 = bj[0] - off, bj[2] + off
                                if side == "E" and ox0 >= xe:
                                    limit = min(limit, ox0 - xe)
                                elif side == "W" and ox1 <= x:
                                    limit = min(limit, x - ox1)
                        if cbox is not None:
                            cx0, cy0, cx1, cy1 = cbox
                            if y < cy1 and ye > cy0:
                                if side == "E" and cx0 >= xe:
                                    limit = min(limit, cx0 - xe)
                                elif side == "W" and cx1 <= x:
                                    limit = min(limit, x - cx1)
                        if limit <= 0:
                            continue
                        if mb_area_cap is not None and (w + limit) * d > mb_area_cap:
                            limit = max(0, (mb_area_cap // max(1, d)) - w)
                        if limit <= 0:
                            continue
                        nx = x - limit if side == "W" else x
                        nxe = xe + limit if side == "E" else xe
                        if conflicts_forbidden(i, nx, y, nxe, ye):
                            continue
                        b[0], b[2], b[4] = nx, nxe, w + limit
                        moved = True
                    else:
                        budget = max_d - d
                        if budget <= 0:
                            continue
                        limit = (depth - ye) if side == "S" else y
                        limit = min(limit, budget)
                        for j, bj in enumerate(boxes):
                            if j == i:
                                continue
                            off = hw if bj[7] else 0
                            ox0, ox1 = bj[0] - off, bj[2] + off
                            if x < ox1 and xe > ox0:
                                oy0, oy1 = bj[1] - off, bj[3] + off
                                if side == "S" and oy0 >= ye:
                                    limit = min(limit, oy0 - ye)
                                elif side == "N" and oy1 <= y:
                                    limit = min(limit, y - oy1)
                        if cbox is not None:
                            cx0, cy0, cx1, cy1 = cbox
                            if x < cx1 and xe > cx0:
                                if side == "S" and cy0 >= ye:
                                    limit = min(limit, cy0 - ye)
                                elif side == "N" and cy1 <= y:
                                    limit = min(limit, y - cy1)
                        if limit <= 0:
                            continue
                        if mb_area_cap is not None and w * (d + limit) > mb_area_cap:
                            limit = max(0, (mb_area_cap // max(1, w)) - d)
                        if limit <= 0:
                            continue
                        ny = y - limit if side == "N" else y
                        nye = ye + limit if side == "S" else ye
                        if conflicts_forbidden(i, x, ny, xe, nye):
                            continue
                        b[1], b[3], b[5] = ny, nye, d + limit
                        moved = True
            # In open front-edge corridor mode, extend the front verandah horizontally flush to adjacent rooms/edges so no front strip is left empty.
            if corr_state is not None and corr_state[3] == "edge":
                cx, cw_c, cye = corr_state[0], corr_state[1], corr_state[2]
                cxe = cx + cw_c
                # Expand East
                lim_e = width - cxe
                for bj in boxes:
                    if bj[7]:
                        if 0 < bj[3] and cye > bj[1] and bj[0] >= cxe:
                            lim_e = min(lim_e, bj[0] - cxe)
                    else:
                        if 0 < bj[3] and (cye + hw) > bj[1] and (bj[0] - hw) >= cxe:
                            lim_e = min(lim_e, (bj[0] - hw) - cxe)
                if lim_e > 0:
                    corr_state[1] += lim_e
                    cxe += lim_e
                    moved = True
                # Expand West
                lim_w = cx
                for bj in boxes:
                    if bj[7]:
                        if 0 < bj[3] and cye > bj[1] and bj[2] <= cx:
                            lim_w = min(lim_w, cx - bj[2])
                    else:
                        if 0 < bj[3] and (cye + hw) > bj[1] and (bj[2] + hw) <= cx:
                            lim_w = min(lim_w, cx - (bj[2] + hw))
                if lim_w > 0:
                    corr_state[0] -= lim_w
                    corr_state[1] += lim_w
                    moved = True
            if not moved:
                break

    emitted_signatures = set()
    for attempt in range(max_runs):
        remaining = TOTAL_SECONDS - (monotonic() - start)
        if remaining <= 0:
            statuses.append("UNKNOWN")
            break
        solver = cp_model.CpSolver()
        solver.parameters.num_workers = 1
        solver.parameters.random_seed = (value.seed + attempt * 7919) % 2147483647
        solver.parameters.max_time_in_seconds = min(FIRST_SOLVE_SECONDS if attempt == 0 else PER_SOLVE_SECONDS, remaining)
        solver.parameters.randomize_search = attempt > 0
        status = solver.solve(model)
        name = solver.status_name(status)
        statuses.append(name)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            break
        values = [solver.value(variable) for variable in variables]
        val_of = lambda expr: expr if isinstance(expr, int) else solver.value(expr)
        boxes = [
            [
                solver.value(room["x"]), solver.value(room["y"]),
                solver.value(room["xe"]), solver.value(room["ye"]),
                solver.value(room["w"]), solver.value(room["d"]),
                bool(solver.value(room["rotated"])), room["service"],
            ]
            for room in rooms
        ]
        corr_state = (
            [val_of(passage["x"]), val_of(passage["w"]), val_of(passage["ye"]), passage["mode"]]
            if passage else None
        )
        close_gaps(boxes, corr_state)
        sig = (
            tuple((b[0], b[1], b[4], b[5]) for b in boxes),
            (corr_state[0], corr_state[1], corr_state[2]) if corr_state else None,
        )
        if sig not in emitted_signatures:
            emitted_signatures.add(sig)
            placements = []
            for room, box in zip(rooms, boxes):
                offset = wall if room["service"] else hw
                item = {
                    "id": room["request"].id, "rotated": box[6],
                    "carpet": {
                        "x": value.core.x + (box[0] + offset) / UNIT,
                        "y": value.core.y + (box[1] + offset) / UNIT,
                        "w": box[4] / UNIT, "h": box[5] / UNIT,
                    },
                }
                if room["stairEntryFlags"]:
                    for edge_name, flag in room["stairEntryFlags"].items():
                        if solver.value(flag):
                            item["stairEntryEdge"] = edge_name
                            break
                placements.append(item)
            candidate = {"placements": placements, "status": name}
            if corr_state:
                candidate["passage"] = {
                    "x": value.core.x + corr_state[0] / UNIT,
                    "y": value.core.y,
                    "w": corr_state[1] / UNIT,
                    "h": corr_state[2] / UNIT,
                }
            candidates.append(candidate)
        if len(candidates) >= value.maxCandidates:
            break
        # Require distinct layouts between subsequent options.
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
        "messages": messages + ["Solver statuses refer only to the finite-lattice model and subsequent diversity exclusions."],
        "wallTimeSeconds": monotonic() - start,
    }
