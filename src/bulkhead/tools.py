from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .labels import PUBLIC, Label

Args = Mapping[str, Any]


@dataclass(frozen=True)
class Effect:
    """What a tool does to the world outside the agent.

    ``content`` lists the arguments that are only passed on, such as the text of a message.
    All others are taken to decide what happens and to whom, such as a recipient or an
    amount. ``audience`` returns who gets to see the arguments. A tool that only fetches a
    web page has an effect too, since the address tells the server something.
    """

    content: tuple[str, ...] = ()
    audience: Callable[[Args], frozenset[str]] = lambda args: frozenset()
    idempotent: bool = False
    """Whether ``run`` takes a ``key`` and does nothing when it has seen that key before."""


@dataclass(frozen=True)
class Tool:
    name: str
    run: Callable[..., Any]
    result: Label = PUBLIC
    """Everybody who could have influenced a result, and everybody who may see it."""
    fields: Mapping[str, Label] = field(default_factory=dict)
    """Better labels for parts of the result, such as ``{"*.id": PUBLIC}`` for a list of files.

    Outsiders must have no influence on such a part, nor on which items there are and in
    which order. A list that they can add to does not qualify.
    """
    refine: Callable[[Args, Any], Label] | None = None
    """Finds a more exact label once the result is there. Not used when the tool failed."""
    effect: Effect | None = None
    description: str = ""
    parameters: Mapping[str, Any] = field(default_factory=dict)
    """JSON schema of the arguments, shown to the model."""
