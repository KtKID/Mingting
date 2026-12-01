import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { outputs } from "../src/shared/task-records.js";

// 冷启动干净上下文直接访问 /records，验证 /api/bootstrap 响应完成后再发 tree，且无会话报错。
test("冷启动直接打开任务记录无会话报错", async ({ page }) => {
  const sequence: string[] = [];
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (pathname === "/api/bootstrap") sequence.push("bootstrap:done");
  });
  await page.route("**/api/bootstrap", async (route) => {
    sequence.push("bootstrap:start");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await route.continue();
  });
  await page.route("**/api/task-records/tree", async (route) => {
    sequence.push("tree:start");
    await route.continue();
  });
  await page.goto("/records");
  await expect(page.getByRole("button", { name: "添加项目" })).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(sequence.slice(0, 3)).toEqual([
    "bootstrap:start",
    "bootstrap:done",
    "tree:start",
  ]);
});

// 从普通 MCP 登记数据，验证项目 Tab、进度视图、杂项快记和详情来自正式记录库。
test("普通 MCP 记录在进度视图中展示", async ({ page, baseURL }, testInfo) => {
  if (!baseURL) throw new Error("回归测试缺少服务地址");
  const suffix = testInfo.project.name;
  const projectName = `接入项目 ${suffix}`;
  const otherName = `另一个项目 ${suffix}`;
  const quickTitle = `快捷记录 ${suffix}`;
  const oldQuickTitle = `较早的快记 ${suffix}`;
  const client = new Client({ name: "codex-records-smoke", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", baseURL)),
    );
    async function call(
      name: keyof typeof outputs,
      args: Record<string, unknown>,
    ) {
      const result = await client.callTool({ name, arguments: args });
      expect(
        result.isError,
        `${name}: ${JSON.stringify(result.content)}`,
      ).not.toBe(true);
      return result.structuredContent;
    }
    const addProject = async (name: string, slug: string) =>
      outputs.resolve_project.parse(
        await call("resolve_project", {
          name,
          git_remotes: [`https://github.com/ktkid/${slug}-${suffix}.git`],
        }),
      ).project;
    const project = await addProject(projectName, "records-smoke");
    const other = await addProject(otherName, "records-other");
    const item = outputs.record_item.parse(
      await call("record_item", {
        project_id: project.id,
        title: "正式事项",
        summary: "事项摘要",
        doc: "docs/spec/project.md",
        features: ["feat01", "feat02"],
      }),
    ).item;
    const archived = outputs.record_item.parse(
      await call("record_item", {
        project_id: project.id,
        title: "已归档事项",
        summary: "",
        doc: "docs/spec/archive.md",
      }),
    ).item;
    await call("update_item", { item_id: archived.id, archived: true });
    const recordInput = {
      title: "正式任务",
      actor: "codex@mac",
      type: "开发",
      summary: "原摘要",
    };
    const task = outputs.record_task.parse(
      await call("record_task", {
        ...recordInput,
        project_id: project.id,
        item_id: item.id,
        doc: "docs/spec/tasks/live.md",
        phase: 2,
        feats: ["feat01"],
        assignee: "codex@mac",
        branch: "main",
      }),
    ).task;
    await call("update_task_record", {
      task_id: task.id,
      actor: "codex@mac",
      summary: "真实进度摘要",
      metrics: { 覆盖率: "100%" },
    });
    await call("record_task", {
      ...recordInput,
      title: "直接归到其他项目",
      project_id: other.id,
      doc: "docs/spec/direct.md",
    });
    await call("import_records", {
      project_id: project.id,
      plan: {
        items: [],
        tasks: [
          {
            title: "历史登记任务",
            type: "开发",
            status: "已验收",
            summary: "历史摘要",
            doc: "docs/spec/tasks/history.md",
            itemDoc: "docs/spec/project.md",
          },
        ],
      },
    });
    const firstQuick = outputs.quick_record.parse(
      await call("quick_record", {
        title: oldQuickTitle,
        summary: "先写的一条",
        actor: "codex@mac",
        request_id: `records-smoke-old-${suffix}`,
      }),
    ).task;
    await expect
      .poll(Date.now)
      .toBeGreaterThan(Date.parse(firstQuick.updatedAt));
    const latestQuick = outputs.quick_record.parse(
      await call("quick_record", {
        title: quickTitle,
        summary: "快记摘要",
        actor: "codex@mac",
        refs: ["临时调研材料"],
        request_id: `records-smoke-${suffix}`,
      }),
    ).task;

    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "工作空间页面" });
    await expect(
      nav.getByRole("link", { name: "任务记录", exact: true }),
    ).toHaveCount(1);
    const pageRecordRequests: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (
        pathname.startsWith("/api/task-records/") ||
        pathname.startsWith("/api/project-records/")
      ) {
        pageRecordRequests.push(`${request.method()} ${pathname}`);
      }
    });
    await nav.getByRole("link", { name: "任务记录", exact: true }).click();
    await expect(page).toHaveURL(/\/records$/);

    const tabs = page.getByRole("tablist", { name: "项目" }).getByRole("tab");
    await expect(tabs.last()).toContainText("杂项");
    await tabs.filter({ hasText: projectName }).click();
    await expect(
      page.getByRole("button", { name: /feat01 · 进行中/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /feat02 · 未开始/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /已归档事项/ }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("直接归到其他项目")).toHaveCount(0);

    const taskRow = page.getByRole("button", { name: /正式任务/ });
    await expect(taskRow).toContainText("2 期");
    await expect(taskRow).toContainText("feat01");
    await expect(taskRow).toContainText("codex@mac");
    await expect(taskRow).toContainText("进行中");
    await taskRow.click();

    const detail = page.getByRole("dialog", { name: "任务详情" });
    await expect(detail).toContainText(task.id);
    await expect(detail).toContainText("覆盖率");
    await expect(detail).toContainText("100%");
    await expect(
      detail.getByRole("link", { name: "docs/spec/tasks/live.md" }),
    ).toHaveAttribute(
      "href",
      `https://github.com/ktkid/records-smoke-${suffix}/blob/main/docs/spec/tasks/live.md`,
    );
    await expect(detail.locator(".records-timeline li")).toHaveCount(2);
    await expect(detail.locator(".records-timeline li").first()).toContainText(
      "新建",
    );
    await expect(detail.locator(".records-timeline li").last()).toContainText(
      "真实进度摘要",
    );
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();

    // 历史导入任务的来源标记在详情页可见。
    await page.getByRole("button", { name: /历史登记任务/ }).click();
    await expect(detail).toContainText("历史导入");
    await page.keyboard.press("Escape");

    // 切换到另一个项目看到项目直属零散任务。
    await tabs.filter({ hasText: otherName }).click();
    await expect(
      page.getByRole("button", { name: /直接归到其他项目/ }),
    ).toBeVisible();

    // 切换到杂项 Tab，按时间倒序展示快记且无补扫按钮。
    await tabs.last().click();
    await expect(page.getByRole("button", { name: /^补扫/ })).toHaveCount(0);
    const quickRows = page.locator(".records-quick-row").filter({
      hasText: new RegExp(`${quickTitle}|${oldQuickTitle}`),
    });
    await expect(quickRows).toHaveCount(2);
    await expect(quickRows.first()).toContainText(quickTitle);
    await expect(quickRows.first()).toContainText("快记摘要");
    await expect(quickRows.first()).toContainText("临时调研材料");
    await expect(quickRows.last()).toContainText(oldQuickTitle);
    await quickRows.first().click();
    await expect(
      detail.getByRole("heading", { name: quickTitle }),
    ).toBeVisible();
    await expect(detail.getByRole("heading", { name: "参考" })).toBeVisible();
    await expect(
      detail.getByText("临时调研材料", { exact: true }),
    ).toBeVisible();
    expect(pageRecordRequests).toEqual([
      "GET /api/task-records/tree",
      `GET /api/task-records/tasks/${task.id}`,
      expect.stringMatching(/^GET \/api\/task-records\/tasks\/T-/),
      `GET /api/task-records/tasks/${latestQuick.id}`,
    ]);
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
  } finally {
    await client.close();
  }
});

