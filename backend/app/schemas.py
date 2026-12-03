"""Pydantic request models: validation at the API edge."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from flask import request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .errors import ApiError


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginIn(StrictModel):
    email: str = Field(min_length=3, max_length=150)
    password: str = Field(min_length=1)

    @model_validator(mode="after")
    def lower_email(self):
        self.email = self.email.strip().lower()
        return self


class IncidentIn(StrictModel):
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    incident_type_id: int = Field(gt=0)
    severity: int = Field(ge=1, le=5)
    zone_id: int | None = None


class AssignmentStatusIn(StrictModel):
    status: Literal["on_scene", "transporting", "arrived"]


class LocationIn(StrictModel):
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    # V2 live-position metadata. All optional so V1 lon/lat-only clients keep working.
    accuracy_m: float | None = Field(default=None, ge=0)
    source: Literal["gps", "manual"] = "gps"
    # Client timestamp is accepted for future use/diagnostics; the server always
    # stamps ambulance.last_ping_at with now() inside update_ambulance_location.
    recorded_at: datetime | None = None
    heading_deg: float | None = Field(default=None, ge=0, le=360)
    speed_mps: float | None = Field(default=None, ge=0)


class AvailabilityIn(StrictModel):
    status: Literal["available", "out_of_service"]


class BedsIn(StrictModel):
    total_beds: int = Field(ge=0)
    available_beds: int = Field(ge=0)

    @model_validator(mode="after")
    def beds_make_sense(self):
        if self.available_beds > self.total_beds:
            raise ValueError("available_beds cannot exceed total_beds")
        return self


class UserIn(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    email: str = Field(min_length=3, max_length=150)
    phone: str | None = Field(default=None, max_length=15)
    role: Literal["admin", "dispatcher", "crew", "hospital_staff"]
    password: str = Field(min_length=8, max_length=200)
    hospital_id: int | None = None
    ambulance_id: int | None = None

    @model_validator(mode="after")
    def lower_email(self):
        self.email = self.email.strip().lower()
        return self


class UserPatchIn(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    phone: str | None = Field(default=None, max_length=15)
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=200)
    hospital_id: int | None = None
    ambulance_id: int | None = None


class AmbulanceIn(StrictModel):
    reg_no: str = Field(min_length=1, max_length=20)
    ambulance_type_id: int = Field(gt=0)
    home_zone_id: int = Field(gt=0)
    status: Literal["available", "out_of_service"] = "out_of_service"
    lon: float | None = Field(default=None, ge=-180, le=180)
    lat: float | None = Field(default=None, ge=-90, le=90)

    @model_validator(mode="after")
    def available_needs_position(self):
        if self.status == "available" and (self.lon is None or self.lat is None):
            raise ValueError("an available ambulance needs a location")
        return self


class AmbulancePatchIn(StrictModel):
    reg_no: str | None = Field(default=None, min_length=1, max_length=20)
    ambulance_type_id: int | None = None
    home_zone_id: int | None = None
    status: Literal["available", "out_of_service"] | None = None


class HospitalIn(StrictModel):
    name: str = Field(min_length=1, max_length=150)
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    is_active: bool = True


class HospitalPatchIn(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    is_active: bool | None = None


class DepartmentIn(StrictModel):
    name: str = Field(min_length=1, max_length=100)


class HospitalDepartmentIn(StrictModel):
    dept_id: int = Field(gt=0)
    total_beds: int = Field(ge=0)
    available_beds: int = Field(ge=0)

    @model_validator(mode="after")
    def beds_make_sense(self):
        if self.available_beds > self.total_beds:
            raise ValueError("available_beds cannot exceed total_beds")
        return self


class ZoneIn(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    boundary: dict[str, Any]
    parent_zone_id: int | None = None


class ZonePatchIn(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    boundary: dict[str, Any] | None = None
    parent_zone_id: int | None = None


class IncidentTypeIn(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    required_dept_id: int = Field(gt=0)
    min_ambulance_type_id: int = Field(gt=0)


class IncidentTypePatchIn(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    required_dept_id: int | None = None
    min_ambulance_type_id: int | None = None


class NeighbourIn(StrictModel):
    zone_id: int = Field(gt=0)
    neighbour_id: int = Field(gt=0)


def parse(model: type[StrictModel], payload: Any = None) -> StrictModel:
    """Parse request JSON into a model, raising a consistent API error."""
    data = request.get_json(silent=True) if payload is None else payload
    if not isinstance(data, dict):
        raise ApiError("VALIDATION_ERROR", 400, "A JSON object body is required.")
    try:
        return model.model_validate(data)
    except ValidationError as exc:
        details = [
            {"field": ".".join(str(p) for p in e["loc"]), "message": e["msg"]}
            for e in exc.errors()
        ]
        raise ApiError("VALIDATION_ERROR", 422, "Please correct the highlighted fields.", details)
