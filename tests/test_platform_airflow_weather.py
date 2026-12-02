import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import python_analysis
import test_platform_api as platform_tests


class AirflowWeatherTests(unittest.TestCase):
    setUp = platform_tests.PlatformApiTests.setUp
    login = platform_tests.PlatformApiTests.login

    def prepare(self):
        self.login()
        project = self.client.post("/api/v1/projects", json={"name": "Disposable airflow fixture"}).json()
        self.path = f"/api/v1/projects/{project['id']}/workspace"
        response = self.client.post(self.path + "/commands", json={
            "expected_version": 0, "action": "site", "value": {"latitude": 17.385, "longitude": 78.4867}})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def fetch(self, version=1, acknowledgement=True, client=None):
        return (client or self.client).post(self.path + "/airflow/weather", json={
            "inputs": {"expected_version": version, "acknowledgeOpenMeteo": acknowledgement}})

    def test_owned_csrf_bound_explicit_weather_has_no_workspace_write(self):
        before = self.prepare()
        with patch("backend.api.python_analysis.calculate_current_weather_density", return_value={
                "status": "ok", "kind": "air-density", "output": {"densityKgM3": 1.18}}) as weather:
            response = self.fetch()
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["scope"], "weather-inputs-not-indoor-airflow")
            self.assertEqual(response.json()["version"], before["version"])
            weather.assert_called_once_with({"latitude": 17.385, "longitude": 78.4867,
                                             "acknowledgeOpenMeteo": True}, include_wind=True)
        self.assertEqual(self.client.get(self.path).json(), before)
        with patch("backend.api.python_analysis.calculate_current_weather_density") as weather:
            self.assertEqual(self.fetch(0).status_code, 409)
            self.assertEqual(self.fetch(True).status_code, 422)
            self.assertEqual(self.fetch(1.0).status_code, 422)
            self.assertEqual(self.fetch(1, False).status_code, 422)
            self.assertEqual(self.client.post(self.path + "/airflow/weather",
                headers={"x-csrf-token": "invalid"}, json={"inputs": {
                    "expected_version": 1, "acknowledgeOpenMeteo": True}}).status_code, 403)
            guest = TestClient(self.app)
            self.addCleanup(guest.close)
            guest.headers["origin"] = "http://localhost:5173"
            self.assertEqual(self.fetch(client=guest).status_code, 401)
            weather.assert_not_called()

    def test_saved_site_change_during_retrieval_and_dependency_failure_never_publish(self):
        self.prepare()

        def changes_site(*args, **kwargs):
            response = self.client.post(self.path + "/commands", json={
                "expected_version": 1, "action": "site", "value": {"longitude": 78.5}})
            self.assertEqual(response.status_code, 200)
            return {"status": "ok"}

        with patch("backend.api.python_analysis.calculate_current_weather_density", side_effect=changes_site):
            response = self.fetch()
            self.assertEqual(response.status_code, 409, response.text)
            self.assertNotIn("result", response.json())
        before = self.client.get(self.path).json()
        with patch("backend.api.python_analysis.calculate_current_weather_density",
                   side_effect=python_analysis.AnalysisError("PsychroLib unavailable", status=503)):
            self.assertEqual(self.fetch(2).status_code, 503)
        self.assertEqual(self.client.get(self.path).json(), before)


if __name__ == "__main__":
    unittest.main()
