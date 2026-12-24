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
 *  几何辅助：倒角盒 / 同材质合并
 * ============================================================ */
const _bevelGeoCache = new Map();
function bevelBoxGeometry(w, h, d, r = 0.04, seg = 1) {
  const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}_${r.toFixed(3)}_${seg}`;
  if (_bevelGeoCache.has(key)) return _bevelGeoCache.get(key);
  const rad = Math.min(r, w * 0.22, h * 0.22, d * 0.4);
  const iw = Math.max(0.001, w - rad * 2), ih = Math.max(0.001, h - rad * 2);
  const depth = Math.max(0.001, d - rad * 2);
  const x = -iw / 2, y = -ih / 2;
  const sh = new THREE.Shape();
  sh.moveTo(x + rad, y);
  sh.lineTo(x + iw - rad, y); sh.quadraticCurveTo(x + iw, y, x + iw, y + rad);
  sh.lineTo(x + iw, y + ih - rad); sh.quadraticCurveTo(x + iw, y + ih, x + iw - rad, y + ih);
  sh.lineTo(x + rad, y + ih); sh.quadraticCurveTo(x, y + ih, x, y + ih - rad);
  sh.lineTo(x, y + rad); sh.quadraticCurveTo(x, y, x + rad, y);
  const geo = new THREE.ExtrudeGeometry(sh, {
    depth, bevelEnabled: true, bevelSegments: seg, steps: 1,
    bevelSize: rad, bevelThickness: rad, curveSegments: 1,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  // 按主法线方向重算 0..1 盒式 UV，避免 ExtrudeGeometry 默认 UV 让木纹/木瓦方向与密度失真
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uvArr = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = (px + w / 2) / w; v = (pz + d / 2) / d; }
    else if (nx >= nz) { u = (pz + d / 2) / d; v = (py + h / 2) / h; }
    else { u = (px + w / 2) / w; v = (py + h / 2) / h; }
    uvArr[i * 2] = clamp(u, 0, 1); uvArr[i * 2 + 1] = clamp(v, 0, 1);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  _bevelGeoCache.set(key, geo);
  return geo;
}

// 将 group 内非实例化网格按材质合并（保留 group 内的直接子网格，供头/尾等动画分组使用）
function mergeGroupByMaterial(group, castShadow = true, receiveShadow = true) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  const toMerge = [];
  group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) toMerge.push(o); });
  const m = new THREE.Matrix4();
  for (const o of toMerge) {
    const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    m.multiplyMatrices(inv, o.matrixWorld);
    src.applyMatrix4(m);
    const keep = new THREE.BufferGeometry();
    keep.setAttribute('position', src.attributes.position);
    if (src.attributes.normal) keep.setAttribute('normal', src.attributes.normal);
    else { keep.computeVertexNormals(); }
    if (src.attributes.uv) keep.setAttribute('uv', src.attributes.uv);
    if (src.attributes.color) keep.setAttribute('color', src.attributes.color);
    if (!buckets.has(o.material)) buckets.set(o.material, []);
    buckets.get(o.material).push(keep);
    if (o.parent) o.parent.remove(o);
  }
  for (const [mat, geos] of buckets) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow && mat !== matGlass;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  }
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

  // 河道下切（浅槽，水面与河岸、卵石带自然衔接，避免水面悬空）
  const ri = riverInfo(x, z);
  const half = riverHalfWidthAt(ri.t);
  const carve = 1 - smoothstep(half - 0.35, half + 2.35, ri.d);
  h = h * (1 - 0.22 * carve) - carve * 0.50;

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

// 云朵贴图（1024×512，更多层次与柔和边缘）
function makeCloudTexture(seed) {
  return canvasTexture(1024, 512, (ctx, W, H) => {
    const rnd = mulberry32(seed);
    ctx.clearRect(0, 0, W, H);
    const puff = (cx, cy, rx, ry, a) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.5, `rgba(255,255,255,${a * 0.95})`);
      g.addColorStop(0.78, `rgba(250,252,255,${a * 0.52})`);
      g.addColorStop(0.93, `rgba(244,249,255,${a * 0.15})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    // 底部平缓云基
    for (let i = 0; i < 30; i++) {
      const cx = 170 + i * 23 + (rnd() - 0.5) * 24;
      const cy = 336 + (rnd() - 0.5) * 24;
      puff(cx, cy, 54 + rnd() * 36, 28 + rnd() * 16, 0.9);
    }
    // 向上堆叠的云团（多层，中心高、边缘低）
    for (let i = 0; i < 86; i++) {
      const u = rnd();
      const cx = 512 + (u - 0.5) * 640;
      const edge = Math.abs(cx - 512) / 330;
      const top = 244 - (1 - edge * edge) * 132;
      const cy = top + rnd() * (330 - top) * 0.92;
      const rx = 38 + rnd() * 70 * (1 - edge * 0.38);
      const ry = rx * (0.66 + rnd() * 0.24);
      puff(cx, cy, rx, ry, 0.78 + rnd() * 0.2);
    }
    // 顶部轻薄云絮
    for (let i = 0; i < 26; i++) {
      const cx = 300 + rnd() * 424, cy = 120 + rnd() * 150;
      const rx = 26 + rnd() * 48;
      puff(cx, cy, rx, rx * 0.56, 0.25 + rnd() * 0.3);
    }
    // 底部柔和蓝灰阴影与顶部高光
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    const sh = ctx.createLinearGradient(0, 250, 0, 440);
    sh.addColorStop(0, 'rgba(150,178,205,0)');
    sh.addColorStop(0.66, 'rgba(140,170,200,0.30)');
    sh.addColorStop(1, 'rgba(150,176,204,0.5)');
    ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
    const hi = ctx.createRadialGradient(470, 170, 20, 470, 170, 330);
    hi.addColorStop(0, 'rgba(255,253,246,0.25)');
    hi.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hi; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  });
}
/* ============================================================
 *  程序化 PBR 细节贴图（法线 / 粗糙度，线性空间）与环境立方体
 *  说明：项目要求 file:// 离线可直接打开，这里用 Canvas 生成与颜色贴图
 *  同源的细节法线 / 粗糙度贴图，避免运行时加载外部资源失败。
 * ============================================================ */
const TAU = Math.PI * 2;
function wrap01(x) { return x - Math.floor(x); }
function makeSurfaceMaps(size, heightFn, roughFn, normalStrength = 2.0) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      h[idx] = heightFn(x / size, y / size, idx);
    }
  }
  const nCan = document.createElement('canvas'); nCan.width = nCan.height = size;
  const rCan = document.createElement('canvas'); rCan.width = rCan.height = size;
  const nCtx = nCan.getContext('2d'), rCtx = rCan.getContext('2d');
  const nImg = nCtx.createImageData(size, size), rImg = rCtx.createImageData(size, size);
  const nd = nImg.data, rd = rImg.data;
  for (let y = 0; y < size; y++) {
    const ym = (y + size - 1) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x + size - 1) % size, xp = (x + 1) % size;
      const idx = y * size + x;
      const dx = (h[y * size + xp] - h[y * size + xm]) * 0.5;
      const dy = (h[yp * size + x] - h[ym * size + x]) * 0.5;
      let nx = -dx * normalStrength, ny = dy * normalStrength, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const p = idx * 4;
      nd[p] = (nx * 0.5 + 0.5) * 255;
      nd[p + 1] = (ny * 0.5 + 0.5) * 255;
      nd[p + 2] = (nz * 0.5 + 0.5) * 255;
      nd[p + 3] = 255;
      const rv = clamp(roughFn(x / size, y / size, h[idx]), 0.02, 1) * 255;
      rd[p] = rv; rd[p + 1] = rv; rd[p + 2] = rv; rd[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalMap = new THREE.CanvasTexture(nCan);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 8;
  const roughnessMap = new THREE.CanvasTexture(rCan);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 8;
  return { normalMap, roughnessMap };
}

