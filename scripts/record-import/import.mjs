// 历史导入 CLI：node import.mjs <projectRoot> --db <dbPath> [--dry-run] [--summary-max N]
// --summary-max：摘要上限，正式流程取明庭 resolve_project 返回的值，默认 500
// --dry-run 只打印导入计划，不写库；否则写入 store 并打印 JSON 报告。
// 补扫是幂等的：同一项目再次导入，已有的事项与任务不会被改动。

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { scanProject, DEFAULT_SUMMARY_MAX } from './scan.mjs';
import { RecordStore } from './store.mjs';

// 把导入计划写进 store，返回报告（测试与 CLI 共用）
export function runImport(store, plan) {
  const project = store.resolveProject({
    gitRemote: plan.project.gitRemote,
    localRoot: plan.project.localRoot,
    name: plan.project.name,
  });

  const itemIdByDoc = new Map();
  const itemReport = { created: 0, existing: 0, list: [] };
  for (const it of plan.items) {
    const r = store.recordItem({
      projectId: project.id,
      title: it.title,
      summary: it.summary,
      doc: it.doc,
    });
    itemIdByDoc.set(it.doc, r.id);
    if (r.changed) itemReport.created++;
    else itemReport.existing++;
    itemReport.list.push({ id: r.id, title: it.title, doc: it.doc, features: it.features, changed: r.changed });
  }

  const taskReport = { created: 0, existing: 0, list: [] };
  for (const t of plan.tasks) {
    const r = store.recordTask({
      projectId: project.id,
      itemId: t.itemDoc ? itemIdByDoc.get(t.itemDoc) ?? null : null,
      title: t.title,
      type: t.type,
      phase: t.phase,
      feats: t.feats,
      doc: t.doc,
      summary: t.summary,
      status: t.status,
      createdAt: t.createdAt,
      source: t.source,
      metrics: t.metrics,
      acceptedBy: t.acceptedBy,
    });
    if (r.changed) taskReport.created++;
    else taskReport.existing++;
    taskReport.list.push({
      id: r.id,
      changed: r.changed,
      title: r.task.title,
      status: r.task.status,
      phase: r.task.phase,
      feats: r.task.feats,
      doc: r.task.doc,
      metrics: r.task.metrics,
      summary: r.task.summary,
    });
  }

  return {
    project: { id: project.id, name: project.name, created: project.created },
    items: itemReport,
    tasks: taskReport,
    warnings: plan.warnings,
  };
}

function parseArgs(argv) {
  const args = { root: null, db: null, dryRun: false, summaryMax: DEFAULT_SUMMARY_MAX };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--db') args.db = argv[++i] ?? null;
    else if (a === '--summary-max') args.summaryMax = Number(argv[++i]);
    else if (!args.root) args.root = a;
    else throw new Error(`多余的参数：${a}`);
  }
  return args;
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  if (!args.root) {
    console.error('用法：node import.mjs <projectRoot> --db <dbPath> [--dry-run] [--summary-max N]');
    process.exit(2);
  }

  const plan = scanProject(args.root, { summaryMax: args.summaryMax });
  if (args.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  if (!args.db) {
    console.error('非 dry-run 模式必须指定 --db <dbPath>');
    process.exit(2);
  }

  const store = new RecordStore(resolve(args.db));
  try {
    const report = runImport(store, plan);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    store.close();
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) main(process.argv.slice(2));
