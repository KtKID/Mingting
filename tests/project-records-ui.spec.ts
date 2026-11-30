import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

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
        warnings: [],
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
  expect(reads).toBe(2);
  await page.getByRole("button", { name: "补扫 项目甲" }).click();
  const rescan = page.getByRole("form", { name: "补扫 项目甲" });
  await rescan.getByLabel("项目目录").fill("/wrong");
  await rescan.getByRole("button", { name: "开始补扫" }).click();
  await expect(page.getByRole("alert")).toContainText("项目不匹配");
  await expect(page.getByText("项目甲", { exact: true })).toBeVisible();
  expect(reads).toBe(2);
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
    ).toHaveAttribute("href", new RegExp(projectName));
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
