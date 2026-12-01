import * as THREE from "three";
import { GLSL_NOISE, GLSL_SKY } from "./glsl";
import { PHASE_COLORS, phase3 } from "./config";

/**
 * 解析式天空球：移植 crimson-loong 05_glsl.js 的 skyBase，改为 uniform 驱动以响应昼夜。
 * 输出线性 HDR（参与后续 ACES），无贴图、无网络、跟随相机。
 */
export class StyleSky {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private zen = new THREE.Color();
  private mid = new THREE.Color();
  private low = new THREE.Color();
  private hor = new THREE.Color();
  private dir = new THREE.Vector3();
  private col = new THREE.Color();

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        rsZen: { value: new THREE.Color() },
        rsMid: { value: new THREE.Color() },
        rsLow: { value: new THREE.Color() },
        rsHor: { value: new THREE.Color() },
        rsSunDir: { value: new THREE.Vector3() },
        rsSunCol: { value: new THREE.Color() },
        rsDusk: { value: 0.4 },
        rsDisc: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        ${GLSL_SKY}
        varying vec3 vDir;
        void main(){
          gl_FragColor = vec4(rsSky(normalize(vDir)), 1.0);
        }`,
    });
    const geo = new THREE.SphereGeometry(900, 32, 20);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  /** phase: 0=正午 0.5=黄昏 1=深夜 */
  apply(phase: number): void {
    const p = THREE.MathUtils.clamp(phase, 0, 1);
    phase3(PHASE_COLORS.zenDay, PHASE_COLORS.zenDusk, PHASE_COLORS.zenNight, p, this.zen);
    phase3(PHASE_COLORS.midDay, PHASE_COLORS.midDusk, PHASE_COLORS.midNight, p, this.mid);
    phase3(PHASE_COLORS.lowDay, PHASE_COLORS.lowDusk, PHASE_COLORS.lowNight, p, this.low);
    phase3(PHASE_COLORS.horDay, PHASE_COLORS.horDusk, PHASE_COLORS.horNight, p, this.hor);
    phase3(PHASE_COLORS.sunDirDay, PHASE_COLORS.sunDirDusk, PHASE_COLORS.sunDirNight, p, this.dir).normalize();
    phase3(PHASE_COLORS.sunColDay, PHASE_COLORS.sunColDusk, PHASE_COLORS.sunColNight, p, this.col);

    const u = this.mat.uniforms;
    (u.rsZen.value as THREE.Color).copy(this.zen);
    (u.rsMid.value as THREE.Color).copy(this.mid);
    (u.rsLow.value as THREE.Color).copy(this.low);
    (u.rsHor.value as THREE.Color).copy(this.hor);
    (u.rsSunDir.value as THREE.Vector3).copy(this.dir);
    (u.rsSunCol.value as THREE.Color).copy(this.col);
    u.rsDusk.value = THREE.MathUtils.smoothstep(p, 0.18, 0.62);
    // 太阳落到地平线下方后隐藏盘面（相位 > ~0.72）
    u.rsDisc.value = this.dir.y > -0.02 ? 1 : 0;
  }

  follow(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
