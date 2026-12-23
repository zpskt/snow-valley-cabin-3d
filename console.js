import * as THREE from './lib/three.module.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { buildValleySet } from './valley-scene.js';

/* ============================================================
 *  元件引用
 * ============================================================ */
const $ = (id) => document.getElementById(id);
const els = {
  stage: $('stage'),
  sidebar: $('sidebar'),
  scrim: $('scrim'),
  list: $('list'),
  chips: $('chips'),
  search: $('search'),
  objCat: $('obj-cat'),
  objSource: $('obj-source'),
  objName: $('obj-name'),
  objDesc: $('obj-desc'),
  objStats: $('obj-stats'),
  objParams: $('obj-params'),
  navPrev: $('nav-prev'),
  navNext: $('nav-next'),
  navIndex: $('nav-index'),
  toolReset: $('tool-reset'),
  toolRotate: $('tool-rotate'),
  toolWire: $('tool-wire'),
  toolBbox: $('tool-bbox'),
  toolBg: $('tool-bg'),
  btnMenu: $('btn-menu'),
  loading: $('loading'),
  topCount: $('top-count'),
};

/* ============================================================
 *  独立查看器：透明画布 + 干净背景 + 棚拍光
 * ============================================================ */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;
els.stage.insertBefore(renderer.domElement, els.stage.firstChild);

const viewerScene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(38, 1.5, 0.1, 8000);
camera.position.set(40, 30, 60);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.rotateSpeed = 0.65;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.75;
controls.screenSpacePanning = true;
controls.minDistance = 0.1;
controls.maxDistance = 6000;
controls.minPolarAngle = 0.03;
controls.maxPolarAngle = Math.PI - 0.03;
controls.autoRotateSpeed = 1.5;
controls.autoRotate = true;

// 棚拍布光：半球光打底，主光与辅光跟随相机，保证转到任意角度都看得清
const hemi = new THREE.HemisphereLight(0xffffff, 0x8d98a4, 1.55);
const ambient = new THREE.AmbientLight(0xffffff, 0.2);
const keyLight = new THREE.DirectionalLight(0xfff7ec, 2.35);
const fillLight = new THREE.DirectionalLight(0xd9e7ff, 0.95);
viewerScene.add(hemi, ambient, keyLight, keyLight.target, fillLight, fillLight.target);

/* ============================================================
 *  共用的一套物体：与主场景同源 valley-scene.js
 * ============================================================ */
const world = buildValleySet();
const items = world.items;
const categories = world.categories;
items.forEach((it, i) => { it._no = i + 1; });

els.topCount.textContent = `共 ${items.length} 件物体 · 与主场景共用 valley-scene.js`;

/* ============================================================
 *  状态
 * ============================================================ */
const state = {
  category: '全部',
  query: '',
  filtered: items.slice(),
  currentId: null,
  bg: 'light',
  wire: false,
  bbox: false,
};
let current = null;
const infoCache = new Map();
let bboxHelper = null;

/* ============================================================
 *  工具函数
 * ============================================================ */
const pad2 = (n) => String(n).padStart(2, '0');
const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
function fmtLen(v) {
  const a = Math.abs(v);
  const dec = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return String(parseFloat(v.toFixed(dec)));
}
function formatParam(v) {
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'number') return String(parseFloat(v.toFixed(3)));
  return String(v);
}
function forEachMaterial(root, fn) {
  const seen = new Set();
  root.traverse((o) => {
    if (!o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!seen.has(m)) { seen.add(m); fn(m); }
    }
  });
}

/* ============================================================
 *  散布型实例的"密集处"聚焦：草 / 花 / 灌木 / 河石 / 松林
 *  这些物体的包围盒很大但单株很小，默认取景定位到最密的一小片，
 *  保证点开就能看清单体；滚轮拉远可看整体分布，包围盒仍是整个物体。
 * ============================================================ */
const SCATTER_FOCUS = {
  'flowers': { cell: 2.5, radius: 4.5, yOffset: 0.3 },
  'grass': { cell: 2.2, radius: 9.5, yOffset: 0.4 },
  'river-stones': { cell: 2.2, radius: 11.0, yOffset: 0.4 },
  'bushes-river': { cell: 3.5, radius: 12.0, yOffset: 1.2 },
  'bushes-meadow': { cell: 3.5, radius: 8.0, yOffset: 1.2 },
  'pines-far': { cell: 6, radius: 25.0, yOffset: 4.5 },
  'pines-hill': { cell: 6, radius: 25.0, yOffset: 4.5 },
};

