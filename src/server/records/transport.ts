import { Router } from "express";
import { projectDirectoryChoiceSchema } from "../../shared/project-records.js";
import { AppError } from "../tasks/service.js";
import {
  chooseMacProjectDirectory,
  projectDirectoryFromGit,
  projectDirectoryRequestTimeoutMs,
  type ProjectDirectoryDialog,
} from "./directory-picker.js";

/** 网页「添加项目」用的本机目录选择，位于已有网页会话校验之后。 */
export function projectRecordsRouter(
  chooseDirectory: ProjectDirectoryDialog = chooseMacProjectDirectory,
) {
  const router = Router();
  let choosingDirectory = false;
  router.post("/api/project-records/choose-directory", async (req, res) => {
    if (choosingDirectory) throw new AppError(409, "文件夹选择窗口已打开。");
    choosingDirectory = true;
    req.setTimeout(projectDirectoryRequestTimeoutMs);
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    try {
      const directory = await chooseDirectory(controller.signal);
      const choice = directory
        ? {
            status: "selected",
            ...(await projectDirectoryFromGit(directory, controller.signal)),
          }
        : { status: "cancelled" };
      if (!controller.signal.aborted)
        res.json(projectDirectoryChoiceSchema.parse(choice));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      choosingDirectory = false;
    }
  });
  return router;
}
