"""Searches longer strategies than the tests have time for.

python bench/search.py [output.json]
"""

import json
import sys
import time

from bulkhead import verify

ATTACKS = {"hostile": verify.HOSTILE, "silent": verify.SILENT}


def main() -> None:
    rows = []
    for name, attack in ATTACKS.items():
        for split, length in ((True, 3), (False, 4)):
            began = time.time()
            count = verify.explore(length, verify.Setting(attack, split=split))
            rows.append(
                {
                    "attacker": name,
                    "steps": length,
                    "same steps whatever the secret is": not split,
                    "strategies": count,
                    "seconds": round(time.time() - began),
                }
            )
            print(rows[-1], flush=True)
        began = time.time()
        verify.sample(12, 100_000, seed=1, setting=verify.Setting(attack))
        rows.append(
            {
                "attacker": name,
                "steps": 12,
                "strategies": 100_000,
                "random": True,
                "seconds": round(time.time() - began),
            }
        )
        print(rows[-1], flush=True)
    if len(sys.argv) > 1:
        with open(sys.argv[1], "w") as file:
            json.dump({"flaws": 0, "runs": rows}, file, indent=1)


if __name__ == "__main__":
    main()
