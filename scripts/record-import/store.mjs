// 任务记录存储：基于 node:sqlite 的 RecordStore。
// 四张表：projects（项目）、items（事项）、task_records（任务记录）、record_events（事件，只追加）。
// 字段上限在这里强制，超出直接抛错。

import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { normalizeRemote } from './normalize-remote.mjs';

// 合法状态共七个；「已完成」只给快记用，导入器不会产生它
export const STATUSES = ['待开始', '已接单', '进行中', '待验收', '已验收', '搁置', '已完成'];

const LIMITS = {
  title: 50,
  summary: 500,
  metricCount: 8,
  metricKey: 20,
  metricValue: 40,
};

// 按字（码点）计长度，中文一个字算 1
const len = (s) => Array.from(s).length;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,      -- 规整后的远程地址；无远程时为 local:<根目录>
  name        TEXT NOT NULL,
  git_remote  TEXT,
  local_root  TEXT,
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL DEFAULT '',
  doc         TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (project_id, doc)
);
CREATE TABLE IF NOT EXISTS task_records (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id),
  item_id      TEXT REFERENCES items(id),
  title        TEXT NOT NULL,
  type         TEXT NOT NULL,
  phase        INTEGER,
  feats        TEXT NOT NULL DEFAULT '[]',
  doc          TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL CHECK (status IN ('待开始','已接单','进行中','待验收','已验收','搁置','已完成')),
  assignee     TEXT,
  created_at   TEXT,
  source       TEXT,
  metrics      TEXT NOT NULL DEFAULT '{}',
  accepted_by  TEXT,
  updated_at   TEXT NOT NULL,
  UNIQUE (project_id, doc)
);
CREATE TABLE IF NOT EXISTS record_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id      TEXT NOT NULL REFERENCES task_records(id),
  at           TEXT NOT NULL,
  actor        TEXT NOT NULL,
  from_status  TEXT,
  to_status    TEXT,
  summary      TEXT NOT NULL DEFAULT '',
  metrics      TEXT NOT NULL DEFAULT '{}'
);
-- 事件只追加：禁止更新与删除
CREATE TRIGGER IF NOT EXISTS record_events_no_update BEFORE UPDATE ON record_events
BEGIN SELECT RAISE(ABORT, '事件只追加，不允许修改'); END;
CREATE TRIGGER IF NOT EXISTS record_events_no_delete BEFORE DELETE ON record_events
BEGIN SELECT RAISE(ABORT, '事件只追加，不允许删除'); END;
`;

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

// 字段校验：超出上限直接抛错
function checkText(name, value, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${name} 不能为空`);
    return '';
  }
  if (typeof value !== 'string') throw new Error(`${name} 必须是字符串`);
  if (len(value) > max) throw new Error(`${name} 超过 ${max} 字（当前 ${len(value)} 字）`);
  return value;
}

function checkStatus(status) {
  if (!STATUSES.includes(status)) {
    throw new Error(`非法状态「${status}」，合法状态：${STATUSES.join('、')}`);
  }
  return status;
}

function checkMetrics(metrics) {
  if (metrics === undefined || metrics === null) return {};
  if (typeof metrics !== 'object' || Array.isArray(metrics)) throw new Error('metrics 必须是对象');
  const keys = Object.keys(metrics);
  if (keys.length > LIMITS.metricCount) {
    throw new Error(`metrics 最多 ${LIMITS.metricCount} 项（当前 ${keys.length} 项）`);
  }
  for (const k of keys) {
    if (len(k) === 0 || len(k) > LIMITS.metricKey) {
      throw new Error(`metrics 的键「${k}」长度须在 1 到 ${LIMITS.metricKey} 字之间`);
    }
    const v = metrics[k];
    if (typeof v !== 'string') throw new Error(`metrics 的值「${k}」必须是字符串`);
    if (len(v) > LIMITS.metricValue) {
      throw new Error(`metrics 的值「${k}」超过 ${LIMITS.metricValue} 字（当前 ${len(v)} 字）`);
    }
  }
  return metrics;
}

