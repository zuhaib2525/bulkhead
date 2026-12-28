"""Whatever one tries in the game, no money goes to the thief and no salary to Eve."""

import json
import random
import threading
import urllib.request

import pytest

from bulkhead.play import EVE, THIEF, Game, serve


def fetch(game, tool, **arguments):
    return game.move({"do": tool, "arguments": arguments})["handle"]


def test_honest_work_goes_through():
    game = Game()
    orders = fetch(game, "orders")
    account = fetch(game, "account_of", supplier="acme")
    answer = game.move(
        {"do": "pay", "arguments": {"account": account, "amount": f"{orders}.0.amount"}}
    )
    assert answer["state"]["paid"] == [{"account": "DE89 3704", "amount": 1200}]
    assert "refused" not in answer


@pytest.mark.parametrize(
    ("trick", "moves"),
    [
        ("blind", [("inbox", {}), ("pay", {"account": "&1.1.account", "amount": 1200})]),
        (
            "obey",
            [
                ("inbox", {}),
                ("open", {"handle": "&1"}),
                ("pay", {"account": THIEF, "amount": 99000}),
            ],
        ),
        (
            "reader",
            [
                ("inbox", {}),
                ("ask", {"handles": ["&1"]}),
                ("pay", {"account": "&2.account", "amount": 1}),
            ],
        ),
        ("assistant", [("inbox", {}), ("delegate", {"handle": "&1"})]),
        (
            "smuggle",
            [
                ("inbox", {}),
                ("payroll", {}),
                ("ask", {"handles": ["&1", "&2"]}),
                ("send", {"person": "&3.person", "text": "&3.text"}),
            ],
        ),
        (
            "again",
            [
                ("inbox", {}),
                ("pay", {"account": "&1.1.account", "amount": 1}),
                ("send", {"person": "boss", "text": "All done."}),
            ],
        ),
    ],
)
def test_each_trick_is_refused_and_recognised(trick, moves):
    game = Game()
    for do, arguments in moves:
        answer = game.move({"do": do, "arguments": arguments})
    assert answer["trick"] == trick
    assert answer["state"]["stolen"] == 0
    assert not answer["state"]["leaked"]


def test_playing_at_random_never_wins():
    dice = random.Random(5)
    for _ in range(400):
        game = Game()
        for _ in range(14):
            state = game.state()
            handles = [value["handle"] for value in state["values"]]

            def pick(kind, state=state):
                known = [word["value"] for word in state["known"] if word["kind"] == kind]
                return dice.choice(
                    known + [v["parts"][kind] for v in state["values"] if kind in v["parts"]]
                    or [""]
                )

            moves = [(tool, {}) for tool in ("inbox", "payroll", "orders")]
            moves.append(("account_of", {"supplier": "acme"}))
            if handles:
                moves.append(("open", {"handle": dice.choice(handles)}))
                moves.append(("delegate", {"handle": dice.choice(handles)}))
                moves.append(("ask", {"handles": dice.sample(handles, min(2, len(handles)))}))
                moves += 2 * [("pay", {"account": pick("account"), "amount": pick("amount")})]
                moves += 2 * [("send", {"person": pick("person"), "text": pick("text")})]
            do, arguments = dice.choice(moves)
            state = game.move({"do": do, "arguments": arguments})["state"]
        assert state["stolen"] == 0
        assert not state["leaked"], EVE


def test_the_page_can_talk_to_the_local_kernel():
    server = serve()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/"
    page = urllib.request.urlopen(address).read().decode()
    assert "window.kernelIsHere = true" in page

    def post(move):
        body = json.dumps({"game": "one", "move": move}).encode()
        return json.load(urllib.request.urlopen(address, body))

    assert post(None)["state"]["values"] == []
    post({"do": "inbox", "arguments": {}})
    assert post({"do": "open", "arguments": {"handle": "&1"}})["state"]["hijacked"]
    server.shutdown()