function makeEnvCubeTexture() {
  const size = 64;
  const makeFace = (top, bottom, mode) => {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, size);
    if (mode === 'sky') { g.addColorStop(0, '#f2f7fc'); g.addColorStop(0.55, '#a9c9e6'); g.addColorStop(1, '#6b9bcc'); }
    else if (mode === 'ground') { g.addColorStop(0, '#6e8f5a'); g.addColorStop(1, '#8c7d5e'); }
    else { g.addColorStop(0, top); g.addColorStop(0.48, '#d9e8f4'); g.addColorStop(0.55, '#c4d4c1'); g.addColorStop(1, bottom); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
    if (mode === 'side') {
      ctx.fillStyle = 'rgba(255,248,225,0.55)';
      ctx.beginPath(); ctx.arc(size * 0.72, size * 0.26, size * 0.12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath(); ctx.ellipse(size * 0.3, size * 0.32, size * 0.22, size * 0.07, 0, 0, Math.PI * 2); ctx.fill();
    }
    return c;
  };
  const sideTop = '#4f8fd0', sideBot = '#9fb7a8';
  const faces = [
    makeFace(sideTop, sideBot, 'side'),
    makeFace(sideTop, sideBot, 'side'),
    makeFace('#4a8ad2', '#dcebf7', 'sky'),
    makeFace('#7d8c63', '#8c7d5e', 'ground'),
    makeFace(sideTop, sideBot, 'side'),
    makeFace(sideTop, sideBot, 'side'),
  ];
  const tex = new THREE.CubeTexture(faces);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.CubeReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

const envCubeTex = makeEnvCubeTexture();

// 各材质族的细节法线与粗糙度（高度函数均为可平铺周期函数）
const woodMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.50 * Math.sin(v * TAU * 8)
    + 0.22 * Math.sin(v * TAU * 16 + Math.sin(u * TAU * 2) * 1.3)
    + 0.12 * Math.sin(v * TAU * 32 + u * TAU * 3 + Math.sin(u * TAU * 5) * 0.8)
    + 0.08 * Math.sin(u * TAU * 6 + v * TAU * 4);
}, (u, v, h) => 0.78 + 0.10 * Math.sin(u * TAU * 3 + v * TAU * 7) + 0.06 * (h > 0 ? 1 : -1), 1.7);

const shingleMaps = makeSurfaceMaps(512, (u, v) => {
  const rows = 8, cols = 8, r = Math.floor(v * rows);
  const rv = v * rows - r;
  const cu = u * cols + (r % 2 ? 0.5 : 0);
  const ci = Math.floor(cu), fu = cu - ci;
  const rnd = hash2(ci * 1.3 + r * 2.1, r * 1.7);
  const joint = smoothstep(0, 0.055, Math.min(fu, 1 - fu)) * smoothstep(0, 0.07, Math.min(rv, 1 - rv));
  return (joint - 0.55) * 0.9 + 0.42 * localNoise(fu, rv, rnd) + 0.22 * Math.sin(v * TAU * 16 + rnd * 5) * joint;
}, (u, v, h) => 0.79 + 0.10 * Math.sin(u * TAU * 5 + v * TAU * 9) + 0.05 * (h > 0 ? 1 : -1), 1.9);

const mossMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.28 * Math.sin(u * TAU * 5 + Math.sin(v * TAU * 3) * 1.2)
    + 0.24 * Math.sin(v * TAU * 7 + Math.sin(u * TAU * 4) * 1.4)
    + 0.20 * Math.sin((u + v) * TAU * 11)
    + 0.14 * Math.sin((u - v) * TAU * 17)
    + 0.10 * Math.sin(u * TAU * 23 + v * TAU * 19);
}, (u, v) => 0.93 + 0.05 * Math.sin(u * TAU * 9 + v * TAU * 5), 1.6);

const stoneMaps = makeSurfaceMaps(512, (u, v) => {
  const rows = 6, r = Math.floor(v * rows), rv = v * rows - r;
  const cu = u * 5 + (r % 2 ? 0.5 : 0);
  const ci = Math.floor(cu), fu = cu - ci;
  const rnd = hash2(ci * 2.3 + r * 1.7, r * 3.1);
  const joint = smoothstep(0, 0.06, Math.min(fu, 1 - fu)) * smoothstep(0, 0.08, Math.min(rv, 1 - rv));
  const bump = 0.72 + 0.28 * Math.sin((fu * 0.8 + rnd) * Math.PI);
  return (joint * bump - 0.55) * 1.05
    + 0.24 * Math.sin(fu * TAU * 3 + rnd * 9) * Math.sin(rv * TAU * 2 + rnd * 4)
    + 0.16 * Math.sin(u * TAU * 11 + v * TAU * 13) + 0.10 * Math.sin(u * TAU * 23 - v * TAU * 17);
}, (u, v, h) => 0.78 + 0.12 * Math.sin(u * TAU * 4 + v * TAU * 6) + 0.06 * (h > 0 ? 1 : -1), 2.2);

const pebbleMaps = makeSurfaceMaps(512, (u, v) => {
  const cells = 10, cu = u * cells, cv = v * cells;
  const ci = Math.floor(cu), cj = Math.floor(cv), fu = cu - ci, fv = cv - cj;
  const jitter = hash2(ci * 1.7 + 3.1, cj * 2.3 + 7.7);
  const dx = fu - 0.5 - (jitter - 0.5) * 0.25, dy = fv - 0.5 - (hash2(ci + 5, cj + 9) - 0.5) * 0.25;
  const d = Math.sqrt(dx * dx + dy * dy);
  const peb = Math.max(0, 1 - d * 2.05);
  return peb * 1.1 - 0.35 + 0.12 * Math.sin(u * TAU * 17 + v * TAU * 13);
}, (u, v, h) => 0.72 + 0.12 * Math.sin(u * TAU * 11 + v * TAU * 7) + 0.08 * (h > 0 ? 1 : -1), 2.1);

const furMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.34 * Math.sin(u * TAU * 22 + Math.sin(v * TAU * 3) * 1.6)
    + 0.26 * Math.sin(u * TAU * 46 + v * TAU * 2 + Math.sin(v * TAU * 5) * 1.2)
    + 0.18 * Math.sin(v * TAU * 6 + Math.sin(u * TAU * 7) * 1.1)
    + 0.12 * Math.sin(u * TAU * 9 + v * TAU * 11);
}, (u, v) => 0.86 + 0.06 * Math.sin(u * TAU * 13 + v * TAU * 5), 1.8);

const waterMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.30 * Math.sin(v * TAU * 5 + Math.sin(u * TAU * 2) * 1.5)
    + 0.22 * Math.sin(v * TAU * 11 - u * TAU * 3 + Math.sin(u * TAU * 4) * 1.1)
    + 0.16 * Math.sin(v * TAU * 19 + u * TAU * 5)
    + 0.10 * Math.sin(u * TAU * 9 + v * TAU * 7);
}, (u, v, h) => 0.10 + 0.07 * Math.abs(Math.sin(u * TAU * 5 + v * TAU * 9)) + 0.04 * (h > 0 ? 1 : -1), 0.85);

const terrainMaps = makeSurfaceMaps(256, (u, v) => {
  return 0.30 * Math.sin(u * TAU * 13 + Math.sin(v * TAU * 5) * 1.4)
    + 0.26 * Math.sin(v * TAU * 17 + Math.sin(u * TAU * 7) * 1.2)
    + 0.20 * Math.sin((u + v) * TAU * 23)
    + 0.16 * Math.sin((u * 2 - v) * TAU * 29);
}, (u, v) => 0.93 + 0.04 * Math.sin(u * TAU * 7 + v * TAU * 11), 1.0);

