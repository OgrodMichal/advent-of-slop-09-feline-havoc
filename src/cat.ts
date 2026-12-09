import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BOUGH_BIT, GRAVITY, ORNAMENT_BIT, type Branch, type Ent, type Ornament } from './level';
import { toLocal, toWorld, type Vec } from './util';

export interface CatInput {
  mx: number;
  my: number;
  /** Paw keys held: front left, front right, back left, back right. */
  held: boolean[];
  jump: boolean;
  /** Space still down: the leap goes on to its full height. */
  jumpHeld: boolean;
}

export interface Basis {
  right: THREE.Vector3;
  slope: THREE.Vector3;
  out: THREE.Vector3;
}

export interface Mods {
  strength: number;
  reach: number;
  drain: number;
  air: number;
}

export interface CatHooks {
  swat(orn: Ornament, dir: THREE.Vector3): void;
  grab(speed: number): void;
  pounce(): void;
  exhausted(): void;
}

export interface Paw {
  shoulder: THREE.Vector3;
  rest: THREE.Vector3;
  joint: RAPIER.ImpulseJoint | null;
  target: RAPIER.RigidBody | null;
  anchor: Vec;
  ent: Ent | null;
  heldT: number;
  swatT: number;
  /** After a slip the paw cannot take hold again for this long. */
  slipT: number;
  leg: THREE.Mesh;
  tip: THREE.Mesh;
}

const SOOT = new THREE.Color(0x1c1715);
const SOLID = (0x0002 << 16) | 0xffff;
const GHOST = (0x0002 << 16) | (0xffff & ~BOUGH_BIT & ~ORNAMENT_BIT);

export const PAW_COLORS = [0xff5d8f, 0x4cc9f0, 0xffd23f, 0x9ef01a];
const UP = new THREE.Vector3(0, 1, 0);
const FUR = 0xe8893a;

export class Cat {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly head: RAPIER.Collider;
  /** While a leap rises, the cat passes through boughs; it is solid again once it is clear of them. */
  ghost = 0;
  private leaping = false;
  /** Hauling itself up over the edge of a bough it hangs from. */
  mantling = false;
  private hoist: { host: Branch; t: number; from: Vec; via: Vec; to: Vec } | null = null;
  private coyote = 0;
  private jumpBuffer = 0;
  private airJumps = 1;
  private jumped = false;
  /** The bough under its feet, if it is on one. */
  standing: Branch | null = null;
  private stride = 0;
  private yaw = 0;
  private readonly tq = new THREE.Quaternion();
  private bend = 0;
  private readonly flat = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  readonly group = new THREE.Group();
  readonly paws: Paw[] = [];
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();

  stamina = 100;
  maxStamina = 100;
  exhausted = false;
  gripLock = 0;
  pounceCd = 0;
  grounded = false;
  touching = false;
  grips = 0;
  flash = 0;

  private readonly world: RAPIER.World;
  private readonly tail: THREE.Mesh[] = [];
  private readonly wings: THREE.Group;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly fur: { mat: THREE.MeshStandardMaterial; clean: THREE.Color }[] = [];
  /** How sooty the fur is, 0 to 1. It does not wash off. */
  soot = 0;
  private readonly dir = new THREE.Vector3();
  private readonly t1 = new THREE.Vector3();
  private readonly t2 = new THREE.Vector3();
  private readonly t3 = new THREE.Vector3();
  private readonly touchList: RAPIER.Collider[] = [];
  private time = 0;

