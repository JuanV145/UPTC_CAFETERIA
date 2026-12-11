"""Unit tests of the order lifecycle rules (no HTTP, no database)."""
import pytest

from app.lifecycle import OrderStatus as S
from app.lifecycle import can_transition

VALID = [
    (S.CREATED, S.PAID),
    (S.CREATED, S.CANCELLED),
    (S.PAID, S.IN_PREPARATION),
    (S.IN_PREPARATION, S.READY),
    (S.READY, S.DELIVERED),
]


@pytest.mark.parametrize("current,target", VALID)
def test_valid_transitions(current, target):
    assert can_transition(current, target)


@pytest.mark.parametrize(
    "current,target",
    [(c, t) for c in S for t in S if (c, t) not in VALID],
)
def test_every_other_transition_is_rejected(current, target):
    assert not can_transition(current, target)


def test_cancel_is_only_possible_before_payment():
    allowed = [s for s in S if can_transition(s, S.CANCELLED)]
    assert allowed == [S.CREATED]


def test_final_states_have_no_exit():
    for final in (S.DELIVERED, S.CANCELLED):
        assert not any(can_transition(final, t) for t in S)
