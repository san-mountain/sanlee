import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// 움직이지 않는 작은 물체를 몇 개의 큰 물체로 묶어 그린다.
// 도시는 한 프레임에 그리기 호출이 800번이 넘었고, 그중 600번 가까이가 상자·판 하나짜리 장식(창틀, 간판 테두리, 계단 등)이었다.
// 그래픽이 아니라 그리기 호출을 준비하는 계산(CPU)이 한 프레임 시간을 거의 다 써서, 해상도를 낮춰도 나아지지 않았다 (M1 맥북 에어 등).
// 같은 재질(색·거칠기·그림 등이 모두 같은 것)끼리, 가까운 것끼리(32m 칸) 모양을 하나로 합쳐 한 번에 그린다.
//
// 안전하게:
// - 장면 코드는 원래 물체를 그대로 갖고 있다. 원래 물체는 층(layers)만 꺼서 숨긴다 (visible은 장면 코드가 쓰므로 건드리지 않는다)
// - 누를 수 있는 것(onClick 등이 달린 것과 그 아래), 투명한 것, 특별한 셰이더, 층을 따로 쓰는 것은 묶지 않는다
// - 묶기 전 몇 프레임 동안 지켜보고, 그사이 움직이거나 바뀐 것은 뺀다
// - 묶은 뒤에도 매 프레임 확인해서, 원래 물체가 움직이거나 숨겨지거나 색이 바뀌거나 장면에서 빠지면 그 묶음을 풀고 원래대로 되돌린다
// 주소에 ?nobatch 를 붙이면 묶지 않는다 (비교용)

const CELL = 32; // 묶는 칸 크기 (m). 너무 크면 화면 밖 것까지 그리게 된다
const MAX_VERTS = 4000; // 이보다 큰 모양은 묶어도 이득이 적다
const OFF = typeof location !== "undefined" && location.search.includes("nobatch");

type Member = { mesh: THREE.Mesh; mat: THREE.Material; geo: THREE.BufferGeometry; matrix: Float64Array; look: number[]; chain: THREE.Object3D[] };
type Batch = { mesh: THREE.Mesh; members: Member[] };

const baseCompile = THREE.Material.prototype.onBeforeCompile;
const baseRender = THREE.Object3D.prototype.onBeforeRender;

const hasHandlers = (o: THREE.Object3D) => {
  const r = (o as unknown as { __r3f?: { eventCount?: number } }).__r3f;
  return !!r?.eventCount;
};

// 재질에서 매 프레임 바뀔 수 있는 값들 (장면 코드가 깜빡임 등으로 바꾸면 알아챈다). 매 프레임 쓰므로 새 배열을 만들지 않고 out에 쓴다
function look(m: THREE.Material, out: number[] = []): number[] {
  const s = m as THREE.MeshStandardMaterial;
  let i = 0;
  out[i++] = m.opacity;
  out[i++] = m.visible ? 1 : 0;
  out[i++] = m.transparent ? 1 : 0;
  out[i++] = m.version;
  out[i++] = s.color ? s.color.r : -1;
  out[i++] = s.color ? s.color.g : -1;
  out[i++] = s.color ? s.color.b : -1;
  out[i++] = s.emissive ? s.emissive.r : -1;
  out[i++] = s.emissive ? s.emissive.g : -1;
  out[i++] = s.emissive ? s.emissive.b : -1;
  out[i++] = s.emissiveIntensity ?? -1;
  out[i++] = s.roughness ?? -1;
  out[i++] = s.metalness ?? -1;
  out[i++] = s.envMapIntensity ?? -1;
  out[i++] = s.map ? s.map.id : -1;
  out[i++] = s.emissiveMap ? s.emissiveMap.id : -1;
  out.length = i;
  return out;
}
const scratch: number[] = [];

