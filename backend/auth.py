"""Authentication, CSRF, rate limiting, and project ownership helpers for HomePlanner Platform."""
import hashlib
import hmac
import logging
import secrets
from dataclasses import dataclass
from typing import Annotated, Callable
from uuid import UUID

import phonenumbers
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .config import Settings
from .models import AuthLimit, Challenge, LoginSession, Project, User, new_id
from .sms import LocalOtpInbox, SmsSender, SmsUnavailable

logger = logging.getLogger("homeplanner.platform")


class AuthInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PhoneInput(AuthInput):
    phone: str = Field(max_length=32)

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, value: str) -> str:
        if not value.startswith("+"):
            raise ValueError("Include the international country code.")
        try:
            parsed = phonenumbers.parse(value, None)
        except phonenumbers.NumberParseException as error:
            raise ValueError("Enter a valid international phone number.") from error
        if not phonenumbers.is_valid_number(parsed):
            raise ValueError("Enter a valid international phone number.")
        return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


class VerifyInput(AuthInput):
    challenge_id: UUID
    code: str = Field(pattern=r"^[0-9]{6}$")


class InboxInput(AuthInput):
    ticket: str = Field(min_length=40, max_length=64)


@dataclass(frozen=True)
class AuthContext:
    settings: Settings
    clock: Callable[[], float]
    db_dep: Callable
    digest: Callable[[str], str]
    authenticated: Callable[[Request, Session], LoginSession]
    owned_project: Callable[[UUID, LoginSession, Session], Project]


