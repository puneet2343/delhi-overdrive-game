"""Convert OpenStreetMap Overpass JSON into the compact game map (public/map.json).

Data (c) OpenStreetMap contributors, ODbL. Run: python -I tools/build_map.py data/osm_raw.json public/map.json
Coordinates: metres, origin = India Gate, +x = east, +z = south (three.js style).
"""
import json
import math
import sys

LAT0, LON0 = 28.612912, 77.229510  # India Gate
KX = math.cos(math.radians(LAT0)) * 111320.0
KZ = 110540.0

ROAD_WIDTH = {  # metres, full carriageway per OSM way
    "motorway": 16, "trunk": 14, "primary": 13, "secondary": 12, "tertiary": 9,
    "unclassified": 7, "residential": 6.5, "pedestrian": 6,
    "motorway_link": 7, "trunk_link": 7, "primary_link": 7, "secondary_link": 7, "tertiary_link": 6.5,
}
DRIVE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
         "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def xy(p):
    return [round((p["lon"] - LON0) * KX, 1), round(-(p["lat"] - LAT0) * KZ, 1)]


def layer(t, default=1):
    try:
        return max(0, min(3, int(float(t.get("layer", default)))))
    except ValueError:
        return default


def main(src, dst):
    data = json.load(open(src, encoding="utf-8"))
    roads, buildings, water, parks, metro = [], [], [], [], []
    for e in data["elements"]:
        t = e.get("tags", {})
        geom = e.get("geometry")
        if not geom or len(geom) < 2:
            continue
        pts = [xy(p) for p in geom]
        hw = t.get("highway")
        if hw:
            if hw not in ROAD_WIDTH or t.get("tunnel") in ("yes", "building_passage") or t.get("layer", "0").startswith("-"):
                continue
            w = ROAD_WIDTH[hw]
            lanes = t.get("lanes")
            if lanes and lanes.isdigit():
                w = max(w * 0.6, min(int(lanes) * 3.4, 20))
            roads.append({
                "p": pts, "w": round(w, 1), "k": hw, "n": t.get("name", ""),
                "o": 1 if t.get("oneway") == "yes" or t.get("junction") == "roundabout" else 0,
                "b": 1 if t.get("bridge") in ("yes", "viaduct") else 0,
                "l": layer(t),
                "d": 1 if hw in DRIVE else 0,
            })
        elif "building" in t:
            if len(pts) < 4:
                continue
            levels = t.get("building:levels", "")
            h = t.get("height", "")
            try:
                height = float(h.split()[0]) if h else (float(levels) * 3.4 if levels else 0)
            except ValueError:
                height = 0
            buildings.append({"p": pts[:-1] if pts[0] == pts[-1] else pts, "h": round(height, 1), "n": t.get("name", "")})
        elif t.get("railway") in ("subway", "light_rail") and (t.get("bridge") in ("yes", "viaduct") or layer(t, 0) > 0):
            metro.append({"p": pts, "l": max(1, layer(t)), "n": t.get("name", "")})
        elif "railway" in t:
            continue
        elif t.get("natural") == "water":
            water.append(pts)
        elif t.get("leisure") == "park" or t.get("landuse") in ("grass", "recreation_ground"):
            parks.append(pts)
    out = {"credit": "© OpenStreetMap contributors (ODbL)", "origin": [LAT0, LON0],
           "roads": roads, "buildings": buildings, "water": water, "parks": parks, "metro": metro}
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(out, fh, separators=(",", ":"), ensure_ascii=False)
    print(f"metro {len(metro)} bridges {sum(r['b'] for r in roads)} roads {len(roads)} buildings {len(buildings)} water {len(water)} parks {len(parks)}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
