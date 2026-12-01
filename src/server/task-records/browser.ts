import { Router } from "express";
import { resolve, isAbsolute, basename } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { z } from "zod";
import { AppError } from "../tasks/service.js";
import { RecordError, type TaskRecordsService } from "./service.js";
import { normalizeRemote } from "./remote.js";
import { projectDirectoryFromGit } from "../records/directory-picker.js";
import type { RecordsConfig } from "../config.js";

export function taskRecordsBrowserRouter(
  service: TaskRecordsService,
  config: RecordsConfig,
) {
  const router = Router();
  router.get("/api/task-records/tree", (_req, res) => res.json(service.tree()));
  router.get("/api/task-records/tasks/:id", (req, res) => {
    try {
      const detail = service.call("get_task_record", {
        task_id: req.params.id,
      }) as {
        task: { refs: string[] };
        fixed_by: { refs: string[] }[];
        events: { refs?: string[] }[];
      };
      const safe = (refs: string[]) =>
        refs.filter((ref) => !isAbsolute(ref) && !/^[A-Za-z]:[\\/]/.test(ref));
      detail.task.refs = safe(detail.task.refs);
      for (const task of detail.fixed_by) task.refs = safe(task.refs);
      for (const event of detail.events)
        if (event.refs) event.refs = safe(event.refs);
      res.json(detail);
    } catch (error) {
      if (error instanceof RecordError)
        throw new AppError(
          error.code === "not_found" ? 404 : 400,
          error.message,
        );
      throw error;
    }
  });
  router.post("/api/task-records/import", async (req, res) => {
    const input = z
      .object({
        projectRoot: z.string().min(1),
        projectId: z.string().optional(),
      })
      .strict()
      .parse(req.body);
    try {
      if (!isAbsolute(input.projectRoot)) throw new Error("path");
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      const { projectRoot: root } = await projectDirectoryFromGit(
        input.projectRoot,
        controller.signal,
      );
      const modulePath = isAbsolute(config.importerPath)
        ? config.importerPath
        : resolve(
            fileURLToPath(new URL("../../../", import.meta.url)),
            config.importerPath,
          );
      const scanner = await import(pathToFileURL(modulePath).href);
      const remotes: string[] = await scanner.readGitRemotes(root);
      if (!remotes.length)
        throw new AppError(400, "项目没有远程仓库，请先添加 remote");
      if (input.projectId) {
        const selected = service.projectRemotes(input.projectId);
        const keys = remotes.map(normalizeRemote);
        if (!selected || !selected.some((k) => keys.includes(k)))
          throw new AppError(400, "所选目录与目标项目不一致");
      }
      const { items, tasks, warnings } = await scanner.scanProject(
        root,
        service.numericLimits(),
      );
      const dirName = basename(root);
      const result = service.call("resolve_project", {
        git_remotes: remotes,
        name:
          [...dirName].length > 50
            ? [...dirName].slice(0, 49).join("") + "…"
            : dirName,
      }) as { project: { id: string } };
      const receipt = service.call("import_records", {
        project_id: result.project.id,
        plan: { items, tasks },
      }) as object;
      res.json({ projectId: result.project.id, ...receipt, warnings });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof RecordError) throw new AppError(400, error.message);
      throw new AppError(400, "读取项目或导入失败，请检查目录与文档");
    }
  });
  return router;
}
