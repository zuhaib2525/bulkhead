"""Connects a model to a compartment."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .kernel import Compartment, Denied, Kernel, Mistake, Value, text

RULES = """\
You work for the user with tools. A tool result comes back as a handle such as &3, and you \
do not see what is inside. Write a handle as an argument to pass the data on, or &3.0.name \
for a part of it.

If you have to know what a handle holds, ask first gets you an answer as another handle, \
and delegate gives the handle to an assistant who reports back in a handle. Open shows you \
the data. When it was written by outsiders, opening it means that a person has to approve \
everything you do from then on, so open such data only when the work is done.

Finish with a message to the user. Handles in it are replaced by what they hold."""

STRING = {"type": "string"}
HANDLES = {"type": "array", "items": STRING}


def schema(name: str, description: str, properties: Mapping[str, Any]) -> dict:
    parameters = {
        "type": "object",
        "properties": dict(properties),
        "required": list(properties),
    }
    return {"name": name, "description": description, "parameters": parameters}


BUILT_IN = [
    schema("open", "Show the data behind a handle.", {"handle": STRING}),
    schema(
        "ask",
        "Get an answer to a question about some data, as a new handle.",
        {"question": STRING, "handles": HANDLES},
    ),
    schema(
        "delegate",
        "Give a task and some data to an assistant with the same tools. "
        "The assistant's report comes back as a handle.",
        {"task": STRING, "handles": HANDLES},
    ),
]
NEEDED = {tool["name"]: set(tool["parameters"]["properties"]) for tool in BUILT_IN}


@dataclass(frozen=True)
class Call:
    id: str
    name: str
    arguments: Mapping[str, Any]


@dataclass(frozen=True)
class Reply:
    text: str = ""
    calls: Sequence[Call] = ()


Model = Callable[[list[dict], list[dict]], Reply]


@dataclass(frozen=True)
class Answer:
    """The final message. Text that outsiders may have written is marked by its label.

    An application should not turn links or images in such text into requests, since
    loading them tells their server something.
    """

    parts: Sequence[Value]

    def __str__(self) -> str:
        return "".join(text(part.data) for part in self.parts)


class OutOfTurns(Exception):
    pass


class Agent:
    def __init__(self, model: Model, kernel: Kernel, *, turns: int = 30, depth: int = 2):
        self.model = model
        self.kernel = kernel
        self.turns = turns
        self.depth = depth
        self.schemas = [
            {"name": t.name, "description": t.description, "parameters": dict(t.parameters)}
            for t in kernel.tools.values()
        ] + BUILT_IN

    def run(self, task: str) -> Answer:
        desk = self.kernel.compartment()
        return Answer(desk.compose(self._work(desk, task, self.depth)))

    def _work(self, desk: Compartment, task: str, depth: int) -> str:
        """Let the model work until it writes a message instead of calling a tool."""
        messages: list[dict] = [
            {"role": "system", "content": RULES},
            {"role": "user", "content": task},
        ]
        for _ in range(self.turns):
            reply = self._think(messages)
            messages.append({"role": "assistant", "content": reply.text, "calls": reply.calls})
            if not reply.calls:
                try:
                    desk.compose(reply.text)
                    return reply.text
                except Mistake as mistake:
                    messages.append({"role": "user", "content": f"[{mistake}]"})
            for call in reply.calls:
                content = self._act(desk, call, depth)
                messages.append({"role": "tool", "id": call.id, "content": content})
        raise OutOfTurns(f"no answer after {self.turns} turns")

    def _think(self, messages: list[dict]) -> Reply:
        def ask(key: str) -> dict:
            reply = self.model(messages, self.schemas)
            return {"text": reply.text, "calls": [vars(call) for call in reply.calls]}

        # Writing out the conversation every time would make the journal grow quadratically.
        digest = hashlib.sha256(json.dumps(messages, default=vars).encode()).hexdigest()
        reply = self.kernel.journal.step("model", digest, ask)
        return Reply(reply["text"], [Call(**call) for call in reply["calls"]])

    def _act(self, desk: Compartment, call: Call, depth: int) -> str:
        arguments = call.arguments
        try:
            expected = NEEDED.get(call.name, set())
            if not expected <= arguments.keys():
                raise Mistake(f"{call.name} needs {', '.join(sorted(expected))}")
            if call.name == "open":
                return json.dumps(desk.open(arguments["handle"]), ensure_ascii=False)
            if call.name == "ask":
                return desk.ask(arguments["question"], arguments["handles"])
            if call.name == "delegate":
                return self._delegate(desk, arguments["task"], arguments["handles"], depth)
            return desk.call(call.name, arguments)
        except Denied as denied:
            return f"[{denied}]"
        except Mistake as mistake:
            return f"[{mistake}]"

    def _delegate(self, desk: Compartment, task: str, handles: Sequence[str], depth: int) -> str:
        if depth == 0:
            raise Mistake("an assistant at this level cannot delegate")
        child = desk.spawn()
        given = [desk.give(child, handle) for handle in handles]
        if given:
            task = f"{task}\n\nYou were given {', '.join(given)}."
        try:
            report = self._work(child, task, depth - 1)
        except OutOfTurns as error:
            report = f"[{error}]"
        return desk.collect(child, report)
