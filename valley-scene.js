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
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  return t;
}
const TWO_PI = Math.PI * 2;
// 在贴图边界重复绘制，保证平铺无缝
function wrappedDraw(ctx, W, H, x, y, pad, fn) {
  for (const ox of [0, -W, W]) {
    for (const oy of [0, -H, H]) {
      if (x + ox + pad < 0 || x + ox - pad > W) continue;
      if (y + oy + pad < 0 || y + oy - pad > H) continue;
      ctx.save(); ctx.translate(x + ox, y + oy); fn(); ctx.restore();
    }
  }
}
function softDab(ctx, x, y, rx, ry, color, alpha = 1, rot = 0) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(rot); ctx.scale(1, ry / rx); ctx.globalAlpha *= alpha;
  const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
  g.addColorStop(0, color); g.addColorStop(0.62, color); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, rx, 0, TWO_PI); ctx.fill();
  ctx.restore();
}
function irregularStonePath(ctx, x, y, w, h, rnd, r = 0.2) {
  const j = Math.min(w, h) * 0.08;
  const p = (v) => (rnd() - 0.5) * 2 * j;
  const rr = Math.min(w, h) * r * 0.55;
  ctx.beginPath();
  ctx.moveTo(x + rr + p(), y + p());
  ctx.quadraticCurveTo(x + w * 0.5, y - rr * 0.35 + p(), x + w - rr + p(), y + p());
  ctx.quadraticCurveTo(x + w + p(), y + p(), x + w + p(), y + rr + p());
  ctx.quadraticCurveTo(x + w + rr * 0.25 + p(), y + h * 0.5, x + w + p(), y + h - rr + p());
  ctx.quadraticCurveTo(x + w + p(), y + h + p(), x + w - rr + p(), y + h + p());
  ctx.quadraticCurveTo(x + w * 0.5, y + h + rr * 0.3 + p(), x + rr + p(), y + h + p());
  ctx.quadraticCurveTo(x + p(), y + h + p(), x + p(), y + h - rr + p());
  ctx.quadraticCurveTo(x - rr * 0.25 + p(), y + h * 0.5, x + p(), y + rr + p());
  ctx.quadraticCurveTo(x + p(), y + p(), x + rr + p(), y + p());
  ctx.closePath();
}

