"""Authenticated preparation-only integration; no real engine or filesystem jobs."""
import copy
from io import BytesIO
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend import cfd
from backend.models import DesignSnapshot, LoginSession, Project
from cfd_case import prepare_case
from cfd_runtime import CfdError, CfdService, LocalRuntime, MAX_PAYLOAD_BYTES, RuntimeConfig
import test_platform_api as platform_tests


class NativeCfdTests(unittest.TestCase):
    setUp = platform_tests.PlatformApiTests.setUp
    login = platform_tests.PlatformApiTests.login

    def prepare(self):
        self.login()
        self.project = self.client.post("/api/v1/projects", json={}).json()["id"]
        self.path = f"/api/v1/projects/{self.project}/cfd"
        self.case = json.loads(Path("tests", "fixtures", "cfd-request.json").read_text(encoding="utf-8"))
        self.case["source"]["projectId"] = "imported-design-not-account-uuid"
        self.body = {"scope": cfd.SCOPE, "expected_design_version": 0, "case": self.case}
        self.workspace = Path(self.directory.name) / "never-created-cfd-jobs"
        self.service = CfdService(runtime=LocalRuntime(RuntimeConfig(enabled=False)), workspace_root=self.workspace)
        self.app.state.cfd_service = self.service
        processes = patch("subprocess.Popen", side_effect=AssertionError("No native CFD preparation may start a process"))
        processes.start()
        self.addCleanup(processes.stop)

    def change_saved_version(self):
        with Session(self.app.state.engine) as session:
            row = session.get(DesignSnapshot, self.project)
            if row:
                row.version += 1
            else:
                session.add(DesignSnapshot(project_id=self.project, version=1,
                                           document={"test": "separately changed saved record"}))
            session.commit()

    def test_preparation_and_zip_preserve_hashes_sources_and_account_working_copy_binding(self):
        self.prepare()
        original = copy.deepcopy(self.body)
        expected = prepare_case(self.case)
        prepared = self.client.post(self.path + "/prepare", json=self.body)
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertEqual(prepared.json()["manifest"], expected["manifest"])
        binding = cfd.context(self.project, 0)
        self.assertEqual(prepared.json()["native_context"], binding)
        self.assertNotEqual(prepared.json()["manifest"]["source"]["projectId"], binding["project_id"])
        package = self.client.post(self.path + "/package", json=self.body)
        self.assertEqual(package.status_code, 200, package.text[:200] if package.status_code != 200 else "")
        self.assertEqual(package.headers["content-type"], "application/zip")
        self.assertEqual(package.headers["x-homeplanner-project-id"], self.project)
        self.assertEqual(package.headers["x-homeplanner-design-version"], "0")
        self.assertEqual(package.headers["x-homeplanner-cfd-scope"], cfd.SCOPE)
        self.assertEqual(package.headers["x-homeplanner-cfd-case-hash"], expected["manifest"]["caseHash"])
        self.assertEqual(package.headers["cache-control"], "no-store")
        with ZipFile(BytesIO(package.content)) as archive:
            self.assertEqual(json.loads(archive.read("manifest.json")), expected["manifest"])
            self.assertEqual(json.loads(archive.read("request.json")), self.case)
            self.assertEqual(json.loads(archive.read("native-context.json")), binding)
            self.assertTrue(set(expected["files"]).issubset(archive.namelist()))
        self.assertEqual(self.body, original)
        self.assertFalse(self.workspace.exists())
        self.assertIsNone(self.service._worker)
        with Session(self.app.state.engine) as session:
            self.assertIsNone(session.get(DesignSnapshot, self.project))
            self.assertEqual(session.get(Project, self.project).version, 0)

    def test_capabilities_are_lazy_owned_and_execution_stays_off_even_with_legacy_opt_in(self):
        self.login()
        project = self.client.post("/api/v1/projects", json={}).json()["id"]
        self.assertIsNone(self.app.state.cfd_service)
        with patch("subprocess.Popen", side_effect=AssertionError("No runtime probe")), \
                patch.dict("os.environ", {"HOMEPLANNER_CFD_ENABLED": "1"}):
            path = f"/api/v1/projects/{project}/cfd"
            response = self.client.get(path + "/capabilities")
            self.assertEqual(response.status_code, 200, response.text)
            self.assertTrue(response.json()["casePreparation"])
            self.assertFalse(response.json()["execution"]["available"])
            self.assertEqual(response.json()["native_context"], cfd.context(project, 0))
            self.assertFalse(self.app.state.cfd_service.runtime.config.enabled)
            self.assertIsNone(self.app.state.cfd_service._worker)
            for endpoint in ("/runtime", "/jobs", "/jobs/11111111-1111-4111-8111-111111111111/cancel"):
                self.assertEqual(self.client.post(path + endpoint, json={}).status_code, 404)
            self.assertEqual(self.client.get(path + "/jobs/11111111-1111-4111-8111-111111111111/result").status_code, 404)

    def test_owner_session_csrf_origin_and_cross_site_guards_apply_before_compilation(self):
        self.prepare()
        with patch.object(self.service, "prepare") as compile_case, patch.object(self.service, "package") as package:
            for endpoint in ("/prepare", "/package"):
                for headers, expected in (
                    ({"x-csrf-token": ""}, 403),
                    ({"origin": "https://untrusted.example"}, 403),
                    ({"sec-fetch-site": "cross-site"}, 403),
                ):
                    self.assertEqual(self.client.post(self.path + endpoint, json=self.body, headers=headers).status_code, expected)
            for headers in ({"origin": "https://untrusted.example"}, {"sec-fetch-site": "cross-site"}):
                self.assertEqual(self.client.get(self.path + "/capabilities", headers=headers).status_code, 403)
            with TestClient(self.app) as other:
                other.headers["origin"] = "http://localhost:5173"
                self.assertEqual(other.get(self.path + "/capabilities").status_code, 401)
                self.assertEqual(other.post(self.path + "/prepare", json=self.body).status_code, 401)
                self.login("+12025550124", other)
                for endpoint in ("/prepare", "/package"):
                    self.assertEqual(other.post(self.path + endpoint, json=self.body).status_code, 404)
                self.assertEqual(other.get(self.path + "/capabilities").status_code, 404)
            compile_case.assert_not_called()
            package.assert_not_called()
        self.assertFalse(self.workspace.exists())

    def test_case_scope_json_and_version_input_are_strict_and_never_echo_private_values(self):
        self.prepare()
        bad = [
            {}, [], {"scope": cfd.SCOPE, "expected_design_version": True, "case": self.case},
            {**self.body, "scope": "saved-design"}, {**self.body, "expected_design_version": -1},
            {**self.body, "expected_design_version": 1.5}, {**self.body, "project_id": "spoofed-owner"},
            {**self.body, "case": None},
        ]
        with patch.object(self.service, "prepare") as compile_case:
            for body in bad:
                response = self.client.post(self.path + "/prepare", json=body)
                self.assertEqual(response.status_code, 400, response.text)
                self.assertNotIn("spoofed-owner", response.text)
            for raw in (
                '{"scope":"design-working-copy","scope":"design-working-copy","case":{},"expected_design_version":0}',
                '{"case":{"x":NaN},"scope":"design-working-copy","expected_design_version":0}',
                '{"case":{"x":"' + "\\ud800" + '"},"scope":"design-working-copy","expected_design_version":0}',
                '{"case":' + "[" * 1000 + "0" + "]" * 1000 + ',"scope":"design-working-copy","expected_design_version":0}',
            ):
                response = self.client.post(self.path + "/prepare", content=raw,
                                            headers={"content-type": "application/json"})
                self.assertEqual(response.status_code, 400, response.text)
            self.assertEqual(self.client.post(self.path + "/prepare", content="{}",
                headers={"content-type": "text/plain"}).status_code, 415)
            compile_case.assert_not_called()

    def test_large_canonical_fingerprint_is_supported_only_within_narrow_case_body_limits(self):
        self.prepare()
        self.case["source"]["inputFingerprint"] = '{"canonical":"' + "x" * 190000 + '"}'
        response = self.client.post(self.path + "/prepare", json=self.body)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["manifest"]["source"]["inputFingerprint"], self.case["source"]["inputFingerprint"])
        self.assertEqual(self.client.post("/api/v1/auth/challenges", content=" " * 20000,
            headers={"content-type": "application/json"}).status_code, 413)
        self.assertEqual(self.client.post(self.path + "/prepare", content=" " * (cfd.MAX_REQUEST_BYTES + 1),
            headers={"content-type": "application/json"}).status_code, 413)
        self.case["source"]["inputFingerprint"] = ""
        size = len(json.dumps(self.case, separators=(",", ":")).encode())
        self.case["source"]["inputFingerprint"] = "x" * (MAX_PAYLOAD_BYTES + 10 - size)
        encoded = json.dumps(self.body, separators=(",", ":"))
        self.assertLess(len(encoded.encode()), cfd.MAX_REQUEST_BYTES)
        response = self.client.post(self.path + "/prepare", content=encoded, headers={"content-type": "application/json"})
        self.assertEqual(response.status_code, 413, response.text)
        self.assertFalse(self.workspace.exists())

    def test_changed_saved_design_is_rejected_before_and_after_preparation_or_package(self):
        self.prepare()
        self.change_saved_version()
        with patch.object(self.service, "prepare") as compile_case:
            self.assertEqual(self.client.post(self.path + "/prepare", json=self.body).status_code, 409)
            compile_case.assert_not_called()
        for action in ("prepare", "package"):
            with Session(self.app.state.engine) as session:
                self.body["expected_design_version"] = session.get(DesignSnapshot, self.project).version
            original = getattr(self.service, action)
            def changed(case):
                output = original(case)
                self.change_saved_version()
                return output
            with patch.object(self.service, action, side_effect=changed):
                response = self.client.post(self.path + "/" + action, json=self.body)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertIn("working copy is retained", response.text)
            self.assertNotEqual(response.headers["content-type"], "application/zip")
        self.assertFalse(self.workspace.exists())

    def test_revoked_session_during_preparation_cannot_receive_case_output(self):
        self.prepare()
        original = self.service.prepare
        def revoke(case):
            output = original(case)
            with Session(self.app.state.engine) as session:
                session.execute(delete(LoginSession)); session.commit()
            return output
        with patch.object(self.service, "prepare", side_effect=revoke):
            response = self.client.post(self.path + "/prepare", json=self.body)
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("manifest", response.text)

    def test_same_account_projects_have_distinct_binding_without_rewriting_design_identity(self):
        self.prepare()
        second = self.client.post("/api/v1/projects", json={}).json()["id"]
        first = self.client.post(self.path + "/prepare", json=self.body).json()
        other = self.client.post(f"/api/v1/projects/{second}/cfd/prepare", json=self.body).json()
        self.assertEqual(first["manifest"], other["manifest"])
        self.assertNotEqual(first["native_context"], other["native_context"])
        self.assertEqual(other["native_context"]["project_id"], second)
        self.assertEqual(other["manifest"]["source"]["projectId"], self.case["source"]["projectId"])

    def test_failures_are_visible_sanitized_and_service_shutdown_is_retained(self):
        self.prepare()
        with patch.object(self.service, "prepare", side_effect=CfdError("Preparation busy.", "preparation_busy", 429)):
            self.assertEqual(self.client.post(self.path + "/prepare", json=self.body).status_code, 429)
        with patch.object(self.service, "prepare", side_effect=RuntimeError("private-fixture-path")):
            with self.assertLogs("homeplanner.platform", level="ERROR"):
                response = self.client.post(self.path + "/prepare", json=self.body)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("private-fixture-path", response.text)
        self.assertNotIn("manifest", response.text)
        with patch.object(self.service, "shutdown", wraps=self.service.shutdown) as shutdown:
            with TestClient(self.app):
                pass
            shutdown.assert_called_once()


if __name__ == "__main__":
    unittest.main()
