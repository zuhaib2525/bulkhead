"""A log that lets a run continue after a crash without doing anything twice.

Every answer from outside, whether from a tool, a model or a person, is written down
before it is used. A restarted run makes the same requests again and gets the written
answers until it reaches the point where the log ends.
"""

from __future__ import annotations

import fcntl
import json
import os
import uuid
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import IO, Any


class Diverged(Exception):
    """The restarted run did something else than the one in the log."""


class Uncertain(Exception):
    """The run stopped while an action was in progress, and it may or may not have happened."""


class Journal:
    """Requests and results in the order they happened, one line each.

    A request is on disk before its action starts. A log that ends in a request therefore
    means that the action may have happened. It is repeated if that does no harm, and
    otherwise the run stops with Uncertain until somebody calls ``settle``.

    Without a path the journal is kept in memory only.
    """

    def __init__(self, path: str | os.PathLike | None = None):
        self.run = uuid.uuid4().hex
        self._steps: list[dict] = []
        self._position = 0
        self._file: IO[bytes] | None = None
        if path is not None:
            self._open(Path(path))

    def step(
        self, kind: str, request: Any, action: Callable[[str], Any], repeatable: bool = True
    ) -> Any:
        """Do something once, or return what came of it in an earlier run.

        ``action`` receives a key that stays the same when it is repeated.
        """
        request = plain([kind, request])
        if self._position == len(self._steps):
            self._append({"request": request})
            self._steps.append({"request": request})
        else:
            step = self._steps[self._position]
            if step["request"] != request:
                raise Diverged(f"the log has {step['request']}, but this run wants {request}")
            if "result" not in step and not repeatable:
                raise Uncertain(f"it is not known whether this was done: {request}")
        step = self._steps[self._position]
        if "result" not in step:
            # What the first run sees is what a restarted run would read back.
            result = plain(action(f"{self.run}-{self._position}"))
            self._append({"result": result})
            step["result"] = result
        self._position += 1
        return step["result"]

    def settle(self, result: Any) -> None:
        """Record the outcome of an uncertain action after somebody has looked into it."""
        if not self._steps or "result" in self._steps[-1]:
            raise ValueError("the journal does not end in an uncertain action")
        self._append({"result": plain(result)})
        self._steps[-1]["result"] = plain(result)

    def _append(self, record: dict) -> None:
        if self._file is not None:
            text = json.dumps(record).encode()
            self._file.write(b"%08x %s\n" % (zlib.crc32(text), text))
            self._file.flush()
            os.fsync(self._file.fileno())

    def _open(self, path: Path) -> None:
        file = self._file = path.open("ab")
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        content = path.read_bytes()
        good, records = 0, []
        for line in content.splitlines(keepends=True):
            checksum, _, text = line[:-1].partition(b" ")
            if not line.endswith(b"\n") or checksum != b"%08x" % zlib.crc32(text):
                break
            records.append(json.loads(text))
            good += len(line)
        if b"\n" in content[good:-1]:
            raise ValueError(f"{path} is damaged before its last record")
        # An incomplete last line was never followed by anything, so it can go.
        file.truncate(good)
        if not records:
            self._append({"run": self.run})
            directory = os.open(path.parent, os.O_RDONLY)
            os.fsync(directory)
            os.close(directory)
            return
        self.run = records[0]["run"]
        for record in records[1:]:
            if "request" in record:
                self._steps.append(record)
            else:
                self._steps[-1].update(record)


def plain(value: Any) -> Any:
    """The value as JSON would give it back."""
    return json.loads(json.dumps(value, default=convert))


def convert(value: Any) -> Any:
    if isinstance(value, (set, frozenset)):
        return sorted(value)
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    return str(value)
