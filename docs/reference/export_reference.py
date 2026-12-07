"""Implementação de referência do export Markdown (docs/EXPORT.md).

Uso: python docs/reference/export_reference.py shared/fixtures/workouts_2026-12-07.json 2026-12-07 1
Serve para gerar/validar as fixtures. O código de produção (front e back) deve produzir o mesmo texto.
"""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

CATEGORY_ORDER = ["braco", "ombro", "costas", "pernas", "peito"]
CATEGORY_LABEL = {"braco": "Braço", "ombro": "Ombro", "costas": "Costas", "pernas": "Pernas", "peito": "Peito"}
WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]  # date.weekday(): 0 = segunda


@dataclass
class Set:
    date: date
    exercise: str
    category: str
    exercise_order: int
    set_number: int
    reps: int
    weight: Decimal


def fmt_weight(w: Decimal) -> str:
    w = w.quantize(Decimal("0.01"))
    if w == w.to_integral_value():
        return str(int(w))
    return format(w.normalize(), "f").replace(".", ",")


def fmt_sets(sets: list[Set]) -> str:
    parts = [f"{s.reps}×{fmt_weight(s.weight)}" for s in sets]
    if len(parts) > 1 and len(set(parts)) == 1:
        return f"{parts[0]} ×{len(parts)}"
    return " · ".join(parts)


def esc(text: str) -> str:
    return text.replace("|", "\\|")


def day_exercises(sets: list[Set]) -> list[tuple[str, str, list[Set]]]:
    by_ex: dict[str, list[Set]] = {}
    order: dict[str, int] = {}
    cat: dict[str, str] = {}
    for s in sets:
        by_ex.setdefault(s.exercise, []).append(s)
        order[s.exercise] = s.exercise_order
        cat[s.exercise] = s.category
    names = sorted(by_ex, key=lambda n: order[n])
    return [(n, cat[n], sorted(by_ex[n], key=lambda s: s.set_number)) for n in names]


def categories_in_order(exs: list[tuple[str, str, list[Set]]]) -> list[str]:
    out: list[str] = []
    for _, c, _ in exs:
        if c not in out:
            out.append(c)
    return out


def title(cats: list[str]) -> str:
    if not cats:
        return "Treino de hoje"
    words = [CATEGORY_LABEL[c].lower() for c in cats]
    joined = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " e " + words[-1]
    return f"Treino de {joined}"


def best(sets: list[Set]) -> Set:
    return sorted(sets, key=lambda s: (-s.weight, -s.reps))[0]


def rp_items(day: date, exs, all_sets: list[Set]) -> list[str]:
    items = []
    for name, _, sets in exs:
        prev = [s.weight for s in all_sets if s.exercise == name and s.date < day]
        b = best(sets)
        if not prev or b.weight > max(prev):
            items.append(f"{esc(name)} {fmt_weight(b.weight)} kg × {b.reps}")
    return items


def day_block(day: date, all_sets: list[Set]) -> tuple[list[str], list[str], int]:
    exs = day_exercises([s for s in all_sets if s.date == day])
    lines = [
        "| Categoria | Exercício | Séries (reps×kg) | Máx. (kg) |",
        "|---|---|---|---|",
    ]
    for name, c, sets in exs:
        mx = max(s.weight for s in sets)
        lines.append(f"| {CATEGORY_LABEL[c]} | {esc(name)} | {fmt_sets(sets)} | {fmt_weight(mx)} |")
    rps = rp_items(day, exs, all_sets)
    lines += ["", "**RP:** " + (" · ".join(rps) if rps else "—")]
    return lines, categories_in_order(exs), len(rps)


def render(all_sets: list[Set], today: date, days: int) -> str:
    start = today - timedelta(days=days - 1)
    workout_days = sorted({s.date for s in all_sets if start <= s.date <= today})
    cat_label = lambda cs: "[" + ", ".join(CATEGORY_LABEL[c].lower() for c in cs) + "]"  # noqa: E731

    if days == 1:
        if not workout_days:
            out = ["---", f"periodo: {today}", "treinos: 0", "categorias: []", "---",
                   f"# Sem treino — {WEEKDAYS[today.weekday()]} {today:%d/%m/%Y}", "",
                   "_Nenhum treino registrado._"]
            return "\n".join(out) + "\n"
        block, cats, _ = day_block(today, all_sets)
        out = ["---", f"periodo: {today}", "treinos: 1", f"categorias: {cat_label(cats)}", "---",
               f"# {title(cats)} — {WEEKDAYS[today.weekday()]} {today:%d/%m/%Y}", ""] + block
        return "\n".join(out) + "\n"

    all_cats: list[str] = []
    day_count = {c: 0 for c in CATEGORY_ORDER}
    total_rp = 0
    body: list[str] = []
    for d in workout_days:
        block, cats, n_rp = day_block(d, all_sets)
        total_rp += n_rp
        for c in cats:
            day_count[c] += 1
            if c not in all_cats:
                all_cats.append(c)
        wd = WEEKDAYS[d.weekday()].capitalize()
        body += [f"## {wd} {d:%d/%m} — {title(cats)}", ""] + block + [""]
    out = ["---", f"periodo: {start} a {today}", f"treinos: {len(workout_days)}",
           f"categorias: {cat_label(all_cats)}", "---",
           f"# Treinos — {start:%d/%m} a {today:%d/%m/%Y}", ""]
    if workout_days:
        out += body
    else:
        out += ["_Nenhum treino no período._", ""]
    cats_line = " · ".join(f"{CATEGORY_LABEL[c]} {day_count[c]}×" for c in CATEGORY_ORDER if day_count[c])
    out += ["## Resumo do período", "", f"- Treinos: {len(workout_days)}",
            f"- Categorias: {cats_line or '—'}", f"- RPs: {total_rp}"]
    return "\n".join(out) + "\n"


def load(path: str) -> list[Set]:
    data = json.load(open(path, encoding="utf-8"))
    out = []
    for w in data["workouts"]:
        for order, ex in enumerate(w["exercises"]):
            for n, (reps, kg) in enumerate(ex["sets"], start=1):
                out.append(Set(date.fromisoformat(w["date"]), ex["name"], ex["category"], order, n,
                               int(reps), Decimal(str(kg))))
    return out


if __name__ == "__main__":
    sets = load(sys.argv[1])
    sys.stdout.write(render(sets, date.fromisoformat(sys.argv[2]), int(sys.argv[3])))
