import copy
import math
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from backend.ai_plans import SolveInput, solve_plans
import test_platform_api as platform_fixture


def brief(width=10, depth=8):
    def room(identifier, kind, w, d, **kwargs):
        return {"id": identifier, "type": kind, "range": {
            "minW": w, "maxW": w * 1.5 if kind == "living" else w,
            "minD": d, "maxD": d * 1.45 if kind == "living" else d,
        }, **kwargs}
    return {
        "requestId": "test-synthetic-only", "core": {"x": .0635, "y": .4, "w": width, "h": depth},
        "internalWallM": .127, "doorWidthM": .9, "bathroomDoorWidthM": .75, "balconyDoorWidthM": 1.2,
        "rooms": [room("living-1", "living", 3.048, 3.048), room("bed-1", "bedroom", 3.048, 3.048),
                  room("kitchen-1", "kitchen", 2.4384, 2.4384),
                  room("bath-1", "bathroom", 1.524, 2.1336, accessMode="shared", bedroomId=None),
                  room("bath-2", "bathroom", 1.524, 2.1336, accessMode="ensuite", bedroomId="bed-1")],
        "allowRotation": True, "requireAccess": True, "seed": 1, "maxCandidates": 4,
    }


class SolverTests(unittest.TestCase):
    def test_clear_spine_and_exterior_bathrooms_are_actual_solver_geometry(self):
        data = brief()
        data["passageWidthM"] = .9144
        data["corridorMode"] = "internal"
        data["maxCandidates"] = 2
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            passage = candidate["passage"]
            self.assertAlmostEqual(passage["w"], .9144, delta=.00011)
            self.assertGreater(passage["h"], 0)
            self.assertLessEqual(passage["h"], data["core"]["h"] + .00011)
            self.assertEqual(passage["y"], data["core"]["y"])
            modules = {item["id"]: {"x": item["carpet"]["x"]-.0635,
                       "y": item["carpet"]["y"]-.0635,
                       "w": item["carpet"]["w"]+.127, "h": item["carpet"]["h"]+.127}
                       for item in candidate["placements"]}
            for room in data["rooms"]:
                box = modules[room["id"]]
                self.assertTrue(
                    box["x"]+box["w"]+.0635 <= passage["x"]+1e-8
                    or box["x"]-.0635 >= passage["x"]+passage["w"]-1e-8
                    or box["y"]-.0635 >= passage["y"]+passage["h"]-1e-8
                )
                if room["type"] == "bathroom":
                    self.assertTrue(any(abs(gap)<.00011 for gap in (
                        box["x"]-data["core"]["x"],box["y"]-data["core"]["y"],
                        data["core"]["x"]+data["core"]["w"]-box["x"]-box["w"],
                        data["core"]["y"]+data["core"]["h"]-box["y"]-box["h"])))

    def test_external_and_internal_staircase_with_adjacent_lift_and_area_fill(self):
        ft = 0.3048
        # Case 1: No stair/lift -> direct Living entry, no forced middle corridor, high gap-closed fill.
        direct = brief(34 * ft, 28 * ft)
        direct["corridorMode"] = "none"
        direct["maxCandidates"] = 2
        direct["rooms"][0]["range"] = {"minW": 12 * ft, "minD": 14 * ft, "maxW": 24 * ft, "maxD": 24 * ft}
        direct["rooms"][1]["range"] = {"minW": 9 * ft, "minD": 10 * ft, "maxW": 18 * ft, "maxD": 18 * ft}
        direct["rooms"][2]["range"] = {"minW": 6 * ft, "minD": 8 * ft, "maxW": 14 * ft, "maxD": 14 * ft}
        direct["rooms"][3]["range"] = {"minW": 5 * ft, "minD": 7 * ft, "maxW": 7 * ft, "maxD": 9 * ft}
        direct["rooms"][4]["range"] = {"minW": 5 * ft, "minD": 7 * ft, "maxW": 7 * ft, "maxD": 9 * ft}
        direct["rooms"].extend([
            {"id": "dining-1", "type": "dining", "range": {"minW": 8 * ft, "minD": 8 * ft, "maxW": 16 * ft, "maxD": 16 * ft}},
            {"id": "bed-2", "type": "bedroom", "range": {"minW": 9 * ft, "minD": 10 * ft, "maxW": 18 * ft, "maxD": 18 * ft}},
        ])
        direct_res = solve_plans(SolveInput(**direct))
        self.assertEqual(direct_res["status"], "FEASIBLE", direct_res)
        self.assertNotIn("passage", direct_res["candidates"][0])
        direct_occ = sum((p["carpet"]["w"] + .127) * (p["carpet"]["h"] + .127) for p in direct_res["candidates"][0]["placements"])
        self.assertGreater(direct_occ / (direct["core"]["w"] * direct["core"]["h"]), 0.92)

        # Case 2 & 3: External (open front-edge corridor) and Internal (compact interior passage) staircase + adjacent lift.
        for mode in ("external", "internal"):
            data = brief(34 * ft, 28 * ft)
            data["passageWidthM"] = 3 * ft
            data["stairPlacement"] = mode
            data["corridorMode"] = "edge" if mode == "external" else "internal"
            data["maxCandidates"] = 2
            data["rooms"][0]["range"] = {"minW": 12 * ft, "minD": 14 * ft, "maxW": 22 * ft, "maxD": 22 * ft}
            data["rooms"][1]["range"] = {"minW": 9 * ft, "minD": 10 * ft, "maxW": 16 * ft, "maxD": 16 * ft}
            data["rooms"][2]["range"] = {"minW": 6 * ft, "minD": 8 * ft, "maxW": 12 * ft, "maxD": 14 * ft}
            data["rooms"][3]["range"] = {"minW": 5 * ft, "minD": 7 * ft, "maxW": 7 * ft, "maxD": 9 * ft}
            data["rooms"][4]["range"] = {"minW": 5 * ft, "minD": 7 * ft, "maxW": 7 * ft, "maxD": 9 * ft}
            data["rooms"].extend([
                {"id": "bed-2", "type": "bedroom", "range": {"minW": 9 * ft, "minD": 10 * ft, "maxW": 16 * ft, "maxD": 16 * ft}},
                {"id": "stair-1", "type": "staircase", "range": {"minW": 5 * ft, "minD": 10 * ft, "maxW": 5 * ft, "maxD": 10 * ft}},
                {"id": "lift-1", "type": "lift", "range": {"minW": 5 * ft, "minD": 5.5 * ft, "maxW": 5 * ft, "maxD": 5.5 * ft}},
            ])
            result = solve_plans(SolveInput(**data))
            self.assertEqual(result["status"], "FEASIBLE", result)
            cand = result["candidates"][0]
            passage = cand["passage"]
            if mode == "external":
                self.assertAlmostEqual(passage["y"], data["core"]["y"], delta=.00011)
                self.assertAlmostEqual(passage["h"], 3 * ft, delta=.00011)
            else:
                self.assertAlmostEqual(passage["w"], 3 * ft, delta=.00011)
            by_id = {p["id"]: p for p in cand["placements"]}
            stair, lift = by_id["stair-1"], by_id["lift-1"]
            self.assertIn(stair.get("stairEntryEdge"), ("W", "E", "N"))
            sf = {"x": stair["carpet"]["x"] - .127, "y": stair["carpet"]["y"] - .127,
                  "w": stair["carpet"]["w"] + .254, "h": stair["carpet"]["h"] + .254}
            lf = {"x": lift["carpet"]["x"] - .127, "y": lift["carpet"]["y"] - .127,
                  "w": lift["carpet"]["w"] + .254, "h": lift["carpet"]["h"] + .254}
            for p in cand["placements"]:
                if p["id"] in ("stair-1", "lift-1"):
                    continue
                c = p["carpet"]
                for fp in (sf, lf):
                    ox = min(fp["x"] + fp["w"], c["x"] + c["w"]) - max(fp["x"], c["x"])
                    oy = min(fp["y"] + fp["h"], c["y"] + c["h"]) - max(fp["y"], c["y"])
                    self.assertFalse(ox > 1e-6 and oy > 1e-6, f"Service overlapped {p['id']}")
            if mode == "external":
                self.assertTrue(any(abs(gap) < .00011 for gap in (
                    sf["x"] - data["core"]["x"], sf["y"] - data["core"]["y"],
                    data["core"]["x"] + data["core"]["w"] - sf["x"] - sf["w"],
                    data["core"]["y"] + data["core"]["h"] - sf["y"] - sf["h"])))
            ox = min(lf["x"] + lf["w"], sf["x"] + sf["w"]) - max(lf["x"], sf["x"])
            oy = min(lf["y"] + lf["h"], sf["y"] + sf["h"]) - max(lf["y"], sf["y"])
            self.assertTrue((abs(ox) < .0002 and oy > .1) or (abs(oy) < .0002 and ox > .1))
            lox = min(lf["x"] + lf["w"], passage["x"] + passage["w"]) - max(lf["x"], passage["x"])
            loy = min(lf["y"] + lf["h"], passage["y"] + passage["h"]) - max(lf["y"], passage["y"])
            self.assertTrue((abs(lox) < .0002 and loy >= .99) or (abs(loy) < .0002 and lox >= .99))
            occupied = passage["w"] * passage["h"] + sum(
                (p["carpet"]["w"] + (.254 if p["id"] in ("stair-1", "lift-1") else .127))
                * (p["carpet"]["h"] + (.254 if p["id"] in ("stair-1", "lift-1") else .127))
                for p in cand["placements"]
            )
            self.assertGreater(occupied / (data["core"]["w"] * data["core"]["h"]), 0.88)

    def test_required_kitchen_corner_edges_are_hard_for_all_orientations(self):
        for edges in (["S", "E"], ["N", "E"], ["N", "W"], ["S", "W"]):
            data = brief()
            data["requireAccess"] = False
            data["maxCandidates"] = 1
            data["rooms"][2]["requiredEdges"] = edges
            result = solve_plans(SolveInput(**data))
            self.assertEqual(result["status"], "FEASIBLE", result)
            kitchen = next(p["carpet"] for p in result["candidates"][0]["placements"] if p["id"] == "kitchen-1")
            gaps = {"N": kitchen["y"] - .0635 - data["core"]["y"],
                    "W": kitchen["x"] - .0635 - data["core"]["x"],
                    "S": data["core"]["y"] + data["core"]["h"] - kitchen["y"] - kitchen["h"] - .0635,
                    "E": data["core"]["x"] + data["core"]["w"] - kitchen["x"] - kitchen["w"] - .0635}
            for edge in edges:
                self.assertAlmostEqual(gaps[edge], 0, delta=.00011)
        data = brief()
        data["rooms"][2]["requiredEdges"] = ["S", "E"]
        data["rooms"].append({**copy.deepcopy(data["rooms"][2]), "id": "kitchen-2"})
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["candidates"], [])

    def test_kitchen_bathroom_separation_is_default_and_cannot_be_overridden(self):
        data = brief()
        before = copy.deepcopy(data)
        parsed = SolveInput(**data)
        self.assertEqual(data, before)
        self.assertTrue(any({rule.fromType, rule.toType} == {"kitchen", "bathroom"}
                            and rule.relation == "forbidden" for rule in parsed.adjacency))
        result = solve_plans(parsed)
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            boxes = {p["id"]: p["carpet"] for p in candidate["placements"]}
            kitchen = boxes["kitchen-1"]
            for identifier in ("bath-1", "bath-2"):
                bath = boxes[identifier]
                ox = min(kitchen["x"] + kitchen["w"] + .0635, bath["x"] + bath["w"] + .0635) - max(kitchen["x"] - .0635, bath["x"] - .0635)
                oy = min(kitchen["y"] + kitchen["h"] + .0635, bath["y"] + bath["h"] + .0635) - max(kitchen["y"] - .0635, bath["y"] - .0635)
                self.assertFalse(abs(ox) < 1e-8 and oy > 1e-8 or abs(oy) < 1e-8 and ox > 1e-8)
        with self.assertRaises(ValidationError):
            SolveInput(**{**data, "adjacency": [
                {"fromType": "bathroom", "toType": "kitchen", "relation": "required"}]})

    def test_required_and_forbidden_adjacency_are_solver_constraints(self):
        data = brief()
        data["requireAccess"] = False
        data["adjacency"] = [
            {"fromType": "kitchen", "toType": "living", "relation": "required"},
            {"fromType": "bedroom", "toType": "kitchen", "relation": "forbidden"},
        ]
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            boxes = {p["id"]: p["carpet"] for p in candidate["placements"]}
            def shared(a, b):
                ox = min(a["x"] + a["w"] + .0635, b["x"] + b["w"] + .0635) - max(a["x"] - .0635, b["x"] - .0635)
                oy = min(a["y"] + a["h"] + .0635, b["y"] + b["h"] + .0635) - max(a["y"] - .0635, b["y"] - .0635)
                return oy if abs(ox) < 1e-8 else ox if abs(oy) < 1e-8 else 0
            self.assertGreaterEqual(shared(boxes["kitchen-1"], boxes["living-1"]) + 1e-8, .9 + .127 + .1)
            self.assertLessEqual(shared(boxes["bed-1"], boxes["kitchen-1"]), 1e-8)

    def test_adjacency_preflight_rejects_same_and_conflicting_types(self):
        for rules in [
            [{"fromType": "kitchen", "toType": "kitchen", "relation": "required"}],
            [{"fromType": "living", "toType": "kitchen", "relation": "required"},
             {"fromType": "kitchen", "toType": "living", "relation": "forbidden"}],
        ]:
            with self.assertRaises(ValidationError):
                SolveInput(**{**brief(), "adjacency": rules})

    def test_optional_adjacency_and_inactive_zero_count_types_do_not_block_other_rooms(self):
        data = brief()
        data["adjacency"] = [{"fromType": "pooja", "toType": "living", "relation": "required"}]
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        self.assertTrue(any("Inactive adjacency" in message for message in result["messages"]))
        self.assertEqual({p["id"] for p in result["candidates"][0]["placements"]},
                         {room["id"] for room in data["rooms"]})

    def test_adjacency_infeasibility_does_not_silently_relax_access(self):
        data = brief()
        data["rooms"] = data["rooms"][:2]
        data["adjacency"] = [{"fromType": "bedroom", "toType": "living", "relation": "forbidden"}]
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["candidates"], [])

    def test_real_solver_mandatory_rooms_containment_ranges_contacts_and_no_mutation(self):
        data = brief()
        before = copy.deepcopy(data)
        result = solve_plans(SolveInput(**data))
        self.assertEqual(data, before)
        self.assertEqual(result["engine"]["name"], "OR-Tools CP-SAT")
        self.assertEqual(result["engine"]["version"], "9.14.6206")
        self.assertEqual(result["status"], "FEASIBLE", result)
        self.assertEqual(len(result["candidates"]), 4, result)
        for i, candidate in enumerate(result["candidates"]):
            for previous in result["candidates"][:i]:
                before_rooms = {p["id"]: p["carpet"] for p in previous["placements"]}
                distance = sum(
                    abs(p["carpet"][key] - before_rooms[p["id"]][key]) /
                    (data["core"]["w"] if key in ("x", "w") else data["core"]["h"])
                    for p in candidate["placements"] for key in ("x", "y", "w", "h")
                ) / len(data["rooms"])
                self.assertGreaterEqual(distance + 1e-8, .04)
        for candidate in result["candidates"]:
            modules = {}
            for p in candidate["placements"]:
                r = p["carpet"]
                self.assertTrue(all(math.isfinite(v) for v in r.values()))
                modules[p["id"]] = (r["x"] - .0635, r["y"] - .0635, r["w"] + .127, r["h"] + .127)
                requested = next(room for room in data["rooms"] if room["id"] == p["id"])["range"]
                w, d = (r["h"], r["w"]) if p["rotated"] else (r["w"], r["h"])
                self.assertGreaterEqual(w + 1e-8, requested["minW"])
                self.assertLessEqual(w, requested["maxW"] + 1e-8)
                self.assertGreaterEqual(d + 1e-8, requested["minD"])
                self.assertLessEqual(d, requested["maxD"] + 1e-8)
            self.assertEqual(set(modules), {room["id"] for room in data["rooms"]})
            for x, y, w, d in modules.values():
                self.assertGreaterEqual(x + 1e-8, data["core"]["x"])
                self.assertGreaterEqual(y + 1e-8, data["core"]["y"])
                self.assertLessEqual(x + w, data["core"]["x"] + data["core"]["w"] + 1e-8)
                self.assertLessEqual(y + d, data["core"]["y"] + data["core"]["h"] + 1e-8)
            items = list(modules.items())
            neighbors = {identifier: set() for identifier in modules}
            for i, (aid, a) in enumerate(items):
                for bid, b in items[i + 1:]:
                    ox = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
                    oy = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
                    self.assertFalse(ox > 1e-8 and oy > 1e-8)
                    needed = (.75 if "bath" in aid or "bath" in bid else .9) + .127 + .1
                    if abs(ox) < 1e-8 and oy >= needed - 1e-8 or abs(oy) < 1e-8 and ox >= needed - 1e-8:
                        neighbors[aid].add(bid)
                        neighbors[bid].add(aid)
            self.assertAlmostEqual(modules["living-1"][1], data["core"]["y"])
            self.assertIn("bed-1", neighbors["bath-2"])
            public = {"living-1", "kitchen-1"}
            reachable = {"living-1"}
            for _ in modules:
                reachable.update(other for parent in list(reachable & public) for other in neighbors[parent])
            self.assertTrue({"bed-1", "kitchen-1", "bath-1"}.issubset(reachable))

    def test_area_impossibility_is_discrete_infeasible_not_unknown(self):
        result = solve_plans(SolveInput(**brief(2, 2)))
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["candidates"], [])

    def test_exhausted_budget_is_unknown_not_infeasible(self):
        with patch("backend.ai_plans.TOTAL_SECONDS", 0):
            result = solve_plans(SolveInput(**brief()))
        self.assertEqual(result["status"], "UNKNOWN")
        self.assertEqual(result["candidates"], [])

    def test_unavailable_engine_and_private_only_access_are_explicit(self):
        with patch.dict("sys.modules", {"ortools": None}):
            with self.assertRaisesRegex(HTTPException, "unavailable"):
                solve_plans(SolveInput(**brief()))
        data = brief()
        data["rooms"] = [data["rooms"][1]]
        with self.assertRaisesRegex(HTTPException, "frontage root"):
            solve_plans(SolveInput(**data))
        data["requireAccess"] = False
        self.assertEqual(solve_plans(SolveInput(**data))["status"], "FEASIBLE")

    def test_pooja_bathroom_contact_is_excluded(self):
        data = brief()
        pooja = {"id": "pooja-1", "type": "pooja", "range": {
            "minW": 1.524, "minD": 1.524, "maxW": 1.524, "maxD": 1.524,
        }}
        data["rooms"] = [data["rooms"][0], data["rooms"][3], pooja]
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            rooms = {p["id"]: p["carpet"] for p in candidate["placements"]}
            a, b = rooms["pooja-1"], rooms["bath-1"]
            ox = min(a["x"] + a["w"] + .0635, b["x"] + b["w"] + .0635) - max(a["x"] - .0635, b["x"] - .0635)
            oy = min(a["y"] + a["h"] + .0635, b["y"] + b["h"] + .0635) - max(a["y"] - .0635, b["y"] - .0635)
            self.assertFalse(ox > -0.127 + 1e-8 and oy > 1e-8 or oy > -0.127 + 1e-8 and ox > 1e-8)
        # Corner-only diagonal contact is allowed (consistent with kitchen/bathroom separation).
        diag = {
            "requestId": "pooja-corner-only", "core": {"x": 0, "y": 0, "w": 2.2, "h": 2.2},
            "internalWallM": .1, "doorWidthM": .5, "bathroomDoorWidthM": .5, "balconyDoorWidthM": 1.0,
            "rooms": [
                {"id": "l1", "type": "living", "range": {"minW": 1, "minD": 1, "maxW": 1, "maxD": 1}},
                {"id": "b1", "type": "bedroom", "range": {"minW": 1, "minD": 1, "maxW": 1, "maxD": 1}},
                {"id": "p1", "type": "pooja", "range": {"minW": 1, "minD": 1, "maxW": 1, "maxD": 1}},
                {"id": "ba1", "type": "bathroom", "range": {"minW": 1, "minD": 1, "maxW": 1, "maxD": 1}, "accessMode": "shared"},
            ],
            "allowRotation": False, "requireAccess": False, "seed": 1, "maxCandidates": 1,
        }
        self.assertEqual(solve_plans(SolveInput(**diag))["status"], "FEASIBLE")

    def test_rotation_is_explicit_and_unrounded_fixed_dimensions_refuse(self):
        data = brief(2.5, 3.5)
        data["rooms"] = [data["rooms"][2]]
        data["requireAccess"] = False
        data["rooms"][0]["range"] = {"minW": 3, "maxW": 3, "minD": 2, "maxD": 2}
        data["allowRotation"] = False
        self.assertEqual(solve_plans(SolveInput(**data))["status"], "INFEASIBLE")
        data["allowRotation"] = True
        result = solve_plans(SolveInput(**data))
        self.assertTrue(result["candidates"][0]["placements"][0]["rotated"])
        data["internalWallM"] = .12701
        with self.assertRaisesRegex(HTTPException, "not rounded"):
            solve_plans(SolveInput(**data))

    def test_strict_bounded_inputs_and_unresolved_ensuite(self):
        for change in (
            {"seed": True}, {"rooms": brief()["rooms"] * 5}, {"requireAccess": 1},
            {"core": {"x": 0, "y": 0, "w": float("nan"), "h": 8}},
        ):
            with self.assertRaises(ValidationError):
                SolveInput(**{**brief(), **change})
        data = brief()
        data["rooms"][-1]["bedroomId"] = "missing"
        with self.assertRaises(ValidationError):
            SolveInput(**data)

    def test_fixed_balcony_boundary_and_host(self):
        data = brief()
        data["balconies"] = [{"roomId": "living-1", "edge": "N", "coordinate": .4, "lo": .0635, "hi": 3.0635}]
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            room = next(p["carpet"] for p in candidate["placements"] if p["id"] == "living-1")
            self.assertAlmostEqual(room["y"] - .0635, .4)
        data["balconies"][0]["roomId"] = "bath-1"
        with self.assertRaisesRegex(HTTPException, "not eligible"):
            solve_plans(SolveInput(**data))

    def test_master_bedroom_gets_largest_attached_bathroom(self):
        data = brief(12, 10)
        for room in data["rooms"]:
            if room["type"] == "bathroom":
                room["range"] = {"minW": 1.4, "minD": 1.6, "maxW": 2.8, "maxD": 2.8}
        result = solve_plans(SolveInput(**data))
        self.assertEqual(result["status"], "FEASIBLE", result)
        for candidate in result["candidates"]:
            by_id = {p["id"]: p["carpet"] for p in candidate["placements"]}
            master_area = by_id["bath-2"]["w"] * by_id["bath-2"]["h"]
            other_area = by_id["bath-1"]["w"] * by_id["bath-1"]["h"]
            self.assertGreaterEqual(master_area + 1e-6, other_area)