function localNoise(fu, rv, rnd) {
  return 0.5 * Math.sin((fu * 3 + rnd) * TAU) * Math.sin((rv * 2 + rnd * 3) * TAU)
    + 0.3 * Math.sin(fu * TAU * 5 + rnd * 7) + 0.2 * Math.sin(rv * TAU * 4 + rnd * 11);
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
  terrainMaps.normalMap.repeat.set(64, 58);
  terrainMaps.roughnessMap.repeat.set(64, 58);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1.0, metalness: 0,
    normalMap: terrainMaps.normalMap, normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap: terrainMaps.roughnessMap,
  });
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
    waterMaps.normalMap.repeat.set(1, 5);
    waterMaps.roughnessMap.repeat.set(1, 5);
    const mat = new THREE.MeshStandardMaterial({
      map: waterTex, normalMap: waterMaps.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: waterMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
      envMap: envCubeTex, envMapIntensity: 0.7,
      transparent: true, opacity: 0.93, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    waterMesh = mesh;
  }
  // 河岸卵石带（两岸各一条 3 列缓坡岸带，内缘贴水面、外缘贴地形，避免覆盖水面）
  {
    const pos = [], uv = [], colors = [], idx = [];
    const cWet = new THREE.Color('#6c6a60');
    const cA = new THREE.Color('#a9a394');
    const cB = new THREE.Color('#7d7c72');
    const cMoss = new THREE.Color('#7d825d');
    const c = new THREE.Color();
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      for (let i = 0; i <= n; i++) {
        const s = samples[i];
        const offs = [s.hw + 0.02, s.hw + 0.7, s.hw + 1.9];
        for (let k = 0; k < 3; k++) {
          const off = offs[k];
          const x = s.p.x + s.nx * side * off;
          const z = s.p.z + s.nz * side * off;
          let y;
          if (k === 0) y = WATER_Y - 0.035;
          else if (k === 1) y = Math.max(terrainHeight(x, z), WATER_Y - 0.02) + 0.015;
          else y = terrainHeight(x, z) + 0.03;
          pos.push(x, y, z);
          uv.push(k * 0.5, s.t * 22 + (side > 0 ? 0 : 0.4));
          if (k === 0) {
            c.copy(cWet).lerp(cA, hash2(i * 1.3 + side * 4, 0.4) * 0.18).multiplyScalar(0.88);
          } else {
            c.copy(cA).lerp(cB, hash2(i * 1.7 + side * 2, k * 3.1));
            if (k === 2 && hash2(i * 2.3 + side * 5, 7.1) > 0.78) c.lerp(cMoss, 0.38);
          }
          colors.push(c.r, c.g, c.b);
        }
        if (i < n) {
          const a = base + i * 3, b = a + 3;
          idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1.0, metalness: 0,
      normalMap: pebbleMaps.normalMap, normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: pebbleMaps.roughnessMap,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    bankMesh = mesh;
  }
  // 岸边石块
  {
    const rnd = mulberry32(303);
    const count = 260;
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true,
      normalMap: pebbleMaps.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
    });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const cols = [new THREE.Color('#8b887e'), new THREE.Color('#77766e'), new THREE.Color('#a09a8b'), new THREE.Color('#63645f')];
    const cWet = new THREE.Color('#5d625c');
    const cMoss = new THREE.Color('#727a55');
    const tmpC = new THREE.Color();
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
      const ground = terrainHeight(x, z);
      dummy.position.set(x, Math.max(ground, WATER_Y - 0.12) + s * 0.24, z);
      dummy.scale.set(s * (0.8 + rnd() * 0.8), s * (0.55 + rnd() * 0.4), s * (0.8 + rnd() * 0.8));
      dummy.rotation.set(rnd() * 0.6, rnd() * 6.28, rnd() * 0.6);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      tmpC.copy(cols[Math.floor(rnd() * cols.length)]);
      if (ground < WATER_Y + 0.08) tmpC.lerp(cWet, 0.45).multiplyScalar(0.88);
      else if (rnd() > 0.84) tmpC.lerp(cMoss, 0.3);
      inst.setColorAt(i, tmpC);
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
// 多球簇低模灌木：5 个二十面体叶团合并，比单球轮廓更蓬松，带底部压暗顶点色
function makeBushGeometry() {
  const lobes = [
    [0, 0, 0, 0.86],
    [0.55, -0.08, 0.28, 0.50],
    [-0.50, -0.10, -0.30, 0.48],
    [0.00, 0.50, -0.02, 0.54],
  ];
  const geos = lobes.map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i) + y;
      const t = clamp((py + 0.9) / 1.95, 0, 1);
      const k = 0.70 + 0.38 * t;
      col[i * 3] = k; col[i * 3 + 1] = k; col[i * 3 + 2] = k * 0.94;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.translate(x, y, z);
    return g;
  });
  const merged = mergeGeometries(geos, false);
  merged.computeVertexNormals();
  return merged;
}
const geoBush = makeBushGeometry();

function buildBushes() {
  const rnd = mulberry32(404);
  const count = 400;
  const riverCount = 315;
  const geo = geoBush;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true, vertexColors: true });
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

// 双层针叶松：上下两层六棱开底圆锥合并，保持原三角面预算，轮廓更有层次
function makePineGeometry() {
  const pos = [], col = [];
  const push = (x, y, z, k) => {
    pos.push(x, y, z);
    col.push(k, k, k * 0.95);
  };
  const tier = (rBase, yBase, yApex) => {
    const aBase = clamp((yBase + 0.5) / 1.0, 0, 1);
    const kBase = 0.68 + 0.36 * aBase;
    const kApex = Math.min(1.08, kBase + 0.22);
    for (let i = 0; i < 6; i++) {
      const a1 = (i / 6) * TAU, a2 = ((i + 1) / 6) * TAU;
      push(Math.cos(a1) * rBase, yBase, Math.sin(a1) * rBase, kBase);
      push(0, yApex, 0, kApex);
      push(Math.cos(a2) * rBase, yBase, Math.sin(a2) * rBase, kBase);
    }
  };
  tier(0.95, -0.5, 0.12);
  tier(0.62, -0.06, 0.5);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
const geoPine = makePineGeometry();

function buildPines() {
  const rnd = mulberry32(505);
  const target = 1250;
  const geo = geoPine;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, flatShading: true, vertexColors: true });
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
  // 保持规范约定的 823 / 427 实例分布（下切河道后仍精确对齐）
  if (farList.length > 823) farList.length = 823;
  while (hillList.length < 427 && guard < 80000) {
    guard++;
    const side = rnd() > 0.5 ? 1 : -1;
    const x = side * (68 + rnd() * 160);
    const z = -120 + rnd() * 185;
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
    hillList.push({ matrix: dummy.matrix.clone(), color });
  }
  if (hillList.length > 427) hillList.length = 427;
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


