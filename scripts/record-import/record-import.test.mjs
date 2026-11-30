// 历史导入器测试（node:test）。
// 两组样本：
// - 明庭仓库自身的 docs：仓库根目录由本文件位置推出，任何机器上都会运行；
// - big-rts 测试项目：路径由环境变量 RECORD_IMPORT_BIGRTS 指定，未设置或目录不存在时整组 skip。
//   big-rts 不提交进本仓库。该组还断言它的 git 状态为空（导入器只读）。
// 所有合成项目与临时目录都写在 os.tmpdir() 下，测试结束时清理；store 一律用 ':memory:'。

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeRemote } from './normalize-remote.mjs';
import { RecordStore } from './store.mjs';
import { scanProject, DEFAULT_SUMMARY_MAX } from './scan.mjs';
import { runImport } from './import.mjs';

// 仓库根目录：本文件在 scripts/record-import/ 下，往上两级
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const BIGRTS_ENV = 'RECORD_IMPORT_BIGRTS';
const FIXTURE = process.env[BIGRTS_ENV] || '';
const bigrtsSkip =
  FIXTURE && existsSync(FIXTURE) && statSync(FIXTURE).isDirectory()
    ? false
    : `需要把环境变量 ${BIGRTS_ENV} 设为存在的 big-rts 项目根目录才会运行`;

// 测试中创建的临时目录，结束时统一删除
const tempRoots = [];
after(() => {
  for (const r of tempRoots) rmSync(r, { recursive: true, force: true });
});
function makeTempDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `rimp-${tag}-`));
  tempRoots.push(d);
  return d;
}
const RECRUIT_DOC = 'docs/spec/city-building/tasks/task-recruit-queue.md';
const RULES_DOC = 'docs/spec/city-building/tasks/task-city-ground-rules/dev-checklist.md';
const BATTLE_DOC = 'docs/spec/city-building/tasks/task-city-ground-battlefield/dev-checklist.md';

const gitStatus = () => execFileSync('git', ['-C', FIXTURE, 'status', '--porcelain'], { encoding: 'utf8' });

// 按文档路径找任务
const byDoc = (tasks, doc) => tasks.find((t) => t.doc === doc);

// ---------- normalizeRemote ----------

test('normalizeRemote：https 带 .git', () => {
  assert.equal(normalizeRemote('https://github.com/KtKID/x-world-rts.git'), 'github.com/ktkid/x-world-rts');
});

test('normalizeRemote：scp 写法', () => {
  assert.equal(normalizeRemote('git@github.com:KtKID/x-world-rts.git'), 'github.com/ktkid/x-world-rts');
});

test('normalizeRemote：ssh 带端口', () => {
  assert.equal(normalizeRemote('ssh://git@github.com:22/KtKID/x-world-rts'), 'github.com/ktkid/x-world-rts');
});

test('normalizeRemote：账号令牌被去掉且不出现在结果里', () => {
  const out = normalizeRemote('https://user:token@github.com/KtKID/x-world-rts/');
  assert.equal(out, 'github.com/ktkid/x-world-rts');
  assert.ok(!out.includes('token') && !out.includes('user'));
});

test('normalizeRemote：GitLab 子组路径完整保留', () => {
  assert.equal(normalizeRemote('https://gitlab.com/group/sub/repo.git'), 'gitlab.com/group/sub/repo');
});

// ---------- 扫描与导入真实项目 ----------

test('真实项目导入：事项 1 个，任务恰好 3 个，证据文件不算任务', { skip: bigrtsSkip }, () => {
  const plan = scanProject(FIXTURE);
  assert.equal(plan.items.length, 1);
  assert.equal(plan.items[0].title, '城池建造与经营');
  assert.equal(plan.tasks.length, 3);
  const docs = plan.tasks.map((t) => t.doc);
  assert.ok(docs.every((d) => !d.includes('/evidence/')));
  assert.deepEqual(
    plan.tasks.map((t) => t.title).sort(),
    ['task-city-ground-battlefield', 'task-city-ground-rules', '城池征兵（兵牌排队生产 + 右键菜单 + 顶栏金币）'].sort(),
  );
});

