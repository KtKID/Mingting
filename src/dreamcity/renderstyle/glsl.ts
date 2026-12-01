/**
 * 共享 GLSL 块 + ShaderChunk 注入。移植自 crimson-loong 的 05_glsl.js，做了两点适配：
 *   1) 去掉 storm / dusk line / tear 等剧情事件，改为纯昼夜相位驱动的静态风格；
 *   2) uniform 统一加 rs_ 前缀，避免与 three 内置或其它材质冲突。
 *
 * 注入是全局的（THREE.ShaderChunk），因此所有 MeshStandardMaterial 自动获得大气透视
 * 与被云影调制的直射光——这正是「风格不绑模型」的关键：模型用什么材质无所谓。
 */

/** 噪声 / fbm，供天空与云影场共用 */
export const GLSL_NOISE = /* glsl */ `
#ifndef RS_NOISE
#define RS_NOISE
float rsHash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float rsHash31(vec3 p3){ p3 = fract(p3*.1031); p3 += dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float rsVnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(rsHash21(i),rsHash21(i+vec2(1,0)),f.x), mix(rsHash21(i+vec2(0,1)),rsHash21(i+vec2(1,1)),f.x), f.y); }
float rsVnoise3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(rsHash31(i),rsHash31(i+vec3(1,0,0)),f.x), mix(rsHash31(i+vec3(0,1,0)),rsHash31(i+vec3(1,1,0)),f.x), f.y),
             mix(mix(rsHash31(i+vec3(0,0,1)),rsHash31(i+vec3(1,0,1)),f.x), mix(rsHash31(i+vec3(0,1,1)),rsHash31(i+vec3(1,1,1)),f.x), f.y), f.z); }
float rsFbm2(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*rsVnoise(p); p=p*2.03+vec2(17.1,9.2); a*=.5; } return s; }
#endif
`;

/** 解析式天空：颜色由 uniform 提供（昼夜相位插值得到），无贴图、无云层几何 */
export const GLSL_SKY = /* glsl */ `
#ifndef RS_SKY
#define RS_SKY
uniform vec3 rsZen, rsMid, rsLow, rsHor;   // 天顶/中/低/地平线色（线性 HDR）
uniform vec3 rsSunDir, rsSunCol;            // 太阳方向与颜色
uniform float rsDusk;                       // 0..1 黄昏程度（影响太阳盘的暖度与光晕）
uniform float rsDisc;                       // 1 显示太阳盘，0 隐藏
vec3 rsSky(vec3 d){
  float h = clamp(d.y, -0.10, 1.0);
  float sd = max(dot(d, rsSunDir), 0.0);
  float az = dot(normalize(d.xz + 1e-5), normalize(rsSunDir.xz)) * 0.5 + 0.5;
  float k = 1.0 - h;
  vec3 zen = rsZen;
  vec3 mid = mix(rsMid, rsMid * vec3(1.12, 0.92, 0.96), az);
  vec3 low = mix(rsLow, rsLow * vec3(1.10, 0.96, 0.86), az);
  vec3 hor = mix(rsHor, rsHor * vec3(1.14, 1.02, 0.80), az * az);
  vec3 c = mix(zen, mid, pow(k, 2.0)); c = mix(c, low, pow(k, 4.6)); c = mix(c, hor, pow(k, 14.0));
  // 高空卷云：被风梳理的细丝，夕阳仍能照到
  { vec2 cu = d.xz / max(d.y + 0.10, 0.05);
    float ci = rsFbm2(cu * vec2(0.50, 1.7) + vec2(4.0, 1.0)) * 0.7 + rsFbm2(cu * vec2(1.3, 4.6)) * 0.3;
    ci = smoothstep(0.50, 0.78, ci) * smoothstep(0.03, 0.28, d.y);
    c = mix(c, mix(vec3(1.05,1.0,0.96), vec3(1.30,0.56,0.36), rsDusk), ci * 0.58); }
  // 太阳光晕 + 暖化 + 硬盘
  c += rsSunCol * pow(sd, 6.0) * 0.42;
  c += rsSunCol * pow(sd, 48.0) * 0.8;
  c += rsSunCol * pow(sd, 700.0) * rsDisc;
  c += rsSunCol * 9.0 * smoothstep(0.99962, 0.99982, sd) * rsDisc;
  if (d.y < 0.0) c = mix(c, rsHor * 0.22, smoothstep(0.0, -0.25, d.y));
  return c;
}
#endif
`;

