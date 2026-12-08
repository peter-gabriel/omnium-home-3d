import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { FurnitureConfig } from './types';

/**
 * Móveis 3D: modelos GLB (gerados de fotos, de um scan ou de qualquer editor 3D) colocados nos cômodos.
 * Cada URL é baixada uma vez; cada móvel na planta é um clone com seus próprios materiais (para esmaecer junto do piso).
 */

/** cor dos móveis no visual "maquete": neutra, combina com as paredes */
export const MAQUETE_COLOR = '#e4ded4';

let loader: GLTFLoader | undefined;
const cache = new Map<string, Promise<THREE.Object3D>>();

function getLoader() {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

/** baixa (uma vez) e devolve o modelo original, com a base no chão e centrado em x/z */
export function loadModel(url: string): Promise<THREE.Object3D> {
  let p = cache.get(url);
  if (!p) {
    p = getLoader()
      .loadAsync(url)
      .then((gltf) => normalize(gltf.scene));
    // falhou: deixa tentar de novo depois (ex.: arquivo ainda sendo copiado)
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/** centro em x/z = 0 e base em y = 0, para posicionar e escalar com facilidade */
function normalize(root: THREE.Object3D): THREE.Object3D {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const wrap = new THREE.Group();
  if (box.isEmpty()) return wrap;
  const c = box.getCenter(new THREE.Vector3());
  root.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  wrap.add(root);
  wrap.updateMatrixWorld(true);
  return wrap;
}

/** tamanho do modelo como está no arquivo: [largura (x), profundidade (z), altura (y)] em metros */
export function modelSize(model: THREE.Object3D): [number, number, number] {
  const s = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  return [s.x, s.z, s.y];
}

/**
 * Monta um móvel pronto para entrar na cena, em coordenadas do piso (x, 0, y da planta).
 * Os materiais são sempre novos (clonados ou trocados) e vão em `mats`, para esmaecer junto com o piso.
 */
export function placeFurniture(model: THREE.Object3D, f: FurnitureConfig, look: 'maquete' | 'real', mats: THREE.Material[]) {
  const obj = model.clone(true);
  const maquete = new THREE.MeshStandardMaterial({ color: MAQUETE_COLOR, roughness: 0.85 });
  if (look === 'maquete') mats.push(maquete);
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    m.userData.cast = true;
    if (look === 'maquete') m.material = maquete;
    else {
      const list = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => {
        const c = x.clone();
        mats.push(c);
        return c;
      });
      m.material = Array.isArray(m.material) ? list : list[0];
    }
  });
  const [w, d, h] = modelSize(model);
  const holder = new THREE.Group();
  holder.add(obj);
  if (f.size) {
    // estica para as medidas reais informadas (o scan por fotos nem sempre sai em escala)
    obj.scale.set(f.size[0] / (w || 1), f.size[2] / (h || 1), f.size[1] / (d || 1));
  }
  holder.position.set(f.pos[0], 0, f.pos[1]);
  // planta: y para baixo e giro horário; no 3D isso é girar no sentido contrário em torno de y
  holder.rotation.y = -THREE.MathUtils.degToRad(f.rotation ?? 0);
  holder.userData = { kind: 'furniture' };
  return holder;
}

/** caixa no lugar do móvel quando o modelo não carrega: o layout continua visível */
export function placeholderFurniture(f: FurnitureConfig, mats: THREE.Material[]) {
  const [w, d, h] = f.size ?? [0.6, 0.6, 0.6];
  const mat = new THREE.MeshStandardMaterial({ color: '#b9b2a6', roughness: 0.9 });
  mats.push(mat);
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), mat);
  box.castShadow = box.receiveShadow = true;
  box.userData.cast = true;
  box.position.set(f.pos[0], 0, f.pos[1]);
  box.rotation.y = -THREE.MathUtils.degToRad(f.rotation ?? 0);
  return box;
}
