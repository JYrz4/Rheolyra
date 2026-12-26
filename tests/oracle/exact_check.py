"""Contrast the DC and AC engines with exact rational arithmetic (standard library only).

Every IEEE-754 input is converted to an exact fraction and the full tableau is solved by
Gauss-Jordan over Q (DC) or Q(i) (AC), so the reference carries no rounding of its own.

    python tests/oracle/exact_check.py [--cases 300] [--seed 300] [--max-error 1e-6]
"""
import argparse
import json
import math
import random
import subprocess
import sys
import time
from fractions import Fraction as F
from pathlib import Path


class C:
    __slots__ = ("r", "i")

    def __init__(self, r=0, i=0):
        self.r, self.i = F(r), F(i)

    def __add__(self, o): return C(self.r + o.r, self.i + o.i)
    def __sub__(self, o): return C(self.r - o.r, self.i - o.i)
    def __mul__(self, o): return C(self.r * o.r - self.i * o.i, self.r * o.i + self.i * o.r)
    def __bool__(self): return bool(self.r or self.i)

    def __truediv__(self, o):
        n = o.r * o.r + o.i * o.i
        return C((self.r * o.r + self.i * o.i) / n, (self.i * o.r - self.r * o.i) / n)


ONE = C(1)


def exact(case):
    """Unknowns: node voltages and one current per branch. Returns None when singular."""
    parts, f = case["parts"], case.get("frequency")
    nodes = 1 + max(max(p["a"], p["b"]) for p in parts)
    n, m = nodes - 1, len(parts)
    w = F(2 * math.pi * f) if f else F(0)
    rows = [dict() for _ in range(n + m)]
    rhs = [C() for _ in range(n + m)]

    def put(r, c, v):
        rows[r][c] = rows[r].get(c, C()) + v
    for k, p in enumerate(parts):
        a, b, t = p["a"], p["b"], p["type"]
        x = F(p.get("value") or 0)
        if a: put(a - 1, n + k, ONE)
        if b: put(b - 1, n + k, C(-1))
        row = n + k
        opened = t == "voltmeter" or (t == "switch" and p["overrides"]["closed"] is False)
        if t in ("current_source", "ac_current_source") or opened:
            put(row, row, ONE)
        else:
            if a: put(row, a - 1, ONE)
            if b: put(row, b - 1, C(-1))
        if t == "resistor": put(row, row, C(-x))
        elif t == "inductor": put(row, row, C(0, -w * x))
        elif t == "capacitor": put(row, row, C(0, 1 / (w * x)))
        elif "source" in t:
            deg = (p.get("overrides") or {}).get("phaseDeg", 0) if f else 0
            turn = {0: (1, 0), 90: (0, 1), 180: (-1, 0), -90: (0, -1)}[deg]
            rhs[row] = C(x * turn[0], x * turn[1])
    pivots = {}
    for col in range(n + m):
        row = next((r for r in range(n + m) if r not in pivots.values() and rows[r].get(col)), None)
        if row is None:
            return None
        pivots[col] = row
        d = rows[row][col]
        rows[row] = {c: v / d for c, v in rows[row].items() if v}
        rhs[row] = rhs[row] / d
        for r in range(n + m):
            q = rows[r].get(col)
            if r != row and q:
                for c, v in rows[row].items():
                    rows[r][c] = rows[r].get(c, C()) - q * v
                rhs[r] = rhs[r] - q * rhs[row]
    x = [rhs[pivots[c]] for c in range(n + m)]
    v = [C()] + x[:n]
    out = []
    for k, p in enumerate(parts):
        vk, ik = v[p["a"]] - v[p["b"]], x[n + k]
        out.append((vk, ik, vk * C(ik.r, -ik.i)))
    return out