  constructor(world: RAPIER.World, scene: THREE.Scene, start: Vec, yaw: number) {
    this.world = world;
    this.yaw = yaw;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(start.x, start.y, start.z)
        .setRotation(q)
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    // It stays on its feet: it only ever turns to face where it is going.
    this.body.setEnabledRotations(false, false, false, true);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.3, 0.1, 0.2, 0.07)
        .setDensity(10)
        .setFriction(0.55)
        .setRestitution(0.05),
      this.body,
    );
    this.collider.setCollisionGroups(SOLID);
    this.head = world.createCollider(
      RAPIER.ColliderDesc.ball(0.15).setTranslation(0.5, 0.06, 0).setDensity(2).setFriction(0.4),
      this.body,
    );
    this.head.setCollisionGroups(SOLID);

    // The looks.
    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0xfff4e0, roughness: 0.85, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: FUR, roughness: 0.85, flatShading: true });
    const black = new THREE.MeshStandardMaterial({ color: 0x2b2523, roughness: 0.85, flatShading: true });
    const white = new THREE.MeshStandardMaterial({ color: 0xfff4e0, roughness: 0.85, flatShading: true });
    for (const m of [this.bodyMat, dark, black, white]) this.fur.push({ mat: m, clean: m.color.clone() });
    // Everything of the trunk goes in one group that is squashed flat.
    const flat = this.flat;
    flat.scale.set(1, 0.8, 1.05);
    this.group.add(flat);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.23, 0.42, 1, 6), this.bodyMat);
    torso.rotation.z = Math.PI / 2;
    flat.add(torso);
    // A calico: white underneath, with orange and black patches thrown over the back.
    const patch = (parent: THREE.Object3D, mat: THREE.Material, r: number, x: number, y: number, z: number, sx = 1.25, sy = 0.7, sz = 1): void => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      parent.add(m);
    };
    patch(flat, dark, 0.17, 0.2, 0.11, 0.09);
    patch(flat, black, 0.16, -0.02, 0.12, -0.1);
    patch(flat, dark, 0.15, -0.26, 0.11, -0.06, 1.2, 0.75, 1.1);
    patch(flat, black, 0.13, -0.3, 0.07, 0.13, 1.1, 0.8, 0.9);
    patch(flat, black, 0.1, 0.3, 0.04, -0.17, 1.2, 0.9, 0.7);
    const belly = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), white);
    belly.scale.set(1.5, 0.6, 0.8);
    belly.position.set(0.05, -0.13, 0);
    flat.add(belly);
    // The head is its own group, a little smaller and lower than before.
    const headGroup = this.headGroup;
    headGroup.position.set(0.08, -0.04, 0);
    headGroup.scale.setScalar(0.82);
    this.group.add(headGroup);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), this.bodyMat);
    head.position.set(0.47, 0.1, 0);
    headGroup.add(head);
    patch(headGroup, dark, 0.13, 0.44, 0.2, 0.1, 1, 0.8, 1);
    patch(headGroup, black, 0.12, 0.43, 0.21, -0.11, 1, 0.8, 1);
    const muzzle = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 0), white);
    muzzle.position.set(0.62, 0.04, 0);
    muzzle.scale.set(0.8, 0.7, 1.2);
    headGroup.add(muzzle);
    const nose = new THREE.Mesh(
      new THREE.TetrahedronGeometry(0.04),
      new THREE.MeshStandardMaterial({ color: 0xff8fa3, flatShading: true }),
    );
    nose.position.set(0.7, 0.07, 0);
    headGroup.add(nose);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x9be564, emissive: 0x3a6b10, roughness: 0.4, flatShading: true });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    for (const z of [-0.09, 0.09]) {
      const eye = new THREE.Mesh(new THREE.OctahedronGeometry(0.055), eyeMat);
      eye.position.set(0.63, 0.16, z);
      const pupil = new THREE.Mesh(new THREE.OctahedronGeometry(0.03), pupilMat);
      pupil.position.set(0.035, 0, 0);
      pupil.scale.set(0.6, 1.2, 0.5);
      eye.add(pupil);
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.17, 4), z > 0 ? dark : black);
      ear.position.set(0.45, 0.31, z * 1.4);
      ear.rotation.x = z > 0 ? 0.25 : -0.25;
      headGroup.add(eye, ear);
    }
    for (let i = 0; i < 7; i++) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.12 - i * 0.008, 0.12 - i * 0.008, 0.12 - i * 0.008), i < 3 ? dark : i < 6 ? black : this.bodyMat);
      this.tail.push(seg);
      this.group.add(seg);
    }
    this.wings = new THREE.Group();
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x8899bb, side: THREE.DoubleSide, flatShading: true });
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.9, 5), wingMat);
      wing.scale.set(1, 1, 0.15);
      wing.rotation.x = s * 1.25;
      wing.position.set(0, 0.16, s * 0.48);
      this.wings.add(wing);
    }
    this.wings.visible = false;
    this.group.add(this.wings);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    scene.add(this.group);

    const legGeom = new THREE.CylinderGeometry(0.06, 0.05, 1, 5);
    const tipGeom = new THREE.BoxGeometry(0.13, 0.1, 0.13);
    for (const [i, [x, z]] of (
      [
        [0.36, -0.27],
        [0.36, 0.27],
        [-0.36, -0.27],
        [-0.36, 0.27],
      ] as const
    ).entries()) {
      const leg = new THREE.Mesh(legGeom, this.bodyMat);
      const tip = new THREE.Mesh(
        tipGeom,
        // Plain white socks.
        new THREE.MeshStandardMaterial({ color: 0xfff4e6, roughness: 0.85, flatShading: true }),
      );
      leg.castShadow = tip.castShadow = true;
      scene.add(leg, tip);
      this.paws.push({
        shoulder: new THREE.Vector3(x, -0.03, z),
        rest: new THREE.Vector3(x * 0.9, -0.13, z * 0.75),
        joint: null,
        target: null,
        anchor: { x: 0, y: 0, z: 0 },
        ent: null,
        heldT: 0,
        swatT: 0,
        slipT: 0,
        leg,
        tip,
      });
    }
    this.readPose();
  }

  private readPose(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    const v = this.body.linvel();
    this.pos.set(t.x, t.y, t.z);
    this.quat.set(r.x, r.y, r.z, r.w);
    this.vel.set(v.x, v.y, v.z);
  }

  release(paw: Paw): void {
    if (paw.joint !== null) this.world.removeImpulseJoint(paw.joint, true);
    paw.joint = null;
    paw.target = null;
    paw.ent = null;
    paw.heldT = 0;
  }

  releaseAll(): void {
    for (const paw of this.paws) this.release(paw);
    this.grips = 0;
  }

  /** Has to be called before a body is removed or turns loose. */
  releaseFrom(body: RAPIER.RigidBody): void {
    for (const paw of this.paws) if (paw.target !== null && paw.target.handle === body.handle) this.release(paw);
  }

  /** Throws the cat off whatever it holds. `v` is a change of velocity. */
  knock(v: Vec, lock: number): void {
    this.releaseAll();
    this.gripLock = Math.max(this.gripLock, lock);
    const m = this.body.mass();
    this.body.applyImpulse({ x: v.x * m, y: v.y * m, z: v.z * m }, true);
    this.flash = 0.35;
  }

  /**
   * Off something hot: straight up with velocity `v`, through the boughs above like a leap,
   * so that it always ends higher up the tree and never bounces back off the underside of one.
   */
  scorch(v: Vec, ghost = 1.3): void {
    this.releaseAll();
    this.gripLock = Math.max(this.gripLock, 0.3);
    this.body.setLinvel(v, true);
    this.leaping = false;
    this.ghost = ghost;
    this.setGhost(true);
    this.flash = 0.35;
  }

  /** A little more soot in the fur. */
  addSoot(amount: number): void {
    this.soot = Math.min(1, this.soot + amount);
    for (const f of this.fur) f.mat.color.copy(f.clean).lerp(SOOT, this.soot * 0.88);
  }

  /** Starts the haul round the edge of `host` on to its top. */
  private beginHoist(host: Branch): void {
    const from = toLocal(host.body, this.pos);
    const side = host.halfW + 0.5;
    // Round whichever edge is nearest: either side, or the tip.
    const toSide = side - Math.abs(from.z);
    const toTip = host.len + 0.5 - from.x;
    const via = { x: from.x, y: 0.45, z: from.z };
    if (toTip < toSide) via.x = host.len + 0.5;
    else via.z = Math.sign(from.z || 1) * side;
    const mid = host.halfW * 0.4;
    const to = {
      x: Math.min(host.len - 0.4, Math.max(0.4, from.x)),
      y: 0.34,
      z: Math.min(mid, Math.max(-mid, from.z)),
    };
    this.releaseAll();
    this.hoist = { host, t: 0, from, via, to };
    // For the third of a second it takes, the wood it is climbing round does not push back.
    this.setGhost(true);
    // It is the hardest thing a cat does all evening: a few in a row and it has to rest.
    this.stamina -= 14;
  }

  teleport(p: Vec): void {
    this.hoist = null;
    this.setGhost(false);
    this.releaseAll();
    this.body.setTranslation(p, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.readPose();
  }

  /** One physics step of the cat: reads its contacts, then pushes, grips and pounces. */
  private setGhost(on: boolean): void {
    this.collider.setCollisionGroups(on ? GHOST : SOLID);
    this.head.setCollisionGroups(on ? GHOST : SOLID);
    if (!on) this.ghost = 0;
  }

  /**
   * One physics step of the cat, as a platformer: run, jump (and once more in the air),
   * and climb on to a bough when a jump brings it up against the edge of one.
   */
  step(
    dt: number,
    inp: CatInput,
    basis: Basis,
    mods: Mods,
    ents: Map<number, Ent>,
    hooks: CatHooks,
    insideBough: (p: Vec) => boolean,
    ledgeFor: (p: Vec) => Branch | null,
  ): void {
    const b = this.body;
    this.time += dt;
    this.readPose();
    b.resetForces(true);
    b.resetTorques(true);
    this.gripLock = Math.max(0, this.gripLock - dt);
    this.pounceCd = Math.max(0, this.pounceCd - dt);
    this.flash = Math.max(0, this.flash - dt);
    for (const paw of this.paws) paw.swatT = Math.max(0, paw.swatT - dt);

    const speed = this.vel.length();
    if (speed > 26) {
      this.vel.multiplyScalar(26 / speed);
      b.setLinvel(this.vel, true);
    }

    // What it stands on decides how well its feet hold.
    this.touching = false;
    this.grounded = false;
    this.standing = null;
    let hold = 1;
    this.touchList.length = 0;
    // A pair with a body removed in this step (a shattered ornament) comes back as null.
    this.world.contactPairsWith(this.collider, (c2: RAPIER.Collider | null) => {
      if (c2 !== null) this.touchList.push(c2);
    });
    for (const c2 of this.touchList) {
      this.world.contactPair(this.collider, c2, (manifold) => {
        if (manifold.numContacts() === 0) return;
        this.touching = true;
        if (Math.abs(manifold.normal().y) <= 0.5) return;
        this.grounded = true;
        const e = ents.get(c2.handle);
        if (e?.kind !== 'branch') return;
        if (!e.branch.broken) this.standing = e.branch;
        if (mods.reach > 1) return;
        if (e.branch.type === 'icy') hold = Math.min(hold, 0.14);
        else if (e.branch.back > 0) hold = Math.min(hold, 0.04 + (1 - e.branch.back) ** 2 * 0.5);
      });
    }

    // Half way over the edge of a bough: nothing else happens until it is up.
    if (this.hoist !== null) {
      const h = this.hoist;
      h.t += dt / 0.34;
      const u = Math.min(1, h.t);
      const e = u * u * (3 - 2 * u);
      // Out round the edge and over: a curve from where it hung, by the corner, to the top.
      const a0 = (1 - e) * (1 - e);
      const a1 = 2 * e * (1 - e);
      const a2 = e * e;
      const at = {
        x: a0 * h.from.x + a1 * h.via.x + a2 * h.to.x,
        y: a0 * h.from.y + a1 * h.via.y + a2 * h.to.y,
        z: a0 * h.from.z + a1 * h.via.z + a2 * h.to.z,
      };
      b.setTranslation(toWorld(h.host.body, at, this.t2), true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.mantling = true;
      if (u >= 1 || h.host.removed || h.host.broken) {
        this.hoist = null;
        this.mantling = false;
        this.setGhost(false);
        this.coyote = 0.12;
        this.airJumps = 1;
        // One bough per jump: it does not go on up the tree by itself.
        this.jumped = false;
      }
      return;
    }

    // Running. Up on the stick is towards the trunk, as the camera looks at it.
    this.dir.set(0, 0, 0).addScaledVector(basis.right, inp.mx).addScaledVector(basis.out, -inp.my);
    const mag = Math.min(1, this.dir.length());
    const hasInput = mag > 0.08;
    if (hasInput) this.dir.normalize();
    const k = Math.sqrt(mods.strength);
    if (this.grounded) {
      this.coyote = 0.12;
      this.airJumps = 1;
      if (this.pounceCd <= 0) this.jumped = false;
    } else this.coyote -= dt;

    if (this.gripLock <= 0) {
      const top = 4.6 * k * mag;
      // On the ground the feet decide; in the air there is less to push against.
      const grip = this.grounded ? 15 * hold : hasInput ? 5 * Math.max(1, mods.air * 0.5) : 1.2;
      const f = Math.min(1, grip * dt);
      const v = b.linvel();
      const tx = hasInput ? this.dir.x * top : 0;
      const tz = hasInput ? this.dir.z * top : 0;
      b.setLinvel({ x: v.x + (tx - v.x) * f, y: v.y, z: v.z + (tz - v.z) * f }, true);
      if (hasInput) {
        // It looks where it is going.
        const want = Math.atan2(-this.dir.z, this.dir.x);
        let diff = want - this.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        this.yaw += diff * Math.min(1, dt * 12);
        b.setRotation(this.tq.setFromAxisAngle(UP, this.yaw), true);
      }
    }
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);

    // Jumping: Space, with a moment of grace after walking off an edge, and one more in the air.
    if (inp.jump) this.jumpBuffer = 0.14;
    else this.jumpBuffer -= dt;
    if (this.jumpBuffer > 0 && this.pounceCd <= 0 && this.gripLock <= 0) {
      const ground = this.coyote > 0;
      if (ground || this.airJumps > 0) {
        if (!ground) this.airJumps--;
        const v = b.linvel();
        b.setLinvel({ x: v.x, y: (ground ? 9.7 : 8.2) * k, z: v.z }, true);
        this.leaping = true;
        this.jumped = true;
        this.coyote = 0;
        this.jumpBuffer = 0;
        this.pounceCd = 0.18;
        hooks.pounce();
      }
    }
    // Letting go of Space early cuts the jump short: a tap is a hop of one level.
    if (this.leaping) {
      const vy = b.linvel().y;
      if (vy <= 4.6) this.leaping = false;
      else if (!inp.jumpHeld) {
        const v = b.linvel();
        b.setLinvel({ x: v.x, y: 4.6, z: v.z }, true);
        this.leaping = false;
      }
    }

    // It only ever climbs when asked: in the air after a jump of its own, with Space held down.
    if (
      !this.grounded &&
      this.gripLock <= 0 &&
      this.ghost <= 0 &&
      !this.exhausted &&
      this.jumped &&
      inp.jumpHeld &&
      b.linvel().y < 3
    ) {
      const host = ledgeFor(this.pos);
      if (host !== null) {
        this.beginHoist(host);
        hooks.grab(this.vel.length());
      }
    }

    // The jump out of a fire goes through the boughs; past the top of it the cat is solid again.
    if (this.ghost > 0) {
      this.ghost -= dt;
      const rising = b.linvel().y > 0.4;
      if (this.ghost <= 0 || (!rising && !insideBough(this.pos))) this.setGhost(false);
    }

    // Climbing takes it out of a cat; standing gives it back.
    if (this.grounded) this.stamina += 40 * dt;
    this.stamina = Math.min(this.maxStamina, this.stamina);
    if (this.stamina <= 0 && !this.exhausted) {
      this.stamina = 0;
      this.exhausted = true;
      hooks.exhausted();
    }
    if (this.exhausted && this.stamina >= 30) this.exhausted = false;
  }

  /** Moves the meshes to where the physics left the body. */
  render(wings: boolean, glow: number): void {
    this.readPose();
    // The body rides on its legs, a little above where the physics has it, and bobs as it walks.
    this.group.position.copy(this.pos);
    this.group.position.y += 0.13 + (this.grounded ? Math.abs(Math.sin(this.stride)) * 0.025 : 0);
    this.group.quaternion.copy(this.quat);
    // The body arches when it hauls itself up, and sags a little when it just hangs.
    const want = this.mantling ? 0.55 : !this.grounded && this.vel.y > 2 ? 0.25 : !this.grounded && this.vel.y < -3 ? -0.2 : 0;
    this.bend += (want - this.bend) * 0.15;
    this.flat.rotation.z = this.bend * 0.35;
    this.headGroup.rotation.z = this.bend;
    this.wings.visible = wings;
    if (wings) this.wings.scale.y = 1 + Math.sin(this.time * 18) * 0.15;
    this.bodyMat.emissive.setRGB(
      this.flash > 0 ? 1 : glow * 0.1,
      this.flash > 0 ? 1 : glow * 0.35,
      this.flash > 0 ? 0.6 : 0,
    );
    const sway = Math.sin(this.time * 5) * (0.5 + Math.min(1, this.vel.length() / 6));
    for (const [i, seg] of this.tail.entries()) {
      const u = i / (this.tail.length - 1);
      seg.position.set(-0.46 - u * 0.3, 0.02 + u * u * 0.3, Math.sin(u * 2.2 + this.time * 3) * 0.1 * u * sway);
    }
    // It walks: diagonal pairs of legs step together, as fast as it is going.
    const run = Math.hypot(this.vel.x, this.vel.z);
    const walking = this.grounded && run > 0.3;
    if (walking) this.stride += run * 0.075;
    for (const [i, paw] of this.paws.entries()) {
      const shoulder = this.t1.copy(paw.shoulder).applyQuaternion(this.quat).add(this.group.position);
      const tip = this.t2.copy(paw.rest);
      const front = i < 2;
      if (this.mantling) {
        // Front paws up over the edge, back ones trailing.
        tip.x += front ? 0.18 : -0.12;
        tip.y += front ? 0.3 : -0.05;
      } else if (!this.grounded) {
        // Stretched out in a jump, gathered in for the landing.
        const reach = THREE.MathUtils.clamp(this.vel.y / 8, -0.6, 1);
        tip.x += (front ? 0.2 : -0.2) * reach;
        tip.y += 0.07;
      } else if (walking) {
        const ph = this.stride + (i === 0 || i === 3 ? 0 : Math.PI);
        tip.x += Math.cos(ph) * 0.13;
        tip.y += Math.max(0, Math.sin(ph)) * 0.09;
      }
      if (paw.swatT > 0) {
        tip.x += Math.sin((paw.swatT / 0.25) * Math.PI) * 0.3;
        tip.y += 0.15;
      }
      tip.applyQuaternion(this.quat).add(this.pos);
      paw.tip.position.copy(tip);
      const d = this.t3.copy(tip).sub(shoulder);
      const len = Math.max(0.02, d.length());
      paw.leg.position.copy(shoulder).addScaledVector(d, 0.5);
      paw.leg.scale.set(1, len, 1);
      paw.leg.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
    }
  }
}
