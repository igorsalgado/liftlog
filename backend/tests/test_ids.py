import datetime as dt
import json
import uuid
from pathlib import Path
from typing import Any

import pytest

from app.core.ids import NS_EXERCISE, NS_WORKOUT, exercise_id, normalize, workout_id

FIXTURE = Path(__file__).resolve().parents[2] / "shared" / "fixtures" / "ids.json"
DATA: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
CASES: list[dict[str, str]] = DATA["cases"]
EXERCISE_CASES = [c for c in CASES if c["kind"] == "exercise"]
WORKOUT_CASES = [c for c in CASES if c["kind"] == "workout"]


def test_namespaces_match_fixture() -> None:
    assert uuid.UUID(DATA["namespaces"]["exercise"]) == NS_EXERCISE
    assert uuid.UUID(DATA["namespaces"]["workout"]) == NS_WORKOUT


@pytest.mark.parametrize("case", EXERCISE_CASES, ids=lambda c: c["input"])
def test_normalize_and_exercise_id(case: dict[str, str]) -> None:
    assert normalize(case["input"]) == case["normalized"]
    assert exercise_id(case["user_id"], case["input"]) == case["id"]


@pytest.mark.parametrize("case", WORKOUT_CASES, ids=lambda c: c["input"])
def test_workout_id_from_string_and_date(case: dict[str, str]) -> None:
    assert workout_id(case["user_id"], case["input"]) == case["id"]
    assert workout_id(case["user_id"], dt.date.fromisoformat(case["input"])) == case["id"]


def test_fixture_covers_both_kinds() -> None:
    assert EXERCISE_CASES
    assert WORKOUT_CASES


def test_ids_are_strings() -> None:
    assert isinstance(exercise_id("u", "x"), str)
    assert isinstance(workout_id("u", "2026-01-01"), str)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("Ação\tRápida\n", "acao rapida"), ("ÁÉÍ", "aei"), ("", ""), ("  ", "")],
)
def test_normalize_edge_cases(raw: str, expected: str) -> None:
    assert normalize(raw) == expected