// 原木墙 / 原木叠砌：1024 高分辨率暖色原木，柔和的圆柱明暗、木纹与节疤
const woodTex = canvasTexture(1024, 1024, (ctx, W, H) => {
  const rnd = mulberry32(11);
  ctx.fillStyle = '#6b4b30'; ctx.fillRect(0, 0, W, H);
  const rows = 8, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const hue = 26 + rnd() * 7, sat = 28 + rnd() * 10, lum = 26 + rnd() * 7;
    const g = ctx.createLinearGradient(0, y, 0, y + rh);
    g.addColorStop(0, `hsl(${hue} ${sat}% ${lum + 15}%)`);
    g.addColorStop(0.2, `hsl(${hue} ${sat}% ${lum + 7}%)`);
    g.addColorStop(0.62, `hsl(${hue} ${sat}% ${lum}%)`);
    g.addColorStop(0.9, `hsl(${hue + 2} ${sat + 3}% ${lum - 8}%)`);
    g.addColorStop(1, `hsl(${hue + 2} ${sat + 4}% ${lum - 14}%)`);
    ctx.fillStyle = g; ctx.fillRect(0, y, W, rh);
    // 长木纹：轻微波浪、深浅两层
    for (let k = 0; k < 44; k++) {
      const gy = y + 7 + rnd() * (rh - 14);
      const dark = rnd() > 0.42;
      ctx.strokeStyle = dark
        ? `rgba(38,22,10,${0.04 + rnd() * 0.12})`
        : `rgba(255,224,176,${0.035 + rnd() * 0.09})`;
      ctx.lineWidth = 0.7 + rnd() * 1.7;
      ctx.beginPath();
      ctx.moveTo(-30, gy + (rnd() - 0.5) * 7);
      ctx.bezierCurveTo(W * 0.3, gy + (rnd() - 0.5) * 9, W * 0.68, gy + (rnd() - 0.5) * 9, W + 30, gy + (rnd() - 0.5) * 6);
      ctx.stroke();
    }
    // 节疤
    if (rnd() > 0.5) {
      const kx = 55 + rnd() * (W - 110), ky = y + rh * (0.3 + rnd() * 0.4);
      const kr = 5 + rnd() * 9;
      for (let q = 3; q >= 0; q--) {
        ctx.strokeStyle = `rgba(45,26,12,${0.10 + q * 0.055})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.ellipse(kx, ky, kr + q * 3.4, (kr + q * 3.4) * 0.48, 0, 0, TWO_PI); ctx.stroke();
      }
      const kg = ctx.createRadialGradient(kx, ky, 1, kx, ky, kr * 1.7);
      kg.addColorStop(0, 'rgba(36,19,8,0.55)'); kg.addColorStop(1, 'rgba(60,34,16,0)');
      ctx.fillStyle = kg; ctx.beginPath(); ctx.ellipse(kx, ky, kr * 1.7, kr * 0.9, 0, 0, TWO_PI); ctx.fill();
    }
    // 原木间缝隙与顶部受光
    const sg = ctx.createLinearGradient(0, y + rh - 9, 0, y + rh);
    sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(15,8,3,0.64)');
    ctx.fillStyle = sg; ctx.fillRect(0, y + rh - 9, W, 9);
    ctx.fillStyle = 'rgba(255,233,194,0.10)'; ctx.fillRect(0, y + 1, W, 2.5);
  }
});
woodTex.repeat.set(2, 2);

// 屋顶木瓦：圆角木瓦搭接、暖棕 / 灰棕变化、柔和阴影与少量苔藓
const shingleTex = canvasTexture(1024, 1024, (ctx, W, H) => {
  const rnd = mulberry32(23);
  ctx.fillStyle = '#3f3128'; ctx.fillRect(0, 0, W, H);
  const rows = 10, rh = H / rows, cols = 9, tw = W / cols;
  const drawTile = (x, y) => {
    const hue = 22 + rnd() * 14, sat = 13 + rnd() * 20, lum = 26 + rnd() * 17;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + tw - 2, y);
    ctx.lineTo(x + tw - 2, y + rh - 8);
    ctx.quadraticCurveTo(x + tw - 2, y + rh - 2, x + tw - 9, y + rh - 2);
    ctx.lineTo(x + 9, y + rh - 2);
    ctx.quadraticCurveTo(x + 2, y + rh - 2, x + 2, y + rh - 8);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, y, 0, y + rh);
    g.addColorStop(0, `hsl(${hue} ${sat}% ${lum + 13}%)`);
    g.addColorStop(0.35, `hsl(${hue} ${sat}% ${lum + 3}%)`);
    g.addColorStop(0.86, `hsl(${hue + 2} ${sat + 2}% ${lum - 6}%)`);
    g.addColorStop(1, `hsl(${hue + 3} ${sat + 3}% ${lum - 13}%)`);
    ctx.fillStyle = g; ctx.fill();
    // 木纹细线
    for (let k = 0; k < 5; k++) {
      const yy = y + 10 + rnd() * (rh - 22);
      ctx.strokeStyle = rnd() > 0.5 ? `rgba(30,17,9,${0.05 + rnd() * 0.08})` : `rgba(255,233,200,${0.04 + rnd() * 0.07})`;
      ctx.lineWidth = 0.8 + rnd() * 0.8;
      ctx.beginPath(); ctx.moveTo(x + 8, yy); ctx.quadraticCurveTo(x + tw * 0.5, yy + (rnd() - 0.5) * 6, x + tw - 8, yy); ctx.stroke();
    }
    // 顶部受光 / 底部压暗
    ctx.fillStyle = 'rgba(255,236,202,0.12)'; ctx.fillRect(x + 5, y + 1, tw - 10, 2.4);
    const sh = ctx.createLinearGradient(0, y + rh - 14, 0, y + rh);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = sh; ctx.fillRect(x + 3, y + rh - 14, tw - 6, 12);
    // 少量苔藓 / 风化
    if (rnd() > 0.78) {
      const mx = x + 18 + rnd() * (tw - 36), my = y + rh * (0.45 + rnd() * 0.35);
      softDab(ctx, mx, my, 10 + rnd() * 12, 6 + rnd() * 6, 'rgba(96,112,52,0.55)', 0.6, rnd() * 3);
    }
    ctx.restore();
  };
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const off = (r % 2 ? tw * 0.5 : 0);
    for (let c = -1; c <= cols; c++) {
      const x = c * tw + off;
      drawTile(x, y);
      if (x < 0) drawTile(x + W, y);
      if (x + tw > W) drawTile(x - W, y);
    }
  }
});
shingleTex.repeat.set(3, 2.1);

// 绿草苔藓屋顶
const mossTex = canvasTexture(512, 512, (ctx, W, H) => {
  const rnd = mulberry32(37);
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#5d7537'); bg.addColorStop(0.5, '#6b823f'); bg.addColorStop(1, '#566d34');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const cols = ['#4c662e', '#6f8a3e', '#7e9644', '#91a552', '#627b38', '#a3ad5c', '#7d8345'];
  for (let i = 0; i < 520; i++) {
    const x = rnd() * W, y = rnd() * H, r = 6 + rnd() * 18;
    const col = cols[Math.floor(rnd() * cols.length)];
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * (0.55 + rnd() * 0.35), col, 0.25 + rnd() * 0.35, rnd() * 3));
  }
  // 细小亮叶与暗缝
  for (let i = 0; i < 520; i++) {
    const x = rnd() * W, y = rnd() * H, r = 1.4 + rnd() * 3.8;
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * 0.55, rnd() > 0.45 ? 'rgba(182,196,104,0.7)' : 'rgba(35,54,24,0.6)', 0.22 + rnd() * 0.28, rnd() * 3));
  }
});
mossTex.repeat.set(2.2, 2.2);

// 石墙 / 地基：圆角不规则毛石砌块 + 深色灰缝
const stoneTex = canvasTexture(1024, 1024, (ctx, W, H) => {
  const rnd = mulberry32(51);
  const mortar = ctx.createLinearGradient(0, 0, W, H);
  mortar.addColorStop(0, '#34332f'); mortar.addColorStop(0.5, '#45433d'); mortar.addColorStop(1, '#2f2e2a');
  ctx.fillStyle = mortar; ctx.fillRect(0, 0, W, H);
  const rows = 6, rh = H / rows;
  const drawBlock = (x, y, w, h) => {
    ctx.save();
    irregularStonePath(ctx, x, y, w, h, rnd, 0.26);
    const hue = 38 + rnd() * 18, sat = 5 + rnd() * 11, lum = 33 + rnd() * 21;
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, `hsl(${hue} ${sat}% ${lum + 13}%)`);
    g.addColorStop(0.42, `hsl(${hue} ${sat}% ${lum}%)`);
    g.addColorStop(0.82, `hsl(${hue + 4} ${sat + 2}% ${lum - 9}%)`);
    g.addColorStop(1, `hsl(${hue + 6} ${sat + 3}% ${lum - 17}%)`);
    ctx.fillStyle = g; ctx.fill();
    // 斑点 / 风化
    for (let k = 0; k < 14; k++) {
      const px = x + 8 + rnd() * (w - 16), py = y + 8 + rnd() * (h - 16);
      softDab(ctx, px, py, 2 + rnd() * 7, 1.5 + rnd() * 4, rnd() > 0.55 ? 'rgba(255,248,232,0.35)' : 'rgba(28,26,22,0.32)', 0.35, rnd() * 3);
    }
    // 裂隙
    if (rnd() > 0.62) {
      ctx.strokeStyle = 'rgba(26,24,20,0.34)'; ctx.lineWidth = 1.2 + rnd() * 1.2;
      ctx.beginPath();
      let cx = x + 12 + rnd() * (w - 24), cy = y + 8 + rnd() * (h - 16);
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) { cx += (rnd() - 0.5) * w * 0.28; cy += (rnd() - 0.35) * h * 0.32; ctx.lineTo(cx, cy); }
      ctx.stroke();
    }
    // 顶部受光与底部阴影
    ctx.strokeStyle = 'rgba(255,243,218,0.16)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h * 0.1); ctx.quadraticCurveTo(x + w * 0.5, y - 2, x + w * 0.82, y + h * 0.1); ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.26)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x + w * 0.14, y + h * 0.9); ctx.quadraticCurveTo(x + w * 0.5, y + h + 2, x + w * 0.86, y + h * 0.9); ctx.stroke();
    ctx.restore();
  };
  for (let r = 0; r < rows; r++) {
    const y = r * rh + 4 + (rnd() - 0.5) * 6;
    const h = rh - 8 + (rnd() - 0.5) * 8;
    let x = -rnd() * 80;
    while (x < W) {
      const w = 92 + rnd() * 118;
      const gap = 7 + rnd() * 7;
      drawBlock(x + gap * 0.5, y, w - gap, h);
      if (x < 0) drawBlock(x + gap * 0.5 + W, y, w - gap, h);
      if (x + w > W) drawBlock(x + gap * 0.5 - W, y, w - gap, h);
      x += w;
    }
  }
});
stoneTex.repeat.set(1.6, 1.6);

// 原木端头年轮
const woodEndTex = canvasTexture(256, 256, (ctx, W, H) => {
  const rnd = mulberry32(61);
  ctx.fillStyle = '#4d3825'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.48, H * 0.5, 4, W * 0.5, H * 0.5, W * 0.52);
  g.addColorStop(0, '#b98d5a'); g.addColorStop(0.3, '#d8b07a'); g.addColorStop(0.68, '#c99c66'); g.addColorStop(0.88, '#8f6a44'); g.addColorStop(1, '#4e3925');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let r = 8; r < W * 0.5; r += 6 + rnd() * 7) {
    ctx.strokeStyle = `rgba(105,70,38,${0.18 + rnd() * 0.25})`;
    ctx.lineWidth = 1 + rnd() * 1.6;
    ctx.beginPath(); ctx.arc(W * 0.5 + (rnd() - 0.5) * 8, H * 0.5 + (rnd() - 0.5) * 8, r, rnd() * 0.5, TWO_PI - rnd() * 0.4); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(54,34,18,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W * 0.5, H * 0.5); ctx.lineTo(W * 0.62, H * 0.38); ctx.lineTo(W * 0.72, H * 0.33); ctx.stroke();
});

// 河水：深青蓝到浅青的柔和渐变 + 柔边流纹 + 岸边泡沫
const waterTex = canvasTexture(512, 1024, (ctx, W, H) => {
  const rnd = mulberry32(67);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#a9d5dd'); g.addColorStop(0.08, '#6aa9b8');
  g.addColorStop(0.28, '#3f8499'); g.addColorStop(0.5, '#2f7188');
  g.addColorStop(0.72, '#3f8499'); g.addColorStop(0.92, '#6aa9b8'); g.addColorStop(1, '#a9d5dd');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // 深色水流
  for (let i = 0; i < 44; i++) {
    const x = 28 + rnd() * (W - 56), y = rnd() * H, len = 80 + rnd() * 230, sw = 3 + rnd() * 9;
    ctx.strokeStyle = `rgba(22,74,102,${0.06 + rnd() * 0.10})`;
    ctx.lineWidth = sw; ctx.lineCap = 'round';
    for (const oy of [0, -H, H]) {
      ctx.beginPath(); ctx.moveTo(x, y + oy);
      ctx.bezierCurveTo(x + (rnd() - 0.5) * 26, y + oy + len * 0.33, x + (rnd() - 0.5) * 26, y + oy + len * 0.66, x + (rnd() - 0.5) * 14, y + oy + len);
      ctx.stroke();
    }
  }
  // 柔和白色流纹
  for (let i = 0; i < 70; i++) {
    const x = 14 + rnd() * (W - 28), y = rnd() * H, len = 40 + rnd() * 160, sw = 1.2 + rnd() * 4;
    ctx.strokeStyle = `rgba(238,250,250,${0.06 + rnd() * 0.20})`;
    ctx.lineWidth = sw; ctx.lineCap = 'round';
    for (const oy of [0, -H, H]) {
      ctx.beginPath(); ctx.moveTo(x, y + oy);
      ctx.bezierCurveTo(x + (rnd() - 0.5) * 18, y + oy + len * 0.33, x + (rnd() - 0.5) * 18, y + oy + len * 0.66, x + (rnd() - 0.5) * 10, y + oy + len);
      ctx.stroke();
    }
  }
  // 岸线泡沫（左右边缘）
  for (const side of [0, 1]) {
    const fg = ctx.createLinearGradient(side === 0 ? 0 : W, 0, side === 0 ? 52 : W - 52, 0);
    fg.addColorStop(0, 'rgba(238,251,252,0.82)'); fg.addColorStop(0.4, 'rgba(230,247,250,0.32)'); fg.addColorStop(1, 'rgba(230,247,250,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(side === 0 ? 0 : W - 52, 0, 52, H);
    for (let i = 0; i < 80; i++) {
      const x = side === 0 ? rnd() * 32 : W - rnd() * 32, y = rnd() * H;
      softDab(ctx, x, y, 5 + rnd() * 11, 10 + rnd() * 26, 'rgba(248,253,253,0.85)', 0.15 + rnd() * 0.35, 0);
    }
  }
});
waterTex.repeat.set(1, 5);

// 原石 / 卵石 / 毛皮 / 地形细节贴图（中性色，由顶点色或实例色着色）
const rockTex = canvasTexture(512, 512, (ctx, W, H) => {
  const rnd = mulberry32(71);
  ctx.fillStyle = '#f2efe8'; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    const x = rnd() * W, y = rnd() * H, r = 10 + rnd() * 44;
    const col = rnd() > 0.5 ? 'rgba(255,253,248,0.55)' : 'rgba(196,190,178,0.38)';
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * (0.5 + rnd() * 0.45), col, 0.25 + rnd() * 0.25, rnd() * 3));
  }
  for (let i = 0; i < 240; i++) {
    const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 8;
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * 0.65, rnd() > 0.5 ? 'rgba(255,253,248,0.6)' : 'rgba(138,132,120,0.38)', 0.22 + rnd() * 0.28, rnd() * 3));
  }
  for (let i = 0; i < 16; i++) {
    const x = rnd() * W, y = rnd() * H;
    ctx.strokeStyle = 'rgba(102,96,86,0.30)'; ctx.lineWidth = 1 + rnd() * 1.5;
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 90, y + (rnd() - 0.5) * 90);
    ctx.lineTo(x + (rnd() - 0.5) * 130, y + (rnd() - 0.5) * 130);
    ctx.stroke();
  }
  for (let i = 0; i < 40; i++) {
    const x = rnd() * W, y = rnd() * H, r = 3 + rnd() * 12;
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * 0.7, 'rgba(147,164,104,0.55)', 0.25 + rnd() * 0.25, rnd() * 3));
  }
});

const pebbleTex = canvasTexture(512, 512, (ctx, W, H) => {
  const rnd = mulberry32(73);
  ctx.fillStyle = '#9a9488'; ctx.fillRect(0, 0, W, H);
  const cells = 12, cs = W / cells;
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const x = (cx + 0.5) * cs + (rnd() - 0.5) * cs * 0.28;
      const y = (cy + 0.5) * cs + (rnd() - 0.5) * cs * 0.28;
      const rx = cs * (0.42 + rnd() * 0.16), ry = cs * (0.34 + rnd() * 0.16);
      const tone = 208 + rnd() * 42;
      const col = `rgb(${tone},${tone - 4 + rnd() * 8},${tone - 10 - rnd() * 10})`;
      wrappedDraw(ctx, W, H, x, y, cs * 0.6, () => {
        const g = ctx.createRadialGradient(-rx * 0.35, -ry * 0.45, ry * 0.1, 0, 0, rx * 1.15);
        g.addColorStop(0, 'rgba(255,254,249,0.97)'); g.addColorStop(0.35, col); g.addColorStop(0.86, `rgb(${tone - 42},${tone - 46},${tone - 52})`); g.addColorStop(1, 'rgba(96,92,84,0.9)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, rnd() * 3, 0, TWO_PI); ctx.fill();
        ctx.strokeStyle = 'rgba(46,43,38,0.42)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, TWO_PI); ctx.stroke();
      });
    }
  }
});

const furTex = canvasTexture(512, 512, (ctx, W, H) => {
  const rnd = mulberry32(79);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#543d2d'); bg.addColorStop(0.5, '#3c2c21'); bg.addColorStop(1, '#4a3527');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 柔和底绒团
  for (let i = 0; i < 160; i++) {
    const x = rnd() * W, y = rnd() * H, r = 12 + rnd() * 28;
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * 1.8, rnd() > 0.5 ? 'rgba(128,97,72,0.45)' : 'rgba(34,24,17,0.35)', 0.3, (rnd() - 0.5) * 0.4));
  }
  // 长毛丝（沿 v 方向）
  for (let i = 0; i < 760; i++) {
    const x = rnd() * W, y = rnd() * H, len = 26 + rnd() * 84;
    const light = rnd() > 0.48;
    ctx.strokeStyle = light
      ? `rgba(194,152,112,${0.16 + rnd() * 0.30})`
      : `rgba(34,24,17,${0.16 + rnd() * 0.30})`;
    ctx.lineWidth = 1 + rnd() * 2.4; ctx.lineCap = 'round';
    for (const oy of [0, -H, H]) {
      ctx.beginPath(); ctx.moveTo(x, y + oy);
      ctx.bezierCurveTo(x + (rnd() - 0.5) * 16, y + oy + len * 0.35, x + (rnd() - 0.5) * 18, y + oy + len * 0.72, x + (rnd() - 0.5) * 12, y + oy + len);
      ctx.stroke();
    }
  }
  // 少量亮毛尖
  for (let i = 0; i < 260; i++) {
    const x = rnd() * W, y = rnd() * H, len = 14 + rnd() * 44;
    ctx.strokeStyle = `rgba(222,188,148,${0.12 + rnd() * 0.24})`;
    ctx.lineWidth = 0.8 + rnd() * 1.2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + (rnd() - 0.5) * 10, y + len * 0.5, x + (rnd() - 0.5) * 8, y + len); ctx.stroke();
  }
});
furTex.repeat.set(3, 2.2);

const terrainDetailTex = canvasTexture(512, 512, (ctx, W, H) => {
  const rnd = mulberry32(83);
  ctx.fillStyle = '#fbfcf6'; ctx.fillRect(0, 0, W, H);
  // 大尺度草色 / 干草色斑块（轻量叠加，只提供色差，不压暗顶点色）
  for (let i = 0; i < 130; i++) {
    const x = rnd() * W, y = rnd() * H, r = 26 + rnd() * 70;
    const col = rnd() > 0.5 ? 'rgba(226,240,210,0.50)' : 'rgba(250,240,214,0.42)';
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * (0.5 + rnd() * 0.4), col, 0.28, rnd() * 3));
  }
  // 细碎草叶 / 小石子（柔边小点，避免像素块）
  for (let i = 0; i < 1500; i++) {
    const x = rnd() * W, y = rnd() * H, r = 1.2 + rnd() * 3.6;
    const col = rnd() > 0.6 ? 'rgba(255,254,242,0.75)' : (rnd() > 0.55 ? 'rgba(196,214,170,0.55)' : 'rgba(172,180,146,0.45)');
    wrappedDraw(ctx, W, H, x, y, r, () => softDab(ctx, 0, 0, r, r * (0.5 + rnd() * 0.7), col, 0.20 + rnd() * 0.24, rnd() * 3));
  }
  // 细微草丝
  for (let i = 0; i < 340; i++) {
    const x = rnd() * W, y = rnd() * H, len = 4 + rnd() * 12;
    ctx.strokeStyle = rnd() > 0.5 ? 'rgba(136,162,112,0.26)' : 'rgba(252,250,224,0.32)';
    ctx.lineWidth = 0.8 + rnd() * 1.2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rnd() - 0.5) * 7, y - len); ctx.stroke();
  }
});
terrainDetailTex.repeat.set(18, 16);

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
  const size = 256;
  const faceCanvas = (kind, az) => {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    const S = size;
    if (kind === 'sky') {
      const g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, '#2e66b0'); g.addColorStop(0.55, '#6ea3d6'); g.addColorStop(1, '#c9dfee');
      ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
      const sg = ctx.createRadialGradient(S * 0.72, S * 0.36, 4, S * 0.72, S * 0.36, S * 0.5);
      sg.addColorStop(0, 'rgba(255,240,210,0.75)'); sg.addColorStop(0.25, 'rgba(255,225,180,0.35)'); sg.addColorStop(1, 'rgba(255,225,180,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, 0, S, S);
      // 高空卷云
      for (let i = 0; i < 9; i++) {
        softDab(ctx, S * (0.1 + i * 0.11), S * (0.35 + (i % 3) * 0.12), 34 + (i % 4) * 12, 8 + (i % 3) * 4, 'rgba(255,248,236,0.55)', 0.35, -0.25);
      }
    } else if (kind === 'ground') {
      const g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, '#6b8a55'); g.addColorStop(0.55, '#5d7a49'); g.addColorStop(1, '#736a50');
      ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
      for (let i = 0; i < 16; i++) softDab(ctx, (i * 73 % S), (i * 41 % S), 30 + i % 4 * 14, 14 + i % 3 * 8, i % 2 ? 'rgba(126,148,86,0.5)' : 'rgba(86,72,52,0.4)', 0.3, i);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, '#2f6cb8');
      g.addColorStop(0.3, '#6ea2d5');
      g.addColorStop(0.46, '#c9d7e2');
      g.addColorStop(0.505, '#f3d9b4');
      g.addColorStop(0.535, '#e7d2b6');
      g.addColorStop(0.57, '#a9b79c');
      g.addColorStop(0.66, '#78945d');
      g.addColorStop(1, '#5e7549');
      ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
      // 远山剪影
      const ridge = (base, amp, col) => {
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, S);
        for (let x = 0; x <= S; x += 8) {
          const y = base + Math.sin((x / S) * 5.2 + az * 1.7) * amp + Math.sin((x / S) * 12.4 + az) * amp * 0.35;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(S, S); ctx.closePath(); ctx.fill();
      };
      ridge(S * 0.51, S * 0.045, 'rgba(122,146,176,0.78)');
      ridge(S * 0.55, S * 0.035, 'rgba(88,113,92,0.86)');
      // 太阳暖光（左侧 / 前方）
      const gx = S * (0.5 + 0.38 * Math.sin(az + 1.1));
      const sg = ctx.createRadialGradient(gx, S * 0.47, 4, gx, S * 0.47, S * 0.55);
      sg.addColorStop(0, 'rgba(255,242,214,0.95)'); sg.addColorStop(0.14, 'rgba(255,216,164,0.62)'); sg.addColorStop(0.45, 'rgba(255,190,130,0.18)'); sg.addColorStop(1, 'rgba(255,190,130,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, 0, S, S);
      // 柔和云带
      for (let i = 0; i < 7; i++) {
        softDab(ctx, S * (0.12 + i * 0.14), S * (0.26 + (i % 3) * 0.07), 46 + (i % 3) * 14, 9 + (i % 2) * 4, 'rgba(255,246,232,0.6)', 0.4, -0.15);
      }
    }
    return c;
  };
  const faces = [
    faceCanvas('side', 0), faceCanvas('side', Math.PI / 2),
    faceCanvas('sky', 0), faceCanvas('ground', 0),
    faceCanvas('side', Math.PI), faceCanvas('side', -Math.PI / 2),
  ];
  const tex = new THREE.CubeTexture(faces);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.CubeReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

const envCubeTex = makeEnvCubeTexture();

// 可平铺周期噪声（用于细节法线 / 粗糙度，避免高频正弦造成的“像素/摩尔纹”感）
function pnoise(u, v, scale, seed = 0) {
  const x = u * scale, y = v * scale;
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const w = (i, j) => hash2(((i % scale) + scale) % scale + seed * 17.3, ((j % scale) + scale) % scale + seed * 9.1);
  return lerp(lerp(w(ix, iy), w(ix + 1, iy), fx), lerp(w(ix, iy + 1), w(ix + 1, iy + 1), fx), fy);
}
function pfbm(u, v, scale, seed = 0) {
  return 0.55 * pnoise(u, v, scale, seed)
    + 0.28 * pnoise(u, v, scale * 2, seed + 1)
    + 0.17 * pnoise(u, v, scale * 4, seed + 2);
}

// 各材质族的细节法线与粗糙度（高度函数均为可平铺周期函数）
const woodMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.48 * Math.sin(v * TAU * 8)
    + 0.22 * Math.sin(v * TAU * 16 + Math.sin(u * TAU * 2) * 1.3)
    + 0.14 * Math.sin(v * TAU * 32 + u * TAU * 3 + Math.sin(u * TAU * 5) * 0.8)
    + 0.10 * (pfbm(u, v, 6, 13) - 0.5);
}, (u, v, h) => 0.80 + 0.08 * pfbm(u, v, 4, 15) + 0.05 * (h > 0 ? 1 : -1), 1.4);

const shingleMaps = makeSurfaceMaps(512, (u, v) => {
  const rows = 10, cols = 9, r = Math.floor(v * rows);
  const rv = v * rows - r;
  const cu = u * cols + (r % 2 ? 0.5 : 0);
  const ci = Math.floor(cu), fu = cu - ci;
  const rnd = hash2(ci * 1.3 + r * 2.1, r * 1.7);
  const joint = smoothstep(0, 0.055, Math.min(fu, 1 - fu)) * smoothstep(0, 0.07, Math.min(rv, 1 - rv));
  return (joint - 0.55) * 0.85 + 0.36 * localNoise(fu, rv, rnd) + 0.18 * Math.sin(v * TAU * 18 + rnd * 5) * joint + 0.10 * (pfbm(u, v, 8, 21) - 0.5);
}, (u, v, h) => 0.82 + 0.07 * pfbm(u, v, 5, 23) + 0.05 * (h > 0 ? 1 : -1), 1.5);

const mossMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.34 * (pfbm(u, v, 10, 31) - 0.5)
    + 0.22 * (pfbm(u, v, 24, 33) - 0.5)
    + 0.16 * Math.sin((u + v) * TAU * 13) * (0.5 + 0.5 * pfbm(u, v, 6, 35));
}, (u, v) => 0.93 + 0.04 * pfbm(u, v, 8, 37), 1.7);

const stoneMaps = makeSurfaceMaps(512, (u, v) => {
  const rows = 6, r = Math.floor(v * rows), rv = v * rows - r;
  const cu = u * 5 + (r % 2 ? 0.5 : 0);
  const ci = Math.floor(cu), fu = cu - ci;
  const rnd = hash2(ci * 2.3 + r * 1.7, r * 3.1);
  const joint = smoothstep(0, 0.06, Math.min(fu, 1 - fu)) * smoothstep(0, 0.08, Math.min(rv, 1 - rv));
  const bump = 0.72 + 0.28 * Math.sin((fu * 0.8 + rnd) * Math.PI);
  return (joint * bump - 0.55) * 1.0
    + 0.26 * (pfbm(u, v, 12, 41) - 0.5) * joint
    + 0.14 * Math.sin(u * TAU * 11 + v * TAU * 13) * joint
    + 0.12 * (pfbm(u, v, 28, 43) - 0.5);
}, (u, v, h) => 0.80 + 0.09 * pfbm(u, v, 7, 45) + 0.05 * (h > 0 ? 1 : -1), 1.8);

const pebbleMaps = makeSurfaceMaps(512, (u, v) => {
  const cells = 12, cu = u * cells, cv = v * cells;
  const ci = Math.floor(cu), cj = Math.floor(cv), fu = cu - ci, fv = cv - cj;
  const jitter = hash2(ci * 1.7 + 3.1, cj * 2.3 + 7.7);
  const dx = fu - 0.5 - (jitter - 0.5) * 0.25, dy = fv - 0.5 - (hash2(ci + 5, cj + 9) - 0.5) * 0.25;
  const d = Math.sqrt(dx * dx + dy * dy);
  const peb = Math.max(0, 1 - d * 2.05);
  return peb * 1.05 - 0.35 + 0.14 * (pfbm(u, v, 14, 51) - 0.5) + 0.10 * Math.sin(u * TAU * 17 + v * TAU * 13);
}, (u, v, h) => 0.74 + 0.10 * pfbm(u, v, 9, 53) + 0.07 * (h > 0 ? 1 : -1), 1.8);

const rockMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.50 * (pfbm(u, v, 7, 61) - 0.5)
    + 0.30 * (pfbm(u, v, 19, 63) - 0.5)
    + 0.16 * (pfbm(u, v, 46, 65) - 0.5);
}, (u, v) => 0.84 + 0.09 * pfbm(u, v, 9, 67), 2.0);

const furMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.34 * Math.sin(u * TAU * 24 + Math.sin(v * TAU * 3) * 1.6)
    + 0.26 * Math.sin(u * TAU * 48 + v * TAU * 2 + Math.sin(v * TAU * 5) * 1.2)
    + 0.20 * Math.sin(v * TAU * 5 + Math.sin(u * TAU * 7) * 1.1)
    + 0.16 * (pfbm(u, v, 12, 71) - 0.5);
}, (u, v) => 0.86 + 0.07 * pfbm(u, v, 10, 73), 1.9);

const waterMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.34 * Math.sin(v * TAU * 6 + Math.sin(u * TAU * 2) * 1.6)
    + 0.24 * Math.sin(v * TAU * 13 - u * TAU * 3 + Math.sin(u * TAU * 4) * 1.2)
    + 0.18 * Math.sin(v * TAU * 23 + u * TAU * 5)
    + 0.14 * Math.sin(u * TAU * 10 + v * TAU * 8)
    + 0.10 * (pfbm(u, v, 16, 81) - 0.5);
}, (u, v, h) => 0.07 + 0.06 * Math.abs(Math.sin(u * TAU * 5 + v * TAU * 9)) + 0.03 * (h > 0 ? 1 : -1), 0.72);

const terrainMaps = makeSurfaceMaps(512, (u, v) => {
  return 0.48 * (pfbm(u, v, 5, 91) - 0.5)
    + 0.30 * (pfbm(u, v, 13, 93) - 0.5)
    + 0.22 * (pfbm(u, v, 31, 95) - 0.5);
}, (u, v) => 0.92 + 0.05 * (pfbm(u, v, 8, 97) - 0.5), 1.15);

function localNoise(fu, rv, rnd) {
  return 0.5 * Math.sin((fu * 3 + rnd) * TAU) * Math.sin((rv * 2 + rnd * 3) * TAU)
    + 0.3 * Math.sin(fu * TAU * 5 + rnd * 7) + 0.2 * Math.sin(rv * TAU * 4 + rnd * 11);
}

/* ============================================================
 *  天空 / 光照工厂（主场景使用；管理台使用自己的棚拍光）
 * ============================================================ */
export const FOG_CONFIG = { color: 0xe7d8c2, density: 0.00098 };

export function createSkyDome() {
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x1b53a8) },
      midColor: { value: new THREE.Color(0x4f8cd2) },
      horizonColor: { value: new THREE.Color(0xf4d3aa) },
      glowColor: { value: new THREE.Color(0xffb266) },
      sunDir: { value: new THREE.Vector3(-0.78, 0.16, -0.42).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor; uniform vec3 midColor; uniform vec3 horizonColor;
      uniform vec3 glowColor; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.12, 1.0);
        vec3 c = mix(horizonColor, midColor, smoothstep(0.0, 0.16, h));
        c = mix(c, topColor, smoothstep(0.10, 0.5, h));
        // 地平线暖色薄雾
        float hz = 1.0 - smoothstep(-0.08, 0.12, h);
        c = mix(c, vec3(0.96, 0.83, 0.68), hz * 0.42);
        // 夕阳辉光与日轮
        vec3 sd = normalize(sunDir);
        float s = max(dot(d, sd), 0.0);
        c += glowColor * (pow(s, 5.0) * 0.14 + pow(s, 34.0) * 0.26);
        c += vec3(1.0, 0.94, 0.82) * smoothstep(0.9991, 0.9997, s) * 0.6;
        // 高空薄卷云（带动画的丝缕感）
        float w1 = sin(d.x * 6.2 + sin(d.z * 3.2) * 1.4 + d.y * 9.0);
        float w2 = sin(d.z * 8.4 - d.x * 2.4 + d.y * 4.0);
        float wisps = smoothstep(0.5, 1.3, w1 * 0.55 + w2 * 0.45 + 0.3);
        float band = smoothstep(0.03, 0.17, h) * (1.0 - smoothstep(0.24, 0.56, h));
        c = mix(c, vec3(1.0, 0.92, 0.82), wisps * band * 0.18);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 28), skyMat);
  sky.renderOrder = -10;
  return sky;
}

export function createLighting() {
  const group = new THREE.Group();
  const hemi = new THREE.HemisphereLight(0xd2e2ff, 0x74814b, 1.22);
  const ambient = new THREE.AmbientLight(0xffead6, 0.19);
  const sun = new THREE.DirectionalLight(0xffd49a, 3.25);
  sun.position.set(-96, 78, 64);
  sun.target.position.set(10, 0, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -84;
  sun.shadow.camera.right = 84;
  sun.shadow.camera.top = 84;
  sun.shadow.camera.bottom = -84;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 360;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 3.0;
  // 冷色天光补光，提亮背光面层次
  const fill = new THREE.DirectionalLight(0x9fbbeb, 0.42);
  fill.position.set(72, 46, -78);
  fill.target.position.set(0, 6, 0);
  group.add(hemi, ambient, sun, sun.target, fill, fill.target);
  return { group, sun, hemi, ambient, fill };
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
  terrainDetailTex.repeat.set(16, 14.6);
  terrainMaps.normalMap.repeat.set(16, 14.6);
  terrainMaps.roughnessMap.repeat.set(16, 14.6);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: terrainDetailTex, roughness: 0.97, metalness: 0,
    normalMap: terrainMaps.normalMap, normalScale: new THREE.Vector2(0.48, 0.48),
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
    waterTex.repeat.set(1, 4);
    waterMaps.normalMap.repeat.set(1, 3);
    waterMaps.roughnessMap.repeat.set(1, 3);
    const mat = new THREE.MeshStandardMaterial({
      map: waterTex, normalMap: waterMaps.normalMap,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: waterMaps.roughnessMap, roughness: 1.0, metalness: 0.0,
      envMap: envCubeTex, envMapIntensity: 1.35,
      transparent: true, opacity: 0.9, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    waterMesh = mesh;
  }
  // 河岸卵石带（两岸各一条 3 列缓坡岸带，内缘贴水面、外缘贴地形，避免覆盖水面）
  {
    const pos = [], uv = [], colors = [], idx = [];
    const cWet = new THREE.Color('#a4a096');
    const cA = new THREE.Color('#f0e5d2');
    const cB = new THREE.Color('#cbc4b4');
    const cMoss = new THREE.Color('#b9c297');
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
    pebbleTex.repeat.set(1, 1);
    pebbleMaps.normalMap.repeat.set(1, 1);
    pebbleMaps.roughnessMap.repeat.set(1, 1);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, map: pebbleTex, roughness: 0.96, metalness: 0,
      normalMap: pebbleMaps.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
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
    // 以球心向外的平滑法线替代硬边法线，让河石更圆润自然
    {
      const pAttr = geo.attributes.position, nAttr = geo.attributes.normal;
      const v = new THREE.Vector3();
      for (let i = 0; i < pAttr.count; i++) {
        v.fromBufferAttribute(pAttr, i).normalize();
        nAttr.setXYZ(i, v.x, v.y, v.z);
      }
      nAttr.needsUpdate = true;
    }
    rockMaps.normalMap.repeat.set(1, 1);
    rockMaps.roughnessMap.repeat.set(1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, map: rockTex, roughness: 0.86, metalness: 0,
      normalMap: rockMaps.normalMap, normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: rockMaps.roughnessMap,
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
// 多球簇蓬松灌木：4 个轻微不规则化的叶团合并（80 面），平滑径向法线 + 顶点色彩层次
function makeBushGeometry() {
  const lobes = [
    [0, 0, 0, 0.86],
    [0.55, -0.08, 0.28, 0.50],
    [-0.50, -0.10, -0.30, 0.48],
    [0.00, 0.50, -0.02, 0.54],
  ];
  const geos = lobes.map(([x, y, z, r], li) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const col = new Float32Array(pos.count * 3);
    const nv = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const ox = pos.getX(i), oy = pos.getY(i), oz = pos.getZ(i);
      const len = Math.hypot(ox, oy, oz) || 1;
      const dx = ox / len, dy = oy / len, dz = oz / len;
      // 同一原始顶点使用同一抖动，避免面片开裂
      const h1 = hash2(dx * 3.1 + li * 7.3 + dy * 1.7, dz * 3.7 + li * 2.1);
      const h2 = hash2(dx * 5.3 + li * 1.9, dy * 4.1 + dz * 2.9 + li);
      const jr = 1 + (h1 - 0.5) * 0.30;
      const vx = ox * jr, vy = oy * jr * (1 + (h2 - 0.5) * 0.18), vz = oz * jr;
      pos.setXYZ(i, vx, vy, vz);
      // 平滑径向法线（略向上偏，叶团顶部受光更自然）
      nv.set(dx, dy * 0.92 + 0.12, dz).normalize();
      nor.setXYZ(i, nv.x, nv.y, nv.z);
      const py = vy + y;
      const t = clamp((py + 0.95) / 2.05, 0, 1);
      let k = 0.60 + 0.44 * t + (h2 - 0.5) * 0.10;
      col[i * 3] = k * 1.05; col[i * 3 + 1] = k; col[i * 3 + 2] = k * 0.86;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.translate(x, y, z);
    return g;
  });
  const merged = mergeGeometries(geos, false);
  merged.deleteAttribute('uv');
  return merged;
}
const geoBush = makeBushGeometry();

function buildBushes() {
  const rnd = mulberry32(404);
  const count = 400;
  const riverCount = 315;
  const geo = geoBush;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, vertexColors: true });
  const river = new THREE.InstancedMesh(geo, mat, riverCount);
  const meadow = new THREE.InstancedMesh(geo, mat, count - riverCount);
  const dummy = new THREE.Object3D();
  const palette = ['#5d8f3c', '#6fa344', '#7fb44c', '#4d7f36', '#8bbb54', '#67993f', '#9ac65a']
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

// 三层蓬松针叶松：3 层 × 8 边 = 24 三角面（单株略增，总面数仍在预算内），
// 枝层半径 / 高度轻微不规则 + 平滑法线，摆脱“硬边小三角锥”的积木感。
function makePineGeometry() {
  const pos = [], nor = [], col = [];
  const push = (x, y, z, nx, ny, nz, k) => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    col.push(k * 1.02, k, k * 0.9);
  };
  const tier = (rBase, yBase, yApex, seed) => {
    const seg = 8;
    const ring = [];
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * TAU;
      const h = hash2(j * 3.7 + seed * 11.3, seed * 5.1 + 0.7);
      const h2 = hash2(j * 5.3 + seed * 3.1, 2.3 + seed);
      const rr = rBase * (0.84 + h * 0.30);
      const yy = yBase + (h2 - 0.5) * 0.16;
      ring.push({ a, x: Math.cos(a) * rr, y: yy, z: Math.sin(a) * rr, k: 0.62 + h * 0.12 });
    }
    const heightT = clamp(yApex + 0.55, 0, 1.15);
    const kApex = Math.min(1.1, 0.70 + heightT * 0.30);
    for (let i = 0; i < seg; i++) {
      const b1 = ring[i], b2 = ring[(i + 1) % seg];
      const midA = ((i + 0.5) / seg) * TAU;
      const n1x = Math.cos(b1.a) * 0.74, n1y = 0.67, n1z = Math.sin(b1.a) * 0.74;
      const n2x = Math.cos(b2.a) * 0.74, n2y = 0.67, n2z = Math.sin(b2.a) * 0.74;
      const nax = Math.cos(midA) * 0.34, nay = 0.94, naz = Math.sin(midA) * 0.34;
      const l1 = 1 / Math.hypot(n1x, n1y, n1z), l2 = 1 / Math.hypot(n2x, n2y, n2z), la = 1 / Math.hypot(nax, nay, naz);
      push(b1.x, b1.y, b1.z, n1x * l1, n1y * l1, n1z * l1, b1.k);
      push(0, yApex, 0, nax * la, nay * la, naz * la, kApex);
      push(b2.x, b2.y, b2.z, n2x * l2, n2y * l2, n2z * l2, b2.k);
    }
  };
  tier(1.00, -0.50, 0.05, 1);
  tier(0.79, -0.20, 0.31, 2);
  tier(0.57, 0.06, 0.53, 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const geoPine = makePineGeometry();

function buildPines() {
  const rnd = mulberry32(505);
  const target = 1250;
  const geo = geoPine;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0, vertexColors: true });
  const dummy = new THREE.Object3D();
  const cols = ['#294937', '#335840', '#3b6344', '#244231', '#2f533b', '#456b47'].map((c) => new THREE.Color(c));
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

// 三叶草簇：3 片宽叶弯曲交叉，6 三角面 / 簇；色彩更浓、草尖柔和，避免白色噪点感
function makeGrassGeometry() {
  const pos = [], col = [], idx = [];
  const cBase = new THREE.Color('#6d9140');
  const cTip = new THREE.Color('#c2dc8c');
  const angles = [0, Math.PI / 3, Math.PI * 2 / 3];
  const heights = [0.58, 0.68, 0.62];
  const w0 = 0.068, w1 = 0.016, bend = 0.20;
  angles.forEach((a, b) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const ox = -sa, oz = ca;
    const h = heights[b];
    const base = pos.length / 3;
    const bSpread = b * 0.10;
    const verts = [
      [-ca * (w0 / 2), 0, -sa * (w0 / 2)],
      [ca * (w0 / 2), 0, sa * (w0 / 2)],
      [-ca * (w1 / 2) + ox * bend + ca * bSpread, h, -sa * (w1 / 2) + oz * bend + sa * bSpread],
      [ca * (w1 / 2) + ox * bend + ca * bSpread, h, sa * (w1 / 2) + oz * bend + sa * bSpread],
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
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  const cols = ['#73a83e', '#88b94a', '#629a37', '#97c255', '#7cae43', '#a2bd5c', '#589233'].map((c) => new THREE.Color(c));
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

// 野花：细茎 + 两片叶 + 五瓣菱形圆润花冠 + 暖黄花心，17 三角面 / 株
function makeFlowerGeometry() {
  const pos = [], col = [], idx = [];
  const cStem = new THREE.Color('#4f7c36');
  const cLeaf = new THREE.Color('#5a8a3c');
  const cPetal = new THREE.Color('#ffffff');
  const cHeart = new THREE.Color('#ffd95a');
  const push = (x, y, z, c) => {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  const stemH = 0.34;
  // 单面细茎（双面渲染，2 三角面）
  {
    const b = pos.length / 3;
    push(-0.018, 0, 0, cStem); push(0.018, 0, 0, cStem);
    push(0.012, stemH, 0.015, cStem); push(-0.012, stemH, 0.015, cStem);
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
  // 五瓣圆润菱形花瓣（5 × 2 = 10 三角面）
  const fy = stemH + 0.012;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    const al = a - 0.38, ar = a + 0.38;
    const inner = push(Math.cos(a) * 0.014, fy + 0.006, Math.sin(a) * 0.014, cPetal);
    const left = push(Math.cos(al) * 0.088, fy + 0.034, Math.sin(al) * 0.088, cPetal);
    const tip = push(Math.cos(a) * 0.14, fy + 0.058, Math.sin(a) * 0.14, cPetal);
    const right = push(Math.cos(ar) * 0.088, fy + 0.034, Math.sin(ar) * 0.088, cPetal);
    idx.push(inner, left, tip, inner, tip, right);
  }
  // 花心（3 三角面小锥）
  {
    const apex = push(0, fy + 0.046, 0, cHeart);
    const ring = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      ring.push(push(Math.cos(a) * 0.034, fy + 0.02, Math.sin(a) * 0.034, cHeart));
    }
    idx.push(apex, ring[0], ring[1], apex, ring[1], ring[2], apex, ring[2], ring[0]);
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
    color: 0xffffff, roughness: 0.72, metalness: 0, vertexColors: true,
    side: THREE.DoubleSide, emissive: 0x332a12, emissiveIntensity: 0.12,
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
  map: woodTex, color: 0xcdb093, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
  roughnessMap: woodMaps.roughnessMap, roughness: 0.96, metalness: 0.0,
});
const matWoodEnd = new THREE.MeshStandardMaterial({
  map: woodEndTex, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.55, 0.55),
  roughnessMap: woodMaps.roughnessMap, roughness: 0.86, metalness: 0.0,
});
const matStone = new THREE.MeshStandardMaterial({
  map: stoneTex, normalMap: stoneMaps.normalMap, normalScale: new THREE.Vector2(1.15, 1.15),
  roughnessMap: stoneMaps.roughnessMap, roughness: 0.97, metalness: 0.0,
});
const matShingle = new THREE.MeshStandardMaterial({
  map: shingleTex, normalMap: shingleMaps.normalMap, normalScale: new THREE.Vector2(1.1, 1.1),
  roughnessMap: shingleMaps.roughnessMap, roughness: 0.94, metalness: 0.0,
});
const matMoss = new THREE.MeshStandardMaterial({
  map: mossTex, normalMap: mossMaps.normalMap, normalScale: new THREE.Vector2(1.0, 1.0),
  roughnessMap: mossMaps.roughnessMap, roughness: 0.98, metalness: 0.0,
});
const matFrame = new THREE.MeshStandardMaterial({
  color: 0xc09a6a, normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.55, 0.55),
  roughnessMap: woodMaps.roughnessMap, roughness: 0.9, metalness: 0.0,
});
const matGlass = new THREE.MeshStandardMaterial({
  color: 0x26343d, roughness: 0.07, metalness: 0.25,
  envMap: envCubeTex, envMapIntensity: 1.6,
  emissive: 0xffb45e, emissiveIntensity: 0.20,
});
const matBrass = new THREE.MeshStandardMaterial({
  color: 0xd8b25a, roughness: 0.28, metalness: 0.88,
  envMap: envCubeTex, envMapIntensity: 1.5,
});
const matLamp = new THREE.MeshStandardMaterial({
  color: 0xffd58c, roughness: 0.5, metalness: 0.0,
  emissive: 0xffb45a, emissiveIntensity: 1.45,
});

const geoWindowFrame = new THREE.BoxGeometry(1.25, 1.35, 0.14);
const geoWindowGlass = new THREE.BoxGeometry(0.99, 1.09, 0.05);
const geoWindowBarV = new THREE.BoxGeometry(0.065, 1.09, 0.05);
const geoWindowBarH = new THREE.BoxGeometry(0.99, 0.065, 0.05);
const geoSill = new THREE.BoxGeometry(1.42, 0.1, 0.22);
// 原木端头：单侧封口的圆木（6 边侧壁 + 外端年轮圆面），比方盒端头更真实
const geoLogEnd = (() => {
  const sideG = new THREE.CylinderGeometry(0.125, 0.125, 0.42, 6, 1, true);
  sideG.rotateZ(Math.PI / 2);
  const capG = new THREE.CircleGeometry(0.125, 6);
  capG.rotateY(Math.PI / 2);
  capG.translate(0.21, 0, 0);
  return mergeGeometries([sideG, capG], false);
})();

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
    {
      const pA = stoneGeo.attributes.position, nA = stoneGeo.attributes.normal;
      const v = new THREE.Vector3();
      for (let i = 0; i < pA.count; i++) {
        v.fromBufferAttribute(pA, i).normalize();
        nA.setXYZ(i, v.x, v.y, v.z);
      }
      nA.needsUpdate = true;
    }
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
    const logGeoFB = new THREE.CylinderGeometry(logR, logR, w + 0.18, 8);
    logGeoFB.rotateZ(Math.PI / 2);
    const logGeoSide = new THREE.CylinderGeometry(logR, logR, d + 0.18, 8);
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
    // 门边暖光壁灯（铁艺灯臂 + 灯罩 + 暖黄灯芯）
    const lampX = 0.98, lampZ = faceZ + 0.2;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.24), matBrass);
    arm.position.set(lampX, plinthH + 1.98, faceZ + 0.1);
    const armPost = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.28, 0.045), matBrass);
    armPost.position.set(lampX, plinthH + 1.84, faceZ + 0.215);
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.125, 0.1, 8), matBrass);
    hood.position.set(lampX, plinthH + 1.82, lampZ);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.088, 0.21, 8), matLamp);
    lamp.position.set(lampX, plinthH + 1.68, lampZ);
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.035, 8), matBrass);
    lampBase.position.set(lampX, plinthH + 1.57, lampZ);
    g.add(arm, armPost, hood, lamp, lampBase);
    for (const m of [arm, armPost, hood, lampBase]) { m.castShadow = true; m.receiveShadow = true; }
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
          // 沿 x 方向的原木端头（封口面朝外）
          dummy.position.set(sx * (w / 2 + 0.075), y, sz * (d / 2 - 0.16));
          dummy.rotation.set(0, sx > 0 ? 0 : Math.PI, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(k++, dummy.matrix);
          // 沿 z 方向的原木端头（封口面朝外）
          dummy.position.set(sx * (w / 2 - 0.16), y + 0.18, sz * (d / 2 + 0.075));
          dummy.rotation.set(0, sz > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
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
  {
    const pA = geo.attributes.position, nA = geo.attributes.normal;
    const v = new THREE.Vector3();
    for (let i = 0; i < pA.count; i++) {
      // 轻微不规则化 + 球心向外的平滑法线，保留干砌石轮廓但不再硬边方块感
      const hsh = hash2(pA.getX(i) * 7.3 + 1.1, pA.getY(i) * 5.9 + pA.getZ(i) * 3.7);
      const k = 0.94 + hsh * 0.12;
      pA.setXYZ(i, pA.getX(i) * k, pA.getY(i) * (0.95 + hsh * 0.1), pA.getZ(i) * k);
      v.fromBufferAttribute(pA, i).normalize();
      nA.setXYZ(i, v.x, v.y, v.z);
    }
    pA.needsUpdate = true; nA.needsUpdate = true;
  }
  rockMaps.normalMap.repeat.set(1, 1);
  rockMaps.roughnessMap.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: rockTex, roughness: 0.9, metalness: 0,
    roughnessMap: rockMaps.roughnessMap,
    normalMap: rockMaps.normalMap, normalScale: new THREE.Vector2(0.65, 0.65),
  });
  const dummy = new THREE.Object3D();
  const cols = ['#a69d8c', '#8a857b', '#b9ae99', '#77766e', '#c4b8a3', '#969082'].map((c) => new THREE.Color(c));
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
    map: woodTex, color: 0xd2b592, roughness: 0.95, metalness: 0,
    normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: woodMaps.roughnessMap,
  });
  const matRail = new THREE.MeshStandardMaterial({
    map: woodTex, color: 0xe2c49e, roughness: 0.92, metalness: 0,
    normalMap: woodMaps.normalMap, normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: woodMaps.roughnessMap,
  });
  // 立柱加粗下段并加深埋入，顶部加圆润木柱帽
  const embed = 0.26;
  const postGeo = new THREE.CylinderGeometry(0.080, 0.112, height, 8);
  const capGeo = new THREE.ConeGeometry(0.104, 0.10, 6);
  const pegGeo = new THREE.BoxGeometry(0.042, 0.042, 0.19);
  const railGeo = bevelBoxGeometry(1, 0.10, 0.07, 0.022);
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
furTex.repeat.set(3, 2.2);
furMaps.normalMap.repeat.set(3, 2.2);
furMaps.roughnessMap.repeat.set(3, 2.2);
const yakFurMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, map: furTex, roughness: 0.96, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(1.15, 1.15),
  roughnessMap: furMaps.roughnessMap,
});
const yakFurMat2 = new THREE.MeshStandardMaterial({
  color: 0xf6e6d4, map: furTex, roughness: 0.94, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(1.05, 1.05),
  roughnessMap: furMaps.roughnessMap,
});
const yakMuzzleMat = new THREE.MeshStandardMaterial({
  color: 0xd8c3ac, map: furTex, roughness: 0.7, metalness: 0,
  normalMap: furMaps.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
});
const yakHornMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, vertexColors: true, roughness: 0.44, metalness: 0.04,
  envMap: envCubeTex, envMapIntensity: 0.45,
});
const yakEyeMat = new THREE.MeshStandardMaterial({
  color: 0x080606, roughness: 0.1, metalness: 0.1,
  envMap: envCubeTex, envMapIntensity: 1.5,
});
const yakEyeShineMat = new THREE.MeshStandardMaterial({
  color: 0xfff6e8, emissive: 0xfff0d8, emissiveIntensity: 1.1, roughness: 0.4,
});
const yakHoofMat = new THREE.MeshStandardMaterial({ color: 0x1a1512, roughness: 0.72, metalness: 0 });

const geoYakBody = new THREE.SphereGeometry(1, 20, 14);
const geoYakHump = new THREE.SphereGeometry(1, 16, 12);
const geoYakLeg = new THREE.CylinderGeometry(0.098, 0.135, 0.82, 8);
const geoYakHoof = new THREE.CylinderGeometry(0.112, 0.148, 0.12, 8);
const geoYakHead = new THREE.SphereGeometry(1, 18, 12);
const geoYakMuzzle = new THREE.SphereGeometry(1, 12, 10);
const geoYakEar = new THREE.SphereGeometry(1, 8, 6);
const geoYakTail = new THREE.CylinderGeometry(0.045, 0.06, 0.82, 6);
const geoYakTailTuft = new THREE.SphereGeometry(1, 8, 6);
const geoYakEye = new THREE.SphereGeometry(0.04, 8, 6);
const geoYakNostril = new THREE.SphereGeometry(0.035, 8, 5);

// 单缕垂毛：6 边开底圆锥，顶点色根深梢亮，带 UV 以叠加毛皮贴图（6 三角面 / 缕）
const geoYakStrand = (() => {
  const seg = 6, h = 0.72, r = 0.17;
  const pos = [], nor = [], col = [], uv = [];
  for (let i = 0; i < seg; i++) {
    const a1 = (i / seg) * TAU, a2 = ((i + 1) / seg) * TAU;
    const x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
    const x2 = Math.cos(a2) * r, z2 = Math.sin(a2) * r;
    const n1x = Math.cos(a1) * 0.82, n1y = 0.57, n1z = Math.sin(a1) * 0.82;
    const n2x = Math.cos(a2) * 0.82, n2y = 0.57, n2z = Math.sin(a2) * 0.82;
    const am = (a1 + a2) / 2;
    const nax = Math.cos(am) * 0.26, nay = 0.96, naz = Math.sin(am) * 0.26;
    const l1 = 1 / Math.hypot(n1x, n1y, n1z), l2 = 1 / Math.hypot(n2x, n2y, n2z), la = 1 / Math.hypot(nax, nay, naz);
    pos.push(x1, -h / 2, z1, 0, h / 2, 0, x2, -h / 2, z2);
    nor.push(n1x * l1, n1y * l1, n1z * l1, nax * la, nay * la, naz * la, n2x * l2, n2y * l2, n2z * l2);
    col.push(0.58, 0.58, 0.58, 1.0, 1.0, 1.0, 0.58, 0.58, 0.58);
    uv.push(i / seg, 0, (i + 0.5) / seg, 1, (i + 1) / seg, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
})();

// 弯曲犀牛式牛角：沿三次贝塞尔中心线做 8 段 × 6 边圆管，根部深褐、角尖象牙白，带环纹起伏
function makeYakHornGeometry(side) {
  const P = [
    new THREE.Vector3(side * 0.29, 0.28, 0.56),
    new THREE.Vector3(side * 0.58, 0.32, 0.54),
    new THREE.Vector3(side * 0.72, 0.59, 0.46),
    new THREE.Vector3(side * 0.62, 0.87, 0.34),
  ];
  const bez = (t) => {
    const mt = 1 - t;
    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return new THREE.Vector3(
      a * P[0].x + b * P[1].x + c * P[2].x + d * P[3].x,
      a * P[0].y + b * P[1].y + c * P[2].y + d * P[3].y,
      a * P[0].z + b * P[1].z + c * P[2].z + d * P[3].z,
    );
  };
  const segLen = 8, radial = 6;
  const pos = [], nor = [], col = [];
  const rings = [];
  const ref = new THREE.Vector3(0, 0, 1);
  const cBase = new THREE.Color(0x3d2e22), cMid = new THREE.Color(0xbfa683), cTip = new THREE.Color(0xf0e6d0);
  for (let i = 0; i <= segLen; i++) {
    const t = i / segLen;
    const p = bez(t);
    const pPrev = bez(Math.max(0, t - 0.02)), pNext = bez(Math.min(1, t + 0.02));
    const T = pNext.clone().sub(pPrev).normalize();
    const B = new THREE.Vector3().crossVectors(T, ref).normalize();
    const N = new THREE.Vector3().crossVectors(B, T).normalize();
    // 根部略粗、向尖端收细，叠加环纹起伏
    const rr = lerp(0.070, 0.010, Math.pow(t, 0.72)) * (1 + 0.085 * Math.sin(t * 38) * (1 - t * 0.45));
    const ring = [];
    const cc = t < 0.5 ? cBase.clone().lerp(cMid, t * 2) : cMid.clone().lerp(cTip, (t - 0.5) * 2);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU;
      const dir = N.clone().multiplyScalar(Math.cos(a)).add(B.clone().multiplyScalar(Math.sin(a))).normalize();
      ring.push({ p: p.clone().addScaledVector(dir, rr), n: dir, c: cc });
    }
    rings.push(ring);
  }
  const pushV = (v) => { pos.push(v.p.x, v.p.y, v.p.z); nor.push(v.n.x, v.n.y, v.n.z); col.push(v.c.r, v.c.g, v.c.b); };
  for (let i = 0; i < segLen; i++) {
    const r0 = rings[i], r1 = rings[i + 1];
    for (let j = 0; j < radial; j++) {
      const a = r0[j], b = r0[(j + 1) % radial], c = r1[(j + 1) % radial], d = r1[j];
      pushV(a); pushV(b); pushV(c);
      pushV(a); pushV(c); pushV(d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const geoYakHornL = makeYakHornGeometry(-1);
const geoYakHornR = makeYakHornGeometry(1);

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

  // 弯曲牛角、耳、眼（带高光）、眉脊
  for (const sx of [-1, 1]) {
    const horn = new THREE.Mesh(sx < 0 ? geoYakHornL : geoYakHornR, yakHornMat);
    horn.castShadow = true;
    head.add(horn);
    const ear = new THREE.Mesh(geoYakEar, yakFurMat2);
    ear.position.set(sx * 0.4, 0.19, 0.52);
    ear.scale.set(0.16, 0.09, 0.1);
    ear.rotation.z = sx * 0.4;
    head.add(ear);
    const eye = new THREE.Mesh(geoYakEye, yakEyeMat);
    eye.position.set(sx * 0.27, 0.15, 0.92);
    head.add(eye);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.011, 6, 4), yakEyeShineMat);
    shine.position.set(sx * 0.292, 0.168, 0.952);
    head.add(shine);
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
      color: 0xfff0df,
      transparent: true, depthWrite: false, fog: false, opacity: 0.92, toneMapped: false,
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
    params: { 地形范围: '680 × 620 m', 网格: '390 × 360', 最高峰: '约 128 m', 着色: '高度 / 坡度顶点色 + 草甸细节贴图 / 柔和平滑法线' },
  });

  /* ---------- 溪流 ---------- */
  const river = buildRiverParts();
  items.push({
    id: 'river-water', name: '溪流水面', category: '水系',
    meta: '溪流 · PBR 流水（法线 / 粗糙度）',
    desc: '沿河谷蜿蜒的溪流水面，在柔和流纹与岸边泡沫贴图上叠加动态法线、粗糙度变化与暖色天空环境反射，主场景中持续流动。',
    root: river.water,
    source: 'buildRiverParts() › 水面', bg: 'light',
    params: { 河宽: '4.0 – 12.2 m', 水面高度: 'y = -0.24', 贴图: 'waterTex 流纹 / 泡沫 + 512 法线 / 粗糙度 + 天空环境反射' },
  });
  items.push({
    id: 'river-bank', name: '河岸卵石带', category: '水系',
    meta: '溪流 · 三级缓坡卵石岸带',
    desc: '水面两侧外扩至 1.9 m 的三列缓坡卵石浅滩：内缘贴水面、中段接河床、外缘顺地形，叠加柔和卵石色图、法线与粗糙度。',
    root: river.bank,
    source: 'buildRiverParts() › 岸带', bg: 'light',
    params: { 外扩宽度: '1.9 m（内缘贴水面）', 高度: '内缘 y = -0.275 · 外缘随地形', 贴图: 'pebbleTex 卵石色图 + 512 法线 / 粗糙度' },
  });
  items.push({
    id: 'river-stones', name: '岸边石块', category: '水系',
    meta: '溪流 · 实例 ×260',
    desc: '散布在河岸两侧的圆润原石，共 260 块，独立随机缩放与旋转，使用平滑法线、原石色图与 PBR 法线 / 粗糙度。',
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
        ? '1024 高清原木与木瓦贴图，屋面覆盖柔和苔藓层；圆木叠砌墙体、年轮圆木端头、石砌地基、石烟囱、暖光玻璃窗与门边壁灯。'
        : '1024 高清原木与木瓦贴图，圆木叠砌墙体、年轮圆木端头、石砌地基、石烟囱、暖光玻璃窗与门边壁灯。',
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
      params: { 石块数: count, 折线节点: def.points.length, 随机种子: 808, 造型: '平滑原石 · 不规则轮廓 · 压顶石' },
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
        ? '深棕长毛牦牛，覆盖毛皮色图与毛皮法线；粗壮身体、垂落毛缕、弯曲象牙色牛角，低头吃草姿态并在主场景中轻微点头。'
        : '深棕长毛牦牛，覆盖毛皮色图与毛皮法线；粗壮身体、垂落毛缕、弯曲象牙色牛角，站立抬头姿态并在主场景中轻微甩尾。',
      root, source: `YAK_DEFS[${index}]`, bg: 'light',
      params: { x: def.x, z: def.z, rotY: def.ry, scale: +def.s.toFixed(2), 姿态: def.grazing ? '低头吃草' : '站立', seed: index + 1 },
    });
  });

  /* ---------- 植被 ---------- */
  const bushes = buildBushes();
  items.push({
    id: 'bushes-river', name: '河岸灌木带', category: '植被',
    meta: `灌木 · 实例 ×${bushes.riverCount}`,
    desc: '沿溪流两岸成带分布的灌木丛，由多个不规则叶团合并成蓬松轮廓，使用平滑法线、顶部提亮与底部压暗顶点色。',
    root: bushes.river,
    source: 'buildBushes() › river', bg: 'light',
    params: { 实例数: bushes.riverCount, 随机种子: 404, 贴地: 'terrainHeight(x,z)' },
  });
  items.push({
    id: 'bushes-meadow', name: '草甸零星灌木', category: '植被',
    meta: `灌木 · 实例 ×${bushes.meadowCount}`,
    desc: '草甸上零星散布的矮灌木，不规则叶团与平滑法线让轮廓更圆润蓬松，并贴地生长。',
    root: bushes.meadow,
    source: 'buildBushes() › meadow', bg: 'light',
    params: { 实例数: bushes.meadowCount, 随机种子: 404 },
  });

  const pines = buildPines();
  items.push({
    id: 'pines-far', name: '远山松林', category: '植被',
    meta: `松树 · 实例 ×${pines.far.count}`,
    desc: '雪山脚下森林带里的针叶松树，三层不规则枝层 + 八边平滑法线实例化，树冠层次更丰满自然。',
    root: pines.far,
    source: 'buildPines() › far', bg: 'slate',
    params: { 实例数: pines.far.count, 随机种子: 505, 高度: '4.2 – 8.8 m' },
  });
  items.push({
    id: 'pines-hill', name: '山坡松林', category: '植被',
    meta: `松树 · 实例 ×${pines.hill.count}`,
    desc: '两侧山坡上的局部林斑，共 ' + pines.hill.count + ' 棵，三层不规则枝层与平滑法线。',
    root: pines.hill,
    source: 'buildPines() › hill', bg: 'slate',
    params: { 实例数: pines.hill.count, 随机种子: 505, 高度: '4.2 – 8.8 m' },
  });

  const grass = buildGrass();
  items.push({
    id: 'grass', name: '草簇', category: '植被',
    meta: `草丛 · 实例 ×${grass.count}`,
    desc: '整个草甸上的草簇，三片宽叶弯曲交叉并带根深梢浅的柔和顶点色，靠近镜头的前景更密集。',
    root: grass,
    source: 'buildGrass()', bg: 'light',
    params: { 实例数: grass.count, 随机种子: 606, 范围: 'x -78..72 / z -48..50' },
  });

  const flowers = buildFlowers();
  items.push({
    id: 'flowers', name: '野花', category: '植被',
    meta: `野花 · 实例 ×${flowers.count}`,
    desc: '散布在草甸与村舍周围的白色、黄色和淡紫色野花，带细茎、基生叶、圆润菱形五瓣花冠与暖黄花心，根部贴地。',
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

