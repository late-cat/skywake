// Frame pipeline (linear HDR until the last pass):
//  1. Opaque scene (sky, board, rider, coast) into rtOpaque, with a depth texture.
//  2. rtMain: copy rtOpaque's colour and depth, then draw the ocean (it refracts rtOpaque) and
//     anything transparent (spray, foam sprites).
//  3. Output to the screen: tone mapping, sRGB, a light vignette.
import * as THREE from 'three';

const quadVert = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Pipeline {
  constructor(renderer, { samples = 4, scale = 1 } = {}) {
    this.r = renderer; this.scale = scale; this.samples = samples;
    this.size = new THREE.Vector2();
    const opts = { type: THREE.HalfFloatType, samples, colorSpace: THREE.LinearSRGBColorSpace };
    this.rtOpaque = new THREE.WebGLRenderTarget(1, 1, { ...opts, depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
    this.rtMain = new THREE.WebGLRenderTarget(1, 1, { ...opts, depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
    this.overlay = new THREE.Scene();
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.PlaneGeometry(2, 2);
    this.copy = new THREE.Mesh(quad, new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: /* glsl */`uniform sampler2D tColor; uniform sampler2D tDepth; varying vec2 vUv;
        void main(){ gl_FragColor = texture(tColor, vUv); gl_FragDepth = texture(tDepth, vUv).r; }`,
      uniforms: { tColor: { value: null }, tDepth: { value: null } },
      depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth, toneMapped: false,
    }));
    this.copy.frustumCulled = false;
    this.copyScene = new THREE.Scene(); this.copyScene.add(this.copy);
    this.out = new THREE.Mesh(quad, new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: /* glsl */`uniform sampler2D tColor; uniform float uVignette; varying vec2 vUv;
        #include <common>
        void main(){
          vec4 c = texture(tColor, vUv);
          c.rgb = min(c.rgb, vec3(6e4));
          vec2 q = vUv - 0.5; c.rgb *= 1.0 - uVignette * dot(q, q) * 1.6;
          gl_FragColor = vec4(c.rgb, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (rand(vUv * 731.0) - 0.5) / 255.0;
        }`,
      uniforms: { tColor: { value: null }, uVignette: { value: 0.25 } },
      depthTest: false, depthWrite: false, toneMapped: true,
    }));
    this.out.frustumCulled = false;
    this.outScene = new THREE.Scene(); this.outScene.add(this.out);
    this.res = new THREE.Vector2(1, 1);
  }
  setSize(w, h) {
    /* internal resolution = CSS pixels x scale (dynamic resolution changes scale); the output pass upsamples */
    const W = Math.max(1, Math.round(w * this.scale)), H = Math.max(1, Math.round(h * this.scale));
    this.rtOpaque.setSize(W, H); this.rtMain.setSize(W, H); this.res.set(W, H);
  }
  /* ocean: an Ocean instance (its mesh is drawn in the overlay pass) */
  render(scene, camera, ocean, extras = []) {
    const r = this.r;
    if (ocean.mesh.parent !== this.overlay) this.overlay.add(ocean.mesh);
    for (const e of extras) if (e.parent !== this.overlay) this.overlay.add(e);
    ocean.uniforms.uScene.value = this.rtOpaque.texture;
    ocean.uniforms.uSceneDepth.value = this.rtOpaque.depthTexture;
    ocean.uniforms.uRes.value.copy(this.res);
    r.setRenderTarget(this.rtOpaque); r.clear(); r.render(scene, camera);
    this.copy.material.uniforms.tColor.value = this.rtOpaque.texture;
    this.copy.material.uniforms.tDepth.value = this.rtOpaque.depthTexture;
    r.setRenderTarget(this.rtMain); r.clear();
    const ac = r.autoClear; r.autoClear = false;
    r.render(this.copyScene, this.ortho);
    r.render(this.overlay, camera);
    r.autoClear = ac;
    this.out.material.uniforms.tColor.value = this.rtMain.texture;
    r.setRenderTarget(null); r.render(this.outScene, this.ortho);
  }
}
