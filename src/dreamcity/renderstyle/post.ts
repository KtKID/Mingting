import * as THREE from "three";
import { GLSL_NOISE, GLSL_ATMO, GLSL_RAY, cloudScaleDecl } from "./glsl";
import { STYLE } from "./config";
import type { Daylight } from "./daylight";

/**
 * 后处理管线：移植 crimson-loong 80_post.js，去掉剧情驱动（冲击波/闪光/湿镜头），
 * 保留全部「电影感」环节：MSAA HDR → AO → bloom(4级防萤火) → 神光 → 雾中体积光 → 调色。
 *
 * 与相机解耦：深度→视空间位置用逆投影矩阵重建，正交/透视通用（dreamcity 是正交相机，
 * 不能照搬 crimson-loong 的透视专用 vz() 公式）。
 */
export class Post {
  private R!: THREE.WebGLRenderer;
  private W = 0;
  private H = 0;
  private msaa = 4;
  private rtMain!: THREE.WebGLRenderTarget;
  private rtFx!: THREE.WebGLRenderTarget;
  private rtAO!: THREE.WebGLRenderTarget;
  private rtAO2!: THREE.WebGLRenderTarget;
  private rtGod!: THREE.WebGLRenderTarget;
  private rtGod2!: THREE.WebGLRenderTarget;
  private rtSh!: THREE.WebGLRenderTarget;
  private blooms: THREE.WebGLRenderTarget[][] = [];
  private readonly BLV = 4;

  private quadScene = new THREE.Scene();
  private quadCam = new THREE.Camera();
  private quad: THREE.Mesh;

  private cu = {
    tDepth: { value: null as THREE.Texture | null },
    uInvProj: { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
    uNear: { value: 0.1 },
    uFar: { value: 2000 },
    uRes: { value: new THREE.Vector2() },
  };

  private mAO: THREE.ShaderMaterial;
  private mAOBlur: THREE.ShaderMaterial;
  private mCopy: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial;
  private mDown0: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mMask: THREE.ShaderMaterial;
  private mGodBlur: THREE.ShaderMaterial;
  private mShaft: THREE.ShaderMaterial;
  private mFinal: THREE.ShaderMaterial;

  private sunV = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  /** 主场景绘制统计（在场景渲染后、后处理 quad 前抓取，避免被全屏 pass 覆盖） */
  lastDrawCalls = 0;
  lastTriangles = 0;

  /** 每帧可被外部覆盖的镜头级参数 */
  opts = {
    exposure: STYLE.exposure as number,
    god: STYLE.god as number,
    bloom: STYLE.bloom as number,
    shaft: STYLE.shaft as number,
    fade: 1,
  };

  constructor(private daylight: Daylight) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    const VS = "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }";
    const mk = (fs: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, fog: false });

    // ---- AO（半分辨率，深度重建法线 + 半球采样）----
    // 深度重建用共享的 GLSL_RAY（逆投影，正交/透视通用）
    this.mAO = mk(/* glsl */ `${GLSL_RAY} uniform vec2 uTexel; varying vec2 vUv;
      void main(){
        float d0 = rsDepth01(vUv);
        if (d0 >= 0.99999) { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
        vec3 p = rsViewPos(vUv);
        vec3 px1 = rsViewPos(vUv + vec2(uTexel.x, 0.0)), px0 = rsViewPos(vUv - vec2(uTexel.x, 0.0));
        vec3 py1 = rsViewPos(vUv + vec2(0.0, uTexel.y)), py0 = rsViewPos(vUv - vec2(0.0, uTexel.y));
        vec3 dx = abs(px1.z - p.z) < abs(p.z - px0.z) ? px1 - p : p - px0;
        vec3 dy = abs(py1.z - p.z) < abs(p.z - py0.z) ? py1 - p : p - py0;
        vec3 n = normalize(cross(dx, dy));
        float dist = -p.z;
        float rw = clamp(dist * 0.018, 0.5, 5.0);
        float rs = rw / max(dist * 0.0016, 1e-3) * 0.5;
        float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float occ = 0.0;
        for (int i = 0; i < 12; i++) {
          float fi = (float(i) + 0.5) / 12.0, a = ang + fi * 6.2831853 * 3.7, r = rs * sqrt(fi);
          vec2 o = vec2(cos(a), sin(a)) * r * vec2(uTexel.y / uTexel.x, 1.0);
          vec3 v = rsViewPos(vUv + o) - p; float l2 = dot(v, v);
          occ += max(dot(v, n) - 0.02, 0.0) / (l2 + 0.02) * smoothstep(rw * rw * 2.5, rw * rw * 0.6, l2);
        }
        float ao = clamp(1.0 - occ * (2.0 / 12.0) * rw * 0.75, 0.0, 1.0);
        // 远景 AO 淡出：阈值随相机固定站位（约 420）后移，避免主体被当作远景抹平
        ao = mix(ao, 1.0, smoothstep(540.0, 740.0, dist));
        gl_FragColor = vec4(ao, 1.0 - d0, 0.0, 1.0);
      }`, { ...this.cu, uTexel: { value: new THREE.Vector2() } });

