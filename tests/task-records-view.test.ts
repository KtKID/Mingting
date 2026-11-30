import assert from "node:assert/strict";
import test from "node:test";
import {
  PROGRESS_STEPS,
  buildGithubDocUrl,
  buildGlobalSearchIndex,
  eventKindLabel,
  featProgress,
  filterProject,
  formatFullTime,
  formatShortDate,
  itemMeta,
  projectCounts,
  projectTabBadge,
  searchGlobalTasks,
  selectDefaultProjectId,
  sortTasks,
  statusBucket,
  stepIndex,
  type TreeItem,
  type TreeProject,
  type TreeTask,
} from "../src/web/task-records-view.js";

function makeTask(overrides: Partial<TreeTask> = {}): TreeTask {
  return {
    id: "T-1",
    title: "默认任务",
    summary: "任务摘要",
    status: "待开始",
    phase: null,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-30T08:00:00.000Z",
    imported: false,
    quick: false,
    refs: [],
    ...overrides,
  };
}

function makeItem(overrides: Partial<TreeItem> = {}): TreeItem {
  return {
    id: "I-1",
    title: "默认事项",
    archived: false,
    features: [],
    coveredFeatures: [],
    tasks: [],
    ...overrides,
  };
}

function makeProject(overrides: Partial<TreeProject> = {}): TreeProject {
  return {
    id: "P-1",
    name: "示例项目",
    items: [],
    tasks: [],
    ...overrides,
  };
}

// 覆盖步骤序号、状态分桶与中文事件类型映射，避免漏状态。
test("步骤序号、状态分桶与事件中文映射准确", () => {
  assert.deepEqual(PROGRESS_STEPS, ["待开始", "进行中", "待验收", "已验收"]);
  assert.equal(stepIndex("待开始"), 0);
  assert.equal(stepIndex("已接单"), 1);
  assert.equal(stepIndex("进行中"), 1);
  assert.equal(stepIndex("待验收"), 2);
  assert.equal(stepIndex("已验收"), 3);
  assert.equal(stepIndex("已完成"), 3);
  assert.equal(stepIndex("搁置"), -1);

  assert.equal(statusBucket("待开始"), "待开始");
  assert.equal(statusBucket("已接单"), "进行中");
  assert.equal(statusBucket("进行中"), "进行中");
  assert.equal(statusBucket("待验收"), "待验收");
  assert.equal(statusBucket("已验收"), "已验收");
  assert.equal(statusBucket("已完成"), "已验收");
  assert.equal(statusBucket("搁置"), "已搁置");

  assert.equal(eventKindLabel("create"), "新建");
  assert.equal(eventKindLabel("status"), "变更状态");
  assert.equal(eventKindLabel("update"), "更新记录");
  assert.equal(eventKindLabel("takeover"), "接手任务");
});

