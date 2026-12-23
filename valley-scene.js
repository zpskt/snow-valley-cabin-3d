/**
 * valley-scene.js —— 主场景与管理台共用的「一套物体」
 *
 * 所有地形、溪流、木屋、牦牛、石墙、植被、云朵都在这里定义并构建。
 * buildValleySet() 返回带 id / 名称 / 分类 / 参数 / root 的物件清单：
 *   - main.js    把清单里的 root 全部加入主场景，还原完整山谷
 *   - console.js 从清单中单独取出任意一个 root 放进干净背景里查看
 *
 * 想精修某件物体时，只需修改本文件对应构造函数 / 定义数组里的参数，
 * 两个页面会同时生效。
 */
import * as THREE from './lib/three.module.js';
import { mergeGeometries } from './lib/BufferGeometryUtils.js';

/* ============================================================
 *  工具：随机 / 噪声 / 插值
 * ============================================================ */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
function hash2(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
function fbm(x, z) {
  return (vnoise(x, z) * 0.5 +
    vnoise(x * 2.03 + 11.3, z * 2.03 + 4.1) * 0.25 +
    vnoise(x * 4.1 + 7.7, z * 4.1 + 1.9) * 0.125 +
    vnoise(x * 8.2 + 3.1, z * 8.2 + 9.4) * 0.0625) / 0.9375;
}
const fbmS = (x, z) => fbm(x, z) * 2 - 1;
function ridged(x, z) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < 4; i++) {
    const n = 1 - Math.abs(vnoise(x * f + i * 13.7, z * f + i * 7.3) * 2 - 1);
    v += n * n * amp;
    amp *= 0.5; f *= 2.07;
  }
  return v;
}

/* ============================================================
 *  河流路径（同时决定地形下切与河岸灌木带）
 * ============================================================ */
const RIVER_CTRL = [
  [48, -124], [34, -100], [17, -78], [-1, -62], [-22, -52],
  [-45, -44], [-68, -36], [-92, -27], [-116, -15], [-142, -1], [-168, 11],
];
const riverCurve = new THREE.CatmullRomCurve3(
  RIVER_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'catmullrom', 0.5
);
const RIVER_PTS = 150;
const riverSamples = riverCurve.getSpacedPoints(RIVER_PTS);
const riverHalfWidthAt = (t) => 2.0 + 4.1 * Math.pow(clamp(t, 0, 1), 0.8);
const WATER_Y = -0.24;

const _ri = { d: 0, t: 0 };
function riverInfo(x, z) {
  if (x < -180 || x > 68 || z < -140 || z > 75) { _ri.d = 999; _ri.t = 0; return _ri; }
  let best = 1e12, bt = 0;
  for (let i = 0; i <= RIVER_PTS; i++) {
    const p = riverSamples[i];
    const dx = x - p.x, dz = z - p.z;
    const d = dx * dx + dz * dz;
    if (d < best) { best = d; bt = i / RIVER_PTS; }
  }
  _ri.d = Math.sqrt(best); _ri.t = bt;
  return _ri;
}

/* ============================================================
 *  地形高度场：草甸 + 两侧草坡 + 远端雪山群
 * ============================================================ */
const PEAKS = [
  { x: -242, z: -262, h: 72, sx: 56, sz: 46, ph: 1.2 },
  { x: -172, z: -254, h: 82, sx: 52, sz: 46, ph: 2.1 },
  { x: -114, z: -240, h: 88, sx: 52, sz: 48, ph: 0.4 },
  { x: -64, z: -248, h: 96, sx: 62, sz: 56, ph: 1.7 },
  { x: -12, z: -265, h: 86, sx: 50, sz: 46, ph: 2.8 },
  { x: 26, z: -252, h: 95, sx: 58, sz: 54, ph: 0.9 },
  { x: 74, z: -256, h: 88, sx: 50, sz: 48, ph: 3.3 },
  { x: 118, z: -264, h: 90, sx: 54, sz: 50, ph: 1.4 },
  { x: 166, z: -254, h: 82, sx: 48, sz: 46, ph: 2.5 },
  { x: 222, z: -270, h: 70, sx: 54, sz: 44, ph: 0.6 },
];

function terrainHeight(x, z) {
  // 草甸缓起伏
  let h = fbmS(x * 0.028, z * 0.028) * 0.65 + fbmS(x * 0.09 + 4, z * 0.09 + 2) * 0.18 + 0.1;

  // 两侧绿色山坡
  const rs = smoothstep(52, 160, x) * (0.5 + 0.5 * smoothstep(55, -170, z));
  const ls = smoothstep(56, 175, -x) * (0.55 + 0.45 * smoothstep(40, -180, z));
  h += Math.pow(rs, 1.32) * 112 * (0.72 + 0.55 * fbm(x * 0.022 + 5.2, z * 0.022 + 1.7));
  h += Math.pow(ls, 1.32) * 106 * (0.72 + 0.55 * fbm(x * 0.022 + 12.2, z * 0.022 + 7.7));

  // 远方雪山
  if (z < -105) {
    const wall = smoothstep(-108, -248, z);
    let m = wall * (22 + 14 * ridged(x * 0.018 + 3.1, z * 0.018 + 5.5) + 7 * fbmS(x * 0.05, z * 0.05));
    for (let i = 0; i < PEAKS.length; i++) {
      const p = PEAKS[i];
      const dx = (x - p.x) / p.sx, dz = (z - p.z) / p.sz;
      const ang = Math.atan2(dz, dx);
      const d = Math.sqrt(dx * dx + dz * dz) * (1 + 0.13 * Math.sin(ang * 3 + p.ph) + 0.07 * Math.sin(ang * 7 + p.ph * 2));
      const base = Math.max(0, 1 - d * 0.86);
      if (base > 0) {
        const rr = 0.82 + 0.30 * ridged(x * 0.04 + p.ph * 3, z * 0.04 + p.ph);
        const v = p.h * Math.pow(base, 1.45) * rr;
        if (v > m) m = v;
      }
    }
    h += m;
  }

  // 河道下切
  const ri = riverInfo(x, z);
  const half = riverHalfWidthAt(ri.t);
  const carve = 1 - smoothstep(half - 0.6, half + 6.5, ri.d);
  h = h * (1 - 0.45 * carve) - carve * 1.15;

  // 村落区域压平
  const vd = Math.hypot((x - 28) * 0.82, (z - 17) * 0.9);
  const vf = 1 - smoothstep(30, 54, vd);
  h = lerp(h, 0.16, vf * 0.94);

  return h;
}
/* ============================================================
 *  纹理（全部 Canvas 程序化生成）
 * ============================================================ */
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// 原木墙
const woodTex = canvasTexture(256, 256, (ctx, W, H) => {
  const rnd = mulberry32(11);
  ctx.fillStyle = '#7a5433'; ctx.fillRect(0, 0, W, H);
  const rows = 8, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    ctx.fillStyle = `hsl(${27 + rnd() * 8} 40% ${30 + rnd() * 10}%)`;
    ctx.fillRect(0, y, W, rh);
    const g = ctx.createLinearGradient(0, y, 0, y + rh);
    g.addColorStop(0, 'rgba(255,226,175,0.24)');
    g.addColorStop(0.35, 'rgba(255,255,255,0)');
    g.addColorStop(0.82, 'rgba(0,0,0,0.15)');
    g.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = g; ctx.fillRect(0, y, W, rh);
    for (let k = 0; k < 11; k++) {
      const gy = y + 4 + rnd() * (rh - 8);
      ctx.strokeStyle = rnd() > 0.5 ? `rgba(42,25,10,${0.08 + rnd() * 0.12})` : `rgba(255,220,170,${0.05 + rnd() * 0.09})`;
      ctx.lineWidth = 1 + rnd() * 0.8;
      ctx.beginPath(); ctx.moveTo(0, gy);
      ctx.bezierCurveTo(W * 0.33, gy + (rnd() - 0.5) * 5, W * 0.66, gy + (rnd() - 0.5) * 5, W, gy);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(16,8,3,0.55)'; ctx.fillRect(0, y + rh - 2, W, 2);
  }
});
woodTex.repeat.set(2, 2);