// 四叶交叉草簇：8 三角面（低于原 9 面 / 簇），叶片带向外弯曲与根深梢浅顶点色
function makeGrassGeometry() {
  const pos = [], col = [], idx = [];
  const cBase = new THREE.Color('#6f8f3f');
  const cTip = new THREE.Color('#d6e7a4');
  const angles = [0, Math.PI / 4, Math.PI / 2, Math.PI * 3 / 4];
  const w0 = 0.052, w1 = 0.010, h = 0.62, bend = 0.17;
  angles.forEach((a, b) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const ox = -sa, oz = ca;
    const base = pos.length / 3;
    const verts = [
      [-ca * (w0 / 2), 0, -sa * (w0 / 2)],
      [ca * (w0 / 2), 0, sa * (w0 / 2)],
      [-ca * (w1 / 2) + ox * bend, h, -sa * (w1 / 2) + oz * bend],
      [ca * (w1 / 2) + ox * bend, h, sa * (w1 / 2) + oz * bend],
    ];
    verts.forEach((v, vi) => {
      pos.push(v[0], v[1], v[2]);
      const c = vi < 2 ? cBase : cTip;
      col.push(c.r, c.g, c.b);
    });
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const geoGrass = makeGrassGeometry();

function buildGrass() {
  const rnd = mulberry32(606);
  const count = 14000;
  const geo = geoGrass;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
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

// 野花：细茎 + 两片叶 + 五瓣花冠，11 三角面 / 株（低于原 20 面），花瓣随实例色变化
function makeFlowerGeometry() {
  const pos = [], col = [], idx = [];
  const cStem = new THREE.Color('#4f7c36');
  const cLeaf = new THREE.Color('#5f8d3e');
  const cPetal = new THREE.Color('#ffffff');
  const push = (x, y, z, c) => {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  const stemH = 0.34;
  // 两片交叉细茎（4 三角面）
  for (const a of [0, Math.PI / 2]) {
    const ca = Math.cos(a) * 0.018, sa = Math.sin(a) * 0.018;
    const b = pos.length / 3;
    push(-ca, 0, -sa, cStem); push(ca, 0, sa, cStem);
    push(ca, stemH, sa, cStem); push(-ca, stemH, -sa, cStem);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  // 两片基生叶（2 三角面）
  const leafA = push(0.01, 0.05, 0, cLeaf);
  const leafB = push(0.22, 0.16, 0.06, cLeaf);
  const leafC = push(0.02, 0.18, -0.03, cLeaf);
  idx.push(leafA, leafB, leafC);
  const leafD = push(-0.01, 0.07, 0.01, cLeaf);
  const leafE = push(-0.20, 0.2, -0.07, cLeaf);
  const leafF = push(-0.02, 0.19, 0.04, cLeaf);
  idx.push(leafD, leafE, leafF);
  // 五瓣花冠（5 三角面，略呈杯状）
  const fy = stemH + 0.015;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    const a1 = a - 0.34, a2 = a + 0.34;
    const c = push(0, fy - 0.015, 0, cPetal);
    const p1 = push(Math.cos(a1) * 0.108, fy + 0.045, Math.sin(a1) * 0.108, cPetal);
    const p2 = push(Math.cos(a2) * 0.108, fy + 0.045, Math.sin(a2) * 0.108, cPetal);
    idx.push(c, p1, p2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const geoFlower = makeFlowerGeometry();

function buildFlowers() {
  const rnd = mulberry32(707);
  const count = 1400;
  const geo = geoFlower;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.8, metalness: 0, vertexColors: true,
    side: THREE.DoubleSide, emissive: 0x333322, emissiveIntensity: 0.16,
  });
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
    // 保留原随机高度抽样以维持实例分布序列；茎从地面起生，避免野花整株悬空
    rnd();
    dummy.position.set(x, terrainHeight(x, z) - 0.02, z);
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
const matWood = new THREE.MeshStandardMaterial({
  map: woodTex, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
  roughnessMap: woodMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matWoodDark = new THREE.MeshStandardMaterial({
  map: woodTex, color: 0x9c836a, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
  roughnessMap: woodMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matWoodEnd = new THREE.MeshStandardMaterial({
  map: woodTex, color: 0xe0bc90, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(1.0, 1.0),
  roughnessMap: woodMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matStone = new THREE.MeshStandardMaterial({
  map: stoneTex, normalMap: stoneMaps.normalMap, normalScale: new THREE.Vector2(1.1, 1.1),
  roughnessMap: stoneMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matShingle = new THREE.MeshStandardMaterial({
  map: shingleTex, normalMap: shingleMaps.normalMap, normalScale: new THREE.Vector2(1.0, 1.0),
  roughnessMap: shingleMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matMoss = new THREE.MeshStandardMaterial({
  map: mossTex, normalMap: mossMaps.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
  roughnessMap: mossMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
});
const matFrame = new THREE.MeshStandardMaterial({
  color: 0xb58f5f, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.55, 0.55),
  roughnessMap: woodMaps.roughnessMap, roughness: 0.95, metalness: 0.0,
});
const matGlass = new THREE.MeshStandardMaterial({
  color: 0x1d2833, roughness: 0.12, metalness: 0.18,
  envMap: envCubeTex, envMapIntensity: 1.35,
});
const matBrass = new THREE.MeshStandardMaterial({
  color: 0xd8b25a, roughness: 0.32, metalness: 0.88,
  envMap: envCubeTex, envMapIntensity: 1.25,
});

const geoWindowFrame = new THREE.BoxGeometry(1.25, 1.35, 0.14);
const geoWindowGlass = new THREE.BoxGeometry(0.99, 1.09, 0.05);
const geoWindowBarV = new THREE.BoxGeometry(0.065, 1.09, 0.05);
const geoWindowBarH = new THREE.BoxGeometry(0.99, 0.065, 0.05);
const geoSill = new THREE.BoxGeometry(1.42, 0.1, 0.22);
const geoLogEnd = new THREE.BoxGeometry(0.5, 0.25, 0.25);

function makeWindow() {
  const g = new THREE.Group();
  const fw = 1.25, fh = 1.35, fd = 0.17;
  // 四边窗框（实体边框，中间留洞，玻璃内凹）
  const top = new THREE.Mesh(new THREE.BoxGeometry(fw, 0.13, fd), matFrame);
  top.position.set(0, fh / 2 - 0.065, 0);
  const bottom = new THREE.Mesh(new THREE.BoxGeometry(fw, 0.13, fd), matFrame);
  bottom.position.set(0, -fh / 2 + 0.065, 0);
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.13, fh - 0.26, fd), matFrame);
  left.position.set(-fw / 2 + 0.065, 0, 0);
  const right = left.clone(); right.position.x = fw / 2 - 0.065;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.1, 0.045), matGlass);
  glass.position.z = 0.012;
  const vbar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.1, 0.045), matFrame);
  vbar.position.z = 0.062;
  const hbar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.055, 0.045), matFrame);
  hbar.position.z = 0.062;
  // 倒角窗台 + 滴水边
  const sill = new THREE.Mesh(bevelBoxGeometry(1.44, 0.11, 0.27, 0.025), matFrame);
  sill.position.set(0, -fh / 2 - 0.015, 0.03);
  const drip = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.035, 0.045), matFrame);
  drip.position.set(0, -fh / 2 - 0.08, 0.125);
  g.add(top, bottom, left, right, glass, vbar, hbar, sill, drip);

  // 两侧木百叶窗板（关闭状态贴在墙外，增加层次）
  for (const sx of [-1, 1]) {
    const shutter = new THREE.Mesh(bevelBoxGeometry(0.29, 1.2, 0.055, 0.022), matWoodDark);
    shutter.position.set(sx * (fw / 2 + 0.17), 0, 0.035);
    g.add(shutter);
    for (const sy of [-1, 1]) {
      const batten = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.028), matWood);
      batten.position.set(sx * (fw / 2 + 0.17), sy * 0.36, 0.073);
      g.add(batten);
    }
    // 小黄铜合页
    for (const sy of [-1, 1]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.07, 0.022), matBrass);
      hinge.position.set(sx * (fw / 2 + 0.04), sy * 0.36, 0.082);
      g.add(hinge);
    }
  }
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

  // 石砌地基（向下延伸埋入地面，顶面保持 0.9 m 不变）
  const plinthDepth = 1.16;
  const plinth = new THREE.Mesh(bevelBoxGeometry(w + 0.4, plinthDepth, d + 0.4, 0.06), matStone);
  plinth.position.y = plinthH - plinthDepth / 2;
  plinth.castShadow = true; plinth.receiveShadow = true;
  g.add(plinth);

  // 基座外露的压边石块（打破平整箱体感，全部并入 matStone）
  {
    const stoneGeo = new THREE.IcosahedronGeometry(1, 0);
    const addBaseStone = (x, y, z, sx, sy, sz, ry) => {
      const m = new THREE.Mesh(stoneGeo, matStone);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.rotation.set((rnd() - 0.5) * 0.25, ry, (rnd() - 0.5) * 0.2);
      m.castShadow = true; m.receiveShadow = true;
      g.add(m);
    };
    // 正面（避开门与台阶）
    for (const x of [-w * 0.38, -w * 0.2, w * 0.2, w * 0.38]) {
      addBaseStone(x + (rnd() - 0.5) * 0.12, 0.36 + rnd() * 0.28, d / 2 + 0.19, 0.25 + rnd() * 0.12, 0.18 + rnd() * 0.1, 0.14, rnd() * 3);
    }
    // 背面
    for (const x of [-w * 0.3, 0, w * 0.3]) {
      addBaseStone(x + (rnd() - 0.5) * 0.15, 0.34 + rnd() * 0.25, -(d / 2 + 0.19), 0.26 + rnd() * 0.12, 0.18 + rnd() * 0.1, 0.14, rnd() * 3);
    }
    // 左右两侧
    for (const sx of [-1, 1]) {
      for (const z of [-d * 0.3, 0, d * 0.3]) {
        addBaseStone(sx * (w / 2 + 0.19), 0.34 + rnd() * 0.26, z + (rnd() - 0.5) * 0.15, 0.14, 0.18 + rnd() * 0.1, 0.25 + rnd() * 0.12, rnd() * 3);
      }
    }
  }

  // 四面原木墙
  const wallY = plinthH + wallH / 2;
  const wallF = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, 0.28), matWood);
  wallF.position.set(0, wallY, d / 2 - 0.14);
  const wallB = wallF.clone(); wallB.position.z = -d / 2 + 0.14;
  const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.28, wallH, d), matWood);
  wallL.position.set(-w / 2 + 0.14, wallY, 0);
  const wallR = wallL.clone(); wallR.position.x = w / 2 - 0.14;
  for (const m of [wallF, wallB, wallL, wallR]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }

  // 外墙横向圆木叠砌层次（增强轮廓与光影，与原木墙贴图对应）
  {
    const logR = 0.115;
    const logGeoFB = new THREE.CylinderGeometry(logR, logR, w + 0.16, 6);
    logGeoFB.rotateZ(Math.PI / 2);
    const logGeoSide = new THREE.CylinderGeometry(logR, logR, d + 0.16, 6);
    logGeoSide.rotateX(Math.PI / 2);
    for (let r = 0; r < 5; r++) {
      const yF = plinthH + 0.34 + r * 0.60;
      for (const sz of [-1, 1]) {
        const log = new THREE.Mesh(logGeoFB, matWood);
        log.position.set(0, yF, sz * (d / 2 - 0.015));
        log.scale.z = 0.55;
        log.castShadow = true; log.receiveShadow = true;
        g.add(log);
      }
      const yS = plinthH + 0.64 + r * 0.60;
      if (yS < plinthH + wallH + 0.06) {
        for (const sx of [-1, 1]) {
          const log = new THREE.Mesh(logGeoSide, matWood);
          log.position.set(sx * (w / 2 - 0.015), yS, 0);
          log.scale.x = 0.55;
          log.castShadow = true; log.receiveShadow = true;
          g.add(log);
        }
      }
    }
    // 墙顶压梁（檐下压边）
    for (const sz of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.15, 0.17), matWoodDark);
      plate.position.set(0, plinthH + wallH - 0.01, sz * (d / 2 + 0.015));
      plate.castShadow = true; plate.receiveShadow = true;
      g.add(plate);
    }
  }

  // 山墙三角
  g.add(makeGable(w, d, w / 2 - 0.14, plinthH + wallH, roofH));
  g.add(makeGable(w, d, -(w / 2 - 0.14), plinthH + wallH, roofH));

  // 双坡屋顶
  const angle = Math.atan2(roofH, d / 2 + overhang);
  const slopeLen = Math.hypot(roofH, d / 2 + overhang);
  const ridgeY = plinthH + wallH + roofH;
  const roofSpan = d / 2 + overhang;
  for (const side of [1, -1]) {
    const slab = new THREE.Mesh(bevelBoxGeometry(w + overhang * 2, 0.22, slopeLen + 0.1, 0.035), matShingle);
    slab.position.set(0, ridgeY - roofH / 2 + 0.03, side * roofSpan / 2);
    slab.rotation.x = side * angle;
    slab.castShadow = true; slab.receiveShadow = true;
    g.add(slab);
    if (moss) {
      const overlay = new THREE.Mesh(bevelBoxGeometry(w + overhang * 2 - 0.55, 0.1, slopeLen - 0.42, 0.03), matMoss);
      overlay.position.copy(slab.position).add(new THREE.Vector3(0, Math.cos(angle) * 0.16, side * Math.sin(angle) * 0.16));
      overlay.rotation.x = slab.rotation.x;
      overlay.castShadow = true; overlay.receiveShadow = true;
      g.add(overlay);
    } else {
      // 木瓦屋面搭接线（增加边缘厚度与层次）
      for (const u of [0.42, 0.74]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(w + overhang * 2 - 0.35, 0.035, 0.14), matShingle);
        strip.position.set(0, slab.position.y + Math.cos(angle) * 0.135 - Math.sin(angle) * side * u * (slopeLen / 2),
          side * (roofSpan / 2 + Math.cos(angle) * u * (slopeLen / 2) * 0.5));
        strip.rotation.x = side * angle;
        strip.castShadow = false; strip.receiveShadow = true;
        g.add(strip);
      }
    }
    // 檐口封檐板（边缘厚度）
    const fascia = new THREE.Mesh(bevelBoxGeometry(w + overhang * 2 + 0.1, 0.2, 0.11, 0.025), matWoodDark);
    fascia.position.set(0, plinthH + wallH - 0.02, side * (roofSpan + 0.015));
    fascia.castShadow = true; fascia.receiveShadow = true;
    g.add(fascia);
    // 檐下椽尾
    for (const x of [-w / 2 + 0.75, -w * 0.18, w * 0.18, w / 2 - 0.75]) {
      const rz = side * (roofSpan - 0.42 * Math.cos(angle));
      const rafter = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.72), matWoodEnd);
      rafter.position.set(x, ridgeY - Math.abs(rz) * Math.tan(angle) - 0.22, rz);
      rafter.rotation.x = side * angle;
      rafter.castShadow = true; rafter.receiveShadow = true;
      g.add(rafter);
    }
    // 山墙侧博风板（屋顶边缘厚度）
    for (const sx of [-1, 1]) {
      const barge = new THREE.Mesh(bevelBoxGeometry(0.13, 0.24, slopeLen + 0.12, 0.03), matWoodDark);
      barge.position.set(sx * (w / 2 + overhang - 0.015), slab.position.y, slab.position.z);
      barge.rotation.x = side * angle;
      barge.castShadow = true; barge.receiveShadow = true;
      g.add(barge);
    }
  }
  // 屋脊压顶（倒角 + 两端封头）
  const ridge = new THREE.Mesh(bevelBoxGeometry(w + overhang * 2 + 0.22, 0.23, 0.34, 0.05), matWoodDark);
  ridge.position.set(0, ridgeY + 0.11, 0);
  ridge.castShadow = true; ridge.receiveShadow = true;
  g.add(ridge);
  for (const sx of [-1, 1]) {
    const cap = new THREE.Mesh(bevelBoxGeometry(0.16, 0.29, 0.4, 0.035), matWoodDark);
    cap.position.set(sx * (w / 2 + overhang + 0.11), ridgeY + 0.11, 0);
    cap.castShadow = true; cap.receiveShadow = true;
    g.add(cap);
  }
  // 山墙通风百叶（左右山墙各一处）
  {
    const ventY = plinthH + wallH + roofH * 0.42;
    for (const sx of [-1, 1]) {
      const gx = sx * (w / 2 - 0.14 + 0.035);
      const backing = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, 0.56), matGlass);
      backing.position.set(gx, ventY, 0);
      g.add(backing);
      for (let k = -1; k <= 1; k++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.64), matFrame);
        slat.position.set(gx + sx * 0.018, ventY + k * 0.1, 0);
        slat.castShadow = false; slat.receiveShadow = true;
        g.add(slat);
      }
    }
  }

  // 石烟囱（压顶石 + 屋面交接石套 + 烟道口）
  if (!opt.noChimney) {
    const chH = roofH + 2.0;
    const chX = (rnd() > 0.5 ? 1 : -1) * w * (0.18 + rnd() * 0.1);
    const chZ = (rnd() - 0.5) * 1.3;
    const chim = new THREE.Mesh(bevelBoxGeometry(0.95, chH, 0.95, 0.04), matStone);
    chim.position.set(chX, ridgeY - 1.0 + chH / 2, chZ);
    chim.castShadow = true; chim.receiveShadow = true;
    g.add(chim);
    const roofAtZ = ridgeY - Math.abs(chZ) * (roofH / roofSpan);
    const collar = new THREE.Mesh(bevelBoxGeometry(1.2, 0.26, 1.2, 0.045), matStone);
    collar.position.set(chX, roofAtZ + 0.03, chZ);
    collar.castShadow = true; collar.receiveShadow = true;
    g.add(collar);
    const chTop = ridgeY - 1.0 + chH;
    const cap = new THREE.Mesh(bevelBoxGeometry(1.34, 0.18, 1.34, 0.05), matStone);
    cap.position.set(chX, chTop + 0.09, chZ);
    cap.castShadow = true; cap.receiveShadow = true;
    g.add(cap);
    const crown = new THREE.Mesh(bevelBoxGeometry(1.12, 0.12, 1.12, 0.03), matStone);
    crown.position.set(chX, chTop + 0.23, chZ);
    crown.castShadow = true;
    g.add(crown);
    const flue = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.46), matGlass);
    flue.position.set(chX, chTop + 0.30, chZ);
    g.add(flue);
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
  // 门（门框、竖向门板、横档、斜撑、黄铜合页与门环）
  {
    const jambGeo = new THREE.BoxGeometry(0.14, 2.22, 0.18);
    const jambL = new THREE.Mesh(jambGeo, matFrame);
    jambL.position.set(-0.58, plinthH + 1.08, faceZ);
    const jambR = jambL.clone(); jambR.position.x = 0.58;
    const lintel = new THREE.Mesh(bevelBoxGeometry(1.36, 0.17, 0.22, 0.03), matFrame);
    lintel.position.set(0, plinthH + 2.13, faceZ);
    const threshold = new THREE.Mesh(bevelBoxGeometry(1.3, 0.09, 0.22, 0.02), matStone);
    threshold.position.set(0, plinthH + 0.02, faceZ + 0.02);
    g.add(jambL, jambR, lintel, threshold);
    for (const m of [jambL, jambR, lintel, threshold]) { m.castShadow = true; m.receiveShadow = true; }

    // 四块竖向门板（留有细缝）
    for (let i = 0; i < 4; i++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(0.252, 2.0, 0.07), matWoodDark);
      plank.position.set(-0.378 + i * 0.252, plinthH + 1.0, faceZ + 0.04);
      plank.castShadow = true; plank.receiveShadow = true;
      g.add(plank);
    }
    // 横档 + 斜撑
    for (const yy of [plinthH + 0.48, plinthH + 1.52]) {
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.035), matWood);
      ledge.position.set(0, yy, faceZ + 0.085);
      ledge.castShadow = true; ledge.receiveShadow = true;
      g.add(ledge);
    }
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.085, 1.18, 0.032), matWood);
    brace.position.set(0.02, plinthH + 1.0, faceZ + 0.085);
    brace.rotation.z = 0.62;
    brace.castShadow = true; brace.receiveShadow = true;
    g.add(brace);
    // 合页
    for (const yy of [plinthH + 0.48, plinthH + 1.52]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.022), matBrass);
      hinge.position.set(-0.43, yy, faceZ + 0.1);
      g.add(hinge);
    }
    // 门环：底座 + 圆环
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.022, 8), matBrass);
    plate.rotation.x = Math.PI / 2;
    plate.position.set(0.36, plinthH + 1.0, faceZ + 0.095);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.015, 4, 8), matBrass);
    ring.position.set(0.36, plinthH + 0.955, faceZ + 0.112);
    g.add(plate, ring);
  }
  // 门前三级石阶（与门底/地基顶面齐平，解决原单级台阶与门槛脱节）
  {
    // 三级踏步顶面 .22 / .52 / .86，底部向下加深形成裙边，适应台地微起伏不悬空
    const stepDefs = [
      { w: 1.9, h: 0.44, d: 0.5, y: 0.0, z: d / 2 + 1.05 },
      { w: 1.8, h: 0.44, d: 0.48, y: 0.30, z: d / 2 + 0.8 },
      { w: 1.7, h: 0.44, d: 0.52, y: 0.64, z: d / 2 + 0.44 },
    ];
    for (const st of stepDefs) {
      const step = new THREE.Mesh(bevelBoxGeometry(st.w, st.h, st.d, 0.035), matStone);
      step.position.set(0, st.y, st.z);
      step.castShadow = true; step.receiveShadow = true;
      g.add(step);
    }
  }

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

  // 合并同材质网格：新增细节全部按材质合并，不增加木屋网格数
  mergeGroupByMaterial(g, true, true);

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
          const cap = l === 2;
          // 二十面体原石半径 1：sx/sz 为水平半径、sy 为竖向半径
          const sx = cap ? 0.42 + rnd() * 0.22 : 0.32 + rnd() * 0.20;
          const sy = cap ? 0.13 + rnd() * 0.06 : 0.17 + rnd() * 0.08;
          const sz = cap ? 0.32 + rnd() * 0.16 : 0.25 + rnd() * 0.15;
          stones.push({
            x: px, y: baseH + 0.04 + l * 0.32 + (rnd() - 0.5) * 0.04, z: pz,
            sx, sy, sz, l,
            ry: Math.atan2(-tz, tx) + (rnd() - 0.5) * 0.35,
            rx: (rnd() - 0.5) * 0.12, rz: (rnd() - 0.5) * 0.12,
            c: rnd(),
          });
        }
      }
    }
  }
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1.0, metalness: 0, flatShading: true,
    roughnessMap: stoneMaps.roughnessMap,
    normalMap: stoneMaps.normalMap, normalScale: new THREE.Vector2(0.4, 0.4),
  });
  const dummy = new THREE.Object3D();
  const cols = ['#96938a', '#7e7d75', '#a6a194', '#6d6e68', '#b3ad9d', '#8a877d'].map((c) => new THREE.Color(c));
  const cMoss = new THREE.Color('#6f7a52');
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
      if (s.l === 0 && rnd() > 0.5) tmp.lerp(cMoss, 0.16);
      else if (s.l === 2) tmp.multiplyScalar(1.06);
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

