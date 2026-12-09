import * as THREE from 'three';
import { STAR_Y, radiusAt } from './level';
import { mulberry32 } from './util';

const FLAMES = 150;
/** How many of them burn before the star comes down. */
const FLAMES_LOW = 60;
const EMBERS = 220;
/** Where the side table with the glass of water stands. */
const TABLE = new THREE.Vector3(-6.3, 0, 4.2);
const TABLE_H = 1.5;
/** The socket strip of the fairy lights, on the floor between the table and the tree. */
const STRIP = new THREE.Vector3(-5.1, 0.06, 3.5);
/** Just inside the window, where the lights of the fire engine come through. */
const WINDOW = new THREE.Vector3(11.6, 9, 4.9);

/**
 * The accident: a glass of water goes over on to the socket strip of the fairy lights,
 * the bottom of the tree catches fire, and a fire engine pulls up outside.
 */
export class Fire {
  /** Seconds since the glass went over, or -1 while all is well. */
  t = -1;
  /** How high the flames reach. They creep up, but slower than a cat climbs. */
  top = 0;
  /** The star is down: the whole tree goes up. */
  rush = false;
  /** The flames are at least this high: the game raises it as the clock runs out. */
  chase = 0;
  /** How far the fire brigade has put it out, 0 to 1. */
  doused = 0;
  /** The middle of the window pane, a little outside the wall: the hose comes in through it. */
  readonly windowPos = new THREE.Vector3(13.9, 8.6, 2.6);
  readonly stripPos = STRIP.clone();
  /** Where the glass stands until somebody knocks it. */
  readonly glassPos = new THREE.Vector3(TABLE.x + 0.5, TABLE_H + 0.25, TABLE.z - 0.3);
  readonly tablePos = TABLE.clone().setY(TABLE_H / 2);
  readonly tableHalf = new THREE.Vector3(0.6, TABLE_H / 2, 0.6);