    this.mAOBlur = mk(/* glsl */ `uniform sampler2D tA; uniform vec2 uDir; varying vec2 vUv;
      void main(){
        vec2 c = texture2D(tA, vUv).xy; float s = c.x * 0.30, w = 0.30;
        for (int i = 1; i <= 3; i++) { for (int k = -1; k <= 1; k += 2) {
          vec2 q = texture2D(tA, vUv + uDir * float(i * k) * 1.35).xy;
          float ww = (i == 1 ? 0.22 : i == 2 ? 0.10 : 0.03) * step(abs(q.y - c.y), 0.035 * c.y + 1e-7);
          s += q.x * ww; w += ww; } }
        gl_FragColor = vec4(s / w, c.y, 0.0, 1.0);
      }`, { tA: { value: null }, uDir: { value: new THREE.Vector2() } });

    // AO 合成：乘回主图，并把 HDR 上限夹住（防萤火进入 bloom）
    this.mCopy = mk(/* glsl */ `uniform sampler2D tC, tA; uniform float uAO; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(tC, vUv).rgb; float ao = texture2D(tA, vUv).x;
        c *= mix(1.0, ao, uAO);
        gl_FragColor = vec4(min(c, vec3(250.0)), 1.0);
      }`, { tC: { value: null }, tA: { value: null }, uAO: { value: STYLE.ao } });

    // bloom 降采样（第一级 4 tap 抗萤火，后续 13 tap 加权）
    this.mDown0 = mk(/* glsl */ `uniform sampler2D tC; uniform vec2 uT; varying vec2 vUv;
      void main(){
        vec3 a = texture2D(tC, vUv + vec2(-1.0, 1.0) * uT).rgb, b = texture2D(tC, vUv + vec2(1.0, 1.0) * uT).rgb;
        vec3 c = texture2D(tC, vUv + vec2(-1.0, -1.0) * uT).rgb, d = texture2D(tC, vUv + vec2(1.0, -1.0) * uT).rgb;
        float wa = 1.0/(1.0+max(a.r,max(a.g,a.b))), wb = 1.0/(1.0+max(b.r,max(b.g,b.b)));
        float wc = 1.0/(1.0+max(c.r,max(c.g,c.b))), wd = 1.0/(1.0+max(d.r,max(d.g,d.b)));
        gl_FragColor = vec4(max((a*wa+b*wb+c*wc+d*wd)/(wa+wb+wc+wd), vec3(0.0)), 1.0);
      }`, { tC: { value: null }, uT: { value: new THREE.Vector2() } });

    this.mDown = mk(/* glsl */ `uniform sampler2D tC; uniform vec2 uT; uniform float uFirst; varying vec2 vUv;
      vec3 S(vec2 o){ return texture2D(tC, vUv + o * uT).rgb; }
      float kw(vec3 c){ return 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * uFirst); }
      void main(){
        vec3 a=S(vec2(-2,2)),b=S(vec2(0,2)),c=S(vec2(2,2)),d=S(vec2(-2,0)),e=S(vec2(0,0)),f=S(vec2(2,0)),g=S(vec2(-2,-2)),h=S(vec2(0,-2)),i=S(vec2(2,-2));
        vec3 j=S(vec2(-1,1)),k=S(vec2(1,1)),l=S(vec2(-1,-1)),m=S(vec2(1,-1));
        vec3 g0=(j+k+l+m)*0.25,g1=(a+b+d+e)*0.25,g2=(b+c+e+f)*0.25,g3=(d+e+g+h)*0.25,g4=(e+f+h+i)*0.25;
        float w0=kw(g0)*0.5,w1=kw(g1)*0.125,w2=kw(g2)*0.125,w3=kw(g3)*0.125,w4=kw(g4)*0.125;
        gl_FragColor = vec4(max((g0*w0+g1*w1+g2*w2+g3*w3+g4*w4)/(w0+w1+w2+w3+w4), vec3(0.0)), 1.0);
      }`, { tC: { value: null }, uT: { value: new THREE.Vector2() }, uFirst: { value: 0 } });

