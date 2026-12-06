/**
 * Luminous Protection Core — original procedural artwork for Hedgora.
 * Crystalline energy core · organic rim-lit membranes · fibre-optic threads · particles.
 * Loaded lazily; the page never waits on it.
 */
import type * as THREE_NS from 'three';

type Three = typeof THREE_NS;
export interface CoreOptions {
  animate: boolean;
  light: boolean;
  variant: 'hero' | 'access';
  onReady?: () => void;
  /** Called once when a full-quality animation runs too slowly on this device. The caller remounts with light = true. */
  onSlow?: () => void;
}

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const MEMBRANE_VERT = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform float uFreq; uniform float uSpeed; uniform float uSeed;
varying vec3 vN; varying vec3 vV; varying float vNoise;
${NOISE}
float field(vec3 p){
  return snoise(p*uFreq + vec3(uSeed, uTime*uSpeed, -uTime*uSpeed*0.6))*uAmp
       + snoise(p*uFreq*2.3 + vec3(-uTime*uSpeed*0.8, uSeed*1.7, 0.0))*uAmp*0.28;
}
vec3 displace(vec3 p){ vec3 n=normalize(p); return p + n*field(n); }
void main(){
  vec3 p=position; vec3 n=normalize(p);
  vec3 t1=normalize(cross(n, abs(n.y)<0.99?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0)));
  vec3 t2=normalize(cross(n,t1));
  float r=length(p); float e=0.012;
  vec3 d0=displace(p); vec3 d1=displace(normalize(p+t1*e)*r); vec3 d2=displace(normalize(p+t2*e)*r);
  vec3 dn=normalize(cross(d1-d0,d2-d0));
  if(dot(dn,n)<0.0) dn=-dn;
  vNoise=field(n);
  vec4 mv=modelViewMatrix*vec4(d0,1.0);
  vN=normalize(normalMatrix*dn); vV=normalize(-mv.xyz);
  gl_Position=projectionMatrix*mv;
}`;

const MEMBRANE_FRAG = /* glsl */ `
uniform vec3 uColor; uniform vec3 uDeep; uniform float uIntensity; uniform float uBreath;
varying vec3 vN; varying vec3 vV; varying float vNoise;
void main(){
  float f=1.0-abs(dot(normalize(vN),normalize(vV)));
  float rim=pow(f,3.2);
  float body=pow(f,1.2)*0.06;
  float striae=smoothstep(0.86,1.0,sin(vNoise*70.0))*0.10*f;
  vec3 col=mix(uDeep,uColor,smoothstep(0.15,0.85,f));
  col=mix(col,vec3(0.94,0.97,1.0),pow(rim,2.0));
  float a=(rim*0.9+body+striae)*uIntensity*uBreath;
  gl_FragColor=vec4(col*a,a);
}`;

const CORE_VERT = /* glsl */ `
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); vP=mv.xyz; gl_Position=projectionMatrix*mv; }`;
const CORE_FRAG = /* glsl */ `
uniform float uBreath; uniform vec3 uColor;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  float facing=abs(dot(normalize(vN),normalize(vV)));
  float inner=pow(facing,2.4);
  float rim=pow(1.0-facing,2.0)*0.55;
  vec3 col=mix(uColor,vec3(1.0),inner);
  float a=(inner*0.55+rim)*uBreath;
  gl_FragColor=vec4(col*a,a);
}`;
const CRYSTAL_FRAG = /* glsl */ `
uniform float uBreath; varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  vec3 n=normalize(cross(dFdx(vP),dFdy(vP)));
  float facet=pow(abs(dot(n,normalize(vec3(0.4,0.7,0.6)))),6.0);
  float rim=pow(1.0-abs(dot(n,normalize(vV))),3.0);
  float a=(facet*0.6+rim*0.35)*uBreath;
  vec3 col=mix(vec3(0.70,0.87,1.0),vec3(1.0),facet);
  gl_FragColor=vec4(col*a,a);
}`;

const FIBER_VERT = /* glsl */ `
attribute float aT; attribute float aSeed; attribute float aTail;
uniform float uTime;
varying float vA; varying float vPulse; varying float vTail;
void main(){
  float speed=0.06+fract(aSeed*7.13)*0.08;
  float d=fract(aT*0.9 - uTime*speed + aSeed);
  vPulse=pow(max(0.0,1.0-abs(d-0.5)*16.0),2.0);
  float ends=smoothstep(0.0,0.12,aT)*smoothstep(1.0,0.82,aT);
  vA=ends*(0.10+fract(aSeed*3.7)*0.20);
  vTail=aTail;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`;
const FIBER_FRAG = /* glsl */ `
uniform float uBreath;
varying float vA; varying float vPulse; varying float vTail;
void main(){
  vec3 base=mix(vec3(0.55,0.80,0.98),vec3(0.62,0.92,0.86),vTail*0.35);
  vec3 col=mix(base,vec3(1.0),vPulse);
  float a=(vA+vPulse*0.75)*uBreath;
  gl_FragColor=vec4(col*a,a);
}`;

const POINT_VERT = /* glsl */ `
attribute float aSeed; uniform float uTime; uniform float uPR; varying float vTw;
void main(){
  vec4 mv=modelViewMatrix*vec4(position,1.0);
  vTw=0.35+0.65*(0.5+0.5*sin(uTime*(0.6+aSeed*1.4)+aSeed*40.0));
  gl_PointSize=(1.2+fract(aSeed*13.1)*2.6)*uPR*(9.0/-mv.z);
  gl_Position=projectionMatrix*mv;
}`;
const POINT_FRAG = /* glsl */ `
varying float vTw;
void main(){ vec2 c=gl_PointCoord-0.5; float d=length(c); float a=smoothstep(0.5,0.0,d)*vTw*0.85; gl_FragColor=vec4(vec3(0.86,0.94,1.0)*a,a); }`;

/* Deterministic PRNG so the artwork is identical on every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function mountCore(THREE: Three, el: HTMLElement, opts: CoreOptions) {
  const rand = rng(opts.variant === 'hero' ? 20261204 : 7);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  const pr = Math.min(window.devicePixelRatio || 1, opts.light ? 1.5 : 2);
  renderer.setPixelRatio(pr);
  renderer.setClearColor(0x000000, 0);
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  const parallax = new THREE.Group();
  const spin = new THREE.Group();
  scene.add(parallax); parallax.add(spin);
  if (opts.variant === 'hero') { parallax.rotation.set(0.18, -0.35, 0.12); }

  const uTime = { value: 0 };
  const uBreath = { value: 1 };
  const disposables: { dispose: () => void }[] = [];
  const add = <T extends { dispose: () => void }>(x: T) => { disposables.push(x); return x; };
  const ice = new THREE.Color('#b4dfff');
  const deep = new THREE.Color('#16334d');
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;

  /* Halo */
  const haloCanvas = document.createElement('canvas'); haloCanvas.width = haloCanvas.height = 256;
  const hc = haloCanvas.getContext('2d')!;
  const g = hc.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(220,240,255,0.55)'); g.addColorStop(0.25, 'rgba(180,223,255,0.22)'); g.addColorStop(0.6, 'rgba(22,51,77,0.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  hc.fillStyle = g; hc.fillRect(0, 0, 256, 256);
  const haloTex = add(new THREE.CanvasTexture(haloCanvas));
  const halo = new THREE.Sprite(add(new THREE.SpriteMaterial({ map: haloTex, ...additive, opacity: 0.9 })));
  halo.scale.setScalar(5.2); parallax.add(halo);

  /* Membranes */
  const detail = opts.light ? 28 : 48;
  const membranes = [
    { r: 1.32, amp: 0.20, freq: 1.1, speed: 0.09, seed: 1.3, int: 0.85 },
    { r: 1.62, amp: 0.30, freq: 0.85, speed: 0.07, seed: 4.1, int: 0.6 },
    { r: 2.05, amp: 0.42, freq: 0.62, speed: 0.05, seed: 8.7, int: 0.38 },
  ];
  const membraneMats: THREE_NS.ShaderMaterial[] = [];
  membranes.forEach((m, i) => {
    const geo = add(new THREE.IcosahedronGeometry(m.r, detail));
    const mat = add(new THREE.ShaderMaterial({
      vertexShader: MEMBRANE_VERT, fragmentShader: MEMBRANE_FRAG, ...additive, side: THREE.DoubleSide,
      uniforms: { uTime, uBreath, uAmp: { value: m.amp }, uFreq: { value: m.freq }, uSpeed: { value: m.speed }, uSeed: { value: m.seed }, uColor: { value: ice }, uDeep: { value: deep }, uIntensity: { value: m.int } },
    }));
    membraneMats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.set(i * 0.7, i * 1.3, i * 0.4);
    spin.add(mesh);
  });

  /* Core + crystal */
  const coreMat = add(new THREE.ShaderMaterial({ vertexShader: CORE_VERT, fragmentShader: CORE_FRAG, ...additive, uniforms: { uBreath, uColor: { value: ice } } }));
  const core = new THREE.Mesh(add(new THREE.SphereGeometry(0.56, 64, 64)), coreMat);
  parallax.add(core);
  const crystalGeo = add(new THREE.IcosahedronGeometry(0.4, 1));
  const crystal = new THREE.Mesh(crystalGeo, add(new THREE.ShaderMaterial({ vertexShader: CORE_VERT, fragmentShader: CRYSTAL_FRAG, ...additive, uniforms: { uBreath } })));
  const edges = new THREE.LineSegments(add(new THREE.EdgesGeometry(crystalGeo)), add(new THREE.LineBasicMaterial({ color: 0xdff1ff, ...additive, opacity: 0.32 })));
  crystal.add(edges); parallax.add(crystal);

  /* Fibre-optic threads: streamlines wrapping the core, plus inflowing "reserve" tails */
  const nFib = opts.light ? 380 : opts.variant === 'access' ? 460 : 600;
  const steps = 70;
  const pos: number[] = []; const aT: number[] = []; const aSeed: number[] = []; const aTail: number[] = []; const idx: number[] = [];
  const v = new THREE.Vector3(), p = new THREE.Vector3(), axis = new THREE.Vector3(), tmp = new THREE.Vector3();
  const tailDir = new THREE.Vector3(1, -0.42, -0.35).normalize();
  let vi = 0;
  for (let f = 0; f < nFib; f++) {
    const seed = rand();
    const isTail = opts.variant === 'hero' && rand() < 0.42;
    const R = 1.05 + Math.pow(rand(), 1.6) * 0.75;
    const u = rand() * 2 - 1, th = rand() * Math.PI * 2;
    p.set(Math.sqrt(1 - u * u) * Math.cos(th), u, Math.sqrt(1 - u * u) * Math.sin(th)).multiplyScalar(R);
    const wrap: THREE_NS.Vector3[] = [];
    const phase = rand() * 6.28;
    for (let s = 0; s < steps; s++) {
      wrap.push(p.clone());
      axis.set(0.25 + 0.6 * Math.sin(p.y * 1.4 + phase), 1, 0.3 * Math.sin(p.x * 1.7 - phase)).normalize();
      v.crossVectors(axis, p).normalize().multiplyScalar(0.075);
      tmp.set(Math.sin(p.z * 2.1 + phase), Math.cos(p.x * 1.9), Math.sin(p.y * 2.3)).multiplyScalar(0.018);
      p.add(v).add(tmp);
      p.setLength(R * (1 + 0.06 * Math.sin(s * 0.09 + phase)));
    }
    let line = wrap;
    if (isTail) {
      const w0 = wrap[0];
      const L = 2.6 + rand() * 3.6;
      const spread = new THREE.Vector3((rand() - 0.5) * 1.1, (rand() - 0.5) * 1.1, (rand() - 0.5) * 1.1);
      const q0 = w0.clone().add(tailDir.clone().multiplyScalar(L)).add(spread);
      const c = w0.clone().add(tailDir.clone().multiplyScalar(L * 0.35)).add(spread.clone().multiplyScalar(0.3));
      const tail: THREE_NS.Vector3[] = [];
      const tn = 34;
      for (let k = 0; k < tn; k++) {
        const t = k / tn, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, cc = t * t;
        tail.push(new THREE.Vector3(q0.x * a + c.x * b + w0.x * cc, q0.y * a + c.y * b + w0.y * cc, q0.z * a + c.z * b + w0.z * cc));
      }
      line = tail.concat(wrap.slice(0, 44));
    }
    const n = line.length;
    for (let k = 0; k < n; k++) {
      const q = line[k];
      pos.push(q.x, q.y, q.z); aT.push(k / (n - 1)); aSeed.push(seed); aTail.push(isTail ? 1 : 0);
      if (k < n - 1) idx.push(vi + k, vi + k + 1);
    }
    vi += n;
  }
  const fGeo = add(new THREE.BufferGeometry());
  fGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fGeo.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1));
  fGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(aSeed, 1));
  fGeo.setAttribute('aTail', new THREE.Float32BufferAttribute(aTail, 1));
  fGeo.setIndex(idx);
  const fibers = new THREE.LineSegments(fGeo, add(new THREE.ShaderMaterial({ vertexShader: FIBER_VERT, fragmentShader: FIBER_FRAG, ...additive, uniforms: { uTime, uBreath } })));
  spin.add(fibers);

  /* Particles */
  const nPts = opts.light ? 700 : 1600;
  const pp: number[] = []; const ps: number[] = [];
  for (let i = 0; i < nPts; i++) {
    const u = rand() * 2 - 1, th = rand() * Math.PI * 2, r = 1.1 + Math.pow(rand(), 2.2) * 2.6;
    pp.push(Math.sqrt(1 - u * u) * Math.cos(th) * r, u * r, Math.sqrt(1 - u * u) * Math.sin(th) * r); ps.push(rand());
  }
  const pGeo = add(new THREE.BufferGeometry());
  pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(ps, 1));
  const points = new THREE.Points(pGeo, add(new THREE.ShaderMaterial({ vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, ...additive, uniforms: { uTime, uPR: { value: pr } } })));
  spin.add(points);

  /* Sizing */
  const resize = () => {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const fit = opts.variant === 'hero' ? 8.6 : 10.5;
    camera.position.set(0, 0, camera.aspect < 1 ? fit / Math.max(camera.aspect, 0.55) : fit);
    camera.updateProjectionMatrix();
    if (!opts.animate) renderer.render(scene, camera);
  };
  const ro = new ResizeObserver(resize); ro.observe(el); resize();

  /* Interaction */
  const target = { x: 0, y: 0 };
  const onPointer = (e: PointerEvent) => { target.x = (e.clientX / window.innerWidth - 0.5) * 2; target.y = (e.clientY / window.innerHeight - 0.5) * 2; };
  let scroll = 0;
  const onScroll = () => { const r = el.getBoundingClientRect(); scroll = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height))); };
  window.addEventListener('pointermove', onPointer, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });

  let visible = true, raf = 0, last = performance.now(), t = 3.2;
  const sample = { frames: 0, total: 0 };
  let sampling = opts.animate && !opts.light && !!opts.onSlow;
  const baseRot = parallax.rotation.clone();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (!visible || document.hidden) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    // Frame-rate check for full quality: skip 30 warm-up frames, then average 120. Under ~38 fps means this device needs the light scene.
    if (sampling) {
      sample.frames++;
      if (sample.frames > 30) sample.total += dt;
      if (sample.frames === 150) {
        sampling = false;
        if (sample.total / 120 > 1 / 38) opts.onSlow?.();
      }
    }
    uTime.value = t;
    uBreath.value = 0.9 + 0.1 * Math.sin(t * 1.15);
    spin.rotation.y += dt * 0.045;
    spin.rotation.x = Math.sin(t * 0.07) * 0.12;
    crystal.rotation.set(t * 0.11, t * 0.17, 0);
    parallax.rotation.x += (baseRot.x + target.y * 0.05 - parallax.rotation.x) * 0.04;
    parallax.rotation.y += (baseRot.y + target.x * 0.07 - parallax.rotation.y) * 0.04;
    // Slow scroll transition: the core dims and settles as the hero leaves the viewport.
    uBreath.value *= 1 - scroll * 0.55;
    parallax.scale.setScalar(1 - scroll * 0.05);
    renderer.render(scene, camera);
  };

  let io: IntersectionObserver | null = null;
  if (opts.animate) {
    io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { rootMargin: '80px' });
    io.observe(el);
    raf = requestAnimationFrame(frame);
  } else {
    uTime.value = t; renderer.render(scene, camera);
  }
  opts.onReady?.();

  return () => {
    cancelAnimationFrame(raf); io?.disconnect(); ro.disconnect();
    window.removeEventListener('pointermove', onPointer); window.removeEventListener('scroll', onScroll);
    disposables.forEach((d) => d.dispose()); membraneMats.length = 0;
    renderer.dispose(); renderer.domElement.remove();
  };
}