test('真实项目导入：状态、phase 与指标符合映射规则', { skip: bigrtsSkip }, () => {
  const store = new RecordStore(':memory:');
  const plan = scanProject(FIXTURE);
  const report = runImport(store, plan);
  const tasks = report.tasks.list;

  const rules = byDoc(tasks, RULES_DOC);
  const battle = byDoc(tasks, BATTLE_DOC);
  const recruit = byDoc(tasks, RECRUIT_DOC);
  assert.equal(rules.status, '已验收');
  // 状态行写着「已完成…场景 6 的胜利路线未通」，按降级规则为待验收（见 2026-12 新规则）
  assert.equal(battle.status, '待验收');
  assert.equal(battle.acceptedBy, undefined);
  assert.equal(recruit.status, '待开始');
  assert.equal(recruit.phase, 1);
  assert.deepEqual(rules.metrics, { 覆盖率: '90.96%', 测试: '通过' });
  assert.deepEqual(recruit.metrics, {});

  // 已验收任务带 acceptedBy「历史导入」
  const stored = store.getTask(rules.id);
  assert.equal(stored.acceptedBy, '历史导入');
  assert.equal(stored.source, '导入');
  assert.equal(stored.type, '开发');
  store.close();
});

test('真实项目导入：没有任何任务标题是通用词「开发清单」，所有 summary 都不超过 500 字', { skip: bigrtsSkip }, () => {
  const store = new RecordStore(':memory:');
  const plan = scanProject(FIXTURE);
  const report = runImport(store, plan);
  for (const t of report.tasks.list) {
    assert.notEqual(t.title, '开发清单');
    assert.ok(Array.from(t.summary).length <= 500, `任务摘要超长：${t.title}`);
  }
  // 事项摘要不在报告里，直接检查计划
  for (const it of plan.items) {
    assert.ok(Array.from(it.summary).length <= 500, `事项摘要超长：${it.title}`);
    assert.ok(Array.from(it.title).length <= 50);
  }
  store.close();
});

test('真实项目导入：feats 与 spec 归属正确', { skip: bigrtsSkip }, () => {
  const store = new RecordStore(':memory:');
  const report = runImport(store, scanProject(FIXTURE));
  const recruit = byDoc(report.tasks.list, RECRUIT_DOC);
  // 本 spec 的 feat 写裸名，别的 spec 保留前缀，链接锚点不算
  // battlefield feat66/67 按简写展开，多出 battlefield:feat67（预期变化）
  assert.deepEqual(recruit.feats, ['battlefield:feat66', 'battlefield:feat67', 'city:feat06', 'feat09']);
  const rules = byDoc(report.tasks.list, RULES_DOC);
  assert.ok(rules.feats.includes('feat01') && rules.feats.includes('map-terrain:feat66'));
  // 三个任务都挂到唯一的事项上
  const stored = store.getTask(recruit.id);
  assert.equal(stored.itemId, report.items.list[0].id);
  store.close();
});

test('幂等补扫：同一 db 再导入一次，新建数为 0，id 不变', { skip: bigrtsSkip }, () => {
  const store = new RecordStore(':memory:');
  const first = runImport(store, scanProject(FIXTURE));
  const second = runImport(store, scanProject(FIXTURE));
  assert.equal(second.items.created, 0);
  assert.equal(second.tasks.created, 0);
  assert.equal(second.project.created, false);
  assert.deepEqual(
    second.tasks.list.map((t) => t.id),
    first.tasks.list.map((t) => t.id),
  );
  assert.equal(store.listTasks(first.project.id).length, 3);
  store.close();
});

test('补扫不覆盖：人工改过的状态在补扫后保留', { skip: bigrtsSkip }, () => {
  const store = new RecordStore(':memory:');
  const first = runImport(store, scanProject(FIXTURE));
  const recruitId = byDoc(first.tasks.list, RECRUIT_DOC).id;
  store.updateTask(recruitId, { to: '进行中', actor: '测试', summary: '开始征兵队列' });
  const again = runImport(store, scanProject(FIXTURE));
  assert.equal(byDoc(again.tasks.list, RECRUIT_DOC).changed, false);
  assert.equal(store.getTask(recruitId).status, '进行中');
  store.close();
});

