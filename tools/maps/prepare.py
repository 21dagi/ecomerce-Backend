"""Makes the two map files the store uses, from an OpenStreetMap extract:

  places.tsv.gz    named places in Ethiopia (`pnpm places:load` reads it)
  roads.osm.pbf    car roads around Addis Ababa (the `osrm` container reads it)

  python prepare.py ethiopia-latest.osm.pbf ../../data/maps

See README.md. Map data (c) OpenStreetMap contributors, ODbL.
"""

import collections
import csv
import gzip
import io
import math
import re
import sys
import unicodedata
from pathlib import Path

import osmium
from osmium.osm import NODE, WAY

ADDIS = (9.0054, 38.7672)
# Beyond this, only towns and villages: nobody delivers to a shop 300 km away.
DETAIL_KM = 100
# Roads reach further than any place they are needed for.
ROADS = {"lat": (7.65, 10.35), "lng": (37.4, 40.15)}
# The same name this close together is one place, drawn many times.
SAME_PLACE_KM = 0.9

CAR_ROADS = {
    "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
    "secondary", "secondary_link", "tertiary", "tertiary_link", "residential",
    "living_street", "unclassified", "service", "road",
}
ROAD_TAGS = {
    "highway", "oneway", "junction", "maxspeed", "access", "vehicle", "motor_vehicle",
    "motorcar", "barrier", "surface", "tracktype", "smoothness", "service", "bridge", "tunnel",
}

SETTLEMENTS = {"city": 100, "town": 80, "village": 55}
AREAS = {"suburb": 90, "quarter": 80, "neighbourhood": 80, "square": 60, "locality": 45, "hamlet": 35, "isolated_dwelling": 20}
AMENITIES = {
    "university": ("education", 72), "college": ("education", 45), "school": ("education", 38), "kindergarten": ("education", 25),
    "library": ("education", 30), "hospital": ("health", 65), "clinic": ("health", 35), "doctors": ("health", 25),
    "dentist": ("health", 20), "pharmacy": ("health", 18), "place_of_worship": ("worship", 45), "marketplace": ("shop", 65),
    "bus_station": ("transport", 58), "taxi": ("transport", 42), "bank": ("office", 18), "police": ("office", 35),
    "courthouse": ("office", 38), "post_office": ("office", 32), "townhall": ("office", 45), "embassy": ("office", 48),
    "community_centre": ("office", 28), "restaurant": ("food", 25), "cafe": ("food", 25), "fast_food": ("food", 20),
    "bar": ("food", 18), "pub": ("food", 18), "nightclub": ("food", 18), "cinema": ("building", 38), "theatre": ("building", 42),
    "fuel": ("transport", 25), "internet_cafe": ("shop", 10),
}
IGNORED = {"natural", "waterway", "power", "pipeline", "route"}
JUNK = re.compile(
    r"^(track recording.*|(bus|taxi|minibus) ?(stop|station|stand)?|parking|car park|toilets?|gate|house|home|my home|"
    r"building|shop|school|church|mosque|hotel|bank|cafe|restaurant|office|compound|test|unnamed|unknown|yes|no|\W*\d*\W*)$",
    re.I,
)
# "Mexico to Mekanisa" is where a minibus goes, not a place.
ROUTE = re.compile(r"\bto\b", re.I)
ETHIOPIC = re.compile(r"[\u1200-\u139f\u2d80-\u2ddf\uab00-\uab2f]")


def km(a, b):
    p = math.pi / 180
    h = 0.5 - math.cos((b[0] - a[0]) * p) / 2 + math.cos(a[0] * p) * math.cos(b[0] * p) * (1 - math.cos((b[1] - a[1]) * p)) / 2
    return 12742 * math.asin(math.sqrt(h))


def clean(text):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text or "")).strip(" ,;-|/")


def key(name):
    return re.sub(r"[\W_]+", "", name.lower())


def by_script(name):
    """'Mexico' and its Amharic form are often in one tag. Returns (latin, ethiopic)."""
    name = clean(name)
    if not ETHIOPIC.search(name):
        return name, ""
    words = re.split(r"[\s/|()\-]+", name)
    ethiopic = " ".join(w for w in words if ETHIOPIC.search(w))
    latin = " ".join(w for w in words if re.search(r"[A-Za-z]", w) and not ETHIOPIC.search(w))
    return clean(latin), clean(ethiopic)