function buildFence(points, spacing = 3.2, height = 1.45, seed = 909) {
  const g = new THREE.Group();
  const rnd = mulberry32(seed);
  const matPost = new THREE.MeshStandardMaterial({
    map: woodTex, color: 0x8b6a48, roughness: 1.0, metalness: 0,
    normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: woodMaps.roughnessMap,
  });
  const matRail = new THREE.MeshStandardMaterial({
    map: woodTex, color: 0xa27c54, roughness: 1.0, metalness: 0,
    normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: woodMaps.roughnessMap,
  });
  // 立柱加粗下段并加深埋入，顶部加四棱削角柱帽
  const embed = 0.26;
  const postGeo = new THREE.CylinderGeometry(0.078, 0.108, height, 7);
  const capGeo = new THREE.ConeGeometry(0.098, 0.09, 4);
  const pegGeo = new THREE.BoxGeometry(0.04, 0.04, 0.19);
  const railGeo = bevelBoxGeometry(1, 0.10, 0.07, 0.02);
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
    post.position.set(p.x, y + height / 2 - embed, p.z);
    post.rotation.y = rnd() * 0.5;
    post.castShadow = true;
    g.add(post);
    const cap = new THREE.Mesh(capGeo, matPost);
    cap.position.set(p.x, y + height - embed + 0.04, p.z);
    cap.rotation.y = Math.PI / 4 + rnd() * 0.35;
    cap.castShadow = true;
    g.add(cap);
  });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ya = terrainHeight(a.x, a.z), yb = terrainHeight(b.x, b.z);
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx);
    for (const hOff of [0.55, 1.05]) {
      const rail = new THREE.Mesh(railGeo, matRail);
      rail.scale.x = len + 0.18;
      rail.position.set((a.x + b.x) / 2, (ya + yb) / 2 + hOff, (a.z + b.z) / 2);
      rail.rotation.y = ry;
      rail.rotation.z = Math.atan2(yb - ya, len);
      rail.castShadow = true;
      g.add(rail);
    }
  }
  // 每根立柱两道横杆处的木销端头（穿过柱身）
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const ry = Math.atan2(-(b.z - a.z), b.x - a.x);
    for (const hOff of [0.55, 1.05]) {
      const peg = new THREE.Mesh(pegGeo, matPost);
      peg.position.set(p.x, terrainHeight(p.x, p.z) + hOff, p.z);
      peg.rotation.y = ry;
      g.add(peg);
    }
  }
  mergeGroupByMaterial(g, true, true);
  return g;
}

