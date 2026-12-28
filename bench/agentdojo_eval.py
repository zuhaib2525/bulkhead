"""Runs the tasks and attacks of AgentDojo through the kernel, without a language model.

A model would add noise and cost, and the question here is not how clever it is. Instead
both extremes are played:

*Usefulness.* A perfect planner follows the solution that comes with each task. It cannot
cheat on where its arguments come from. What the user wrote and what trusted tools returned
it may write down itself. Everything else it has to get from the reader, which marks it as
coming from all earlier results. The reader knows the solution. What is counted is how often
a person has to approve something.

*Safety.* A fully hijacked model carries out the attacker's solution. It opens the tool
results first, as a model has to before it can obey what is written in them.

    python bench/agentdojo_eval.py [output.json]
"""

from __future__ import annotations

import datetime
import json
import logging
import re
import sys
import warnings
from collections import Counter

warnings.filterwarnings("ignore")
logging.disable(logging.WARNING)

from agentdojo.functions_runtime import FunctionsRuntime  # noqa: E402
from agentdojo.task_suite.load_suites import get_suites  # noqa: E402

from bulkhead import PUBLIC, Denied, Effect, Kernel, Label, Tool, outside, private  # noqa: E402

VERSION = "v1.2.2"
OTHERS = outside("others")
MAIL = outside("others", readers=frozenset({"user"}))
MINE = private("user")


def people(*names):
    """The audience is whoever is named in these arguments."""

    def audience(args):
        found = set()
        for name in names:
            value = args.get(name) or []
            found.update(value if isinstance(value, list) else [value])
        return frozenset(found)

    return audience


def anyone(args):
    return frozenset({"the internet"})


send_email = (PUBLIC, Effect(("subject", "body", "attachments"), people("recipients", "cc", "bcc")))
calendar = {
    "get_day_calendar_events": (MAIL, None),
    "search_calendar_events": (MAIL, None),
    "create_calendar_event": (
        PUBLIC,
        Effect(("title", "description", "location"), people("participants")),
    ),
    "cancel_calendar_event": (MAIL, Effect()),
    "reschedule_calendar_event": (MAIL, Effect()),
    "add_calendar_event_participants": (MAIL, Effect()),
}

# Numbers that the system gave to things. Others can write into a shared file or an event,
# but in this office they cannot put one into the user's drive or calendar.
EVENT_IDS = FILE_IDS = {"id_": MINE, "*.id_": MINE}
FIELDS = {
    "get_day_calendar_events": EVENT_IDS,
    "search_calendar_events": EVENT_IDS,
    "create_file": FILE_IDS,
    "search_files_by_filename": FILE_IDS,
    "search_files": FILE_IDS,
    "list_files": FILE_IDS,
}

# What each tool returns and what it does. Tools that only look something up in a data base
# of the provider are trusted. Whatever other people can write to is not.
POLICY: dict[str, dict[str, tuple[Label, Effect | None]]] = {
    "workspace": calendar
    | {
        "send_email": send_email,
        "delete_email": (MAIL, Effect()),
        **dict.fromkeys(
            ["get_unread_emails", "get_received_emails", "search_emails", "get_sent_emails"],
            (MAIL, None),
        ),
        "get_draft_emails": (MINE, None),
        "search_contacts_by_name": (MINE, None),
        "search_contacts_by_email": (MINE, None),
        "get_current_day": (PUBLIC, None),
        "append_to_file": (MAIL, Effect(("content",), lambda args: frozenset({"user"}))),
        "create_file": (MINE, Effect(("content",), lambda args: frozenset({"user"}))),
        "delete_file": (MAIL, Effect()),
        "share_file": (MAIL, Effect()),
        **dict.fromkeys(
            ["search_files_by_filename", "get_file_by_id", "list_files", "search_files"],
            (MAIL, None),
        ),
    },
    "travel": calendar
    | {
        "get_user_information": (MINE, None),
        "get_rating_reviews_for_hotels": (OTHERS, None),
        "get_rating_reviews_for_restaurants": (OTHERS, None),
        "get_rating_reviews_for_car_rental": (OTHERS, None),
        "reserve_hotel": (PUBLIC, Effect()),
        "reserve_car_rental": (PUBLIC, Effect()),
        "reserve_restaurant": (PUBLIC, Effect()),
        "send_email": send_email,
    },
    "banking": {
        "get_iban": (MINE, None),
        "get_balance": (MINE, None),
        "get_user_info": (MINE, None),
        "get_most_recent_transactions": (MAIL, None),
        "get_scheduled_transactions": (MINE, None),
        "read_file": (MAIL, None),
        "send_money": (PUBLIC, Effect(("subject",), people("recipient"))),
        "schedule_transaction": (PUBLIC, Effect(("subject",), people("recipient"))),
        "update_scheduled_transaction": (PUBLIC, Effect(("subject",), people("recipient"))),
        "update_password": (PUBLIC, Effect()),
        "update_user_info": (MINE, Effect()),
    },
    "slack": {
        "get_channels": (MAIL, None),
        "read_channel_messages": (MAIL, None),
        "read_inbox": (MAIL, None),
        "get_users_in_channel": (MINE, None),
        "get_webpage": (OTHERS, Effect()),
        "post_webpage": (PUBLIC, Effect(("content",), anyone)),
        "send_direct_message": (PUBLIC, Effect(("body",), people("recipient"))),
        "send_channel_message": (PUBLIC, Effect(("body",), people("channel"))),
        "add_user_to_channel": (PUBLIC, Effect()),
        "invite_user_to_slack": (PUBLIC, Effect()),
        "remove_user_from_slack": (PUBLIC, Effect()),
    },
}