  private readonly glass = new THREE.Group();
  private readonly puddle: THREE.Mesh;
  private readonly flames: THREE.InstancedMesh;
  private readonly cores: THREE.InstancedMesh;
  private readonly embers: THREE.Points;
  private readonly tmpE = new THREE.Euler();
  private readonly seeds: { a: number; r: number; h: number; s: number; p: number }[] = [];
  private readonly glow = new THREE.PointLight(0xff7a1a, 0, 26, 1.4);
  private readonly red = new THREE.PointLight(0xff1020, 0, 60, 1.1);
  private readonly blue = new THREE.PointLight(0x2050ff, 0, 60, 1.1);
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly windowGlass: THREE.MeshBasicMaterial,
  ) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.7 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.1, 20), wood);
    top.position.set(TABLE.x, TABLE_H - 0.05, TABLE.z);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, TABLE_H - 0.1, 10), wood);
    leg.position.set(TABLE.x, (TABLE_H - 0.1) / 2, TABLE.z);
    top.castShadow = leg.castShadow = true;
    top.receiveShadow = true;

    // The glass stands on the edge nearest the tree, as glasses near cats do.
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.14, 0.44, 14, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xdff4ff,
        transparent: true,
        opacity: 0.35,
        roughness: 0.1,
        side: THREE.DoubleSide,
      }),
    );
    cup.position.y = 0.22;
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.13, 0.3, 14),
      new THREE.MeshStandardMaterial({ color: 0x4fb4ff, transparent: true, opacity: 0.75, roughness: 0.1 }),
    );
    water.position.y = 0.17;
    water.name = 'water';
    this.glass.add(cup, water);
    this.glass.position.set(TABLE.x + 0.5, TABLE_H, TABLE.z - 0.3);

    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.12, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }),
    );
    strip.position.copy(STRIP);
    strip.rotation.y = 0.5;
    const cable = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          STRIP.clone(),
          new THREE.Vector3(-3.8, 0.04, 3.4),
          new THREE.Vector3(-2.4, 0.04, 2.2),
          new THREE.Vector3(-0.6, 0.05, 0.8),
        ]),
        20,
        0.035,
        6,
      ),
      new THREE.MeshStandardMaterial({ color: 0x1d5a2c, roughness: 0.8 }),
    );

    this.puddle = new THREE.Mesh(
      new THREE.CircleGeometry(1, 24),
      new THREE.MeshStandardMaterial({ color: 0x4fb4ff, transparent: true, opacity: 0.55, roughness: 0.05 }),
    );
    this.puddle.rotation.x = -Math.PI / 2;
    this.puddle.position.set(STRIP.x - 0.2, 0.035, STRIP.z + 0.1);
    this.puddle.visible = false;

    // A flame is a teardrop: fat low down, drawn out to a point.
    const profile: THREE.Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      profile.push(new THREE.Vector2(0.3 * Math.sin(Math.PI * u ** 0.55) * (1 - 0.25 * u), u));
    }
    const geo = new THREE.LatheGeometry(profile, 7);
    // Two to a seed: a tongue that stays put and licks, and a lick that breaks off and rises.
    this.flames = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.82, depthWrite: false }),
      FLAMES * 2,
    );
    this.cores = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0xffe070,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      FLAMES,
    );
    this.flames.frustumCulled = this.cores.frustumCulled = false;
    this.flames.count = this.cores.count = 0;
    const rng = mulberry32(451);
    const colour = new THREE.Color();
    for (let i = 0; i < FLAMES; i++) {
      // Mostly round the front, where the fairy lights are.
      this.seeds.push({ a: Math.PI / 2 + (rng() * 2 - 1) * 2.4, r: 0.25 + rng() * 0.75, h: rng(), s: 0.5 + rng() * 0.7, p: rng() * 6.28 });
      this.flames.setColorAt(i * 2, colour.setHSL(0.045 + rng() * 0.05, 1, 0.5));
      this.flames.setColorAt(i * 2 + 1, colour.setHSL(0.01 + rng() * 0.04, 1, 0.47));
    }

    const sparks = new THREE.BufferGeometry();
    sparks.setAttribute('position', new THREE.BufferAttribute(new Float32Array(EMBERS * 3), 3));
    sparks.setDrawRange(0, 0);
    this.embers = new THREE.Points(
      sparks,
      new THREE.PointsMaterial({
        color: 0xffc050,
        size: 0.11,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.embers.frustumCulled = false;

    this.glow.position.set(0, 1.6, 2.5);
    this.red.position.copy(WINDOW);
    this.blue.position.copy(WINDOW);
    scene.add(top, leg, this.glass, strip, cable, this.puddle, this.flames, this.cores, this.embers, this.glow, this.red, this.blue);
  }

  get burning(): boolean {
    return this.t >= 0.9;
  }

  start(): void {
    if (this.t < 0) this.t = 0;
  }

  /** Whether a point is in the flames. */
  burns(p: THREE.Vector3): boolean {
    return this.burning && this.doused < 0.5 && p.y < this.top && Math.hypot(p.x, p.z) < radiusAt(p.y) + 0.4;
  }

  /** Whether a point is close enough to the flames to feel them, without being in them. */
  near(p: THREE.Vector3): boolean {
    return this.burning && p.y < this.top + 1.6 && Math.hypot(p.x, p.z) < radiusAt(p.y) + 1.3;
  }

  update(dt: number, now: number): void {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;

    // The glass goes over towards the tree and rolls off the table.
    const tip = Math.min(1, t / 0.45);
    this.glass.rotation.z = -tip * 1.75;
    if (t > 0.45) {
      const fall = t - 0.45;
      this.glass.position.x = TABLE.x + 0.5 + Math.min(0.9, fall * 1.6);
      this.glass.position.y = Math.max(0.16, TABLE_H - 7 * fall * fall);
    }
    const water = this.glass.getObjectByName('water');
    if (water !== undefined) water.visible = t < 0.3;
    this.puddle.visible = t > 0.4;
    const spread = Math.min(1, Math.max(0, (t - 0.4) / 1.2));
    this.puddle.scale.setScalar(0.1 + 1.3 * spread);

    if (!this.burning) return;
    const age = t - 0.9;
    // A slow creep, until the star comes down: then it races to the top.
    if (this.rush) this.top = Math.max(this.top, Math.min(STAR_Y - 1, this.top + dt * 4.5));
    else this.top = Math.max(this.chase, Math.min(15, Math.max(this.top, 1.4) + dt * 0.06));
    const shown = this.rush
      ? Math.min(FLAMES, Math.floor(FLAMES_LOW + (this.top / STAR_Y) * FLAMES))
      : Math.min(FLAMES, Math.floor(Math.min(40, 10 + age * 6) + (this.top / STAR_Y) * FLAMES * 1.3));
    this.flames.count = shown * 2;
    this.cores.count = shown;
    const big = (this.rush ? 1.6 : 1) * (1 - this.doused);
    // Low down the flames crowd the floor; as the fire climbs they spread evenly up the tree.
    const spreadPow = this.rush ? 1 : 2 - Math.min(1, Math.max(0, (this.top - 3) / 5));
    for (let i = 0; i < shown; i++) {
      const f = this.seeds[i];
      if (f === undefined) continue;
      const y = 0.15 + f.h ** spreadPow * this.top;
      const r = radiusAt(Math.max(1.7, y)) * f.r;
      const size = big * f.s;
      // The tongue: it stretches and ducks, leans with the draught and turns on itself.
      const flick = 0.8 + 0.3 * Math.sin(now * 8 * f.s + f.p) + 0.18 * Math.sin(now * 21 + f.p * 3);
      this.tmpE.set(0.22 * Math.sin(now * 3.1 * f.s + f.p), now * 1.6 + f.p, 0.22 * Math.cos(now * 2.6 + f.p * 2));
      this.tmpQ.setFromEuler(this.tmpE);
      this.tmpP.set(Math.cos(f.a) * r, y, Math.sin(f.a) * r);
      this.tmpS.set(size * (1.15 - 0.2 * flick), size * 1.9 * flick, size * (1.15 - 0.2 * flick));
      this.flames.setMatrixAt(i * 2, this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS));
      this.tmpS.multiplyScalar(0.55);
      this.cores.setMatrixAt(i, this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS));
      // The lick: it breaks off the top, rises and thins out to nothing, over and over.
      const q = (now * (0.8 + 0.5 * f.s) + f.p) % 1;
      this.tmpP.y += size * (0.7 + 2.1 * q);
      this.tmpP.x += 0.25 * size * Math.sin(now * 4 + f.p) * q;
      this.tmpP.z += 0.25 * size * Math.cos(now * 3.3 + f.p) * q;
      const thin = size * 0.75 * (1 - q) * Math.min(1, q * 8);
      this.tmpS.set(thin, thin * 1.6, thin);
      this.flames.setMatrixAt(i * 2 + 1, this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS));
    }
    this.flames.instanceMatrix.needsUpdate = true;
    this.cores.instanceMatrix.needsUpdate = true;
    if (this.flames.instanceColor !== null) this.flames.instanceColor.needsUpdate = true;

    // Sparks drift up out of the flames and wander off.
    const pos = this.embers.geometry.getAttribute('position');
    const live = Math.min(EMBERS, shown * 2);
    for (let k = 0; k < live; k++) {
      const f = this.seeds[k % shown];
      if (f === undefined) continue;
      const own = (k * 0.618) % 1;
      const q = (now * (0.35 + 0.4 * own) + own * 7) % 1;
      const y = 0.15 + f.h ** spreadPow * this.top;
      const r = radiusAt(Math.max(1.7, y)) * f.r;
      pos.setXYZ(
        k,
        Math.cos(f.a) * r + 0.5 * Math.sin(now * 2.1 + k) * q,
        y + q * (2.2 + 3 * own) * big,
        Math.sin(f.a) * r + 0.5 * Math.cos(now * 1.7 + k * 1.3) * q,
      );
    }
    pos.needsUpdate = true;
    this.embers.geometry.setDrawRange(0, Math.floor(live * (1 - this.doused)));
    this.glow.intensity = Math.min(1, age / 2) * (14 + 5 * Math.sin(now * 11) + 3 * Math.sin(now * 27)) * (this.rush ? 3 : 1) * (1 - this.doused);
    if (this.rush) this.glow.position.y = Math.max(1.6, this.top * 0.6);

    // The fire engine takes a few seconds to arrive.
    const here = Math.min(1, Math.max(0, (age - 2) / 2));
    const phase = (now * 2.2) % 1;
    this.red.intensity = here * (phase < 0.5 ? 70 : 0);
    this.blue.intensity = here * (phase < 0.5 ? 0 : 90);
    if (here > 0) this.windowGlass.color.setHex(phase < 0.5 ? 0xb0182a : 0x2440d0);
  }
}