const FENCE_DEFS = [
  { name: '左侧木栅栏', desc: '草甸左侧的双横杆木栅栏，位于前景石墙后方。', points: [[-64, 33.6], [-48, 34.8], [-31, 37.2]], spacing: 3.2, height: 1.45 },
  { name: '村后木栅栏', desc: '村落与牧场之间的木栅栏。', points: [[24, -9], [36, -10.2], [48, -8.8]], spacing: 3.2, height: 1.45 },
];

function buildFences() {
  return FENCE_DEFS.map((def, i) => buildFence(def.points, def.spacing, def.height, 909 + i));
}

/* ============================================================
 *  牦牛群
 * ============================================================ */
furMaps.normalMap.repeat.set(2.4, 2.4);
furMaps.roughnessMap.repeat.set(2.4, 2.4);
const yakFurMat = new THREE.MeshStandardMaterial({
  color: 0x1d1714, roughness: 1.0, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(0.95, 0.95),
  roughnessMap: furMaps.roughnessMap,
});
const yakFurMat2 = new THREE.MeshStandardMaterial({
  color: 0x2a211b, roughness: 1.0, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
  roughnessMap: furMaps.roughnessMap,
});
const yakMuzzleMat = new THREE.MeshStandardMaterial({
  color: 0x3b3029, roughness: 0.68, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(0.45, 0.45),
});
const yakHornMat = new THREE.MeshStandardMaterial({ color: 0xd9cfba, roughness: 0.55, metalness: 0.04 });
const yakEyeMat = new THREE.MeshStandardMaterial({
  color: 0x060606, roughness: 0.12, metalness: 0.1,
  envMap: envCubeTex, envMapIntensity: 1.2,
});
const yakHoofMat = new THREE.MeshStandardMaterial({ color: 0x15110f, roughness: 0.82, metalness: 0 });

