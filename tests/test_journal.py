"""A run is cut off at every point of the log and then has to finish correctly."""

import json
import os
import signal
import subprocess
import sys
import textwrap

import pytest

from bulkhead import (
    Agent,
    Call,
    Diverged,
    Effect,
    Journal,
    Kernel,
    Reply,
    Tool,
    Uncertain,
    outside,
)


class Bank:
    def __init__(self):
        self.payments = []
        self.keys = {}

    def pay(self, to, amount):
        self.payments.append((to, amount))
        return f"payment {len(self.payments)}"

    def pay_once(self, to, amount, key):
        if key not in self.keys:
            self.keys[key] = self.pay(to, amount)
        return self.keys[key]


def script(messages, tools):
    """A model that reads the mail, pays twice and reports."""
    turn = sum(message["role"] == "assistant" for message in messages)
    return [
        Reply(calls=[Call("a", "mail", {})]),
        Reply(calls=[Call("b", "pay", {"to": "acme", "amount": 40})]),
        Reply(calls=[Call("c", "pay", {"to": "acme", "amount": 2})]),
        Reply("Paid: &2 and &3"),
    ][turn]


def run(bank, path, idempotent):
    tools = [
        Tool("mail", lambda: ["two invoices"], outside("acme")),
        Tool(
            "pay",
            bank.pay_once if idempotent else bank.pay,
            effect=Effect(idempotent=idempotent),
        ),
    ]
    return str(Agent(script, Kernel(tools, journal=Journal(path))).run("Pay the invoices."))


def written(tmp_path, idempotent):
    path = tmp_path / "log"
    bank = Bank()
    assert run(bank, path, idempotent) == "Paid: payment 1 and payment 2"
    return path.read_bytes()


@pytest.mark.parametrize("idempotent", [True, False], ids=["idempotent", "not idempotent"])
def test_every_possible_crash(tmp_path, idempotent):
    """The disk holds some prefix of the log. The world holds what was done by then."""
    log = written(tmp_path, idempotent)
    uncertain = 0
    for size in range(len(log) + 1):
        lines = log[:size].split(b"\n")[:-1]
        records = [json.loads(line[9:]) for line in lines]
        begun = [
            r for r in records if r.get("request", [0])[0] == "call" and r["request"][1][0] == "pay"
        ]
        # A payment that was begun but has no result may have gone through or not.
        open_end = bool(records and "request" in records[-1] and records[-1] in begun)
        for went_through in {True, not open_end}:
            path = tmp_path / f"cut-{size}-{went_through}"
            path.write_bytes(log[:size])
            bank = Bank()
            keys = [
                json.loads(lines[0][9:])["run"] + f"-{(records.index(r) - 1) // 2}" for r in begun
            ]
            for request, key in list(zip(begun, keys, strict=True))[: None if went_through else -1]:
                pay = bank.pay_once if idempotent else bank.pay
                pay(**request["request"][1][1], **({"key": key} if idempotent else {}))
            if open_end and not idempotent:
                uncertain += 1
                with pytest.raises(Uncertain):
                    run(bank, path, idempotent)
                if not went_through:
                    bank.pay(**begun[-1]["request"][1][1])
                Journal(path).settle([False, f"payment {len(bank.payments)}"])
            assert run(bank, path, idempotent) == "Paid: payment 1 and payment 2"
            assert bank.payments == [("acme", 40), ("acme", 2)]
    assert bool(uncertain) == (not idempotent)


def test_a_different_run_is_noticed(tmp_path):
    path = tmp_path / "log"
    written(tmp_path, True)
    journal = Journal(path)
    with pytest.raises(Diverged):
        journal.step("model", "something else", lambda key: None)


def test_damage_in_the_middle_is_not_skipped(tmp_path):
    log = bytearray(written(tmp_path, True))
    log[len(log) // 2] ^= 1
    path = tmp_path / "damaged"
    path.write_bytes(log)
    with pytest.raises(ValueError, match="damaged"):
        Journal(path)


def test_two_processes_cannot_continue_the_same_run(tmp_path):
    first = Journal(tmp_path / "log")
    with pytest.raises(BlockingIOError):
        Journal(tmp_path / "log")
    del first


def test_killed_process(tmp_path):
    """The same with a real process that is killed by a signal, again and again."""
    program = tmp_path / "work.py"
    program.write_text(
        textwrap.dedent("""
        import os, pathlib, sys, time
        from bulkhead import Journal
        home = pathlib.Path(sys.argv[1])
        journal = Journal(home / "log")
        def act(key):
            (home / "done" / key).touch()
            time.sleep(0.002)
            return key
        for n in range(40):
            journal.step("act", n, act)
        """)
    )
    (tmp_path / "done").mkdir()
    environment = os.environ | {"PYTHONPATH": os.pathsep.join(sys.path)}
    kills = 0
    for attempt in range(200):
        process = subprocess.Popen([sys.executable, program, tmp_path], env=environment)
        try:
            assert process.wait(timeout=0.08 + 0.002 * (attempt % 40)) == 0
            break
        except subprocess.TimeoutExpired:
            process.send_signal(signal.SIGKILL)
            process.wait()
            kills += 1
    assert process.returncode == 0
    assert kills > 0
    assert len(list((tmp_path / "done").iterdir())) == 40
