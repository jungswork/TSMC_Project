"""Turn the Overpass JSON into a compact structure for embedding in the page.

Coordinates: local metres, x east / y north, origin at (LAT0, LON0); stored as integers in decimetres.
Usage: osm_compact.py <area.json> <out.json>
"""
import json
import math
import sys

LAT0, LON0 = 22.7105, 120.3155
MX = 111320 * math.cos(math.radians(LAT0))
MY = 110574

src, dst = sys.argv[1], sys.argv[2]
with open(src, encoding="utf-8") as fh:
    data = json.load(fh)
els = data["elements"]


def xy(pt):
    return ((pt["lon"] - LON0) * MX, (pt["lat"] - LAT0) * MY)


def q(pts):
    """Flatten to integer decimetres."""
    out = []
    for x, y in pts:
        out.append(round(x * 10))
        out.append(round(y * 10))
    return out


def area(pts):
    s = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def simplify(pts, tol):
    """Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-9
        best, idx = 0.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs((px - ax) * dy - (py - ay) * dx) / norm
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(pts, tol):
    """Douglas-Peucker needs distinct end points, so split the ring at the vertex farthest from the first one."""
    if len(pts) < 5:
        return pts
    k = max(range(len(pts)), key=lambda i: math.dist(pts[0], pts[i]))
    first = simplify(pts[: k + 1], tol)
    second = simplify(pts[k:] + [pts[0]], tol)
    return first[:-1] + second[:-1]


def ring_of(geom, tol=0.0):
    pts = [xy(p) for p in geom]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if tol:
        pts = simplify_ring(pts, tol)
    return pts


def rings_from_relation(rel):
    """Chain the outer member ways into closed rings."""
    segs = []
    for m in rel.get("members", []):
        if m.get("type") == "way" and m.get("role", "outer") != "inner" and m.get("geometry"):
            segs.append([xy(p) for p in m["geometry"]])
    rings = []
    while segs:
        cur = segs.pop(0)
        changed = True
        while changed and cur[0] != cur[-1]:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]:
                    cur += s[1:]
                elif s[-1] == cur[-1]:
                    cur += s[-2::-1]
                elif s[-1] == cur[0]:
                    cur = s[:-1] + cur
                elif s[0] == cur[0]:
                    cur = s[:0:-1] + cur
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if len(cur) >= 4 and cur[0] == cur[-1]:
            rings.append(cur[:-1])
    return rings


ROAD_CLASS = {
    "motorway": "mw", "motorway_link": "mw", "trunk": "pr", "trunk_link": "pr",
    "primary": "pr", "primary_link": "pr", "secondary": "se", "secondary_link": "se",
    "tertiary": "te", "tertiary_link": "te", "unclassified": "te",
    "residential": "re", "living_street": "re",
}
LAND_CLASS = {
    "residential": "res", "industrial": "ind", "commercial": "ind", "retail": "ind",
    "park": "green", "garden": "green", "grass": "green", "recreation_ground": "green",
    "golf_course": "green", "meadow": "green", "farmland": "farm", "forest": "wood", "wood": "wood",
    "scrub": "wood", "grassland": "green", "military": "mil", "construction": "con", "brownfield": "con",
    "stadium": "sport", "sports_centre": "sport", "pitch": "pitch", "basin": "water", "reservoir": "water",
}

# Surroundings show public facilities only: schools, hospitals, government, emergency services, transport, utilities, sports.
PUBLIC_BUILDING = {
    "school", "university", "college", "kindergarten", "hospital", "public", "civic", "government", "train_station",
    "transportation", "stadium", "grandstand", "fire_station", "depot", "service",
}
PUBLIC_AMENITY = {
    "school", "university", "college", "kindergarten", "library", "hospital", "police", "fire_station", "townhall",
    "bus_station", "post_office", "community_centre", "courthouse",
}


def is_public(t):
    return (
        t.get("building") in PUBLIC_BUILDING or t.get("amenity") in PUBLIC_AMENITY
        or t.get("office") == "government" or t.get("leisure") in ("stadium", "sports_hall", "sports_centre")
        or t.get("man_made") == "pumping_station" or t.get("power") == "substation" or t.get("tourism") == "museum"
        or "活動中心" in t.get("name", "")
    )


out = {
    "origin": [LAT0, LON0], "osmBase": data.get("osm3s", {}).get("timestamp_osm_base"),
    "fabs": {}, "cups": {}, "offices": [], "buildings": [], "roads": {k: [] for k in ("mw", "pr", "se", "te", "re")},
    "rail": [], "hsr": [], "subway": [], "water": [], "streams": [],
    "land": {k: [] for k in ("res", "ind", "green", "farm", "wood", "mil", "con", "sport", "pitch")},
    "peaks": [], "stations": [],
}
stats = {"bld_default_h": 0, "skipped": 0}

for e in els:
    t = e.get("tags", {})
    if e["type"] == "node":
        x, y = xy(e)
        if t.get("natural") == "peak":
            out["peaks"].append([t.get("name", ""), round(x), round(y), float(t.get("ele", 0) or 0)])
        elif t.get("railway") == "station":
            out["stations"].append([t.get("name", ""), round(x), round(y), t.get("station", "train")])
        continue

    if e["type"] == "relation":
        cls = LAND_CLASS.get(t.get("natural") or t.get("landuse") or t.get("leisure") or "")
        for ring in rings_from_relation(e):
            ring = simplify_ring(ring, 2.0)
            if len(ring) < 3:
                continue
            if t.get("natural") == "water":
                out["water"].append(q(ring))
            elif cls and cls != "water":
                out["land"][cls].append(q(ring))
        continue

    geom = e.get("geometry")
    if not geom:
        continue
    closed = len(geom) > 3 and geom[0] == geom[-1]

    if "building" in t:
        if not closed:
            continue
        pts = ring_of(geom)
        name = t.get("name", "")
        if name.startswith("TSMC Fab22"):
            out["fabs"][name.split()[-1]] = q(pts)
            continue
        if name.startswith("Fab22") and name.endswith("CUP"):      # central utility plant of each phase
            out["cups"][name.split()[1]] = q(pts)
            continue
        if name == "Fab22 Office":
            out["offices"].append(q(pts))
            continue
        if not is_public(t):
            stats["skipped"] += 1
            continue
        pts = simplify_ring(pts, 0.4)
        a = area(pts)
        if a < 12:
            continue
        h = None
        try:
            if "height" in t:
                h = float(str(t["height"]).replace("m", "").strip())
            elif "building:levels" in t:
                h = float(t["building:levels"]) * 3.3 + 1
        except ValueError:
            h = None
        if h is None:
            stats["bld_default_h"] += 1
            h = (14 if a > 3000 else 11 if a > 800 else 8) + (e["id"] % 3)
        kind = 2 if t.get("building") == "stadium" else 1 if t.get("building") in ("depot", "train_station", "transportation", "service") else 0
        out["buildings"].append([round(h * 10), kind] + q(pts))
        continue

    if "highway" in t:
        cls = ROAD_CLASS.get(t["highway"])
        if not cls:
            continue
        pts = simplify([xy(p) for p in geom], 1.0)
        out["roads"][cls].append(q(pts))
        continue

    if "railway" in t:
        pts = simplify([xy(p) for p in geom], 1.0)
        if t["railway"] == "subway":
            elevated = 1 if (t.get("bridge") in ("yes", "viaduct") or t.get("layer", "0") not in ("0", "-1", "-2")) else 0
            underground = 1 if (t.get("tunnel") == "yes" or t.get("layer", "0").startswith("-")) else 0
            out["subway"].append([elevated - underground] + q(pts))
        elif t.get("highspeed") == "yes":                             # high speed rail: flag 1 = viaduct
            out["hsr"].append([1 if t.get("bridge") else 0] + q(pts))
        elif t["railway"] == "rail" and t.get("service") not in ("yard", "siding", "spur", "crossover"):
            out["rail"].append(q(pts))
        continue

    if "waterway" in t:
        w = {"river": 22, "stream": 7, "canal": 9, "drain": 4}.get(t["waterway"], 5)
        out["streams"].append([w * 10] + q(simplify([xy(p) for p in geom], 1.5)))
        continue

    key = t.get("natural") or t.get("landuse") or t.get("leisure")
    if closed and key:
        pts = ring_of(geom, 1.5)
        if len(pts) < 3:
            continue
        if t.get("natural") == "water" or LAND_CLASS.get(key) == "water":
            out["water"].append(q(pts))
        else:
            cls = LAND_CLASS.get(key)
            if cls:
                out["land"][cls].append(q(pts))

with open(dst, "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))

import os
print("written", dst, os.path.getsize(dst), "bytes")
print("buildings", len(out["buildings"]), "(default height:", stats["bld_default_h"], ")")
print("roads", {k: len(v) for k, v in out["roads"].items()})
print("rail", len(out["rail"]), "hsr", [s[0] for s in out["hsr"]], "subway", len(out["subway"]), [s[0] for s in out["subway"]])
print("water", len(out["water"]), "streams", len(out["streams"]))
print("land", {k: len(v) for k, v in out["land"].items()})
print("fabs", list(out["fabs"].keys()))
print("peaks", out["peaks"])
print("stations", out["stations"])
print("cups", list(out["cups"]), "offices", len(out["offices"]), "non-public buildings skipped", stats["skipped"])
