"""python -m pytest -q bench/"""

import json

import pytest

from tasks import collect, pr_key, patterns_for_test_set

PR = {"repo": "https://github.com/axios/axios", "pr_number": 10836, "base": "a" * 40, "head": "9cd706cc" + "0" * 32}


def trial(job, name, findings=None, exception=None):
    folder = job / name
    (folder / "artifacts" / "work" / "out").mkdir(parents=True)
    (folder / "result.json").write_text(json.dumps({"exception_info": exception}))
    if findings is not None:
        (folder / "artifacts" / "work" / "out" / "findings.json").write_text(json.dumps(findings))


def test_pr_key_matches_reviewbench():
    # golden/axios_axios_10836-9cd706cc.json in ReviewBench
    assert pr_key(PR) == "axios_axios_10836-9cd706cc"


def test_collect_writes_one_file_per_pr_and_names_what_is_missing(tmp_path):
    job, out = tmp_path / "jobs" / "j1", tmp_path / "findings"
    trial(job, "1-ok", {"pr": PR, "agent": "harbor", "findings": [{"file": "a.ts", "start_line": 1, "end_line": 1,
                                                                   "message": "m", "producer": "harbor"}]})
    trial(job, "2-failed", exception={"exception_type": "AgentTimeoutError"})
    trial(job, "3-bad", {"pr": PR})
    trial(job, "4-again", {"pr": PR, "agent": "harbor", "findings": []})

    collected, problems = collect(job, out)

    assert collected == ["axios_axios_10836-9cd706cc"]
    assert json.loads((out / "axios_axios_10836-9cd706cc.json").read_text())["findings"][0]["file"] == "a.ts"
    assert [p.split(":")[0] for p in problems] == ["2-failed", "3-bad", "4-again"]
    assert "AgentTimeoutError" in problems[0] and "second attempt" in problems[2]


def test_collect_refuses_an_empty_job(tmp_path):
    (tmp_path / "empty").mkdir()
    with pytest.raises(SystemExit):
        collect(tmp_path / "empty", tmp_path / "out")


def test_the_test_set_as_task_patterns(tmp_path):
    (tmp_path / "corpus" / "test").mkdir(parents=True)
    (tmp_path / "corpus" / "test" / "test.json").write_text(json.dumps([PR]))
    assert patterns_for_test_set(tmp_path) == ["*rb-public-axios_axios_10836-9cd706cc"]
