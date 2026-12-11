"""Generate independent Decimal references for every tenth RHY-140-C E9 case."""
import json
import random
from decimal import Decimal as D, localcontext
from pathlib import Path

TYPES = dict(r="resistor", l="inductor", c="capacitor", vs="voltage_source", cs="current_source")
PI = D("3.141592653589793238462643383279502884197169399375105820974944592")
ZERO = (D(0), D(0))
ONE = (D(1), D(0))


def add(a, b):
    return (a[0] + b[0], a[1] + b[1])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def norm(a):
    return a[0] * a[0] + a[1] * a[1]


def mul(a, b):
    return (a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0])


def div(a, b):
    q = norm(b)
    return ((a[0] * b[0] + a[1] * b[1]) / q, (a[1] * b[0] - a[0] * b[1]) / q)


def reference(branches, nodes, frequency):
    with localcontext() as ctx:
        ctx.prec = 60
        omega = 2 * PI * D(frequency)
        root = D(3).sqrt() / 2
        a = [[ZERO] * (nodes + 2) for _ in range(nodes + 1)]
        for branch in branches:
            i, j = branch["nodeA"] - 1, branch["nodeB"] - 1
            v, t = D(branch["value"]), branch["type"]
            if t == "voltage_source":
                a[i][nodes], a[nodes][i] = ONE, ONE
                a[nodes][-1] = (v * root, v / 2)
            elif t == "current_source":
                a[j][-1] = add(a[j][-1], (v / 2, -v * root))
            else:
                y = (ONE[0] / v, ZERO[1]) if t == "resistor" else (
                    (ZERO[0], omega * v) if t == "capacitor" else (ZERO[0], -ONE[0] / (omega * v))
                )
                for row, col, sign in ((i, i, 1), (j, j, 1), (i, j, -1), (j, i, -1)):
                    if row >= 0 and col >= 0:
                        a[row][col] = (add if sign == 1 else sub)(a[row][col], y)
        for k in range(nodes + 1):
            pivot = max(range(k, nodes + 1), key=lambda r: norm(a[r][k]))
            a[k], a[pivot] = a[pivot], a[k]
            for i in range(k + 1, nodes + 1):
                if a[i][k] == ZERO:
                    continue
                q = div(a[i][k], a[k][k])
                for j in range(k + 1, nodes + 2):
                    a[i][j] = sub(a[i][j], mul(q, a[k][j]))
                a[i][k] = ZERO
        x = [ZERO] * (nodes + 1)
        for i in range(nodes, -1, -1):
            v = a[i][-1]
            for j in range(i + 1, nodes + 1):
                v = sub(v, mul(a[i][j], x[j]))
            x[i] = div(v, a[i][i])
        return [[float(re), float(im)] for re, im in x[:nodes]]


def cases():
    for decades in (6, 12):
        rng = random.Random(9 + decades)
        half = decades / 2

        def value(t):
            return 10 ** rng.uniform(-half, half) * {"c": 1e-6, "l": 1e-3}.get(t, 1)

        def branch(key, t, a, b, v, phase=0):
            return dict(id=key, type=TYPES[t], nodeA=a, nodeB=b, value=v, phaseDeg=phase)

        for ix in range(150):
            n = rng.randint(10, 40)
            branches = []
            for k in range(1, n + 1):
                t = rng.choice("rcl")
                branches.append(branch(f"g{k}", t, k, rng.randint(0, k - 1), value(t)))
            for k in range(n // 3):
                a, b = rng.sample(range(n + 1), 2)
                t = rng.choice("rcl")
                branches.append(branch(f"x{k}", t, a, b, value(t)))
            branches.extend((branch("vs", "vs", 1, 0, 1, 30), branch("is", "cs", 0, n, 1e-3, -60)))
            f = 10 ** rng.uniform(0, 6)
            if ix % 10 == 0:
                yield dict(decades=decades, index=ix, frequency=f, branches=branches,
                           voltages=reference(branches, n, f))


if __name__ == "__main__":
    path = Path(__file__).with_name("ac-audit-sample.json")
    path.write_text("[\n" + ",\n".join(json.dumps(case, separators=(",", ":")) for case in cases()) + "\n]\n",
                    encoding="utf-8", newline="\n")