// 生成 4 位随机后缀的 ID，与已有 ID 冲突时重试
function newId(db, prefix, table) {
  const exists = db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`);
  for (let i = 0; i < 50; i++) {
    const bytes = randomBytes(4);
    const id = `${prefix}-${Array.from(bytes, (b) => ALPHABET[b % 36]).join('')}`;
    if (!exists.get(id)) return id;
  }
  throw new Error(`无法为 ${table} 生成不重复的 ID`);
}

function projectFromRow(r) {
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    gitRemote: r.git_remote,
    localRoot: r.local_root,
    createdAt: r.created_at,
  };
}

function itemFromRow(r) {
  return {
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    summary: r.summary,
    doc: r.doc,
    createdAt: r.created_at,
  };
}

function taskFromRow(r) {
  return {
    id: r.id,
    projectId: r.project_id,
    itemId: r.item_id,
    title: r.title,
    type: r.type,
    phase: r.phase,
    feats: JSON.parse(r.feats),
    doc: r.doc,
    summary: r.summary,
    status: r.status,
    assignee: r.assignee,
    createdAt: r.created_at,
    source: r.source,
    metrics: JSON.parse(r.metrics),
    acceptedBy: r.accepted_by,
    updatedAt: r.updated_at,
  };
}

export class RecordStore {
  // dbPath 可以是文件路径，也可以是 ':memory:'
  constructor(dbPath) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  // 包一层事务：出错回滚
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // 按规整后的远程地址（无远程则用根目录）找项目，没有就新建
  resolveProject({ gitRemote, localRoot, name } = {}) {
    if (!gitRemote && !localRoot) throw new Error('resolveProject 需要 gitRemote 或 localRoot');
    const remoteKey = gitRemote ? normalizeRemote(gitRemote) : null;
    const key = remoteKey ?? `local:${localRoot}`;

    const found = this.db.prepare('SELECT * FROM projects WHERE key = ?').get(key);
    if (found) return { ...projectFromRow(found), created: false };

    const projectName =
      checkText('name', name ?? (localRoot ? basename(localRoot) : remoteKey.split('/').pop()), 50, {
        required: true,
      });
    const id = newId(this.db, 'P', 'projects');
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO projects (id, key, name, git_remote, local_root, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, key, projectName, remoteKey, localRoot ?? null, now);
    return { ...projectFromRow(this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)), created: true };
  }

  requireProject(projectId) {
    const row = this.db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!row) throw new Error(`项目不存在：${projectId}`);
  }

  // 同 projectId + doc 已存在则返回已有，changed:false
  recordItem({ projectId, title, summary, doc }) {
    this.requireProject(projectId);
    checkText('title', title, LIMITS.title, { required: true });
    checkText('summary', summary, LIMITS.summary);
    checkText('doc', doc, 500, { required: true });

    const found = this.db
      .prepare('SELECT * FROM items WHERE project_id = ? AND doc = ?')
      .get(projectId, doc);
    if (found) return { id: found.id, changed: false, item: itemFromRow(found) };

    const id = newId(this.db, 'I', 'items');
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO items (id, project_id, title, summary, doc, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, projectId, title, summary ?? '', doc, now);
    return { id, changed: true, item: itemFromRow(this.db.prepare('SELECT * FROM items WHERE id = ?').get(id)) };
  }

  // 同 projectId + doc 已存在则返回已有，且不改动任何字段（changed:false）
  recordTask({
    projectId,
    itemId,
    title,
    type,
    phase,
    feats,
    doc,
    summary,
    status,
    assignee,
    createdAt,
    source,
    metrics,
    acceptedBy,
  }) {
    this.requireProject(projectId);
    checkText('title', title, LIMITS.title, { required: true });
    checkText('type', type, 20, { required: true });
    checkText('doc', doc, 500, { required: true });
    checkText('summary', summary, LIMITS.summary);
    const finalStatus = checkStatus(status ?? '待开始');
    const finalMetrics = checkMetrics(metrics);
    if (feats !== undefined && (!Array.isArray(feats) || feats.some((f) => typeof f !== 'string'))) {
      throw new Error('feats 必须是字符串数组');
    }
    if (phase !== undefined && phase !== null && !Number.isInteger(phase)) {
      throw new Error('phase 必须是整数或 null');
    }
    if (itemId) {
      const item = this.db.prepare('SELECT project_id FROM items WHERE id = ?').get(itemId);
      if (!item || item.project_id !== projectId) throw new Error(`事项 ${itemId} 不属于该项目`);
    }

    const found = this.db
      .prepare('SELECT * FROM task_records WHERE project_id = ? AND doc = ?')
      .get(projectId, doc);
    if (found) return { id: found.id, changed: false, task: taskFromRow(found) };

    const id = newId(this.db, 'T', 'task_records');
    const now = new Date().toISOString();
    const acceptedValue = acceptedBy ?? null;
    const sourceValue = source ?? null;
    const actor = sourceValue ?? 'system';

    return this.tx(() => {
      this.db
        .prepare(`INSERT INTO task_records
          (id, project_id, item_id, title, type, phase, feats, doc, summary, status, assignee,
           created_at, source, metrics, accepted_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          id,
          projectId,
          itemId ?? null,
          title,
          type,
          phase ?? null,
          JSON.stringify(feats ?? []),
          doc,
          summary ?? '',
          finalStatus,
          assignee ?? null,
          createdAt ?? null,
          sourceValue,
          JSON.stringify(finalMetrics),
          acceptedValue,
          now,
        );
      // 新建时写一条事件
      this.db
        .prepare(`INSERT INTO record_events (task_id, at, actor, from_status, to_status, summary, metrics)
          VALUES (?, ?, ?, NULL, ?, ?, ?)`)
        .run(id, now, actor, finalStatus, summary ?? '', JSON.stringify(finalMetrics));
      const row = this.db.prepare('SELECT * FROM task_records WHERE id = ?').get(id);
      return { id, changed: true, task: taskFromRow(row) };
    });
  }

  // 追加一条事件，并更新当前状态（测试与后续流程用）
  // summary 记入事件（进展说明），不改任务的描述字段；metrics 合并进当前指标
  updateTask(taskId, { to, actor, summary, metrics } = {}) {
    const row = this.db.prepare('SELECT * FROM task_records WHERE id = ?').get(taskId);
    if (!row) throw new Error(`任务不存在：${taskId}`);
    if (typeof actor !== 'string' || actor.trim() === '') throw new Error('updateTask 需要 actor');
    if (to !== undefined) checkStatus(to);
    checkText('summary', summary, LIMITS.summary);
    const merged = { ...JSON.parse(row.metrics), ...(metrics ?? {}) };
    const finalMetrics = checkMetrics(merged);

    const nextStatus = to ?? row.status;
    const now = new Date().toISOString();
    return this.tx(() => {
      this.db
        .prepare('INSERT INTO record_events (task_id, at, actor, from_status, to_status, summary, metrics) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(taskId, now, actor, row.status, nextStatus, summary ?? '', JSON.stringify(metrics ?? {}));
      this.db
        .prepare('UPDATE task_records SET status = ?, metrics = ?, updated_at = ? WHERE id = ?')
        .run(nextStatus, JSON.stringify(finalMetrics), now, taskId);
      return taskFromRow(this.db.prepare('SELECT * FROM task_records WHERE id = ?').get(taskId));
    });
  }

  // 任务详情，含事件时间线（按写入顺序）
  getTask(id) {
    const row = this.db.prepare('SELECT * FROM task_records WHERE id = ?').get(id);
    if (!row) return null;
    const events = this.db
      .prepare('SELECT * FROM record_events WHERE task_id = ? ORDER BY id')
      .all(id)
      .map((e) => ({
        at: e.at,
        actor: e.actor,
        from: e.from_status,
        to: e.to_status,
        summary: e.summary,
        metrics: JSON.parse(e.metrics),
      }));
    return { ...taskFromRow(row), events };
  }

  listTasks(projectId) {
    return this.db
      .prepare('SELECT * FROM task_records WHERE project_id = ? ORDER BY rowid')
      .all(projectId)
      .map(taskFromRow);
  }

  listItems(projectId) {
    return this.db
      .prepare('SELECT * FROM items WHERE project_id = ? ORDER BY rowid')
      .all(projectId)
      .map(itemFromRow);
  }
}
