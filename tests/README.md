# tests/

End-to-end test suite for GDS Trainer. Scenarios (command sequences with
structural expectations) run against the real page, `web/index.html`, in a
headless Chrome driven over the DevTools Protocol.

## Prerequisite

```bash
pip install pytest
```

Google Chrome must be installed (standard macOS location, or set
`GDS_TRAINER_TEST_CHROME`; on Linux the common `chrome`/`chromium` binary
names on `PATH` are tried). Nothing else: `tests/cdp.py` is a stdlib-only
DevTools Protocol client (no `selenium`/`playwright`), since the app has no
build tooling to lean on.

## Running

From the repo root:

```bash
pytest
```

## What's here

- **`scenarios.py`** — the `Scenario`/`Step` list: sign-in gate, full booking
  flow through ticketing, party-size validation, lap-infant exemption, SSR
  accept/reject, phone format, seat re-assignment rejection, cancel forms,
  `ER` vs `ET`, completeness gates, retrieve-by-locator, `HELP`, airport
  encode/decode, codeshares, flexible-date availability, fare rules and refund
  fees, and more. Scenario commands may use a `{RLOC}` placeholder, resolved
  to the latest printed record locator.
- **`cdp.py`** — the minimal CDP client. `ChromeSession.run_commands()` drives
  the real `#cmdline` input with real `keydown` events (exactly like a user
  typing + pressing Enter) and returns the accumulated `#output` transcript;
  `split_transcript()` slices that transcript on each `> COMMAND` echo line so
  each step's output can be checked independently. `ChromeSession.reset()`
  clicks the page's own `#btnReset` button between scenarios rather than
  re-navigating (`Page.navigate` returns before the new execution context is
  ready, which races the next `Runtime.evaluate`).
- **`test_web_scenarios.py`** — runs every `SCENARIOS` entry against the page,
  plus GUI-only checks (seat-map grid, encode/decode panel, format finder,
  resizable panels) that assert DOM structure.
- **`test_wfr_exchange.py`** — ticket exchange (`WFR`), which needs a ticket
  number read out of an earlier step's output, so it can't be a plain scenario.
- **`test_quiz.py`** — the command quiz (`quiz/`): the question bank is checked for
  internal consistency (every typed question's own answer passes its own check),
  and the setup rules, level ramp, grading and results are driven in a real page.
- **`conftest.py`** — one shared Chrome session, a per-test reset, and a frozen
  "today" (2026-08-14).

## Why assertions are structural, not exact-value

Fares, seat occupancy, ticket serial numbers, and record locators are random
or seeded in ways scenarios shouldn't depend on, so steps assert on **message
substrings and structural outcomes** ("party size" error appears, "SEAT
ASSIGNED" does *not* appear on a repeat assignment) rather than a specific
fare total or seat letter. Where a scenario does pin a specific flight, seat
count or connection line, it's tied to the frozen date in `conftest.py` (see
the "empirically confirmed" comments in `scenarios.py`).

## Adding a scenario

Add a `Scenario` to `scenarios.py`'s `SCENARIOS` list — it's picked up
automatically via parametrization. Reuse the `Step` fragments near the top of
that file (`SIGN_IN`, `AVAIL_DFW_ORD`, etc.) where they fit, so a change to a
shared setup step only needs updating once.

## CI

`.github/workflows/tests.yml` runs `pytest` from the repo root on every push
to `main` and every pull request. The workflow provisions Chrome via
`browser-actions/setup-chrome` and passes its path through the
`GDS_TRAINER_TEST_CHROME` env var, which `cdp.py`'s `default_chrome_path()`
checks first.

## What's *not* covered

JS-internals unit testing — `web/script.js` has no build step or exports to
unit-test against without tooling the project deliberately avoids, so
coverage is end-to-end only.