// 屋顶木瓦
const shingleTex = canvasTexture(256, 256, (ctx, W, H) => {
  const rnd = mulberry32(23);
  ctx.fillStyle = '#5d5042'; ctx.fillRect(0, 0, W, H);
  const pal = ['#857867', '#6e6050', '#7b6c5a', '#968875', '#5f5244', '#8a7b68', '#746452', '#a1937f'];
  const rows = 8, rh = H / rows, tw = 32;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    for (let c = -1; c < W / tw + 1; c++) {
      const x = c * tw + (r % 2 ? tw / 2 : 0);
      ctx.fillStyle = pal[Math.floor(rnd() * pal.length)];
      ctx.fillRect(x + 1, y, tw - 2, rh);
      ctx.fillStyle = 'rgba(255,240,215,0.13)'; ctx.fillRect(x + 1, y, tw - 2, 2.5);
      ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.fillRect(x + 1, y + rh - 3, tw - 2, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x, y, 1.5, rh);
      if (rnd() > 0.72) {
        ctx.fillStyle = `rgba(60,80,40,${0.10 + rnd() * 0.14})`;
        ctx.beginPath(); ctx.ellipse(x + 8 + rnd() * 16, y + 10 + rnd() * 14, 6 + rnd() * 7, 4 + rnd() * 5, rnd() * 3, 0, 7); ctx.fill();
      }
    }
  }
});
shingleTex.repeat.set(3, 2.1);

// 绿草苔藓屋顶
const mossTex = canvasTexture(256, 256, (ctx, W, H) => {
  const rnd = mulberry32(37);
  ctx.fillStyle = '#667b3b'; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 9;
    const cols = ['#587033', '#738a42', '#829748', '#4d6530', '#96a154', '#6b7d3d', '#8d8f4a'];
    ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
    ctx.globalAlpha = 0.35 + rnd() * 0.45;
    ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.6, rnd() * 3, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
});
mossTex.repeat.set(2.2, 2.2);

// 石墙 / 地基
const stoneTex = canvasTexture(256, 256, (ctx, W, H) => {
  const rnd = mulberry32(51);
  ctx.fillStyle = '#4c4d47'; ctx.fillRect(0, 0, W, H);
  const rows = 6, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    let x = -rnd() * 26;
    while (x < W) {
      const w = 26 + rnd() * 26;
      ctx.fillStyle = `hsl(${48 + rnd() * 24} ${4 + rnd() * 8}% ${42 + rnd() * 18}%)`;
      ctx.fillRect(x + 1.5, y + 1.5, w - 3, rh - 3);
      ctx.fillStyle = 'rgba(255,255,240,0.16)'; ctx.fillRect(x + 2, y + 2, w - 4, 2.5);
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(x + 2, y + rh - 4.5, w - 4, 3);
      x += w;
    }
  }
});
stoneTex.repeat.set(1.6, 1.6);

// 河水：淡蓝底色 + 白色流纹 + 两侧浪花
const waterTex = canvasTexture(256, 512, (ctx, W, H) => {
  const rnd = mulberry32(67);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#b9d8e6'); g.addColorStop(0.12, '#7fb4cf');
  g.addColorStop(0.5, '#6ea6c4'); g.addColorStop(0.88, '#7fb4cf'); g.addColorStop(1, '#b9d8e6');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // 深色水纹
  for (let i = 0; i < 46; i++) {
    const x = 20 + rnd() * (W - 40), y = rnd() * H, len = 40 + rnd() * 120;
    ctx.strokeStyle = `rgba(50,105,140,${0.12 + rnd() * 0.18})`;
    ctx.lineWidth = 2 + rnd() * 6;
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + (rnd() - 0.5) * 26, y + len * 0.33, x + (rnd() - 0.5) * 26, y + len * 0.66, x + (rnd() - 0.5) * 14, y + len);
    ctx.stroke();
  }
  // 白色流纹
  for (let i = 0; i < 100; i++) {
    const x = 8 + rnd() * (W - 16), y = rnd() * H, len = 14 + rnd() * 70;
    ctx.strokeStyle = `rgba(255,255,255,${0.1 + rnd() * 0.4})`;
    ctx.lineWidth = 1 + rnd() * 4;
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + (rnd() - 0.5) * 16, y + len * 0.33, x + (rnd() - 0.5) * 16, y + len * 0.66, x + (rnd() - 0.5) * 10, y + len);
    ctx.stroke();
  }
  // 两侧浪花
  for (const side of [0, 1]) {
    for (let i = 0; i < 70; i++) {
      const x = side === 0 ? rnd() * 28 : W - rnd() * 28;
      const y = rnd() * H;
      ctx.fillStyle = `rgba(255,255,255,${0.18 + rnd() * 0.4})`;
      ctx.beginPath(); ctx.ellipse(x, y, 6 + rnd() * 13, 10 + rnd() * 22, 0, 0, 7); ctx.fill();
    }
  }
});
waterTex.repeat.set(1, 5);