// 覆盖默认项目选择逻辑：优先保留指定项、其次活跃项目、再非空项目、最后兜底首项。
test("默认项目选择与 Tab 徽标符合活跃度规则", () => {
  const empty = makeProject({ id: "P-empty", name: "空项目" });
  const doneOnly = makeProject({
    id: "P-done",
    name: "已完项目",
    items: [makeItem({ tasks: [makeTask({ status: "已验收" })] })],
  });
  const active = makeProject({
    id: "P-active",
    name: "活跃项目",
    items: [
      makeItem({
        tasks: [
          makeTask({
            status: "待验收",
            updatedAt: "2026-11-29T08:00:00.000Z",
          }),
        ],
      }),
    ],
  });
  const doing = makeProject({
    id: "P-doing",
    name: "推进项目",
    tasks: [
      makeTask({
        status: "进行中",
        updatedAt: "2026-11-30T10:00:00.000Z",
      }),
    ],
  });
  const misc = makeProject({
    id: "P-misc",
    name: "杂项",
    tasks: [makeTask({ id: "T-q", quick: true, status: "已完成" })],
  });
  const emptyMisc = makeProject({ id: "P-misc", name: "杂项" });

  assert.equal(selectDefaultProjectId([]), "");
  assert.equal(
    selectDefaultProjectId([empty, active, misc], "P-empty"),
    "P-empty",
  );
  // 两个活跃项目并存时，应选活跃任务 updatedAt 更新的后一项而非列表首个。
  assert.equal(
    selectDefaultProjectId([empty, doneOnly, active, doing, misc]),
    "P-doing",
  );
  assert.equal(
    selectDefaultProjectId([empty, doneOnly, active, misc]),
    "P-active",
  );
  assert.equal(selectDefaultProjectId([empty, doneOnly, misc]), "P-done");
  assert.equal(selectDefaultProjectId([empty, emptyMisc]), "P-empty");
  assert.equal(selectDefaultProjectId([emptyMisc]), "P-misc");

  assert.deepEqual(projectTabBadge(doing), { text: "1 进行中", tone: "doing" });
  assert.deepEqual(projectTabBadge(active), {
    text: "1 待验收",
    tone: "review",
  });
  assert.deepEqual(projectTabBadge(doneOnly), {
    text: "1 事项",
    tone: "muted",
  });
  assert.deepEqual(projectTabBadge(misc), { text: "1 快记", tone: "muted" });
  assert.deepEqual(projectTabBadge(emptyMisc), { text: "快记", tone: "muted" });

  // 覆盖全 7 种状态与项目直属任务的计数汇总，验证 activeTotal 与各分桶互不遗漏。
  const composite = makeProject({
    id: "P-all",
    name: "复合项目",
    items: [
      makeItem({
        tasks: [
          makeTask({ id: "T-a", status: "待开始" }),
          makeTask({ id: "T-b", status: "已接单" }),
          makeTask({ id: "T-c", status: "进行中" }),
          makeTask({ id: "T-d", status: "待验收" }),
          makeTask({ id: "T-e", status: "已验收" }),
        ],
      }),
    ],
    tasks: [
      makeTask({ id: "T-f", status: "已完成", quick: true }),
      makeTask({ id: "T-g", status: "搁置" }),
    ],
  });
  assert.deepEqual(projectCounts(composite), {
    total: 7,
    activeTotal: 6,
    todo: 1,
    doing: 2,
    review: 1,
    done: 2,
    shelved: 1,
  });
});

// 覆盖 Feat 状态优先级和事项徽标：存在未覆盖 Feat 时不得误标「全部已验收」。
test("Feat 状态聚合与事项真实进度徽标准确", () => {
  const mixed = makeItem({
    features: ["feat01", "feat02", "feat03", "feat04", "feat05", "feat06"],
    tasks: [
      makeTask({ id: "T-1", status: "进行中", feats: ["feat01"] }),
      makeTask({ id: "T-2", status: "待验收", feats: ["feat01", "feat02"] }),
      makeTask({ id: "T-3", status: "待开始", feats: ["feat03"] }),
      makeTask({ id: "T-4", status: "已验收", feats: ["feat04"] }),
      makeTask({ id: "T-5", status: "搁置", feats: ["feat05"] }),
    ],
  });
  assert.equal(featProgress(mixed, "feat01").state, "active");
  assert.equal(featProgress(mixed, "feat02").state, "review");
  assert.equal(featProgress(mixed, "feat03").state, "todo");
  assert.equal(featProgress(mixed, "feat04").state, "done");
  assert.equal(featProgress(mixed, "feat05").state, "shelved");
  assert.equal(featProgress(mixed, "feat06").state, "uncovered");

  assert.equal(itemMeta(mixed).badge.text, "1 进行中");

  const partial = makeItem({
    features: ["feat01", "feat02", "feat03"],
    tasks: [makeTask({ status: "已验收", feats: ["feat01"] })],
  });
  assert.deepEqual(itemMeta(partial).badge, {
    text: "1/3 feat 已验收",
    tone: "partial",
  });

  const allFeatsDone = makeItem({
    features: ["feat01"],
    tasks: [makeTask({ status: "已验收", feats: ["feat01"] })],
  });
  assert.deepEqual(itemMeta(allFeatsDone).badge, {
    text: "全部已验收",
    tone: "done",
  });

  const noFeatsDone = makeItem({
    tasks: [makeTask({ status: "已验收" })],
  });
  assert.deepEqual(itemMeta(noFeatsDone).badge, {
    text: "全部已验收",
    tone: "done",
  });

  const reviewItem = makeItem({ tasks: [makeTask({ status: "待验收" })] });
  assert.equal(itemMeta(reviewItem).badge.text, "1 待验收");

  const todoItem = makeItem({ tasks: [makeTask({ status: "待开始" })] });
  assert.equal(itemMeta(todoItem).badge.text, "1 待开始");

  const shelvedItem = makeItem({ tasks: [makeTask({ status: "搁置" })] });
  assert.deepEqual(itemMeta(shelvedItem).badge, {
    text: "已搁置",
    tone: "shelved",
  });

  const emptyItem = makeItem();
  assert.deepEqual(itemMeta(emptyItem).badge, {
    text: "未拆任务",
    tone: "muted",
  });
});