    this.mUp = mk(/* glsl */ `uniform sampler2D tC, tB; uniform vec2 uT; uniform float uMix; varying vec2 vUv;
      void main(){
        vec3 s = vec3(0.0);
        s += texture2D(tC, vUv + vec2(-1,1)*uT).rgb + texture2D(tC, vUv + vec2(1,1)*uT).rgb + texture2D(tC, vUv + vec2(-1,-1)*uT).rgb + texture2D(tC, vUv + vec2(1,-1)*uT).rgb;
        s += 2.0 * (texture2D(tC, vUv + vec2(0,1)*uT).rgb + texture2D(tC, vUv + vec2(0,-1)*uT).rgb + texture2D(tC, vUv + vec2(1,0)*uT).rgb + texture2D(tC, vUv + vec2(-1,0)*uT).rgb);
        s += 4.0 * texture2D(tC, vUv).rgb; s /= 16.0;
        gl_FragColor = vec4(mix(texture2D(tB, vUv).rgb, s, uMix), 1.0);
      }`, { tC: { value: null }, tB: { value: null }, uT: { value: new THREE.Vector2() }, uMix: { value: 0.62 } });

    // 神光 mask：太阳方向的亮天空 → 径向模糊
    this.mMask = mk(/* glsl */ `${GLSL_RAY} uniform sampler2D tC; uniform vec2 uSun; uniform float uAsp; varying vec2 vUv;
      void main(){
        float d = rsDepth01(vUv); vec3 c = texture2D(tC, vUv).rgb;
        float l = dot(c, vec3(0.3, 0.5, 0.2));
        vec2 q = (vUv - uSun) * vec2(uAsp, 1.0);
        float near = exp(-dot(q, q) * 1.6);
        float sky = step(0.99999, d);
        gl_FragColor = vec4(c * sky * near * smoothstep(0.9, 3.0, l), 1.0);
      }`, { ...this.cu, tC: { value: null }, uSun: { value: new THREE.Vector2() }, uAsp: { value: 1 } });

    this.mGodBlur = mk(/* glsl */ `uniform sampler2D tC; uniform vec2 uSun; uniform float uLen; varying vec2 vUv;
      void main(){
        vec2 dir = (uSun - vUv) * uLen; vec3 s = vec3(0.0); float w = 0.0;
        for (int i = 0; i < 8; i++) { float f = (float(i) + 0.5) / 8.0; vec2 u = vUv + dir * f;
          float inb = step(0.0,u.x)*step(u.x,1.0)*step(0.0,u.y)*step(u.y,1.0);
          float ww = 1.0 - f * 0.35; s += texture2D(tC, u).rgb * ww * inb; w += ww; }
        gl_FragColor = vec4(s / max(w, 1e-5), 1.0);
      }`, { tC: { value: null }, uSun: { value: new THREE.Vector2() }, uLen: { value: 1 } });

