"""B-10: workout title, records and the read routes (`/exercises`, `/workouts`, `/records`)."""

import datetime as dt
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import pytest
from conftest import FakeGoogle
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, event, update
from sqlalchemy.orm import Session
from workout_fixtures import add_set, load_workouts_fixture, set_id

from app.core.categories import CATEGORIES, CATEGORY_LABELS
from app.core.ids import exercise_id, workout_id
from app.models import Exercise, User, Workout, WorkoutSet
from app.services import workouts as workouts_service
from app.services.records import (
    ExerciseInfo,
    SetFact,
    load_set_facts,
    personal_records,
    records_broken_on,
    records_by_category,
)
from app.services.workout_title import workout_title

DAY = "2026-12-07"
SINGLE = "workouts_2026-12-07.json"
MULTI = "workouts_multi.json"
DELETED_AT = dt.datetime(2026, 12, 8, tzinfo=dt.UTC)


# --- workout title (pure) -------------------------------------------------------------


@pytest.mark.parametrize(
    ("categories", "expected"),
    [
        ([], "Treino de hoje"),
        (["peito"], "Treino de peito"),
        (["biceps"], "Treino de bíceps"),
        (["costas", "quadriceps"], "Treino de costas e quadríceps"),
        (["peito", "ombro", "biceps"], "Treino de peito, ombro e bíceps"),
        (
            ["quadriceps", "peito", "costas", "ombro", "biceps"],
            "Treino de quadríceps, peito, costas, ombro e bíceps",
        ),
        # A repeated category does not duplicate and does not move.
        (
            ["peito", "peito", "ombro", "peito", "ombro", "biceps"],
            "Treino de peito, ombro e bíceps",
        ),
        # The order is the order given (exercise_order), not the fixed category order.
        (["biceps", "peito"], "Treino de bíceps e peito"),
        (["peito", "biceps"], "Treino de peito e bíceps"),
    ],
)
def test_workout_title(categories: list[str], expected: str) -> None:
    assert workout_title(categories) == expected


def test_workout_title_accepts_any_iterable() -> None:
    assert workout_title(c for c in ("ombro", "costas")) == "Treino de ombro e costas"


def test_category_labels_cover_every_category_in_lowercase() -> None:
    assert tuple(CATEGORY_LABELS) == CATEGORIES
    assert all(label == label.lower() for label in CATEGORY_LABELS.values())
    assert CATEGORY_LABELS["biceps"] == "bíceps"


# --- records (pure) -------------------------------------------------------------------


def fact(
    exercise: str = "e1",
    day: str = "2026-12-01",
    weight: str = "50",
    reps: int = 8,
    created: int = 0,
    id: str | None = None,
) -> SetFact:
    return SetFact(
        id=id or f"s-{exercise}-{day}-{weight}-{reps}-{created}",
        exercise_id=exercise,
        date=dt.date.fromisoformat(day),
        created_at=dt.datetime(2026, 12, 1, tzinfo=dt.UTC) + dt.timedelta(seconds=created),
        reps=reps,
        weight_kg=Decimal(weight),
    )


def test_record_is_the_highest_weight() -> None:
    best = personal_records([fact(weight="40"), fact(weight="50.25"), fact(weight="45")])
    assert best["e1"].weight_kg == Decimal("50.25")


def test_record_tie_on_weight_goes_to_more_reps() -> None:
    best = personal_records([fact(reps=8), fact(reps=10, day="2026-12-05"), fact(reps=9)])
    assert best["e1"].reps == 10


def test_record_tie_on_weight_and_reps_goes_to_the_oldest_date() -> None:
    older = fact(day="2026-12-01", created=50)
    newer = fact(day="2026-12-03", created=1)
    # Date first, even though the newer date was created earlier.
    assert personal_records([newer, older])["e1"] == older
    assert personal_records([older, newer])["e1"] == older


def test_record_tie_on_the_same_day_goes_to_the_oldest_created() -> None:
    first = fact(created=1, id="a")
    second = fact(created=2, id="b")
    assert personal_records([second, first])["e1"] == first


