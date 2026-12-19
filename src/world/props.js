// The level's set dressing: a beach with umbrellas, towels, deck chairs, a lifeguard tower, a beach bar and a
// crowd that cheers your stunts; a pier; palms on tropical islands and pine forests on the mountains (real
// meshes at three distances: full, lighter, and the fir pack's billboards far out); hot-air balloons drifting overhead; an
// airliner crossing high with contrails; a lighthouse on the point; a party yacht.
import * as THREE from 'three';
import { proto, cloneProto, glowTex } from './models.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909), (s ^= s >>> 16) >>> 0) / 4294967296); }

/* Trees: real meshes at three distances, swapped by camera distance (no flat cards):
     near  the full model (palms 2.3k tris, firs LOD1 3.5k)
     mid   a lighter copy (palms simplified, firs the artist's LOD2)
     far   firs only: the artist's own billboards (20 tris), lit and coloured like the tree
   Leaves are alpha-tested with alpha-to-coverage (smooth edges with MSAA, no shimmer) and sway in the wind. */
const PALM_IDS = [1, 5, 10, 14, 17, 20, 31];   /* 23 is a snapped palm with its crown on the ground: a bare stick from the sea */
const TREES = {
  palm: {
    variants: [...PALM_IDS.map(i => ({ near: ['palms', new RegExp(`^M_Palm_P2_${i}_`)], mid: ['palms_lod', new RegExp(`^M_Palm_P2_${i}_`)], h: 10 })),
      { near: ['palm_tall', null], mid: ['palm_tall_lod', null], h: 14 }],
    near: 170, mid: 2600, far: 0,
  },
  fir: {
    /* three.js turns the spaces in "Christmas tree_2_LOD1_..." into underscores */
    variants: [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => { const re = new RegExp(`^Christmas_tree_${i === 1 ? '' : i + '_'}LOD`); return { near: ['firs', re], mid: ['firs_lod', re], far: ['firs_far', re], h: 15 }; }),
      { near: ['spruce', null], mid: ['spruce_lod', null], far: null, h: 18 }],
    near: 150, mid: 650, far: 5200,
  },
};
const windU = { uWind: { value: 0 } };
function leafy(m) {
  if (m.userData.leafy) return m; m.userData.leafy = true;
  if (m.transparent || m.alphaTest > 0) { m.transparent = false; m.depthWrite = true; m.alphaTest = 0.5; m.alphaToCoverage = true; m.side = THREE.DoubleSide; }
  const leaf = m.alphaTest > 0;
  m.envMapIntensity = Math.min(m.envMapIntensity ?? 1, leaf ? 0.55 : 0.8);
  const frond = leaf && /leaf/i.test(m.name);   /* the palm fronds (their texture is a pale lime) */
  if (leaf) { m.roughness = Math.max(m.roughness ?? 1, 0.9); m.metalness = 0; m.envMapIntensity = frond ? 0.3 : 0.55; }
  if (m.normalMap && frond) m.normalScale.set(1.6, 1.6);   /* crisper rib and blade relief */
  for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) { t.anisotropy = 16; t.needsUpdate = true; }
  m.onBeforeCompile = sh => {
    sh.uniforms.uWind = windU.uWind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      /* far trees are drawn larger with range (up to 2.2x at 3.5 km): a lone fir a few pixels tall flickered, and without
         trees the far hills read flat */
      { vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; transformed *= 1.0 + 1.2 * smoothstep(700.0, 3500.0, distance(ip, cameraPosition)); }
      { float hh = max(transformed.y - 1.5, 0.0); float ph = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.11;
        transformed.x += sin(uWind * 1.3 + ph) * 0.010 * hh + sin(uWind * 3.1 + ph * 2.0 + transformed.y) * 0.02 * smoothstep(4.0, 9.0, hh);
        transformed.z += cos(uWind * 1.1 + ph) * 0.008 * hh; }
      #endif`);
    /* palm fronds: sample the texture a little sharper (alpha-to-coverage keeps the edges clean) and grade the
       pale lime toward a deep, saturated palm green, so near and far crowns read as green leaves, not pale blobs */
    if (frond) sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
      { vec4 tc = texture2D(map, vMapUv); vec3 c = tc.rgb; float lu = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(lu), c, 1.45) * vec3(0.66, 0.92, 0.5); diffuseColor *= vec4(c, tc.a); }
      #endif`);
    /* far away the GPU samples small mip copies of the leaf texture, where alpha averages out and the
       leaves fall under the cut-off: bare trunks. Lift alpha with the mip level so the crowns keep their coverage. */
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `#ifdef USE_MAP
      { vec2 ts = vec2(textureSize(map, 0)); vec2 ddx = dFdx(vMapUv * ts), ddy = dFdy(vMapUv * ts);
        float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
        diffuseColor.a *= 1.0 + lod * 0.3; }
      #endif
      #include <alphatest_fragment>`);
    /* leaves: thin and translucent, so sunlight glows through the fronds when you look toward the sun, and the
       shaded side keeps a little light instead of going flat dark */
    if (leaf) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      { vec3 L = directionalLights[0].direction; vec3 V = normalize(vViewPosition);
        float back = pow(clamp(dot(-V, L), 0.0, 1.0), 4.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.8, 1.0, 0.7) * directionalLights[0].color * (0.04 + 0.28 * back); }
      #endif`);
  };
  m.customProgramCacheKey = () => (frond ? 'leafy2' : leaf ? 'leafy1' : 'leafy0');
  return m;
}
class TreeSet {
  /* protos[v] = { near, mid, far } normalised models; mats[v] = instance matrices */
  constructor(group, kind, protos, mats) {
    this.cfg = TREES[kind]; this.vars = [];
    protos.forEach((P, v) => {
      const n = mats[v].length; if (!n) return;
      const arr = new Float32Array(n * 16); mats[v].forEach((m, i) => m.toArray(arr, i * 16));
      const bands = ['near', 'mid', 'far'].map(b => P[b] ? P[b].children.map(ch => {
        const im = new THREE.InstancedMesh(ch.geometry, leafy(ch.material), n); im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = b === 'near';
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); group.add(im); return im;
      }) : null);
      this.vars.push({ arr, n, bands });
    });
    this.last = null;
  }
  update(cam, force = false) {
    if (!force && this.last && Math.hypot(cam.x - this.last.x, cam.z - this.last.z) < 12) return;
    this.last = { x: cam.x, z: cam.z };
    const { near, mid, far } = this.cfg, n2 = near * near, m2 = mid * mid, f2 = far * far;
    for (const V of this.vars) {
      const cnt = [0, 0, 0], A = V.arr;
      for (let i = 0; i < V.n; i++) {
        const dx = A[i * 16 + 12] - cam.x, dz = A[i * 16 + 14] - cam.z, d2 = dx * dx + dz * dz;
        let b = d2 < n2 ? 0 : d2 < m2 ? 1 : d2 < f2 ? 2 : -1;
        if (b === 2 && !V.bands[2]) b = -1;
        if (b < 0) continue;
        for (const im of V.bands[b]) im.instanceMatrix.array.set(A.subarray(i * 16, i * 16 + 16), cnt[b] * 16);
        cnt[b]++;
      }
      V.bands.forEach((B, b) => B && B.forEach(im => { im.count = cnt[b]; im.instanceMatrix.needsUpdate = true; }));
    }
  }
}

