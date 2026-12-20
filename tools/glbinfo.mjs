// Prints a GLB's animations (name, length), skins (joints), meshes, materials and textures.
//   node tools/glbinfo.mjs file.glb [--bones]
import fs from 'node:fs';
const f = process.argv[2], bones = process.argv.includes('--bones');
const b = fs.readFileSync(f); const len = b.readUInt32LE(12); const j = JSON.parse(b.subarray(20, 20 + len).toString());
const acc = j.accessors || [];
console.log(`== ${f}  (${(b.length / 1e6).toFixed(1)} MB)  extensions: ${(j.extensionsUsed || []).join(', ') || '-'}`);
for (const a of j.animations || []) {
  let t = 0; for (const s of a.samplers) t = Math.max(t, acc[s.input]?.max?.[0] || 0);
  console.log(`  anim "${a.name}"  ${t.toFixed(2)} s  ${a.channels.length} channels`);
}
for (const s of j.skins || []) console.log(`  skin: ${s.joints.length} joints${bones ? ': ' + s.joints.map(i => j.nodes[i].name).join(', ') : ''}`);
let tris = 0;
for (const m of j.meshes || []) for (const p of m.primitives) { const c = p.indices != null ? acc[p.indices].count : acc[p.attributes.POSITION].count; tris += c / 3;
  console.log(`  mesh "${m.name}" mat=${j.materials?.[p.material]?.name} tris=${Math.round(c / 3)} attrs=${Object.keys(p.attributes).join(',')}`); }
console.log(`  total tris ${Math.round(tris)}`);
for (const m of j.materials || []) console.log(`  material "${m.name}" alpha=${m.alphaMode || 'OPAQUE'} ds=${!!m.doubleSided} maps=${['baseColorTexture'].filter(k => m.pbrMetallicRoughness?.[k]).concat(['normalTexture', 'occlusionTexture', 'emissiveTexture'].filter(k => m[k])).join(',')} ext=${Object.keys(m.extensions || {}).join(',')}`);
console.log(`  images ${(j.images || []).length}: ${(j.images || []).map(i => i.name || i.mimeType).join(', ')}`);