test('字段超长与非法状态时 store 抛错', () => {
  const store = new RecordStore(':memory:');
  const projectId = store.resolveProject({ localRoot: makeTempDir('x'), name: 'x' }).id;
  const base = { projectId, title: '标题', doc: 'a.md', type: '开发' };

  assert.throws(() => store.recordItem({ projectId, title: '字'.repeat(51), doc: 'i.md' }), /超过 50 字/);
  assert.throws(() => store.recordItem({ projectId, title: 't', summary: '字'.repeat(501), doc: 'i.md' }), /超过 500 字/);
  assert.throws(() => store.recordTask({ ...base, title: '字'.repeat(51) }), /超过 50 字/);
  assert.throws(() => store.recordTask({ ...base, summary: '字'.repeat(501) }), /超过 500 字/);
  assert.throws(() => store.recordTask({ ...base, status: '完成' }), /非法状态/);
  assert.throws(
    () => store.recordTask({ ...base, metrics: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 'v'])) }),
    /最多 8 项/,
  );
  assert.throws(() => store.recordTask({ ...base, metrics: { ['键'.repeat(21)]: 'v' } }), /键/);
  assert.throws(() => store.recordTask({ ...base, metrics: { k: '值'.repeat(41) } }), /超过 40 字/);
  assert.throws(() => store.recordTask({ ...base, metrics: { k: 1 } }), /必须是字符串/);
  store.close();
});

test('事件只追加：数据库层禁止修改与删除事件', () => {
  const store = new RecordStore(':memory:');
  const projectId = store.resolveProject({ localRoot: makeTempDir('y'), name: 'y' }).id;
  const { id } = store.recordTask({ projectId, title: 't', type: '开发', doc: 'e.md' });
  assert.throws(() => store.db.exec("UPDATE record_events SET summary = 'x'"), /只追加/);
  assert.throws(() => store.db.exec('DELETE FROM record_events'), /只追加/);
  assert.equal(store.getTask(id).events.length, 1);
  store.close();
});

test('测试项目 git 状态为空（导入器不写入测试项目）', { skip: bigrtsSkip }, () => {
  assert.equal(gitStatus(), '');
});

// ---------- 第二个真实样本：明庭仓库自身的文档 ----------

const MINGTING = REPO_ROOT;
const CODEX_SETTINGS_DOC = 'docs/spec/codex-task-settings-and-audit/tasks/task-codex-settings/dev-checklist.md';
const APPROVALS_DOC = 'docs/spec/approvals/tasks/task-approvals.md';

const mingtingGitStatus = () =>
  execFileSync('git', ['-C', MINGTING, 'status', '--porcelain'], { encoding: 'utf8' });

test('明庭样本：没有路径以 README.md 结尾的任务', () => {
  const plan = scanProject(MINGTING);
  assert.equal(plan.tasks.filter((t) => /readme\.md$/i.test(t.doc)).length, 0);
});

test('明庭样本：task-codex-settings 状态按任务表推导，标题取「·」后面的部分', () => {
  const plan = scanProject(MINGTING);
  const t = plan.tasks.find((x) => x.doc === CODEX_SETTINGS_DOC);
  assert.ok(t, '应导入 task-codex-settings');
  assert.equal(t.title, '模型、思考档位与生效回执');
  // 任务表 5 行全部是 [x] 🟢，图例行不计；按规则应为「已验收」，而不是「进行中」
  assert.equal(t.status, '已验收');
  assert.equal(t.acceptedBy, '历史导入·按任务行推导');
  assert.ok(plan.warnings.some((w) => w.startsWith(CODEX_SETTINGS_DOC) && w.includes('按任务表推导')));
});

test('明庭样本：task-approvals.md 的 summary 不为空，所有任务都有 createdAt', () => {
  const plan = scanProject(MINGTING);
  const a = plan.tasks.find((x) => x.doc === APPROVALS_DOC);
  assert.ok(a.summary.startsWith('来源：2026-11-01'), '搁置任务的 summary 应取正文第一段');
  for (const t of plan.tasks) {
    assert.ok(t.createdAt, `缺 createdAt：${t.doc}`);
  }
});

