"""FastAPI router for local Telangana Prohibited Properties lookup and cached report downloads."""
from __future__ import annotations

import logging
import os
from pathlib import Path
from threading import Lock
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse

logger = logging.getLogger("homeplanner.prohibited")
ROOT = Path(__file__).resolve().parent.parent


def _load_prohibited_modules():
    from prohibited_properties.catalog import Catalog, CatalogError, InputError
    from prohibited_properties.documents import DocumentError, csv_export
    from prohibited_properties.ocr import OCRError, TesseractOCR
    from prohibited_properties.service import QueueFullError, ReportService
    from prohibited_properties.store import CacheError, ReportStore
    from telangana_prohibited_properties import TelanganaPortal
    return {
        "Catalog": Catalog,
        "CatalogError": CatalogError,
        "InputError": InputError,
        "DocumentError": DocumentError,
        "csv_export": csv_export,
        "OCRError": OCRError,
        "TesseractOCR": TesseractOCR,
        "QueueFullError": QueueFullError,
        "ReportService": ReportService,
        "CacheError": CacheError,
        "ReportStore": ReportStore,
        "TelanganaPortal": TelanganaPortal,
    }


def create_prohibited_router(
    metadata_file: Path | None = None,
    report_cache: Path | None = None,
    service: Any = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/prohibited", tags=["prohibited-properties"])
    ocr_languages = os.environ.get("TESSERACT_LANGUAGES", "eng+tel")
    ocr_command = os.environ.get("TESSERACT_CMD")
    meta_path = metadata_file or ROOT.joinpath("prohibited-properties", "metadata", "all-values.json")
    cache_path = report_cache or ROOT.joinpath("prohibited-properties", "parsed")
    lock = Lock()
    state: dict[str, Any] = {"mods": None, "service": service, "error": None}

    def get_mods() -> dict[str, Any]:
        with lock:
            if state["mods"] is not None:
                return state["mods"]
            try:
                mods = _load_prohibited_modules()
            except ImportError as exc:
                raise RuntimeError(
                    f"Prohibited Properties requires optional packages from requirements.txt ({exc.name} is missing)."
                ) from None
            state["mods"] = mods
            return mods

    def get_service():
        mods = get_mods()
        with lock:
            if state["service"] is not None:
                return state["service"], mods
            if state["error"] is not None:
                raise mods["CatalogError"](state["error"])
            try:
                def make_ocr():
                    return mods["TesseractOCR"](
                        languages=ocr_languages,
                        command=ocr_command,
                        timeout=120,
                        dpi=300,
                    )
                svc = mods["ReportService"](
                    mods["Catalog"](meta_path),
                    mods["ReportStore"](cache_path),
                    lambda: mods["TelanganaPortal"](timeout=60, delay=0.35, retries=2),
                    make_ocr,
                )
                state["service"] = svc
                return svc, mods
            except mods["CatalogError"] as exc:
                state["error"] = str(exc)
                logger.error("Prohibited catalog unavailable: %s", exc)
                raise

    def handle_error(exc: Exception, mods: dict[str, Any] | None = None) -> JSONResponse:
        if isinstance(exc, RuntimeError):
            return JSONResponse({"error": {"code": "dependencies_unavailable", "message": str(exc)}}, status_code=503)
        if mods:
            if isinstance(exc, mods["InputError"]):
                return JSONResponse({"error": {"code": "invalid_selection", "message": str(exc)}}, status_code=400)
            if isinstance(exc, (mods["CacheError"], mods["DocumentError"])):
                return JSONResponse({"error": {"code": "invalid_saved_report", "message": str(exc)}}, status_code=409)
            if isinstance(exc, mods["CatalogError"]):
                return JSONResponse({"error": {"code": "metadata_unavailable", "message": str(exc)}}, status_code=503)
            if isinstance(exc, mods["QueueFullError"]):
                return JSONResponse({"error": {"code": "queue_full", "message": str(exc)}}, status_code=429)
        raise exc

    def read_saved(params: dict[str, str]):
        svc, mods = get_service()
        selected = svc.catalog.select(params)
        if selected.category == "all":
            raise mods["InputError"]("Choose one report category for this operation.")
        saved = svc.store.read(selected, selected.category)
        if saved is None:
            raise HTTPException(404, "This report has not been saved yet. Fetch the selection first.")
        return svc, mods, saved

    @router.get("/options")
    def options():
        mods = None
        try:
            svc, mods = get_service()
            return {
                **svc.catalog.public(),
                "cache_policy": "Saved Markdown is reused indefinitely unless force_refresh is true.",
                "ocr": {"name": "Tesseract", "backend": "local", "languages": ocr_languages},
            }
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/mandals")
    def mandals(request: Request):
        mods = None
        try:
            svc, mods = get_service()
            catalog = svc.catalog
            dist = catalog.district(dict(request.query_params))
            return {"options": catalog.options(catalog.mandals.get(dist, {}))}
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/villages")
    def villages(request: Request):
        mods = None
        try:
            svc, mods = get_service()
            catalog = svc.catalog
            pair = catalog.mandal(dict(request.query_params))
            return {"options": catalog.options(catalog.villages.get(pair, {}))}
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/sros")
    def sros(request: Request):
        mods = None
        try:
            svc, mods = get_service()
            catalog = svc.catalog
            triple = catalog.village(dict(request.query_params))
            values = catalog.sros.get(triple, {})
            return {"options": catalog.options(values), "required": bool(values)}
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/ocr-status")
    def ocr_status():
        mods = None
        try:
            svc, mods = get_service()
            ocr = svc.ocr_factory()
            try:
                ocr.check_health()
            finally:
                ocr.close()
        except HTTPException:
            raise
        except Exception as exc:
            if mods and isinstance(exc, mods["OCRError"]):
                return JSONResponse(
                    {
                        "ready": False,
                        "name": "Tesseract",
                        "message": str(exc),
                        "cached_reports_available": True,
                    },
                    status_code=503,
                )
            return handle_error(exc, mods)
        return {"ready": True, "name": "Tesseract", "message": "Local Tesseract and the requested languages are available."}

    @router.post("/search")
    async def search(request: Request):
        if request.headers.get("sec-fetch-site") == "cross-site":
            raise HTTPException(403, "Only same-origin API requests are accepted.")
        mods = None
        try:
            svc, mods = get_service()
            data = await request.json()
            if not isinstance(data, dict):
                raise mods["InputError"]("Supply a JSON object containing the selected location.")
            selected = svc.catalog.select(data)
            result, status = svc.search(selected)
            return JSONResponse(result, status_code=status)
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/jobs/{job_id}")
    def job(job_id: str):
        mods = None
        try:
            svc, mods = get_service()
            result = svc.get_job(job_id)
            if result is None:
                raise HTTPException(404, "Job not found. Search again; saved Markdown is retained across restarts.")
            return result
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/report")
    def report(request: Request):
        mods = None
        try:
            svc, mods, saved = read_saved(dict(request.query_params))
            return saved.public(svc.store.root, cached=True)
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    @router.get("/download")
    def download(request: Request):
        mods = None
        try:
            params = dict(request.query_params)
            svc, mods, saved = read_saved(params)
            file_format = params.get("format", "markdown")
            location = saved.metadata["location"]
            filename = f"{location['village_code']}-{saved.metadata['prohib_type']}-{saved.metadata['category']}"
            if file_format == "markdown":
                return FileResponse(saved.path, media_type="text/markdown", filename=f"{filename}.md")
            if file_format == "pdf":
                path = svc.store.pdf_path(saved)
                if path is None:
                    raise HTTPException(404, "No source PDF is stored for this report.")
                headers = {} if params.get("attachment") == "1" else {"Content-Disposition": f'inline; filename="{filename}.pdf"'}
                return FileResponse(
                    path,
                    media_type="application/pdf",
                    filename=f"{filename}.pdf" if params.get("attachment") == "1" else None,
                    headers=headers,
                )
            if file_format == "csv":
                public = saved.public(svc.store.root, cached=True)
                return Response(
                    content=mods["csv_export"](public["tables"]),
                    media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'},
                )
            raise mods["InputError"]("format must be markdown, pdf or csv.")
        except HTTPException:
            raise
        except Exception as exc:
            return handle_error(exc, mods)

    return router
