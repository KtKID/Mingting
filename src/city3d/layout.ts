import type { BuildHallParams, RoofType } from "./building";

/** 项目记录 → 建筑参数映射接口。本轮用确定性示例数据，后续接真实 Project/Spec/Task。 */
export interface ProjectRecordLike {
  id: string;
  name: string;
  /** 累计成熟度：只增不减，决定建筑等级（对应文档「累计成熟度」信号） */
  maturity: number;
  /** 当前健康度：可升可降，本轮只驱动窗灯信号，不改变体量 */
  health: number;
  /** 项目重要度：决定屋顶形制 */
  importance?: "low" | "mid" | "high" | "imperial";
}

export type CityState = "initial" | "prosperous";

export interface Plot {
  id: string;
  name: string;
  x: number;
  z: number;
  rotation: number;
  seed: number;
  initial: BuildHallParams;
  prosperous: BuildHallParams;
}

/** 规模档：对应任务里四种确定尺寸 */
const SIZES = {
  small: { bays: 3, depth: 1, tiers: 0 },
  medium: { bays: 5, depth: 2, tiers: 1 },
  large: { bays: 7, depth: 3, tiers: 2 },
  mature: { bays: 9, depth: 4, tiers: 3 },
} as const;

const p = (
  size: keyof typeof SIZES,
  roof: RoofType,
  courtyardCount: number,
  dbl = false,
): BuildHallParams => ({ ...SIZES[size], roof, courtyardCount, dbl, seed: 0 });

/**
 * 16 个项目地块，4×4 网格。主街沿 Z 轴居中，地块分列两侧。
 * 前景（z 大）安排相邻的小型与成熟型，尺寸差异直观可见。
 * 每个地块固定身份（id/seed/院门位置），两态共享地块与相机。
 */
export const PLOTS: Plot[] = (() => {
  const names = [
    "榜亭", "工部", "御史台", "观星台",
    "粮仓", "藏书楼", "书院", "钟鼓楼",
    "邸报馆", "驿舍", "织造署", "药圃",
    "军机阁", "太学", "武库", "河务署",
  ];
  const cols = [-1.5, -0.5, 0.5, 1.5];
  const rows = [-1.5, -0.5, 0.5, 1.5];
  const cellX = 34;
  const cellZ = 34;
  const plots: Plot[] = [];
  let i = 0;
  for (const row of rows) {
    for (const col of cols) {
      // 前景一排（row 最大）放相邻小/大对比：col -0.5 最小、col 0.5 最大
      const isFront = row === 1.5;
      let init: BuildHallParams;
      let prop: BuildHallParams;
      if (isFront && col === -0.5) {
        init = p("small", "yingshan", 0);
        prop = p("small", "yingshan", 0);       // 保留一个小地块作为对照
      } else if (isFront && col === 0.5) {
        init = p("small", "xuanshan", 0);
        prop = p("mature", "wudian", 2, true);  // 旁边长成最大殿
      } else {
        const tier = (Math.abs(Math.round(col)) + Math.abs(Math.round(row))) % 4;
        const size = (["small", "medium", "large", "mature"] as const)[tier];
        init = p(size === "mature" ? "medium" : size === "large" ? "small" : size,
          size === "mature" ? "xuanshan" : "yingshan", 0);
        prop = p(size, size === "small" ? "xuanshan" : size === "medium" ? "xieshan" : "wudian",
          size === "large" ? 1 : size === "mature" ? 2 : 0, size === "mature");
      }
      plots.push({
        id: `plot-${i}`,
        name: names[i],
        x: col * cellX,
        z: row * cellZ,
        rotation: row < 0 ? 0 : Math.PI, // 南北两排院门朝向主街
        seed: 1337 + i * 7919,
        initial: init,
        prosperous: prop,
      });
      i++;
    }
  }
  return plots;
})();

/** 把项目记录映射为建筑参数（保留真实数据接入点） */
export function mapProjectToHall(rec: ProjectRecordLike, state: CityState): BuildHallParams {
  const m = rec.maturity;
  const size: keyof typeof SIZES =
    m < 40 ? "small" : m < 120 ? "medium" : m < 300 ? "large" : "mature";
  const roofByImportance: Record<NonNullable<ProjectRecordLike["importance"]>, RoofType> = {
    low: "yingshan",
    mid: "xuanshan",
    high: "xieshan",
    imperial: "wudian",
  };
  const roof = state === "initial"
    ? (size === "small" ? "yingshan" : "xuanshan")
    : roofByImportance[rec.importance ?? (size === "mature" ? "imperial" : "high")];
  return {
    ...SIZES[size],
    roof,
    seed: hashSeed(rec.id),
    courtyardCount: state === "initial" ? 0 : size === "large" ? 1 : size === "mature" ? 2 : 0,
    dbl: state === "prosperous" && size === "mature",
  };
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 城市几何常量：道路、河道、城墙位置 */
export const CITY = {
  streetWidth: 9,
  streetHalf: 4.5,
  riverZ: 74,        // 前景河道（z 正向，靠近相机）
  riverWidth: 12,
  wallZ: -82,        // 后方城墙
  bridgeX: 0,
  plazaZ: 4,
  groundSize: 240,
} as const;