function computeScatterFocus(item, cfg) {
  const pts = [];
  const m = new THREE.Matrix4();
  item.root.updateWorldMatrix(true, true);
  item.root.traverse((o) => {
    if (!o.isInstancedMesh || !o.count) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      pts.push({
        x: m.elements[12] * o.matrixWorld.elements[0] + m.elements[13] * o.matrixWorld.elements[4] + m.elements[14] * o.matrixWorld.elements[8] + o.matrixWorld.elements[12],
        y: m.elements[12] * o.matrixWorld.elements[1] + m.elements[13] * o.matrixWorld.elements[5] + m.elements[14] * o.matrixWorld.elements[9] + o.matrixWorld.elements[13],
        z: m.elements[12] * o.matrixWorld.elements[2] + m.elements[13] * o.matrixWorld.elements[6] + m.elements[14] * o.matrixWorld.elements[10] + o.matrixWorld.elements[14],
      });
    }
  });
  if (pts.length < 8) return null;

  // 网格分桶，取 3×3 邻域内实例最多的一格，再求邻域质心
  const cell = cfg.cell;
  const grid = new Map();
  for (const p of pts) {
    const k = Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell);
    let arr = grid.get(k);
    if (!arr) { arr = []; grid.set(k, arr); }
    arr.push(p);
  }
  let best = null;
  let bestCount = -1;
  for (const k of grid.keys()) {
    const [cx, cz] = k.split(',').map(Number);
    let cnt = 0, sx = 0, sy = 0, sz = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get((cx + dx) + ',' + (cz + dz));
        if (!list) continue;
        for (const p of list) { cnt++; sx += p.x; sy += p.y; sz += p.z; }
      }
    }
    if (cnt > bestCount) {
      bestCount = cnt;
      best = new THREE.Vector3(sx / cnt, sy / cnt + cfg.yOffset, sz / cnt);
    }
  }
  return best ? { center: best, radius: cfg.radius, count: bestCount } : null;
}

/* ============================================================
 *  包围盒与统计信息（带缓存）
 * ============================================================ */
function getItemInfo(item) {
  if (infoCache.has(item.id)) return infoCache.get(item.id);
  let box, center, size;
  if (item.viewBox) {
    center = item.viewBox.center.clone();
    size = item.viewBox.size.clone();
    box = new THREE.Box3().setFromCenterAndSize(center, size);
  } else {
    item.root.updateWorldMatrix(true, true);
    box = new THREE.Box3().setFromObject(item.root, true);
    center = box.getCenter(new THREE.Vector3());
    size = box.getSize(new THREE.Vector3());
  }
  const stats = { meshes: 0, instances: 0, tris: 0, sprites: 0, materials: new Set() };
  item.root.traverse((o) => {
    if (o.isSprite) {
      stats.sprites++;
      if (o.material) stats.materials.add(o.material);
      return;
    }
    if (!o.isMesh) return;
    stats.meshes++;
    const inst = o.isInstancedMesh ? o.count : 1;
    if (o.isInstancedMesh) stats.instances += o.count;
    const g = o.geometry;
    if (g) {
      const t = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
      stats.tris += t * inst;
    }
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) stats.materials.add(m);
    }
  });
  stats.tris = Math.round(stats.tris);
  stats.matCount = stats.materials.size;
  delete stats.materials;
  const radius = Math.max(0.05, size.length() * 0.5);

  // 默认取景 = 包围盒中心；散布型实例改用密集处局部取景
  let focus = { center: center.clone(), radius };
  let focusCount = 0;
  if (SCATTER_FOCUS[item.id]) {
    const f = computeScatterFocus(item, SCATTER_FOCUS[item.id]);
    if (f) { focus = { center: f.center, radius: f.radius }; focusCount = f.count; }
  }

  const info = {
    box, center, size, stats, radius, focus, focusCount,
    scatter: focusCount > 0,
  };
  infoCache.set(item.id, info);
  return info;
}

/* ============================================================
 *  相机自动取景
 * ============================================================ */
