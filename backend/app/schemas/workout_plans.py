from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    ValidationInfo,
    WithJsonSchema,
    field_validator,
)

from app.core.categories import CATEGORIES
from app.core.ids import normalize
from app.schemas.sync import Category, Reps, Timestamp, Uuid, WeightKg, WorkoutDate

PlanStatus = Literal["draft", "planned", "completed", "discarded"]
PlanCategory = Annotated[Category, WithJsonSchema({"type": "string", "enum": list(CATEGORIES)})]
TargetWeight = Annotated[
    WeightKg,
    WithJsonSchema(
        {
            "type": "number",
            "minimum": 0,
            "maximum": 999.99,
            "multipleOf": 0.01,
        },
        mode="validation",
    ),
]


def collapse_spaces(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


Name = Annotated[str, Field(min_length=1, max_length=80), BeforeValidator(collapse_spaces)]
IdempotencyKey = Annotated[str, Field(min_length=1, max_length=128, pattern=r"\S")]
Note = Annotated[str, Field(max_length=500)]
SchemaVersion = Annotated[int, Field(strict=True, ge=1, le=1)]


class StrictBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlanTarget(StrictBody):
    sets: Annotated[int, Field(strict=True, ge=1, le=10)]
    reps_min: Reps
    reps_max: Reps
    weight_kg: TargetWeight | None = None

    @field_validator("reps_max")
    @classmethod
    def validate_range(cls, value: int, info: ValidationInfo) -> int:
        if value < info.data.get("reps_min", value):
            raise ValueError("Informe um máximo maior ou igual ao mínimo.")
        return value


class PlanExercise(StrictBody):
    name: Name
    category: PlanCategory
    target: PlanTarget | None = None

    @field_validator("name")
    @classmethod
    def validate_normal_name(cls, value: str) -> str:
        if not 1 <= len(normalize(value)) <= 80:
            raise ValueError("Informe um nome de exercício válido.")
        return value


PlanExercises = Annotated[list[PlanExercise], Field(min_length=1, max_length=20)]


class PlanContent(StrictBody):
    name: Name
    note: Note | None = None
    exercises: PlanExercises

    @field_validator("exercises")
    @classmethod
    def reject_duplicates(cls, value: list[PlanExercise]) -> list[PlanExercise]:
        if len({normalize(exercise.name) for exercise in value}) != len(value):
            raise ValueError("Os exercícios da proposta devem ser diferentes.")
        return value


class DraftInput(PlanContent):
    schema_version: SchemaVersion
    idempotency_key: IdempotencyKey
    suggested_date: WorkoutDate | None = None


class DraftResult(BaseModel):
    draft_id: Uuid
    status: PlanStatus
    source: Literal["ai"]
    created_at: Timestamp


class PlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Uuid
    status: PlanStatus
    source: Literal["ai"]
    schema_version: SchemaVersion
    payload: PlanContent
    suggested_date: WorkoutDate | None
    planned_date: WorkoutDate | None
    workout_id: Uuid | None
    created_at: Timestamp
    completed_at: Timestamp | None
    revision: int


class PlanDecision(StrictBody):
    revision: Annotated[int, Field(strict=True, ge=1)]


class AcceptPlan(PlanDecision):
    planned_date: WorkoutDate
    payload: PlanContent


class CompletePlan(PlanDecision):
    workout_id: Uuid
    set_ids: Annotated[list[Uuid], Field(min_length=1, max_length=200)]


class ManualCompletion(StrictBody):
    set_ids: Annotated[list[Uuid], Field(min_length=1, max_length=200)]


class WorkoutCompletion(BaseModel):
    completed_at: Timestamp | None