/**
 * 大气层：云影场采样 + 双介质大气透视。注入到所有带雾材质。
 * rsA = (offU, offV, cloud, dusk)
 * rsB = (1/fogHeight, fogMist, fogAir, skyFillMix)
 * rsC = (sunTint.r-1, sunTint.g-1, sunTint.b-1, flash)
 */
export const GLSL_ATMO = /* glsl */ `
#ifndef RS_ATMO
#define RS_ATMO
uniform sampler2D rsCloudTex;
uniform vec4 rsA, rsB, rsC;
uniform vec3 rsSunDir, rsSunCol, rsSkyFill;
uniform vec3 rsFogOrigin;                    // 大气透视的距离参考点（场景中心），与相机站位解耦
uniform float rsStyleOn;                     // 1=风格生效 0=退回 three 原生效果

// 沿太阳光线把世界点投影到云影平面，取直射阳光份额 1=全照 0=云遮
float rsSunAt(vec3 wp, out float ray){
  vec2 g = wp.xz - (rsSunDir.xz / max(rsSunDir.y, 0.05)) * wp.y;
  vec4 n = texture2D(rsCloudTex, g * rsCloudScale + rsA.xy);
  ray = n.g * rsA.z;                          // 云缘的散射光（供体积光取用）
  return 1.0 - rsA.z * (1.0 - n.r);
}
float rsSunAt(vec3 wp){ float r; return rsSunAt(wp, r); }

vec3 rsSunK(vec3 wp, out float so){
  float ray; float s = rsSunAt(wp, ray); so = 1.0 - s;
  return (rsSunCol * (vec3(1.0) + rsC.rgb)) * s;
}
vec3 rsSunK(vec3 wp){ float so; return rsSunK(wp, so); }

// 双介质大气：低处暖 mist（随高度指数衰减）+ 蓝 air（随距离堆叠），越远越亮越蓝越平
vec3 rsFog(vec3 col, vec3 wp, vec3 cam){
  // cam 由调用方传入 rsFogOrigin（场景中心），不随相机远近变化——
  // 正交相机固定站在场景外，用真实 cameraPosition 会让整幅画面埋进雾里。
  vec3 v = wp - cam; float d = length(v);
  vec3 vd = v / max(d, 1e-4);
  float b = rsB.x;
  float y0 = max(cam.y, -20.0), y1 = max(wp.y, -20.0), dy = y1 - y0;
  float e0 = exp(-b * y0), e1 = exp(-b * y1);
  float avg = abs(dy) > 0.02 ? (e0 - e1) / (b * dy) : e0;
  float tm = rsB.y * d * avg, ta = rsB.z * d;
  float fw = max(dot(vd, rsSunDir), 0.0);
  float lit = rsSunAt(cam + vd * min(d * 0.6, 180.0));
  float f2 = fw * fw, f14 = f2*f2*f2; f14 *= f14 * f2;
  float ph = 0.42 + 0.50 * f2 + 1.3 * f14;
  vec3 sky = rsSkyFill * mix(1.04, 0.90, smoothstep(40.0, 240.0, wp.y));
  vec3 mist = sky * 0.92 + rsSunCol * (lit * ph * 0.86);
  vec3 air  = sky + rsSunCol * (lit * (0.10 + 0.55 * f2 + 1.2 * f14));
  vec3 fc = (mist * tm + air * ta) / max(tm + ta, 1e-6);
  return mix(col, fc, 1.0 - exp(-(tm + ta)));
}
#endif
`;

/**
 * 依赖注入时补进 GLSL_ATMO 头部的缩放常量（云影贴图 → 世界米的换算）。
 * 单独拼出来是因为它来自 config 的数值，避免把 JS 值硬编码在字符串里。
 */
export const cloudScaleDecl = (meters: number) => `const float rsCloudScale = ${(1 / meters).toFixed(8)};\n`;

/** 深度重建 + 射线工具：逆投影实现，正交与透视共用（dreamcity 是正交相机） */
export const GLSL_RAY = /* glsl */ `
#ifndef RS_RAY
#define RS_RAY
uniform sampler2D tDepth;
uniform mat4 uInvProj;    // camera.projectionMatrixInverse
uniform mat4 uCamWorld;   // camera.matrixWorld
uniform float uNear, uFar;
float rsDepth01(vec2 uv){ return texture2D(tDepth, uv).x; }
vec3 rsViewPos(vec2 uv){
  float d = rsDepth01(uv);
  vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
void rsRay(vec2 uv, out vec3 ro, out vec3 rd){
  vec4 pFar  = uInvProj * vec4(uv*2.0-1.0,  1.0, 1.0);
  vec3 farW  = (uCamWorld * vec4(pFar.xyz / pFar.w, 1.0)).xyz;
  // 射线起点取相机世界位置，而非近裁剪面：near 可为负（相机进入场景）时
  // 近裁剪面在相机背后，若用它起算体积光会采不到场景。
  ro = uCamWorld[3].xyz;
  rd = normalize(farW - ro);
}
#endif
`;

