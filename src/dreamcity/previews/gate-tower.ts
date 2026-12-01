import { buildGateTower, gateTowerDefaults, type GateTowerOptions } from "../models/gate-tower";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<GateTowerOptions>({
  model: "gate-tower",
  name: "城楼",
  subtitle: "高台门洞 · 雉堞绵延 · 重檐歇山",
  defaults: gateTowerDefaults,
  fields: [
    { key: "width", label: "城台面阔", unit: "单位", type: "number", min: 18, max: 42, step: 1 },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildGateTower(palette, params),
});
