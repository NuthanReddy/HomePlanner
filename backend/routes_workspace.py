"""FastAPI router for Site, Workspace, Solar, Wind, Airflow weather, and Materials endpoints."""
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import python_analysis
from .auth import AuthContext
from .materials import Materials, MaterialsRequest, PRESETS as MATERIAL_PRESETS, calculate_materials
from .models import LoginSession
from .site import SOURCES, cost_estimate, feasibility, plot_options, utilization
from .solar import SolarInput, calculate_site_solar
from .wind import WeatherError, WindFetchInput, WindInput, calculate_wind, fetch_wind_weather
from .workspace import Costs, Site, WorkspaceCommand, execute_workspace, read_workspace, time_zone_labels, time_zones


class AnalysisInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    inputs: dict


def create_workspace_router(auth: AuthContext, hooks=None) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["workspace"])
    DB = Annotated[Session, Depends(auth.db_dep)]
    AUTH = Annotated[LoginSession, Depends(auth.authenticated)]
    py_analysis = lambda: getattr(hooks, "python_analysis", python_analysis) if hooks is not None else python_analysis
    site_solar_fn = lambda: getattr(hooks, "calculate_site_solar", calculate_site_solar) if hooks is not None else calculate_site_solar
    materials_fn = lambda: getattr(hooks, "calculate_materials", calculate_materials) if hooks is not None else calculate_materials
    wind_fn = lambda: getattr(hooks, "calculate_wind", calculate_wind) if hooks is not None else calculate_wind
    wind_fetch_fn = lambda: getattr(hooks, "fetch_wind_weather", fetch_wind_weather) if hooks is not None else fetch_wind_weather

    @router.get("/site/options")
    def site_options(login: AUTH):
        return {
            "time_zones": time_zones(),
            "time_zone_labels": time_zone_labels(),
            "sources": SOURCES,
            "prohibited_properties_available": bool(auth.settings.local_otp_inbox),
        }

    @router.get("/projects/{identifier}/workspace")
    def workspace(identifier: UUID, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        return read_workspace(session, str(identifier))

    @router.post("/projects/{identifier}/workspace/commands")
    def workspace_command(identifier: UUID, value: WorkspaceCommand, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        try:
            return execute_workspace(session, str(identifier), value)
        except ValidationError as error:
            raise HTTPException(422, "; ".join(entry["msg"] for entry in error.errors())) from None
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "Workspace changed elsewhere. Reload; your draft is retained.") from None

    @router.get("/projects/{identifier}/workspace/evaluation")
    def site_evaluation(identifier: UUID, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        site = Site.model_validate(record["document"]["site"])
        costs = Costs.model_validate(record["document"]["costs"])
        return {
            "project_id": str(identifier),
            "version": record["version"],
            "feasibility": feasibility(site),
            "costs": cost_estimate(site, costs),
            "utilization": utilization(site, costs),
        }

    @router.post("/projects/{identifier}/workspace/plot-options")
    def native_plot_options(identifier: UUID, value: AnalysisInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        try:
            site = Site.model_validate(value.inputs)
        except ValidationError as error:
            raise HTTPException(422, "; ".join(entry["msg"] for entry in error.errors())) from None
        return plot_options(site)

    @router.post("/projects/{identifier}/workspace/weather")
    def site_weather(identifier: UUID, value: AnalysisInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if set(value.inputs) != {"expected_version", "acknowledgeOpenMeteo"}:
            raise HTTPException(422, "Supply expected_version and acknowledgeOpenMeteo only.")
        if value.inputs["expected_version"] != record["version"]:
            raise HTTPException(409, "The saved site changed. Reload before requesting weather.")
        site = record["document"]["site"]
        if site["weather_source"] != "location":
            raise HTTPException(422, "Select and apply location-based weather first.")
        try:
            result = py_analysis().calculate_current_weather_density({
                "latitude": site["latitude"], "longitude": site["longitude"],
                "acknowledgeOpenMeteo": value.inputs["acknowledgeOpenMeteo"],
            })
        except python_analysis.AnalysisError as error:
            raise HTTPException(error.status, str(error)) from None
        session.expire_all()
        auth.owned_project(identifier, login, session)
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "The saved site changed during weather retrieval. Reload before requesting weather.")
        return {"project_id": str(identifier), "version": record["version"], "result": result}

    @router.post("/projects/{identifier}/workspace/solar")
    def site_solar(identifier: UUID, value: SolarInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if value.expected_version != record["version"]:
            raise HTTPException(409, "The saved site changed. Reload before calculating Solar.")
        try:
            result = site_solar_fn()(Site.model_validate(record["document"]["site"]), value)
        except python_analysis.AnalysisError as error:
            raise HTTPException(error.status, str(error)) from None
        session.expire_all()
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "The saved site changed during calculation. Reload and calculate again.")
        return {
            "project_id": str(identifier),
            "version": record["version"],
            "scope": "site-solar-position-not-shading",
            "result": result,
        }

    @router.post("/projects/{identifier}/workspace/airflow/weather")
    def airflow_weather(identifier: UUID, value: AnalysisInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if (
            set(value.inputs) != {"expected_version", "acknowledgeOpenMeteo"}
            or type(value.inputs["expected_version"]) is not int
            or value.inputs["acknowledgeOpenMeteo"] is not True
        ):
            raise HTTPException(422, "Supply an integer expected_version and explicitly acknowledge Open-Meteo.")
        if value.inputs["expected_version"] != record["version"]:
            raise HTTPException(409, "The saved Site changed. Reload before requesting airflow weather.")
        site = record["document"]["site"]
        if site["weather_source"] != "location":
            raise HTTPException(422, "Select and apply location-based weather in Site first.")
        try:
            result = py_analysis().calculate_current_weather_density({
                "latitude": site["latitude"], "longitude": site["longitude"],
                "acknowledgeOpenMeteo": True,
            }, include_wind=True)
        except python_analysis.AnalysisError as error:
            raise HTTPException(error.status, str(error)) from None
        session.expire_all()
        auth.owned_project(identifier, login, session)
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "Site changed during weather retrieval. Previous airflow inputs were kept.")
        return {
            "project_id": str(identifier),
            "version": record["version"],
            "scope": "weather-inputs-not-indoor-airflow",
            "result": result,
        }

    @router.post("/projects/{identifier}/workspace/materials")
    def materials_study(identifier: UUID, value: MaterialsRequest, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if value.expected_version != record["version"]:
            raise HTTPException(409, "Workspace changed. Reload before evaluating applied materials.")
        result = materials_fn()(Materials.model_validate(record["document"]["materials"]))
        session.expire_all()
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "Workspace changed during calculation. Reload and evaluate again.")
        return {
            "project_id": str(identifier),
            "version": record["version"],
            "scope": "assembly-descriptors-not-zone-simulation",
            "result": result,
            "presets": MATERIAL_PRESETS,
        }

    @router.get("/projects/{identifier}/workspace/materials-options")
    def materials_options(identifier: UUID, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        return {"presets": MATERIAL_PRESETS}

    @router.post("/projects/{identifier}/workspace/wind/weather")
    def wind_weather(identifier: UUID, value: WindFetchInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if value.expected_version != record["version"]:
            raise HTTPException(409, "The saved Site changed. Reload before fetching wind weather.")
        try:
            result = wind_fetch_fn()(Site.model_validate(record["document"]["site"]), value)
        except WeatherError as error:
            raise HTTPException(422, str(error)) from None
        except python_analysis.AnalysisError as error:
            raise HTTPException(error.status, str(error)) from None
        session.expire_all()
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "The Site changed during retrieval. Previous weather was kept; reload and fetch again.")
        return {"project_id": str(identifier), "version": record["version"], **result}

    @router.post("/projects/{identifier}/workspace/wind")
    def site_wind(identifier: UUID, value: WindInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        record = read_workspace(session, str(identifier))
        if value.expected_version != record["version"]:
            raise HTTPException(409, "The workspace changed. Reload before calculating Wind.")
        try:
            result = wind_fn()(Site.model_validate(record["document"]["site"]), value)
        except WeatherError as error:
            raise HTTPException(422, str(error)) from None
        session.expire_all()
        if read_workspace(session, str(identifier))["version"] != record["version"]:
            raise HTTPException(409, "The workspace changed during calculation. Reload and calculate again.")
        return {
            "project_id": str(identifier),
            "version": record["version"],
            "scope": "imported-weather-not-ventilation",
            "result": result,
        }

    return router