// 覆盖任务排序、项目筛选、搁置折叠与日期/GitHub 链接工具函数。
test("项目过滤、排序、搁置折叠与辅助格式化覆盖全分支", () => {
  const t1 = makeTask({
    id: "T-done",
    title: "已完成任务",
    status: "已验收",
    updatedAt: "2026-11-28T00:00:00.000Z",
    feats: ["feat01"],
  });
  const t2 = makeTask({
    id: "T-rev",
    title: "待验收任务",
    status: "待验收",
    updatedAt: "2026-11-29T00:00:00.000Z",
    feats: ["feat02"],
  });
  const t3 = makeTask({
    id: "T-shelved",
    title: "历史搁置",
    status: "搁置",
    updatedAt: "2026-11-27T00:00:00.000Z",
  });
  const t4 = makeTask({
    id: "T-direct-doing",
    title: "直属进行中",
    status: "进行中",
    assignee: "codex@mac",
    updatedAt: "2026-11-30T00:00:00.000Z",
  });
  const t5 = makeTask({
    id: "T-direct-shelved",
    title: "直属搁置",
    status: "搁置",
    updatedAt: "2026-11-26T00:00:00.000Z",
  });
  const sorted = sortTasks([t3, t1, t2, t4]);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ["T-direct-doing", "T-rev", "T-done", "T-shelved"],
  );

  const project = makeProject({
    items: [
      makeItem({
        id: "I-done",
        title: "已验收事项",
        features: ["feat01"],
        tasks: [t1],
      }),
      makeItem({
        id: "I-active",
        title: "活跃事项",
        features: ["feat02"],
        tasks: [t2, t3],
      }),
      makeItem({
        id: "I-arch",
        title: "归档事项",
        archived: true,
        tasks: [
          makeTask({ id: "T-arch", title: "归档任务", status: "已验收" }),
        ],
      }),
    ],
    tasks: [t4, t5],
  });

  // 默认视图：活跃事项排在最前并默认展开，归档默认收起，搁置单独折起。
  const viewDefault = filterProject(project, {
    bucket: "全部",
    query: "",
    hideShelved: true,
  });
  assert.equal(viewDefault.items[0]?.item.id, "I-active");
  assert.equal(viewDefault.items[0]?.defaultOpen, true);
  assert.equal(viewDefault.items[0]?.visibleTasks.length, 1);
  assert.equal(viewDefault.items[0]?.shelvedTasks.length, 1);
  assert.equal(viewDefault.items[1]?.item.id, "I-done");
  assert.equal(viewDefault.items[1]?.defaultOpen, false);
  assert.equal(viewDefault.archivedItems[0]?.defaultOpen, false);
  assert.equal(viewDefault.directTasks.length, 1);
  assert.equal(viewDefault.shelvedDirectTasks.length, 1);
  assert.equal(viewDefault.hasAnyMatch, true);

  // 按步骤筛选「待验收」：只剩匹配事项与任务。
  const viewReview = filterProject(project, {
    bucket: "待验收",
    query: "",
    hideShelved: true,
  });
  assert.deepEqual(
    viewReview.items.map((x) => x.item.id),
    ["I-active"],
  );
  assert.equal(viewReview.archivedItems.length, 0);
  assert.equal(viewReview.directTasks.length, 0);

  // 按步骤筛选「已搁置」：展开搁置任务。
  const viewShelved = filterProject(project, {
    bucket: "已搁置",
    query: "",
    hideShelved: true,
  });
  assert.equal(viewShelved.items[0]?.visibleTasks[0]?.id, "T-shelved");
  assert.equal(viewShelved.items[0]?.shelvedTasks.length, 0);
  assert.equal(viewShelved.directTasks[0]?.id, "T-direct-shelved");

  // 关键词按事项标题或 feat 命中。
  const viewQuery = filterProject(project, {
    bucket: "全部",
    query: "feat01",
    hideShelved: false,
  });
  assert.deepEqual(
    viewQuery.items.map((x) => x.item.id),
    ["I-done"],
  );

  // 全无活跃任务的项目默认展开有任务的非归档事项。
  const calmProject = makeProject({
    items: [
      makeItem({
        id: "I-calm",
        title: "全验收事项",
        tasks: [t1],
      }),
    ],
  });
  const calmView = filterProject(calmProject, {
    bucket: "全部",
    query: "",
    hideShelved: true,
  });
  assert.equal(calmView.items[0]?.defaultOpen, true);

  assert.match(
    formatShortDate("2026-11-30T08:00:00.000Z"),
    /^\d{1,2}\/\d{1,2}$/,
  );
  assert.ok(formatFullTime("2026-11-30T08:00:00.000Z").includes("2026"));
  assert.equal(
    buildGithubDocUrl("KtKID/demo", "docs/spec/a b.md", "main"),
    "https://github.com/KtKID/demo/blob/main/docs/spec/a%20b.md",
  );
  assert.equal(
    buildGithubDocUrl("KtKID/demo", "docs/spec/a.md", null),
    "https://github.com/KtKID/demo/blob/HEAD/docs/spec/a.md",
  );
  assert.equal(
    buildGithubDocUrl(undefined, "docs/spec/a.md", "main"),
    undefined,
  );
  assert.equal(buildGithubDocUrl("KtKID/demo", null, "main"), undefined);
});

