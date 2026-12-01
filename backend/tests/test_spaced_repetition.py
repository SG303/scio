"""
Unit tests for the spaced repetition scheduler.

These tests document the scheduling behaviour that the frontend and the
study queue depend on. The function under test is pure (no DB access) and
takes `now` explicitly, so all cases run synchronously against a fixed time.

Rating scale: 1=Again, 2=Hard, 3=Good, 4=Easy.
Learning steps: [1, 10] minutes, relearning step: [10] minutes.
EF bounds: [1.3, 3.0]. Day intervals are due at the start (04:00) of the
target study day; the tests run with study days in UTC (conftest.py).
Rules and reasons: docs/architecture.md ("Scheduling").
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.services.spaced_repetition import (
    LEARNING_STEPS,
    MAX_EF,
    MIN_EF,
    RELEARNING_STEPS,
    as_utc,
    calculate_next_review,
    preview_intervals,
)
from app.services.study_day import study_day, study_day_start

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)


def run(state, rating, *, ef=2.5, interval=0, reps=0, step=0, last=None):
    """Call calculate_next_review at NOW and return a readable result."""
    new_state, new_ef, new_interval, new_reps, new_step, next_review = calculate_next_review(
        state=state,
        easiness_factor=ef,
        interval_days=interval,
        repetitions=reps,
        learning_step=step,
        rating=rating,
        now=NOW,
        last_reviewed_at=last,
    )
    return SimpleNamespace(
        state=new_state,
        ef=new_ef,
        interval=new_interval,
        reps=new_reps,
        step=new_step,
        wait=next_review - NOW,
        next_review=next_review,
    )


def minutes(n):
    return timedelta(minutes=n)


def days(n):
    """Wait from NOW until the start (04:00) of the study day n days ahead."""
    return study_day_start(study_day(NOW) + timedelta(days=n)) - NOW


def reviewed_ago(n_days):
    """last_reviewed_at as SQLite returns it: naive UTC."""
    return (NOW - timedelta(days=n_days)).replace(tzinfo=None)


# ============== New / learning ==============


class TestLearning:
    def test_again_restarts_first_step_without_ef_change(self):
        for state, step in (("new", 0), ("learning", 0), ("learning", 1)):
            r = run(state, 1, step=step)
            assert (r.state, r.step, r.reps, r.wait) == ("learning", 0, 0, minutes(1))
            assert r.ef == pytest.approx(2.5)

    def test_hard_on_first_step_waits_six_minutes(self):
        r = run("new", 2)
        assert (r.state, r.step, r.wait) == ("learning", 0, minutes(6))
        assert r.ef == pytest.approx(2.5)

    def test_hard_on_later_step_repeats_that_step(self):
        r = run("learning", 2, step=1)
        assert (r.state, r.step, r.wait) == ("learning", 1, minutes(LEARNING_STEPS[1]))
        assert r.ef == pytest.approx(2.5)

    def test_good_advances_to_next_step(self):
        r = run("new", 3)
        assert (r.state, r.step, r.interval, r.wait) == ("learning", 1, 0, minutes(10))

    def test_good_on_last_step_graduates_for_one_day(self):
        r = run("learning", 3, step=1)
        assert (r.state, r.step, r.reps, r.interval, r.wait) == ("review", 0, 1, 1, days(1))
        assert r.ef == pytest.approx(2.5)

    def test_easy_graduates_from_any_step_for_four_days(self):
        for state, step in (("new", 0), ("learning", 0), ("learning", 1)):
            r = run(state, 4, step=step)
            assert (r.state, r.step, r.reps, r.interval, r.wait) == ("review", 0, 1, 4, days(4))

    def test_out_of_range_step_from_old_data_is_clamped(self):
        r = run("learning", 3, step=5)
        assert r.state == "review"


# ============== Review ==============


class TestReview:
    def test_again_lapses_into_relearning_and_keeps_a_target_interval(self):
        r = run("review", 1, ef=2.5, interval=20, reps=4)
        assert (r.state, r.step, r.reps, r.wait) == ("relearning", 0, 0, minutes(10))
        assert r.ef == pytest.approx(2.3)
        assert r.interval == 5  # round(20 * 0.25)

    def test_again_target_interval_is_at_least_one_day(self):
        assert run("review", 1, interval=1).interval == 1
        assert run("review", 1, interval=0).interval == 1

    def test_again_ef_never_below_minimum(self):
        assert run("review", 1, ef=1.35, interval=10).ef == pytest.approx(MIN_EF)

    def test_first_review_after_graduation(self):
        assert run("review", 2, interval=1, reps=1).interval == 2
        good = run("review", 3, interval=1, reps=1)
        assert (good.interval, good.reps, good.wait) == (6, 2, days(6))
        assert good.ef == pytest.approx(2.5)
        assert run("review", 4, interval=1, reps=1).interval == 7

    def test_good_multiplies_by_ef_and_keeps_it(self):
        r = run("review", 3, ef=2.5, interval=6, reps=2)
        assert (r.interval, r.reps) == (15, 3)  # round(6 * 2.5)
        assert r.ef == pytest.approx(2.5)

    def test_good_always_grows_even_at_minimum_ef(self):
        # round(2 * 1.3) = 3 > 2; at interval 1 the fixed 6 days applies
        assert run("review", 3, ef=MIN_EF, interval=2).interval == 3
        assert run("review", 3, ef=MIN_EF, interval=1).interval == 6

    def test_hard_lowers_ef_by_015_and_grows_by_12(self):
        r = run("review", 2, ef=2.5, interval=30, reps=5)
        assert r.ef == pytest.approx(2.35)
        assert r.interval == 36  # round(30 * 1.2)

    def test_hard_ef_never_below_minimum(self):
        assert run("review", 2, ef=1.4, interval=20).ef == pytest.approx(MIN_EF)

    def test_hard_stays_below_good_at_minimum_ef(self):
        # Explicit case from the plan: interval 2, EF 1.3
        assert run("review", 2, ef=MIN_EF, interval=2).interval == 2
        assert run("review", 3, ef=MIN_EF, interval=2).interval == 3
        # round(3 * 1.2) = 4 would equal Good (4): clamped below it
        assert run("review", 2, ef=MIN_EF, interval=3).interval == 3
        assert run("review", 3, ef=MIN_EF, interval=3).interval == 4

    def test_easy_raises_ef_and_interval(self):
        r = run("review", 4, ef=2.5, interval=15, reps=3)
        assert r.ef == pytest.approx(2.65)
        assert r.interval == 52  # round(15 * 2.65 * 1.3)

    def test_easy_ef_capped(self):
        assert run("review", 4, ef=2.95, interval=20).ef == pytest.approx(MAX_EF)

    def test_review_state_survives_zero_interval_from_old_data(self):
        r = run("review", 2, ef=MIN_EF, interval=0)
        assert (r.interval, r.wait) == (2, days(2))


class TestOverdueBonus:
    def test_overdue_days_raise_the_base(self):
        # Interval 10, reviewed 20 days ago: 10 days overdue
        last = reviewed_ago(20)
        assert run("review", 2, interval=10, last=last).interval == 15  # (10+2.5)*1.2
        assert run("review", 3, interval=10, last=last).interval == 38  # (10+5)*2.5
        assert run("review", 4, interval=10, last=last).interval == 69  # 20*2.65*1.3

    def test_on_time_review_gets_no_bonus(self):
        on_time = run("review", 3, interval=10, last=reviewed_ago(10))
        no_history = run("review", 3, interval=10, last=None)
        assert on_time.interval == no_history.interval == 25

    def test_no_bonus_on_the_one_to_six_step(self):
        assert run("review", 3, interval=1, last=reviewed_ago(30)).interval == 6

    def test_aware_and_naive_last_review_agree(self):
        naive = run("review", 3, interval=10, last=reviewed_ago(20))
        aware = run("review", 3, interval=10, last=as_utc(reviewed_ago(20)))
        assert naive.interval == aware.interval


# ============== Relearning ==============


class TestRelearning:
    def test_again_stays_relearning_without_second_ef_penalty(self):
        r = run("relearning", 1, ef=2.3, interval=5)
        assert (r.state, r.step, r.interval, r.wait) == ("relearning", 0, 5, minutes(10))
        assert r.ef == pytest.approx(2.3)

    def test_hard_waits_fifteen_minutes(self):
        r = run("relearning", 2, ef=2.3, interval=5)
        assert (r.state, r.interval, r.wait) == ("relearning", 5, minutes(15))

    def test_good_returns_to_review_with_target_interval(self):
        r = run("relearning", 3, ef=2.3, interval=5)
        assert (r.state, r.interval, r.reps, r.step, r.wait) == ("review", 5, 1, 0, days(5))
        assert r.ef == pytest.approx(2.3)

    def test_easy_returns_one_day_later_than_good(self):
        assert run("relearning", 4, interval=5).interval == 6

    def test_old_relearning_cards_with_zero_interval(self):
        # Before this scheduler, a lapse stored interval 0
        assert run("relearning", 3, interval=0, step=1).interval == 1
        assert run("relearning", 4, interval=0, step=1).interval == 2


# ============== Invariants ==============


def _grid():
    states = [("new", 0, 0), ("learning", 0, 0), ("learning", 1, 0)]
    states += [("relearning", 0, i) for i in (0, 1, 5, 40)]
    states += [("relearning", 1, 0)]  # old data: step 1
    cases = []
    for state, step, interval in states:
        for ef in (MIN_EF, 1.5, 2.5, MAX_EF):
            cases.append((state, step, interval, ef, None))
    for interval in (0, 1, 2, 3, 4, 6, 10, 21, 100, 365):
        for ef in (MIN_EF, 1.4, 1.7, 2.0, 2.5, 2.8, MAX_EF):
            for overdue in (None, 0, 1, 3, 10, 100):
                last = None if overdue is None else reviewed_ago(interval + overdue)
                cases.append(("review", 0, interval, ef, last))
    return cases


def _rank(r):
    """Order of a result: minute steps before day intervals."""
    return (0, r.wait) if r.state != "review" else (1, r.interval)


class TestInvariants:
    def test_again_hard_good_easy_strictly_increase(self):
        for state, step, interval, ef, last in _grid():
            ranks = [
                _rank(run(state, rating, ef=ef, interval=interval, step=step, last=last))
                for rating in (1, 2, 3, 4)
            ]
            assert ranks[0] < ranks[1] < ranks[2] < ranks[3], (state, interval, ef, last, ranks)

    def test_ef_stays_in_bounds_and_state_valid(self):
        for state, step, interval, ef, last in _grid():
            for rating in (1, 2, 3, 4):
                r = run(state, rating, ef=ef, interval=interval, step=step, last=last)
                case = (state, rating, interval, ef, last)
                assert MIN_EF <= r.ef <= MAX_EF, case
                assert r.state in ("learning", "relearning", "review"), case
                assert r.wait > timedelta(0), case
                assert r.next_review.tzinfo is not None, case
                if r.state == "review":
                    assert r.wait == days(r.interval), case

    def test_relearning_wait_uses_the_step_not_the_target_interval(self):
        r = run("review", 1, interval=40)
        assert r.wait == minutes(RELEARNING_STEPS[0])
        assert r.interval == 10


class TestPreviewIntervals:
    def test_previews_match_calculate_next_review(self):
        card = SimpleNamespace(
            state="review",
            easiness_factor=2.5,
            interval_days=10,
            repetitions=3,
            learning_step=0,
            last_reviewed_at=reviewed_ago(15),
        )
        previews = preview_intervals(card, NOW)
        assert set(previews) == {1, 2, 3, 4}
        for rating, preview in previews.items():
            r = run("review", rating, ef=2.5, interval=10, reps=3, last=reviewed_ago(15))
            assert preview["state"] == r.state
            assert preview["interval_days"] == r.interval
            assert preview["next_review_at"] == r.next_review
        assert previews[1]["interval_minutes"] == 10
        assert previews[3]["interval_minutes"] is None

    def test_learning_previews_carry_minutes(self):
        card = SimpleNamespace(
            state="new",
            easiness_factor=2.5,
            interval_days=0,
            repetitions=0,
            learning_step=0,
            last_reviewed_at=None,
        )
        minutes_by_rating = {
            rating: p["interval_minutes"] for rating, p in preview_intervals(card, NOW).items()
        }
        assert minutes_by_rating == {1: 1, 2: 6, 3: 10, 4: None}


# ============== Ghost-Session Detection (P2.1) ==============


class TestHasRatedCards:
    """P2.1: get_incomplete_session must ignore sessions with 0 rated cards —
    they are leftovers from accidental starts, not sessions worth resuming."""

    def _session(self, cards_studied_json):
        from app.models import StudySession

        s = StudySession(deck_id=1)
        s.cards_studied_json = cards_studied_json
        return s

    def test_none_is_not_rated(self):
        from app.services.spaced_repetition import _has_rated_cards

        assert _has_rated_cards(self._session(None)) is False

    def test_empty_string_is_not_rated(self):
        from app.services.spaced_repetition import _has_rated_cards

        assert _has_rated_cards(self._session("")) is False

    def test_empty_array_is_not_rated(self):
        from app.services.spaced_repetition import _has_rated_cards

        assert _has_rated_cards(self._session("[]")) is False

    def test_invalid_json_is_not_rated(self):
        from app.services.spaced_repetition import _has_rated_cards

        assert _has_rated_cards(self._session("not json {{{")) is False

    def test_cards_present_is_rated(self):
        from app.services.spaced_repetition import _has_rated_cards

        assert _has_rated_cards(self._session("[1, 2, 3]")) is True