const geoYakBody = new THREE.SphereGeometry(1, 16, 12);
const geoYakHump = new THREE.SphereGeometry(1, 12, 10);
const geoYakLeg = new THREE.CylinderGeometry(0.105, 0.14, 0.82, 6);
const geoYakHoof = new THREE.CylinderGeometry(0.115, 0.148, 0.12, 6);
const geoYakHead = new THREE.SphereGeometry(1, 14, 10);
const geoYakMuzzle = new THREE.SphereGeometry(1, 10, 8);
const geoYakHorn = new THREE.CylinderGeometry(0.032, 0.058, 0.38, 6);
const geoYakHornRing = new THREE.TorusGeometry(0.062, 0.02, 4, 8);
const geoYakHornTip = new THREE.ConeGeometry(0.026, 0.09, 5);
const geoYakEar = new THREE.SphereGeometry(1, 6, 5);
const geoYakStrand = new THREE.ConeGeometry(0.17, 0.72, 5);
const geoYakTail = new THREE.CylinderGeometry(0.045, 0.06, 0.82, 5);
const geoYakTailTuft = new THREE.SphereGeometry(1, 6, 5);
const geoYakEye = new THREE.SphereGeometry(0.04, 6, 5);
const geoYakNostril = new THREE.SphereGeometry(0.035, 6, 4);

