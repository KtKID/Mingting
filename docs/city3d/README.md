# 3D 可视化开发记录

> 专门记录本项目 three.js 古建可视化的开发状态、实现方式、坑点与禁止做法。
> 与业务侧的 `docs/3d可视化.md`（产品效果与落地路线）分工：那份讲"要做成什么样"，这里讲"代码现在是什么样、为什么这么写、哪些坑不要踩"。

## 文档导航

| 文档 | 内容 | 什么时候读 |
|---|---|---|
| [IMPLEMENTATION.md](IMPLEMENTATION.md) | 三层架构、模块职责、参数化生成器、数据流、打包流程 | 要改代码、加建筑、接真实数据前 |
| [PITFALLS.md](PITFALLS.md) | 已踩过的坑与必须避免的做法 | 动手前必读，尤其是合批和材质 |

## 交付物状态（2026-11-17）

四份独立的单文件 HTML，全部双击即开、离线可用，互不依赖、互不覆盖。

| 文件 | 形态 | 规模 | 状态 |
|---|---|---|---|
| `assets/盛世长安 · 理想都城.html` | 不受高度限制的理想都城，电影机位 + 昼夜 | 528 KB | 最新作品，已验收 |
| `assets/明庭古城 · 单文件版.html` | 16 地块参数化城市，成长演示 | 532 KB | 已验收 |
| `assets/古建参数化 · 房屋大小调节.html` | 单栋建筑，调 bays/depth/tiers/屋顶 | 622 KB | 已验收 |
| `assets/buildHall · 参数化古建 Demo.html` | 早期 Demo | 12 KB | 历史保留 |

另有集成在任务台的路由页 `/city`（Vite + React），与「明庭古城 · 单文件版」共用同一套核心代码。

## 源码地图

```
src/
├── city3d/                     参数化城市系统
│   ├── materials.ts            语义材质表（Palette）
│   ├── geometry.ts             几何工具 + 合批 batchStatic
│   ├── building.ts             buildHall 参数化建筑生成器 + batchHall
│   ├── props.ts                人物/树/桥/摊位等道具
│   ├── layout.ts               地块布局 + Project/Spec/Task → 建筑参数映射
│   ├── CityScene.ts            正交相机、渲染循环、拾取、成长动画、性能统计
│   ├── CityPage.tsx            React 控制面板（路由页用）
│   ├── standalone.ts           原生 DOM 控制面板（单文件版用）
│   └── city.css
└── dreamcity/                  理想都城（独立作品，不复用矮平 hall）
    ├── palette.ts              都城材质表
    ├── architecture.ts         须弥座/重檐庑殿/宝塔/牌坊/城楼等高等级建筑
    ├── world.ts                中轴布局 + 园林 + 灯火信号层
    ├── DreamScene.ts           昼夜、机位、合批、渲染循环（风格交给 renderstyle）
    ├── renderstyle/            电影级渲染风格层（独立、与模型零耦合）
    │   ├── RenderStyle.ts      门面：注入+天空+后处理+电影/原生开关
    │   ├── glsl.ts             共享 GLSL + ShaderChunk 全局注入
    │   ├── daylight.ts         云影场 + 日光状态（昼夜驱动）
    │   ├── sky.ts              解析式黄昏天空球
    │   ├── post.ts             HDR+AO+bloom+神光+体积光+ACES 调色管线
    │   └── config.ts           全部可调风格参数
    ├── main.ts                 原生 DOM 入口
    └── dream.css
```

## 能力边界（如实记录）

- **风格**：微缩模型质感 + 低多边形，不是写实渲染。程序化几何，没有纹理贴图、PBR 法线、体积光。
- **性能数字**：验收机是 SwiftShader 软件渲染，20–28fps 不代表目标设备真实表现。绘制调用数（合批后 225–536）是可信的硬件无关指标。
- **单文件是快照**：源码改动不会自动同步到 HTML，必须重新打包。
- **数据**：`/city` 与单文件版用确定性示例数据；`layout.ts` 保留了 Project/Spec/Task → 建筑参数的映射接口，尚未接真实项目记录。

## 验收证据

- `reports/city-3d/`：初始城市、施工动画、繁荣城市、单栋 3/9 开间对比等 6 张截图 + 报告
- `reports/dream-city/`：黄昏/都城全景/中轴御道/大殿/塔影园林/朱雀门/深夜灯火 7 张截图 + 报告

两个 `reports/` 目录被 `.gitignore` 忽略，验收产物不入库。
