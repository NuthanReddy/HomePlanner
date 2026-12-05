"""Deterministic post-solve gap closure and candidate serialization for CP-SAT AI plans."""
from .ai_plans_schema import UNIT


def close_gaps(
    boxes,
    corr_state,
    *,
    rooms,
    domains,
    width: int,
    depth: int,
    wall: int,
    hw: int,
    forbidden_type_pairs: set,
    balcony_pinned: set,
    master_bath_idx: int | None,
) -> None:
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
            _lw_i, _ld_i, hw_i, hd_i = domains[i]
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


def serialize_candidate(rooms, boxes, corr_state, *, core, wall: int, hw: int, status_name: str, solver) -> dict:
    placements = []
    for room, box in zip(rooms, boxes):
        offset = wall if room["service"] else hw
        item = {
            "id": room["request"].id,
            "rotated": box[6],
            "carpet": {
                "x": core.x + (box[0] + offset) / UNIT,
                "y": core.y + (box[1] + offset) / UNIT,
                "w": box[4] / UNIT,
                "h": box[5] / UNIT,
            },
        }
        if room["stairEntryFlags"]:
            for edge_name, flag in room["stairEntryFlags"].items():
                if solver.value(flag):
                    item["stairEntryEdge"] = edge_name
                    break
        placements.append(item)
    candidate = {"placements": placements, "status": status_name}
    if corr_state:
        candidate["passage"] = {
            "x": core.x + corr_state[0] / UNIT,
            "y": core.y,
            "w": corr_state[1] / UNIT,
            "h": corr_state[2] / UNIT,
        }
    return candidate
