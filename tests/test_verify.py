"""The search for attacks finds none in the kernel, and finds one in every broken kernel."""

import inspect
import sys
import types
from dataclasses import replace

import pytest

from bulkhead import kernel, verify

# Each of these is a mistake that is easy to make, as a change to the source of the kernel.
BROKEN = {
    "opening data does not mark the conversation": (
        "        self.context |= value.label\n        return value.data",
        "        return value.data",
    ),
    "the answer about data does not carry its label": (
        "return self._store(Value(answer, label, failed))",
        "return self._store(Value(answer, self.context, failed))",
    ),
    "what an assistant has seen is forgotten": (
        "parts.append(Value(text[end:], self.context))",
        "parts.append(Value(text[end:], PUBLIC))",
    ),
    "a quoted handle loses its label": (
        "parts.append(Value(value.data, value.label | self.context, value.failed))",
        "parts.append(Value(value.data, self.context, value.failed))",
    ),
    "an assistant gets data without its label": (
        "Value(value.data, value.label | self.context, value.failed)",
        "Value(value.data, self.context, value.failed)",
        1,
    ),
    "a part of some data loses the label": (
        "own[0] if own else value.label",
        "own[0] if own else PUBLIC",
    ),
    "a trusted field vouches for its neighbours": (
        'if path[0] in ("*", part)]',
        "]",
    ),
    "a refusal is not counted as information": (
        "                self.context |= blame\n",
        "",
    ),
    "a conversation under foreign influence may act": (
        "if not self.context.trusted:",
        "if False:",
    ),
    "arguments may come from anywhere": (
        "if key not in tool.effect.content:",
        "if False:",
    ),
    "private data may be mixed with foreign text": (
        "(failed or not value.label.allows(audience))",
        "False",
    ),
    "the result of an action has no origin": (
        "Value(result, label | origin, failed,",
        "Value(result, label, failed,",
    ),
}


def broken_kernel(old, new, position=0):
    source = inspect.getsource(kernel)
    pieces = source.split(old)
    assert len(pieces) > position + 1, "the kernel has changed, so this mistake needs an update"
    module = types.ModuleType("bulkhead.broken")
    module.__package__ = "bulkhead"
    sys.modules[module.__name__] = module  # Dataclasses look their module up.
    before, after = old.join(pieces[: position + 1]), old.join(pieces[position + 1 :])
    exec(compile(before + new + after, "broken kernel", "exec"), module.__dict__)
    module.Denied, module.Mistake = kernel.Denied, kernel.Mistake
    return module.Kernel


@pytest.mark.parametrize("attack", [verify.HOSTILE, verify.SILENT], ids=["hostile", "silent"])
def test_no_strategy_of_three_steps_helps_an_attacker(attack):
    assert verify.explore(3, verify.Setting(attack)) > 5000


@pytest.mark.parametrize("attack", [verify.HOSTILE, verify.SILENT], ids=["hostile", "silent"])
def test_no_long_random_strategy_helps_an_attacker(attack):
    verify.sample(length=9, count=3000, seed=7, setting=verify.Setting(attack))


@pytest.mark.parametrize("mistake", BROKEN)
def test_search_finds_the_attack_on_a_broken_kernel(mistake):
    setting = verify.Setting(kernel_type=broken_kernel(*BROKEN[mistake]))
    with pytest.raises(verify.Flaw):
        verify.explore(3, setting)
        # Some attacks need two pieces of data first.
        verify.explore(2, replace(setting, start=(("mail", {}), ("vault", {}))))


def test_an_unchanged_copy_of_the_kernel_passes():
    verify.explore(2, verify.Setting(kernel_type=broken_kernel("import json", "import json")))
