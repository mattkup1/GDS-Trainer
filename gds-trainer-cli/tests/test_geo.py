"""Route-aware flight generation (gds_trainer/geo.py): the properties a travel agent would
notice immediately if they were wrong - who flies a route, how long it takes, what the clock
says on arrival, where a connection routes through."""

from __future__ import annotations

from datetime import date

from gds_trainer import geo
from gds_trainer.commands import _gen_flight
from gds_trainer.data import AIRLINE_INFO
from gds_trainer.rng import mulberry32


def test_distance_matches_known_city_pairs():
    assert 3430 < geo.distance_miles("JFK", "LHR") < 3470
    assert 1220 < geo.distance_miles("DFW", "LAX") < 1250
    assert geo.distance_miles("JFK", "ZZZ") is None  # no coordinates -> caller falls back


def test_time_zone_shift_follows_dst_rules_per_region():
    # Mid-March: the US has sprung forward, Europe has not yet -> gap shrinks from 5h to 4h.
    assert geo.tz_shift_minutes("JFK", "LHR", date(2027, 3, 20)) == 240
    assert geo.tz_shift_minutes("JFK", "LHR", date(2027, 1, 20)) == 300
    assert geo.tz_shift_minutes("JFK", "LHR", date(2027, 4, 10)) == 300
    # Southern-hemisphere summer time spans the new year.
    assert geo.utc_offset_minutes("SYD", date(2027, 1, 15)) == 11 * 60
    assert geo.utc_offset_minutes("SYD", date(2027, 7, 15)) == 10 * 60
    # Half-hour zones.
    assert geo.utc_offset_minutes("DEL", date(2027, 1, 15)) == 330
    # Unknown airport -> no shift rather than a crash.
    assert geo.tz_shift_minutes("JFK", "ZZZ", date(2027, 1, 15)) == 0


def test_domestic_us_route_has_only_plausible_carriers():
    pool = geo.carriers_for_route("DFW", "LAX")
    assert {"AA", "DL", "UA"} <= set(pool)
    assert not {"QR", "KE", "H2", "AF", "BA"} & set(pool)
    assert all(AIRLINE_INFO[a]["country"] == "United States" for a in pool)


def test_long_haul_excludes_short_haul_only_airlines():
    pool = geo.carriers_for_route("JFK", "LHR")
    assert {"AA", "DL", "UA", "BA", "VS"} <= set(pool)
    assert not {"WN", "F9", "G4", "NK", "B6"} & set(pool)


def test_niche_carrier_restrictions():
    assert "HA" not in geo.carriers_for_route("DFW", "LAX")  # Hawaiian only flies its region
    assert "HA" in geo.carriers_for_route("LAX", "HNL")
    assert "G4" not in geo.carriers_for_route("JFK", "LHR")  # Allegiant is domestic-only
    assert "G4" in geo.carriers_for_route("DFW", "ORD")


def test_codeshare_partner_is_same_alliance_and_flies_the_route():
    for u in (0.0, 0.3, 0.7, 0.99):
        partner = geo.codeshare_partner("JFK", "LHR", "AA", u)
        assert partner in geo.carriers_for_route("JFK", "LHR")
        assert AIRLINE_INFO[partner]["alliance"] == AIRLINE_INFO["AA"]["alliance"] and partner != "AA"
    assert geo.codeshare_partner("DFW", "ORD", "WN", 0.5) is None  # no alliance, no codeshare


def test_elapsed_time_tracks_distance():
    for u in (0.0, 0.5, 0.99):
        assert 160 <= geo.elapsed_minutes(geo.distance_miles("DFW", "LAX"), u) <= 230   # ~3h
        assert 400 <= geo.elapsed_minutes(geo.distance_miles("JFK", "LHR"), u) <= 480   # ~7h
        assert 50 <= geo.elapsed_minutes(geo.distance_miles("DFW", "AUS"), u) <= 80     # ~1h


def test_equipment_matches_range():
    short = {geo.equipment_for(200, u / 10) for u in range(10)}
    longhaul = {geo.equipment_for(6000, u / 10) for u in range(10)}
    assert "777" not in short and "388" not in short
    assert not longhaul & {"CR9", "E75", "DH4", "AT7", "319"}


def test_connection_hubs_are_real_hubs_without_big_detours():
    for orig, dest in [("JFK", "LAX"), ("RDU", "SEA"), ("BOS", "LHR"), ("LAX", "NRT"), ("DFW", "ORD")]:
        direct = geo.distance_miles(orig, dest)
        for via in geo.via_candidates(orig, dest):
            assert via not in (orig, dest)
            assert geo.distance_miles(orig, via) + geo.distance_miles(via, dest) <= direct * 1.35 + 300 + 1e-6


def test_connection_hubs_for_an_airport_without_coordinates_stay_in_country():
    from gds_trainer.airports import airport_country

    hubs = geo.via_candidates("TLH", "SEA")  # TLH has no coordinates in spec/geo.json
    assert hubs and all(airport_country(h) == "United States" for h in hubs)


def test_fares_use_real_distance_when_known_and_the_fallback_otherwise():
    assert geo.fare_distance("DFW", "LAX", 123.0, 0.82) != 123.0
    assert geo.fare_distance("DFW", "ZZZ", 123.0, 0.82) == 123.0
    assert geo.touches_us("JFK", "LHR") and not geo.touches_us("LHR", "CDG")


def test_gen_flight_consumes_exactly_the_same_rng_draws_as_before():
    """Route awareness must only RE-MAP drawn values, never change how many are drawn -
    that is what keeps seat counts, departure times and flight numbers for every route+date
    exactly where they were. One flight = 4 scalar draws + one per booking class."""
    from gds_trainer.data import CLASSES

    for orig, dest in [("DFW", "LAX"), ("JFK", "LHR"), ("JFK", "ZZZ")]:
        a, b = mulberry32(12345), mulberry32(12345)
        _gen_flight(a, 400, orig, dest, date(2027, 3, 20))
        for _ in range(3 + 1 + len(CLASSES)):  # airline, flight no., duration, equipment + classes
            b()
        assert a() == b()
