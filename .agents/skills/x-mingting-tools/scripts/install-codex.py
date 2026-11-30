#!/usr/bin/env python3
"""Install this repository's skill and its trigger in the selected Codex home."""
import os
from pathlib import Path
import sys

RULE = '有交付文档的任务、做了实际动作的零散任务、或用户提到明庭/任务 ID 时，使用 x-mingting-tools，按其中的流程执行。'
source = Path(__file__).resolve().parent.parent
codex_home = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex'))).expanduser().resolve()
target = codex_home / 'skills' / source.name
agents = codex_home / 'AGENTS.md'
if target.is_symlink():
    if target.resolve() != source:
        sys.exit(f'已有同名技能指向其他位置：{target}')
elif target.exists():
    sys.exit(f'已有同名技能：{target}')
target.parent.mkdir(parents=True, exist_ok=True)
if not target.is_symlink():
    target.symlink_to(source, target_is_directory=True)
content = agents.read_text(encoding='utf-8') if agents.exists() else ''
if RULE not in content.splitlines():
    with agents.open('a', encoding='utf-8') as f:
        if content and not content.endswith('\n'):
            f.write('\n')
        f.write(RULE + '\n')
print(f'技能：{target}\n全局触发规则：{agents}')
