"""Request schemas and finite-lattice quantization helpers for local CP-SAT AI plans."""
import math
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

SCALE = 10000  # 0.1 mm public lattice; internal model uses half-ticks (0.05 mm) for exact half-walls.
HALF = 2
UNIT = SCALE * HALF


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
            if room.requiredEdges and (
                room.type != "kitchen"
                or len(set(room.requiredEdges)) != 2
                or not set(room.requiredEdges).intersection({"N", "S"})
                or not set(room.requiredEdges).intersection({"E", "W"})
            ):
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


def ceil_tick(value: float) -> int:
    return math.ceil(value * SCALE - 1e-7)


def floor_tick(value: float) -> int:
    return math.floor(value * SCALE + 1e-7)


def exact_tick(value: float, label: str) -> int:
    rounded = round(value * SCALE)
    if abs(rounded / SCALE - value) > 1e-8:
        raise HTTPException(
            422,
            f"{label} cannot be represented on the approximately 0.000328084 ft solver lattice. It was not rounded.",
        )
    return rounded