    // 雾中体积光：1/4 分辨率步进，采样云影场，得到光柱（r 通道）
    this.mShaft = mk(/* glsl */ `
      ${GLSL_NOISE}
      ${cloudScaleDecl(STYLE.cloudTileMeters)}
      ${GLSL_ATMO}
      ${GLSL_RAY}
      uniform vec2 uTexel, uRes; varying vec2 vUv;
      void main(){
        float d = max(max(rsDepth01(vUv + uTexel * vec2(-1.0,-1.0)), rsDepth01(vUv + uTexel * vec2(1.0,-1.0))),
                      max(rsDepth01(vUv + uTexel * vec2(-1.0, 1.0)), rsDepth01(vUv + uTexel * vec2(1.0, 1.0))));
        // zmax 取相机到该像素场景表面的距离；上限需覆盖相机固定站位（约 420）+ 场景纵深
        float zmax = d >= 0.99999 ? 680.0 : min(-rsViewPos(vUv).z, 680.0);
        vec3 ro, rd; rsRay(vUv, ro, rd);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float acc = 0.0;
        for (int i = 0; i < 12; i++) {
          float s = (float(i) + jit) / 12.0, z = zmax * s * (0.35 + 0.65 * s);
          vec3 p = ro + rd * z;
          float dens = exp(-max(p.y, 0.0) * 0.012) + 0.10;
          float ray, so; float lit = rsSunAt(p, ray);
          acc += dens * (lit - 1.0 + 4.5 * ray) * (zmax * (0.35 + 1.30 * s) / 12.0);
        }
        gl_FragColor = vec4(acc * 0.004, 0.0, 0.0, 1.0);
      }`, { ...this.cu, ...this.daylight.U, uTexel: { value: new THREE.Vector2() } });