def test_record_is_per_exercise() -> None:
    best = personal_records([fact("e1", weight="50"), fact("e2", weight="10")])
    assert {key: value.weight_kg for key, value in best.items()} == {
        "e1": Decimal("50"),
        "e2": Decimal("10"),
    }


def info(id: str, name: str, category: str) -> ExerciseInfo:
    return ExerciseInfo(id, name, name.lower(), category)


def test_records_by_category_has_the_five_categories_in_order() -> None:
    result = records_by_category([], {})
    assert [group.category for group in result] == list(CATEGORIES)
    assert all(group.items == [] for group in result)


def test_records_by_category_orders_by_weight_then_reps_then_name() -> None:
    exercises = {
        "a": info("a", "Zeta", "peito"),
        "b": info("b", "Beta", "peito"),
        "c": info("c", "Alfa", "peito"),
        "d": info("d", "Delta", "peito"),
        "x": info("x", "Fora", "costas"),
    }
    facts = [
        fact("a", weight="30", reps=10),
        fact("b", weight="30", reps=10),
        fact("c", weight="30", reps=12),
        fact("d", weight="40", reps=1),
        fact("x", weight="5", reps=1),
        fact("ghost", weight="999", reps=1),  # no such exercise: ignored
    ]
    groups = {group.category: group for group in records_by_category(facts, exercises)}
    assert [item.name for item in groups["peito"].items] == ["Delta", "Alfa", "Beta", "Zeta"]
    assert [item.name for item in groups["costas"].items] == ["Fora"]


def test_records_by_category_uses_the_current_category() -> None:
    facts = [fact("a", weight="30")]
    moved = records_by_category(facts, {"a": info("a", "Remada", "ombro")})
    assert [g.category for g in moved if g.items] == ["ombro"]


DAY_THREE = dt.date(2026, 12, 3)


def test_broken_the_first_record_counts() -> None:
    broken = records_broken_on([fact(day="2026-12-03", weight="40")], DAY_THREE)
    assert broken["e1"].weight_kg == Decimal("40")


def test_broken_needs_a_strictly_greater_weight() -> None:
    equal = [fact(day="2026-12-01", weight="50"), fact(day="2026-12-03", weight="50", reps=20)]
    assert records_broken_on(equal, DAY_THREE) == {}
    lower = [fact(day="2026-12-01", weight="50"), fact(day="2026-12-03", weight="45")]
    assert records_broken_on(lower, DAY_THREE) == {}
    higher = [fact(day="2026-12-01", weight="50"), fact(day="2026-12-03", weight="50.25")]
    assert records_broken_on(higher, DAY_THREE)["e1"].weight_kg == Decimal("50.25")


def test_broken_ignores_later_days_and_returns_the_best_set_of_the_day() -> None:
    history = [
        fact(day="2026-12-01", weight="40"),
        fact(day="2026-12-03", weight="45", reps=8, created=1),
        fact(day="2026-12-03", weight="50", reps=6, created=2),
        fact(day="2026-12-03", weight="50", reps=9, created=3),
        fact(day="2026-12-03", weight="50", reps=9, created=4),
        fact(day="2026-12-09", weight="200"),
    ]
    best = records_broken_on(history, DAY_THREE)["e1"]
    assert (best.weight_kg, best.reps, best.created_at.second) == (Decimal("50"), 9, 3)


def test_broken_is_decided_per_exercise() -> None:
    history = [
        fact("e1", day="2026-12-01", weight="50"),
        fact("e2", day="2026-12-01", weight="10"),
        fact("e1", day="2026-12-03", weight="50"),
        fact("e2", day="2026-12-03", weight="12"),
        fact("e3", day="2026-12-05", weight="1"),
    ]
    assert set(records_broken_on(history, DAY_THREE)) == {"e2"}


def test_broken_on_a_day_without_sets_is_empty() -> None:
    assert records_broken_on([fact(day="2026-12-01")], DAY_THREE) == {}


