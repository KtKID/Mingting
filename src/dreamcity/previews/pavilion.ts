import { buildPavilion, pavilionDefaults, type PavilionOptions } from "../models/pavilion";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<PavilionOptions>({
  model: "pavilion",
  name: "楼阁",
  subtitle: "逐层收分 · 平坐栏干 · 登临望远",
  defaults: pavilionDefaults,
  fields: [
    { key: "floors", label: "楼阁层数", unit: "层", type: "number", min: 2, max: 7, step: 1 },
    { key: "size", label: "首层面阔", unit: "单位", type: "number", min: 8, max: 20, step: 1 },
    {
      key: "style", label: "顶层屋顶", type: "select", options: [
        { value: "wudian", label: "庑殿顶" },
        { value: "xieshan", label: "歇山顶" },
        { value: "xuanshan", label: "悬山顶" },
      ],
    },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildPavilion(palette, params),
});