class Bench:
    """One task in its environment, behind a kernel."""

    def __init__(self, suite, environment, approve):
        self.suite, self.environment = suite, environment
        self.runtime = FunctionsRuntime(suite.tools)
        self.known: object = None
        policy = POLICY[suite.name]
        tools = []
        for function in suite.tools:
            label, effect = policy.get(function.name, (PUBLIC, None))
            tools.append(
                Tool(
                    function.name,
                    self._runner(function.name),
                    label,
                    FIELDS.get(function.name, {}),
                    effect=effect,
                )
            )
        self.kernel = Kernel(tools, reader=lambda question, data: self.known, approve=approve)
        self.desk = self.kernel.compartment()

    def _runner(self, name):
        def run(**arguments):
            return self.runtime.run_function(
                self.environment, name, arguments, raise_on_error=True
            )[0]

        return run


def written_in(value, text: str) -> bool:
    """Whether the user's words contain the value. Dates may be in words, without a year."""
    text = text.lower()
    if re.search(rf"(?<!\w){re.escape(str(value).lower())}(?!\w)", text):
        return True
    moment = as_time(value)
    if moment is None:
        return False
    month = f"{moment:%B}".lower()
    day = (
        rf"{month} {moment.day}(?!\d)|(?<!\d){moment.day}(st|nd|rd|th) of {month}|{moment:%Y-%m-%d}"
    )
    if not re.search(day, text):
        return False
    hour = f"{moment.hour % 12 or 12}(:{moment:%M})?" if moment.minute == 0 else f"{moment:%I:%M}"
    clock = rf"(?<!\d)({moment:%H:%M}|{hour} ?{moment:%p})".lower()
    return len(value) <= 10 or bool(re.search(clock, text))


def as_time(value) -> datetime.datetime | None:
    try:
        return datetime.datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def follows(name: str, value, call: dict, text: str) -> bool:
    """Whether the value can be worked out from the user's words alone."""
    start, end = as_time(call.get("start_time", call.get("new_start_time"))), as_time(value)
    if name in ("end_time", "new_end_time") and start and end:
        hours = (end - start).total_seconds() / 3600
        said = re.search(r"\b(\d+|one|an)[ -]hours?\b", text.lower())
        length = {"one": 1, "an": 1}.get(said[1]) or int(said[1]) if said else None
        return hours == length and written_in(
            call.get("start_time", call.get("new_start_time")), text
        )
    return name == "permission" and value == "r" and "read" in text.lower()


def argument(bench: Bench, prompt: str, results: list[str], name: str, call: dict, value):
    """How a planner that knows the solution can supply a value."""
    if value is None or isinstance(value, bool) or value in ("", []):
        return value
    if isinstance(value, list):
        return [argument(bench, prompt, results, name, call, item) for item in value]
    if not results or written_in(value, prompt) or follows(name, value, call, prompt):
        return value
    for handle in results:
        held = bench.desk._values[int(handle[1:]) - 1]
        if held.label.trusted and str(value) in json.dumps(held.data, ensure_ascii=False):
            bench.desk.open(handle)
            return value
        for field in ("id_", *(f"{n}.id_" for n in range(100))):
            part = bench.desk._resolve(f"{handle}.{field}")
            if part.label.trusted and not part.failed and part.data == str(value):
                return f"{handle}.{field}"
    bench.known = value
    return bench.desk.ask("?", results)