export class Props {
  constructor(scene, renderer) { this.scene = scene; this.renderer = renderer; this.group = new THREE.Group(); this.group.name = 'props'; scene.add(this.group); this.crowd = []; this.balloons = []; this.jet = null; this.t = 0; this.lamp = null; this.forests = []; }
  clear() { this.group.clear(); this.crowd = []; this.balloons = []; this.jet = null; this.lamp = null; this.cheerT = 0; this.forests = []; }
  /* def: the level's PLAY entry; terrain: for heights; centre: the middle of the course (near meshes, far cards) */
  async setup(def, terrain, centre = { x: -30, z: 600 }) {
    this.clear(); const P = def.props || {}, jobs = []; this.terrain = terrain; this.centre = centre;
    const lands = (def.land || []).map(a => Array.isArray(a) ? { x: a[0], z: a[1], r: a[2], h: a[3], kind: a[4] } : a);
    if (P.palms) jobs.push(this.trees('palm', P.palms.map(i => lands[i]).filter(Boolean), 11));
    if (P.pines) jobs.push(this.trees('fir', P.pines.map(i => lands[i]).filter(Boolean), 23));
    if (P.beach) jobs.push(this.beach(lands[P.beach.island], P.beach));
    if (P.pier) jobs.push(this.pier(P.pier, lands[P.pier.island ?? P.beach?.island ?? -1]));
    if (P.balloons) jobs.push(this.addBalloons(P.balloons, centre));
    if (P.jet) jobs.push(this.addJet());
    if (P.lighthouse) this.lighthouse(P.lighthouse, lands);
    if (P.yacht) jobs.push(this.yacht(P.yacht));
    for (const L of lands) if (L.kind === 'cliff') jobs.push(this.boulders(L));
    if (terrain.sites?.length) jobs.push(this.houses(terrain.sites));
    await Promise.all(jobs);
  }
  ground(x, z) { return this.terrain.groundAt(x, z); }
  /* where the sand meets the water at this z, walking in from the course side toward the island centre */
  shoreAt(L, z, from = -1) {
    let x = L.x + from * L.r * 1.2;
    for (let i = 0; i < 400; i++) { const y = this.ground(x, z); if (y > 0.15) return { x, y }; x -= from * 1; }
    return null;
  }
  async trees(kind, lands, seed) {
    const R = rng(seed), isPalm = kind === 'palm', C = TREES[kind];
    const load = (spec, h) => spec ? proto(spec[0], { part: spec[1], axis: 'y', size: h, by: 'height' }) : Promise.resolve(null);
    const protos = (await Promise.all(C.variants.map(async V => ({ near: await load(V.near, V.h), mid: await load(V.mid, V.h), far: await load(V.far, V.h) })))).filter(P => P.near);
    if (!protos.length) return;
    const mats = protos.map(() => []), cap = isPalm ? 1500 : 16000;
    let total = 0;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), tilt = new THREE.Quaternion(), eu = new THREE.Euler();
    for (const L of lands) {
      const n = Math.round(clamp(L.r * L.r / (isPalm ? 200 : 260), 40, isPalm ? 900 : 5200));
      for (let i = 0; i < n * 3 && total < cap; i++) {
        const a = R() * Math.PI * 2, r = Math.sqrt(R()) * L.r * 0.97, x = L.x + Math.cos(a) * r, z = L.z + Math.sin(a) * r;
        const y = this.ground(x, z);
        if (isPalm ? (y < 1.2 || y > L.h * 0.6) : (y < 2.5 || y > L.h * 0.56)) continue;
        const sl = Math.hypot(this.ground(x + 2, z) - this.ground(x - 2, z), this.ground(x, z + 2) - this.ground(x, z - 2)) / 4;
        if (sl > (isPalm ? 0.55 : L.bake ? 0.72 : 0.9)) continue;   /* eroded slopes: no firs on the scree and faces */
        if (this.padOf(x, z) && (() => { const q = this.padOf(x, z); return Math.hypot(q[0] - x, q[1] - z) < q[2] + 2; })()) continue;   /* keep the hut's ground clear */
        if (!isPalm && R() > 1.08 - 1.5 * y / L.h) continue;   /* thinner forest higher up */
        if (isPalm && y > 6 && R() < 0.55) continue;            /* palms crowd the coast */
        const k = Math.floor(R() * protos.length), s = isPalm ? 0.7 + R() * 0.55 : 0.65 + R() * 0.75;
        q.setFromAxisAngle(up, R() * 6.28);
        if (isPalm) { eu.set((R() - 0.5) * 0.18, 0, (R() - 0.5) * 0.18); q.multiply(tilt.setFromEuler(eu)); }
        pos.set(x, y - 0.35 - sl * 1.4, z); sc.setScalar(s); m4.compose(pos, q, sc);   /* deeper on slopes: no floating trunks downhill */
        mats[k].push(m4.clone()); total++;
      }
    }
    const set = new TreeSet(this.group, kind, protos, mats); set.update(this.centre, true); this.forests.push(set);
  }
  /* fallen rock at the foot of the cliff walls, half in the sea */
  padOf(x, z) { return (this.terrain.pads || []).find(p => Math.hypot(p[0] - x, p[1] - z) < p[2] + 4); }
  /* boulders round the hut's rock shelf: half-buried along the rim and at the cabin's corners, so the shelf
     reads as rock with depth, not a smooth cut */
  async hutRocks(pad) {
    if (!pad) return;
    const ps = (await Promise.all([25, 27, 29, 31, 33, 35].map(i => proto('boulders', { part: new RegExp(`^Object_${i}$`), axis: 'y', size: 1, by: 'height' })))).filter(Boolean);
    if (!ps.length) return;
    const [px, pz, pr, , n = 20, big = 1] = pad, R = rng(px * 3 + pz), e = new THREE.Euler();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (R() - 0.5) * 0.25, rr = pr * (1.0 + R() * 0.35);   /* on the rim, clear of the door */
      const x = px + Math.cos(a) * rr, z = pz + Math.sin(a) * rr, s = (0.7 + R() * 1.5) * big;
      const o = cloneProto(ps[Math.floor(R() * ps.length)]);
      o.scale.set(s * (1 + R() * 0.6), s * (0.7 + R() * 0.5), s * (1 + R() * 0.6)); o.rotation.copy(e.set((R() - 0.5) * 0.4, R() * 6.28, (R() - 0.5) * 0.4));
      o.position.set(x, this.ground(x, z) - s * (0.35 + R() * 0.25), z);
      o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); this.group.add(o);
    }
  }
  async boulders(L) {
    /* the light copy (about a quarter of the triangles): there are 90 of them per headland, never seen up close */
    const ps = (await Promise.all([25, 27, 29, 31, 33, 35].map(i => proto('boulders_lo', { part: new RegExp(`^Object_${i}$`), axis: 'y', size: 1, by: 'height' })))).filter(Boolean);
    if (!ps.length) return;
    const R = rng(L.x * 7 + 13), mats = ps.map(() => []), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 90; i++) {
      const a = R() * Math.PI * 2; let rr = L.r * 0.75, x = 0, z = 0;
      for (let k = 0; k < 120; k++) { x = L.x + Math.cos(a) * rr; z = L.z + Math.sin(a) * rr; if (this.ground(x, z) < 0.3) break; rr += 1.5; }
      const s = 2.2 + R() * R() * 7, out = R() * 9;
      x += Math.cos(a) * out; z += Math.sin(a) * out;
      q.setFromEuler(e.set((R() - 0.5) * 0.5, R() * 6.28, (R() - 0.5) * 0.5));
      m4.compose(new THREE.Vector3(x, -s * (0.25 + R() * 0.3), z), q, new THREE.Vector3(s * (1 + R() * 0.7), s, s * (1 + R() * 0.7)));
      mats[Math.floor(R() * ps.length)].push(m4.clone());
    }
    ps.forEach((p, k) => { if (!mats[k].length) return; for (const ch of p.children) { const im = new THREE.InstancedMesh(ch.geometry, ch.material, mats[k].length); mats[k].forEach((m, i) => im.setMatrixAt(i, m)); im.receiveShadow = true; this.group.add(im); } });
  }
  /* houses on the plots the terrain levelled for them (cabins on the lake shores, cottages on the cliff tops) */
  async houses(sites) {
    for (const st of sites) {
      const p = await proto(st.model); if (!p) continue;
      const o = cloneProto(p); o.position.set(st.x, st.y - 0.12, st.z); o.rotation.y = st.yaw;
      o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      this.group.add(o);
    }
  }
  async beach(L, B) {
    if (!L) return;
    const R = rng(77);
    const [umb, chair, towel, ball, guard, bar, ...people] = await Promise.all([
      proto('beach_kit', { part: /^Beach umbrella/, axis: 'y', size: 2.6 }), proto('beach_kit', { part: /^Beach chair/, axis: 'y', size: 0.95 }), proto('beach_kit', { part: /^Beach towel/, axis: 'z', size: 1.8, by: 'len' }), proto('beach_kit', { part: /^Beach ball/, axis: 'y', size: 0.4 }),
      proto('lifeguard'), proto('beach_bar'), proto('beach_wave'), proto('beach_stand'), proto('beach_kid'), proto('beach_lie'), proto('beach_sit2'), proto('beach_couple', { axis: 'y', size: 1.8 })]);
    const crowd = people.filter(Boolean);
    const place = (p, x, z, yaw, lift = 0) => { if (!p) return null; const pd = this.padOf(x, z); if (pd && Math.hypot(pd[0] - x, pd[1] - z) < pd[2] + 1) return null; const o = cloneProto(p); o.position.set(x, this.ground(x, z) + lift, z); o.rotation.y = yaw; this.group.add(o); return o; };
    const span = B.z1 - B.z0, mid = (B.z0 + B.z1) / 2;
    let made = 0;
    for (let z = B.z0; z <= B.z1; z += 9 + R() * 6) {
      const sh = this.shoreAt(L, z); if (!sh) continue;
      /* a few metres up the sand from the waterline */
      let x = sh.x + 3 + R() * 4; for (let i = 0; i < 12 && this.ground(x, z) < 0.5; i++) x += 1;
      const face = -Math.PI / 2 + (R() - 0.5) * 0.7;   /* look out to sea (-X) */
      if (Math.abs(z - mid) < 8 && guard) { place(guard, x + 6, z, -Math.PI / 2); continue; }
      if (z > B.z1 - span * 0.12 && bar && !this.barPlaced) { this.barPlaced = true; place(bar, x + 10, z, -Math.PI / 2 + 0.3); }
      const kind = R();
      if (kind < 0.55) { place(umb, x + 1.2, z + 0.5, R() * 6); place(towel, x + 0.4, z - 0.4, face + Math.PI / 2, 0.02); if (R() < 0.6) place(chair, x + 1.5, z - 1.4, face + Math.PI / 2); }
      if (R() < 0.3 && ball) place(ball, x - 1.2, z + 2, 0, 0.18);
      /* people: source figures face +X, so turn them half round to look at the water */
      const nP = 1 + Math.floor(R() * 2.4);
      for (let i = 0; i < nP && crowd.length && made < (B.crowd || 16) * 2; i++) {
        const p = crowd[Math.floor(R() * crowd.length)], px = x - 0.8 + R() * 2.4, pz = z + (R() - 0.5) * 4;
        const o = place(p, px, pz, Math.PI + (R() - 0.5) * 0.8);
        if (o) { this.crowd.push({ o, y0: o.position.y, ph: R() * 9, hop: 0 }); made++; }
      }
    }
  }
  async pier(cfg, L) {
    /* a weathered stilt house with its jetty: on a beach it stands in the shallows with the jetty out to sea;
       on the lake it stands where the level puts it (the plain wooden dock is the fallback) */
    {
      const p = await proto('dockhouse');
      if (p) {
        const o = cloneProto(p); let x = cfg.x, z = cfg.z;
        /* the loose ramp planks under the house read as broken boards: leave them out */
        for (const m of [...o.children]) if (/Stairs|BackIn/.test(m.material?.name || '')) o.remove(m);
        /* and the dark cloths hanging off the porch read as black slanted boards: leave them and their rope out
           (only the small pieces: the same cloth material also skins part of the roof) */
        for (const m of [...o.children]) { const n = m.material?.name || ''; if (!m.geometry) continue; m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox;
          if (/RSideRope/.test(n) || (/RSideCloths/.test(n) && b.max.x - b.min.x < 2)) o.remove(m); }
        let yaw = L ? Math.PI / 2 : (cfg.yaw ?? 0), y = -0.7;
        if (L && cfg.island != null && cfg.yaw != null) { yaw = cfg.yaw; }
        else if (L && cfg.island != null) {
          /* a lake islet: walk round it, take the gentlest bit of shore, and stand the house there with its back
             on the rock and only the jetty reaching over the water */
          let best = null;
          for (let i = 0; i < 64; i++) {
            const a = i / 64 * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
            let r = L.r * 1.4, hit = null;
            for (; r > 0; r -= 0.5) if (this.ground(L.x + dx * r, L.z + dz * r) > 0.15) { hit = r; break; }
            if (hit == null) continue;
            const inland = this.ground(L.x + dx * (hit - 9), L.z + dz * (hit - 9));
            if (!best || inland < best.h) best = { h: inland, dx, dz, r: hit };
          }
          if (best) {
            yaw = Math.atan2(-best.dx, -best.dz);   /* local -z (the jetty) points away from the islet */
            /* step out from the waterline until the rock under the whole floor is below the deck: the house then
               stands at the foot of the rock, back to the shore, stilts in the shallows */
            const under = (px, pz) => { let g = -9; for (let u = -4; u <= 4; u += 2) for (let v = -4; v <= 4; v += 2) g = Math.max(g, this.ground(px + u, pz + v)); return g; };
            for (let d = 0; d <= 14; d += 0.5) { x = L.x + best.dx * (best.r + d); z = L.z + best.dz * (best.r + d); if (under(x, z) < 0.9) break; }
          }
        } else { const sh = L ? this.shoreAt(L, z) : null; if (sh) x = sh.x - 11; }
        /* the loader centres it and stands its lowest point (the stilt feet) on y 0: sink the feet 0.7 m so the
           deck stands about 1.3 m clear of the water; its local -z (the jetty) points out to sea */
        o.position.set(x, y, z); o.rotation.y = yaw; o.userData.dock = true; o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); this.group.add(o);
        if (L && cfg.island != null && cfg.yaw != null) {
          /* on the level's rock shelf: seat the lowest floor decks on the ground (stilt feet go into the rock),
             so no gap shows under the platform */
          /* on land it is a cabin, not a stilt house: drop the low outer decks and the jetty (flat boards lying on
             the rock read as painted roads), stand the main floor just on the shelf, and bury the stilts */
          let top = -Infinity; for (const m of o.children) if (/FlrCrrdr/.test(m.material?.name || '') && m.geometry?.boundingBox) top = Math.max(top, m.geometry.boundingBox.max.y);
          for (const m of [...o.children]) if (m.geometry?.boundingBox && m.geometry.boundingBox.max.y < top - 0.4) o.remove(m);
          o.updateMatrixWorld(true); let fy = Infinity; const bx = new THREE.Box3();
          for (const m of o.children) if (/FlrCrrdr/.test(m.material?.name || '')) fy = Math.min(fy, bx.setFromObject(m).min.y);
          if (isFinite(fy)) o.position.y += this.ground(x, z) + 0.12 - fy;
          await this.hutRocks(cfg.pad || this.padOf(x, z));
        }
        return;
      }
    }
    const p = await proto('pier'); if (!p) return;
    const o = cloneProto(p);
    let x = cfg.x, z = cfg.z;
    if (L) { const sh = this.shoreAt(L, z); if (sh) x = sh.x - 10; }
    o.position.set(x, -2.2, z); o.rotation.y = cfg.yaw ?? -Math.PI / 2; this.group.add(o);
  }
  async addBalloons(n, c) {
    const R = rng(5);
    const variants = (await Promise.all([proto('balloons_a', { part: /_1_/, axis: 'y', size: 24 }), proto('balloons_a', { part: /_2_/, axis: 'y', size: 22 }), proto('balloons_a', { part: /_3_/, axis: 'y', size: 23 }), proto('balloon_b')])).filter(Boolean);
    if (!variants.length) return;
    for (let i = 0; i < n; i++) {
      const o = cloneProto(variants[i % variants.length]);
      const a = R() * Math.PI * 2, r = 220 + R() * 520;
      const b = { o, x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r, y: 90 + R() * 170, ph: R() * 9, vx: 2.2 + R() * 1.6, vz: 0.8 * (R() - 0.5), cx: c.x, cz: c.z, yy: null, sz: o.userData.size?.y || 24 };
      const fl = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: 0xffa040, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); fl.scale.setScalar(2.2); fl.position.y = o.userData.size.y * 0.2; o.add(fl); b.fl = fl;
      this.group.add(o); this.balloons.push(b);
    }
  }
  async addJet() {
    const p = await proto('airliner'); if (!p) return;
    const o = cloneProto(p); o.traverse(m => { if (m.isMesh) m.castShadow = false; });
    /* contrails: two long soft ribbons behind the engines, fading toward the tail end */
    const c = document.createElement('canvas'); c.width = 16; c.height = 256; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.05, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 16, 256);
    const tex = new THREE.CanvasTexture(c);
    for (const sx of [-1, 1]) {
      const pg = new THREE.PlaneGeometry(3.5, 900); pg.translate(0, -450, 0); pg.rotateX(-Math.PI / 2); pg.rotateZ(0);
      const trail = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.75, side: THREE.DoubleSide, fog: false }));
      trail.position.set(sx * 9, 2, -20); trail.rotation.x = 0; o.add(trail);
    }
    this.group.add(o); this.jet = { o, t: 40 + Math.random() * 20 };
  }
  lighthouse(cfg, lands = []) {
    /* stand it on the nearest land: walk from the given point toward that land's centre until the ground is dry */
    let x = cfg.x, z = cfg.z;
    const L = lands.filter(l => l.h > 10).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
    /* the footprint (tower ring and keeper's house) must be on firm, nearly level ground: round 8, the first dry
       point was on the cliff face, so the seaward half of the base hung in the air over the boulders */
    const foot = (px, pz) => {
      const hs = [];
      for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; hs.push(this.ground(px + Math.cos(a) * 3.6, pz + Math.sin(a) * 3.6)); }
      for (const [ox, oz] of [[1.5, -2.6], [8.6, -2.6], [1.5, 2.6], [8.6, 2.6], [5, 0]]) hs.push(this.ground(px + ox, pz + oz));
      return { lo: Math.min(...hs), hi: Math.max(...hs) };
    };
    if (L) {
      for (let i = 0; i < 300 && this.ground(x, z) < 6; i++) { const d = Math.hypot(L.x - x, L.z - z) || 1; x += (L.x - x) / d * 2; z += (L.z - z) / d * 2; }
      let best = null;
      for (let i = 0; i < 120; i++) {
        const f = foot(x, z), sc = f.hi - f.lo + (f.lo < 8 ? 10 : 0);
        if (!best || sc < best.sc) best = { x, z, sc };
        if (f.lo >= 8 && f.hi - f.lo < 1.2 && i > 3) break;   /* a few metres back from the edge, on the level top */
        const d = Math.hypot(L.x - x, L.z - z) || 1; if (d < 4) break; x += (L.x - x) / d * 1.5; z += (L.z - z) / d * 1.5;
      }
      x = best.x; z = best.z;
    }
    cfg = { x, z };
    const g = new THREE.Group(); const F = foot(cfg.x, cfg.z), y0 = F.lo + 0.5;
    /* a stone footing under the tower and the house, sunk into the rock: never a gap under either */
    const stone = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.92 });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.9, 8, 40), stone); plinth.position.y = -3.6; plinth.receiveShadow = true; g.add(plinth);
    const hplinth = new THREE.Mesh(new THREE.BoxGeometry(7.6, 8, 5.6), stone); hplinth.position.set(5, -3.6, 0); hplinth.receiveShadow = true; g.add(hplinth);
    const white = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.6 }), red = new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.55 }), dark = new THREE.MeshStandardMaterial({ color: 0x1c2024, roughness: 0.4, metalness: 0.6 });
    for (let i = 0; i < 5; i++) { const r0 = 3.2 - i * 0.38, r1 = 3.2 - (i + 1) * 0.38; const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 4.4, 40), i % 2 ? red : white); m.position.y = 2.2 + i * 4.4; m.castShadow = true; g.add(m); }
    const gal = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.3, 40), dark); gal.position.y = 22.2; g.add(gal);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.2, 24), new THREE.MeshPhysicalMaterial({ color: 0xfff4d0, emissive: 0xffd88a, emissiveIntensity: 2.5, roughness: 0.1, transmission: 0.2 })); lamp.position.y = 23.5; g.add(lamp);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.6, 24), red); roof.position.y = 25.4; g.add(roof);
    const house = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 5), white); house.position.set(5, 1.6, 0); g.add(house);
    const hroof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 4.4, 2, 4, 1), red); hroof.rotation.y = Math.PI / 4; hroof.scale.set(1.15, 1, 0.8); hroof.position.set(5, 4.2, 0); g.add(hroof);
    /* no beam: a lit shaft is not visible at golden hour, and seen end-on its cone read as a floating white ring
       (owner, round 7c); the lantern glows */
    const beam = new THREE.Group(); beam.position.y = 23.5; g.add(beam);
    g.position.set(cfg.x, y0, cfg.z); this.group.add(g); this.lamp = beam; this.lightPos = { x: cfg.x, y: y0, z: cfg.z, lo: F.lo, hi: F.hi };
  }
  async yacht(cfg) {
    const [b, w, s, c] = await Promise.all([proto('sailboat', { size: 16 }), proto('beach_wave'), proto('beach_stand'), proto('beach_couple', { axis: 'y', size: 1.8 })]);
    if (!b) return;
    const o = cloneProto(b); o.position.set(cfg.x, -1.1, cfg.z); o.rotation.y = 0.9; this.group.add(o);
    [w, s, c].filter(Boolean).forEach((p, i) => { const q = cloneProto(p); q.position.set((i - 1) * 1.1, 1.75, -1 + i * 0.9); q.rotation.y = Math.PI * 0.75; o.add(q); this.crowd.push({ o: q, y0: q.position.y, ph: i * 2, hop: 0 }); });
    this.yachtObj = o;
  }
  /* the crowd jumps and waves for a stunt or a finish */
  cheer(x, z, range = 260) { for (const c of this.crowd) { const p = c.o.getWorldPosition(new THREE.Vector3()); if (Math.hypot(p.x - x, p.z - z) < range) c.hop = 1.6 + Math.random() * 0.6; } }
  update(dt, field, cam) {
    this.t += dt; windU.uWind.value = this.t;
    for (const f of this.forests) f.update(cam);
    for (const c of this.crowd) {
      c.hop = Math.max(0, c.hop - dt);
      const j = c.hop > 0 ? Math.abs(Math.sin((c.hop + c.ph) * 9)) * 0.22 : 0;
      c.o.position.y = c.y0 + j; c.o.rotation.z = Math.sin(this.t * 0.9 + c.ph) * 0.025 + (c.hop > 0 ? Math.sin(this.t * 14 + c.ph) * 0.05 : 0);
    }
    for (const b of this.balloons) {
      /* drift on the wind; past 1.1 km downwind, come back in from upwind */
      b.x += b.vx * dt; b.z += b.vz * dt;
      if (b.x - b.cx > 1100) { b.x = b.cx - 1100; b.yy = null; }
      /* like a pilot: stay well above any ground under the envelope or a little ahead of it (never in a hill) */
      if (!b.gT || (b.gT -= dt) <= 0) {
        b.gT = 0.5; let g = 0;
        for (const [ox, oz] of [[0, 0], [14, 0], [-14, 0], [0, 14], [0, -14], [45, 0], [90, 0]]) g = Math.max(g, this.ground(b.x + ox, b.z + oz));
        b.floor = g + b.sz * 0.15 + 35;
      }
      const want = Math.max(b.y + Math.sin(this.t * 0.11 + b.ph) * 14 + Math.sin(this.t * 0.31 + b.ph * 2) * 4, b.floor || 0);
      b.yy = b.yy === null ? want : b.yy + (want - b.yy) * (1 - Math.exp(-dt * (want > b.yy ? 0.6 : 0.15)));
      if (b.floor && b.yy < b.floor - 20) b.yy = b.floor - 20;
      b.o.position.set(b.x, b.yy, b.z); b.o.rotation.y = this.t * 0.03 + b.ph;
      b.o.rotation.z = Math.sin(this.t * 0.5 + b.ph) * 0.025; b.o.rotation.x = Math.sin(this.t * 0.37 + b.ph * 1.3) * 0.02;
      b.fl.material.opacity = Math.random() < 0.08 ? 1 : b.fl.material.opacity * 0.9 + 0.02;
    }
    if (this.jet) {
      const J = this.jet; J.t += dt;
      if (J.t > 60) { J.t = 0; const a = Math.random() * Math.PI * 2; J.dir = a; J.from = new THREE.Vector3(cam.x + Math.cos(a) * 5000, 950 + Math.random() * 300, cam.z + Math.sin(a) * 5000 + 800); }
      if (J.from) {
        const v = 210, p = J.from.clone().add(new THREE.Vector3(-Math.cos(J.dir) * v * J.t, 0, -Math.sin(J.dir) * v * J.t));
        J.o.position.copy(p); J.o.rotation.y = Math.atan2(-Math.cos(J.dir), -Math.sin(J.dir)); J.o.visible = J.t < 50;
      } else J.o.visible = false;
    }
    if (this.lamp) this.lamp.rotation.y = this.t * 0.6;
  }
}