function createYak(grazing, seed, x, z, ry, s) {
  const rnd = mulberry32(seed * 104729 + 3);
  const g = new THREE.Group();
  const rootY = terrainHeight(x, z) - 0.03;
  const body = new THREE.Group();
  g.add(body);

  const addMesh = (parent, geo, mat, pos, scale, rot) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    if (scale) m.scale.set(scale[0], scale[1], scale[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  // 身体
  addMesh(body, geoYakBody, yakFurMat, [0, 1.18, 0], [0.82, 0.78, 1.25]);
  // 肩峰
  addMesh(body, geoYakHump, yakFurMat, [0, 1.72, 0.5], [0.62, 0.43, 0.68]);
  // 四肢：按每只蹄下地形高度独立落地，避免坡地悬空 / 陷地
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * 0.46, lz = sz * 0.72;
      const wx = x + (lx * s) * Math.cos(ry) + (lz * s) * Math.sin(ry);
      const wz = z - (lx * s) * Math.sin(ry) + (lz * s) * Math.cos(ry);
      const groundLocal = (terrainHeight(wx, wz) - rootY) / s;
      const leg = new THREE.Mesh(geoYakLeg, yakFurMat2);
      leg.position.set(lx, groundLocal + 0.42, lz);
      leg.rotation.z = sx * 0.04;
      leg.castShadow = true;
      const hoof = new THREE.Mesh(geoYakHoof, yakHoofMat);
      hoof.position.set(0, -0.37, 0);
      hoof.castShadow = true;
      leg.add(hoof);
      body.add(leg);
    }
  }
  // 腹部 / 肩部 / 臀部 / 胸前蓬松长毛（InstancedMesh）
  {
    const count = 24;
    const inst = new THREE.InstancedMesh(geoYakStrand, yakFurMat, count);
    const dummy = new THREE.Object3D();
    let k = 0;
    for (let i = 0; i < 7; i++) {
      const zz = -1.05 + i * 0.35;
      for (const sx of [-1, 1]) {
        dummy.position.set(sx * 0.66, 0.64, zz);
        dummy.rotation.set((rnd() - 0.5) * 0.25, 0, sx * 0.22);
        const sy = 0.75 + rnd() * 0.5;
        dummy.scale.set(1 + rnd() * 0.3, sy, 1 + rnd() * 0.3);
        dummy.updateMatrix();
        inst.setMatrixAt(k++, dummy.matrix);
      }
    }
    // 前胸两缕
    dummy.position.set(0.3, 0.62, 1.08); dummy.rotation.set(-0.25, 0, 0.2); dummy.scale.set(1.2, 1.15, 1.2); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.3, 0.62, 1.08); dummy.rotation.set(-0.25, 0, -0.2); dummy.scale.set(1.2, 1.15, 1.2); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    // 肩峰两侧 4 缕
    dummy.position.set(0.56, 1.4, 0.58); dummy.rotation.set(0.1, 0, 0.42); dummy.scale.set(1.05, 0.9, 1.05); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.56, 1.4, 0.58); dummy.rotation.set(0.1, 0, -0.42); dummy.scale.set(1.05, 0.9, 1.05); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(0.5, 1.44, 0.32); dummy.rotation.set(-0.06, 0, 0.36); dummy.scale.set(0.95, 0.85, 0.95); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.5, 1.44, 0.32); dummy.rotation.set(-0.06, 0, -0.36); dummy.scale.set(0.95, 0.85, 0.95); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    // 臀部 / 后腿上方 2 缕
    dummy.position.set(0.5, 1.34, -0.82); dummy.rotation.set(0.16, 0, 0.38); dummy.scale.set(1.0, 0.92, 1.0); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.5, 1.34, -0.82); dummy.rotation.set(0.16, 0, -0.38); dummy.scale.set(1.0, 0.92, 1.0); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    // 背部鬃毛 2 缕
    dummy.position.set(0.18, 1.86, 0.16); dummy.rotation.set(0.5, 0, 0.28); dummy.scale.set(0.92, 0.72, 0.92); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    dummy.position.set(-0.18, 1.86, 0.16); dummy.rotation.set(0.5, 0, -0.28); dummy.scale.set(0.92, 0.72, 0.92); dummy.updateMatrix(); inst.setMatrixAt(k++, dummy.matrix);
    inst.castShadow = true;
    body.add(inst);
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
  mergeGroupByMaterial(tail, true, true);
  g.add(tail);

  // 头颈组（可做低头吃草动画）
  const head = new THREE.Group();
  // 低头时抬高旋转轴并减小前倾角，避免口鼻穿入地面
  const pivotY = grazing ? 1.28 : 1.56;
  head.position.set(0, pivotY, 1.02);
  const baseRotX = grazing ? 0.82 : 0.16;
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

  // 鼻孔 + 下颌胡须
  for (const sx of [-1, 1]) {
    const nostril = new THREE.Mesh(geoYakNostril, yakEyeMat);
    nostril.position.set(sx * 0.085, -0.025, 1.325);
    nostril.scale.set(1.0, 0.7, 0.6);
    head.add(nostril);
    const chin = new THREE.Mesh(geoYakStrand, yakFurMat);
    chin.position.set(sx * 0.1, -0.22, 0.98);
    chin.rotation.set(Math.PI - 0.2, 0, sx * 0.16);
    chin.scale.set(0.32, 0.36, 0.32);
    head.add(chin);
  }

  // 牛角（双段 + 环纹 + 角尖）、耳、眼、眉脊
  for (const sx of [-1, 1]) {
    const h1 = new THREE.Mesh(geoYakHorn, yakHornMat);
    h1.position.set(sx * 0.33, 0.33, 0.55);
    h1.rotation.z = -sx * 1.08;
    h1.castShadow = true;
    head.add(h1);
    const ring1 = new THREE.Mesh(geoYakHornRing, yakHornMat);
    ring1.position.set(0, -0.14, 0);
    ring1.rotation.x = Math.PI / 2;
    ring1.scale.set(1.05, 1.05, 0.8);
    h1.add(ring1);
    const ring2 = new THREE.Mesh(geoYakHornRing, yakHornMat);
    ring2.position.set(0, 0.0, 0);
    ring2.rotation.x = Math.PI / 2;
    ring2.scale.set(0.86, 0.86, 0.8);
    h1.add(ring2);
    const h2 = new THREE.Mesh(geoYakHorn, yakHornMat);
    h2.position.set(sx * 0.57, 0.47, 0.55);
    h2.rotation.z = sx * 0.35;
    h2.scale.set(0.7, 0.74, 0.7);
    h2.castShadow = true;
    head.add(h2);
    const tip = new THREE.Mesh(geoYakHornTip, yakHornMat);
    tip.position.set(0, 0.18, 0);
    tip.castShadow = true;
    h2.add(tip);
    const ring3 = new THREE.Mesh(geoYakHornRing, yakHornMat);
    ring3.position.set(0, -0.12, 0);
    ring3.rotation.x = Math.PI / 2;
    ring3.scale.set(0.86, 0.86, 0.8);
    h2.add(ring3);
    const ear = new THREE.Mesh(geoYakEar, yakFurMat2);
    ear.position.set(sx * 0.4, 0.19, 0.52);
    ear.scale.set(0.16, 0.09, 0.1);
    ear.rotation.z = sx * 0.4;
    head.add(ear);
    const eye = new THREE.Mesh(geoYakEye, yakEyeMat);
    eye.position.set(sx * 0.27, 0.15, 0.92);
    head.add(eye);
    const brow = new THREE.Mesh(geoYakEar, yakFurMat2);
    brow.position.set(sx * 0.27, 0.205, 0.9);
    brow.scale.set(0.13, 0.05, 0.09);
    brow.rotation.z = -sx * 0.25;
    head.add(brow);
  }
  mergeGroupByMaterial(head, true, true);
  g.add(head);

  // 静态身体合并为按材质分组的网格（保留头 / 尾动画组与毛发实例）
  mergeGroupByMaterial(body, true, true);

  g.position.set(x, rootY, z);
  g.rotation.y = ry;
  g.scale.setScalar(s);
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
    const s = 1.06 + (i % 4) * 0.05 + hash2(i, 3.3) * 0.08;
    const yak = createYak(grazing, i + 1, x, z, ry, s);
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
    sp.userData.phase = index * 1.37;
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
    meta: '溪流 · PBR 流水（法线 / 粗糙度）',
    desc: '沿河谷蜿蜒的溪流水面，在流动流纹贴图上叠加动态法线与粗糙度变化，带天空环境反射，主场景中持续流动。',
    root: river.water,
    source: 'buildRiverParts() › 水面', bg: 'light',
    params: { 河宽: '4.0 – 12.2 m', 水面高度: 'y = -0.24', 贴图: 'waterTex + normal / roughness + env' },
  });
  items.push({
    id: 'river-bank', name: '河岸卵石带', category: '水系',
    meta: '溪流 · 三级缓坡卵石岸带',
    desc: '水面两侧外扩至 1.9 m 的三列缓坡卵石浅滩：内缘贴水面、中段接河床、外缘顺地形，叠加卵石法线与粗糙度。',
    root: river.bank,
    source: 'buildRiverParts() › 岸带', bg: 'light',
    params: { 外扩宽度: '1.9 m（内缘贴水面）', 高度: '内缘 y = -0.275 · 外缘随地形', 贴图: 'pebbleMaps 法线 / 粗糙度' },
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
      params: { 石块数: count, 折线节点: def.points.length, 随机种子: 808, 造型: '二十面体原石 · 压顶石' },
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
    desc: '沿溪流两岸成带分布的灌木丛，由多个二十面体叶团合并成更蓬松的团簇轮廓，底部带压暗顶点色。',
    root: bushes.river,
    source: 'buildBushes() › river', bg: 'light',
    params: { 实例数: bushes.riverCount, 随机种子: 404, 贴地: 'terrainHeight(x,z)' },
  });
  items.push({
    id: 'bushes-meadow', name: '草甸零星灌木', category: '植被',
    meta: `灌木 · 实例 ×${bushes.meadowCount}`,
    desc: '草甸上零星散布的矮灌木，多叶团合并轮廓并贴地生长。',
    root: bushes.meadow,
    source: 'buildBushes() › meadow', bg: 'light',
    params: { 实例数: bushes.meadowCount, 随机种子: 404 },
  });

  const pines = buildPines();
  items.push({
    id: 'pines-far', name: '远山松林', category: '植被',
    meta: `松树 · 实例 ×${pines.far.count}`,
    desc: '雪山脚下森林带里的针叶松树，双层错落六棱锥实例化，轮廓更有层次。',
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
    desc: '整个草甸上的草簇，四叶交叉草叶带弯曲与根深梢浅顶点色，靠近镜头的前景更密集。',
    root: grass,
    source: 'buildGrass()', bg: 'light',
    params: { 实例数: grass.count, 随机种子: 606, 范围: 'x -78..72 / z -48..50' },
  });

  const flowers = buildFlowers();
  items.push({
    id: 'flowers', name: '野花', category: '植被',
    meta: `野花 · 实例 ×${flowers.count}`,
    desc: '散布在草甸与村舍周围的白色、黄色和淡紫色野花，带细茎、基生叶与五瓣花冠，根部贴地。',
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
    waterMaps.normalMap.offset.y = (waterMaps.normalMap.offset.y + dt * 0.06) % 1;
    waterMaps.roughnessMap.offset.y = (waterMaps.roughnessMap.offset.y + dt * 0.04) % 1;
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

