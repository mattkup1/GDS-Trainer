"""Route geography for flight generation: distance, local time zones (with DST),
which carriers plausibly serve a city pair, aircraft by range, and sensible
connection hubs. Everything here is pure and deterministic, driven by the shared
spec/geo.json + spec/airlines.json (see spec/README.md) - the browser edition has a
parallel implementation in web/script.js that must stay behaviorally identical.

Why this exists: flights used to be generated from nothing but a seeded RNG, so a
DFW-LAX search could show Qatar Airways on a 32N with a 1h elapsed time and a
connection through a regional airstrip in Nepal. Real GDS displays are route-aware;
an agent spots the difference instantly. Every function below is a *post-mapping* of
values the generator already draws from its RNG (a drawn 0..1 value selects an item
from a route-appropriate list instead of from a global one), so the RNG stream - and
therefore seat counts, departure times and flight numbers for a given route+date -
is untouched by any of this.
"""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path

from .airports import airport_country
from .data import AIRLINE_INFO, AIRLINES

_SPEC_DIR = Path(__file__).resolve().parents[2] / "spec"
GEO = json.loads((_SPEC_DIR / "geo.json").read_text(encoding="utf-8"))
_COORDS = GEO["airports"]  # code -> [lat, lon, stdUtcOffsetHours, dstFamily]

# Territories that fly under a US carrier's domestic network.
_US_GROUP = {"United States", "Puerto Rico", "Virgin Islands", "Guam", "American Samoa", "Northern Mariana Islands"}


def has_geo(code: str) -> bool:
    return code in _COORDS


