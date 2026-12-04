"""Between Harbor and ReviewBench's judge (standard library only; run.sh calls it in the bench container).

  tasks.py test-set <reviewbench-dir>          the test set's 25 PRs as Harbor task-name patterns, one per line
  tasks.py collect <job-dir> <findings-dir>    each trial's findings.json, as the judge's input: <pr_key>.json

Harbor runs reviewers with verification off, so a trial's only output is its artifact
(/work/out/findings.json, under <trial>/artifacts/). The judge reads a folder of such files, one per PR.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def pr_key(pr: dict) -> str:
    """ReviewBench's prKey (scripts/lib/types.ts): owner_repo_<number>-<head[:8]>."""
    repo = pr["repo"].replace("https://github.com/", "").replace("/", "_", 1)
    return f"{repo}_{pr['pr_number']}-{pr['head'][:8]}"


def patterns_for_test_set(reviewbench_dir: Path) -> list[str]:
    prs = json.loads((reviewbench_dir / "corpus/test/test.json").read_text())
    return [f"*rb-public-{pr_key(pr)}" for pr in prs]


def collect(job_dir: Path, out_dir: Path) -> tuple[list[str], list[str]]:
    """Copy each trial's findings to out_dir/<pr_key>.json. Returns (collected keys, problems)."""
    trials = sorted(p.parent for p in job_dir.glob("*/result.json"))
    if not trials:
        raise SystemExit(f"no trials in {job_dir}")
    out_dir.mkdir(parents=True, exist_ok=True)
    collected: list[str] = []
    problems: list[str] = []
    for trial in trials:
        found = sorted((trial / "artifacts").rglob("findings.json"))
        if not found:
            result = json.loads((trial / "result.json").read_text())
            why = (result.get("exception_info") or {}).get("exception_type") or "no findings.json"
            problems.append(f"{trial.name}: {why}")
            continue
        try:
            output = json.loads(found[0].read_text())
            key = pr_key(output["pr"])
            if not isinstance(output.get("findings"), list):
                raise ValueError("findings is not a list")
        except (ValueError, KeyError, TypeError) as exc:
            problems.append(f"{trial.name}: unreadable findings ({exc})")
            continue
        if key in collected:
            problems.append(f"{trial.name}: a second attempt at {key} (collect one round per folder: use -k 1)")
            continue
        (out_dir / f"{key}.json").write_text(json.dumps(output, indent=2) + "\n")
        collected.append(key)
    return collected, problems


def main(argv: list[str]) -> int:
    if len(argv) == 3 and argv[1] == "test-set":
        print("\n".join(patterns_for_test_set(Path(argv[2]))))
        return 0
    if len(argv) == 4 and argv[1] == "collect":
        collected, problems = collect(Path(argv[2]), Path(argv[3]))
        print(f"collected {len(collected)} PRs into {argv[3]}")
        for problem in problems:
            print(f"  missing: {problem}")
        return 0 if collected else 1
    print(__doc__, file=sys.stderr)
    return 64


if __name__ == "__main__":
    sys.exit(main(sys.argv))
