#!/usr/bin/env node
/**
 * Photos or a video of one piece of furniture -> a light .glb for Omnium Home 3D.
 *
 *   npm run furniture -- <photos folder | video | .obj | .glb> --name sofa [options]
 *
 * Steps (all on this machine; nothing is uploaded):
 *   1. photos/video -> textured OBJ with Apple Object Capture (macOS only; skipped for .obj/.glb input)
 *   2. textures shrunk to --texture px (macOS `sips`), then OBJ -> glTF
 *   3. cleaned up, simplified to --triangles and compressed (meshopt), base on the floor, centered
 *   4. written to <out>/<name>.glb, with its size added to <out>/index.json (the editor's model library)
 *
 * Options:
 *   --name <id>        file name (default: from the input)
 *   --out <dir>        output folder (default: ./models)
 *   --detail <level>   Object Capture detail: preview | reduced (default) | medium | full
 *   --frames <n>       frames taken from a video (default 60)
 *   --triangles <n>    triangle budget (default 20000)
 *   --texture <px>     largest texture side (default 1024)
 *   --up <axis>        fix a model lying down: x, -x, z or -z (rotates 90° so that axis points up)
 *   --turn <deg>       turn around the vertical axis, e.g. 90
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import obj2gltf from 'obj2gltf';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, simplify, weld, getBounds } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const here = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { out: 'models', detail: 'reduced', frames: 60, triangles: 20000, texture: 1024 };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) opts[a.slice(2)] = argv[++i];
    else rest.push(a);
  }
  opts.input = rest[0];
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.input) {
  console.error('usage: npm run furniture -- <photos folder | video | .obj | .glb> --name sofa [--out models]');
  process.exit(1);
}
const input = resolve(opts.input);
if (!existsSync(input)) throw new Error(`Not found: ${input}`);
const name = (opts.name ?? basename(input, extname(input))).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
const outDir = resolve(opts.out);
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'furniture-'));
const ext = extname(input).toLowerCase();

/** 1. Object Capture: photos/video -> OBJ (the Swift tool is compiled on first use) */
function capture() {
  if (process.platform !== 'darwin') throw new Error('Object Capture needs macOS. Pass an .obj or .glb made elsewhere instead.');
  const bin = join(here, '.build', 'capture');
  const src = join(here, 'capture.swift');
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(src).mtimeMs) {
    console.log('compiling Object Capture tool…');
    mkdirSync(dirname(bin), { recursive: true });
    execFileSync('xcrun', ['swiftc', '-O', src, '-o', bin], { stdio: 'inherit' });
  }
  const objDir = join(work, 'obj');
  execFileSync(bin, [input, objDir, opts.detail, String(opts.frames)], { stdio: 'inherit' });
  const obj = readdirSync(objDir).find((f) => f.endsWith('.obj'));
  if (!obj) throw new Error('Object Capture produced no model. Try more photos, all around the object, with even light.');
  return join(objDir, obj);
}

/** 2a. textures: largest side --texture px, JPEG (normal maps too: small loss, much lighter) */
function shrinkTextures(objPath) {
  if (process.platform !== 'darwin') return;
  const dir = dirname(objPath);
  const mtls = readdirSync(dir).filter((f) => f.endsWith('.mtl'));
  for (const f of readdirSync(dir).filter((x) => /\.(png|jpe?g|tiff?)$/i.test(x))) {
    const jpg = f.replace(/\.[^.]+$/, '.jpg');
    execFileSync('sips', ['-Z', String(opts.texture), '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', join(dir, f), '--out', join(dir, jpg)], { stdio: 'ignore' });
    for (const m of mtls) {
      const p = join(dir, m);
      writeFileSync(p, readFileSync(p, 'utf8').split(f).join(jpg));
    }
  }
}

async function toDocument(io) {
  if (ext === '.glb' || ext === '.gltf') return io.read(input);
  const objPath = ext === '.obj' ? input : capture();
  shrinkTextures(objPath);
  const glb = await obj2gltf(objPath, { binary: true });
  return io.readBinary(new Uint8Array(glb));
}

/** rotate the whole model: fix a model lying down (--up) and turn it (--turn) */
function orient(doc) {
  const rot = [];
  const half = Math.SQRT1_2;
  const up = { x: [0, 0, half, half], '-x': [0, 0, -half, half], z: [-half, 0, 0, half], '-z': [half, 0, 0, half] }[opts.up ?? ''];
  if (up) rot.push(up);
  if (opts.turn) {
    const a = (-Number(opts.turn) * Math.PI) / 360;
    rot.push([0, Math.sin(a), 0, Math.cos(a)]);
  }
  if (!rot.length) return;
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const q = rot.reduce((acc, r) => mul(r, acc), [0, 0, 0, 1]);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const pivot = doc.createNode('orient').setRotation(q);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    pivot.addChild(child);
  }
  scene.addChild(pivot);
}

/** base on the floor (y = 0), centered in x/z, so the card can place it by its footprint */
function ground(doc) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const { min, max } = getBounds(scene);
  const root = doc.createNode('furniture').setTranslation([-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2]);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    root.addChild(child);
  }
  scene.addChild(root);
  const b = getBounds(scene);
  return [b.max[0] - b.min[0], b.max[2] - b.min[2], b.max[1] - b.min[1]].map((v) => +v.toFixed(3));
}

function triangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return Math.round(n);
}

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await toDocument(io);
orient(doc);
const before = triangles(doc);
const ratio = Math.min(1, Number(opts.triangles) / Math.max(1, before));
await doc.transform(dedup(), weld(), ...(ratio < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.002 })] : []), prune());
const size = ground(doc);
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const file = `${name}.glb`;
const outFile = join(outDir, file);
await io.write(outFile, doc);

// model library for the editor: name, file and size as captured
const indexPath = join(outDir, 'index.json');
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { models: [] };
index.models = [...index.models.filter((m) => m.file !== file), { name: opts.name ?? name, file, size }].sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');

const kb = Math.round(statSync(outFile).size / 1024);
console.log(`\n${outFile}\n  ${triangles(doc)} triangles (was ${before}), ${kb} KB`);
console.log(`  size as captured: ${size[0]} × ${size[1]} × ${size[2]} m (width × depth × height). Set the real size in the editor if the scan is off.`);
