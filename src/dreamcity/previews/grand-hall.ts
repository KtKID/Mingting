import { buildGrandHall, grandHallDefaults, type GrandHallOptions } from "../models/grand-hall";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<GrandHallOptions>({
  model: "grand-hall",
  name: "大殿",
  subtitle: "须弥座 · 柱列斗拱 · 重檐殿宇",
  defaults: grandHallDefaults,
  fields: [
    { key: "bays", label: "正面开间", unit: "间", type: "number", min: 3, max: 11, step: 1 },
    { key: "depth", label: "纵向进深", unit: "模数", type: "number", min: 2, max: 7, step: 1 },
    { key: "levels", label: "须弥座层数", unit: "层", type: "number", min: 1, max: 4, step: 1 },
    {
      key: "style", label: "屋顶形制", type: "select", options: [
        { value: "wudian", label: "庑殿顶" },
        { value: "xieshan", label: "歇山顶" },
        { value: "xuanshan", label: "悬山顶" },
      ],
    },
    { key: "doubleEave", label: "重檐", type: "boolean" },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildGrandHall(palette, params),
});
