import calc


def test_add():
    assert calc.add(1, 2) == 3


def test_divide_wrong_expectation():
    assert calc.divide(4, 2) == 3
