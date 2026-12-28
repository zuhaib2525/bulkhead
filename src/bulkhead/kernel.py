"""The part that has to be right.

A compartment is one conversation with a model. The model never holds data directly. A
tool call gives it a handle such as ``&3``, which it can pass on without seeing what is
inside. Opening a handle shows the data and marks the whole conversation with its label.
From then on the model may be under the control of whoever wrote that data, and every
decision it makes is treated that way.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .journal import Journal
from .labels import PUBLIC, Label
from .tools import Tool

REFERENCE = re.compile(r"&(\d+)((?:\.\w+)*)")


@dataclass(frozen=True)
class Value:
    data: Any
    label: Label
    failed: bool = False
    """There is no such data, and ``data`` says why."""
    fields: tuple[tuple[tuple[str, ...], Label], ...] = ()
    """Paths to parts that have a label of their own."""


@dataclass(frozen=True)
class Request:
    """A call that the rules do not allow by themselves, for a person to decide."""

    tool: str
    arguments: Mapping[str, Any]
    reasons: tuple[str, ...]


Approver = Callable[[Request], bool]
Reader = Callable[..., Any]  # reader(question=..., data=[...])


class Denied(Exception):
    """The call was refused."""


class Mistake(Exception):
    """The model wrote something that makes no sense, whatever the data is.

    The message can be shown to the model. That of any other exception cannot.
    """


class Kernel:
    """Tools, approvals and the journal shared by all compartments of one run.

    ``reader`` answers a question about some data. It is usually a second model without
    tools. ``approve`` decides about calls that need a person, and without it they are
    refused.
    """

    def __init__(
        self,
        tools: Sequence[Tool],
        *,
        reader: Reader | None = None,
        approve: Approver | None = None,
        journal: Journal | None = None,
    ):
        self.tools = {tool.name: tool for tool in tools}
        if len(self.tools) != len(tools):
            raise ValueError("two tools have the same name")
        self.reader = reader
        self.approve = approve
        self.journal = journal or Journal()

    def compartment(self, context: Label = PUBLIC) -> Compartment:
        return Compartment(self, context)


class Compartment:
    def __init__(self, kernel: Kernel, context: Label):
        self.kernel = kernel
        self.context = context
        self._values: list[Value] = []

    def call(self, name: str, arguments: Mapping[str, Any]) -> str:
        """Run a tool and return a handle to its result.

        Failures of the tool stay behind the handle, because even the fact that something
        failed can be a message from an attacker.
        """
        if (tool := self.kernel.tools.get(name)) is None:
            raise Mistake(f"there is no tool {name}")
        resolved = {key: self._resolve(argument) for key, argument in arguments.items()}
        plain = {key: value.data for key, value in resolved.items()}
        label = self.context
        for value in resolved.values():
            label |= value.label

        if tool.effect is not None:
            reasons, blame = self._objections(tool, resolved)
            if reasons and not self._approved(Request(name, plain, tuple(reasons))):
                # The refusal depends on labels, and those depend on data. The model
                # learns from it, so it counts as having looked.
                self.context |= blame
                raise Denied(f"{name} was not allowed")
        if any(value.failed for value in resolved.values()):
            return self._store(Value("[not run, because an argument is missing]", label, True))

        repeatable = tool.effect is None or tool.effect.idempotent
        keyed = tool.effect is not None and tool.effect.idempotent
        failed, result = self.kernel.journal.step(
            "call",
            [name, plain],
            lambda key: attempt(tool.run, plain | {"key": key} if keyed else plain),
            repeatable,
        )
        origin = tool.refine(plain, result) if tool.refine and not failed else tool.result
        fields = tuple((tuple(p.split(".")), label | own) for p, own in tool.fields.items())
        return self._store(Value(result, label | origin, failed, () if failed else fields))

    def ask(self, question: str, handles: Sequence[str]) -> str:
        """Let the reader answer a question about data that this model has not seen."""
        reader = self.kernel.reader
        if reader is None:
            raise Mistake("there is nobody to ask")
        inputs = [self._resolve(handle) for handle in handles]
        label = self.context
        for value in inputs:
            label |= value.label
        data = [value.data for value in inputs]
        failed, answer = self.kernel.journal.step(
            "ask",
            [question, data],
            lambda key: attempt(reader, {"question": question, "data": data}),
        )
        return self._store(Value(answer, label, failed))

    def open(self, handle: str) -> Any:
        """Show the data to the model, which marks everything the model does from now on."""
        value = self._resolve(handle, strict=True)
        self.context |= value.label
        return value.data

    def spawn(self) -> Compartment:
        """A separate conversation that can open things without marking this one."""
        return Compartment(self.kernel, self.context)

    def give(self, child: Compartment, handle: str) -> str:
        """Pass a value to a child, which gets its own handle for it."""
        value = self._resolve(handle, strict=True)
        return child._store(Value(value.data, value.label | self.context, value.failed))

    def compose(self, text: str) -> list[Value]:
        """Split a message into what the model wrote and the data behind the handles in it."""
        parts, end = [], 0
        for match in REFERENCE.finditer(text):
            if match.start() > end:
                parts.append(Value(text[end : match.start()], self.context))
            value = self._resolve(match[0])
            parts.append(Value(value.data, value.label | self.context, value.failed))
            end = match.end()
        if end < len(text) or not parts:  # Saying nothing is saying something, too.
            parts.append(Value(text[end:], self.context))
        return parts

    def collect(self, child: Compartment, report: str) -> str:
        """Take back what a child wrote, marked with everything the child has seen."""
        parts = child.compose(report)
        whole = parts[0].data if len(parts) == 1 else "".join(text(part.data) for part in parts)
        value = combine(whole, parts)
        return self._store(Value(value.data, value.label | self.context, value.failed))

    def _objections(self, tool: Tool, resolved: Mapping[str, Value]) -> tuple[list[str], Label]:
        assert tool.effect is not None
        reasons, blame = [], PUBLIC
        if not self.context.trusted:
            reasons.append(f"the decision was influenced by {names(self.context.sources)}")
            blame |= self.context
        failed, audience = attempt(
            tool.effect.audience, {"args": {key: value.data for key, value in resolved.items()}}
        )
        for key, value in resolved.items():
            if value.label.trusted:
                # The user may send private data anywhere. What must not happen is that an
                # outsider has a say in which private data leaves.
                continue
            origin = names(value.label.sources)
            if key not in tool.effect.content:
                reasons.append(f"{key} comes from {origin}")
            elif value.label.readers is not None and (failed or not value.label.allows(audience)):
                reasons.append(f"{key} mixes private data with text from {origin}")
            else:
                continue
            blame |= value.label
        return reasons, blame

    def _approved(self, request: Request) -> bool:
        approve = self.kernel.approve
        if approve is None:
            return False
        return self.kernel.journal.step(
            "approve",
            [request.tool, request.arguments, request.reasons],
            lambda key: approve(request),
        )

    def _store(self, value: Value) -> str:
        self._values.append(value)
        return f"&{len(self._values)}"

    def _resolve(self, argument: Any, strict: bool = False) -> Value:
        """Replace handles by their data, also inside lists and objects.

        ``&2.0.sender`` takes a part of a value. It keeps the label of the whole, because
        the rest of a list decides what its first element is, unless the tool says otherwise.
        """
        if isinstance(argument, str):
            if match := REFERENCE.fullmatch(argument):
                index = int(match[1])
                if not 1 <= index <= len(self._values):
                    raise Mistake(f"there is no value {argument}")
                value = self._values[index - 1]
                for part in match[2].split(".")[1:]:
                    value = pick(value, part)
                return value
            if not strict:
                return Value(argument, PUBLIC)
        if strict:
            raise Mistake(f"{argument!r} is not a handle")
        if isinstance(argument, Mapping):
            parts = {key: self._resolve(item) for key, item in argument.items()}
            return combine({key: part.data for key, part in parts.items()}, parts.values())
        if isinstance(argument, (list, tuple)):
            items = [self._resolve(item) for item in argument]
            return combine([item.data for item in items], items)
        return Value(argument, PUBLIC)


def combine(data: Any, parts: Iterable[Value]) -> Value:
    label, failed = PUBLIC, False
    for part in parts:
        label |= part.label
        failed |= part.failed
    return Value(data, label, failed)


def pick(value: Value, part: str) -> Value:
    if value.failed:
        return value
    try:
        data = value.data[int(part) if isinstance(value.data, list) else part]
    except (KeyError, IndexError, TypeError, ValueError):
        return Value(f"[there is no {part}]", value.label, True)
    fields = [(path[1:], label) for path, label in value.fields if path[0] in ("*", part)]
    own = [label for path, label in fields if not path]
    return Value(data, own[0] if own else value.label, fields=tuple(f for f in fields if f[0]))


def attempt(run: Callable[..., Any], arguments: Mapping[str, Any]) -> tuple[bool, Any]:
    try:
        return False, run(**arguments)
    except Exception as error:  # Anything that got out would tell the model something.
        return True, f"[failed: {type(error).__name__}: {error}]"


def text(data: Any) -> str:
    return data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)


def names(sources: frozenset[str]) -> str:
    return ", ".join(sorted(sources))