let injected = false;

/**
 * 全局安装注入。所有 built-in 材质获得：
 *  - 片元里的世界坐标 varying vRsW
 *  - 大气透视替代 three 自带雾
 *  - 直射光被云影与太阳色调制，环境光/IBL 在云下适当收敛
 * 幂等：可重复调用。cloudMeters 决定云影贴图覆盖的世界范围。
 */
export function installChunks(THREE_NS: typeof import("three"), cloudMeters: number): void {
  if (injected) return;
  injected = true;
  const T = THREE_NS;
  const chunks = T.ShaderChunk as unknown as Record<string, string>;

  // 顶点：带出世界坐标（含 instancing），同时保留 three 原生 vFogDepth 供回退分支
  T.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying vec3 vRsW;\n varying float vFogDepth;\n#endif\n`;
  T.ShaderChunk.fog_vertex = /* glsl */ `#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 rsW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    rsW = instanceMatrix * rsW;
  #endif
  vRsW = (modelMatrix * rsW).xyz;
#endif
`;

  // 片元：声明 + 大气 GLSL；保留 fogColor/fogNear/fogFar 供 rsStyleOn=0 回退
  T.ShaderChunk.fog_pars_fragment = /* glsl */ `#ifdef USE_FOG
 varying vec3 vRsW;
 varying float vFogDepth;
 uniform vec3 fogColor;
 #ifndef FOG_EXP2
 uniform float fogNear;
 uniform float fogFar;
 #endif
 ${GLSL_NOISE}
 ${cloudScaleDecl(cloudMeters)}
 ${GLSL_ATMO}
#endif
`;
// rsFogOrigin 已在 GLSL_ATMO 中声明（共享 uniform，由 Daylight 注入）

  // 风格开：大气透视；风格关：three 原生线性雾。混合在 shader 内完成，切换无需重编译。
  T.ShaderChunk.fog_fragment = /* glsl */ `#ifdef USE_FOG
 #ifdef FOG_EXP2
 float rsLinear = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
 #else
 float rsLinear = smoothstep(fogNear, fogFar, vFogDepth);
 #endif
 vec3 rsStyled = rsFog(gl_FragColor.rgb, vRsW, rsFogOrigin);
 vec3 rsNative = mix(gl_FragColor.rgb, fogColor, rsLinear);
 gl_FragColor.rgb = mix(rsNative, rsStyled, rsStyleOn);
#endif
`;

  // 直射光（directionalLight 0）被云影与太阳色调制
  const anchor = "getDirectionalLightInfo( directionalLight, directLight );";
  if (!T.ShaderChunk.lights_fragment_begin.includes(anchor)) {
    console.warn("[renderstyle] 直射光注入点未命中，云影不会生效");
  } else {
    T.ShaderChunk.lights_fragment_begin = T.ShaderChunk.lights_fragment_begin.replace(
      anchor,
      anchor +
        "\n#if defined( USE_FOG ) && ( UNROLLED_LOOP_INDEX == 0 )\n { float rsSo; directLight.color *= mix( vec3(1.0), rsSunK( vRsW, rsSo ), rsStyleOn ); }\n#endif\n",
    );
  }
  // 环境光与 IBL 在云影下轻微收敛（阴影侧更暗，但未照处不全黑）
  const hook = (chunk: string, needle: string) => {
    if (!chunks[chunk].includes(needle)) {
      console.warn("[renderstyle] 补光注入点未命中", chunk);
      return;
    }
    const factor = "mix(1.0, mix(1.0, 0.78, clamp(1.0 - rsSunAt(vRsW), 0.0, 1.0)), rsStyleOn)";
    chunks[chunk] = chunks[chunk].replace(
      needle,
      "\n#ifdef USE_FOG\n" + needle.replace(";", " * " + factor + ";") + "\n#else\n" + needle + "\n#endif\n",
    );
  };
  hook("lights_fragment_begin", "irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );");
  hook("lights_fragment_maps", "iblIrradiance += getIBLIrradiance( geometryNormal );");
  hook("lights_fragment_maps", "radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );");
}
