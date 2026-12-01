import { randomUUID } from "node:crypto";
import type {
  CreateDiscussionInput,
  DiscussionHistoryInput,
  PostDiscussionInput,
} from "../../shared/topic-discussions.js";
import type { Store } from "../storage/store.js";
import { AppError } from "../tasks/app-error.js";
import { createDiscussionAccess } from "./access.js";

export class DiscussionService {
  readonly access: ReturnType<typeof createDiscussionAccess>;

  constructor(private readonly store: Store) {
    this.access = createDiscussionAccess(store);
  }

  create({ title }: CreateDiscussionInput) {
    const groupId = randomUUID();
    try {
      this.store.insertDiscussionGroup({
        groupId,
        title,
        createdAt: new Date().toISOString(),
      });
    } catch {
      throw new AppError(500, "创建讨论组失败");
    }
    return { groupId };
  }

  post(input: PostDiscussionInput) {
    const { groupId } = input;
    try {
      return this.store.transaction(() => {
        this.requireGroup(groupId);
        return this.store.appendDiscussionMessage(input);
      }, false);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(500, "保存发言失败");
    }
  }

  history(input: DiscussionHistoryInput) {
    this.requireGroup(input.groupId);
    return {
      groupId: input.groupId,
      messages: this.store.discussionMessages(input),
    };
  }

  detail(groupId: string) {
    const group = this.requireGroup(groupId);
    return { ...group, messages: this.store.discussionMessages({ groupId }) };
  }

  list() {
    return this.store.discussionGroups();
  }

  private requireGroup(groupId: string) {
    const group = this.store.discussionGroup(groupId);
    if (!group) throw new AppError(404, "讨论组不存在");
    return group;
  }
}