// T31：验证全局搜索双索引（O(1) ID 精确命中 + 跨项目倒排关键词检索，覆盖常规项目、零散任务与杂项）。
test("全局搜索双索引支持 O(1) ID 精确命中与跨项目关键词检索", () => {
  const itemTask = makeTask({
    id: "T-item-01",
    title: "实现步骤漏斗",
    summary: "支持按步骤统计",
    feats: ["feat07"],
    status: "进行中",
    updatedAt: "2026-11-30T10:00:00.000Z",
  });
  const directTask = makeTask({
    id: "T-3abb97a7-8803-4406-ae69-199faf7dcd43",
    title: "查明占城大师 WebGL 图标漏验",
    summary: "独立对照包复验通过",
    refs: ["reports/cr/cr-report.md"],
    quick: true,
    status: "已完成",
    updatedAt: "2026-11-30T15:54:05.000Z",
  });
  const miscTask = makeTask({
    id: "T-misc-01",
    title: "Scening 切换 LM Studio",
    summary: "核对三批截图",
    quick: true,
    status: "已完成",
    updatedAt: "2026-11-30T13:53:18.000Z",
  });

  const projects: TreeProject[] = [
    makeProject({
      id: "P-mingting",
      name: "x-mingting",
      items: [
        makeItem({ id: "I-1", title: "任务记录", tasks: [itemTask] }),
      ],
    }),
    makeProject({
      id: "P-zdds",
      name: "zdds",
      tasks: [directTask],
    }),
    makeProject({
      id: "P-misc",
      name: "杂项",
      tasks: [miscTask],
    }),
  ];

  const index = buildGlobalSearchIndex(projects);

  // O(1) ID 哈希精确命中（支持大小写）
  assert.equal(
    index.idMap.get("T-3abb97a7-8803-4406-ae69-199faf7dcd43")?.task.id,
    "T-3abb97a7-8803-4406-ae69-199faf7dcd43",
  );
  const byExactId = searchGlobalTasks(
    index,
    "t-3abb97a7-8803-4406-ae69-199faf7dcd43",
  );
  assert.equal(byExactId.exactMatch?.task.id, directTask.id);
  assert.equal(byExactId.exactMatch?.locationLabel, "zdds · 零散任务");
  assert.equal(byExactId.matches[0]?.task.id, directTask.id);

  // 空串返回空结果
  assert.deepEqual(searchGlobalTasks(index, "   "), { matches: [] });

  // 跨项目英文关键词（大小写不敏感）与单字命中
  const byWebgl = searchGlobalTasks(index, "webgl 复验");
  assert.equal(byWebgl.matches.length, 1);
  assert.equal(byWebgl.matches[0]?.project.id, "P-zdds");

  // 杂项任务可被全局搜索命中
  const byMisc = searchGlobalTasks(index, "LM Studio");
  assert.equal(byMisc.matches.length, 1);
  assert.equal(byMisc.matches[0]?.locationLabel, "杂项 · 快记");

  // 事项任务可通过 feat、项目名与 refs 命中，单字也能匹配，精确 ID 在多命中时仍置顶
  const byFeat = searchGlobalTasks(index, "feat07");
  assert.equal(byFeat.matches[0]?.locationLabel, "x-mingting · 任务记录");
  assert.equal(searchGlobalTasks(index, "x-mingting").matches[0]?.task.id, itemTask.id);
  assert.equal(searchGlobalTasks(index, "cr-report").matches[0]?.task.id, directTask.id);
  assert.equal(searchGlobalTasks(index, "漏").matches.length, 2);

  // 不存在词返回空
  assert.deepEqual(searchGlobalTasks(index, "不存在的关键词xyz"), {
    matches: [],
  });
});