test('明庭样本：导入到新库，幂等补扫，且 git 状态不变（导入器只读）', () => {
  const before = mingtingGitStatus();
  const store = new RecordStore(':memory:');
  const first = runImport(store, scanProject(MINGTING));
  const second = runImport(store, scanProject(MINGTING));
  assert.equal(second.tasks.created, 0);
  assert.equal(second.items.created, 0);
  assert.equal(first.tasks.list.length, second.tasks.list.length);
  store.close();
  assert.equal(mingtingGitStatus(), before);
});

// ---------- 推导与标题规则的合成样本（写在临时目录，不碰真实项目） ----------

// 造一个只含一个模块、若干任务的临时项目
function makeProject(tasks) {
  const root = makeTempDir('proj');
  const mod = join(root, 'docs', 'spec', 'demo');
  mkdirSync(join(mod, 'tasks'), { recursive: true });
  writeFileSync(join(mod, 'spec.md'), '# 演示模块\n\n演示正文。\n\n## feat01: 示例\n\n## feat07: 示例\n');
  for (const [name, text] of Object.entries(tasks)) {
    if (name.endsWith('.md') && !name.includes('/')) {
      writeFileSync(join(mod, 'tasks', name), text);
    } else {
      const [dir, file] = name.split('/');
      mkdirSync(join(mod, 'tasks', dir), { recursive: true });
      writeFileSync(join(mod, 'tasks', dir, file), text);
    }
  }
  return root;
}

const tableWith = (rows) =>
  ['| # | 任务 | 场景回指 | 状态 |', '| --- | --- | --- | --- |', ...rows].join('\n');

test('推导规则：全部 🟢 → 已验收；含 ▶️ → 进行中；已完成与未开始混合 → 进行中；全部 ⏳ → 待开始；有 🔴 → 待验收', () => {
  const root = makeProject({
    'done/dev-checklist.md': `# task-done · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(['| T1 | a | feat01 场景1 | [x] 🟢 |', '| T2 | b | feat01 场景2 | [x] ✅ |'])}\n`,
    'prog/dev-checklist.md': `# task-prog · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(['| T1 | a | feat01 场景1 | [x] 🟢 |', '| T2 | b | feat01 场景2 | [ ] ▶️ |'])}\n`,
    'mixed/dev-checklist.md': `# task-mixed · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(['| T1 | a | feat01 场景1 | [x] ✅ |', '| T2 | b | feat01 场景2 | [ ] ⏳ |'])}\n`,
    'todo/dev-checklist.md': `# task-todo · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(['| T1 | a | feat01 场景1 | [ ] ⏳ |'])}\n`,
    'review/dev-checklist.md': `# task-review · 开发清单\n> 创建: 2026-01-01\n\n${tableWith(['| T1 | a | feat01 场景1 | [x] 🟢 |', '| T2 | b | feat01 场景2 | [!] 🔴 |'])}\n`,
  });
  const plan = scanProject(root);
  const status = Object.fromEntries(plan.tasks.map((t) => [t.doc.split('/')[4], t.status]));
  assert.equal(status['done'], '已验收');
  assert.equal(status['prog'], '进行中');
  assert.equal(status['mixed'], '进行中');
  assert.equal(status['todo'], '待开始');
  assert.equal(status['review'], '待验收');
});

test('推导规则：没有任务表且状态未知 → 搁置；README.md 不算任务', () => {
  const root = makeProject({
    'lonely.md': '# 任务：孤儿\n\n> 状态：未知\n\n## 目标\n\n做点什么。\n',
    'README.md': '# 说明\n\n> 状态：已完成\n',
  });
  const plan = scanProject(root);
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].status, '搁置');
  assert.equal(plan.tasks[0].title, '孤儿');
});

test('标题：「·」后是通用词时用目录名，其他情况取「·」后的部分', () => {
  const root = makeProject({
    'task-a/dev-checklist.md': '# task-a · 清单\n> 创建: 2026-01-01\n',
    'task-b/dev-checklist.md': '# task-b · 模型与回执\n> 创建: 2026-01-01\n',
  });
  const titles = Object.fromEntries(scanProject(root).tasks.map((t) => [t.doc.split('/')[4], t.title]));
  assert.equal(titles['task-a'], 'task-a');
  assert.equal(titles['task-b'], '模型与回执');
});