def classify(tags):
    """Returns (kind, importance), or None for what nobody delivers to."""
    place = tags.get("place")
    if place in SETTLEMENTS:
        return "town", SETTLEMENTS[place]
    if place in AREAS:
        return "area", AREAS[place]
    if tags.get("boundary") == "administrative":
        return ("area", 85) if tags.get("admin_level", "") in ("6", "7", "8", "9", "10") else None
    if "railway" in tags:
        return ("transport", 50) if tags["railway"] in ("station", "halt", "tram_stop") else None
    if tags.get("amenity") in AMENITIES:
        return AMENITIES[tags["amenity"]]
    if "public_transport" in tags or tags.get("highway") == "bus_stop":
        return "transport", 48
    if "highway" in tags:
        return ("transport", 50) if tags.get("junction") in ("roundabout", "circular") else None
    if tags.get("shop") == "mall":
        return "shop", 48
    if "tourism" in tags:
        lodging = tags["tourism"] in ("hotel", "guest_house", "hostel", "motel", "apartment")
        return ("hotel", 38) if lodging else ("other", 35)
    if "aeroway" in tags:
        return "transport", 60
    if tags.get("landuse") in ("residential", "commercial", "industrial", "retail"):
        return "area", 45
    if "leisure" in tags:
        return "park", 35
    if "office" in tags:
        return ("office", 48) if tags["office"] == "diplomatic" else ("office", 22)
    if "shop" in tags or "craft" in tags:
        return "shop", 15
    if "building" in tags:
        return "building", 35
    if "healthcare" in tags:
        return "health", 25
    if "historic" in tags or "amenity" in tags:
        return "other", 25
    if any(tag in tags for tag in IGNORED):
        return None
    return "other", 15


def middle(area):
    ring = next(iter(area.outer_rings()), None)
    if ring is None:
        return None
    points = [(n.lat, n.lon) for n in ring]
    return sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)


def read_places(source):
    found = []
    names = osmium.filter.KeyFilter("name", "name:en", "name:am")
    for item in osmium.FileProcessor(source).with_areas().with_filter(names):
        tags = dict(item.tags)
        if item.is_node():
            at, ref = (item.location.lat, item.location.lon), f"n{item.id}"
        elif item.is_area():
            at, ref = middle(item), f"{'w' if item.from_way() else 'r'}{item.orig_id()}"
        else:
            continue
        kind = classify(tags)
        if at is None or kind is None:
            continue
        far = km(ADDIS, at) > DETAIL_KM
        if far and tags.get("place") not in SETTLEMENTS:
            continue
        latin, ethiopic = by_script(tags.get("name", ""))
        latin = by_script(tags.get("name:en", ""))[0] or latin
        ethiopic = by_script(tags.get("name:am", ""))[1] or ethiopic
        name = (latin or ethiopic)[:120]
        if len(key(name)) < 2 or len(name) > 80 or JUNK.match(name):
            continue
        if kind[0] in ("transport", "other") and ROUTE.search(name):
            continue
        others = set()
        for tag in ("name", "alt_name", "alt_name:en", "alt_name:am", "old_name", "short_name", "official_name", "loc_name"):
            for part in re.split(r"[;|]", tags.get(tag, "")):
                others.update(p[:120] for p in by_script(part) if len(p) > 1)
        found.append({"ref": ref, "name": name, "am": ethiopic[:120], "others": others, "kind": kind[0], "weight": kind[1], "at": at})
    return found


def merge(found):
    groups = collections.defaultdict(list)
    for place in found:
        groups[key(place["name"])].append(place)
    merged = []
    for same in groups.values():
        same.sort(key=lambda p: (-p["weight"], p["ref"]))
        clusters = []
        for place in same:
            home = next((c for c in clusters if km(c[0]["at"], place["at"]) < SAME_PLACE_KM), None)
            if home:
                home.append(place)
            else:
                clusters.append([place])
        for cluster in clusters:
            main = cluster[0]
            main["am"] = main["am"] or next((p["am"] for p in cluster if p["am"]), "")
            for other in cluster[1:]:
                main["others"] |= other["others"]
            # Drawn by many people: a place everybody knows.
            main["weight"] = min(100, main["weight"] + round(8 * math.log2(len(cluster))))
            merged.append(main)
    return merged


