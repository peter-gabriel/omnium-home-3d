import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MAQUETE_COLOR, modelSize, placeFurniture, placeholderFurniture } from '../src/furniture';

/** a 4 × 1.6 × 1.8 box (width x, height y, depth z), already with its base on the floor and centered */
function model() {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 1.6, 1.8).translate(0, 0.8, 0), new THREE.MeshStandardMaterial({ color: '#336699' }));
  g.add(mesh);
  return g;
}

function worldSize(o: THREE.Object3D) {
  o.updateMatrixWorld(true);
  const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
  return [+s.x.toFixed(3), +s.z.toFixed(3), +s.y.toFixed(3)];
}

describe('furniture', () => {
  it('measures width, depth and height', () => {
    expect(modelSize(model()).map((v) => +v.toFixed(3))).toEqual([4, 1.8, 1.6]);
  });

  it('stretches the model to the real size and places it on the plan', () => {
    const obj = placeFurniture(model(), { model: 'x.glb', pos: [3, 4], size: [2.1, 0.9, 0.85] }, 'real', []);
    expect(worldSize(obj)).toEqual([2.1, 0.9, 0.85]);
    expect([obj.position.x, obj.position.y, obj.position.z]).toEqual([3, 0, 4]);
  });

  it('turns clockwise on the plan: a 90° turn swaps width and depth', () => {
    const obj = placeFurniture(model(), { model: 'x.glb', pos: [0, 0], size: [2, 1, 1], rotation: 90 }, 'real', []);
    expect(worldSize(obj)).toEqual([1, 2, 1]);
    // clockwise on screen: the model's right side (+x) turns to face down (+y of the plan, +z in 3D)
    const p = new THREE.Vector3(1, 0, 0).applyMatrix4(obj.matrixWorld);
    expect(+p.x.toFixed(3)).toBe(0);
    expect(+p.z.toFixed(3)).toBe(1);
  });

  it('uses one neutral material in the maquete look and fresh copies in the real look', () => {
    const src = model();
    const maqMats: THREE.Material[] = [];
    placeFurniture(src, { model: 'x.glb', pos: [0, 0] }, 'maquete', maqMats);
    expect(maqMats).toHaveLength(1);
    expect('#' + (maqMats[0] as THREE.MeshStandardMaterial).color.getHexString()).toBe(MAQUETE_COLOR);
    const realMats: THREE.Material[] = [];
    placeFurniture(src, { model: 'x.glb', pos: [0, 0] }, 'real', realMats);
    const original = (src.children[0] as THREE.Mesh).material;
    expect(realMats).toHaveLength(1);
    expect(realMats[0]).not.toBe(original);
  });

  it('shows a box of the right size when the model does not load', () => {
    const box = placeholderFurniture({ model: 'missing.glb', pos: [1, 2], size: [1.2, 0.5, 0.75] }, []);
    expect(worldSize(box)).toEqual([1.2, 0.5, 0.75]);
  });
});
