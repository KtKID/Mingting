import { buildPagoda, pagodaDefaults, type PagodaOptions } from "../models/pagoda";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<PagodaOptions>({
  model: "pagoda",
  name: "宝塔",
  subtitle: "八角塔身 · 层层飞檐 · 金刹凌云",
  defaults: pagodaDefaults,
  fields: [
    { key: "floors", label: "宝塔层数", unit: "层", type: "number", min: 1, max: 9, step: 1 },
    { key: "size", label: "塔身直径", unit: "单位", type: "number", min: 9, max: 21, step: 1 },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildPagoda(palette, params),
});
