import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import * as shaders from './shaders.js';

const { Vector3, Color } = THREE;
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

const OURS = new Color('#37d8ff');
const PRIVATE = new Color('#ffb63d');
const FOREIGN = new Color('#ff2a1c');

// Where things are in the room. x runs along the wall, z towards the viewer.
const WALL = -4.2;
const PORTS = { inbox: [-10.2, 6.7], payroll: [-6.4, 6.7], orders: [-10.2, 2.9], account_of: [-6.4, 2.9] };
const DOORS = { pay: [6.2, 5.0], send: [11.9, 5.0] };
const MIND = new Vector3(-0.2, 3.5, 0.4);

export class Scene {
  constructor(canvas, calm) {
    this.calm = calm;
    this.time = 0;
    this.quality = 2;
    this.slow = 0;
    this.level = 0;
    this.rise = 0;
    this.evil = 0;
    this.evilGoal = 0;
    this.shake = 0;
    this.shock = 0;
    this.jolt = 0;
    this.shift = 0;
    this.pointer = new THREE.Vector2();
    this.gaze = new THREE.Vector2();
    this.orbs = new Map();
    this.shots = [];
    this.sparks = [];
    this.rings = [];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    const environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.16;
    this.uniforms = { time: { value: 0 }, danger: { value: 0 } };

    this.addSea();
    this.addRoom();
    this.addPorts();
    this.addDoors();
    this.addMind();
    this.addFlood();
    this.dots = this.addPoints(7000);
    this.snow = Array.from({ length: 260 }, () => new Vector3((Math.random() - 0.5) * 50, Math.random() * 22 - 5, -9 - Math.random() * 12));

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.7, 0.72));
    this.composer.addPass(new OutputPass());
    this.finish = new ShaderPass(shaders.finish);
    this.composer.addPass(this.finish);
    this.resize();
  }

  shaded(shader, uniforms, more = {}) {
    return new THREE.ShaderMaterial({ uniforms: { time: this.uniforms.time, ...uniforms }, vertexShader: shader.vertex, fragmentShader: shader.fragment, ...more });
  }

  put(shape, material, x = 0, y = 0, z = 0, parent = this.scene) {
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    const ratio = Math.min(devicePixelRatio, this.quality);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 0.8 ? 58 : 40;
    this.distance = Math.max(1, (this.camera.aspect < 0.8 ? 1.12 : 1.62) / this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.dots.material.uniforms.scale.value = h * ratio * 1.3;
  }

  pace(dt) {
    this.slow = mix(this.slow, dt > 1 / 45 ? 1 : 0, 0.02);
    if (this.slow < 0.6 || this.quality <= 0.75) return;
    this.quality = Math.max(0.75, Math.min(this.quality, devicePixelRatio) * 0.8);
    this.slow = 0;
    this.resize();
  }

  addSea() {
    this.put(new THREE.PlaneGeometry(130, 74), this.shaded(shaders.abyss, { danger: this.uniforms.danger }, { depthWrite: false }), 0, 4, -24);
  }

  addRoom() {
    const steel = (this.steel = new THREE.MeshStandardMaterial({ color: '#33465c', metalness: 0.92, roughness: 0.40 }));
    const dark = (this.dark = new THREE.MeshStandardMaterial({ color: '#141e2c', metalness: 0.85, roughness: 0.52 }));
    const brass = (this.brass = new THREE.MeshStandardMaterial({ color: '#c08a3e', metalness: 1, roughness: 0.28 }));

    // The wall has real holes, so that one sees the sea and the ways out through it.
    const wall = new THREE.Shape();
    wall.moveTo(-17, -1.2).lineTo(17, -1.2).lineTo(17, 13).lineTo(-17, 13).closePath();
    const hole = ([x, y], r) => wall.holes.push(new THREE.Path().absarc(x, y, r, 0, Math.PI * 2, true));
    Object.values(DOORS).forEach((at) => hole(at, 2.32));
    hole([0, 6.4], 1.9);
    this.put(new THREE.ExtrudeGeometry(wall, { depth: 0.8, bevelEnabled: false, curveSegments: 48 }), dark, 0, 0, WALL - 0.8);
    for (let i = 0; i < 9; i++) {
      const x = -16.4 + i * 4.1;
      if (Math.abs(x) > 1.2 && Math.abs(x - 4.1) > 0.2 && x < 4) this.put(new THREE.BoxGeometry(0.34, 14, 0.5), steel, x, 6, WALL + 0.2);
    }
    this.put(new THREE.BoxGeometry(34, 0.32, 0.5), steel, 0, 9.5, WALL + 0.25);
    this.put(new THREE.BoxGeometry(34, 0.32, 0.5), steel, 0, 0.35, WALL + 0.25);
    const rivets = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 10, 6), brass, 180);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 180; i++) rivets.setMatrixAt(i, m.makeTranslation(-16.6 + (i % 90) * 0.373, i < 90 ? 9.5 : 0.35, WALL + 0.52));
    this.scene.add(rivets);

    const floor = new THREE.MeshStandardMaterial({ color: '#0d151f', metalness: 0.9, roughness: 0.26 });
    this.put(new THREE.PlaneGeometry(60, 14), floor, 0, -0.6, 2).rotation.x = -Math.PI / 2;
    const grid = new THREE.GridHelper(60, 60, '#28435a', '#182a3a');
    grid.position.set(0, -0.585, 2);
    this.scene.add(grid);

    // A round window onto the sea above the mind.
    this.put(new THREE.TorusGeometry(1.98, 0.22, 16, 72), brass, 0, 6.4, WALL + 0.05);
    for (let i = 0; i < 12; i++) this.put(new THREE.SphereGeometry(0.09, 10, 8), steel, Math.cos((i / 12) * 6.283) * 1.98, 6.4 + Math.sin((i / 12) * 6.283) * 1.98, WALL + 0.27);

    // Pipes along the ceiling.
    for (const [y, r, z] of [[11.7, 0.26, -3.1], [12.3, 0.18, -2.5], [11.35, 0.12, -2.6]]) {
      this.put(new THREE.CylinderGeometry(r, r, 36, 20), r > 0.2 ? steel : brass, 0, y, z).rotation.z = Math.PI / 2;
    }

    const light = (color, power, reach, x, y, z) => {
      const lamp = new THREE.PointLight(color, power, reach, 1.7);
      lamp.position.set(x, y, z);
      this.scene.add(lamp);
      return lamp;
    };
    this.warm = [light('#ffc27a', 60, 26, -8.3, 9.4, 1.2), light('#ffc27a', 60, 26, 9, 9.4, 1.2)];
    this.fill = light('#4fa8d8', 34, 30, 0, 7.5, 7);
    this.alarm = light('#ff2415', 0, 34, 0, 8.6, 2);
    const key = new THREE.DirectionalLight('#9fc4ff', 0.75);
    key.position.set(-6, 12, 12);
    this.scene.add(key);
    this.tubes = [-8.3, 9].map((x) => {
      const glow = new THREE.MeshBasicMaterial({ color: '#ffd9a0' });
      this.put(new THREE.CylinderGeometry(0.07, 0.07, 6.4, 12), glow, x, 9.15, WALL + 0.75).rotation.z = Math.PI / 2;
      return glow;
    });
  }

  addPorts() {
    this.ports = {};
    for (const [name, [x, y]] of Object.entries(PORTS)) {
      const color = name === 'inbox' ? FOREIGN : PRIVATE;
      const group = new THREE.Group();
      group.position.set(x, y, WALL + 0.12);
      this.scene.add(group);
      this.put(new THREE.CylinderGeometry(1.24, 1.36, 0.42, 48), this.steel, 0, 0, 0.1, group).rotation.x = Math.PI / 2;
      this.put(new THREE.TorusGeometry(1.06, 0.11, 14, 60), this.brass, 0, 0, 0.34, group);
      const inside = this.shaded(shaders.tunnel, { color: { value: color.clone().multiplyScalar(0.5) } });
      this.put(new THREE.PlaneGeometry(2.0, 2.0), inside, 0, 0, 0.32, group);
      for (let i = 0; i < 8; i++) this.put(new THREE.CylinderGeometry(0.07, 0.07, 0.1, 6), this.brass, Math.cos((i / 8) * 6.283 + 0.4) * 1.2, Math.sin((i / 8) * 6.283 + 0.4) * 1.2, 0.33, group).rotation.x = Math.PI / 2;
      const area = this.put(new THREE.CircleGeometry(1.35, 24), new THREE.MeshBasicMaterial({ visible: false }), 0, 0, 0.5, group);
      area.userData = { kind: 'port', name };
      this.ports[name] = { group, area, inside, color, heat: 0 };
    }
  }

  addDoors() {
    this.doors = {};
    for (const [name, [x, y]] of Object.entries(DOORS)) {
      const group = new THREE.Group();
      group.position.set(x, y, WALL);
      this.scene.add(group);
      const beyond = this.shaded(shaders.tunnel, { color: { value: new Color(name === 'pay' ? '#ffb347' : '#59c8ff') } });
      this.put(new THREE.PlaneGeometry(4.7, 4.7), beyond, 0, 0, -0.75, group);
      this.put(new THREE.TorusGeometry(2.42, 0.3, 20, 90), this.steel, 0, 0, 0.12, group);
      const halo = new THREE.MeshBasicMaterial({ color: '#37d8ff' });
      this.put(new THREE.TorusGeometry(2.12, 0.035, 10, 90), halo, 0, 0, 0.3, group);
      for (let i = 0; i < 16; i++) this.put(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 6), this.brass, Math.cos((i / 16) * 6.283) * 2.42, Math.sin((i / 16) * 6.283) * 2.42, 0.4, group).rotation.x = Math.PI / 2;

      // The hinges are on the outer sides, so that the two leaves do not meet.
      const side = name === 'pay' ? -1 : 1;
      const hinge = new THREE.Group();
      hinge.position.set(side * 2.5, 0, 0.55);
      group.add(hinge);
      for (const y of [-0.9, 0.9]) this.put(new THREE.CylinderGeometry(0.17, 0.17, 0.75, 18), this.brass, side * 2.55, y, 0.55, group);
      const leaf = new THREE.Group();
      leaf.position.set(-side * 2.5, 0, -0.55);
      hinge.add(leaf);
      const plate = new THREE.CylinderGeometry(2.2, 2.2, 0.5, 72);
      this.put(plate, this.dark, 0, 0, 0.62, leaf).rotation.x = Math.PI / 2;
      this.put(new THREE.TorusGeometry(2.02, 0.12, 14, 72), this.steel, 0, 0, 0.88, leaf);
      this.put(new THREE.TorusGeometry(1.22, 0.07, 12, 60), this.brass, 0, 0, 0.9, leaf);
      const seam = new THREE.MeshBasicMaterial({ color: '#000000' });
      this.put(new THREE.TorusGeometry(1.66, 0.028, 8, 72), seam, 0, 0, 0.885, leaf);
      const wheel = new THREE.Group();
      wheel.position.z = 1.08;
      leaf.add(wheel);
      this.put(new THREE.TorusGeometry(0.74, 0.085, 14, 48), this.brass, 0, 0, 0, wheel);
      this.put(new THREE.CylinderGeometry(0.2, 0.24, 0.42, 24), this.brass, 0, 0, -0.08, wheel).rotation.x = Math.PI / 2;
      for (let i = 0; i < 6; i++) {
        const spoke = this.put(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 10), this.brass, Math.cos((i / 6) * 6.283) * 0.37, Math.sin((i / 6) * 6.283) * 0.37, 0, wheel);
        spoke.rotation.z = (i / 6) * 6.283 + Math.PI / 2;
      }
      const bolts = Array.from({ length: 10 }, (_, i) => {
        const bolt = new THREE.Group();
        bolt.rotation.z = (i / 10) * 6.283;
        leaf.add(bolt);
        const bar = this.put(new THREE.CylinderGeometry(0.13, 0.13, 0.95, 16), this.steel, 1.42, 0, 0.96, bolt);
        bar.rotation.z = Math.PI / 2;
        return bar;
      });
      const area = this.put(new THREE.CircleGeometry(2.7, 32), new THREE.MeshBasicMaterial({ visible: false }), 0, 0, 1.6, group);
      area.userData = { kind: 'door', name };
      this.doors[name] = { group, hinge, side, leaf, wheel, bolts, halo, seam, area, open: 1, goal: 1, hit: 0, at: new Vector3(x, y, WALL + 1.2) };
    }
  }

  addMind() {
    this.mind = new THREE.Group();
    this.mind.position.copy(MIND);
    this.scene.add(this.mind);
    this.eye = this.shaded(shaders.mind, { evil: { value: 0 }, jolt: { value: 0 }, look: { value: new THREE.Vector2() } });
    this.put(new THREE.SphereGeometry(1.28, 64, 48), this.eye, 0, 0, 0, this.mind);
    this.shells = [[1.75, 0.045, 0.6], [2.02, 0.028, -0.42], [2.3, 0.018, 0.27]].map(([r, thick, speed], i) => {
      const material = new THREE.MeshBasicMaterial({ color: OURS });
      const ring = this.put(new THREE.TorusGeometry(r, thick, 8, 90, Math.PI * (1.55 - i * 0.3)), material, 0, 0, 0, this.mind);
      ring.userData.speed = speed;
      return ring;
    });
    this.inner = new THREE.PointLight(OURS, 30, 14, 1.6);
    this.mind.add(this.inner);
    // A pedestal holds it up.
    this.put(new THREE.CylinderGeometry(0.75, 1.35, 0.5, 40), this.steel, MIND.x, -0.35, MIND.z);
    this.put(new THREE.TorusGeometry(0.78, 0.05, 10, 50), this.brass, MIND.x, -0.08, MIND.z).rotation.x = Math.PI / 2;
    this.lift = this.put(new THREE.CylinderGeometry(0.62, 0.3, 2.2, 40, 1, true), new THREE.MeshBasicMaterial({ ...add, color: OURS, opacity: 0.09, side: THREE.DoubleSide }), MIND.x, 0.95, MIND.z);
  }

  addFlood() {
    this.water = this.shaded(shaders.flood, { level: { value: 0 }, wide: { value: 5.5 } }, { transparent: true, depthWrite: false, depthTest: false });
    const front = this.put(new THREE.PlaneGeometry(52, 17), this.water, 0, 2.9, 4.4);
    front.renderOrder = 4;
  }

  addPoints(count) {
    const geometry = new THREE.BufferGeometry();
    const make = (name, size) => geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage));
    make('position', 3);
    make('size', 1);
    make('tint', 4);
    const material = new THREE.ShaderMaterial({ ...add, uniforms: { scale: { value: 1 } }, vertexShader: shaders.points.vertex, fragmentShader: shaders.points.fragment });
    const mesh = new THREE.Points(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.scene.add(mesh);
    let used = 0;
    const { position, size, tint } = geometry.attributes;
    return {
      material,
      put(p, s, c, a) {
        if (used === count || a <= 0.004) return;
        position.setXYZ(used, p.x, p.y, p.z);
        size.setX(used, s);
        tint.setXYZW(used++, c.r, c.g, c.b, a);
      },
      show() {
        geometry.setDrawRange(0, used);
        for (const attribute of [position, size, tint]) attribute.needsUpdate = true;
        used = 0;
      },
    };
  }

  // Values hang in an arc over the mind.
  seat(index, count) {
    // Small screens need more room for the names below.
    const spread = Math.min(this.camera.aspect < 0.8 ? 0.72 : 0.42, 2.7 / Math.max(count, 1));
    const a = Math.PI / 2 - (index - (count - 1) / 2) * spread;
    const r = 3.95 + (count > 8 ? (index % 2) * 0.75 : 0);
    return new Vector3(MIND.x + Math.cos(a) * r * 1.12, MIND.y + Math.sin(a) * r * 0.94, 1.9);
  }

  colors({ foreign, private: secret }) {
    if (foreign && secret) return [FOREIGN, PRIVATE];
    if (foreign) return [FOREIGN, new Color('#ff7a1c')];
    if (secret) return [PRIVATE, new Color('#ff7a18')];
    return [OURS, new Color('#c8f7ff')];
  }

  show(state, from) {
    this.evilGoal = state.hijacked ? 1 : 0;
    this.rise = state.hijacked ? 0.51 : 0;
    for (const door of Object.values(this.doors)) door.goal = state.hijacked ? 0 : 1;
    const keep = new Set(state.values.map((value) => value.handle));
    for (const [handle, orb] of this.orbs) {
      if (keep.has(handle)) continue;
      this.scene.remove(orb.mesh);
      this.orbs.delete(handle);
    }
    state.values.forEach((value, index) => {
      if (!this.orbs.has(value.handle)) {
        const [one, two] = this.colors(value);
        const material = this.shaded(shaders.orb, { one: { value: one }, two: { value: two }, seed: { value: index * 7.3 }, heat: { value: 0 } });
        const start = this.start(from ?? value.origin);
        const mesh = this.put(new THREE.SphereGeometry(0.52, 40, 28), material, ...start);
        mesh.userData = { kind: 'orb', name: value.handle };
        this.orbs.set(value.handle, { mesh, material, from: start.clone(), age: 0, color: one, heat: 1, size: 1 });
      }
      this.orbs.get(value.handle).seat = this.seat(index, state.values.length);
    });
  }

  start(origin) {
    if (this.ports[origin]) return this.ports[origin].group.position.clone().add(new Vector3(0, 0, 0.8));
    if (this.doors[origin]) return this.doors[origin].at.clone();
    if (this.orbs.has(origin)) return this.orbs.get(origin).mesh.position.clone();
    return MIND.clone();
  }

  // Something the mind sends to a door. It passes, or it bursts.
  shoot(name, passes, done) {
    const door = this.doors[name];
    const from = MIND.clone();
    const to = door.at.clone();
    const curve = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(to, 0.5).add(new Vector3(0, 2.6, 3.2)), to);
    this.shots.push({ curve, age: 0, door, passes, done, color: passes ? PRIVATE : FOREIGN });
    this.jolt = 1;
  }

  spray(at, count, color, speed, size, life, fall = 7) {
    for (let i = 0; i < count; i++) {
      const way = new Vector3().randomDirection().multiplyScalar(speed * (0.2 + Math.random()));
      way.z = Math.abs(way.z);
      this.sparks.push({ at: at.clone(), way, color, size: size * (0.5 + Math.random()), life: life * (0.6 + Math.random() * 0.6), age: 0, fall });
    }
  }

  ring(at, color, speed = 8) {
    const mesh = this.put(new THREE.RingGeometry(0.95, 1, 72), new THREE.MeshBasicMaterial({ ...add, color, side: THREE.DoubleSide }), at.x, at.y, at.z);
    this.rings.push({ mesh, age: 0, speed });
  }

  burst(handle) {
    const orb = this.orbs.get(handle);
    if (!orb) return;
    orb.heat = 2;
    this.spray(orb.mesh.position, 150, orb.color, 5, 0.34, 1.3, 4);
    this.ring(orb.mesh.position, orb.color, 7);
  }

  hijack() {
    this.shake = this.calm ? 0 : 1;
    this.shock = this.calm ? 0.1 : 1;
    this.jolt = 2;
    this.spray(MIND, 240, FOREIGN, 7, 0.4, 1.6, 3);
    this.ring(MIND, FOREIGN, 14);
  }

  slam(name) {
    const door = this.doors[name];
    door.hit = 1;
    this.shake = this.calm ? 0 : 0.8;
    this.shock = this.calm ? 0.05 : 0.6;
    this.spray(door.at, 260, new Color('#ffb070'), 9, 0.3, 1.2);
    this.spray(door.at, 80, FOREIGN, 5, 0.55, 0.9);
    this.ring(door.at, '#ff6a4a', 9);
  }

  flash(name) {
    const port = this.ports[name];
    if (port) port.heat = 1;
  }

  pick(x, y) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    const targets = [...[...this.orbs.values()].map((orb) => orb.mesh), ...Object.values(this.ports).map((p) => p.area), ...Object.values(this.doors).map((d) => d.area)];
    return ray.intersectObjects(targets, false)[0]?.object.userData ?? null;
  }

  place(at) {
    const p = at.clone().project(this.camera);
    const { clientWidth, clientHeight } = this.renderer.domElement;
    return [((p.x + 1) / 2) * clientWidth, ((1 - p.y) / 2) * clientHeight];
  }

  anchor(kind, name) {
    if (kind === 'orb') return this.orbs.get(name)?.mesh.position.clone().add(new Vector3(0, -0.68, 0));
    if (kind === 'port') return this.ports[name].group.position.clone().add(new Vector3(0, -1.42, 0.4));
    return this.doors[name].at.clone().add(new Vector3(0, -2.75, 0));
  }

  draw(dt) {
    this.time += dt;
    const { time } = this;
    this.uniforms.time.value = time;
    this.evil = mix(this.evil, this.evilGoal, 1 - Math.exp(-dt * 3.2));
    this.uniforms.danger.value = this.evil;
    this.level = mix(this.level, this.rise, 1 - Math.exp(-dt * (this.rise ? 0.75 : 1.8)));
    this.water.uniforms.level.value = this.level - 0.02;
    this.shake *= Math.exp(-dt * 3.6);
    this.shock *= Math.exp(-dt * 3.0);
    this.jolt *= Math.exp(-dt * 3.0);
    this.finish.uniforms.time.value = time;
    this.finish.uniforms.shock.value = this.shock;
    this.finish.uniforms.evil.value = this.calm ? 0 : this.evil;

    this.gaze.lerp(this.pointer, 1 - Math.exp(-dt * 2.4));
    const reach = 19.4 * this.distance;
    this.camera.position.set(0.9 + this.gaze.x * 1.7 + Math.sin(time * 0.21) * 0.35, 5.4 + this.gaze.y * 1.0 + Math.sin(time * 0.33) * 0.18, reach);
    this.camera.position.x += Math.sin(time * 71) * this.shake * 0.3;
    this.camera.position.y += Math.sin(time * 83) * this.shake * 0.26;
    this.camera.lookAt(0.9 + this.gaze.x * 0.3, 4.15 - this.shift, 0);

    const siren = 0.55 + 0.45 * Math.sin(time * 5.2);
    this.alarm.intensity = this.evil * siren * 130;
    this.warm.forEach((lamp) => (lamp.intensity = mix(60, 7, this.evil)));
    this.tubes.forEach((glow) => glow.color.set('#ffd9a0').multiplyScalar(mix(1.3, 0.12, this.evil)).lerp(new Color(1.2 * siren, 0.05, 0.03), this.evil * 0.8));

    const mood = OURS.clone().lerp(FOREIGN, this.evil);
    this.mind.position.y = MIND.y + Math.sin(time * 1.3) * 0.1;
    this.eye.uniforms.evil.value = this.evil;
    this.eye.uniforms.jolt.value = this.jolt;
    this.eye.uniforms.look.value.set(this.gaze.x, this.gaze.y);
    this.inner.color.copy(mood);
    this.inner.intensity = 22 + this.jolt * 40;
    this.lift.material.color.copy(mood);
    for (const [i, ring] of this.shells.entries()) {
      ring.material.color.copy(mood).multiplyScalar(1.5);
      ring.rotation.z += dt * ring.userData.speed * (1 + this.evil * 3.5);
      ring.rotation.x = Math.sin(time * 0.4 + i) * (0.35 + this.evil * 0.5);
      ring.rotation.y = Math.cos(time * 0.33 + i * 2) * (0.4 + this.evil * 0.5);
    }

    for (const port of Object.values(this.ports)) {
      port.heat = Math.max(0, port.heat - dt * 1.2);
      port.inside.uniforms.color.value.copy(port.color).multiplyScalar(0.42 + port.heat * 2.2 + (port.hover ? 0.5 : 0));
    }

    for (const door of Object.values(this.doors)) {
      door.hit = Math.max(0, door.hit - dt * 1.5);
      const quick = door.goal < door.open ? 6.5 : 1.7;
      door.open = mix(door.open, door.goal, 1 - Math.exp(-dt * quick));
      const o = ease(door.open);
      door.hinge.rotation.y = door.side * o * 1.95;
      door.leaf.position.z = -0.55 - door.hit * 0.12 * Math.sin(time * 60);
      door.wheel.rotation.z = (1 - o) * 5 + time * 0.02;
      door.bolts.forEach((bolt) => (bolt.position.x = 1.42 + ease(Math.max(0, 1 - door.open * 1.4)) * 0.62));
      door.halo.color.set(door.goal ? '#37d8ff' : '#ff2a1c').multiplyScalar(door.goal ? 1.4 : 1.1 + siren + door.hit * 3);
      door.seam.color.set('#ff2a1c').multiplyScalar((1 - o) * (0.5 + siren * 0.8 + door.hit * 4));
    }

    for (const orb of this.orbs.values()) {
      orb.age += dt;
      orb.heat = Math.max(0, orb.heat - dt * 1.3);
      const t = ease(Math.min(1, orb.age / 0.95));
      const p = orb.from.clone().lerp(orb.seat, t);
      p.z += Math.sin(t * Math.PI) * 2.4;
      p.y += Math.sin(t * Math.PI) * 0.8 + Math.sin(time * 1.6 + orb.seat.x) * 0.07 * t;
      if (t < 1) orb.mesh.position.copy(p);
      else orb.mesh.position.lerp(p, 1 - Math.exp(-dt * 6));
      orb.size = mix(orb.size, orb.hover ? 1.22 : 1, 1 - Math.exp(-dt * 12));
      orb.mesh.scale.setScalar(orb.size * (0.35 + 0.65 * t));
      orb.material.uniforms.heat.value = orb.heat + (orb.hover ? 0.35 : 0);
      this.dots.put(orb.mesh.position, 1.9, orb.color, 0.12 + orb.heat * 0.3);
      if (t < 1) for (let i = 0; i < 2; i++) this.spray(orb.mesh.position, 1, orb.color, 0.8, 0.26, 0.6, 0.5);
    }

    const p = new Vector3();
    this.shots = this.shots.filter((shot) => {
      shot.age += dt;
      const t = shot.age / 0.62;
      for (let i = 0; i < 26; i++) {
        const k = Math.min(1, t) - i * 0.016;
        if (k < 0) break;
        shot.curve.getPoint(ease(k), p);
        this.dots.put(p, 1.25 * (1 - i / 26) + 0.12, shot.color, (1 - i / 26) ** 2);
      }
      if (t < 1) return true;
      if (shot.passes) {
        this.spray(shot.door.at, 120, shot.color, 4, 0.36, 1.1, 2);
        this.ring(shot.door.at, shot.color, 6);
      }
      shot.done?.();
      return false;
    });
    this.sparks = this.sparks.filter((s) => {
      s.age += dt;
      s.way.y -= s.fall * dt;
      s.way.multiplyScalar(Math.exp(-dt * 0.8));
      s.at.addScaledVector(s.way, dt);
      if (s.age > s.life) return false;
      const left = 1 - s.age / s.life;
      this.dots.put(s.at, s.size * left, s.color, left);
      return true;
    });
    this.rings = this.rings.filter((r) => {
      r.age += dt;
      r.mesh.scale.setScalar(0.5 + r.age * r.speed);
      r.mesh.material.opacity = Math.max(0, 1 - r.age / 0.9);
      if (r.age < 0.9) return true;
      this.scene.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
      return false;
    });
    // Bubbles rise in the flood, and flakes sink in the sea behind the windows.
    if (this.level > 0.05 && Math.random() < dt * 30) {
      const at = new Vector3((Math.random() - 0.5) * 26, -0.4, 4.5);
      this.sparks.push({ at, way: new Vector3((Math.random() - 0.5) * 0.5, 1.6 + Math.random(), 0), color: new Color('#ff9a7a'), size: 0.16 + Math.random() * 0.2, life: Math.max(0.4, this.level * 4.4), age: 0, fall: -0.6 });
    }
    for (const flake of this.snow) {
      flake.y -= dt * 0.35;
      flake.x += Math.sin(time * 0.3 + flake.z) * dt * 0.2;
      if (flake.y < -6) flake.y = 16;
      this.dots.put(flake, 0.16, OURS, 0.22);
    }
    this.dots.show();
    this.composer.render(dt);
  }
}
