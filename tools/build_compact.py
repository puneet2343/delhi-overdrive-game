"""Compact map: only Connaught Place, the Parliament estate and the Shivaji Flyover, moved close together.

Each area keeps its real OpenStreetMap layout. Parliament and the flyover are slid towards CP, and the real roads
that join them (Sansad Marg, Barakhamba Road) are squeezed to fit the shorter gap. Everything else is dropped.

Usage:  python tools/build_compact.py data/map_full.json data/estate_full.json public/map.json public/estate.json
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

CP = (-952.0, -2210.0)
CP_R = 430.0                                   # keep everything within this radius of the CP centre
PARL_BOX = (-2330.0, -1640.0, -1000.0, -260.0)  # x0, x1, z0, z1 around the Parliament estate and its roads
FLY_BOX = (-340.0, 170.0, -2430.0, -1720.0)     # Shivaji Flyover and its approach
# corridor ends (where the joining road leaves each area) and the target gap length
SANSAD_B, SANSAD_A, SANSAD_GAP = (-1744.0, -1000.0), (-1176.0, -1855.0), 260.0
BARA_B, BARA_A, BARA_GAP = (-330.0, -1785.0), (-620.0, -1950.0), 150.0
CORRIDOR_W = 40.0                               # half width of the band kept along each joining road


def shift_for(a, b, gap):
    dx, dz = a[0] - b[0], a[1] - b[1]
    L = math.hypot(dx, dz)
    k = 1 - gap / L
    return (dx * k, dz * k)


T_PARL = shift_for(SANSAD_A, SANSAD_B, SANSAD_GAP)
T_FLY = shift_for(BARA_A, BARA_B, BARA_GAP)


def in_box(p, b):
    return b[0] <= p[0] <= b[1] and b[2] <= p[1] <= b[3]


def in_cp(p):
    return math.hypot(p[0] - CP[0], p[1] - CP[1]) <= CP_R


def corridor_s(p, b, a):
    """(s along b->a in 0..1, distance from the axis) for a point, or None when outside the band."""
    ax, az = a[0] - b[0], a[1] - b[1]
    L2 = ax * ax + az * az
    s = ((p[0] - b[0]) * ax + (p[1] - b[1]) * az) / L2
    if s < -0.02 or s > 1.02:
        return None
    cx, cz = b[0] + ax * s, b[1] + az * s
    d = math.hypot(p[0] - cx, p[1] - cz)
    return (min(1.0, max(0.0, s)), d) if d <= CORRIDOR_W else None


def move(p):
    """New position of a point, or None if it is not in any kept area."""
    if in_cp(p):
        return [p[0], p[1]]
    if in_box(p, PARL_BOX):
        return [round(p[0] + T_PARL[0], 2), round(p[1] + T_PARL[1], 2)]
    if in_box(p, FLY_BOX):
        return [round(p[0] + T_FLY[0], 2), round(p[1] + T_FLY[1], 2)]
    c = corridor_s(p, SANSAD_B, SANSAD_A)
    if c:
        k = 1 - c[0]
        return [round(p[0] + T_PARL[0] * k, 2), round(p[1] + T_PARL[1] * k, 2)]
    c = corridor_s(p, BARA_B, BARA_A)
    if c:
        k = 1 - c[0]
        return [round(p[0] + T_FLY[0] * k, 2), round(p[1] + T_FLY[1] * k, 2)]
    return None


def in_corridor(p):
    return bool(corridor_s(p, SANSAD_B, SANSAD_A) or corridor_s(p, BARA_B, BARA_A))


def move_line(pts, corridor_names, name):
    """Keep the runs of a polyline that are inside the kept areas; corridors only for the joining roads."""
    runs, cur = [], []
    for p in pts:
        ok = in_cp(p) or in_box(p, PARL_BOX) or in_box(p, FLY_BOX) or (name in corridor_names and in_corridor(p))
        if ok:
            cur.append(move(p))
        elif cur:
            runs.append(cur)
            cur = []
    if cur:
        runs.append(cur)
    return [r for r in runs if len(r) >= 2]


def centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def area_of(p):
    return in_cp(p) or in_box(p, PARL_BOX) or in_box(p, FLY_BOX)


RING = 130.0        # real buildings kept just outside each area (no roads there) so the edges are not empty
BAND = 110.0        # and along the joining roads


def seg_dist(px, pz, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    l2 = dx * dx + dz * dz or 1e-9
    t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / l2))
    return math.hypot(px - ax - dx * t, pz - az - dz * t)


def fill_buildings(m, out):
    """Add real buildings from just outside the areas and along the squeezed roads, moved rigidly,
    skipping any that would land on a road or on another building."""
    G = 40.0
    segs = {}
    for r in out["roads"]:
        hw = r["w"] / 2 + 2.0
        for a, b in zip(r["p"], r["p"][1:]):
            x0, x1 = sorted((a[0], b[0])); z0, z1 = sorted((a[1], b[1]))
            for ix in range(int((x0 - hw) // G), int((x1 + hw) // G) + 1):
                for iz in range(int((z0 - hw) // G), int((z1 + hw) // G) + 1):
                    segs.setdefault((ix, iz), []).append((a[0], a[1], b[0], b[1], hw))
    boxes = {}

    def bbox(p):
        xs = [q[0] for q in p]; zs = [q[1] for q in p]
        return min(xs) - 1, max(xs) + 1, min(zs) - 1, max(zs) + 1

    def add_box(bb):
        for ix in range(int(bb[0] // G), int(bb[1] // G) + 1):
            for iz in range(int(bb[2] // G), int(bb[3] // G) + 1):
                boxes.setdefault((ix, iz), []).append(bb)

    def free(p):
        bb = bbox(p)
        for ix in range(int(bb[0] // G), int(bb[1] // G) + 1):
            for iz in range(int(bb[2] // G), int(bb[3] // G) + 1):
                for o in boxes.get((ix, iz), []):
                    if bb[0] < o[1] and o[0] < bb[1] and bb[2] < o[3] and o[2] < bb[3]:
                        return False
                for (ax, az, bx, bz, hw) in segs.get((ix, iz), []):
                    pts = p + [centroid(p)] + [((p[i][0] + p[i - 1][0]) / 2, (p[i][1] + p[i - 1][1]) / 2) for i in range(len(p))]
                    if any(seg_dist(q[0], q[1], ax, az, bx, bz) < hw for q in pts):
                        return False
        return True

    for b in out["buildings"]:
        add_box(bbox(b["p"]))
    # moved shapes of the three areas, to keep fill from one area out of another
    pb = (PARL_BOX[0] + T_PARL[0], PARL_BOX[1] + T_PARL[0], PARL_BOX[2] + T_PARL[1], PARL_BOX[3] + T_PARL[1])
    fb = (FLY_BOX[0] + T_FLY[0], FLY_BOX[1] + T_FLY[0], FLY_BOX[2] + T_FLY[1], FLY_BOX[3] + T_FLY[1])
    owner = lambda q: "cp" if in_cp(q) else "parl" if in_box(q, pb) else "fly" if in_box(q, fb) else None
    grow = lambda b, d: (b[0] - d, b[1] + d, b[2] - d, b[3] + d)
    cands = []
    for b in m["buildings"]:
        c = centroid(b["p"])
        if area_of(c):
            continue
        dcp = math.hypot(c[0] - CP[0], c[1] - CP[1])
        if dcp <= CP_R + RING:
            cands.append((dcp - CP_R, b, (0.0, 0.0), "cp"))
        elif in_box(c, grow(PARL_BOX, RING)):
            cands.append((30, b, T_PARL, "parl"))
        elif in_box(c, grow(FLY_BOX, RING)):
            cands.append((30, b, T_FLY, "fly"))
        else:
            for (B, A, T) in ((SANSAD_B, SANSAD_A, T_PARL), (BARA_B, BARA_A, T_FLY)):
                ax, az = A[0] - B[0], A[1] - B[1]
                L2 = ax * ax + az * az
                s = ((c[0] - B[0]) * ax + (c[1] - B[1]) * az) / L2
                if 0 <= s <= 1 and math.hypot(c[0] - B[0] - ax * s, c[1] - B[1] - az * s) < BAND:
                    cands.append((60 + s, b, (T[0] * (1 - s), T[1] * (1 - s)), None))
                    break
    cands.sort(key=lambda t: t[0])
    added = 0
    for _, b, (sx, sz), home in cands:
        p = [[round(q[0] + sx, 2), round(q[1] + sz, 2)] for q in b["p"]]
        o = owner(centroid(p))
        if o is not None and o != home:
            continue
        if not free(p):
            continue
        add_box(bbox(p))
        out["buildings"].append({**b, "p": p})
        added += 1
    print("fill buildings", added)


def main(map_in, est_in, map_out, est_out):
    m = json.load(open(map_in, encoding="utf-8"))
    joining = {"Sansad Marg", "Barakhamba Road", ""}   # unnamed bits (roundabouts) along the corridors too
    roads = []
    for r in m["roads"]:
        # joining roads by name, plus anything lying wholly inside a corridor band (roundabouts on the way)
        whole = all(in_corridor(q) or area_of(q) for q in r["p"])
        for run in move_line(r["p"], joining if not whole else {r["n"]}, r["n"]):
            nr = dict(r)
            nr["p"] = run
            roads.append(nr)
    out = {
        "credit": m["credit"], "origin": m["origin"], "compact": True,
        "areas": {"cp": {"x": CP[0], "z": CP[1], "r": CP_R},
                  "parliament": {"dx": round(T_PARL[0], 2), "dz": round(T_PARL[1], 2)},
                  "flyover": {"dx": round(T_FLY[0], 2), "dz": round(T_FLY[1], 2)}},
        "roads": roads,
        "buildings": [], "water": [], "parks": [], "metro": [],
    }
    for b in m["buildings"]:
        c = centroid(b["p"])
        if area_of(c):
            mv = [move(p) or move(c) for p in b["p"]]
            d = move(c)
            # move every vertex by the centroid's shift so a footprint never gets sheared at an area edge
            sx, sz = d[0] - c[0], d[1] - c[1]
            out["buildings"].append({**b, "p": [[round(p[0] + sx, 2), round(p[1] + sz, 2)] for p in b["p"]]})
            del mv
    fill_buildings(m, out)
    for key in ("water", "parks"):
        for poly in m.get(key, []):
            c = centroid(poly)
            if area_of(c):
                d = move(c)
                sx, sz = d[0] - c[0], d[1] - c[1]
                out[key].append([[round(p[0] + sx, 2), round(p[1] + sz, 2)] for p in poly])
    for ml in m.get("metro", []):
        for run in move_line(ml["p"], set(), "metro"):
            out["metro"].append({**ml, "p": run})

    # the Parliament estate moves as one piece
    e = json.load(open(est_in, encoding="utf-8"))
    sx, sz = T_PARL
    mv = lambda p: [round(p[0] + sx, 2), round(p[1] + sz, 2)]
    e["fence"] = [mv(p) for p in e["fence"]]
    for b in e["buildings"]:
        b["outer"] = [mv(p) for p in b["outer"]]
        b["inner"] = [[mv(p) for p in r] for r in b["inner"]]
    for k in ("green", "fountains", "water"):
        e[k] = [[mv(p) for p in r] for r in e[k]]
    for p in e["paths"]:
        p["p"] = [mv(q) for q in p["p"]]
    e["trees"] = [mv(t) for t in e["trees"]]
    for g in e["gates"] + e["statues"]:
        g["x"], g["z"] = round(g["x"] + sx, 2), round(g["z"] + sz, 2)
    e["shift"] = [round(sx, 2), round(sz, 2)]

    json.dump(out, open(map_out, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    json.dump(e, open(est_out, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print("parliament shift", [round(v) for v in T_PARL], "flyover shift", [round(v) for v in T_FLY])
    print({k: len(v) for k, v in out.items() if isinstance(v, list)})


if __name__ == "__main__":
    main(*sys.argv[1:5])