class SolverApiTests(unittest.TestCase):
    setUp = platform_fixture.PlatformApiTests.setUp
    login = platform_fixture.PlatformApiTests.login

    def test_readonly_owned_authenticated_solve_and_concurrency(self):
        self.login()
        project = self.client.post("/api/v1/projects", json={"name": "Synthetic CP-SAT fixture"}).json()
        path = f"/api/v1/projects/{project['id']}/ai-plans/solve"
        before = self.client.get(f"/api/v1/projects/{project['id']}").json()
        result = self.client.post(path, json=brief())
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["status"], "FEASIBLE")
        self.assertEqual(self.client.get(f"/api/v1/projects/{project['id']}").json(), before)
        denied = self.client.post(path, json=brief(), headers={"x-csrf-token": "wrong"})
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(self.client.post("/api/v1/projects/00000000-0000-0000-0000-000000000000/ai-plans/solve", json=brief()).status_code, 404)
        from fastapi.testclient import TestClient
        with TestClient(self.app) as other:
            self.login("+12025550124", other)
            self.assertEqual(other.post(path, json=brief()).status_code, 404)
        with patch("backend.api.solve_plans") as solve:
            def nested(value):
                self.assertEqual(self.client.post(path, json=brief()).status_code, 429)
                return {"requestId": value.requestId, "status": "UNKNOWN"}
            solve.side_effect = nested
            self.assertEqual(self.client.post(path, json=brief()).status_code, 200)
        self.client.cookies.clear()
        self.assertEqual(self.client.post(path, json=brief()).status_code, 401)


if __name__ == "__main__":
    unittest.main()