test('日期与 feats：兼容「创建于」无冒号，以及一行里「创建：」；feats 来自 Spec 链接与场景回指列', () => {
  const root = makeProject({
    'x/dev-checklist.md':
      '# task-x · 测试\n> 归属：演示；创建：2026-02-03；状态：进行中\n> Spec [feat07](../../spec.md#feat07)\n\n' +
      tableWith(['| T1 | a | map-terrain:feat66 场景4 | [ ] ⏳ |']) +
      '\n',
    'y/dev-checklist.md': '# task-y · 测试\n> 创建于 2026-02-04\n> 本轮范围：feat01 场景1\n',
  });
  const plan = scanProject(root);
  const x = plan.tasks.find((t) => t.doc.includes('/x/'));
  const y = plan.tasks.find((t) => t.doc.includes('/y/'));
  assert.equal(x.createdAt, '2026-02-03');
  assert.equal(y.createdAt, '2026-02-04');
  assert.deepEqual(x.feats, ['feat07', 'map-terrain:feat66']);
  assert.deepEqual(y.feats, ['feat01']);
});

test('摘要：没有「本轮范围」或「目标」时取头部之后的第一段正文；第一段是表格则留空并写 warning', () => {
  const root = makeProject({
    'p/dev-checklist.md': '# task-p · 测试\n> 创建: 2026-01-01\n> 状态：进行中\n\n## 说明\n\n这是第一段正文。\n',
    'q/dev-checklist.md': '# task-q · 测试\n> 创建: 2026-01-01\n\n' + tableWith(['| T1 | a | feat01 | [ ] ⏳ |']) + '\n',
  });
  const plan = scanProject(root);
  const p = plan.tasks.find((t) => t.doc.includes('/p/'));
  const q = plan.tasks.find((t) => t.doc.includes('/q/'));
  assert.equal(p.summary, '这是第一段正文。');
  assert.equal(q.summary, '');
  assert.ok(plan.warnings.some((w) => w.startsWith(q.doc) && w.includes('表格')));
});

// ---------- 第二轮：功能编号、状态映射与降级 ----------

const MT_MANUAL_DISPATCH = 'docs/spec/task-board-dispatch/tasks/task-manual-dispatch.md';
const MT_DIRECTORY_PICKER = 'docs/spec/project-records/tasks/task-project-directory-picker.md';
const MT_DEFAULT_REGRESSION = 'docs/spec/approvals/tasks/task-approval-default-regression.md';
const MT_ACP_STREAMING = 'docs/spec/harness-subscriptions/tasks/task-acp-streaming.md';
const MT_KMH_DISPLAY = 'docs/spec/unified-task-publishing/tasks/task-kmh-wakeup-display.md';
const MT_KMH_PUBLISH = 'docs/spec/unified-task-publishing/tasks/task-kmh-mcp-publish.md';

test('功能编号：明庭样本的任务 feats 按清单取到预期编号', () => {
  const plan = scanProject(MINGTING);
  const feats = (doc) => plan.tasks.find((t) => t.doc === doc).feats;
  assert.ok(feats(MT_MANUAL_DISPATCH).includes('feat02'));
  assert.ok(feats(MT_DIRECTORY_PICKER).includes('feat04'));
  assert.ok(feats(MT_DEFAULT_REGRESSION).includes('A5'));
  const approvals = feats('docs/spec/approvals/tasks/task-approvals.md');
  for (const code of ['A1', 'A2', 'A3']) assert.ok(approvals.includes(code), `缺 ${code}`);
  const acp = feats(MT_ACP_STREAMING);
  assert.ok(acp.includes('H3') && acp.includes('H5'));
});

test('功能编号：所有任务的 feats 都不含 D/T/C/R 这类非功能编号', () => {
  const plan = scanProject(MINGTING);
  for (const t of plan.tasks) {
    for (const f of t.feats) {
      assert.ok(!/^[DTCR]\d+$/.test(f), `非功能编号混入：${t.doc} ${f}`);
      assert.ok(!/^[DTCR]\d+$/.test(f.split(':').pop()), `非功能编号混入：${t.doc} ${f}`);
    }
  }
});