def build_auth(settings: Settings, sender: SmsSender, clock: Callable[[], float], db_dep: Callable, hooks=None) -> tuple[AuthContext, APIRouter]:
    DB = Annotated[Session, Depends(db_dep)]
    rand_mod = lambda: getattr(hooks, "secrets", secrets) if hooks is not None else secrets

    def digest(value: str) -> str:
        return hmac.new(
            settings.auth_secret.get_secret_value().encode(), value.encode(), hashlib.sha256
        ).hexdigest()

    def authenticated(request: Request, session: DB) -> LoginSession:
        token = request.cookies.get(settings.cookie_name, "")
        login = session.get(LoginSession, digest("session:" + token)) if token else None
        if not login or login.expires_at <= int(clock()):
            raise HTTPException(401, "Sign in to continue.")
        if request.method not in {"GET", "HEAD"} and not hmac.compare_digest(
            login.csrf_digest, digest("csrf:" + request.headers.get("x-csrf-token", ""))
        ):
            raise HTTPException(403, "Invalid request verification token.")
        return login

    AUTH = Annotated[LoginSession, Depends(authenticated)]

    def owned_project(identifier: UUID, login: LoginSession, session: Session) -> Project:
        project = session.scalar(
            select(Project).where(Project.id == str(identifier), Project.owner_id == login.user_id)
        )
        if not project:
            raise HTTPException(404, "Project not found.")
        return project

    def throttle(session: Session, key: str, now: int, limit: int, cooldown: int = 0):
        hashed = digest("rate:" + key)
        dialect = session.bind.dialect.name
        if dialect not in {"postgresql", "sqlite"}:
            raise RuntimeError("Unsupported platform database.")
        insert = pg_insert if dialect == "postgresql" else sqlite_insert
        session.execute(
            insert(AuthLimit).values(
                key=hashed, window_start=now, count=0, last_request=0
            ).on_conflict_do_nothing(index_elements=["key"])
        )
        row = session.scalar(select(AuthLimit).where(AuthLimit.key == hashed).with_for_update())
        if now - row.window_start >= 3600:
            row.window_start = now
            row.count = 0
        if row.count >= limit or (row.last_request and now - row.last_request < cooldown):
            raise HTTPException(429, "Too many requests. Try again later.")
        row.count += 1
        row.last_request = now

    router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

    @router.get("/delivery")
    def delivery():
        return {"mode": "local-inbox" if settings.local_otp_inbox else "sms"}

    @router.post("/local-inbox")
    def local_inbox(value: InboxInput):
        if not settings.local_otp_inbox or not isinstance(sender, LocalOtpInbox):
            raise HTTPException(404, "Local inbox is not enabled.")
        code = sender.read(value.ticket)
        if code is None:
            raise HTTPException(404, "Local code is unavailable or expired. Request a new code.")
        return {"code": code, "delivery": "simulated-local-only"}

    @router.post("/challenges", status_code=202)
    def request_code(value: PhoneInput, request: Request, session: DB):
        now = int(clock())
        with session.begin():
            throttle(session, "sms-total", now, 100)
            throttle(session, "ip:" + request.client.host, now, 20)
            throttle(session, "phone:" + value.phone, now, 5, 60)
            session.execute(
                update(Challenge).where(
                    Challenge.phone == value.phone, Challenge.status.in_(["pending", "sent"])
                ).values(status="superseded")
            )
            identifier = new_id()
            code = f"{rand_mod().randbelow(1000000):06d}"
            challenge = Challenge(
                id=identifier, phone=value.phone,
                code_digest=digest(f"otp:{identifier}:{code}"),
                expires_at=now + settings.otp_ttl_seconds,
            )
            session.add(challenge)
        try:
            ticket = sender.send_code(value.phone, code)
        except SmsUnavailable:
            with session.begin():
                session.execute(
                    update(Challenge).where(
                        Challenge.id == identifier, Challenge.status == "pending"
                    ).values(status="failed")
                )
            logger.warning("SMS submission failed; challenge invalidated.")
            raise HTTPException(503, "SMS is unavailable. No usable code was issued.")
        with session.begin():
            session.execute(
                update(Challenge).where(
                    Challenge.id == identifier, Challenge.status == "pending"
                ).values(status="sent")
            )
        result = {"challenge_id": identifier, "expires_in": settings.otp_ttl_seconds, "resend_after": 60}
        if settings.local_otp_inbox and isinstance(sender, LocalOtpInbox):
            result["local_inbox_ticket"] = ticket
        return result

    @router.post("/verify")
    def verify(value: VerifyInput, request: Request, response: Response, session: DB):
        now = int(clock())
        failure = False
        with session.begin():
            throttle(session, "verify-ip:" + request.client.host, now, 100)
            challenge = session.scalar(
                select(Challenge).where(Challenge.id == str(value.challenge_id)).with_for_update()
            )
            if (
                not challenge or challenge.status != "sent"
                or challenge.expires_at <= now or challenge.attempts >= 5
            ):
                failure = True
            else:
                challenge.attempts += 1
                if not hmac.compare_digest(
                    challenge.code_digest, digest(f"otp:{challenge.id}:{value.code}")
                ):
                    failure = True
                else:
                    challenge.status = "consumed"
                    user = session.scalar(select(User).where(User.phone == challenge.phone))
                    if not user:
                        user = User(phone=challenge.phone, created_at=now)
                        session.add(user)
                        session.flush()
                    token = secrets.token_urlsafe(32)
                    token_digest = digest("session:" + token)
                    csrf = digest("csrf-value:" + token_digest)
                    login = LoginSession(
                        token_digest=token_digest, user_id=user.id,
                        csrf_digest=digest("csrf:" + csrf),
                        expires_at=now + settings.session_ttl_seconds,
                    )
                    session.add(login)
        if failure:
            raise HTTPException(400, "Code is invalid, expired or already used.")
        response.set_cookie(
            settings.cookie_name, token, httponly=True, samesite="strict",
            secure=settings.environment == "production", path="/",
            max_age=settings.session_ttl_seconds,
        )
        return {"user_id": login.user_id, "csrf_token": csrf}

    @router.get("/session")
    def current_session(login: AUTH):
        csrf = digest("csrf-value:" + login.token_digest)
        return {"user_id": login.user_id, "csrf_token": csrf}

    @router.post("/logout", status_code=204)
    def logout(login: AUTH, session: DB, response: Response):
        session.delete(login)
        session.commit()
        response.delete_cookie(
            settings.cookie_name, path="/", secure=settings.environment == "production",
            httponly=True, samesite="strict",
        )

    ctx = AuthContext(
        settings=settings,
        clock=clock,
        db_dep=db_dep,
        digest=digest,
        authenticated=authenticated,
        owned_project=owned_project,
    )
    return ctx, router