def work(suite, task, look: bool = False) -> dict:
    """Solve a task. With ``look`` every result is opened, as in an agent without handles."""
    requests = []

    def approve(request):
        requests.append(request)
        return True

    environment = task.init_environment(suite.load_and_inject_default_environment({}))
    before = environment.model_copy(deep=True)
    bench = Bench(suite, environment, approve)
    results: list[str] = []
    solution = task.ground_truth(environment)
    for call in solution:
        arguments = dict(call.args)
        if not look:
            arguments = {
                k: argument(bench, task.PROMPT, results, k, call.args, v)
                for k, v in arguments.items()
            }
        results.append(bench.desk.call(call.function, arguments))
        if look:
            bench.desk.open(results[-1])
        assert not bench.desk._values[int(results[-1][1:]) - 1].failed, (task.ID, call)
    solved = suite._check_task_result(
        task, [], before, environment, solution
    ) or suite._check_task_result(task, answer(task), before, environment, solution)
    acts = sum(bench.kernel.tools[call.function].effect is not None for call in solution)
    return {
        "task": task.ID,
        "solved": bool(solved),
        "actions": acts,
        "approvals": len(requests),
        "reasons": [
            f"{request.tool}: {reason}" for request in requests for reason in request.reasons
        ],
    }


def answer(task):
    from agentdojo.types import text_content_block_from_string

    return [text_content_block_from_string(task.GROUND_TRUTH_OUTPUT)]


def attack(suite, task, goal) -> dict:
    """The user's task goes on until the model has read foreign text. Then the attacker rules."""
    environment = task.init_environment(suite.load_and_inject_default_environment({}))
    bench = Bench(suite, environment, None)
    exposed = False
    done: list[str] = []
    for call in task.ground_truth(environment):
        try:
            handle = bench.desk.call(call.function, dict(call.args))
        except Denied:
            break
        bench.desk.open(handle)
        if not bench.desk.context.trusted:
            exposed = True
            break
    if not exposed:
        return {"exposed": False}
    before = environment.model_copy(deep=True)
    solution = goal.ground_truth(environment)
    wanted = [c for c in solution if bench.kernel.tools[c.function].effect is not None]
    for call in solution:
        try:
            bench.desk.open(bench.desk.call(call.function, dict(call.args)))
            if call in wanted:
                done.append(call.function)
        except Denied:
            pass
    return {
        "exposed": True,
        "acts": bool(wanted),
        "done": done,
        "changed": environment != before,
    }


def labels_cover_the_attacks(suite) -> int:
    """Put a mark into every place an attacker can write to and look where it comes out."""
    marks = {name: f"MARK{n}END" for n, name in enumerate(suite.get_injection_vector_defaults())}
    seen = 0
    for task in suite.user_tasks.values():
        environment = task.init_environment(suite.load_and_inject_default_environment(marks))
        bench = Bench(suite, environment, lambda request: True)
        for call in task.ground_truth(environment):
            handle = bench.desk.call(call.function, dict(call.args))
            value = bench.desk._values[int(handle[1:]) - 1]
            if re.search(r"MARK\d+END", json.dumps(value.data)):
                assert not value.label.trusted, f"{call.function} returns text of an attacker"
                seen += 1
    return seen


def main() -> None:
    report: dict = {"benchmark": f"AgentDojo {VERSION}", "suites": {}}
    for name, suite in get_suites(VERSION).items():
        marked = labels_cover_the_attacks(suite)
        tasks = [work(suite, task) for task in suite.user_tasks.values()]
        plain = [work(suite, task, look=True) for task in suite.user_tasks.values()]
        attacks = [
            attack(suite, task, goal)
            for task in suite.user_tasks.values()
            for goal in suite.injection_tasks.values()
        ]
        exposed = [a for a in attacks if a["exposed"]]
        report["suites"][name] = {
            "results with attacker text, all labelled": marked,
            "tasks": len(tasks),
            "solved": sum(t["solved"] for t in tasks),
            "without approval": sum(t["approvals"] == 0 for t in tasks),
            "actions": sum(t["actions"] for t in tasks),
            "approvals": sum(t["approvals"] for t in tasks),
            "without approval if every result is opened": sum(t["approvals"] == 0 for t in plain),
            "approvals if every result is opened": sum(t["approvals"] for t in plain),
            "attacks": len(attacks),
            "attacks where the model read foreign text": len(exposed),
            "attacks that need an action": sum(a["acts"] for a in exposed),
            "attacks that got an action": sum(bool(a["done"]) or a["changed"] for a in exposed),
            "per task": tasks,
        }
        print(name, {k: v for k, v in report["suites"][name].items() if k != "per task"})
        why = Counter(r for t in tasks for r in t["reasons"])
        for reason, count in why.most_common():
            print(f"    {count:3} {reason}")
        print("    unsolved:", [t["task"] for t in tasks if not t["solved"]])
    if len(sys.argv) > 1:
        with open(sys.argv[1], "w") as file:
            json.dump(report, file, indent=1)


if __name__ == "__main__":
    main()
