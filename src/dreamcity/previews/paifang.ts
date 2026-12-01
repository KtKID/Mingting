import { buildPaifang, paifangDefaults, type PaifangOptions } from "../models/paifang";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<PaifangOptions>({
  model: "paifang",
  name: "牌坊",
  subtitle: "三间四柱 · 彩画额枋 · 冲天柱式",
  defaults: paifangDefaults,
  fields: [
    { key: "width", label: "牌坊面阔", unit: "单位", type: "number", min: 12, max: 24, step: 1 },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildPaifang(palette, params),
});