const _dir = new THREE.Vector3();
function viewDirectionFor(item) {
  if (item.id === 'terrain') return _dir.set(0.3, 0.52, 1.0);
  if (item.category === '云朵') return _dir.set(0.16, 0.06, 1.0);
  if (item.id.startsWith('river-') || item.id.startsWith('wall-') || item.id.startsWith('fence-')) {
    return _dir.set(0.42, 0.82, 1.0);
  }
  if (item.id.startsWith('bushes-') || item.id === 'flowers' || item.id === 'grass') {
    return _dir.set(0.6, 0.6, 1.0);
  }
  return _dir.set(0.6, 0.45, 1.0);
}

function frameItem(item) {
  const info = getItemInfo(item);
  const dir = viewDirectionFor(item).normalize();
  const aspect = camera.aspect || 1.5;
  const vHalf = THREE.MathUtils.degToRad(camera.fov * 0.5);
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const dist = info.focus.radius / Math.sin(Math.min(vHalf, hHalf));

  camera.position.copy(info.focus.center).addScaledVector(dir, dist);
  controls.target.copy(info.focus.center);
  controls.minDistance = Math.max(Math.min(info.focus.radius * 0.08, 0.8), 0.03);
  controls.maxDistance = Math.max(info.radius * 10, 20);
  controls.update();
}

/* ============================================================
 *  工具栏状态
 * ============================================================ */
function setBackground(mode) {
  state.bg = mode === 'slate' ? 'slate' : 'light';
  document.body.dataset.bg = state.bg;
  els.toolBg.innerHTML = state.bg === 'slate' ? '<span class="t-ico">◐</span>深色背景' : '<span class="t-ico">◐</span>浅色背景';
  els.toolBg.setAttribute('aria-pressed', state.bg === 'slate' ? 'true' : 'false');
}

function setWireframe(on) {
  if (!current) return;
  state.wire = on;
  forEachMaterial(current.root, (m) => { if ('wireframe' in m) m.wireframe = on; });
  els.toolWire.classList.toggle('active', on);
  els.toolWire.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function clearBBox() {
  if (bboxHelper) {
    viewerScene.remove(bboxHelper);
    bboxHelper.geometry.dispose();
    bboxHelper.material.dispose();
    bboxHelper = null;
  }
}

function setBBox(on) {
  clearBBox();
  state.bbox = on;
  els.toolBbox.classList.toggle('active', on);
  els.toolBbox.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (on && current) {
    bboxHelper = new THREE.Box3Helper(getItemInfo(current).box, 0xffb347);
    viewerScene.add(bboxHelper);
  }
}

function setAutoRotate(on) {
  controls.autoRotate = on;
  els.toolRotate.classList.toggle('active', on);
  els.toolRotate.setAttribute('aria-pressed', on ? 'true' : 'false');
}

/* ============================================================
 *  信息面板
 * ============================================================ */
function renderInfo(item, info) {
  const { stats, size, center } = info;
  const chips = [];
  if (stats.sprites > 0) {
    chips.push(['精灵', String(stats.sprites)]);
  } else {
    chips.push(['三角面', fmtInt(stats.tris)]);
    if (stats.instances > 0) chips.push(['实例', fmtInt(stats.instances)]);
    chips.push(['网格', fmtInt(stats.meshes)]);
  }
  chips.push(['尺寸', `${fmtLen(size.x)} × ${fmtLen(size.y)} × ${fmtLen(size.z)} m`]);
  chips.push(['中心', `${fmtLen(center.x)}, ${fmtLen(center.y)}, ${fmtLen(center.z)}`]);
  if (info.scatter) chips.push(['取景', '局部聚焦']);
  els.objStats.innerHTML = chips
    .map(([k, v]) => `<span class="stat">${k}<b>${v}</b></span>`)
    .join('');

  const entries = Object.entries(item.params || {});
  els.objParams.innerHTML = '<span class="params-label">主场景参数</span>' + entries
    .map(([k, v]) => `<span class="param">${k} <b>${formatParam(v)}</b></span>`)
    .join('');
}

/* ============================================================
 *  列表渲染与选中
 * ============================================================ */
function renderChips() {
  els.chips.innerHTML = '';
  const all = ['全部', ...categories];
  for (const cat of all) {
    const count = cat === '全部' ? items.length : items.filter((it) => it.category === cat).length;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (state.category === cat ? ' active' : '');
    b.dataset.cat = cat;
    b.innerHTML = `${cat}<span class="chip-count">${count}</span>`;
    b.addEventListener('click', () => {
      state.category = cat;
      renderChips();
      renderList();
      syncSelectionToFilter();
    });
    els.chips.appendChild(b);
  }
}

function renderList() {
  const q = state.query;
  state.filtered = items.filter((it) => {
    if (state.category !== '全部' && it.category !== state.category) return false;
    if (!q) return true;
    return `${it.name} ${it.category} ${it.meta} ${it.desc || ''} ${it.id}`.toLowerCase().includes(q);
  });

  els.list.innerHTML = '';
  if (!state.filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.innerHTML = '<b>没有找到匹配的物体</b><span>换个关键词，或切回「全部」分类再看看。</span>';
    els.list.appendChild(empty);
    updateNav();
    return;
  }

  const cats = state.category === '全部' ? categories : [state.category];
  for (const cat of cats) {
    const arr = state.filtered.filter((it) => it.category === cat);
    if (!arr.length) continue;
    if (state.category === '全部') {
      const head = document.createElement('div');
      head.className = 'list-section';
      head.innerHTML = `<span>${cat}</span><span>${arr.length}</span>`;
      els.list.appendChild(head);
    }
    for (const it of arr) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'object-item' + (state.currentId === it.id ? ' active' : '');
      row.dataset.id = it.id;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', state.currentId === it.id ? 'true' : 'false');
      row.innerHTML = `
        <span class="oi-index">${pad2(it._no)}</span>
        <span class="oi-main">
          <span class="oi-name">${it.name}</span>
          <span class="oi-meta">${it.meta || it.category}</span>
        </span>
        <span class="oi-arrow">›</span>`;
      els.list.appendChild(row);
    }
  }
  updateActiveRow(false);
  updateNav();
}

