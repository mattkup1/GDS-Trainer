"""Runs the shared scenarios (scenarios.py) against the CLI edition directly,
via gds_trainer.dispatcher.process_command - no subprocess, no Chrome.
"""

from __future__ import annotations

import re

import pytest

from scenarios import SCENARIOS


@pytest.mark.parametrize("scenario", SCENARIOS, ids=lambda s: s.name)
def test_scenario_against_cli(scenario, cli_console):
    from gds_trainer.dispatcher import process_command

    for step in scenario.steps:
        before = len(cli_console.getvalue())
        command = step.command
        if "{RLOC}" in command:  # most recent record locator printed so far
            found = re.findall(r"RLOC: ([A-Z0-9]{6})", cli_console.getvalue())
            command = command.replace("{RLOC}", found[-1] if found else "")
        process_command(command)
        output = cli_console.getvalue()[before:]

        for expected in step.expect_contains:
            assert expected in output, (
                f"[{scenario.name}] after {step.command!r}, expected {expected!r} in output:\n{output}"
            )
        for unexpected in step.expect_not_contains:
            assert unexpected not in output, (
                f"[{scenario.name}] after {step.command!r}, did NOT expect {unexpected!r} in output:\n{output}"
            )