    // 最终调色：ACES → 饱和 → split-tone → S曲线 → gamma → 颗粒 → 暗角
    this.mFinal = mk(/* glsl */ `
      uniform sampler2D tC, tB, tG, tS; uniform vec3 uShaftC;
      uniform float uBloom, uGod, uExp, uFade, uTime, uVig, uSat, uGrain, uSCurve, uAberr, uSplit;
      uniform vec2 uRes; varying vec2 vUv;
      vec3 rsRRT(vec3 v){ vec3 a=v*(v+0.0245786)-0.000090537; vec3 b=v*(0.983729*v+0.4329510)+0.238081; return a/b; }
      vec3 rsACES(vec3 c){
        const mat3 I=mat3(vec3(0.59719,0.07600,0.02840),vec3(0.35458,0.90834,0.13383),vec3(0.04823,0.01566,0.83777));
        const mat3 O=mat3(vec3(1.60475,-0.10208,-0.00327),vec3(-0.53108,1.10813,-0.07276),vec3(-0.07367,-0.00605,1.07602));
        c = I * (c / 0.6); c = rsRRT(c); return clamp(O * c, 0.0, 1.0);
      }
      void main(){
        vec2 uv = vUv, q = uv - 0.5; float r2 = dot(q, q);
        vec2 ca = q * r2 * uAberr;
        vec3 c = vec3(texture2D(tC, uv - ca).r, texture2D(tC, uv).g, texture2D(tC, uv + ca).b);
        vec3 b = texture2D(tB, uv).rgb, g = texture2D(tG, uv).rgb;
        { vec2 st = 4.0 / uRes;
          float sh = texture2D(tS, uv+st).r + texture2D(tS, uv-st).r + texture2D(tS, uv+st*vec2(1.0,-1.0)).r + texture2D(tS, uv+st*vec2(-1.0,1.0)).r;
          c = max(mix(c, b, uBloom) + g * uGod * vec3(1.0,0.72,0.46) + sh * 0.25 * uShaftC, 0.0); }
        c *= uExp * (1.0 - uVig * smoothstep(0.10, 0.75, r2 * 1.25));
        c = rsACES(c);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, uSat);
        // split tone：阴影压向蓝紫，高光推向琥珀金 —— crimson-loong 的标志性色调分离
        if (uSplit > 0.5) c += (vec3(-0.006,0.002,0.020) * (1.0-l) + vec3(0.022,0.010,-0.014) * l);
        c = mix(c, c*c*(3.0-2.0*c), uSCurve);
        c = pow(max(c, 0.0), vec3(1.0/2.2));
        float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898,78.233))) * 43758.5453);
        c += (n - 0.5) * uGrain;
        gl_FragColor = vec4(c * uFade, 1.0);
      }`, {
      tC: { value: null }, tB: { value: null }, tG: { value: null }, tS: { value: null },
      uShaftC: { value: new THREE.Vector3() },
      uBloom: { value: STYLE.bloom }, uGod: { value: STYLE.god }, uExp: { value: STYLE.exposure },
      uFade: { value: 1 }, uTime: { value: 0 }, uVig: { value: STYLE.vignette }, uSat: { value: STYLE.saturation },
      uGrain: { value: STYLE.grain }, uSCurve: { value: STYLE.sCurve }, uAberr: { value: STYLE.aberration },
      uSplit: { value: STYLE.splitTone ? 1 : 0 }, uRes: { value: new THREE.Vector2() },
    });
  }

  init(r: THREE.WebGLRenderer): void {
    this.R = r;
  }

  size(w: number, h: number, ms = 4): void {
    w = Math.max(2, Math.floor(w)); h = Math.max(2, Math.floor(h));
    ms = ms === 2 || ms === 0 ? ms : 4;
    if (w === this.W && h === this.H && ms === this.msaa) return;
    this.W = w; this.H = h; this.msaa = ms;
    for (const t of [this.rtMain, this.rtFx, this.rtAO, this.rtAO2, this.rtGod, this.rtGod2, this.rtSh, ...this.blooms.flat()]) {
      if (t && t.dispose) t.dispose();
    }
    if (this.rtMain && this.rtMain.depthTexture) this.rtMain.depthTexture.dispose();
    const hf = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const dt = new THREE.DepthTexture(w, h); dt.minFilter = dt.magFilter = THREE.NearestFilter;
    this.rtMain = new THREE.WebGLRenderTarget(w, h, { ...hf, samples: ms, depthTexture: dt });
    this.rtFx = new THREE.WebGLRenderTarget(w, h, { ...hf, depthBuffer: false });
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    this.rtAO = new THREE.WebGLRenderTarget(hw, hh, { ...hf, depthBuffer: false });
    this.rtAO2 = new THREE.WebGLRenderTarget(hw, hh, { ...hf, depthBuffer: false });
    this.rtGod = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { ...hf, depthBuffer: false });
    this.rtGod2 = this.rtGod.clone(); this.rtSh = this.rtGod.clone();
    this.blooms = []; let bw = hw, bh = hh;
    for (let i = 0; i < this.BLV && bw > 8 && bh > 8; i++) {
      this.blooms.push([
        new THREE.WebGLRenderTarget(bw, bh, { ...hf, depthBuffer: false }),
        new THREE.WebGLRenderTarget(bw, bh, { ...hf, depthBuffer: false }),
      ]);
      bw >>= 1; bh >>= 1;
    }
    this.cu.uRes.value.set(w, h);
    (this.mFinal.uniforms.uRes.value as THREE.Vector2).set(w, h);
  }

  private run(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.R.setRenderTarget(target);
    this.R.render(this.quadScene, this.quadCam);
  }

  /**
   * 渲染一帧完整风格。scene 的雾材质已被全局注入，因此这里直接渲染到 HDR target。
   */
  render(scene: THREE.Scene, camera: THREE.Camera, elapsed: number, sunCol: THREE.Color): void {
    const R = this.R;
    // 深度/相机 uniform
    this.cu.tDepth.value = this.rtMain.depthTexture;
    this.cu.uInvProj.value.copy((camera as THREE.PerspectiveCamera).projectionMatrixInverse);
    this.cu.uCamWorld.value.copy(camera.matrixWorld);
    this.cu.uNear.value = (camera as THREE.PerspectiveCamera).near;
    this.cu.uFar.value = (camera as THREE.PerspectiveCamera).far;

    // 1) 主场景 → HDR + depth
    R.info.autoReset = false;
    R.info.reset();
    R.setRenderTarget(this.rtMain); R.clear(); R.render(scene, camera);
    this.lastDrawCalls = R.info.render.calls;
    this.lastTriangles = R.info.render.triangles;
    R.info.autoReset = true;

    // 2) AO（半分辨率）+ 双边模糊 + 合成
    this.mAO.uniforms.uTexel.value.set(1 / this.rtAO.width, 1 / this.rtAO.height);
    this.run(this.mAO, this.rtAO);
    this.mAOBlur.uniforms.tA.value = this.rtAO.texture;
    this.mAOBlur.uniforms.uDir.value.set(1 / this.rtAO.width, 0);
    this.run(this.mAOBlur, this.rtAO2);
    this.mAOBlur.uniforms.tA.value = this.rtAO2.texture;
    this.mAOBlur.uniforms.uDir.value.set(0, 1 / this.rtAO.height);
    this.run(this.mAOBlur, this.rtAO);
    this.mCopy.uniforms.tC.value = this.rtMain.texture;
    this.mCopy.uniforms.tA.value = this.rtAO.texture;
    this.run(this.mCopy, this.rtFx);

    // 3) bloom
    let src = this.rtFx.texture, sw = this.W, sh = this.H;
    for (let i = 0; i < this.blooms.length; i++) {
      const t = this.blooms[i][0], m = i === 0 ? this.mDown0 : this.mDown;
      m.uniforms.tC.value = src; m.uniforms.uT.value.set(1 / sw, 1 / sh);
      this.run(m, t); src = t.texture; sw = t.width; sh = t.height;
    }
    let up = this.blooms[this.blooms.length - 1][0];
    for (let i = this.blooms.length - 2; i >= 0; i--) {
      const t = this.blooms[i][1];
      this.mUp.uniforms.tC.value = up.texture;
      this.mUp.uniforms.tB.value = this.blooms[i][0].texture;
      this.mUp.uniforms.uT.value.set(1 / up.width, 1 / up.height);
      this.mUp.uniforms.uMix.value = 0.62;
      this.run(this.mUp, t); up = t;
    }

    // 4) 神光（太阳屏幕位置：沿太阳方向取视锥中一点投影，正交/透视通用）
    const camDir = camera.getWorldDirection(this.fwd);
    const dist = (this.cu.uNear.value + this.cu.uFar.value) * 0.35;
    this.sunV.copy(camera.position).addScaledVector(this.daylightSunDir(), dist).project(camera);
    const facing = camDir.dot(this.daylightSunDir());
    const sx = this.sunV.x * 0.5 + 0.5, sy = this.sunV.y * 0.5 + 0.5;
    let god = facing > 0.12 ? 1 : 0;
    if (god) {
      this.mMask.uniforms.tC.value = this.rtFx.texture;
      this.mMask.uniforms.uSun.value.set(sx, sy);
      this.mMask.uniforms.uAsp.value = this.W / this.H;
      this.run(this.mMask, this.rtGod);
      let a = this.rtGod, b = this.rtGod2;
      for (const len of [0.06, 0.2, 0.62]) {
        this.mGodBlur.uniforms.tC.value = a.texture;
        this.mGodBlur.uniforms.uSun.value.set(sx, sy);
        this.mGodBlur.uniforms.uLen.value = len;
        this.run(this.mGodBlur, b);
        const t = a; a = b; b = t;
      }
      this.mFinal.uniforms.tG.value = a.texture;
    } else this.mFinal.uniforms.tG.value = null;

    // 5) 雾中体积光
    const shaftOn = !STYLE.lowQuality && this.opts.shaft > 0;
    if (shaftOn) {
      this.mShaft.uniforms.uTexel.value.set(1 / this.W, 1 / this.H);
      this.run(this.mShaft, this.rtSh);
      this.mFinal.uniforms.tS.value = this.rtSh.texture;
    } else this.mFinal.uniforms.tS.value = null;
    const k = this.opts.shaft;
    (this.mFinal.uniforms.uShaftC.value as THREE.Vector3).set(sunCol.r * k, sunCol.g * k, sunCol.b * k);

    // 6) 调色 → 屏幕
    this.mFinal.uniforms.tC.value = this.rtFx.texture;
    this.mFinal.uniforms.tB.value = up.texture;
    this.mFinal.uniforms.uGod.value = god * this.opts.god;
    this.mFinal.uniforms.uBloom.value = this.opts.bloom;
    this.mFinal.uniforms.uExp.value = this.opts.exposure;
    this.mFinal.uniforms.uFade.value = this.opts.fade;
    this.mFinal.uniforms.uTime.value = elapsed;
    this.run(this.mFinal, null);
    R.setRenderTarget(null);
  }

  private daylightSunDir(): THREE.Vector3 {
    return (this.daylight.U.rsSunDir.value as THREE.Vector3);
  }

  dispose(): void {
    for (const m of [this.mAO, this.mAOBlur, this.mCopy, this.mDown, this.mDown0, this.mUp, this.mMask, this.mGodBlur, this.mShaft, this.mFinal]) m.dispose();
    for (const t of [this.rtMain, this.rtFx, this.rtAO, this.rtAO2, this.rtGod, this.rtGod2, this.rtSh, ...this.blooms.flat()]) {
      if (t && t.dispose) t.dispose();
    }
    if (this.rtMain && this.rtMain.depthTexture) this.rtMain.depthTexture.dispose();
    this.quad.geometry.dispose();
  }
}