function updateActiveRow(scroll = true) {
  let activeRow = null;
  for (const row of els.list.querySelectorAll('.object-item')) {
    const on = row.dataset.id === state.currentId;
    row.classList.toggle('active', on);
    row.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on) activeRow = row;
  }
  if (activeRow && scroll) activeRow.scrollIntoView({ block: 'nearest' });
}

function updateNav() {
  const arr = state.filtered;
  const idx = arr.findIndex((it) => it.id === state.currentId);
  els.navIndex.textContent = idx >= 0
    ? `${pad2(idx + 1)} / ${pad2(arr.length)}`
    : `— / ${pad2(arr.length)}`;
  els.navPrev.disabled = arr.length === 0;
  els.navNext.disabled = arr.length === 0;
}

function syncSelectionToFilter() {
  if (!state.filtered.length) { updateNav(); return; }
  if (current && state.filtered.some((it) => it.id === current.id)) {
    updateActiveRow(true);
    updateNav();
    return;
  }
  selectItem(state.filtered[0].id);
}

function selectItem(id, opts = {}) {
  const item = items.find((it) => it.id === id);
  if (!item) return;

  if (current && current !== item) {
    if (state.wire) setWireframe(false);
    viewerScene.remove(current.root);
  }
  clearBBox();
  state.bbox = false;
  els.toolBbox.classList.remove('active');
  els.toolBbox.setAttribute('aria-pressed', 'false');

  current = item;
  state.currentId = item.id;
  if (current.root.parent !== viewerScene) viewerScene.add(current.root);

  // 每个物体重置线框状态
  if (state.wire) setWireframe(false);
  state.wire = false;
  els.toolWire.classList.remove('active');
  els.toolWire.setAttribute('aria-pressed', 'false');

  const info = getItemInfo(item);
  els.toolWire.disabled = info.stats.meshes === 0;
  els.toolWire.title = info.stats.meshes === 0 ? '该物体为贴图精灵，不支持线框' : '线框模式';

  // 背景：使用物体默认推荐的干净背景
  if (!opts.keepBg) setBackground(item.bg || 'light');

  // 文案与统计
  els.objCat.textContent = item.category;
  els.objSource.textContent = item.source || '';
  els.objSource.title = `定义位置：valley-scene.js › ${item.source || ''}`;
  els.objName.textContent = item.name;
  els.objDesc.textContent = item.desc || '';
  renderInfo(item, info);

  // 取景与列表状态
  frameItem(item);
  updateActiveRow(!opts.skipScroll);
  updateNav();
  if (!opts.skipHash) {
    try { history.replaceState(null, '', '#' + item.id); }
    catch (e) { /* file:// 下个别浏览器不允许 replaceState，忽略 */ }
  }
}

