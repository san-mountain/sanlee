import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { prepare } from '../src/explore/Batcher.ts';

function city() {
  const scene = new THREE.Scene();
  const boxes = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: i % 2 ? '#ff0000' : '#00ff00' }));
    m.position.set(i * 2, 0, 0);
    scene.add(m);
    boxes.push(m);
  }
  scene.updateMatrixWorld(true);
  return { scene, boxes };
}

test('static boxes of different colors are drawn as one, originals hidden', () => {
  const { scene, boxes } = city();
  const b = prepare(scene).commit();
  assert.equal(b.batches(), 1);
  assert.equal(b.members(), 4);
  assert.ok(boxes.every((m) => m.layers.mask === 0));
  const merged = scene.children.find((o) => o.name === 'batched');
  assert.ok(merged.material.vertexColors);
  // 색은 꼭짓점에 칠해져 있다
  const col = merged.geometry.attributes.color;
  const red = new THREE.Color('#ff0000');
  assert.ok(Math.abs(col.getX(col.count - 1) - red.r) < 1e-6);
  b.dispose();
  assert.ok(boxes.every((m) => m.layers.mask === 1));
  assert.equal(scene.children.filter((o) => o.name === 'batched').length, 0);
});

test('a member that moves, hides, changes color or leaves undoes its batch', () => {
  for (const change of [
    (m) => m.position.x += 1,
    (m) => (m.visible = false),
    (m) => m.material.color.set('#0000ff'),
    (m) => m.removeFromParent(),
  ]) {
    const { scene, boxes } = city();
    const b = prepare(scene).commit();
    change(boxes[2]);
    scene.updateMatrixWorld(true);
    b.check();
    assert.equal(b.batches(), 0);
    assert.ok(boxes.every((m) => m.layers.mask === 1));
  }
});

test('things moved while being watched, clickable, or transparent are left alone', () => {
  const { scene, boxes } = city();
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
  const tap = new THREE.Group();
  tap.__r3f = { eventCount: 1 };
  const button = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  tap.add(button);
  scene.add(glass, tap);
  scene.updateMatrixWorld(true);
  const w = prepare(scene);
  boxes[0].position.y = 3;
  scene.updateMatrixWorld(true);
  const b = w.commit();
  assert.equal(b.members(), 3);
  assert.equal(boxes[0].layers.mask, 1);
  assert.equal(glass.layers.mask, 1);
  assert.equal(button.layers.mask, 1);
});
