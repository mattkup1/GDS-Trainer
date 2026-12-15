"""Ticket exchange (WFR{TICKET#}) needs a dynamically-generated ticket number as
part of its own command string, which the shared Scenario/Step format (scenarios.py)
has no mechanism to capture from a prior step's output - so this drives the browser
in two phases, reading the issued ticket number out of the first phase's transcript.
Rejection paths that don't need a captured value are covered as ordinary shared
scenarios (see scenarios.py's "exchange_ticket_*" entries).
"""

from __future__ import annotations

import re

BOOK_AND_TICKET = [
    "SI", "115AUGDFWORD", "01Y1", "-SMITH/JOHN MR", "9214555-1234-A", "6JSMITH",
    "WPRQ", "7TAW/", "ER", "W‡PQ1‡FCASH",
]


def _last_total(transcript: str) -> float:
    return float(re.findall(r"TTL USD([\d.]+)", transcript)[-1])


def test_exchange_applies_old_value_and_reissues(web_session):
    first = web_session.run_commands(BOOK_AND_TICKET)
    old_total = _last_total(first)
    old_ticket = re.findall(r"\b(\d{3}-\d{10})\b", first)[-1]

    # Selling a second segment invalidates pricing/tickets and stashes them for exchange; WP reprices.
    second = web_session.run_commands(["02Y1", "WPRQ"])
    new_total = _last_total(second)
    expected_diff = round((new_total - old_total) * 100) / 100

    third = web_session.run_commands([f"WFR{old_ticket}"])
    out = third[len(second):] if third.startswith(second) else third
    out = out[out.rindex(f"> WFR{old_ticket}"):]

    assert "EXCHANGE PROCESSED" in out
    assert old_ticket in out
    if expected_diff > 0:
        assert f"ADCOLL): USD {expected_diff:.2f}" in out
    elif expected_diff < 0:
        assert f"RESIDUAL VALUE: USD {-expected_diff:.2f}" in out
    else:
        assert "EVEN EXCHANGE" in out

    # The exchange is consumed (not repeatable): the same old ticket is now rejected.
    again = web_session.run_commands([f"WFR{old_ticket}"])
    assert "NO PRIOR TICKET ON FILE" in again[again.rindex(f"> WFR{old_ticket}"):]

def test_exchange_rejects_unknown_ticket_number(web_session):
    web_session.run_commands(BOOK_AND_TICKET + ["02Y1", "WPRQ"])
    out = web_session.run_commands(["WFR045-1234567890"])
    assert "INVALID TICKET NUMBER" in out[out.rindex("> WFR045-1234567890"):]