// 验证默认选中活跃项目、步骤漏斗筛选、搜索、搁置开关、Feat 高亮与详情交互。
test("步骤漏斗筛选、搜索与 Feat 联动高亮", async ({ page }) => {
  const reviewTask = {
    id: "T-review",
    title: "审批弹窗交互",
    summary: "长摘要不在列表铺开",
    status: "待验收",
    phase: 2,
    feats: ["feat01"],
    assignee: "codex@mac",
    updatedAt: "2026-11-30T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const doneTask = {
    id: "T-done",
    title: "模型配置底座",
    summary: "已验收摘要",
    status: "已验收",
    phase: 1,
    feats: ["feat02"],
    assignee: null,
    updatedAt: "2026-11-28T08:00:00Z",
    imported: true,
    quick: false,
    refs: [],
  };
  const shelvedTask = {
    id: "T-shelved",
    title: "废弃草案",
    summary: "先不做",
    status: "搁置",
    phase: null,
    feats: ["feat03"],
    assignee: null,
    updatedAt: "2026-11-25T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const directTask = {
    id: "T-direct",
    title: "独立巡检任务",
    summary: "巡检",
    status: "待开始",
    phase: null,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-29T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const directQuick = {
    id: "T-direct-quick",
    title: "项目内快记",
    summary: "顺手记一下",
    status: "已完成",
    phase: null,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-28T08:00:00Z",
    imported: false,
    quick: true,
    refs: ["https://github.com/KtKID/demo"],
  };
  const directShelved = {
    id: "T-direct-shelved",
    title: "搁置零散项",
    summary: "暂缓",
    status: "搁置",
    phase: null,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-24T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const todoTask1 = {
    id: "T-todo-1",
    title: "待办甲",
    summary: "待开始",
    status: "待开始",
    phase: 2,
    feats: ["feat01"],
    assignee: null,
    updatedAt: "2026-11-29T09:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const todoTask2 = {
    id: "T-todo-2",
    title: "待办乙",
    summary: "待开始",
    status: "待开始",
    phase: 2,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-28T09:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const partialDoneTask = {
    id: "T-partial",
    title: "一期已验收任务",
    summary: "一期完成",
    status: "已验收",
    phase: 1,
    feats: ["feat01"],
    assignee: null,
    updatedAt: "2026-11-27T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const archivedTask = {
    id: "T-arch",
    title: "历史归档任务",
    summary: "已归档",
    status: "已验收",
    phase: 1,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-20T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  const shelvedOnlyTask = {
    id: "T-shelved-only",
    title: "整项搁置任务",
    summary: "取消",
    status: "搁置",
    phase: null,
    feats: [],
    assignee: null,
    updatedAt: "2026-11-21T08:00:00Z",
    imported: false,
    quick: false,
    refs: [],
  };
  await page.route("**/api/task-records/tree", (r) =>
    r.fulfill({
      json: {
        projects: [
          { id: "P-empty", name: "空项目", items: [], tasks: [] },
          {
            id: "P-1",
            name: "项目甲",
            githubRepo: "KtKID/demo",
            items: [
              {
                id: "I-1",
                title: "核心流程事项",
                archived: false,
                features: ["feat01", "feat02", "feat03", "feat04"],
                coveredFeatures: ["feat01", "feat02", "feat03"],
                tasks: [reviewTask, doneTask, shelvedTask],
              },
              {
                id: "I-todo",
                title: "待开工事项",
                archived: false,
                features: ["feat01"],
                coveredFeatures: ["feat01"],
                tasks: [todoTask1, todoTask2],
              },
              {
                id: "I-partial",
                title: "分期事项",
                archived: false,
                features: ["feat01", "feat02"],
                coveredFeatures: ["feat01"],
                tasks: [partialDoneTask],
              },
              {
                id: "I-shelved",
                title: "全搁置事项",
                archived: false,
                features: [],
                coveredFeatures: [],
                tasks: [shelvedOnlyTask],
              },
              {
                id: "I-2",
                title: "归档事项",
                archived: true,
                features: [],
                coveredFeatures: [],
                tasks: [archivedTask],
              },
            ],
            tasks: [directTask, directQuick, directShelved],
          },
          { id: "P-misc", name: "杂项", items: [], tasks: [] },
        ],
      },
    }),
  );
  await page.route("**/api/task-records/tasks/*", (r) => {
    const taskId = r.request().url().split("/").pop() ?? "T-review";
    const base =
      [
        reviewTask,
        doneTask,
        shelvedTask,
        directTask,
        directQuick,
        directShelved,
        archivedTask,
      ].find((t) => t.id === taskId) ?? reviewTask;
    return r.fulfill({
      json: {
        task: {
          ...base,
          projectId: "P-1",
          itemId: base.id.startsWith("T-direct") ? null : "I-1",
          type: "开发",
          fixes: base.id === "T-review" ? "T-done" : null,
          doc: base.quick ? null : "docs/spec/a.md",
          branch: "main",
          metrics: base.id === "T-review" ? { 测试通过: "18/18" } : {},
          acceptedBy: base.id === "T-review" ? "用户" : null,
          acceptanceNote: base.id === "T-review" ? "界面清晰通过" : null,
          createdAt: base.updatedAt,
        },
        item: null,
        events: [
          {
            seq: 1,
            at: base.updatedAt,
            actor: "codex@mac",
            kind: base.id === "T-review" ? "takeover" : "status",
            from: "进行中",
            to: base.status,
            summary: base.id === "T-review" ? "接手并交付待验收" : "状态更新",
          },
        ],
        fixed_by:
          base.id === "T-review"
            ? [
                {
                  ...doneTask,
                  projectId: "P-1",
                  itemId: "I-1",
                  type: "修复",
                  fixes: "T-review",
                  doc: "docs/spec/fix.md",
                  branch: null,
                  metrics: {},
                  acceptedBy: null,
                  acceptanceNote: null,
                  createdAt: doneTask.updatedAt,
                },
              ]
            : [],
      },
    });
  });
  await page.goto("/records");

  // 自动选中活跃项目「项目甲」，核对顶部概览汇总、步骤漏斗计数、各事项徽标与默认收起状态。
  await expect(page.getByRole("tab", { name: /项目甲/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const overview = page.getByRole("region", { name: "项目进度概览" });
  await expect(overview).toContainText("4 / 8 活跃任务已验收");
  await expect(overview.getByRole("button", { name: /^全部/ })).toHaveText(
    "全部 11",
  );
  await expect(overview.getByRole("button", { name: /^待开始/ })).toHaveText(
    "待开始 3",
  );
  await expect(overview.getByRole("button", { name: /^进行中/ })).toHaveText(
    "进行中 0",
  );
  await expect(overview.getByRole("button", { name: /^待验收/ })).toHaveText(
    "待验收 1",
  );
  await expect(overview.getByRole("button", { name: /^已验收/ })).toHaveText(
    "已验收 4",
  );
  await expect(overview.getByRole("button", { name: /^已搁置/ })).toHaveText(
    "已搁置 3",
  );
  await expect(page.getByRole("button", { name: /分期事项/ })).toContainText(
    "1/2 feat 已验收",
  );
  await expect(page.getByRole("button", { name: /待开工事项/ })).toContainText(
    "2 待开始",
  );
  await expect(page.getByRole("button", { name: /全搁置事项/ })).toContainText(
    "已搁置",
  );
  await expect(page.getByText("废弃草案")).toBeHidden();

  // 折叠再展开「核心流程事项」，并展开和点开其内部搁置任务。
  const coreToggle = page.getByRole("button", { name: /核心流程事项/ });
  await coreToggle.click();
  await expect(coreToggle).toHaveAttribute("aria-expanded", "false");
  await coreToggle.click();
  await expect(coreToggle).toHaveAttribute("aria-expanded", "true");

  const coreFold = page
    .locator(".records-item-card")
    .filter({ hasText: "核心流程事项" })
    .getByRole("button", { name: /已收起 1 条已搁置任务/ });
  await coreFold.click();
  await expect(page.getByRole("button", { name: /废弃草案/ })).toBeVisible();
  await page.getByRole("button", { name: /废弃草案/ }).click();
  const detail = page.getByRole("dialog", { name: "任务详情" });
  await expect(detail).toContainText("变更状态");
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 零散任务：点开直属普通任务、直属快记，并展开点开直属搁置任务。
  await page.getByRole("button", { name: /独立巡检任务/ }).click();
  await expect(
    detail.getByRole("heading", { name: "独立巡检任务" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();
  await page.getByRole("button", { name: /项目内快记/ }).click();
  await expect(
    detail.getByRole("heading", { name: "项目内快记" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();
  const directSection = page.getByRole("region", { name: "零散任务" });
  await directSection
    .getByRole("button", { name: /已收起 1 条已搁置任务/ })
    .click();
  await directSection.getByRole("button", { name: /搁置零散项/ }).click();
  await expect(
    detail.getByRole("heading", { name: "搁置零散项" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 归档事项默认收起，手动展开后可点开归档任务。
  const archToggle = page.getByRole("button", { name: /归档事项/ });
  await expect(archToggle).toHaveAttribute("aria-expanded", "false");
  await archToggle.click();
  await page.getByRole("button", { name: /历史归档任务/ }).click();
  await expect(
    detail.getByRole("heading", { name: "历史归档任务" }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 点击 Feat 胶囊高亮对应任务，再次点击取消高亮。
  const featBtn = page.getByRole("button", { name: /feat01 · 待验收/ });
  await featBtn.click();
  await expect(featBtn).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: /审批弹窗交互/ }),
  ).toHaveAttribute("data-feat-match", "true");
  await expect(
    page.getByRole("button", { name: /模型配置底座/ }),
  ).toHaveAttribute("data-feat-match", "false");
  await featBtn.click();
  await expect(featBtn).toHaveAttribute("aria-pressed", "false");

  // 点击顶部步骤漏斗「待验收」只显示待验收任务。
  await page.getByRole("button", { name: /^待验收/ }).click();
  await expect(
    page.getByRole("button", { name: /审批弹窗交互/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /模型配置底座/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: /独立巡检任务/ })).toHaveCount(
    0,
  );

  // 点击「已搁置」直接展示搁置任务。
  await page.getByRole("button", { name: /^已搁置/ }).click();
  await expect(page.getByRole("button", { name: /废弃草案/ })).toBeVisible();

  // 切回「全部」并用全局搜索框按关键词搜索，再测试无匹配空状态。
  await page.getByRole("button", { name: /^全部/ }).click();
  const search = page.getByLabel("全局搜索任务 ID、事项、feat 或关键词");
  await search.fill("独立巡检");
  await expect(
    page.getByRole("button", { name: /独立巡检任务/ }),
  ).toBeVisible();
  await expect(page.getByText("核心流程事项")).toHaveCount(0);
  await search.fill("不存在的关键词xyz");
  await expect(page.getByText("未找到匹配任务")).toBeVisible();
  await search.fill("");

  // 切换「收起已搁置」复选框，确认搁置任务直接展示。
  await page.getByLabel("收起已搁置").uncheck();
  await expect(page.getByRole("button", { name: /废弃草案/ })).toBeVisible();

  // 回归检查：步骤轨未到达圆点不能撞到全局 .empty 样式被拉长。
  const dotBox = await page
    .locator(".records-step-dot.step-empty")
    .first()
    .boundingBox();
  expect(dotBox?.height ?? 999).toBeLessThanOrEqual(16);

  // 确认列表行不铺开长摘要且不显示历史导入标记；打开任务详情后再核对 4 步进度条、完整摘要、指标、验收、关联修复与中文事件。
  await expect(page.getByText("长摘要不在列表铺开")).toHaveCount(0);
  await expect(page.getByText("历史导入")).toHaveCount(0);
  await page.getByRole("button", { name: /审批弹窗交互/ }).click();
  const detailSteps = detail.getByRole("list", { name: "任务进度步骤" });
  await expect(detailSteps.locator("li")).toHaveCount(4);
  await expect(detailSteps.locator("li.step-current")).toHaveText("待验收");
  await expect(detail).toContainText("长摘要不在列表铺开");
  await expect(detail).toContainText("接手任务");
  await expect(detail).toContainText("18/18");
  await expect(detail).toContainText("界面清晰通过");
  await expect(detail).toContainText("模型配置底座");
  await expect(
    detail.getByRole("link", { name: "docs/spec/a.md" }),
  ).toHaveAttribute(
    "href",
    "https://github.com/KtKID/demo/blob/main/docs/spec/a.md",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 详情接口报错时正常显示错误。
  await page.route("**/api/task-records/tasks/T-review", (route) =>
    route.fulfill({ status: 404, json: { error: "任务不存在，请检查编号" } }),
  );
  await page.getByRole("button", { name: /审批弹窗交互/ }).click();
  await expect(detail.getByRole("alert")).toContainText(
    "任务不存在，请检查编号",
  );
  // 点击弹窗遮罩关闭。
  await detail.click({ position: { x: 2, y: 2 } });
});

// 选择器取消和导入失败保留视图；成功回执显示新增、已有数量并重新读取。
test("添加项目与补扫反馈", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/task-records/tree", (r) => {
    reads++;
    return r.fulfill({
      json: { projects: [{ id: "P-1", name: "项目甲", items: [], tasks: [] }] },
    });
  });
  await page.route("**/api/project-records/choose-directory", (r) =>
    r.fulfill({ json: { status: "cancelled" } }),
  );
  await page.route("**/api/task-records/import", async (r) => {
    const body = r.request().postDataJSON();
    if (body.projectRoot === "/wrong")
      return r.fulfill({ status: 400, json: { error: "项目不匹配" } });
    return r.fulfill({
      json: {
        projectId: "P-1",
        items: { created: 1, existing: 2, rows: [] },
        tasks: { created: 3, existing: 4, rows: [] },
        warnings: ["一条历史回填提示"],
      },
    });
  });
  await page.goto("/records");
  await page.getByRole("button", { name: "添加项目" }).click();
  const form = page.getByRole("form", { name: "添加项目" });
  await form.getByRole("button", { name: "选择文件夹" }).click();
  await expect(form.getByRole("status")).toContainText("已取消");
  await form.getByLabel("项目目录").fill("/repo");
  await form.getByRole("button", { name: "开始导入" }).click();
  await expect(page.getByRole("status")).toContainText("事项新增 1");
  await expect(page.getByText("一条历史回填提示")).toBeHidden();
  await page.getByText("查看 1 条导入提示").click();
  await expect(page.getByText("一条历史回填提示")).toBeVisible();
  expect(reads).toBe(2);
  await page.getByRole("button", { name: "补扫 项目甲" }).click();
  const rescan = page.getByRole("form", { name: "补扫 项目甲" });
  await rescan.getByLabel("项目目录").fill("/wrong");
  await rescan.getByRole("button", { name: "开始补扫" }).click();
  await expect(page.getByRole("alert")).toContainText("项目不匹配");
  await expect(page.getByRole("tab", { name: /项目甲/ })).toBeVisible();
  expect(reads).toBe(2);
  await rescan.getByRole("button", { name: "取消", exact: true }).click();
  await expect(rescan).toBeHidden();
  await page.route("**/api/project-records/choose-directory", (route) =>
    route.fulfill({ status: 503, json: { error: "无法打开文件夹选择器" } }),
  );
  await page.getByRole("button", { name: "添加项目" }).click();
  await form.getByRole("button", { name: "选择文件夹" }).click();
  await expect(form.getByRole("alert")).toContainText("无法打开文件夹选择器");
  await expect(form.getByLabel("项目目录")).toBeEditable();
});

// 服务读取失败时页面展示原因，并阻止尚未初始化的导入操作。
test("任务树读取失败时反馈错误", async ({ page }) => {
  await page.route("**/api/task-records/tree", (route) =>
    route.fulfill({ status: 503, json: { error: "读取任务记录失败" } }),
  );
  await page.goto("/records");
  await expect(page.getByRole("alert")).toHaveText("读取任务记录失败");
  await expect(page.getByRole("button", { name: "添加项目" })).toBeEnabled();
});

// 通过真实网页入口导入同一 Git 样本，核对补扫保留已验收状态和来源。
test("真实目录导入和补扫", async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), "mingting-records-web-"));
  const projectName = basename(root);
  const other = join(root, "another-repo");
  const specDir = join(root, "docs", "spec", "demo");
  const tasksDir = join(specDir, "tasks");
  try {
    await mkdir(tasksDir, { recursive: true });
    await mkdir(other);
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", [
      "-C",
      root,
      "remote",
      "add",
      "origin",
      `https://github.com/KtKID/${projectName}.git`,
    ]);
    execFileSync("git", ["init", "-q", other]);
    execFileSync("git", [
      "-C",
      other,
      "remote",
      "add",
      "origin",
      `https://github.com/KtKID/${projectName}-other.git`,
    ]);
    const spec = join(specDir, "spec.md");
    const specText = "# 导入验收事项\n\n验收说明。\n\n## feat01: 验证导入\n";
    const oldTask = join(tasksDir, "a.md");
    await writeFile(spec, specText);
    await writeFile(
      oldTask,
      "# 原始任务\n> 状态：已验收\n\n原摘要和 feat01。\n",
    );

    await page.goto("/");
    await page.getByRole("link", { name: "任务记录", exact: true }).click();
    await expect(page).toHaveURL(/\/records$/);
    await page.getByRole("button", { name: "添加项目" }).click();
    const addForm = page.getByRole("form", { name: "添加项目" });
    await addForm.getByLabel("项目目录").fill(root);
    await addForm.getByRole("button", { name: "开始导入" }).click();
    await expect(page.getByRole("status")).toContainText("任务新增 1");
    await expect(page.getByRole("button", { name: /原始任务/ })).toContainText(
      "已验收",
    );

    const modifiedText = "# 已改名的原文\n> 状态：进行中\n\n变更后的摘要。\n";
    await writeFile(oldTask, modifiedText);
    await writeFile(
      join(tasksDir, "b.md"),
      "# 新增任务\n> 状态：进行中\n\n补扫才写入。\n",
    );
    await page.getByRole("button", { name: `补扫 ${projectName}` }).click();
    const rescan = page.getByRole("form", { name: `补扫 ${projectName}` });
    await rescan.getByLabel("项目目录").fill(root);
    await rescan.getByRole("button", { name: "开始补扫" }).click();
    await expect(page.getByRole("status")).toContainText("任务新增 1，已有 1");
    const original = page.getByRole("button", { name: /原始任务/ });
    await expect(original).toContainText("已验收");
    await expect(page.getByRole("button", { name: /新增任务/ })).toContainText(
      "进行中",
    );
    await original.click();
    const detail = page.getByRole("dialog", { name: "任务详情" });
    await expect(
      detail.getByRole("link", { name: "docs/spec/demo/tasks/a.md" }),
    ).toHaveAttribute(
      "href",
      `https://github.com/ktkid/${projectName.toLowerCase()}/blob/HEAD/docs/spec/demo/tasks/a.md`,
    );
    await expect(detail).toContainText("时间线");
    await detail.getByRole("button", { name: "关闭任务详情" }).click();

    await page.getByRole("button", { name: `补扫 ${projectName}` }).click();
    await rescan.getByLabel("项目目录").fill(other);
    await rescan.getByRole("button", { name: "开始补扫" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "所选目录与目标项目不一致",
    );
    await expect(original).toBeVisible();
    expect(await readFile(spec, "utf8")).toBe(specText);
    expect(await readFile(oldTask, "utf8")).toBe(modifiedText);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// T32：验证跨项目全局搜索（含杂项与零散任务）、精确任务 ID 回车直达及 ?task= 直达链接。
test("跨项目全局搜索、精确 ID 回车直达与 URL 参数直达", async ({ page }) => {
  await page.route("**/api/task-records/tree", (route) =>
    route.fulfill({
      json: {
        projects: [
          {
            id: "P-alpha",
            name: "项目甲",
            items: [
              {
                id: "I-1",
                title: "核心流程",
                archived: false,
                features: ["feat01"],
                coveredFeatures: ["feat01"],
                tasks: [
                  {
                    id: "T-alpha-01",
                    title: "审批弹窗",
                    summary: "正常流程",
                    status: "进行中",
                    phase: 1,
                    feats: ["feat01"],
                    assignee: "codex@mac",
                    updatedAt: "2026-11-30T10:00:00.000Z",
                    imported: false,
                    quick: false,
                    refs: [],
                  },
                ],
              },
            ],
            tasks: [],
          },
          {
            id: "P-zdds",
            name: "zdds",
            items: [],
            tasks: [
              {
                id: "T-3abb97a7-8803-4406-ae69-199faf7dcd43",
                title: "查明占城大师 WebGL 图标漏验",
                summary: "对照包复验通过",
                status: "已完成",
                phase: null,
                feats: [],
                assignee: null,
                updatedAt: "2026-11-30T15:54:05.000Z",
                imported: false,
                quick: true,
                refs: ["reports/cr/cr-report.md"],
              },
            ],
          },
          {
            id: "P-misc",
            name: "杂项",
            items: [],
            tasks: [
              {
                id: "T-misc-01",
                title: "Scening 切换 LM Studio",
                summary: "核对三批截图",
                status: "已完成",
                phase: null,
                feats: [],
                assignee: null,
                updatedAt: "2026-11-30T13:53:18.000Z",
                imported: false,
                quick: true,
                refs: [],
              },
            ],
          },
        ],
      },
    }),
  );

  await page.route("**/api/task-records/tasks/*", (route) => {
    const id = route.request().url().split("/").pop() ?? "";
    const detailTask =
      id === "T-alpha-01"
        ? {
            id,
            projectId: "P-alpha",
            itemId: "I-1",
            title: "审批弹窗",
            type: "开发",
            phase: 1,
            feats: ["feat01"],
            fixes: null,
            doc: null,
            branch: null,
            quick: false,
            refs: [],
            summary: "正常流程",
            status: "进行中",
            assignee: "codex@mac",
            metrics: {},
            acceptedBy: null,
            acceptanceNote: null,
            createdAt: "2026-11-30T10:00:00.000Z",
            updatedAt: "2026-11-30T10:00:00.000Z",
          }
        : {
            id,
            projectId: "P-zdds",
            itemId: null,
            title: "查明占城大师 WebGL 图标漏验",
            type: "杂项",
            phase: null,
            feats: [],
            fixes: null,
            doc: null,
            branch: null,
            quick: true,
            refs: ["reports/cr/cr-report.md"],
            summary: "对照包复验通过",
            status: "已完成",
            assignee: null,
            metrics: {},
            acceptedBy: null,
            acceptanceNote: null,
            createdAt: "2026-11-30T15:54:05.000Z",
            updatedAt: "2026-11-30T15:54:05.000Z",
          };
    return route.fulfill({
      json: {
        task: detailTask,
        item: null,
        events: [],
        fixed_by: [],
      },
    });
  });

  await page.goto("/records");
  // 先切换到「杂项」Tab，验证在杂项页依然可用全局搜索并点击结果行直达「项目甲」。
  await page.getByRole("tab", { name: /杂项/ }).click();
  const search = page.getByLabel("全局搜索任务 ID、事项、feat 或关键词");
  await search.fill("审批弹窗");
  await page.getByRole("button", { name: /审批弹窗/ }).click();
  await expect(page.getByRole("tab", { name: /项目甲/ })).toHaveAttribute("aria-selected", "true");
  const detail = page.getByRole("dialog", { name: "任务详情" });
  await expect(detail.getByRole("heading", { name: "审批弹窗" })).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 搜索「杂项」快记。
  await search.fill("LM Studio");
  await expect(page.getByRole("button", { name: /Scening 切换 LM Studio/ })).toContainText("杂项 · 快记");

  // 输入精确任务 ID，置顶显示「ID 精确匹配」并按回车直达 zdds 详情。
  await search.fill("T-3abb97a7-8803-4406-ae69-199faf7dcd43");
  await expect(page.getByText("ID 精确匹配")).toBeVisible();
  await search.press("Enter");
  await expect(page.getByRole("tab", { name: /zdds/ })).toHaveAttribute("aria-selected", "true");
  await expect(detail.getByRole("heading", { name: "查明占城大师 WebGL 图标漏验" })).toBeVisible();
  await detail.getByRole("button", { name: "关闭任务详情" }).click();

  // 清空搜索恢复当前项目视图。
  await page.getByRole("button", { name: "清空搜索" }).click();
  await expect(page.getByRole("button", { name: /查明占城大师 WebGL 图标漏验/ })).toBeVisible();

  // 通过 ?task= 直达链接访问时自动切项目并打开详情。
  await page.goto("/records?task=T-3abb97a7-8803-4406-ae69-199faf7dcd43");
  await expect(page.getByRole("tab", { name: /zdds/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("dialog", { name: "任务详情" })).toBeVisible();
});