// 같이 묶어도 되는 재질인가: 모든 설정이 같으면 같은 열쇠.
// 그림(map)이 없는 재질은 색이 달라도 같이 묶는다: 색을 꼭짓점마다 칠해 두고, 묶은 재질의 색은 흰색으로 둔다 (보이는 색은 같다)
function matKey(m: THREE.Material): string | null {
  if (!(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial) || (m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return null;
  if (!m.visible || m.transparent || m.blending !== THREE.NormalBlending || !m.depthWrite || !m.depthTest || !m.colorWrite) return null;
  if (m.onBeforeCompile !== baseCompile || m.alphaMap || m.wireframe || m.vertexColors) return null;
  const s = m as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
  const tex = (t: THREE.Texture | null | undefined) => (t ? t.id : -1);
  const color = s.map ? `${s.color.r},${s.color.g},${s.color.b}` : "v";
  const lit = s.emissive ? [s.emissive.r, s.emissive.g, s.emissive.b, s.emissiveIntensity, s.roughness, s.metalness, s.envMapIntensity].join(",") : "";
  return [
    m.type, color, lit, m.opacity, m.side, m.alphaTest, m.fog ? 1 : 0, m.toneMapped ? 1 : 0, m.polygonOffset ? `${m.polygonOffsetFactor}/${m.polygonOffsetUnits}` : 0,
    s.flatShading ? 1 : 0, tex(s.map), tex(s.emissiveMap), tex(s.envMap), tex(s.lightMap), tex(s.aoMap), tex(s.normalMap), tex(s.roughnessMap), tex(s.metalnessMap), tex(s.bumpMap), tex(s.specularMap),
    s.lightMapIntensity, s.aoMapIntensity, s.reflectivity, s.refractionRatio, s.combine, JSON.stringify(m.defines ?? {}),
  ].join("|");
}

function candidate(m: THREE.Object3D, scene: THREE.Scene): m is THREE.Mesh {
  const mesh = m as THREE.Mesh;
  if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if (Array.isArray(mesh.material) || !mesh.geometry || mesh.renderOrder !== 0 || mesh.layers.mask !== 1 || !mesh.frustumCulled) return false;
  if (mesh.onBeforeRender !== baseRender || mesh.morphTargetInfluences?.length || mesh.userData.noBatch) return false;
  const g = mesh.geometry;
  if (!g.attributes.position || !g.attributes.normal || !g.attributes.uv || g.attributes.position.count > MAX_VERTS) return false;
  if (Object.keys(g.morphAttributes).length || (g.attributes.position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  // 보이고, 누를 수 있는 것 아래가 아니고, 장면에 붙어 있다
  let o: THREE.Object3D | null = mesh;
  while (o) {
    if (!o.visible || hasHandlers(o)) return false;
    if (o === scene) return true;
    o = o.parent;
  }
  return false;
}

function chainOf(m: THREE.Object3D) {
  const out: THREE.Object3D[] = [];
  for (let o: THREE.Object3D | null = m; o; o = o.parent) out.push(o);
  return out;
}

function member(mesh: THREE.Mesh): Member {
  return { mesh, mat: mesh.material as THREE.Material, geo: mesh.geometry, matrix: Float64Array.from(mesh.matrixWorld.elements), look: look(mesh.material as THREE.Material), chain: chainOf(mesh) };
}

// 그 물체가 묶을 때 모습 그대로인가
function same(m: Member, scene: THREE.Scene) {
  const mesh = m.mesh;
  if (mesh.material !== m.mat || mesh.geometry !== m.geo || mesh.layers.mask !== 0) return false;
  const e = mesh.matrixWorld.elements;
  for (let i = 0; i < 16; i++) if (e[i] !== m.matrix[i]) return false;
  // 조상이 그대로이고 모두 보이는가 (장면에서 빠지거나 숨겨지면 푼다)
  const c = m.chain;
  for (let i = 0; i < c.length; i++) {
    const o = c[i];
    if (!o.visible && i > 0) return false;
    if (i < c.length - 1 ? o.parent !== c[i + 1] : o !== scene) return false;
  }
  if (!mesh.visible) return false;
  const l = look(m.mat, scratch);
  for (let i = 0; i < l.length; i++) if (l[i] !== m.look[i]) return false;
  return true;
}

function build(members: Member[]): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  const paint = !(members[0].mat as THREE.MeshBasicMaterial).map;
  for (const m of members) {
    let g = new THREE.BufferGeometry();
    g.setAttribute("position", m.geo.attributes.position.clone());
    g.setAttribute("normal", m.geo.attributes.normal.clone());
    g.setAttribute("uv", m.geo.attributes.uv.clone());
    if (m.geo.index) g.setIndex(m.geo.index.clone());
    else {
      const n = g.attributes.position.count;
      const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
      for (let i = 0; i < n; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    if (paint) {
      const c = (m.mat as THREE.MeshBasicMaterial).color;
      const n = g.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    }
    const mw = m.mesh.matrixWorld;
    g.applyMatrix4(mw);
    // 거울처럼 뒤집힌 물체는 면의 앞뒤가 바뀌므로 삼각형 순서를 돌려놓는다
    if (mw.determinant() < 0) {
      const a = g.index!.array;
      for (let i = 0; i < a.length; i += 3) {
        const t = a[i + 1];
        a[i + 1] = a[i + 2];
        a[i + 2] = t;
      }
    }
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  if (!merged) return null;
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  // 원래 재질을 복사해 쓴다 (원래 재질은 장면 코드가 그대로 갖고 있다)
  const mat = members[0].mat.clone() as THREE.MeshBasicMaterial;
  if (paint) {
    mat.color.setRGB(1, 1, 1);
    mat.vertexColors = true;
  }
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = "batched";
  mesh.matrixAutoUpdate = false;
  mesh.userData.noBatch = true;
  return mesh;
}

export type Batcher = { check: () => void; dispose: () => void; batches: () => number; members: () => number };

// 장면을 지켜볼 후보를 고른다. 지켜본 뒤 commit()으로 묶는다
export function prepare(scene: THREE.Scene) {
  if (OFF) return null;
  const watch: Member[] = [];
  scene.traverse((o) => {
    if (candidate(o, scene) && matKey(o.material as THREE.Material) !== null) watch.push(member(o));
  });
  return {
    commit(): Batcher {
      // 지켜보는 동안 움직이거나 바뀐 것은 뺀다
      const groups = new Map<string, Member[]>();
      const sphere = new THREE.Sphere();
      for (const w of watch) {
        const mesh = w.mesh;
        mesh.layers.mask = 0; // same()이 숨긴 상태를 기대하므로 잠시 맞춘다
        const ok = same(w, scene);
        mesh.layers.mask = 1;
        if (!ok || !candidate(mesh, scene)) continue;
        const key = matKey(w.mat);
        if (key === null) continue;
        if (!w.geo.boundingSphere) w.geo.computeBoundingSphere();
        sphere.copy(w.geo.boundingSphere!).applyMatrix4(mesh.matrixWorld);
        const cell = `${Math.floor(sphere.center.x / CELL)},${Math.floor(sphere.center.y / CELL)},${Math.floor(sphere.center.z / CELL)}`;
        const k = `${key}#${cell}`;
        const list = groups.get(k);
        if (list) list.push(w);
        else groups.set(k, [w]);
      }
      let batches: Batch[] = [];
      groups.forEach((list) => {
        if (list.length < 2) return;
        const mesh = build(list);
        if (!mesh) return;
        scene.add(mesh);
        list.forEach((m) => (m.mesh.layers.mask = 0));
        batches.push({ mesh, members: list });
      });
      const undo = (b: Batch) => {
        b.mesh.removeFromParent();
        b.mesh.geometry.dispose();
        (b.mesh.material as THREE.Material).dispose();
        b.members.forEach((m) => {
          if (m.mesh.layers.mask === 0) m.mesh.layers.mask = 1;
        });
      };
      return {
        // 매 프레임: 묶인 물체 중 하나라도 바뀌었으면 그 묶음을 풀어 원래대로 그린다
        check() {
          if (!batches.length) return;
          let changed = false;
          for (const b of batches) {
            if (b.members.every((m) => same(m, scene))) continue;
            undo(b);
            b.members = [];
            changed = true;
          }
          if (changed) batches = batches.filter((b) => b.members.length);
        },
        dispose() {
          batches.forEach(undo);
          batches = [];
        },
        batches: () => batches.length,
        members: () => batches.reduce((n, b) => n + b.members.length, 0),
      };
    },
  };
}