def distance_miles(a: str, b: str) -> float | None:
    """Great-circle distance in statute miles, or None if either airport isn't in spec/geo.json."""
    pa, pb = _COORDS.get(a), _COORDS.get(b)
    if not pa or not pb:
        return None
    la1, lo1, la2, lo2 = map(math.radians, (pa[0], pa[1], pb[0], pb[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 3958.8 * 2 * math.asin(math.sqrt(h))


# ---- time zones ----------------------------------------------------------------------

def _nth_sunday(year: int, month: int, n: int) -> date:
    """n-th Sunday of a month; n == -1 means the last one."""
    if n > 0:
        d = date(year, month, 1)
        d += timedelta(days=(6 - d.weekday()) % 7)
        return d + timedelta(weeks=n - 1)
    nxt = date(year + (month == 12), month % 12 + 1, 1)
    d = nxt - timedelta(days=1)
    return d - timedelta(days=(d.weekday() - 6) % 7)


def _dst_active(family: str, d: date) -> bool:
    y = d.year
    if family == "U":
        return _nth_sunday(y, 3, 2) <= d < _nth_sunday(y, 11, 1)
    if family == "E":
        return _nth_sunday(y, 3, -1) <= d < _nth_sunday(y, 10, -1)
    if family == "A":  # south-east Australia: summer time spans the new year
        return d >= _nth_sunday(y, 10, 1) or d < _nth_sunday(y, 4, 1)
    if family == "Z":  # New Zealand
        return d >= _nth_sunday(y, 9, -1) or d < _nth_sunday(y, 4, 1)
    return False


def utc_offset_minutes(code: str, d: date) -> int | None:
    p = _COORDS.get(code)
    if not p:
        return None
    return round(p[2] * 60) + (60 if p[3] and _dst_active(p[3], d) else 0)


def tz_shift_minutes(orig: str, dest: str, d: date | None) -> int:
    """Local-clock difference (dest minus orig) on date d; 0 when either zone is unknown."""
    if d is None:
        return 0
    a, b = utc_offset_minutes(orig, d), utc_offset_minutes(dest, d)
    return 0 if a is None or b is None else b - a


# ---- elapsed time / equipment ----------------------------------------------------------

def elapsed_minutes(dist: float, u: float) -> int:
    """Gate-to-gate minutes for a given great-circle distance. Longer sectors cruise
    faster on average (less of the trip is climb/descent), and `u` (the RNG value the
    generator already drew for duration) adds +/- a few percent of schedule variety."""
    bt = GEO["blockTime"]
    speed = bt["baseSpeedMph"] + bt["speedGainPerMile"] * min(dist, bt["speedGainCapMiles"])
    base = bt["baseMinutes"] + dist / speed * 60
    return max(bt["minMinutes"], round(base * (1 - bt["jitter"] / 2 + bt["jitter"] * u)))


def equipment_for(dist: float, u: float) -> str:
    for tier in GEO["equipmentByDistance"]:
        if dist <= tier["maxMiles"]:
            eq = tier["equipment"]
            return eq[int(u * len(eq))]
    eq = GEO["equipmentByDistance"][-1]["equipment"]
    return eq[int(u * len(eq))]


# ---- carriers ---------------------------------------------------------------------------

def _carrier_country(country: str | None) -> str | None:
    return "United States" if country in _US_GROUP else country


_country_rep: dict[str, str] = {}
for _code in _COORDS:
    _c = _carrier_country(airport_country(_code))
    if _c and _c not in _country_rep:
        _country_rep[_c] = _code

_carrier_cache: dict[tuple[str, str], list[str]] = {}


def carriers_for_route(orig: str, dest: str) -> list[str]:
    """Carriers that plausibly operate orig-dest: home country matches either end, long-haul
    sectors need a long-haul-capable airline, and niche carriers (Hawaiian) must touch their
    region. A thin pool (a single flag carrier on a short international hop, say) is widened
    with airlines whose home country sits within reach of either end."""
    key = (orig, dest)
    if key in _carrier_cache:
        return _carrier_cache[key]
    ends = {_carrier_country(airport_country(orig)), _carrier_country(airport_country(dest))}
    dist = distance_miles(orig, dest)
    is_long = dist is not None and dist >= GEO["longHaulMiles"]

    def eligible(code: str) -> bool:
        info = AIRLINE_INFO[code]
        if is_long and not info.get("longHaul"):
            return False
        if info.get("domesticOnly") and not (
            _carrier_country(airport_country(orig)) == _carrier_country(airport_country(dest)) == info.get("country")
        ):
            return False
        touch = info.get("mustTouch")
        return not touch or orig in touch or dest in touch

    pool = [a for a in AIRLINES if AIRLINE_INFO[a].get("country") in ends and eligible(a)]
    if len(pool) < 3 and dist is not None:
        reach = max(1800.0, dist)
        for a in AIRLINES:
            if a in pool or not eligible(a):
                continue
            rep = _country_rep.get(AIRLINE_INFO[a].get("country"))
            if rep and any((distance_miles(rep, e) or 1e9) <= reach for e in (orig, dest)):
                pool.append(a)
    if not pool:
        pool = [a for a in AIRLINES if eligible(a)] or list(AIRLINES)
    _carrier_cache[key] = pool
    return pool


def pick_carrier(orig: str, dest: str, u: float) -> str:
    pool = carriers_for_route(orig, dest)
    return pool[int(u * len(pool))]


def codeshare_partner(orig: str, dest: str, airline: str, u: float) -> str | None:
    """Real codeshares happen between alliance partners, and the operating carrier has to
    actually fly the route. Returns None when no such partner exists (no codeshare then)."""
    alliance = AIRLINE_INFO[airline].get("alliance")
    if not alliance:
        return None
    partners = [a for a in carriers_for_route(orig, dest) if a != airline and AIRLINE_INFO[a].get("alliance") == alliance]
    return partners[int(u * len(partners))] if partners else None


# ---- connections ------------------------------------------------------------------------

_via_cache: dict[tuple[str, str], list[str]] = {}


def via_candidates(orig: str, dest: str) -> list[str]:
    """Major hubs that make geographic sense as a connection point between orig and dest:
    not a backtrack, not a tiny hop, and a modest detour over the direct route."""
    key = (orig, dest)
    if key in _via_cache:
        return _via_cache[key]
    hubs = [h for h in GEO["connectionHubs"] if h not in (orig, dest)]
    direct = distance_miles(orig, dest)
    if direct is None or not hubs:
        local = {airport_country(orig), airport_country(dest)}
        res = [h for h in hubs if airport_country(h) in local] or hubs
    else:
        scored = []
        for h in hubs:
            d1, d2 = distance_miles(orig, h), distance_miles(h, dest)
            if d1 is None or d2 is None or min(d1, d2) < GEO["connectionMinLegMiles"]:
                continue
            scored.append(((d1 + d2) / max(direct, 1.0), h))
        # A pure ratio is too strict on short hops (nothing is within 1.35x of an 800-mile
        # route), so a fixed slack in miles is allowed on top of it.
        limit = GEO["connectionMaxDetour"] + GEO["connectionDetourSlackMiles"] / max(direct, 1.0)
        res = [h for r, h in scored if r <= limit]
        if not res:
            res = [h for r, h in sorted(scored)[:6]] or hubs
    _via_cache[key] = res
    return res


# ---- fares --------------------------------------------------------------------------------

_US_AND_TERRITORIES = _US_GROUP


def touches_us(orig: str, dest: str) -> bool:
    return airport_country(orig) in _US_AND_TERRITORIES or airport_country(dest) in _US_AND_TERRITORIES


def fare_distance(orig: str, dest: str, fallback: float, exponent: float) -> float:
    """The 'miles' figure the fare formula multiplies by. Real distance, tapered so fares
    grow with distance but sub-linearly (as real fares do), when both airports have
    coordinates; otherwise the formula's own seeded pseudo-distance, unchanged."""
    real = distance_miles(orig, dest)
    return real**exponent if real else fallback
