import { buildGazebo, gazeboDefaults, type GazeboOptions } from "../models/gazebo";
import { startBuildingPreview } from "./BuildingPreview";

startBuildingPreview<GazeboOptions>({
  model: "gazebo",
  name: "亭子",
  subtitle: "八角立柱 · 青瓦攒尖 · 园林点景",
  defaults: gazeboDefaults,
  fields: [
    { key: "size", label: "亭身直径", unit: "单位", type: "number", min: 4, max: 10, step: 1 },
    { key: "scale", label: "营造尺度", type: "number", min: 0.7, max: 1.4, step: 0.05 },
  ],
  build: (palette, params) => buildGazebo(palette, params),
});