def add_areas(places):
    """Says which part of town a place is in, so equal names can be told apart."""
    centres = [
        p for p in places
        if ((p["kind"] == "area" and p["weight"] >= 80) or p["kind"] == "town") and not re.search(r"stream|river", p["name"], re.I)
    ]
    cells = collections.defaultdict(list)
    for centre in centres:
        cells[(round(centre["at"][0] * 10), round(centre["at"][1] * 10))].append(centre)
    for place in places:
        y, x = round(place["at"][0] * 10), round(place["at"][1] * 10)
        near = [
            (km(place["at"], c["at"]), c)
            for dy in (-1, 0, 1) for dx in (-1, 0, 1) for c in cells[(y + dy, x + dx)]
            if key(c["name"]) != key(place["name"])
        ]
        near = [(d, c) for d, c in near if d < (4 if c["kind"] == "area" else 10)]
        # A well-known name a bit farther away says more than an unknown one.
        place["area"] = min(near, key=lambda n: (n[1]["kind"] == "town", n[0] - n[1]["weight"] / 15))[1]["name"] if near else ""


def write_places(places, target):
    text = io.StringIO()
    out = csv.writer(text, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_NONE, escapechar=None, quotechar=None)
    out.writerow(["key", "name", "name_am", "aliases", "kind", "area", "lat", "lng", "importance"])
    for p in sorted(places, key=lambda p: p["ref"]):
        others = sorted(o.replace("|", " ") for o in p["others"] if o not in (p["name"], p["am"]))
        out.writerow([p["ref"], p["name"], p["am"], "|".join(others[:12]), p["kind"], p["area"], f"{p['at'][0]:.5f}", f"{p['at'][1]:.5f}", p["weight"]])
    # No date inside, so the same map makes the same file.
    with open(target, "wb") as file, gzip.GzipFile(fileobj=file, mode="wb", mtime=0, filename="") as zipped:
        zipped.write(text.getvalue().encode("utf-8"))


def write_roads(source, target):
    lat, lng = ROADS["lat"], ROADS["lng"]
    highways = osmium.filter.KeyFilter("highway")
    ways, ends = [], osmium.IdTracker()
    for way in osmium.FileProcessor(source, WAY).with_filter(highways):
        if way.tags["highway"] in CAR_ROADS:
            first, last = way.nodes[0].ref, way.nodes[-1].ref
            ways.append((way.id, first, last))
            ends.add_node(first)
            ends.add_node(last)
    inside = {
        node.id
        for node in osmium.FileProcessor(source, NODE).with_filter(ends.id_filter())
        if lat[0] < node.location.lat < lat[1] and lng[0] < node.location.lon < lng[1]
    }
    wanted = {way for way, first, last in ways if first in inside or last in inside}
    keep = osmium.IdTracker()
    for way in osmium.FileProcessor(source, WAY).with_filter(highways):
        if way.id in wanted:
            keep.add_way(way.id)
            keep.add_references(way)
    with osmium.SimpleWriter(str(target), overwrite=True) as out:
        for item in osmium.FileProcessor(source, NODE | WAY).with_filter(keep.id_filter()):
            # Written new, without who drew it and when.
            tags = {t.k: t.v for t in item.tags if t.k in ROAD_TAGS}
            if item.is_node():
                out.add_node(osmium.osm.mutable.Node(id=item.id, location=item.location, tags=tags))
            else:
                out.add_way(osmium.osm.mutable.Way(id=item.id, nodes=[n.ref for n in item.nodes], tags=tags))
    return len(wanted)


def main():
    source, folder = sys.argv[1], Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    only = sys.argv[3] if len(sys.argv) > 3 else ""
    if only != "roads":
        found = read_places(source)
        places = merge(found)
        add_areas(places)
        write_places(places, folder / "places.tsv.gz")
        print(f"places: {len(found)} named, {len(places)} after merging", flush=True)
    if only != "places":
        print(f"roads: {write_roads(source, folder / 'roads.osm.pbf')}", flush=True)


if __name__ == "__main__":
    main()