// 云朵贴图
function makeCloudTexture(seed) {
  return canvasTexture(512, 256, (ctx, W, H) => {
    const rnd = mulberry32(seed);
    ctx.clearRect(0, 0, W, H);
    const puff = (cx, cy, rx, ry, a) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, rx * 0.15, 0, 0, rx);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.52, `rgba(255,255,255,${a * 0.94})`);
      g.addColorStop(0.8, `rgba(250,252,255,${a * 0.5})`);
      g.addColorStop(0.94, `rgba(244,249,255,${a * 0.14})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    // 底部平缓的云基
    for (let i = 0; i < 16; i++) {
      const cx = 95 + i * 21 + (rnd() - 0.5) * 12;
      const cy = 168 + (rnd() - 0.5) * 12;
      puff(cx, cy, 30 + rnd() * 16, 16 + rnd() * 8, 0.92);
    }
    // 向上堆叠的云团
    for (let i = 0; i < 42; i++) {
      const u = rnd();
      const cx = 256 + (u - 0.5) * 310;
      const edge = Math.abs(cx - 256) / 160;
      const top = 120 - (1 - edge * edge) * 60;
      const cy = top + rnd() * (160 - top) * 0.9;
      const rx = 20 + rnd() * 34 * (1 - edge * 0.35);
      const ry = rx * (0.68 + rnd() * 0.22);
      puff(cx, cy, rx, ry, 0.84 + rnd() * 0.16);
    }
    // 底部柔和蓝灰阴影
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    const sh = ctx.createLinearGradient(0, 130, 0, 220);
    sh.addColorStop(0, 'rgba(150,178,205,0)');
    sh.addColorStop(0.7, 'rgba(140,170,200,0.28)');
    sh.addColorStop(1, 'rgba(150,176,204,0.46)');
    ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  });
}
/* ============================================================
 *  天空 / 光照工厂（主场景使用；管理台使用自己的棚拍光）
 * ============================================================ */
export const FOG_CONFIG = { color: 0xcfe1ef, density: 0.00112 };

export function createSkyDome() {
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x1d5cb3) },
      midColor: { value: new THREE.Color(0x4d8fd8) },
      horizonColor: { value: new THREE.Color(0xd6e8f6) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor; uniform vec3 midColor; uniform vec3 horizonColor;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -0.1, 1.0);
        vec3 c = mix(horizonColor, midColor, smoothstep(0.0, 0.13, h));
        c = mix(c, topColor, smoothstep(0.07, 0.42, h));
        // 地平线附近的暖雾
        c = mix(c, vec3(0.84, 0.90, 0.95), smoothstep(0.06, -0.05, h) * 0.6);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 40, 24), skyMat);
  sky.renderOrder = -10;
  return sky;
}

export function createLighting() {
  const group = new THREE.Group();
  const hemi = new THREE.HemisphereLight(0xd4e6ff, 0x56713a, 1.25);
  const ambient = new THREE.AmbientLight(0xffffff, 0.12);
  const sun = new THREE.DirectionalLight(0xfff1d9, 2.75);
  sun.position.set(-85, 135, 80);
  sun.target.position.set(12, 0, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -82;
  sun.shadow.camera.right = 82;
  sun.shadow.camera.top = 82;
  sun.shadow.camera.bottom = -82;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 360;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 2.5;
  group.add(hemi, ambient, sun, sun.target);
  return { group, sun, hemi, ambient };
}

/* ============================================================
 *  地形网格 + 顶点着色
 * ============================================================ */
const C_GRASS_A = new THREE.Color('#6ea63a');
const C_GRASS_B = new THREE.Color('#9dca58');
const C_DRY = new THREE.Color('#b7bb68');
const C_GRASS_DEEP = new THREE.Color('#4c8a36');
const C_FOREST_A = new THREE.Color('#264533');
const C_FOREST_B = new THREE.Color('#3b6442');
const C_ROCK_A = new THREE.Color('#4d5867');
const C_ROCK_B = new THREE.Color('#7d8999');
const C_ROCK_DARK = new THREE.Color('#34404f');
const C_SNOW_A = new THREE.Color('#cbdbe9');
const C_SNOW_B = new THREE.Color('#ffffff');

function terrainColor(x, z, h, slope, out) {
  const n = fbm(x * 0.05 + 3, z * 0.05 + 8);
  const n2 = fbm(x * 0.14 + 1, z * 0.14 + 5);
  if (z < -102) {
    const snowLine = 45 + n * 14 + Math.max(0, slope - 0.85) * 8;
    if (h > snowLine) {
      const t = smoothstep(snowLine, snowLine + 13, h);
      out.copy(C_SNOW_A).lerp(C_SNOW_B, 0.42 + 0.58 * n2);
      const steep = smoothstep(1.15, 2.05, slope);
      out.lerp(C_ROCK_A, Math.max(0, steep * 0.7 - 0.16) * (1 - 0.5 * t));
      // 雪面沟壑的浅蓝阴影
      out.lerp(C_SNOW_A, smoothstep(0.55, 0.22, n2) * 0.3);
    } else if (h > 34) {
      out.copy(C_ROCK_A).lerp(C_ROCK_DARK, n * 0.7);
      const veg = smoothstep(0.5, 0.76, n) * (1 - smoothstep(40, 56, h));
      out.lerp(C_FOREST_A, veg * 0.8);
      out.lerp(C_ROCK_B, smoothstep(1.4, 2.25, slope) * 0.5);
    } else {
      out.copy(C_FOREST_A).lerp(C_FOREST_B, n2);
      out.lerp(C_GRASS_A, smoothstep(0.56, 0.84, n) * 0.5 + (1 - smoothstep(2, 14, h)) * 0.9);
    }
  } else {
    out.copy(C_GRASS_A).lerp(C_GRASS_B, n);
    out.lerp(C_DRY, smoothstep(0.64, 0.86, n2) * 0.36);
    out.lerp(C_GRASS_DEEP, smoothstep(0.52, 0.9, fbm(x * 0.07 + 9, z * 0.07 + 2)) * 0.4);
    const hf = smoothstep(5, 18, h) * (0.5 + 0.5 * smoothstep(0.4, 0.62, fbm(x * 0.032 + 4, z * 0.032 + 1)));
    out.lerp(C_FOREST_A, hf * 0.76);
    if (h > 26 && z < -30) out.lerp(C_GRASS_B, smoothstep(26, 62, h) * 0.3);
    if (h > 58 && z < -48) out.lerp(C_FOREST_A, smoothstep(58, 92, h) * 0.55);
    // 草甸细碎的明暗变化
    const micro = vnoise(x * 0.55 + 2.3, z * 0.55 + 7.1) * 0.09 + vnoise(x * 1.9, z * 1.9) * 0.05;
    out.offsetHSL(0.006 * (n2 - 0.5), 0.02, (micro - 0.06) * 0.55);
  }
}

function buildTerrain() {
  const W = 680, D = 620, SX = 390, SZ = 360, Z0 = -60;
  const geo = new THREE.PlaneGeometry(W, D, SX, SZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) + Z0;
    const h = terrainHeight(x, z);
    pos.setY(i, h);
    pos.setZ(i, z);
    const hx = terrainHeight(x + 1.6, z) - terrainHeight(x - 1.6, z);
    const hz = terrainHeight(x, z + 1.6) - terrainHeight(x, z - 1.6);
    const slope = Math.sqrt(hx * hx + hz * hz) / 3.2;
    terrainColor(x, z, h, slope, col);
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
/* ============================================================
 *  河流网格（河岸卵石带 + 水面 + 石块）
 * ============================================================ */
function buildRiverParts() {
  let waterMesh, bankMesh, stonesInst;
  const n = 160;
  const samples = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = riverCurve.getPointAt(t);
    const tan = riverCurve.getTangentAt(t);
    const nx = -tan.z, nz = tan.x;
    samples.push({ t, p, nx, nz, hw: riverHalfWidthAt(t) });
  }
  // 水面
  {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const s = samples[i];
      const w = s.hw;
      pos.push(s.p.x + s.nx * w, WATER_Y, s.p.z + s.nz * w);
      pos.push(s.p.x - s.nx * w, WATER_Y, s.p.z - s.nz * w);
      uv.push(0, s.t * 14, 1, s.t * 14);
      if (i < n) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: waterTex, roughness: 0.22, metalness: 0.08,
      transparent: true, opacity: 0.94, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    waterMesh = mesh;
  }
  // 河岸卵石带
  {
    const pos = [], idx = [], colors = [];
    const cA = new THREE.Color('#a9a394'), cB = new THREE.Color('#7d7c72');
    for (let i = 0; i <= n; i++) {
      const s = samples[i];
      const w = s.hw + 1.8;
      pos.push(s.p.x + s.nx * w, WATER_Y + 0.09, s.p.z + s.nz * w);
      pos.push(s.p.x - s.nx * w, WATER_Y + 0.09, s.p.z - s.nz * w);
      for (let k = 0; k < 2; k++) {
        const c = cA.clone().lerp(cB, hash2(i * 1.7, k * 3.1));
        colors.push(c.r, c.g, c.b);
      }
      if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1,
    }));
    mesh.receiveShadow = true;
    bankMesh = mesh;
  }
  // 岸边石块
  {
    const rnd = mulberry32(303);
    const count = 260;
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const cols = [new THREE.Color('#9a978c'), new THREE.Color('#86857c'), new THREE.Color('#b0aa9a'), new THREE.Color('#6f706b')];
    for (let i = 0; i < count; i++) {
      const t = rnd();
      const p = riverCurve.getPointAt(t);
      const tan = riverCurve.getTangentAt(t);
      const nx = -tan.z, nz = tan.x;
      const side = rnd() > 0.5 ? 1 : -1;
      const off = riverHalfWidthAt(t) + 0.5 + rnd() * 3.4;
      const x = p.x + nx * side * off + (rnd() - 0.5) * 1.4;
      const z = p.z + nz * side * off + (rnd() - 0.5) * 1.4;
      const s = 0.22 + rnd() * 0.55;
      dummy.position.set(x, Math.max(terrainHeight(x, z), WATER_Y - 0.05) + s * 0.3, z);
      dummy.scale.set(s * (0.8 + rnd() * 0.8), s * (0.55 + rnd() * 0.4), s * (0.8 + rnd() * 0.8));
      dummy.rotation.set(rnd() * 0.6, rnd() * 6.28, rnd() * 0.6);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, cols[Math.floor(rnd() * cols.length)]);
    }
    inst.castShadow = true; inst.receiveShadow = true;
    stonesInst = inst;
  }
  return { water: waterMesh, bank: bankMesh, stones: stonesInst };
}
/* ============================================================
 *  植被：河岸灌木 / 远山松林 / 草簇 / 野花
 * ============================================================ */
// 说明：灌木与松林按用途拆成两个 InstancedMesh，随机数序列与主场景完全一致。
function buildBushes() {
  const rnd = mulberry32(404);
  const count = 400;
  const riverCount = 315;
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const river = new THREE.InstancedMesh(geo, mat, riverCount);
  const meadow = new THREE.InstancedMesh(geo, mat, count - riverCount);
  const dummy = new THREE.Object3D();
  const palette = ['#568438', '#679a3f', '#76ab44', '#467532', '#83b24a', '#5f8f3a', '#91ba52']
    .map((c) => new THREE.Color(c));
  let idx = 0;
  // 河岸灌木带
  while (idx < riverCount) {
    const t = Math.pow(rnd(), 0.92);
    const p = riverCurve.getPointAt(t);
    const tan = riverCurve.getTangentAt(t);
    const nx = -tan.z, nz = tan.x;
    const side = rnd() > 0.5 ? 1 : -1;
    const off = riverHalfWidthAt(t) + 1.3 + Math.pow(rnd(), 1.4) * 7.2;
    const along = (rnd() - 0.5) * 3;
    const x = p.x + nx * side * off + tan.x * along;
    const z = p.z + nz * side * off + tan.z * along;
    const sx = 0.75 + rnd() * 1.65;
    const sy = 0.55 + rnd() * 1.35;
    const sz = 0.75 + rnd() * 1.65;
    dummy.position.set(x, terrainHeight(x, z) + sy * 0.58, z);
    dummy.scale.set(sx, sy, sz);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.updateMatrix();
    river.setMatrixAt(idx, dummy.matrix);
    river.setColorAt(idx, palette[Math.floor(rnd() * palette.length)]);
    idx++;
  }
  // 草甸上零星矮灌木
  let midx = 0;
  while (idx < count) {
    const x = -68 + rnd() * 128;
    const z = -32 + rnd() * 70;
    const ri = riverInfo(x, z);
    if (ri.d < riverHalfWidthAt(ri.t) + 2.5) continue;
    const s = 0.45 + rnd() * 0.8;
    dummy.position.set(x, terrainHeight(x, z) + s * 0.42, z);
    dummy.scale.set(s * (0.9 + rnd() * 0.6), s * (0.55 + rnd() * 0.4), s * (0.9 + rnd() * 0.6));
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.updateMatrix();
    meadow.setMatrixAt(midx, dummy.matrix);
    meadow.setColorAt(midx, palette[Math.floor(rnd() * palette.length)]);
    idx++; midx++;
  }
  meadow.count = midx;
  for (const inst of [river, meadow]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }
  return { river, meadow, riverCount, meadowCount: midx };
}

function buildPines() {
  const rnd = mulberry32(505);
  const target = 1250;
  const geo = new THREE.ConeGeometry(1, 1, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, flatShading: true });
  const dummy = new THREE.Object3D();
  const cols = ['#24402f', '#2f5038', '#35583c', '#1f3a2b', '#2a4a34', '#3d6040'].map((c) => new THREE.Color(c));
  const farList = [], hillList = [];
  let idx = 0, guard = 0;
  while (idx < target && guard < 40000) {
    guard++;
    let x, z, bucket;
    if (rnd() < 0.64) {
      // 远山脚下森林带
      x = -275 + rnd() * 550;
      z = -210 + rnd() * 112;
      bucket = farList;
    } else {
      // 两侧山坡局部林斑
      const side = rnd() > 0.5 ? 1 : -1;
      x = side * (68 + rnd() * 160);
      z = -120 + rnd() * 185;
      bucket = hillList;
    }
    const h = terrainHeight(x, z);
    if (h < 6 || h > 44) continue;
    if (z < -102 && rnd() > 0.9) continue;
    if (z > -102) {
      const patch = fbm(x * 0.035 + 4, z * 0.035 + 1);
      if (patch < 0.46) continue;
    }
    const ht = 4.2 + rnd() * 4.6;
    const rad = ht * (0.2 + rnd() * 0.09);
    dummy.position.set(x, h + ht * 0.48, z);
    dummy.scale.set(rad, ht, rad);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.updateMatrix();
    const color = cols[Math.floor(rnd() * cols.length)];
    bucket.push({ matrix: dummy.matrix.clone(), color });
    idx++;
  }
  const makeInst = (list) => {
    const inst = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((e, i) => {
      inst.setMatrixAt(i, e.matrix);
      inst.setColorAt(i, e.color);
    });
    inst.count = list.length;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    return inst;
  };
  return { far: makeInst(farList), hill: makeInst(hillList) };
}


function buildGrass() {
  const rnd = mulberry32(606);
  const count = 14000;
  const geo = new THREE.ConeGeometry(0.1, 0.62, 3);
  geo.translate(0, 0.31, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const cols = ['#78ad3f', '#8fc04e', '#66a038', '#a2cd5a', '#83b545', '#aec261', '#5c9835'].map((c) => new THREE.Color(c));
  let idx = 0, guard = 0;
  while (idx < count && guard < 80000) {
    guard++;
    const x = -78 + rnd() * 150;
    // 55% 集中在靠近镜头的前景草甸
    const z = rnd() < 0.55 ? 5 + rnd() * 45 : -48 + rnd() * 54;
    const ri = riverInfo(x, z);
    if (ri.d < riverHalfWidthAt(ri.t) + 1.6) continue;
    // 村落内部降低密度
    if (x > 0 && x < 66 && z > -10 && z < 48 && rnd() > 0.18) continue;
    const s = 0.8 + rnd() * 1.25;
    dummy.position.set(x, terrainHeight(x, z) - 0.03, z);
    dummy.scale.set(s * (0.8 + rnd() * 0.6), s * (0.8 + rnd() * 0.7), s * (0.8 + rnd() * 0.6));
    dummy.rotation.set((rnd() - 0.5) * 0.25, rnd() * 6.28, (rnd() - 0.5) * 0.25);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    inst.setColorAt(idx, cols[Math.floor(rnd() * cols.length)]);
    idx++;
  }
  inst.count = idx;
  inst.castShadow = false;
  inst.receiveShadow = true;
  return inst;
}

function buildFlowers() {
  const rnd = mulberry32(707);
  const count = 1400;
  const geo = new THREE.IcosahedronGeometry(0.095, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, emissive: 0x333322, emissiveIntensity: 0.2 });
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const cols = ['#fbf8ea', '#f6efc9', '#f4d34a', '#ffe680', '#e6dcf7', '#ffffff'].map((c) => new THREE.Color(c));
  let idx = 0, guard = 0;
  while (idx < count && guard < 40000) {
    guard++;
    const x = -72 + rnd() * 144;
    const z = -30 + rnd() * 80;
    const ri = riverInfo(x, z);
    if (ri.d < riverHalfWidthAt(ri.t) + 2.2) continue;
    if (fbm(x * 0.12 + 2, z * 0.12 + 6) < 0.4) continue;
    const s = 0.65 + rnd() * 1.1;
    dummy.position.set(x, terrainHeight(x, z) + 0.28 + rnd() * 0.22, z);
    dummy.scale.setScalar(s);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    inst.setColorAt(idx, cols[Math.floor(rnd() * cols.length)]);
    idx++;
  }
  inst.count = idx;
  inst.castShadow = false;
  return inst;
}

/* ============================================================
 *  木屋村落
 * ============================================================ */
const matWood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.9 });
const matWoodDark = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x8f7862, roughness: 0.9 });
const matWoodEnd = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xd8b488, roughness: 0.85 });
const matStone = new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.95 });
const matShingle = new THREE.MeshStandardMaterial({ map: shingleTex, roughness: 0.88 });
const matMoss = new THREE.MeshStandardMaterial({ map: mossTex, roughness: 1 });
const matFrame = new THREE.MeshStandardMaterial({ color: 0xc9a36c, roughness: 0.8 });
const matGlass = new THREE.MeshStandardMaterial({ color: 0x1d2833, roughness: 0.16, metalness: 0.55 });
const matBrass = new THREE.MeshStandardMaterial({ color: 0xd8b25a, roughness: 0.35, metalness: 0.8 });

const geoWindowFrame = new THREE.BoxGeometry(1.25, 1.35, 0.14);
const geoWindowGlass = new THREE.BoxGeometry(0.99, 1.09, 0.05);
const geoWindowBarV = new THREE.BoxGeometry(0.065, 1.09, 0.05);
const geoWindowBarH = new THREE.BoxGeometry(0.99, 0.065, 0.05);
const geoSill = new THREE.BoxGeometry(1.42, 0.1, 0.22);
const geoLogEnd = new THREE.BoxGeometry(0.5, 0.25, 0.25);

function makeWindow() {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(geoWindowFrame, matFrame);
  const glass = new THREE.Mesh(geoWindowGlass, matGlass);
  glass.position.z = 0.08;
  const vbar = new THREE.Mesh(geoWindowBarV, matFrame);
  vbar.position.z = 0.105;
  const hbar = new THREE.Mesh(geoWindowBarH, matFrame);
  hbar.position.z = 0.105;
  const sill = new THREE.Mesh(geoSill, matFrame);
  sill.position.set(0, -0.7, 0.02);
  g.add(frame, glass, vbar, hbar, sill);
  g.traverse((o) => { if (o.isMesh) { o.receiveShadow = true; } });
  return g;
}

function makeGable(w, d, x, yb, roofH) {
  const side = Math.sign(x);
  const yt = yb + roofH;
  const A = [x, yb, -d / 2], B = [x, yb, d / 2], C = [x, yt, 0];
  const pos = side > 0 ? [...A, ...C, ...B] : [...A, ...B, ...C];
  const uv = side > 0 ? [0, 0, 0.75, 0.72, 1.5, 0] : [0, 0, 1.5, 0, 0.75, 0.72];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, matWood);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

function createCabin(opt) {
  const {
    w = 8.2, d = 6.6, wallH = 3.1, roofH = 2.35, overhang = 0.8,
    moss = false, seed = 1,
  } = opt;
  const rnd = mulberry32(seed * 7919 + 17);
  const g = new THREE.Group();
  const plinthH = 0.9;

  // 石砌地基
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, plinthH, d + 0.4), matStone);
  plinth.position.y = plinthH / 2;
  plinth.castShadow = true; plinth.receiveShadow = true;
  g.add(plinth);

  // 四面原木墙
  const wallY = plinthH + wallH / 2;
  const wallF = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, 0.28), matWood);
  wallF.position.set(0, wallY, d / 2 - 0.14);
  const wallB = wallF.clone(); wallB.position.z = -d / 2 + 0.14;
  const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.28, wallH, d), matWood);
  wallL.position.set(-w / 2 + 0.14, wallY, 0);
  const wallR = wallL.clone(); wallR.position.x = w / 2 - 0.14;
  for (const m of [wallF, wallB, wallL, wallR]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }

  // 山墙三角
  g.add(makeGable(w, d, w / 2 - 0.14, plinthH + wallH, roofH));
  g.add(makeGable(w, d, -(w / 2 - 0.14), plinthH + wallH, roofH));

  // 双坡屋顶
  const angle = Math.atan2(roofH, d / 2 + overhang);
  const slopeLen = Math.hypot(roofH, d / 2 + overhang);
  const ridgeY = plinthH + wallH + roofH;
  for (const side of [1, -1]) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w + overhang * 2, 0.22, slopeLen + 0.1), matShingle);
    slab.position.set(0, ridgeY - roofH / 2 + 0.03, side * (d / 2 + overhang) / 2);
    slab.rotation.x = side * angle;
    slab.castShadow = true; slab.receiveShadow = true;
    g.add(slab);
    if (moss) {
      const overlay = new THREE.Mesh(new THREE.BoxGeometry(w + overhang * 2 - 0.55, 0.1, slopeLen - 0.42), matMoss);
      overlay.position.copy(slab.position).add(new THREE.Vector3(0, Math.cos(angle) * 0.16, side * Math.sin(angle) * 0.16));
      overlay.rotation.x = slab.rotation.x;
      overlay.castShadow = true; overlay.receiveShadow = true;
      g.add(overlay);
    }
  }
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(w + overhang * 2 + 0.15, 0.24, 0.3), matWoodDark);
  ridge.position.set(0, ridgeY + 0.1, 0);
  ridge.castShadow = true;
  g.add(ridge);

  // 石烟囱
  if (!opt.noChimney) {
    const chH = roofH + 2.0;
    const chX = (rnd() > 0.5 ? 1 : -1) * w * (0.18 + rnd() * 0.1);
    const chZ = (rnd() - 0.5) * 1.3;
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.95, chH, 0.95), matStone);
    chim.position.set(chX, ridgeY - 1.0 + chH / 2, chZ);
    chim.castShadow = true; chim.receiveShadow = true;
    g.add(chim);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.17, 1.22), matStone);
    cap.position.set(chX, ridgeY - 1.0 + chH + 0.085, chZ);
    cap.castShadow = true;
    g.add(cap);
  }

  // 正面门窗
  const faceZ = d / 2 + 0.075;
  const winY = plinthH + wallH * 0.6;
  const wx = w * 0.28;
  for (const sx of [-1, 1]) {
    const win = makeWindow();
    win.position.set(sx * wx, winY, faceZ);
    g.add(win);
  }
  // 门
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.2, 0.16), matFrame);
  doorFrame.position.set(0, plinthH + 1.08, faceZ);
  doorFrame.castShadow = true; doorFrame.receiveShadow = true;
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.04, 2.0, 0.07), matWoodDark);
  doorLeaf.position.set(0, plinthH + 1.0, faceZ + 0.075);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), matBrass);
  knob.position.set(0.36, plinthH + 1.0, faceZ + 0.125);
  g.add(doorFrame, doorLeaf, knob);
  // 门前石阶
  const step = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.22, 0.8), matStone);
  step.position.set(0, 0.11, d / 2 + 0.62);
  step.castShadow = true; step.receiveShadow = true;
  g.add(step);

  // 侧面窗（左右山墙侧各两扇）
  for (const sx of [-1, 1]) {
    for (const zOff of [-d * 0.22, d * 0.22]) {
      const win = makeWindow();
      win.position.set(sx * (w / 2 + 0.075), winY, zOff);
      win.rotation.y = sx * Math.PI / 2;
      g.add(win);
    }
  }

  // 墙角探出的原木端头（InstancedMesh，一次绘制）
  {
    const rows = 4;
    const count = rows * 4 * 2;
    const inst = new THREE.InstancedMesh(geoLogEnd, matWoodEnd, count);
    const dummy = new THREE.Object3D();
    let k = 0;
    for (let r = 0; r < rows; r++) {
      const y = plinthH + 0.42 + r * 0.72;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          // 沿 x 方向的原木端头
          dummy.position.set(sx * (w / 2 + 0.07), y, sz * (d / 2 - 0.16));
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(k++, dummy.matrix);
          // 沿 z 方向的原木端头
          dummy.position.set(sx * (w / 2 - 0.16), y + 0.18, sz * (d / 2 + 0.07));
          dummy.rotation.set(0, Math.PI / 2, 0);
          dummy.updateMatrix();
          inst.setMatrixAt(k++, dummy.matrix);
        }
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    g.add(inst);
  }

  // 合并同材质网格：每栋木屋从 ~50 个 draw call 降到 ~8 个
  g.updateMatrixWorld(true);
  const buckets = new Map();
  const toMerge = [];
  g.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) toMerge.push(o); });
  for (const o of toMerge) {
    const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    src.applyMatrix4(o.matrixWorld);
    const keep = new THREE.BufferGeometry();
    keep.setAttribute('position', src.attributes.position);
    keep.setAttribute('normal', src.attributes.normal);
    keep.setAttribute('uv', src.attributes.uv);
    if (!buckets.has(o.material)) buckets.set(o.material, []);
    buckets.get(o.material).push(keep);
    o.parent.remove(o);
  }
  for (const [mat, geos] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    mesh.castShadow = mat !== matGlass;
    mesh.receiveShadow = true;
    g.add(mesh);
  }

  return g;
}

const CABINS = [
  { x: 9.5, z: 40.5, ry: -0.22, s: 1.12, seed: 1, moss: false, w: 8.4, d: 6.8 },
  { x: 25.5, z: 41.5, ry: 0.10, s: 1.16, seed: 2, moss: false, w: 8.0, d: 6.6 },
  { x: 42.5, z: 39.0, ry: -0.16, s: 1.08, seed: 3, moss: true, w: 8.2, d: 6.4 },
  { x: 0.0, z: 28.5, ry: 0.26, s: 1.02, seed: 4, moss: true, w: 8.0, d: 6.4 },
  { x: 16.5, z: 28.0, ry: -0.10, s: 1.04, seed: 5, moss: true, w: 8.6, d: 6.8 },
  { x: 33.0, z: 27.0, ry: 0.22, s: 1.10, seed: 6, moss: false, w: 8.0, d: 6.6 },
  { x: 50.0, z: 25.5, ry: -0.12, s: 1.02, seed: 7, moss: false, w: 8.2, d: 6.4 },
  { x: 22.5, z: 15.5, ry: 0.06, s: 1.0, seed: 8, moss: false, w: 8.4, d: 6.8 },
  { x: 38.0, z: 14.0, ry: -0.24, s: 1.08, seed: 9, moss: true, w: 8.2, d: 6.6 },
  { x: 54.5, z: 12.0, ry: 0.18, s: 0.98, seed: 10, moss: false, w: 8.0, d: 6.2 },
  { x: 30.5, z: 2.5, ry: 0.15, s: 0.96, seed: 11, moss: false, w: 8.0, d: 6.2 },
  { x: 46.5, z: 1.0, ry: -0.20, s: 1.02, seed: 12, moss: true, w: 8.2, d: 6.4 },
  { x: 61.0, z: -1.5, ry: 0.10, s: 0.92, seed: 13, moss: false, w: 7.8, d: 6.0 },
];


function buildCabins() {
  return CABINS.map((c, i) => {
    const wallH = 3.0 + (c.seed % 3) * 0.12;
    const roofH = 2.2 + (c.seed % 2) * 0.25;
    const cabin = createCabin({
      w: c.w, d: c.d, wallH, roofH, moss: c.moss, seed: c.seed,
    });
    cabin.position.set(c.x, terrainHeight(c.x, c.z) - 0.06, c.z);
    cabin.rotation.y = c.ry;
    cabin.scale.setScalar(c.s);
    return { root: cabin, def: c, wallH, roofH, index: i };
  });
}

/* ============================================================
 *  石墙与木栅栏
 * ============================================================ */
function buildStoneWalls(defs) {
  const rnd = mulberry32(808);
  const perLine = defs.map(() => []);
  for (let li = 0; li < defs.length; li++) {
    const line = defs[li].points;
    const stones = perLine[li];
    // 折线重采样
    let total = 0;
    const segs = [];
    for (let i = 0; i < line.length - 1; i++) {
      const [x1, z1] = line[i], [x2, z2] = line[i + 1];
      const len = Math.hypot(x2 - x1, z2 - z1);
      segs.push({ x1, z1, x2, z2, len });
      total += len;
    }
    const step = 0.48;
    const n = Math.max(1, Math.round(total / step));
    for (let i = 0; i <= n; i++) {
      const dist = (i / n) * total;
      let rem = dist, seg = segs[0];
      for (const s of segs) { if (rem <= s.len) { seg = s; break; } rem -= s.len; }
      const t = clamp(rem / seg.len, 0, 1);
      const x = lerp(seg.x1, seg.x2, t), z = lerp(seg.z1, seg.z2, t);
      const tx = (seg.x2 - seg.x1) / seg.len, tz = (seg.z2 - seg.z1) / seg.len;
      const nx = -tz, nz = tx;
      const layers = 3;
      for (let l = 0; l < layers; l++) {
        const rowsAcross = l === 2 ? 1 : 2;
        for (let a = 0; a < rowsAcross; a++) {
          const across = rowsAcross === 2 ? (a === 0 ? -0.2 : 0.2) : 0;
          const jx = (rnd() - 0.5) * 0.16, jz = (rnd() - 0.5) * 0.16;
          const px = x + nx * across + jx + tx * (rnd() - 0.5) * 0.2;
          const pz = z + nz * across + jz + tz * (rnd() - 0.5) * 0.2;
          const baseH = terrainHeight(px, pz);
          const sx = 0.55 + rnd() * 0.34;
          const sy = 0.3 + rnd() * 0.14;
          const sz = 0.42 + rnd() * 0.28;
          stones.push({
            x: px, y: baseH + 0.14 + l * 0.33 + (rnd() - 0.5) * 0.04, z: pz,
            sx, sy, sz,
            ry: Math.atan2(-tz, tx) + (rnd() - 0.5) * 0.35,
            rx: (rnd() - 0.5) * 0.12, rz: (rnd() - 0.5) * 0.12,
            c: rnd(),
          });
        }
      }
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const dummy = new THREE.Object3D();
  const cols = ['#96938a', '#7e7d75', '#a6a194', '#6d6e68', '#b3ad9d', '#8a877d'].map((c) => new THREE.Color(c));
  const tmp = new THREE.Color();
  const out = [];
  defs.forEach((def, li) => {
    const stones = perLine[li];
    const inst = new THREE.InstancedMesh(geo, mat, stones.length);
    stones.forEach((s, i) => {
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(s.rx, s.ry, s.rz);
      dummy.scale.set(s.sx, s.sy, s.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      tmp.copy(cols[Math.floor(s.c * cols.length)]).offsetHSL(0, 0, (rnd() - 0.5) * 0.08);
      inst.setColorAt(i, tmp);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    out.push({ root: inst, def, count: stones.length });
  });
  return out;
}

const WALL_DEFS = [
  {
    name: '前景石墙',
    desc: '画面左下角的主石墙，沿草甸边缘斜向延伸，三层错缝干砌。',
    points: [[-80, 37.5], [-60, 36.8], [-44, 38.8], [-30, 41.8], [-20, 44.2]],
  },
  {
    name: '村口石墙',
    desc: '从前景石墙折向村落入口的矮石墙。',
    points: [[-19, 44.0], [-11, 41.5], [-5, 38.5], [-3.2, 34.5]],
  },
  {
    name: '东侧石墙',
    desc: '村落东侧边缘的围合石墙。',
    points: [[58, 18], [63.5, 10], [64.5, 1], [67, -8]],
  },
  {
    name: '村后矮石墙',
    desc: '木屋群与牧场之间的低矮石墙。',
    points: [[2, -5], [14, -7.5], [27, -6.5], [40, -8], [53, -6]],
  },
];

function buildFence(points, spacing = 3.2, height = 1.45) {
  const g = new THREE.Group();
  const matPost = new THREE.MeshStandardMaterial({ color: 0x6d5137, roughness: 0.92 });
  const matRail = new THREE.MeshStandardMaterial({ color: 0x836445, roughness: 0.9 });
  const postGeo = new THREE.CylinderGeometry(0.075, 0.1, height, 6);
  const railGeo = new THREE.BoxGeometry(1, 0.09, 0.06);
  // 重采样
  const pts = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, z1] = points[i], [x2, z2] = points[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(1, Math.round(len / spacing));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const x = lerp(x1, x2, t), z = lerp(z1, z2, t);
      pts.push({ x, z });
    }
  }
  pts.push({ x: points[points.length - 1][0], z: points[points.length - 1][1] });
  pts.forEach((p) => {
    const y = terrainHeight(p.x, p.z);
    const post = new THREE.Mesh(postGeo, matPost);
    post.position.set(p.x, y + height / 2 - 0.05, p.z);
    post.rotation.y = Math.random() * 0.5;
    post.castShadow = true;
    g.add(post);
  });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ya = terrainHeight(a.x, a.z), yb = terrainHeight(b.x, b.z);
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx);
    for (const hOff of [0.52, 1.02]) {
      const rail = new THREE.Mesh(railGeo, matRail);
      rail.scale.x = len + 0.15;
      rail.position.set((a.x + b.x) / 2, (ya + yb) / 2 + hOff, (a.z + b.z) / 2);
      rail.rotation.y = ry;
      rail.rotation.z = Math.atan2(yb - ya, len);
      rail.castShadow = true;
      g.add(rail);
    }
  }
  return g;
}

const FENCE_DEFS = [
  { name: '左侧木栅栏', desc: '草甸左侧的双横杆木栅栏，位于前景石墙后方。', points: [[-64, 33.6], [-48, 34.8], [-31, 37.2]], spacing: 3.2, height: 1.45 },
  { name: '村后木栅栏', desc: '村落与牧场之间的木栅栏。', points: [[24, -9], [36, -10.2], [48, -8.8]], spacing: 3.2, height: 1.45 },
];

function buildFences() {
  return FENCE_DEFS.map((def) => buildFence(def.points, def.spacing, def.height));
}

/* ============================================================
 *  牦牛群
 * ============================================================ */
const yakFurMat = new THREE.MeshStandardMaterial({ color: 0x1d1714, roughness: 0.96 });
const yakFurMat2 = new THREE.MeshStandardMaterial({ color: 0x2a211b, roughness: 0.96 });
const yakMuzzleMat = new THREE.MeshStandardMaterial({ color: 0x3b3029, roughness: 0.9 });
const yakHornMat = new THREE.MeshStandardMaterial({ color: 0xd9cfba, roughness: 0.65 });
const yakEyeMat = new THREE.MeshStandardMaterial({ color: 0x070707, roughness: 0.25 });

const geoYakBody = new THREE.SphereGeometry(1, 16, 12);
const geoYakHump = new THREE.SphereGeometry(1, 12, 10);
const geoYakLeg = new THREE.CylinderGeometry(0.105, 0.14, 0.82, 6);
const geoYakHead = new THREE.SphereGeometry(1, 14, 10);
const geoYakMuzzle = new THREE.SphereGeometry(1, 10, 8);
const geoYakHorn = new THREE.CylinderGeometry(0.032, 0.058, 0.38, 6);
const geoYakEar = new THREE.SphereGeometry(1, 6, 5);
const geoYakStrand = new THREE.ConeGeometry(0.17, 0.72, 5);
const geoYakTail = new THREE.CylinderGeometry(0.045, 0.06, 0.82, 5);
const geoYakTailTuft = new THREE.SphereGeometry(1, 6, 5);
const geoYakEye = new THREE.SphereGeometry(0.04, 6, 5);

function createYak(grazing, seed) {
  const rnd = mulberry32(seed * 104729 + 3);
  const g = new THREE.Group();

  const addMesh = (geo, mat, pos, scale, rot) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    if (scale) m.scale.set(scale[0], scale[1], scale[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = true;
    g.add(m);
    return m;
  };

  // 身体
  addMesh(geoYakBody, yakFurMat, [0, 1.18, 0], [0.82, 0.78, 1.25]);
  // 肩峰
  addMesh(geoYakHump, yakFurMat, [0, 1.72, 0.5], [0.62, 0.43, 0.68]);
  // 四肢
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addMesh(geoYakLeg, yakFurMat2, [sx * 0.46, 0.42, sz * 0.72], [1, 1, 1], [0, 0, sx * 0.04]);
    }
  }
  // 腹部蓬松长毛（InstancedMesh）
  {
    const count = 16;
    const inst = new THREE.InstancedMesh(geoYakStrand, yakFurMat, count);
    const dummy = new THREE.Object3D();
    let k = 0;
    for (let i = 0; i < 7; i++) {
      const z = -1.05 + i * 0.35;
      for (const sx of [-1, 1]) {
        dummy.position.set(sx * 0.66, 0.64, z);
        dummy.rotation.set((rnd() - 0.5) * 0.25, 0, sx * 0.22);
        const sy = 0.75 + rnd() * 0.5;
        dummy.scale.set(1 + rnd() * 0.3, sy, 1 + rnd() * 0.3);
        dummy.updateMatrix();
        inst.setMatrixAt(k++, dummy.matrix);
      }
    }
    // 前胸两缕 + 臀部两缕
    dummy.position.set(0.3, 0.62, 1.08); dummy.rotation.set(-0.25, 0, 0.2); dummy.scale.set(1.2, 1.15, 1.2); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.3, 0.62, 1.08); dummy.rotation.set(-0.25, 0, -0.2); dummy.scale.set(1.2, 1.15, 1.2); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    inst.castShadow = true;
    g.add(inst);
  }
  // 尾巴
  const tail = new THREE.Group();
  tail.position.set(0, 1.42, -1.22);
  const tailCyl = new THREE.Mesh(geoYakTail, yakFurMat2);
  tailCyl.position.y = -0.4;
  tailCyl.castShadow = true;
  const tailTuft = new THREE.Mesh(geoYakTailTuft, yakFurMat);
  tailTuft.position.y = -0.88;
  tailTuft.scale.set(0.15, 0.26, 0.15);
  tailTuft.castShadow = true;
  tail.add(tailCyl, tailTuft);
  g.add(tail);

  // 头颈组（可做低头吃草动画）
  const head = new THREE.Group();
  const pivotY = grazing ? 1.02 : 1.56;
  head.position.set(0, pivotY, 1.02);
  const baseRotX = grazing ? 0.98 : 0.16;
  head.rotation.x = baseRotX;

  const neck = new THREE.Mesh(geoYakHead, yakFurMat);
  neck.position.set(0, -0.02, 0.14);
  neck.scale.set(0.52, 0.54, 0.58);
  neck.castShadow = true;
  head.add(neck);

  const skull = new THREE.Mesh(geoYakHead, yakFurMat);
  skull.position.set(0, 0.05, 0.66);
  skull.scale.set(0.4, 0.37, 0.5);
  skull.castShadow = true;
  head.add(skull);

  const tuft = new THREE.Mesh(geoYakHead, yakFurMat2);
  tuft.position.set(0, 0.28, 0.5);
  tuft.scale.set(0.28, 0.16, 0.3);
  head.add(tuft);

  const muzzle = new THREE.Mesh(geoYakMuzzle, yakMuzzleMat);
  muzzle.position.set(0, -0.07, 1.08);
  muzzle.scale.set(0.27, 0.24, 0.3);
  muzzle.castShadow = true;
  head.add(muzzle);

  // 牛角
  for (const sx of [-1, 1]) {
    const h1 = new THREE.Mesh(geoYakHorn, yakHornMat);
    h1.position.set(sx * 0.33, 0.33, 0.55);
    h1.rotation.z = -sx * 1.08;
    h1.castShadow = true;
    head.add(h1);
    const h2 = new THREE.Mesh(geoYakHorn, yakHornMat);
    h2.position.set(sx * 0.57, 0.5, 0.55);
    h2.rotation.z = sx * 0.35;
    h2.scale.set(0.7, 0.78, 0.7);
    h2.castShadow = true;
    head.add(h2);
    const ear = new THREE.Mesh(geoYakEar, yakFurMat2);
    ear.position.set(sx * 0.4, 0.19, 0.52);
    ear.scale.set(0.16, 0.09, 0.1);
    ear.rotation.z = sx * 0.4;
    head.add(ear);
    const eye = new THREE.Mesh(geoYakEye, yakEyeMat);
    eye.position.set(sx * 0.27, 0.15, 0.92);
    head.add(eye);
  }
  g.add(head);

  g.userData = {
    head, tail, baseRotX,
    phase: rnd() * Math.PI * 2,
    bob: 0.035 + rnd() * 0.035,
    tailSpeed: 1.2 + rnd() * 0.8,
  };
  return g;
}

const YAK_DEFS = [
  // x, z, heading, grazing
  [-49, 24, 0.5, false], [-38, 16, 2.3, true], [-30, 27, 1.1, false], [-21, 21, -0.6, false],
  [-45, 5, 2.8, true], [-33, 4, 0.2, false], [-25, 8, 1.8, true], [-15, 2, -0.4, false],
  [-38, -9, 1.5, false], [-27, -12, 2.6, true], [-17, -15, 0.5, false], [-9, -8, 2.0, true],
  [-48, -19, 0.9, false], [-35, -25, 2.4, false], [-24, -26, 1.2, true], [-13, -24, 0.1, false],
  [-5, -18, 2.9, true], [-55, -5, 1.7, false], [-59, 12, 2.2, false], [-42, 33, 2.5, true],
  [-1.5, 18, 0.8, false], [3, -8, 2.2, true], [-62, 25, 0.4, false],
  // 前景牛群
  [-28, 39, 0.4, true], [-14, 39.5, 2.3, false], [-8, 35, 1.7, true], [-12, 30, 2.9, true], [-21, 34, 1.0, false],
];


function buildYaks() {
  return YAK_DEFS.map(([x, z, ry, grazing], i) => {
    const yak = createYak(grazing, i + 1);
    yak.position.set(x, terrainHeight(x, z) - 0.03, z);
    yak.rotation.y = ry;
    const s = 1.06 + (i % 4) * 0.05 + hash2(i, 3.3) * 0.08;
    yak.scale.setScalar(s);
    return { root: yak, def: { x, z, ry, grazing, s }, index: i };
  });
}

/* ============================================================
 *  云朵
 * ============================================================ */
const CLOUD_DEFS = [
  [-316, 128, -336, 154, 58, 1],
  [-214, 132, -326, 116, 44, 0],
  [-192, 146, -338, 120, 46, 1],
  [-118, 156, -352, 100, 40, 0],
  [-10, 144, -338, 92, 36, 1],
  [70, 146, -340, 108, 40, 0],
  [128, 158, -354, 100, 38, 1],
  [206, 136, -332, 112, 42, 0],
  [316, 130, -338, 154, 58, 0],
  [0, 164, -372, 150, 54, 1],
];

function createClouds() {
  const cloudTexA = makeCloudTexture(101);
  const cloudTexB = makeCloudTexture(202);
  return CLOUD_DEFS.map(([x, y, z, sx, sy, variant], index) => {
    const mat = new THREE.SpriteMaterial({
      map: variant ? cloudTexB : cloudTexA,
      transparent: true, depthWrite: false, fog: false, opacity: 0.96, toneMapped: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(x, y, z);
    sp.scale.set(sx, sy, 1);
    sp.userData.baseX = x;
    sp.userData.phase = Math.random() * Math.PI * 2;
    sp.userData.def = { x, y, z, sx, sy, variant, index };
    return sp;
  });
}

/* ============================================================
 *  buildValleySet —— 构建整套场景物件，返回管理台可用的清单
 * ============================================================ */
export const CATEGORY_ORDER = ['地形', '水系', '建筑', '动物', '植被', '云朵'];

export function buildValleySet() {
  const items = [];

  /* ---------- 地形 ---------- */
  items.push({
    id: 'terrain', name: '雪山草甸地形', category: '地形',
    meta: '高度场 · 680 × 620 m',
    desc: '整个山谷的地面：远景雪山群峰、两侧绿色山坡、溪谷草甸与村落台地，按高度和坡度顶点着色。',
    root: buildTerrain(),
    source: 'buildTerrain()', bg: 'slate',
    params: { 地形范围: '680 × 620 m', 网格: '390 × 360', 最高峰: '约 128 m', 着色: '高度 / 坡度顶点色' },
  });

  /* ---------- 溪流 ---------- */
  const river = buildRiverParts();
  items.push({
    id: 'river-water', name: '溪流水面', category: '水系',
    meta: '溪流 · 流动水纹贴图',
    desc: '沿河谷蜿蜒的溪流水面，带白色流纹与两侧浪花贴图，主场景中持续流动。',
    root: river.water,
    source: 'buildRiverParts() › 水面', bg: 'light',
    params: { 河宽: '4.0 – 12.2 m', 水面高度: 'y = -0.24', 贴图: 'waterTex · 流动' },
  });
  items.push({
    id: 'river-bank', name: '河岸卵石带', category: '水系',
    meta: '溪流 · 岸带',
    desc: '水面两侧各外扩 1.8 m 的灰米色卵石浅滩。',
    root: river.bank,
    source: 'buildRiverParts() › 岸带', bg: 'light',
    params: { 外扩宽度: '1.8 m', 高度: 'y = -0.15' },
  });
  items.push({
    id: 'river-stones', name: '岸边石块', category: '水系',
    meta: '溪流 · 实例 ×260',
    desc: '散布在河岸两侧的石块，共 260 块，独立随机缩放与旋转。',
    root: river.stones,
    source: 'buildRiverParts() › 岸边石块', bg: 'light',
    params: { 实例数: 260, 随机种子: 303 },
  });

  /* ---------- 木屋 ---------- */
  const cabins = buildCabins();
  cabins.forEach(({ root, def, wallH, roofH, index }) => {
    const n = String(index + 1).padStart(2, '0');
    items.push({
      id: `cabin-${n}`, name: `木屋 #${n}`, category: '建筑',
      meta: `原木木屋 · ${def.w}×${def.d} m${def.moss ? ' · 苔藓顶' : ''}`,
      desc: def.moss
        ? '原木墙 + 双坡木瓦屋顶，屋面覆盖一层绿草苔藓，带石砌地基、石烟囱、门窗与探头原木端头。'
        : '原木墙 + 双坡木瓦屋顶，带石砌地基、石烟囱、门窗与探头原木端头。',
      root, source: `CABINS[${index}]`, bg: 'light',
      params: {
        x: def.x, z: def.z, rotY: def.ry, scale: def.s, seed: def.seed,
        苔藓顶: def.moss ? '有' : '无', 面宽: def.w, 进深: def.d, 墙高: +wallH.toFixed(2), 屋脊高: +roofH.toFixed(2),
      },
    });
  });

  /* ---------- 石墙 ---------- */
  const walls = buildStoneWalls(WALL_DEFS);
  walls.forEach(({ root, def, count }, index) => {
    const n = String(index + 1).padStart(2, '0');
    items.push({
      id: `wall-${n}`, name: def.name, category: '建筑',
      meta: `干砌石墙 · ${count} 块石头`,
      desc: def.desc,
      root, source: `WALL_DEFS[${index}]`, bg: 'light',
      params: { 石块数: count, 折线节点: def.points.length, 随机种子: 808 },
    });
  });

  /* ---------- 木栅栏 ---------- */
  const fences = buildFences();
  fences.forEach((root, index) => {
    const def = FENCE_DEFS[index];
    const n = String(index + 1).padStart(2, '0');
    items.push({
      id: `fence-${n}`, name: def.name, category: '建筑',
      meta: '木栅栏 · 双横杆',
      desc: def.desc,
      root, source: `FENCE_DEFS[${index}]`, bg: 'light',
      params: { 间距: def.spacing, 高度: def.height, 折线节点: def.points.length },
    });
  });

  /* ---------- 牦牛 ---------- */
  const yaks = buildYaks();
  yaks.forEach(({ root, def, index }) => {
    const n = String(index + 1).padStart(2, '0');
    items.push({
      id: `yak-${n}`, name: `牦牛 #${n}`, category: '动物',
      meta: `牦牛 · ${def.grazing ? '低头吃草' : '站立张望'}`,
      desc: def.grazing
        ? '黑色长毛牦牛，低头吃草姿态；主场景中带轻微点头吃草动画。'
        : '黑色长毛牦牛，站立抬头姿态；主场景中带轻微甩尾动画。',
      root, source: `YAK_DEFS[${index}]`, bg: 'light',
      params: { x: def.x, z: def.z, rotY: def.ry, scale: +def.s.toFixed(2), 姿态: def.grazing ? '低头吃草' : '站立', seed: index + 1 },
    });
  });

  /* ---------- 植被 ---------- */
  const bushes = buildBushes();
  items.push({
    id: 'bushes-river', name: '河岸灌木带', category: '植被',
    meta: `灌木 · 实例 ×${bushes.riverCount}`,
    desc: '沿溪流两岸成带分布的灌木丛，由实例化二十面体拼出蓬松轮廓。',
    root: bushes.river,
    source: 'buildBushes() › river', bg: 'light',
    params: { 实例数: bushes.riverCount, 随机种子: 404, 贴地: 'terrainHeight(x,z)' },
  });
  items.push({
    id: 'bushes-meadow', name: '草甸零星灌木', category: '植被',
    meta: `灌木 · 实例 ×${bushes.meadowCount}`,
    desc: '草甸上零星散布的矮灌木。',
    root: bushes.meadow,
    source: 'buildBushes() › meadow', bg: 'light',
    params: { 实例数: bushes.meadowCount, 随机种子: 404 },
  });

  const pines = buildPines();
  items.push({
    id: 'pines-far', name: '远山松林', category: '植被',
    meta: `松树 · 实例 ×${pines.far.count}`,
    desc: '雪山脚下森林带里的针叶松树，六棱圆锥实例化。',
    root: pines.far,
    source: 'buildPines() › far', bg: 'slate',
    params: { 实例数: pines.far.count, 随机种子: 505, 高度: '4.2 – 8.8 m' },
  });
  items.push({
    id: 'pines-hill', name: '山坡松林', category: '植被',
    meta: `松树 · 实例 ×${pines.hill.count}`,
    desc: '两侧山坡上的局部林斑，共 ' + pines.hill.count + ' 棵。',
    root: pines.hill,
    source: 'buildPines() › hill', bg: 'slate',
    params: { 实例数: pines.hill.count, 随机种子: 505, 高度: '4.2 – 8.8 m' },
  });

  const grass = buildGrass();
  items.push({
    id: 'grass', name: '草簇', category: '植被',
    meta: `草丛 · 实例 ×${grass.count}`,
    desc: '整个草甸上的草簇，靠近镜头的前景更密集。',
    root: grass,
    source: 'buildGrass()', bg: 'light',
    params: { 实例数: grass.count, 随机种子: 606, 范围: 'x -78..72 / z -48..50' },
  });

  const flowers = buildFlowers();
  items.push({
    id: 'flowers', name: '野花', category: '植被',
    meta: `野花 · 实例 ×${flowers.count}`,
    desc: '散布在草甸与村舍周围的白色、黄色和淡紫色野花。',
    root: flowers,
    source: 'buildFlowers()', bg: 'light',
    params: { 实例数: flowers.count, 随机种子: 707 },
  });

  /* ---------- 云朵 ---------- */
  const clouds = createClouds();
  clouds.forEach((sp, index) => {
    const d = sp.userData.def;
    const n = String(index + 1).padStart(2, '0');
    items.push({
      id: `cloud-${n}`, name: `积云 #${n}`, category: '云朵',
      meta: `积云 · Sprite · 贴图 ${d.variant ? 'B' : 'A'}`,
      desc: '远山后方的积云贴图精灵，主场景中会缓慢左右漂移。',
      root: sp,
      source: `CLOUD_DEFS[${index}]`, bg: 'slate',
      viewBox: {
        center: new THREE.Vector3(d.x, d.y, d.z),
        size: new THREE.Vector3(d.sx, d.sy * 0.86, d.sx * 0.32),
      },
      params: { x: d.x, y: d.y, z: d.z, 宽度: d.sx, 高度: d.sy, 贴图: d.variant ? '云 B' : '云 A' },
    });
  });

  /* ---------- 主场景动画 ---------- */
  function animate(t, dt) {
    // 河水流动
    waterTex.offset.y = (waterTex.offset.y + dt * 0.045) % 1;
    // 云缓慢漂移
    for (const c of clouds) {
      c.position.x = c.userData.baseX + Math.sin(t * 0.022 + c.userData.phase) * 9;
    }
    // 牦牛吃草 / 甩尾
    for (const { root: yk } of yaks) {
      const u = yk.userData;
      u.head.rotation.x = u.baseRotX + Math.sin(t * 1.15 + u.phase) * u.bob;
      u.tail.rotation.z = Math.sin(t * u.tailSpeed + u.phase) * 0.32;
      u.tail.rotation.x = 0.16 + Math.sin(t * u.tailSpeed * 0.7 + u.phase) * 0.08;
    }
  }

  return { items, animate, categories: CATEGORY_ORDER };
}

