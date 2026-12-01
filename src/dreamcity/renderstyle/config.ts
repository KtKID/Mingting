import * as THREE from "three";

/**
 * 电影级渲染风格的可调参数集中处。
 *
 * 这是纯风格层：只描述「画面看起来怎样」，不含任何都城模型、运镜或剧情信息。
 * 改这里的数值即可在不碰模型代码的前提下重塑整体观感。
 */
export const STYLE = {
  // 太阳（世界方向，指向太阳）。正午偏顶、黄昏压低，昼夜由 setDayPhase 改写。
  sunDir: new THREE.Vector3(-0.62, 0.66, 0.42).normalize(),
  sunColor: new THREE.Color(1.0, 0.70, 0.40), // 低金主光，黄昏逐渐转橙

  // 大气透视（两种介质）：谷底暖 mist + 随高度/距离堆叠的蓝 air
  // 注意：dreamcity 是正交微缩场景，纵深只有 ~100-300 单位，密度按此标定（比山谷场景低一个量级）
  fogHeight: 120, // 单位；mist 随高度指数衰减的尺度
  fogMist: 0.00022, // 谷雾密度系数（远景轻微发暖发灰）
  fogAir: 0.00011, // 蓝空气密度系数（远景轻微偏蓝）

  // 云影场
  cloud: 0.72, // 云影强度 0..1
  cloudTileMeters: 260, // 一张云影贴图覆盖的世界尺寸
  cloudDrift: new THREE.Vector2(-4.2, 1.8), // 云影漂移 m/s

  // 后处理强度（电影级默认，可在开关后面统一缩放）
  ao: 0.85, // 环境光遮蔽
  bloom: 0.09, // 泛光混合量
  bloomThreshold: 0.72, // 高光阈值（先于 ACES 的线性 HDR）
  god: 0.5, // 屏幕空间神光
  shaft: 0.26, // 体积光（雾中太阳光柱）
  exposure: 1.0,
  vignette: 0.48, // 暗角
  saturation: 1.16, // 饱和
  grain: 0.004, // 胶片颗粒：高频 hash 颗粒在 2x 放大/某些像素格上会显出规则网纹，压低到几乎不可见只留质感
  splitTone: true, // 阴影偏蓝 / 高光偏琥珀
  sCurve: 0.56, // 胶片密度 S 曲线（拉对比）
  aberration: 0, // 色散：微缩正交场景里收益≈0，却会在后处理链上产生满屏规则网纹（QA 实测）

  // 低质量档：关闭体积光步进与神光，保留调色/AO/bloom
  lowQuality: false,
} as const;

/** 昼夜三段的主色（线性 HDR，会参与 ACES）。setDayPhase 在这些之间插值。 */
export const PHASE_COLORS = {
  // sunDir: 正午高、黄昏低、夜半没入地平线下方
  sunDirDay: new THREE.Vector3(-0.42, 0.86, 0.30).normalize(),
  sunDirDusk: new THREE.Vector3(-0.62, 0.42, 0.66).normalize(),
  sunDirNight: new THREE.Vector3(-0.30, -0.12, 0.94).normalize(),
  sunColDay: new THREE.Color(1.0, 0.96, 0.88),
  sunColDusk: new THREE.Color(1.0, 0.60, 0.30),
  sunColNight: new THREE.Color(0.42, 0.56, 0.95),
  // 天空（解析式）：zen / mid / low / hor，风格取自 crimson-loong 的 skyBase
  zenDay: new THREE.Color(0.09, 0.20, 0.42),
  zenDusk: new THREE.Color(0.066, 0.092, 0.235),
  zenNight: new THREE.Color(0.012, 0.020, 0.060),
  midDay: new THREE.Color(0.34, 0.52, 0.78),
  midDusk: new THREE.Color(0.22, 0.25, 0.40),
  midNight: new THREE.Color(0.030, 0.045, 0.105),
  lowDay: new THREE.Color(0.86, 0.90, 0.86),
  lowDusk: new THREE.Color(1.10, 0.44, 0.32),
  lowNight: new THREE.Color(0.075, 0.085, 0.15),
  horDay: new THREE.Color(0.98, 0.90, 0.74),
  horDusk: new THREE.Color(1.45, 0.66, 0.22),
  horNight: new THREE.Color(0.10, 0.09, 0.16),
  skyFillDay: new THREE.Color(0.28, 0.36, 0.52), // 雾散射的天空色（偏冷蓝，与暖阳对冲）
  skyFillNight: new THREE.Color(0.035, 0.048, 0.09),
  expoDay: 1.0,
  expoDusk: 1.0,
  expoNight: 1.35, // 夜景靠灯火，整体压暗由灯光强度负责，这里只做轻微补偿
} as const;

/** 把三段按 phase(0..1) 插值；0=正午 0.5=黄昏 1=深夜。T 必须是同一具体类型。 */
export function phase3<T extends THREE.Color | THREE.Vector3>(a: T, b: T, c: T, p: number, out: T): T {
  if (p <= 0.5) {
    if (out instanceof THREE.Color) (out as THREE.Color).copy(a as THREE.Color).lerp(b as THREE.Color, p * 2);
    else (out as THREE.Vector3).copy(a as THREE.Vector3).lerp(b as THREE.Vector3, p * 2);
  } else {
    if (out instanceof THREE.Color) (out as THREE.Color).copy(b as THREE.Color).lerp(c as THREE.Color, (p - 0.5) * 2);
    else (out as THREE.Vector3).copy(b as THREE.Vector3).lerp(c as THREE.Vector3, (p - 0.5) * 2);
  }
  return out;
}

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
