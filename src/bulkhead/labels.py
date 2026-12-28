from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Label:
    """Where a piece of data came from and who may see it.

    ``sources`` names the outside parties who could have influenced the data. Empty means
    that only the user and the operator did. ``readers`` names those who may learn it, and
    None means anyone.
    """

    sources: frozenset[str] = frozenset()
    readers: frozenset[str] | None = None

    @property
    def trusted(self) -> bool:
        return not self.sources

    def __or__(self, other: Label) -> Label:
        """The label of anything computed from both: every source, only common readers."""
        if self.readers is None:
            readers = other.readers
        elif other.readers is None:
            readers = self.readers
        else:
            readers = self.readers & other.readers
        return Label(self.sources | other.sources, readers)

    def allows(self, audience: frozenset[str]) -> bool:
        return self.readers is None or audience <= self.readers


PUBLIC = Label()


def private(*readers: str) -> Label:
    return Label(readers=frozenset(readers))


def outside(*sources: str, readers: frozenset[str] | None = None) -> Label:
    return Label(frozenset(sources), readers)