# --- clients --------------------------------------------------------------------------


@dataclass
class Me:
    client: TestClient
    user_id: str
    engine: Engine

    def get(self, url: str, **params: Any) -> Any:
        return self.client.get(url, params=params)

    def session(self) -> Session:
        return Session(self.engine)

    def load(self, fixture: str) -> None:
        with self.session() as session:
            load_workouts_fixture(session, self.user_id, fixture)

    def add(self, **kwargs: Any) -> str:
        with self.session() as session:
            sid = add_set(session, self.user_id, **kwargs)
            session.commit()
        return sid

    def mark_deleted(self, model: type[Any], *where: Any) -> None:
        with self.session() as session:
            session.execute(update(model).where(*where).values(deleted_at=DELETED_AT))
            session.commit()


@pytest.fixture
def make_user(
    migrated_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> Callable[..., Me]:
    def factory(sub: str = "sub-ana", email: str = "ana@example.com") -> Me:
        fake_google.add(f"tok-{sub}", sub=sub, email=email, name=sub)
        client = make_client(migrated_engine, csrf=True)
        response = client.post("/api/v1/auth/google", json={"credential": f"tok-{sub}"})
        assert response.status_code == 200
        return Me(client, response.json()["user"]["id"], migrated_engine)

    return factory


@pytest.fixture
def ana(make_user: Callable[..., Me]) -> Me:
    return make_user()


def records_of(me: Me) -> dict[str, list[dict[str, Any]]]:
    response = me.get("/api/v1/records")
    assert response.status_code == 200, response.text
    return {group["category"]: group["items"] for group in response.json()}


def workouts_of(me: Me, **params: Any) -> list[dict[str, Any]]:
    response = me.get("/api/v1/workouts", **params)
    assert response.status_code == 200, response.text
    body: list[dict[str, Any]] = response.json()
    return body


def exercises_of(me: Me, **params: Any) -> list[dict[str, Any]]:
    response = me.get("/api/v1/exercises", **params)
    assert response.status_code == 200, response.text
    body: list[dict[str, Any]] = response.json()
    return body


def brief(items: list[dict[str, Any]]) -> list[tuple[str, float, int]]:
    return [(i["name"], i["weight_kg"], i["reps"]) for i in items]


# --- no session -----------------------------------------------------------------------


@pytest.mark.parametrize("url", ["/api/v1/exercises", "/api/v1/workouts", "/api/v1/records"])
def test_reads_require_a_session(api: TestClient, url: str) -> None:
    response = api.get(url)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


# --- acceptance: fixture 2026-12-07 ---------------------------------------------------


def test_acceptance_title_and_counts_of_the_real_workout(ana: Me) -> None:
    ana.load(SINGLE)
    [workout] = workouts_of(ana, **{"from": DAY, "to": DAY})
    assert workout["title"] == "Treino de peito, ombro e tríceps"
    assert workout["id"] == workout_id(ana.user_id, DAY)
    assert workout["date"] == DAY
    assert (workout["exercise_count"], workout["set_count"]) == (7, 20)
    assert [e["name"] for e in workout["exercises"]] == [
        "Supino inclinado",
        "Supino reto",
        "Crucifixo",
        "Elevação frontal",
        "Elevação frontal polia",
        "Tríceps francês polia",
        "Tríceps corda",
    ]
    first = workout["exercises"][0]
    assert first["exercise_id"] == exercise_id(ana.user_id, "Supino inclinado")
    assert first["category"] == "peito"
    assert first["sets"] == [
        {"set_number": 1, "reps": 12, "weight_kg": 20.0},
        {"set_number": 2, "reps": 10, "weight_kg": 30.0},
        {"set_number": 3, "reps": 10, "weight_kg": 30.0},
    ]


def test_acceptance_records_of_the_real_workout(ana: Me) -> None:
    ana.load(SINGLE)
    records = records_of(ana)
    assert list(records) == list(CATEGORIES)
    assert records["peito"][0] == {
        "exercise_id": exercise_id(ana.user_id, "Crucifixo"),
        "name": "Crucifixo",
        "weight_kg": 50.0,
        "reps": 8,
        "date": DAY,
    }
    assert brief(records["peito"]) == [
        ("Crucifixo", 50.0, 8),
        ("Supino inclinado", 30.0, 10),
        ("Supino reto", 30.0, 6),
    ]
    assert brief(records["ombro"]) == [
        ("Elevação frontal polia", 14.0, 12),
        ("Elevação frontal", 12.0, 10),
    ]
    assert brief(records["triceps"]) == [
        ("Tríceps francês polia", 41.0, 12),
        ("Tríceps corda", 36.0, 8),
    ]
    assert records["costas"] == [] and records["quadriceps"] == []


def test_weight_is_a_json_number_not_a_string(ana: Me) -> None:
    ana.load(SINGLE)
    raw = ana.get("/api/v1/records").text
    assert '"weight_kg":50.0' in raw
    assert '"weight_kg":"' not in raw


# --- fixture multi --------------------------------------------------------------------


def test_multi_titles_counts_and_order_of_each_day(ana: Me) -> None:
    ana.load(MULTI)
    workouts = workouts_of(ana, **{"from": "2026-12-01", "to": DAY})
    assert [(w["date"], w["title"], w["exercise_count"], w["set_count"]) for w in workouts] == [
        ("2026-12-07", "Treino de costas e bíceps", 3, 5),
        ("2026-12-05", "Treino de quadríceps e costas", 2, 5),
        ("2026-12-03", "Treino de costas e bíceps", 2, 5),
    ]


def test_multi_decimal_weight_and_pipe_in_the_name(ana: Me) -> None:
    ana.load(MULTI)
    window = {"from": DAY, "to": DAY}
    [workout] = workouts_of(ana, **window)
    remada = workout["exercises"][2]
    assert remada["name"] == "Remada | máquina"
    assert remada["sets"] == [{"set_number": 1, "reps": 12, "weight_kg": 35.25}]
    assert workout["exercises"][1]["sets"][0]["weight_kg"] == 12.5
    assert '"weight_kg":35.25' in ana.get("/api/v1/workouts", **window).text
    assert brief(records_of(ana)["costas"]) == [
        ("Puxada alta", 50.0, 8),
        ("Remada | máquina", 35.25, 12),
    ]


def test_multi_record_tie_on_weight_goes_to_more_reps(ana: Me) -> None:
    ana.load(MULTI)
    # Rosca direta: 12.5 kg x 10 on 12-03, x 12 and x 10 on 12-07.
    [rosca] = records_of(ana)["biceps"]
    assert (rosca["weight_kg"], rosca["reps"], rosca["date"]) == (12.5, 12, DAY)


def test_multi_record_tie_on_weight_and_reps_keeps_the_oldest(ana: Me) -> None:
    ana.load(MULTI)
    # Same 12.5 x 12 again, later: the record stays on 12-07.
    ana.add(date="2026-12-09", name="Rosca direta", category="biceps", reps=12, weight_kg="12.5")
    [rosca] = records_of(ana)["biceps"]
    assert (rosca["reps"], rosca["date"]) == (12, DAY)
    # And when an older day ties, the older day wins.
    ana.add(date="2026-12-01", name="Rosca direta", category="biceps", reps=12, weight_kg="12.5")
    [rosca] = records_of(ana)["biceps"]
    assert rosca["date"] == "2026-12-01"


def test_multi_records_broken_on_each_day(ana: Me) -> None:
    ana.load(MULTI)
    with ana.session() as session:
        facts = load_set_facts(session, ana.user_id)
    puxada = exercise_id(ana.user_id, "Puxada alta")
    rosca = exercise_id(ana.user_id, "Rosca direta")
    agacho = exercise_id(ana.user_id, "Agachamento livre")
    remada = exercise_id(ana.user_id, "Remada | máquina")

    def best(day: str) -> dict[str, tuple[Decimal, int]]:
        broken = records_broken_on(facts, dt.date.fromisoformat(day))
        return {key: (value.weight_kg, value.reps) for key, value in broken.items()}

    # First records of each exercise count.
    assert best("2026-12-03") == {puxada: (Decimal("45"), 10), rosca: (Decimal("12.5"), 10)}
    assert best("2026-12-05") == {agacho: (Decimal("80"), 6)}  # Puxada 40 < 45: not broken
    # Puxada 50 > 45 broken; Rosca 12.5 == 12.5 not broken; Remada is new.
    assert best("2026-12-07") == {puxada: (Decimal("50"), 8), remada: (Decimal("35.25"), 12)}
    assert best("2026-12-04") == {}


# --- exclusions -----------------------------------------------------------------------


def test_deleted_sets_are_out_of_records_and_counts(ana: Me) -> None:
    ana.load(SINGLE)
    for number in (2, 3):  # both 50 kg sets of Crucifixo (exercise_order 2)
        ana.mark_deleted(WorkoutSet, WorkoutSet.id == set_id(ana.user_id, DAY, 2, number))
    assert brief(records_of(ana)["peito"]) == [
        ("Crucifixo", 45.0, 8),
        ("Supino inclinado", 30.0, 10),
        ("Supino reto", 30.0, 6),
    ]
    [workout] = workouts_of(ana, **{"from": DAY, "to": DAY})
    assert (workout["exercise_count"], workout["set_count"]) == (7, 18)
    assert [s["set_number"] for s in workout["exercises"][2]["sets"]] == [1]


def test_workout_with_every_set_deleted_is_not_listed(ana: Me) -> None:
    ana.load(MULTI)
    ana.mark_deleted(WorkoutSet, WorkoutSet.workout_id == workout_id(ana.user_id, "2026-12-05"))
    dates = [w["date"] for w in workouts_of(ana, **{"from": "2026-12-01", "to": DAY})]
    assert dates == ["2026-12-07", "2026-12-03"]
    assert records_of(ana)["quadriceps"] == []  # the only squat sets were in that workout


def test_deleted_workout_is_out_of_everything(ana: Me) -> None:
    ana.load(MULTI)
    ana.mark_deleted(Workout, Workout.id == workout_id(ana.user_id, "2026-12-05"))
    dates = [w["date"] for w in workouts_of(ana, **{"from": "2026-12-01", "to": DAY})]
    assert dates == ["2026-12-07", "2026-12-03"]
    assert records_of(ana)["quadriceps"] == []
    squat = next(e for e in exercises_of(ana) if e["name"] == "Agachamento livre")
    assert squat["last_date"] is None  # not "used": its only workout is deleted


def test_deleted_exercise_is_out_of_everything(ana: Me) -> None:
    ana.load(SINGLE)
    ana.mark_deleted(Exercise, Exercise.id == exercise_id(ana.user_id, "Crucifixo"))
    assert "Crucifixo" not in [e["name"] for e in exercises_of(ana)]
    assert "Crucifixo" not in [i["name"] for i in records_of(ana)["peito"]]
    [workout] = workouts_of(ana, **{"from": DAY, "to": DAY})
    assert (workout["exercise_count"], workout["set_count"]) == (6, 17)
    assert "Crucifixo" not in [e["name"] for e in workout["exercises"]]


def test_exercise_category_is_the_current_one(ana: Me) -> None:
    ana.load(SINGLE)
    with ana.session() as session:
        session.execute(
            update(Exercise)
            .where(Exercise.id == exercise_id(ana.user_id, "Crucifixo"))
            .values(category="ombro")
        )
        session.commit()
    assert "Crucifixo" in [i["name"] for i in records_of(ana)["ombro"]]
    [workout] = workouts_of(ana, **{"from": DAY, "to": DAY})
    assert workout["title"] == "Treino de peito, ombro e tríceps"
    assert workout["exercises"][2]["category"] == "ombro"


# --- GET /exercises -------------------------------------------------------------------


def test_exercises_q_ignores_accent_and_case(ana: Me) -> None:
    ana.load(SINGLE)
    for q in ("ELEVAÇÃO", "elevacao", "  Elevação   frontal ", "ção fr"):
        names = [e["name"] for e in exercises_of(ana, q=q)]
        assert names == ["Elevação frontal", "Elevação frontal polia"], q
    assert exercises_of(ana, q="zzz") == []


def test_exercises_empty_q_lists_everything(ana: Me) -> None:
    ana.load(SINGLE)
    assert len(exercises_of(ana)) == 7
    assert len(exercises_of(ana, q="")) == 7
    assert len(exercises_of(ana, q="   ")) == 7


def test_exercises_q_treats_like_wildcards_literally(ana: Me) -> None:
    ana.load(SINGLE)
    ana.add(date=DAY, name="100% foco", category="ombro", reps=5, weight_kg="1", exercise_order=9)
    assert [e["name"] for e in exercises_of(ana, q="%")] == ["100% foco"]
    assert exercises_of(ana, q="_") == []


def test_exercises_last_sets_respect_today(ana: Me) -> None:
    ana.load(MULTI)
    by_name = {e["name"]: e for e in exercises_of(ana, today=DAY)}
    # The workout of `today` does not count as "the last one".
    puxada = by_name["Puxada alta"]
    assert puxada["last_date"] == "2026-12-05"
    assert puxada["last_sets"] == [
        {"set_number": 1, "reps": 12, "weight_kg": 40.0},
        {"set_number": 2, "reps": 12, "weight_kg": 40.0},
    ]
    rosca = by_name["Rosca direta"]
    assert rosca["last_date"] == "2026-12-03"
    assert rosca["last_sets"][0] == {"set_number": 1, "reps": 10, "weight_kg": 12.5}
    # Only ever done today: no previous workout.
    assert by_name["Remada | máquina"]["last_date"] is None
    assert by_name["Remada | máquina"]["last_sets"] == []


def test_exercises_without_today_use_the_latest_workout(ana: Me) -> None:
    ana.load(MULTI)
    by_name = {e["name"]: e for e in exercises_of(ana)}
    assert by_name["Puxada alta"]["last_date"] == DAY
    assert by_name["Puxada alta"]["last_sets"] == [
        {"set_number": 1, "reps": 10, "weight_kg": 45.0},
        {"set_number": 2, "reps": 8, "weight_kg": 50.0},
    ]
    assert by_name["Remada | máquina"]["last_sets"] == [
        {"set_number": 1, "reps": 12, "weight_kg": 35.25}
    ]
    # `today` after everything behaves like no `today`.
    assert exercises_of(ana, today="2026-12-31") == exercises_of(ana)


def test_exercises_are_ordered_by_most_recent_use(ana: Me) -> None:
    ana.load(MULTI)
    # Never used: an exercise with no sets at all, and one whose only set was deleted.
    with ana.session() as session:
        for name, category in (("Avanço", "quadriceps"), ("Barra fixa", "costas")):
            session.add(
                Exercise(
                    id=exercise_id(ana.user_id, name),
                    user_id=ana.user_id,
                    name=name,
                    name_norm=name.lower(),
                    category=category,
                    created_at=DELETED_AT,
                    updated_at=DELETED_AT,
                    server_updated_at=DELETED_AT,
                )
            )
        session.commit()
    ana.add(
        date="2026-12-06", name="Panturrilha em pé", category="panturrilhas", reps=5, weight_kg="0"
    )
    ana.mark_deleted(
        WorkoutSet, WorkoutSet.exercise_id == exercise_id(ana.user_id, "Panturrilha em pé")
    )

    listed = exercises_of(ana)
    assert [e["name"] for e in listed] == [
        # 12-07 (same day: by name)
        "Puxada alta",
        "Remada | máquina",
        "Rosca direta",
        # 12-05
        "Agachamento livre",
        # never used (no sets, or only deleted sets), by name
        "Avanço",
        "Barra fixa",
        "Panturrilha em pé",
    ]
    calf_raise = listed[-1]
    assert (calf_raise["last_sets"], calf_raise["last_date"]) == ([], None)


def test_exercises_order_uses_all_dates_even_with_today(ana: Me) -> None:
    ana.load(MULTI)
    names = [e["name"] for e in exercises_of(ana, today=DAY)]
    assert names[:3] == ["Puxada alta", "Remada | máquina", "Rosca direta"]


@pytest.mark.parametrize(
    "today", ["2026-13-01", "20261207", "x", "2026-12-07T10:00:00", "0001-01-01"]
)
def test_exercises_bad_today_is_a_validation_error(ana: Me, today: str) -> None:
    response = ana.get("/api/v1/exercises", today=today)
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert body["errors"][0]["field"] == "today"


# --- GET /workouts --------------------------------------------------------------------


def test_workouts_default_window_is_30_days_ending_on_today(ana: Me) -> None:
    ana.load(SINGLE)
    for date in ("2026-11-07", "2026-11-08", "2026-12-06"):
        ana.add(date=date, name="Supino reto", category="peito", reps=5, weight_kg="10")
    # today=2026-12-07 -> window 2026-11-08..2026-12-07 (30 days, both ends)
    dates = [w["date"] for w in workouts_of(ana, today=DAY)]
    assert dates == ["2026-12-07", "2026-12-06", "2026-11-08"]


def test_workouts_default_window_uses_the_utc_date_without_today(
    ana: Me, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(workouts_service, "utc_today", lambda: dt.date(2026, 12, 7))
    ana.load(SINGLE)
    ana.add(date="2026-11-07", name="Supino reto", category="peito", reps=5, weight_kg="10")
    ana.add(date="2026-11-08", name="Supino reto", category="peito", reps=5, weight_kg="10")
    assert [w["date"] for w in workouts_of(ana)] == ["2026-12-07", "2026-11-08"]


def test_workouts_today_overrides_the_server_date(ana: Me, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(workouts_service, "utc_today", lambda: dt.date(2030, 1, 1))
    ana.load(SINGLE)
    assert [w["date"] for w in workouts_of(ana, today=DAY)] == [DAY]
    assert workouts_of(ana) == []


def test_workouts_only_from_ends_today_and_only_to_starts_29_days_before(ana: Me) -> None:
    ana.load(MULTI)
    only_from = workouts_of(ana, **{"from": "2026-12-05"}, today=DAY)
    assert [w["date"] for w in only_from] == ["2026-12-07", "2026-12-05"]
    only_to = workouts_of(ana, to="2026-12-05", today=DAY)
    assert [w["date"] for w in only_to] == ["2026-12-05", "2026-12-03"]
    # to=2026-12-05 -> from=2026-11-06: a workout on 11-05 is out, one on 11-06 is in.
    ana.add(date="2026-11-05", name="Supino reto", category="peito", reps=5, weight_kg="10")
    ana.add(date="2026-11-06", name="Supino reto", category="peito", reps=5, weight_kg="10")
    assert [w["date"] for w in workouts_of(ana, to="2026-12-05")][-1] == "2026-11-06"


def test_workouts_range_is_inclusive_and_newest_first(ana: Me) -> None:
    ana.load(MULTI)
    both = workouts_of(ana, **{"from": "2026-12-03", "to": "2026-12-05"})
    assert [w["date"] for w in both] == ["2026-12-05", "2026-12-03"]
    assert workouts_of(ana, **{"from": "2026-12-04", "to": "2026-12-04"}) == []


def test_workouts_window_of_366_days_is_accepted_and_367_is_not(ana: Me) -> None:
    ana.load(SINGLE)
    ok = ana.get("/api/v1/workouts", **{"from": "2025-12-07", "to": DAY})
    assert ok.status_code == 200
    assert len(ok.json()) == 1
    too_long = ana.get("/api/v1/workouts", **{"from": "2025-12-06", "to": DAY})
    assert too_long.status_code == 400
    assert too_long.json()["code"] == "invalid_period"


def test_workouts_from_after_to_is_an_invalid_period(ana: Me) -> None:
    response = ana.get("/api/v1/workouts", **{"from": "2026-12-08", "to": DAY})
    assert response.status_code == 400
    assert response.json()["code"] == "invalid_period"
    assert isinstance(response.json()["detail"], str)


def test_workouts_from_in_the_future_without_to_is_an_invalid_period(ana: Me) -> None:
    response = ana.get("/api/v1/workouts", **{"from": "2026-12-08"}, today=DAY)
    assert response.status_code == 400
    assert response.json()["code"] == "invalid_period"


@pytest.mark.parametrize(
    ("param", "value"),
    [
        ("from", "2026-13-01"),
        ("from", "20261201"),
        ("from", "abc"),
        ("from", "2026-12-07T10:00:00"),
        ("to", "07/12/2026"),
        ("to", "2026-02-30"),
        ("to", "3000-01-01"),
        ("today", "ontem"),
    ],
)
def test_workouts_malformed_dates_are_validation_errors(ana: Me, param: str, value: str) -> None:
    response = ana.get("/api/v1/workouts", **{param: value})
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "validation_error"
    assert body["errors"][0]["field"] == param
    assert value not in response.text  # the sent value is never echoed


def test_reads_are_empty_for_a_new_user(ana: Me) -> None:
    assert workouts_of(ana, today=DAY) == []
    assert exercises_of(ana) == []
    records = records_of(ana)
    assert list(records) == list(CATEGORIES)
    assert all(items == [] for items in records.values())


# --- no N+1 ---------------------------------------------------------------------------


def count_statements(engine: Engine, action: Callable[[], Any]) -> int:
    statements: list[str] = []

    def before(_conn: Any, _cursor: Any, statement: str, *_args: Any) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", before)
    try:
        action()
    finally:
        event.remove(engine, "before_cursor_execute", before)
    return len(statements)


def test_reads_issue_a_constant_number_of_queries(ana: Me) -> None:
    def run() -> None:
        for url, params in (
            ("/api/v1/workouts", {"from": "2026-12-01", "to": "2026-12-31"}),
            ("/api/v1/exercises", {"today": "2026-12-31"}),
            ("/api/v1/records", {}),
        ):
            assert ana.get(url, **params).status_code == 200

    ana.load(SINGLE)
    small = count_statements(ana.engine, run)
    for number in range(10):
        ana.add(
            date=f"2026-12-{10 + number}",
            name=f"Extra {number}",
            category=CATEGORIES[number % 5],
            reps=5,
            weight_kg="10",
        )
    assert count_statements(ana.engine, run) == small


# --- against the real libSQL server ---------------------------------------------------


@pytest.mark.integration
def test_server_reads_with_the_real_workout(
    server_engine: Engine, make_client: Callable[..., TestClient], fake_google: FakeGoogle
) -> None:
    sub = f"it-{uuid.uuid4()}"
    fake_google.add("tok", sub=sub, email=f"{sub}@example.com", name="It")
    client = make_client(server_engine, csrf=True)
    user_id = client.post("/api/v1/auth/google", json={"credential": "tok"}).json()["user"]["id"]
    me = Me(client, user_id, server_engine)
    try:
        me.load(SINGLE)
        [workout] = workouts_of(me, **{"from": DAY, "to": DAY})
        assert workout["title"] == "Treino de peito, ombro e tríceps"
        assert (workout["exercise_count"], workout["set_count"]) == (7, 20)
        assert brief(records_of(me)["peito"])[0] == ("Crucifixo", 50.0, 8)
        assert [e["name"] for e in exercises_of(me, q="ELEVAÇÃO", today=DAY)] == [
            "Elevação frontal",
            "Elevação frontal polia",
        ]
    finally:
        with Session(server_engine) as session:
            session.execute(delete(User).where(User.id == user_id))
            session.commit()
