import logging
import secrets
import sys
import time
from contextlib import asynccontextmanager
from threading import Lock
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator
from sqlalchemy import create_engine, event, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

import python_analysis
from cfd_runtime import CfdError, CfdService, LocalRuntime, RuntimeConfig
from . import cfd
from .ai_plans import solve_plans
from .auth import build_auth
from .config import Settings
from .materials import calculate_materials
from .models import LoginSession, Project, ProjectRevision, User
from .prohibited import create_prohibited_router
from .routes_design import create_design_router
from .routes_workspace import create_workspace_router
from .sms import AzureSmsSender, LocalOtpInbox, SmsSender
from .solar import calculate_site_solar
from .wind import calculate_wind, fetch_wind_weather

logger = logging.getLogger("homeplanner.platform")


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectInput(Input):
    name: str = Field(default="Untitled project", min_length=1, max_length=150)

    @field_validator("name")
    @classmethod
    def trimmed_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Project name cannot be blank.")
        return value


class RenameInput(ProjectInput):
    expected_version: StrictInt = Field(ge=0, le=2147483646)


def create_app(
    settings: Settings | None = None,
    sms_sender: SmsSender | None = None,
    clock=time.time,
    cfd_service: CfdService | None = None,
) -> FastAPI:
    settings = settings or Settings()
    engine = create_engine(
        settings.database_url,
        pool_pre_ping=True,
        hide_parameters=True,
        **({"connect_args": {"check_same_thread": False, "timeout": 30}} if settings.database_url.startswith("sqlite") else {}),
    )
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def sqlite_foreign_keys(connection, _record):
            cursor = connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    sessions = sessionmaker(engine, expire_on_commit=False)
    sender = sms_sender or (
        LocalOtpInbox(settings.otp_ttl_seconds, clock)
        if settings.local_otp_inbox else AzureSmsSender(settings)
    )
    cfd_lock = Lock()
    prohibited_shutdown = None

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            try:
                if _app.state.cfd_service is not None:
                    _app.state.cfd_service.shutdown()
            finally:
                try:
                    if prohibited_shutdown is not None:
                        prohibited_shutdown()
                finally:
                    sender.close()
                    engine.dispose()

    app = FastAPI(title="HomePlanner Platform", version="0.1.0", lifespan=lifespan)
    app.state.engine = engine
    app.state.cfd_service = cfd_service

    def case_service() -> CfdService:
        with cfd_lock:
            if app.state.cfd_service is None:
                app.state.cfd_service = CfdService(runtime=LocalRuntime(RuntimeConfig(enabled=False)))
            return app.state.cfd_service

    def db():
        with sessions() as session:
            yield session

    DB = Annotated[Session, Depends(db)]
    api_module = sys.modules[__name__]
    auth, auth_router = build_auth(settings, sender, clock, db, hooks=api_module)
    AUTH = Annotated[LoginSession, Depends(auth.authenticated)]

    @app.middleware("http")
    async def request_boundary(request: Request, call_next):
        if settings.local_otp_inbox and (
            not request.client or request.client.host not in {"127.0.0.1", "::1"}
            or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
        ):
            return JSONResponse({"detail": "Local development access requires loopback."}, status_code=403)
        native_cfd = cfd.ROUTE.fullmatch(request.url.path)
        if native_cfd and (
            request.headers.get("sec-fetch-site") == "cross-site"
            or request.headers.get("origin") is not None and request.headers["origin"] not in settings.allowed_origins
        ):
            return JSONResponse({"detail": "Untrusted request origin."}, status_code=403)
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            if request.headers.get("origin") not in settings.allowed_origins:
                return JSONResponse({"detail": "Untrusted request origin."}, status_code=403)
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                return JSONResponse({"detail": "JSON requests are required."}, status_code=415)
        # Read an enforced small body budget rather than trusting Content-Length.
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            body_limit = (
                cfd.MAX_REQUEST_BYTES if native_cfd and native_cfd[1] in {"prepare", "package"} else
                8 * 1024 * 1024 if request.url.path.endswith(("/workspace/wind", "/design"))
                else 131072 if request.url.path.endswith("/workspace/commands") else 16384
            )
            if len(body) > body_limit:
                return JSONResponse({"detail": "Request is too large."}, status_code=413)
        request._body = bytes(body)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_input(_request, error):
        # FastAPI's default includes input values; omit phone numbers and OTP codes.
        return JSONResponse(
            {"detail": [
                {"loc": entry["loc"], "msg": entry["msg"], "type": entry["type"]}
                for entry in error.errors()
            ]},
            status_code=422,
        )

    @app.exception_handler(SQLAlchemyError)
    async def database_error(_request, error):
        logger.error("Platform database operation failed (%s).", type(error).__name__)
        return JSONResponse({"detail": "Storage is unavailable. Please retry."}, status_code=503)

    @app.exception_handler(CfdError)
    async def cfd_error(_request, error):
        if error.status >= 500:
            logger.error("Native CFD preparation failed (%s).", error.code, exc_info=error)
        return JSONResponse(
            {
                "detail": str(error) if error.status < 500 else
                "CFD preparation failed. The current Design was retained; review the API log.",
                "code": error.code,
            },
            status_code=error.status,
        )

    @app.get("/api/v1/health/live")
    def live():
        return {"status": "live"}

    @app.get("/api/v1/health/ready")
    def ready(session: DB):
        session.execute(select(User.id).limit(1))
        return {"status": "ready"}

    def project_data(project: Project):
        return {key: getattr(project, key) for key in ("id", "name", "version", "created_at", "updated_at")}

    @app.get("/api/v1/projects")
    def list_projects(login: AUTH, session: DB, offset: int = 0):
        if offset < 0 or offset > 1000000:
            raise HTTPException(422, "Invalid pagination offset.")
        records = session.scalars(
            select(Project).where(Project.owner_id == login.user_id)
            .order_by(Project.updated_at.desc(), Project.id).offset(offset).limit(50)
        )
        return {"items": [project_data(project) for project in records]}

    @app.post("/api/v1/projects", status_code=201)
    def create_project(value: ProjectInput, login: AUTH, session: DB):
        now = int(clock())
        project = Project(owner_id=login.user_id, name=value.name, created_at=now, updated_at=now)
        session.add(project)
        session.flush()
        session.add(ProjectRevision(
            project_id=project.id, version=0, metadata_snapshot={"name": project.name}, created_at=now
        ))
        session.commit()
        return project_data(project)

    @app.get("/api/v1/projects/{identifier}")
    def get_project(identifier: UUID, login: AUTH, session: DB):
        return project_data(auth.owned_project(identifier, login, session))

    @app.patch("/api/v1/projects/{identifier}")
    def rename_project(identifier: UUID, value: RenameInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        now = int(clock())
        result = session.execute(
            update(Project).where(
                Project.id == str(identifier), Project.owner_id == login.user_id,
                Project.version == value.expected_version,
            ).values(name=value.name, version=value.expected_version + 1, updated_at=now)
        )
        if result.rowcount != 1:
            session.rollback()
            raise HTTPException(409, "Project changed elsewhere. Reload before saving; your draft is retained.")
        session.add(ProjectRevision(
            project_id=str(identifier), version=value.expected_version + 1,
            metadata_snapshot={"name": value.name}, created_at=now,
        ))
        session.commit()
        session.expire_all()
        return project_data(auth.owned_project(identifier, login, session))

    @app.get("/api/v1/projects/{identifier}/jobs")
    def jobs(identifier: UUID, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        return {"items": [], "availability": "unavailable", "reason": "Worker migration is not implemented yet."}

    @app.get("/api/v1/capabilities")
    def capabilities(login: AUTH):
        return {
            "project_metadata": True, "sms_configured": settings.sms_enabled,
            "geometry_editing": False, "simulations": False, "alternate_plans": False,
            "exports": False,
        }

    app.include_router(auth_router)
    app.include_router(create_workspace_router(auth, hooks=api_module))
    app.include_router(create_design_router(auth, case_service, hooks=api_module))
    if settings.local_otp_inbox:
        prohibited_router, prohibited_shutdown = create_prohibited_router(auth_dep=auth.authenticated)
        app.include_router(prohibited_router)
    return app
