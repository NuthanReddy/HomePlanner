"""FastAPI router for Design snapshots, CFD preparation/packaging, CP-SAT AI plans, and utility calculations."""
import logging
from threading import Lock
from typing import Annotated, Callable
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import python_analysis
from cfd_runtime import CfdError, CfdService
from . import cfd
from .ai_plans import SolveInput, solve_plans
from .auth import AuthContext
from .design import DesignSave, read_design, save_design
from .models import DesignSnapshot, LoginSession
from .routes_workspace import AnalysisInput

logger = logging.getLogger("homeplanner.platform")


def create_design_router(auth: AuthContext, case_service: Callable[[], CfdService], hooks=None) -> APIRouter:
    router = APIRouter(prefix="/api/v1/projects/{identifier}", tags=["design"])
    DB = Annotated[Session, Depends(auth.db_dep)]
    AUTH = Annotated[LoginSession, Depends(auth.authenticated)]
    ai_solve_lock = Lock()
    solve_plans_fn = lambda: getattr(hooks, "solve_plans", solve_plans) if hooks is not None else solve_plans
    py_analysis = lambda: getattr(hooks, "python_analysis", python_analysis) if hooks is not None else python_analysis

    def design_version(identifier: UUID, login: LoginSession, session: Session, expected=None) -> int:
        auth.owned_project(identifier, login, session)
        version = session.scalar(select(DesignSnapshot.version).where(DesignSnapshot.project_id == str(identifier)))
        version = 0 if version is None else version
        if expected is not None and version != expected:
            raise HTTPException(
                409,
                "Saved Design changed. Review the saved account version before preparing again; your working copy is retained.",
            )
        return version

    async def read_cfd_case(request: Request) -> cfd.CaseRequest:
        return cfd.parse_request(await request.body())

    CFD_CASE = Annotated[cfd.CaseRequest, Depends(read_cfd_case)]

    def after_preparation(identifier: UUID, request: Request, session: Session, expected: int, owner_id: str) -> int:
        # A new read transaction also sees concurrent commits under snapshot isolation.
        session.rollback()
        login = auth.authenticated(request, session)
        if login.user_id != owner_id:
            raise HTTPException(401, "The signed-in account changed during preparation.")
        return design_version(identifier, login, session, expected)

    @router.get("/design")
    def design_snapshot(identifier: UUID, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        return read_design(session, str(identifier))

    @router.post("/design")
    def design_save(identifier: UUID, value: DesignSave, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        try:
            return save_design(session, str(identifier), value)
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "Saved Design changed elsewhere. Your working copy is retained.") from None

    @router.get("/cfd/capabilities")
    def cfd_capabilities(identifier: UUID, login: AUTH, session: DB):
        version = design_version(identifier, login, session)
        return {
            **case_service().capabilities(),
            "execution": dict(cfd.EXECUTION),
            "native_context": cfd.context(str(identifier), version),
        }

    @router.post("/cfd/prepare")
    def cfd_prepare(identifier: UUID, login: AUTH, session: DB, value: CFD_CASE, request: Request):
        version = design_version(identifier, login, session, value.expected_design_version)
        owner_id = login.user_id
        try:
            prepared = case_service().prepare(value.case)
        except CfdError:
            raise
        except Exception as error:
            logger.exception("Native CFD compiler failed")
            raise CfdError("The CFD compiler failed.", "preparation_failed", 500) from error
        after_preparation(identifier, request, session, version, owner_id)
        return {**prepared, "native_context": cfd.context(str(identifier), version)}

    @router.post("/cfd/package")
    def cfd_package(identifier: UUID, login: AUTH, session: DB, value: CFD_CASE, request: Request):
        version = design_version(identifier, login, session, value.expected_design_version)
        owner_id = login.user_id
        binding = cfd.context(str(identifier), version)
        try:
            package, case_hash = cfd.bind_package(case_service().package(value.case), binding)
        except CfdError:
            raise
        except Exception as error:
            logger.exception("Native CFD package generation failed")
            raise CfdError("The CFD package could not be generated.", "preparation_failed", 500) from error
        after_preparation(identifier, request, session, version, owner_id)
        return Response(package, media_type="application/zip", headers={
            "Content-Disposition": 'attachment; filename="homeplanner-cfd-single-room-cht-v1.zip"',
            "X-HomePlanner-Project-Id": str(identifier),
            "X-HomePlanner-Design-Version": str(version),
            "X-HomePlanner-CFD-Scope": cfd.SCOPE,
            "X-HomePlanner-CFD-Case-Hash": case_hash,
        })

    @router.post("/ai-plans/solve")
    def ai_plan_solve(identifier: UUID, value: SolveInput, login: AUTH, session: DB):
        auth.owned_project(identifier, login, session)
        if not ai_solve_lock.acquire(blocking=False):
            raise HTTPException(429, "A local CP-SAT campaign is already running. Retry after it completes.")
        try:
            return solve_plans_fn()(value)
        finally:
            ai_solve_lock.release()

    @router.post("/analysis/{kind}")
    def python_calculation(identifier: UUID, kind: str, value: AnalysisInput, login: AUTH, session: DB):
        project = auth.owned_project(identifier, login, session)
        pa = py_analysis()
        engines = {
            "solar-position": pa.calculate_solar,
            "air-density": pa.calculate_density,
        }
        calculate = engines.get(kind)
        if calculate is None:
            raise HTTPException(422, "This Python engine adapter is not implemented.")
        try:
            result = calculate(value.inputs)
        except python_analysis.AnalysisError as error:
            raise HTTPException(error.status, str(error)) from None
        return {
            "project_id": project.id,
            "metadata_version": project.version,
            "scope": "supplied-input-utility-not-plan-study",
            "result": result,
        }

    return router
