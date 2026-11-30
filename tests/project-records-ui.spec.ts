import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { outputs } from "../src/shared/task-records.js";

// 从普通 MCP 登记数据，验证网页读取的项目归属和事件来自正式记录库。
test("普通 MCP 记录在真实任务树中展示", async ({ page, baseURL }, testInfo) => {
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
          git_remote: `https://github.com/ktkid/${slug}-${suffix}.git`,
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
    const projects = page.locator(".records-tree > details");
    await expect(projects.last().locator("summary").first()).toContainText(
      "杂项",
    );
    const primary = projects.filter({
      has: page.getByText(projectName, { exact: true }),
    });
    await primary.getByText(projectName, { exact: true }).click();
    await expect(primary.getByText("feat01 · 已覆盖")).toBeVisible();
    await expect(primary.getByText("feat02 · 未覆盖")).toBeVisible();
    await expect(
      primary.locator("details").filter({ hasText: "已归档事项" }),
    ).not.toHaveAttribute("open", "");
    await expect(
      primary.getByRole("button", { name: /历史登记任务/ }),
    ).toContainText("导入");
    await expect(primary.getByText("直接归到其他项目")).toHaveCount(0);
    const otherProject = projects.filter({
      has: page.getByText(otherName, { exact: true }),
    });
    await otherProject.getByText(otherName, { exact: true }).click();
    await expect(
      otherProject.getByRole("button", { name: /直接归到其他项目/ }),
    ).toBeVisible();
    await projects.last().getByText("杂项", { exact: true }).click();
    const quickRows = projects
      .last()
      .getByRole("button")
      .filter({
        hasText: new RegExp(`${quickTitle}|${oldQuickTitle}`),
      });
    await expect(quickRows).toHaveCount(2);
    await expect(quickRows.first()).toContainText(quickTitle);
    await expect(quickRows.first()).toContainText("临时调研材料");
    await expect(quickRows.last()).toContainText(oldQuickTitle);

    const taskRow = primary.getByRole("button", { name: /正式任务/ });
    await expect(taskRow).toContainText("进行中 · 2 期 · feat01 · codex@mac");
    await taskRow.click();
    const detail = page.getByRole("dialog", { name: "任务详情" });
    await expect(detail).toContainText(task.id);
    await expect(
      detail.getByRole("link", { name: "docs/spec/tasks/live.md" }),
    ).toHaveAttribute(
      "href",
      `https://github.com/ktkid/records-smoke-${suffix}/blob/main/docs/spec/tasks/live.md`,
    );
    await expect(detail.locator(".records-timeline li")).toHaveCount(2);
    await expect(detail.locator(".records-timeline li").last()).toContainText(
      "真实进度摘要",
    );
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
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
      `GET /api/task-records/tasks/${latestQuick.id}`,
    ]);
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
  } finally {
    await client.close();
  }
});

// 验证导航、任务树和详情使用新的只读接口，归档默认收起。
test("任务记录树和详情", async ({ page }) => {
  const task = {
    id: "T-1",
    title: "实现功能",
    summary: "交付摘要",
    status: "进行中",
    phase: 2,
    feats: ["feat01"],
    assignee: "codex@mac",
    updatedAt: "2026-11-30T00:00:00Z",
    imported: true,
    quick: false,
    refs: [],
  };
  await page.route("**/api/task-records/tree", (r) =>
    r.fulfill({
      json: {
        projects: [
          {
            id: "P-1",
            name: "项目甲",
            githubRepo: "KtKID/demo",
            items: [
              {
                id: "I-1",
                title: "事项甲",
                archived: false,
                features: ["feat01", "feat02"],
                coveredFeatures: ["feat01"],
                tasks: [task],
              },
              {
                id: "I-2",
                title: "归档事项",
                archived: true,
                features: [],
                coveredFeatures: [],
                tasks: [],
              },
            ],
            tasks: [],
          },
          { id: "P-misc", name: "杂项", items: [], tasks: [] },
        ],
      },
    }),
  );
  await page.route("**/api/task-records/tasks/T-1", (r) =>
    r.fulfill({
      json: {
        task: {
          ...task,
          projectId: "P-1",
          itemId: "I-1",
          type: "开发",
          fixes: null,
          doc: "docs/spec/a.md",
          branch: "main",
          metrics: {},
          acceptedBy: null,
          acceptanceNote: null,
          createdAt: task.updatedAt,
        },
        item: null,
        events: [
          {
            seq: 1,
            at: task.updatedAt,
            actor: "codex@mac",
            kind: "create",
            from: null,
            to: "进行中",
            summary: "创建记录",
          },
        ],
        fixed_by: [],
      },
    }),
  );
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "工作空间页面" })
    .getByRole("link", { name: "任务记录" })
    .click();
  await expect(page).toHaveURL(/\/records$/);
  await page.getByText("项目甲", { exact: true }).click();
  await expect(page.getByText("feat01 · 已覆盖")).toBeVisible();
  await expect(page.getByText("feat02 · 未覆盖")).toBeVisible();
  await expect(
    page.getByText("归档事项").locator("..").locator(".."),
  ).not.toHaveAttribute("open", "");
  await page.getByRole("button", { name: /实现功能/ }).click();
  const detail = page.getByRole("dialog", { name: "任务详情" });
  await expect(detail).toContainText("创建记录");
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
  await page.route("**/api/task-records/tasks/T-1", (route) =>
    route.fulfill({ status: 404, json: { error: "任务不存在，请检查编号" } }),
  );
  await page.getByRole("button", { name: /实现功能/ }).click();
  await expect(detail.getByRole("alert")).toContainText(
    "任务不存在，请检查编号",
  );
});

// 选择器取消和导入失败保留树；成功回执显示新增、已有数量并重新读取。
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
  await expect(page.getByText("项目甲", { exact: true })).toBeVisible();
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
  await expect(page.getByRole("button", { name: "添加项目" })).toBeDisabled();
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
