"""Extract the Parliament estate (fence, buildings, gardens, paths, trees, gates) from OpenStreetMap data.

Usage:  python tools/build_estate.py data/osm3/focus_raw.json public/estate.json
Data (c) OpenStreetMap contributors, ODbL. Same projection as build_map.py (metres from India Gate).
"""
import json
import math
import sys

LAT0, LON0 = 28.612912, 77.229510  # India Gate
KX = math.cos(math.radians(LAT0)) * 111320.0
KZ = 110540.0
FENCE_WAY = 80921407  # "Parliament Complex" fence


def P(g):
    return [round((g["lon"] - LON0) * KX, 2), round(-(g["lat"] - LAT0) * KZ, 2)]


def inside(x, z, poly):
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            c = not c
        j = i
    return c


def ring_close(r):
    if len(r) > 2 and r[0] == r[-1]:
        r = r[:-1]
    return r


def join_rings(ways):
    """Join member ways (lists of points) into closed rings."""
    ways = [w[:] for w in ways if len(w) >= 2]
    rings = []
    while ways:
        cur = ways.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == cur[-1]:
                    cur += w[1:]
                elif w[-1] == cur[-1]:
                    cur += w[::-1][1:]
                elif w[-1] == cur[0]:
                    cur = w[:-1] + cur
                elif w[0] == cur[0]:
                    cur = w[::-1][:-1] + cur
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        rings.append(ring_close(cur))
    return rings


def main(src, dst):
    d = json.load(open(src, encoding="utf-8"))
    E = d["elements"]
    fence = None
    for e in E:
        if e["type"] == "way" and e["id"] == FENCE_WAY:
            fence = ring_close([P(g) for g in e["geometry"]])
    assert fence, "fence not found"
    margin = lambda x, z: inside(x, z, fence)

    out = {"credit": "(c) OpenStreetMap contributors", "fence": fence, "buildings": [], "green": [], "fountains": [],
           "water": [], "paths": [], "trees": [], "gates": [], "statues": []}

    def keep(pts):
        cx = sum(p[0] for p in pts) / len(pts)
        cz = sum(p[1] for p in pts) / len(pts)
        return margin(cx, cz)

    for e in E:
        t = e.get("tags", {})
        if e["type"] == "node":
            x, z = P(e)
            if not margin(x, z):
                continue
            if t.get("natural") == "tree":
                out["trees"].append([x, z])
            elif "entrance" in t or t.get("barrier") == "gate":
                out["gates"].append({"x": x, "z": z, "name": t.get("name") or t.get("ref") or ""})
            elif t.get("memorial") == "statue" or t.get("historic") == "memorial":
                out["statues"].append({"x": x, "z": z, "name": t.get("name:en") or t.get("name", ""), "h": float(t.get("height", 4) or 4)})
            continue
        if e["type"] == "way":
            pts = [P(g) for g in e.get("geometry", [])]
            if len(pts) < 2:
                continue
            closed = pts[0] == pts[-1]
            if "highway" in t and t.get("area") != "yes":
                if any(margin(*p) for p in pts):
                    out["paths"].append({"p": pts, "k": t["highway"], "n": t.get("name", "")})
                continue
            if not closed or not keep(pts):
                continue
            ring = ring_close(pts)
            rec = {"id": e["id"], "outer": ring, "inner": []}
            if "building" in t or "height" in t or "building:levels" in t:
                rec.update(n=t.get("name", ""), h=float(t.get("height", 0) or 0), lv=int(float(t.get("building:levels", 0) or 0)))
                out["buildings"].append(rec)
            elif t.get("amenity") == "fountain":
                out["fountains"].append(ring)
            elif t.get("natural") == "water":
                out["water"].append(ring)
            elif t.get("leisure") in ("garden", "park") or t.get("landuse") == "grass":
                out["green"].append(ring)
        elif e["type"] == "relation" and t.get("type") == "multipolygon":
            outers = join_rings([[P(g) for g in m["geometry"]] for m in e["members"] if m.get("role") == "outer" and m.get("geometry")])
            inners = join_rings([[P(g) for g in m["geometry"]] for m in e["members"] if m.get("role") == "inner" and m.get("geometry")])
            for ring in outers:
                if not keep(ring):
                    continue
                inn = [r for r in inners if inside(r[0][0], r[0][1], ring)]
                if "building" in t:
                    out["buildings"].append({"id": e["id"], "outer": ring, "inner": inn, "n": t.get("name", ""),
                                             "h": float(t.get("height", 0) or 0), "lv": int(float(t.get("building:levels", 0) or 0))})
                elif t.get("leisure") in ("garden", "park") or t.get("landuse") == "grass":
                    out["green"].append(ring)

    json.dump(out, open(dst, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print({k: len(v) for k, v in out.items() if isinstance(v, list)})


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
