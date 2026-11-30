"""Exercise the Codex installer using fresh temporary Codex homes."""
from contextlib import redirect_stdout
import dis
import io
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory


source = Path(".agents/skills/x-mingting-tools/scripts/install-codex.py").resolve()
code = compile(source.read_text(), str(source), "exec")
hits = {}


def record_line(frame, event, _):
    if event == "line" and frame.f_code == code:
        lineno = frame.f_lineno
        hits[lineno] = hits.get(lineno, 0) + 1
    return record_line


def run(home):
    os.environ["CODEX_HOME"] = str(home)
    sys.settrace(record_line)
    try:
        with redirect_stdout(io.StringIO()):
            exec(code, {"__file__": str(source)})
    except SystemExit as error:
        return str(error)
    finally:
        sys.settrace(None)
    return None


with TemporaryDirectory() as temporary:
    root = Path(temporary)
    blank = root / "blank"
    assert run(blank) is None
    home = root / "existing"
    home.mkdir()
    agents = home / "AGENTS.md"
    agents.write_text("已有规则", encoding="utf-8")
    assert run(home) is None
    after_install = agents.read_text(encoding="utf-8")
    assert after_install.startswith("已有规则\n")
    assert after_install.count("使用 x-mingting-tools") == 1
    assert run(home) is None
    assert agents.read_text(encoding="utf-8") == after_install
    target = home / "skills/x-mingting-tools"
    assert target.resolve() == source.parent.parent
    target.unlink()
    target.mkdir()
    assert "已有同名技能" in run(home)
    assert target.is_dir()
    target.rmdir()
    target.symlink_to(root / "different-skill", target_is_directory=True)
    assert "已有同名技能指向其他位置" in run(home)
    assert agents.read_text(encoding="utf-8") == after_install

lines = sorted({n for _, n in dis.findlinestarts(code) if n > 0})
with Path(sys.argv[1]).open("w", encoding="utf-8") as report:
    report.write(f"SF:{source.relative_to(Path.cwd())}\n")
    for line in lines:
        report.write(f"DA:{line},{hits.get(line, 0)}\n")
    report.write("end_of_record\n")
print("Codex 安装：全新、已有指令、幂等重装、已有目录冲突、已有链接冲突均通过。")