test('状态映射：「已验证」→ 已验收（历史导入）；「已实现」→ 待验收', () => {
  const plan = scanProject(MINGTING);
  const display = plan.tasks.find((t) => t.doc === MT_KMH_DISPLAY);
  assert.equal(display.status, '已验收');
  assert.equal(display.acceptedBy, '历史导入');
  assert.equal(plan.tasks.find((t) => t.doc === MT_KMH_PUBLISH).status, '待验收');
});

test('搁置任务 summary 取正文，状态不明原因只进 warnings', () => {
  const plan = scanProject(MINGTING);
  const approvals = plan.tasks.find((t) => t.doc === 'docs/spec/approvals/tasks/task-approvals.md');
  assert.equal(approvals.status, '搁置');
  assert.ok(approvals.summary.startsWith('来源：2026-11-01'));
  assert.ok(plan.warnings.some((w) => w.startsWith(approvals.doc) && w.includes('搁置')));
});

test('降级：状态行含「未通」「未验」「维持 🟡」或「🟡」时，已验收降为待验收并写 warning', () => {
  const root = makeProject({
    'a/dev-checklist.md': '# task-a · 测试\n> 创建: 2026-01-01\n> 状态：已完成（场景 6 未通）\n',
    'b/dev-checklist.md': '# task-b · 测试\n> 创建: 2026-01-01\n> 状态：已完成（未验 3 项）\n',
    'c/dev-checklist.md': '# task-c · 测试\n> 创建: 2026-01-01\n> 状态：已完成，维持 🟡\n',
    'd/dev-checklist.md': '# task-d · 测试\n> 创建: 2026-01-01\n> 状态：已完成\n',
  });
  const st = Object.fromEntries(scanProject(root).tasks.map((t) => [t.doc.split('/')[4], t.status]));
  assert.equal(st.a, '待验收');
  assert.equal(st.b, '待验收');
  assert.equal(st.c, '待验收');
  assert.equal(st.d, '已验收');
});

test('编号不在清单：引用了不存在的 feat 编号时不收，并写 warning', () => {
  const root = makeProject({
    'z/dev-checklist.md': '# task-z · 测试\n> 创建: 2026-01-01\n> 本轮范围：feat01 场景1、feat09 场景2\n',
  });
  const plan = scanProject(root);
  const z = plan.tasks.find((t) => t.doc.includes('/z/'));
  assert.deepEqual(z.feats, ['feat01']);
  assert.ok(plan.warnings.some((w) => w.includes('引用了 feat09') && w.includes('没有这个编号')));
});

test('摘要上限：默认 500，可由调用方按明庭返回的值传入；快记状态「已完成」合法', () => {
  assert.equal(DEFAULT_SUMMARY_MAX, 500);
  const root = makeTempDir('summary-max');
  mkdirSync(join(root, 'docs', 'spec', 'demo'), { recursive: true });
  writeFileSync(join(root, 'docs', 'spec', 'demo', 'spec.md'), `# 演示\n\n${'长'.repeat(600)}\n`);
  const byDefault = scanProject(root);
  assert.equal(Array.from(byDefault.items[0].summary).length, 500);
  assert.ok(byDefault.items[0].summary.endsWith('…'));
  const custom = scanProject(root, { summaryMax: 20 });
  assert.equal(Array.from(custom.items[0].summary).length, 20);
  // 上一次调用传入的上限不会残留到下一次
  assert.equal(Array.from(scanProject(root).items[0].summary).length, 500);
  assert.throws(() => scanProject(root, { summaryMax: 1 }), /摘要上限/);

  const store = new RecordStore(':memory:');
  const project = store.resolveProject({ localRoot: root, name: 'demo' });
  const r = store.recordTask({ projectId: project.id, title: '快记', type: '杂项', doc: 'quick/1', summary: '克隆并总结', status: '已完成' });
  assert.equal(r.task.status, '已完成');
  store.close();
});
