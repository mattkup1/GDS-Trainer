"""Strict cross-edition parity: the same searches, run through the CLI and through the real
browser, must print IDENTICAL text - not just share a few substrings like the scenario suite.

Flight generation is the one place both editions carry a parallel implementation of real
logic (route-aware carriers, great-circle durations, time zones/DST, connection hubs,
alliance codeshares, fare distance) rather than just consuming shared data, so it's where
the two could silently drift. These routes deliberately span domestic, transatlantic,
transpacific, southern-hemisphere DST, half-hour time zones, territories and an airport
with no coordinates (the generic fallback path).
"""

from __future__ import annotations

import re

import pytest

from cdp import split_transcript

ROUTES = [
    "15AUGDFWLAX", "20MARJFKLHR", "10APRLAXNRT", "05MAYORDMIA", "12SEPSFOSYD",
    "03NOVLHRDEL", "22JANAKLLAX", "14FEBBOSDUB", "09JUNMIACUN", "30OCTFRAJNB",
    "18DECHNLSJU", "07JULSINSYD", "25AUGJFKGRU", "11MAYYYZYVR", "16SEPDXBBKK",
    "02MARMADMEX", "28NOVICNDEL", "19APRCDGNCE", "04AUGLHRAMS", "21JANDFWBER",
    "13OCTJFKXYZ",  # XYZ: no such airport - exercises the no-coordinates / unknown-city path
]


def _normalize(text: str) -> str:
    return "\n".join(line.rstrip() for line in text.strip().split("\n"))


def _cli_outputs(cli_console, commands: list[str]) -> list[str]:
    from gds_trainer.dispatcher import process_command

    outputs = []
    for command in commands:
        before = len(cli_console.getvalue())
        process_command(command)
        outputs.append(cli_console.getvalue()[before:])
    return outputs


@pytest.mark.parametrize("kind", ["A", "S", "AF", "FQ"])
def test_flight_generation_is_identical_across_editions(kind, cli_console, web_session):
    commands = ["SI"]
    for route in ROUTES:
        # route = "DDMMM" + ORIG + DEST
        date = route[:-6]
        orig_dest = route[-6:]
        commands.append(f"FQ{orig_dest}" if kind == "FQ" else f"{kind}{date}{orig_dest}")

    cli = _cli_outputs(cli_console, commands)
    web = split_transcript(web_session.run_commands(commands), commands)

    assert len(cli) == len(web) == len(commands)
    # Guard against a vacuous pass (two editions both printing nothing useful).
    assert sum(len(c) > 150 for c in cli[1:]) >= len(ROUTES) - 2
    mismatches = []
    for command, c, w in list(zip(commands, cli, web))[1:]:  # [0] is SI (prints the wall-clock date)
        if kind == "FQ":
            # Fare-quote tax *selection* shuffles with each edition's own parallel shuffle
            # (see priceItinerary's rationale) - only the stable part is comparable here:
            # the BASE FARE column, which comes from the shared distance formula.
            strip = lambda t: [re.split(r"\s{2,}", ln.strip())[:2] for ln in t.split("\n") if re.match(r"\s[FJCYBM]\s", ln)]
            if strip(c) != strip(w):
                mismatches.append((command, strip(c), strip(w)))
        elif _normalize(c) != _normalize(w):
            mismatches.append((command, _normalize(c), _normalize(w)))
    assert not mismatches, "\n\n".join(f"{cmd}\n--- CLI ---\n{c}\n--- WEB ---\n{w}" for cmd, c, w in mismatches[:2])
