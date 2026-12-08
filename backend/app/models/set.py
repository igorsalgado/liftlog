import datetime as dt
from decimal import Decimal

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.types import UTCDateTime, WeightKg, utcnow


class WorkoutSet(Base):
    """One set of an exercise. Named `WorkoutSet` to avoid shadowing the builtin `set`."""

    __tablename__ = "sets"
    __table_args__ = (
        CheckConstraint("reps BETWEEN 1 AND 999", name="reps_range"),
        # weight_kg is stored as hundredths of a kg (see WeightKg): 0..999.99 kg.
        CheckConstraint("weight_kg BETWEEN 0 AND 99999", name="weight_kg_range"),
        Index("ix_sets_user_id_exercise_id_weight_kg", "user_id", "exercise_id", "weight_kg"),
        Index("ix_sets_user_id_server_updated_at", "user_id", "server_updated_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    # Redundant on purpose: cheap filter and per-user isolation.
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    workout_id: Mapped[str] = mapped_column(ForeignKey("workouts.id", ondelete="CASCADE"))
    exercise_id: Mapped[str] = mapped_column(ForeignKey("exercises.id"))
    exercise_order: Mapped[int] = mapped_column(Integer)
    set_number: Mapped[int] = mapped_column(Integer)
    reps: Mapped[int] = mapped_column(Integer)
    weight_kg: Mapped[Decimal] = mapped_column(WeightKg)
    created_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(UTCDateTime)
    server_updated_at: Mapped[dt.datetime] = mapped_column(UTCDateTime)
    deleted_at: Mapped[dt.datetime | None] = mapped_column(UTCDateTime)