function step(dir) {
  const arr = state.filtered;
  if (!arr.length) return;
  let idx = arr.findIndex((it) => it.id === state.currentId);
  idx = idx < 0 ? 0 : (idx + dir + arr.length) % arr.length;
  selectItem(arr[idx].id);
}

/* ============================================================
 *  事件绑定
 * ============================================================ */
els.list.addEventListener('click', (e) => {
  const row = e.target.closest('.object-item');
  if (!row) return;
  selectItem(row.dataset.id);
  closeSidebar();
});

els.search.addEventListener('input', () => {
  state.query = els.search.value.trim().toLowerCase();
  renderList();
  syncSelectionToFilter();
});
els.search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && state.filtered.length) {
    selectItem(state.filtered[0].id);
    els.search.blur();
  } else if (e.key === 'Escape') {
    els.search.value = '';
    state.query = '';
    renderList();
    syncSelectionToFilter();
    els.search.blur();
  }
});

els.navPrev.addEventListener('click', () => step(-1));
els.navNext.addEventListener('click', () => step(1));

els.toolReset.addEventListener('click', () => {
  setAutoRotate(false);
  if (current) frameItem(current);
});
els.toolRotate.addEventListener('click', () => setAutoRotate(!controls.autoRotate));
els.toolWire.addEventListener('click', () => setWireframe(!state.wire));
els.toolBbox.addEventListener('click', () => setBBox(!state.bbox));
els.toolBg.addEventListener('click', () => setBackground(state.bg === 'light' ? 'slate' : 'light'));

els.btnMenu.addEventListener('click', () => document.body.classList.toggle('sidebar-open'));
els.scrim.addEventListener('click', closeSidebar);
function closeSidebar() { document.body.classList.remove('sidebar-open'); }

renderer.domElement.addEventListener('pointerdown', () => {
  if (controls.autoRotate) setAutoRotate(false);
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); step(1); }
  else if (e.key === 'r' || e.key === 'R') { setAutoRotate(false); if (current) frameItem(current); }
  else if (e.key === 'w' || e.key === 'W') { if (!els.toolWire.disabled) setWireframe(!state.wire); }
  else if (e.key === 'b' || e.key === 'B') { setBBox(!state.bbox); }
});

window.addEventListener('hashchange', () => {
  const id = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (id && items.some((it) => it.id === id) && id !== state.currentId) {
    selectItem(id, { skipHash: true });
  }
});

/* ============================================================
 *  尺寸与渲染循环
 * ============================================================ */
function resize() {
  const w = els.stage.clientWidth;
  const h = els.stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
if (window.ResizeObserver) new ResizeObserver(resize).observe(els.stage);
window.addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
let firstFrame = true;

function animate() {
  clock.getDelta();
  controls.update();
  camera.updateMatrixWorld();

  // 主光 / 辅光跟随相机，转到背面也有轮廓与明暗
  const dist = camera.position.distanceTo(controls.target);
  // 远近裁剪面跟随观察距离，拉近看细节不穿帮、拉远看全景不裁切
  const focusInfo = current ? getItemInfo(current) : null;
  camera.near = Math.max(dist * 0.004, 0.02);
  camera.far = Math.max(dist + (focusInfo ? focusInfo.radius * 4 : 200), 500);
  camera.updateProjectionMatrix();
  _right.setFromMatrixColumn(camera.matrixWorld, 0);
  _up.setFromMatrixColumn(camera.matrixWorld, 1);
  keyLight.position.copy(camera.position)
    .addScaledVector(_up, dist * 0.58)
    .addScaledVector(_right, dist * 0.34);
  keyLight.target.position.copy(controls.target);
  fillLight.position.copy(camera.position)
    .addScaledVector(_up, -dist * 0.12)
    .addScaledVector(_right, -dist * 0.9);
  fillLight.target.position.copy(controls.target);

  renderer.render(viewerScene, camera);

  if (firstFrame) {
    firstFrame = false;
    requestAnimationFrame(() => els.loading.classList.add('hidden'));
  }
}

/* ============================================================
 *  启动：渲染分类 / 列表，选中 hash 或默认物体
 * ============================================================ */
renderChips();
renderList();

const hashId = decodeURIComponent(location.hash.replace(/^#/, ''));
const initialId = items.some((it) => it.id === hashId) ? hashId : 'terrain';
selectItem(initialId, { skipHash: Boolean(hashId) });

renderer.setAnimationLoop(animate);
