import * as THREE from './lib/three.module.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { buildValleySet, createSkyDome, createLighting, FOG_CONFIG } from './valley-scene.js';

/* ============================================================
 *  基础：渲染器 / 场景 / 相机 / 控制器
 * ============================================================ */
const app = document.getElementById('app');

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.21;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG_CONFIG.color, FOG_CONFIG.density);
scene.add(createSkyDome());
scene.add(createLighting().group);

// 按屏幕比例选择初始构图：手机竖屏拉远并扩大视野，保证山谷、牛群与村落都在画面里
function getHomeView() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (aspect < 0.8) {
    return { fov: 62, pos: new THREE.Vector3(14, 25, 124), target: new THREE.Vector3(12, 9, -22) };
  }
  if (aspect < 1.2) {
    return { fov: 56, pos: new THREE.Vector3(4, 22, 100), target: new THREE.Vector3(4, 8, -30) };
  }
  return { fov: 50, pos: new THREE.Vector3(0, 20, 82), target: new THREE.Vector3(0, 8, -32) };
}
let homeView = getHomeView();
const camera = new THREE.PerspectiveCamera(homeView.fov, window.innerWidth / window.innerHeight, 0.1, 1600);
camera.position.copy(homeView.pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(homeView.target);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.7;
controls.screenSpacePanning = false;
controls.minDistance = 12;
controls.maxDistance = 165;
controls.minPolarAngle = 0.12;
controls.maxPolarAngle = Math.PI * 0.492;
controls.maxTargetRadius = 55;
controls.autoRotateSpeed = 0.45;
controls.update();

/* ============================================================
 *  共用的一套物体：全部来自 valley-scene.js
 * ============================================================ */
const world = buildValleySet();
for (const item of world.items) scene.add(item.root);

/* ============================================================
 *  交互 / 渲染循环
 * ============================================================ */
const btnRotate = document.getElementById('btn-rotate');
const btnReset = document.getElementById('btn-reset');
btnRotate.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  btnRotate.classList.toggle('active', controls.autoRotate);
});

let resetAnim = null;
btnReset.addEventListener('click', () => {
  controls.autoRotate = false;
  btnRotate.classList.remove('active');
  resetAnim = {
    t: 0,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
  };
});

// 用户主动操作时取消重置动画
renderer.domElement.addEventListener('pointerdown', () => { resetAnim = null; });
renderer.domElement.addEventListener('wheel', () => { resetAnim = null; }, { passive: true });

window.addEventListener('resize', () => {
  homeView = getHomeView();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = homeView.fov;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
let firstFrame = true;

function animate() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  world.animate(t, dt);

  // 重置视角补间
  if (resetAnim) {
    resetAnim.t += dt / 1.0;
    const k = Math.min(1, Math.max(0, resetAnim.t));
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    camera.position.lerpVectors(resetAnim.fromPos, homeView.pos, e);
    controls.target.lerpVectors(resetAnim.fromTarget, homeView.target, e);
    if (k >= 1) resetAnim = null;
  }

  controls.update();
  renderer.render(scene, camera);

  if (firstFrame) {
    firstFrame = false;
    const loading = document.getElementById('loading');
    requestAnimationFrame(() => loading.classList.add('hidden'));
  }
}
renderer.setAnimationLoop(animate);
