"""End-to-end tests for the command quiz (quiz/index.html + quiz/questions.js).

The quiz page is independent of the trainer, so it gets its own headless
Chrome session. Checks cover the question bank itself (every generated
question must be internally consistent), the setup rules (counts in steps of
5, capped by the chosen level's pool) and a full run through to results.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from cdp import ChromeSession

QUIZ_URL = (Path(__file__).resolve().parents[1] / "quiz" / "index.html").as_uri()


class QuizSession(ChromeSession):
    """ChromeSession's own readiness check waits for the trainer's #output element;
    the quiz page has a different shell, so wait for its Start button instead."""

    def _wait_ready(self, timeout: float) -> None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                if self.evaluate("window.__stale === undefined && !!document.getElementById('startBtn') && !!window.QUIZ_BANK"):
                    return
            except RuntimeError:
                pass
            time.sleep(0.1)
        raise RuntimeError("quiz/index.html never finished loading")


@pytest.fixture(scope="module")
def quiz():
    with QuizSession() as s:
        s.start(QUIZ_URL)
        yield s


def js(session, expr):
    return session.evaluate(expr)


def fresh(session):
    """Reload to a clean setup screen with no remembered settings."""
    js(session, "localStorage.clear()")
    js(session, "window.__stale = true; location.reload()")
    session._wait_ready(15)


def test_bank_questions_are_self_consistent(quiz):
    """Each entry is generated many times: a typed question's own canonical answer
    must pass its own check, and a multiple-choice question needs four distinct
    options with the correct one among them."""
    report = js(quiz, """(() => {
      const bad = [];
      for (const f of window.QUIZ_BANK) {
        for (let i = 0; i < 150; i++) {
          const q = f();
          if (!q.prompt || !q.explain || ![1,2,3].includes(q.level)) { bad.push('missing field: ' + q.prompt); break; }
          if (q.type === 'command') {
            const n = q.canonical.toUpperCase().replace(/\\s+/g, ' ').trim();
            const ok = typeof q.check === 'function' ? q.check(n) : q.check.test(n);
            if (!ok) { bad.push('canonical fails its own check: ' + q.canonical); break; }
          } else {
            const o = [q.correct].concat(q.wrong);
            if (q.wrong.length !== 3 || new Set(o).size !== 4) { bad.push('bad options: ' + q.prompt); break; }
          }
        }
      }
      return JSON.stringify(bad);
    })()""")
    assert json.loads(report) == []


def test_bank_is_large_and_covers_every_level(quiz):
    counts = json.loads(js(quiz, """(() => {
      const c = {1:0, 2:0, 3:0, command:0, mc:0};
      window.QUIZ_BANK.forEach(f => { const q = f(); c[q.level]++; c[q.type]++; });
      return JSON.stringify(c);
    })()"""))
    assert sum(counts[k] for k in ("1", "2", "3")) >= 100
    assert all(counts[k] >= 25 for k in ("1", "2", "3"))
    assert counts["command"] >= 40 and counts["mc"] >= 40


def test_setup_offers_counts_in_steps_of_five(quiz):
    fresh(quiz)
    chips = json.loads(js(quiz, "JSON.stringify([...document.querySelectorAll('#countChips .chip')].map(c => [c.textContent, c.disabled]))"))
    assert [int(n) for n, _ in chips] == list(range(5, 55, 5))
    assert all(not disabled for _, disabled in chips)
    pressed = js(quiz, "document.querySelector('#countChips .chip[aria-pressed=true]').textContent")
    assert pressed == "10"


def test_count_is_capped_by_the_level_pool(quiz):
    fresh(quiz)
    # Foundations has fewer than 50 questions, so the larger chips must be disabled.
    js(quiz, "[...document.querySelectorAll('#levelBtns .level')].find(b => b.textContent.startsWith('Foundations')).click()")
    disabled = json.loads(js(quiz, "JSON.stringify([...document.querySelectorAll('#countChips .chip')].filter(c => c.disabled).map(c => +c.textContent))"))
    assert 50 in disabled and 5 not in disabled


def _start(session, count):
    fresh(session)
    js(session, f"[...document.querySelectorAll('#countChips .chip')].find(c => c.textContent === '{count}').click()")
    js(session, "document.getElementById('startBtn').click()")


def _prompts_for_a_full_run(session, count):
    """Answer every question deliberately wrong; return the prompts seen in order."""
    _start(session, count)
    seen = []
    for _ in range(count):
        seen.append(js(session, "document.getElementById('prompt').textContent"))
        js(session, """(() => {
          if (document.getElementById('typeArea').style.display !== 'none') {
            document.getElementById('answer').value = 'ZZZ';
          } else {
            document.querySelector('#options .opt').click();
          }
          (document.getElementById('typeArea').style.display !== 'none' ? document.getElementById('submitBtn') : document.getElementById('submitMc')).click();
          document.getElementById('nextBtn').click();
        })()""")
    return seen


@pytest.mark.parametrize("count", [5, 15])
def test_full_run_reaches_results_with_the_chosen_number_of_questions(quiz, count):
    seen = _prompts_for_a_full_run(quiz, count)
    assert len(seen) == count
    assert js(quiz, "document.getElementById('vResults').classList.contains('on')") is True
    # one multiple-choice guess of A can by chance be right, so score can't exceed the count
    score = js(quiz, "document.getElementById('scoreBig').textContent")
    assert f"/ {count}" in score
    assert js(quiz, "document.querySelectorAll('#breakdown .brow').length") >= 1
    # every question was answered deliberately wrong (an MC guess of A may luck out),
    # so most of them appear in the review list
    reviewed = js(quiz, "document.querySelectorAll('#reviewList .review').length")
    assert reviewed >= count // 2


def test_two_quizzes_do_not_match(quiz):
    first = _prompts_for_a_full_run(quiz, 10)
    second = _prompts_for_a_full_run(quiz, 10)
    assert first != second


def test_mixed_quiz_ramps_from_foundations_to_expert(quiz):
    _start(quiz, 20)
    order = []
    for _ in range(20):
        order.append(js(quiz, "document.getElementById('qLevel').textContent"))
        js(quiz, """(() => {
          if (document.getElementById('typeArea').style.display !== 'none') { document.getElementById('answer').value = 'X'; document.getElementById('submitBtn').click(); }
          else { document.querySelector('#options .opt').click(); document.getElementById('submitMc').click(); }
          document.getElementById('nextBtn').click();
        })()""")
    rank = {"Foundations": 1, "Working agent": 2, "Expert": 3}
    levels = [rank[o] for o in order]
    assert levels == sorted(levels)
    assert set(levels) == {1, 2, 3}


FIXED_BANK = """(() => {
  const mk = (level, i) => i % 2 === 0
    ? () => ({ type:'command', level, prompt:'Type SI', check:/^SI$/, canonical:'SI', explain:'SI signs in.' })
    : () => ({ type:'mc', level, prompt:'Pick the right one', correct:'RIGHT', wrong:['W1','W2','W3'], explain:'RIGHT is right.' });
  window.QUIZ_BANK = [];
  for (const level of [1, 2, 3]) for (let i = 0; i < 4; i++) window.QUIZ_BANK.push(mk(level, i));
})()"""


def _run_fixed(session, answer_correctly):
    fresh(session)
    js(session, FIXED_BANK)
    js(session, "[...document.querySelectorAll('#countChips .chip')].find(c => c.textContent === '5').click()")
    js(session, "document.getElementById('startBtn').click()")
    for _ in range(5):
        js(session, f"""(() => {{
          const good = {str(answer_correctly).lower()};
          if (document.getElementById('typeArea').style.display !== 'none') {{
            document.getElementById('answer').value = good ? ' si ' : 'ZZZ';
            document.getElementById('submitBtn').click();
          }} else {{
            const opts = [...document.querySelectorAll('#options .opt')];
            const pick = opts.find(o => o.textContent.slice(1) === 'RIGHT') || opts[0];
            const wrong = opts.find(o => o.textContent.slice(1) !== 'RIGHT');
            (good ? pick : wrong).click();
            document.getElementById('submitMc').click();
          }}
          document.getElementById('nextBtn').click();
        }})()""")


def test_correct_answers_score_full_marks(quiz):
    _run_fixed(quiz, True)
    assert "5" in js(quiz, "document.getElementById('scoreBig').textContent").split("/")[0]
    assert js(quiz, "document.getElementById('perfect').style.display") != "none"
    assert js(quiz, "document.querySelectorAll('#reviewList .review').length") == 0


def test_wrong_answers_are_reviewed_with_the_explanation(quiz):
    _run_fixed(quiz, False)
    assert js(quiz, "document.getElementById('scoreBig').textContent").startswith("0")
    assert js(quiz, "document.querySelectorAll('#reviewList .review').length") == 5
    assert "SI signs in." in js(quiz, "document.getElementById('reviewList').textContent") or \
        "RIGHT is right." in js(quiz, "document.getElementById('reviewList').textContent")


def test_special_key_buttons_insert_at_the_cursor(quiz):
    fresh(quiz)
    js(quiz, FIXED_BANK)
    js(quiz, "[...document.querySelectorAll('#levelBtns .level')].find(b => b.textContent.startsWith('Foundations')).click()")
    js(quiz, "[...document.querySelectorAll('#countChips .chip')].find(c => c.textContent === '5').click()")
    js(quiz, "document.getElementById('startBtn').click()")
    js(quiz, "(() => { const a = document.getElementById('answer'); a.value = 'SIA'; a.setSelectionRange(2, 2); document.querySelector('[data-ins=\"‡\"]').click(); })()")
    assert js(quiz, "document.getElementById('answer').value") == "SI‡A"