def generate(rng, ac, wide):
    nodes = rng.randint(2, 7)
    span = (-3, 9) if wide else (0, 6)
    parts = []

    def passive(a, b):
        kind = rng.choice(["resistor", "inductor", "capacitor"]) if ac else "resistor"
        value = 10 ** (rng.uniform(*span) if kind == "resistor" else rng.uniform(-9, -4) if kind == "capacitor" else rng.uniform(-6, 0))
        parts.append(dict(type=kind, a=a, b=b, value=float(f"{value:.4g}")))
    prefix = "ac_" if ac else ""
    phase = lambda: dict(phaseDeg=rng.choice([0, 90, 180, -90])) if ac else {}
    for node in range(1, nodes):
        other = rng.randrange(node)
        roll = rng.random()
        if node == 1 or roll < .15:
            parts.append(dict(type=prefix + "voltage_source", a=node, b=other, value=float(f"{rng.uniform(1, 50):.4g}"), overrides=phase()))
        elif roll < .22:
            parts.append(dict(type="ammeter", a=node, b=other, value=0))
        elif roll < .28:
            parts.append(dict(type="switch", a=node, b=other, value=0, overrides=dict(closed=True)))
        else:
            passive(node, other)
    for _ in range(rng.randint(1, 5)):
        a, b = rng.sample(range(nodes), 2)
        roll = rng.random()
        if roll < .15:
            parts.append(dict(type=prefix + "current_source", a=a, b=b, value=float(f"{10 ** rng.uniform(-5, 0):.4g}"), overrides=phase()))
        elif roll < .22:
            parts.append(dict(type="voltmeter", a=a, b=b, value=0))
        elif roll < .27:
            parts.append(dict(type="switch", a=a, b=b, value=0, overrides=dict(closed=False)))
        else:
            passive(a, b)
    return dict(parts=parts, **(dict(frequency=float(f"{10 ** rng.uniform(1, 5):.4g}")) if ac else {}))


def magnitude(z):
    return math.hypot(float(z.r), float(z.i))


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--cases", type=int, default=300, help="per family")
    cli.add_argument("--seed", type=int, default=300)
    cli.add_argument("--max-error", type=float, default=1e-6)
    cli.add_argument("--verbose", action="store_true", help="print the smallest rejected case per reason")
    args = cli.parse_args()
    here, failed = Path(__file__).resolve().parent, False
    for name, ac, wide in (("DC 1 ohm..1 Mohm", 0, 0), ("DC 1 mohm..1 Gohm", 0, 1), ("AC 1 ohm..1 Mohm", 1, 0), ("AC 1 mohm..1 Gohm", 1, 1)):
        rng = random.Random(f"{args.seed}/{name}")
        cases = [generate(rng, ac, wide) for _ in range(args.cases)]
        start = time.time()
        references = [exact(c) for c in cases]
        run = subprocess.run(["node", "--no-warnings", str(here / "run-engine.ts")], input=json.dumps(cases), capture_output=True, text=True, encoding="utf-8")
        if run.returncode:
            sys.exit(run.stderr)
        errors, bad, silent, withheld, false_ok = [], 0, 0, 0, 0
        refused = {}
        worst = (0, None)
        for case, ref, got in zip(cases, references, json.loads(run.stdout)):
            if ref is None or "error" in got:
                if ref is not None:
                    refused.setdefault(got["error"], []).append(case)
                false_ok += ref is None and "error" not in got
                continue
            # A quantity is judged against the largest one meeting it: exact cancellations have no relative scale.
            flow = [0.] * 8
            for p, (_, i, _) in zip(case["parts"], ref):
                flow[p["a"]] = max(flow[p["a"]], magnitude(i)); flow[p["b"]] = max(flow[p["b"]], magnitude(i))
            top = max(magnitude(v) for v, _, _ in ref)
            peak = 0.
            for row in got["branches"]:
                p, (v, i, _) = case["parts"][row["k"]], ref[row["k"]]
                for value, truth, scale in ((row["v"], v, top), (row["i"], i, max(flow[p["a"]], flow[p["b"]]))):
                    if value is None:
                        withheld += 1
                    elif scale:
                        peak = max(peak, math.hypot(float(F(value[0]) - truth.r), float(F(value[1]) - truth.i)) / scale)
            errors.append(peak)
            if peak > args.max_error:
                bad += 1
                silent += all(got.get("checks") or [True]) and not got.get("warned")
            if peak > worst[0]:
                worst = (peak, case)
        errors.sort()
        print(f"{name}: {len(errors)} contrastados, mediana {errors[len(errors) // 2]:.1e}, p99 {errors[int(.99 * (len(errors) - 1))]:.1e}, "
              f"max {errors[-1]:.1e}; >{args.max_error:g}: {bad} (sin aviso: {silent}); rechazados con solucion unica: {sum(map(len, refused.values()))}; "
              f"aceptados siendo singulares: {false_ok}; magnitudes retenidas: {withheld}; {time.time() - start:.1f} s")
        for reason, rejected in refused.items():
            print(f"  rechazo x{len(rejected)}: {reason}")
            if args.verbose:
                print("   ", json.dumps(min(rejected, key=lambda c: len(c["parts"]))))
        if worst[0] > args.max_error:
            print("  peor:", json.dumps(worst[1]))
        failed |= bool(bad or false_ok)
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
