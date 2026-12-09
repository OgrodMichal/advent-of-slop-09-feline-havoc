import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { clamp, mulberry32, toWorld, type Vec } from './util';

export const GRAVITY = 14;
export const TIERS = 20;
export const TIER_Y0 = 1.7;
export const TIER_DY = 1.0;
export const STAR_Y = 22.6;
/** How far behind the trunk the corner of the room is. */
const CORNER = 10.4;
const DROOP = 0.07;
const BRANCH_HALF_T = 0.11;
/** Boughs are in a collision group of their own, so that a leaping cat can pass up through them. */
export const BOUGH_BIT = 0x0004;
const BOUGH_GROUPS = (BOUGH_BIT << 16) | 0xffff;
/** Hanging ornaments too: on its stiff string one would stop a leap like a wall. */
export const ORNAMENT_BIT = 0x0008;
const BROWN = new THREE.Color(0x5a3414);
const CHARCOAL = new THREE.Color(0x0d0b0a);
const EMBER = new THREE.Color(0xb02a08);

/** How far the branches reach at a height. */
export const radiusAt = (y: number): number => 0.95 + 5.8 * clamp(1 - (y - TIER_Y0) / (TIERS * TIER_DY), 0, 1);
const trunkR = (y: number): number => 0.58 - 0.42 * clamp(y / 22, 0, 1);

export type BranchType = 'normal' | 'brittle' | 'icy' | 'electric';
export type PowerKind = 'catnip' | 'yarn' | 'fish' | 'wings' | 'sap';

export interface Branch {
  type: BranchType;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  index: number;
  tier: number;
  len: number;
  halfW: number;
  load: number;
  cracked: boolean;
  broken: boolean;
  removed: boolean;
  deadT: number;
  phase: number;
  live: boolean;
  bulbs: THREE.MeshBasicMaterial | null;
  bulbGroup: THREE.Group | null;
  ornaments: Ornament[];
  bellHost: boolean;
  /**
   * How far round the back of the tree it is, 0 to 1. The further back, the steeper, narrower
   * and slipperier the bough, and the sooner claws let go of it.
   */
  back: number;
  /** How long it has been in the fire, in seconds. */
  burnT: number;
}

export interface Ornament {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  joint: RAPIER.ImpulseJoint | null;
  mesh: THREE.Group;
  string: THREE.Mesh;
  r: number;
  points: number;
  color: THREE.Color;
  isBell: boolean;
  attached: boolean;
  looseT: number;
  prevSpeed: number;
  dead: boolean;
  y0: number;
}

export interface Bell {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  rope: THREE.Mesh;
  pivot: THREE.Vector3;
  tangent: THREE.Vector3;
  len: number;
  phase: number;
  period: number;
  pos: THREE.Vector3;
  hitCd: number;
}

export interface Garland {
  y: number;
  r: number;
  mesh: THREE.Mesh;
  cd: number;
  wobble: number;
}

export interface Pad {
  pos: THREE.Vector3;
  top: THREE.Mesh;
  cd: number;
  squash: number;
}

export interface PowerSpot {
  kind: PowerKind;
  pos: THREE.Vector3;
}

export type Ent =
  | { kind: 'floor' }
  | { kind: 'trunk' }
  | { kind: 'gift' }
  | { kind: 'bell' }
  | { kind: 'branch'; branch: Branch }
  | { kind: 'ornament'; orn: Ornament };

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const ORNAMENT_COLORS = [0xd92b3a, 0x2f6fe0, 0xf2b632, 0xc64fd6, 0x23b5a8, 0xf06a2a, 0xe9e9f2];
const LIGHT_COLORS = [0xffd27a, 0xff6b6b, 0x7ad7ff, 0x9dff8a, 0xffa3f0];

/** The top view of one bough: a strip with needles on both sides and a pointed tip. */
function boughGeometry(): THREE.BufferGeometry {
  const teeth = 6;
  const upper: [number, number][] = [];
  const half = (x: number): number => 0.5 * (1 - 0.3 * x);
  for (let i = 0; i < teeth; i++) {
    const x0 = (i / teeth) * 0.9;
    const x1 = ((i + 0.72) / teeth) * 0.9;
    upper.push([x0, half(x0) * 0.72], [x1, half(x1) * 1.12]);
  }
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const [x, z] of upper) shape.lineTo(x, z);
  shape.lineTo(1.1, 0);
  for (const [x, z] of upper.toReversed()) shape.lineTo(x, -z);
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, -0.5, 0);
  return geom;
}

function starGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 === 0 ? 0.62 : 0.27;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelSize: 0.05,
    bevelThickness: 0.05,
    bevelSegments: 1,
  });
  geom.translate(0, 0, -0.08);
  return geom;
}

export class Level {
  readonly ents = new Map<number, Ent>();
  readonly branches: Branch[] = [];
  readonly specials: Branch[] = [];
  readonly ornaments: Ornament[] = [];
  readonly bells: Bell[] = [];
  readonly garlands: Garland[] = [];
  readonly pads: Pad[] = [];
  readonly powerSpots: PowerSpot[] = [];
  readonly star: THREE.Group;
  readonly starPos = new THREE.Vector3(0, STAR_Y, 0);
  /** The door, hung on its hinge, and where it is: for the last scene. */
  readonly doorPivot = new THREE.Group();
  readonly doorQ = new THREE.Quaternion();
  readonly doorPos = new THREE.Vector3();
  readonly doorIn = new THREE.Vector3();
  /** The colours each bough had before any fire, by its index. */
  private readonly fresh: { top: THREE.Color; under: THREE.Color }[] = [];
  private readonly tmpC = new THREE.Color();
  /** The night in the window. It changes colour when the fire engine arrives. */
  readonly windowGlass = new THREE.MeshBasicMaterial({ color: 0x16254f });

  private readonly rng = mulberry32(20261209);
  private readonly boughs: THREE.InstancedMesh;
  private readonly fringes: THREE.InstancedMesh;
  private readonly world: RAPIER.World;
  private readonly scene: THREE.Scene;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpS = new THREE.Vector3();

  constructor(world: RAPIER.World, scene: THREE.Scene) {
    this.world = world;
    this.scene = scene;

    const geom = boughGeometry();
    const max = 260;
    this.boughs = new THREE.InstancedMesh(
      geom,
      new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }),
      max,
    );
    this.fringes = new THREE.InstancedMesh(
      geom,
      new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
      max,
    );
    this.boughs.castShadow = this.boughs.receiveShadow = true;
    this.fringes.castShadow = this.fringes.receiveShadow = true;
    this.boughs.frustumCulled = this.fringes.frustumCulled = false;
    this.boughs.count = this.fringes.count = 0;
    scene.add(this.boughs, this.fringes);

    this.buildRoom();
    this.buildTrunk();
    this.buildBranches();
    this.buildGarlands();
    this.buildGifts();
    this.buildBed();
    this.star = this.buildStar();
    this.boughs.instanceMatrix.needsUpdate = true;
    this.fringes.instanceMatrix.needsUpdate = true;
    if (this.boughs.instanceColor !== null) this.boughs.instanceColor.needsUpdate = true;
    if (this.fringes.instanceColor !== null) this.fringes.instanceColor.needsUpdate = true;
  }

  get totalOrnaments(): number {
    return this.ornaments.length;
  }

  /** A solid box that is part of the room. */
  addBlock(pos: Vec, half: Vec): void {
    this.fixedCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(0.6), pos, { kind: 'floor' });
  }

  /** The cat's own bed, by the wall on the right. Lying still in it is one way to end the evening. */
  readonly bedPos = new THREE.Vector3(7.4, 0.2, 5.6);

  private buildBed(): void {
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.26, 10, 28),
      new THREE.MeshStandardMaterial({ color: 0x4a6fb5, roughness: 0.95 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(this.bedPos.x, 0.26, this.bedPos.z);
    const cushion = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 0.9, 0.2, 24),
      new THREE.MeshStandardMaterial({ color: 0xf3e6c8, roughness: 1 }),
    );
    cushion.position.set(this.bedPos.x, 0.1, this.bedPos.z);
    const paw = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 16),
      new THREE.MeshStandardMaterial({ color: 0xe3a0a8, roughness: 1 }),
    );
    paw.rotation.x = -Math.PI / 2;
    paw.position.set(this.bedPos.x, 0.205, this.bedPos.z);
    rim.castShadow = true;
    cushion.receiveShadow = true;
    this.scene.add(rim, cushion, paw);
    this.addBlock({ x: this.bedPos.x, y: 0.1, z: this.bedPos.z }, { x: 0.8, y: 0.1, z: 0.8 });
  }

  private fixedCollider(desc: RAPIER.ColliderDesc, pos: Vec, ent: Ent, rot?: THREE.Quaternion): RAPIER.Collider {
    const bd = RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y, pos.z);
    if (rot !== undefined) bd.setRotation(rot);
    const collider = this.world.createCollider(desc, this.world.createRigidBody(bd));
    this.ents.set(collider.handle, ent);
    return collider;
  }

  private buildRoom(): void {
    this.fixedCollider(RAPIER.ColliderDesc.cuboid(60, 0.5, 60).setFriction(0.9), { x: 0, y: -0.5, z: 0 }, {
      kind: 'floor',
    });
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(46, 64),
      new THREE.MeshStandardMaterial({ color: 0x4f3222, roughness: 0.8 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(9.6, 64),
      new THREE.MeshStandardMaterial({ color: 0x7d1a2b, roughness: 1 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.y = 0.012;
    rug.receiveShadow = true;
    const trim = new THREE.Mesh(
      new THREE.RingGeometry(8.7, 9.1, 64),
      new THREE.MeshStandardMaterial({ color: 0xf0dcae, roughness: 1 }),
    );
    trim.rotation.x = -Math.PI / 2;
    trim.position.y = 0.02;
    trim.receiveShadow = true;
    this.scene.add(floor, rug, trim);

    // The tree stands in a corner of the room: two walls meet behind it.
    const apex = new THREE.Vector3(0, 0, -CORNER);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x6f8f7a, roughness: 0.95 });
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xe9dcc3, roughness: 0.7 });
    const HEIGHT = 30;
    const LENGTH = 44;
    for (const side of [1, -1]) {
      const along = new THREE.Vector3(side, 0, 1).normalize();
      const normal = new THREE.Vector3(-side, 0, 1).normalize();
      const q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, (-side * Math.PI) / 4);
      const at = (s: number, y: number, off: number): THREE.Vector3 =>
        apex.clone().addScaledVector(along, s).addScaledVector(normal, off).setY(y);

      const wall = new THREE.Mesh(new THREE.PlaneGeometry(LENGTH, HEIGHT), wallMat);
      wall.position.copy(at(LENGTH / 2, HEIGHT / 2, 0));
      wall.quaternion.copy(q);
      wall.receiveShadow = true;
      const skirting = new THREE.Mesh(new THREE.BoxGeometry(LENGTH, 0.7, 0.12), boardMat);
      skirting.position.copy(at(LENGTH / 2, 0.35, 0.06));
      skirting.quaternion.copy(q);
      this.scene.add(wall, skirting);
      const centre = at(LENGTH / 2, HEIGHT / 2, -0.4);
      this.fixedCollider(RAPIER.ColliderDesc.cuboid(LENGTH / 2, HEIGHT / 2, 0.4).setFriction(0.3), centre, { kind: 'floor' }, q);

      if (side === 1) {
        // A window on to the night.
        const frame = new THREE.Mesh(new THREE.BoxGeometry(6.4, 8.4, 0.16), boardMat);
        frame.position.copy(at(19, 9, 0.08));
        frame.quaternion.copy(q);
        const night = new THREE.Mesh(
          new THREE.PlaneGeometry(5.6, 7.6),
          this.windowGlass,
        );
        night.position.copy(at(19, 9, 0.18));
        night.quaternion.copy(q);
        const barV = new THREE.Mesh(new THREE.BoxGeometry(0.2, 7.6, 0.06), boardMat);
        barV.position.copy(at(19, 9, 0.2));
        barV.quaternion.copy(q);
        const barH = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.2, 0.06), boardMat);
        barH.position.copy(at(19, 9, 0.2));
        barH.quaternion.copy(q);
        const moon = new THREE.Mesh(new THREE.CircleGeometry(0.7, 20), new THREE.MeshBasicMaterial({ color: 0xfff3c8 }));
        moon.position.copy(at(20.4, 11, 0.19));
        moon.quaternion.copy(q);
        this.scene.add(frame, night, barV, barH, moon);
      } else {
        // The door the humans will come in by.
        const door = new THREE.Mesh(
          new THREE.BoxGeometry(4.2, 8.6, 0.14),
          new THREE.MeshStandardMaterial({ color: 0x5b3b24, roughness: 0.6 }),
        );
        // It hangs on a pivot at its hinge edge, so that it can swing open at the end.
        door.position.set(2.1, 4.3, 0.07);
        this.doorPivot.position.copy(at(22.1, 0, 0));
        this.doorPivot.quaternion.copy(q);
        this.doorQ.copy(q);
        this.doorPos.copy(at(20, 0, 0));
        this.doorIn.copy(normal);
        const hall = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 8.6), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
        hall.position.copy(at(20, 4.3, 0.02));
        hall.quaternion.copy(q);
        const knob = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 10, 8),
          new THREE.MeshStandardMaterial({ color: 0xe0b040, metalness: 0.8, roughness: 0.3 }),
        );
        knob.position.set(3.6, 4, 0.25);
        this.doorPivot.add(door, knob);
        this.scene.add(this.doorPivot, hall);
      }
    }
  }

  private buildTrunk(): void {
    const bark = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1, flatShading: true });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.6, 22.2, 9), bark);
    trunk.position.y = 11.1;
    trunk.castShadow = trunk.receiveShadow = true;
    this.scene.add(trunk);
    for (const [y, hh, r] of [
      [4, 4, 0.52],
      [12, 4, 0.4],
      [19.2, 3.2, 0.26],
    ] as const) {
      this.fixedCollider(RAPIER.ColliderDesc.cylinder(hh, r).setFriction(0.9), { x: 0, y, z: 0 }, { kind: 'trunk' });
    }
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 0.9, 0.9, 16),
      new THREE.MeshStandardMaterial({ color: 0xb3262e, roughness: 0.6 }),
    );
    pot.position.y = 0.45;
    pot.castShadow = pot.receiveShadow = true;
    this.scene.add(pot);
    this.fixedCollider(RAPIER.ColliderDesc.cylinder(0.45, 1.1).setFriction(0.9), { x: 0, y: 0.45, z: 0 }, {
      kind: 'gift',
    });
  }

  /** Writes the two instances of a bough from the pose of its body. */
  /**
   * A bough that has been in the fire for `burnT` seconds: its needles brown, then blacken,
   * with a dull glow of embers once it is well alight.
   */
  char(b: Branch, dt: number): void {
    const before = Math.min(1, b.burnT / 14);
    b.burnT += dt;
    const now = Math.min(1, b.burnT / 14);
    // The colour only moves in steps, so that the buffers are not rewritten every frame.
    if (Math.floor(now * 24) === Math.floor(before * 24) && now < 1) return;
    const fresh = this.fresh[b.index];
    if (fresh === undefined) return;
    const scorch = Math.min(1, now * 2);
    const black = Math.max(0, now * 2 - 1);
    const c = this.tmpC;
    c.copy(fresh.top).lerp(BROWN, scorch).lerp(CHARCOAL, black * 0.9);
    this.boughs.setColorAt(b.index, c);
    c.copy(fresh.under).lerp(BROWN, scorch * 0.8).lerp(EMBER, black * 0.55);
    this.fringes.setColorAt(b.index, c);
    if (this.boughs.instanceColor !== null) this.boughs.instanceColor.needsUpdate = true;
    if (this.fringes.instanceColor !== null) this.fringes.instanceColor.needsUpdate = true;
  }

  syncBranch(b: Branch, scale = 1): void {
    const t = b.body.translation();
    const r = b.body.rotation();
    this.tmpQ.set(r.x, r.y, r.z, r.w);
    this.tmpP.set(t.x, t.y, t.z);
    this.tmpS.set(b.len * scale, 0.22 * scale, b.halfW * 2.25 * scale);
    this.boughs.setMatrixAt(b.index, this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS));
    this.tmpP.set(0.02, -0.15, 0).applyQuaternion(this.tmpQ).add(t);
    this.tmpS.set(b.len * 0.9 * scale, 0.16 * scale, b.halfW * 2.9 * scale);
    this.fringes.setMatrixAt(b.index, this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS));
    this.boughs.instanceMatrix.needsUpdate = true;
    this.fringes.instanceMatrix.needsUpdate = true;
    if (b.bulbGroup !== null) {
      b.bulbGroup.position.set(t.x, t.y, t.z);
      b.bulbGroup.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  private addBranch(
    tier: number,
    y: number,
    angle: number,
    len: number,
    type: BranchType,
    width?: number,
    back = 0,
  ): Branch {
    const rng = this.rng;
    const r0 = trunkR(y) * 0.7;
    const halfW = Math.min(width ?? 1, clamp(len * 0.24, 0.26, 0.6)) * (1 - 0.5 * back);
    const q = new THREE.Quaternion()
      .setFromAxisAngle(Y_AXIS, -angle)
      .multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -DROOP - back * 0.55));
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(Math.cos(angle) * r0, y, Math.sin(angle) * r0)
        .setRotation(q),
    );
    const desc = RAPIER.ColliderDesc.cuboid(len / 2, BRANCH_HALF_T, halfW)
      .setTranslation(len / 2, 0, 0)
      .setCollisionGroups(BOUGH_GROUPS)
      .setDensity(0.5)
      .setFriction(type === 'icy' ? 0.02 : back > 0 ? 0.3 * (1 - back) + 0.02 : 0.9);
    if (type === 'icy' || back > 0) desc.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const collider = this.world.createCollider(desc, body);
    const index = this.boughs.count;
    this.boughs.count = this.fringes.count = index + 1;
    const branch: Branch = {
      type,
      body,
      collider,
      index,
      tier,
      len,
      halfW,
      load: 0,
      cracked: false,
      broken: false,
      removed: false,
      deadT: 0,
      phase: rng() * 5,
      live: false,
      bulbs: null,
      bulbGroup: null,
      ornaments: [],
      bellHost: false,
      back,
      burnT: 0,
    };
    this.ents.set(collider.handle, { kind: 'branch', branch });
    this.branches.push(branch);
    if (type !== 'normal') this.specials.push(branch);

    const top = new THREE.Color();
    const under = new THREE.Color();
    if (type === 'brittle') {
      top.setHSL(0.08, 0.55, 0.3 + rng() * 0.05);
      under.setHSL(0.07, 0.5, 0.2);
    } else if (type === 'icy') {
      top.setHSL(0.55, 0.75, 0.82);
      under.setHSL(0.56, 0.6, 0.62);
    } else if (back > 0) {
      // Darker the further back, so that it reads as the side nobody looks at.
      top.setHSL(0.39, 0.4, 0.17 - 0.08 * back + rng() * 0.02);
      under.setHSL(0.4, 0.4, 0.09 - 0.04 * back);
    } else {
      top.setHSL(0.36 + rng() * 0.04, 0.5, 0.2 + rng() * 0.07);
      under.setHSL(0.38, 0.55, 0.11 + rng() * 0.03);
    }
    this.boughs.setColorAt(index, top);
    this.fringes.setColorAt(index, under);
    this.fresh.push({ top: top.clone(), under: under.clone() });

    if (type === 'electric') {
      const mat = new THREE.MeshBasicMaterial({ color: 0x554422 });
      const group = new THREE.Group();
      const bulbGeom = new THREE.SphereGeometry(0.085, 8, 6);
      const count = Math.max(3, Math.round(len * 2.2));
      for (let i = 0; i < count; i++) {
        const bulb = new THREE.Mesh(bulbGeom, mat);
        const side = i % 2 === 0 ? 1 : -1;
        bulb.position.set(((i + 0.6) / count) * len, 0.13, side * halfW * 0.75);
        group.add(bulb);
      }
      const wire = new THREE.Mesh(
        new THREE.BoxGeometry(len, 0.03, 0.05),
        new THREE.MeshBasicMaterial({ color: 0x1a1a1a }),
      );
      wire.position.set(len / 2, 0.12, 0);
      group.add(wire);
      this.scene.add(group);
      branch.bulbs = mat;
      branch.bulbGroup = group;
    }
    this.syncBranch(branch);
    return branch;
  }

  private addOrnament(branch: Branch, lx: number, lz: number, y0: number): void {
    const rng = this.rng;
    const roll = rng();
    const isBell = branch.tier > 7 && roll < 0.14;
    const big = !isBell && roll < 0.36;
    // Big at the bottom of the tree, small at the top, as on a real one.
    const scale = 0.55 + 0.9 * (1 - branch.tier / (TIERS - 1));
    const r = (isBell ? 0.2 : big ? 0.23 : 0.17) * scale;
    const points = isBell ? 50 : big ? 25 : 10;
    // The string is cut so that even the biggest one clears the bough a level below.
    const strLen = clamp(0.14 + rng() * 0.14, 0.05, 0.84 - BRANCH_HALF_T - 2 * r);
    const anchorL = { x: lx, y: -BRANCH_HALF_T, z: lz };
    const anchorW = toWorld(branch.body, anchorL, new THREE.Vector3());
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(anchorW.x, anchorW.y - strLen - r, anchorW.z)
        .setLinearDamping(0.25)
        .setAngularDamping(0.8),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(r)
        .setDensity(0.8)
        .setRestitution(0.35)
        .setFriction(0.4)
        .setCollisionGroups((ORNAMENT_BIT << 16) | 0xffff),
      body,
    );
    const joint = this.world.createImpulseJoint(
      RAPIER.JointData.spherical(anchorL, { x: 0, y: r + strLen, z: 0 }),
      branch.body,
      body,
      true,
    );
    const color = new THREE.Color(isBell ? 0xf2c230 : ORNAMENT_COLORS[Math.floor(rng() * ORNAMENT_COLORS.length)]);
    const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.65, roughness: 0.22 });
    const mesh = new THREE.Group();
    const ball = isBell
      ? new THREE.Mesh(new THREE.CylinderGeometry(r * 0.4, r, r * 1.7, 12), mat)
      : new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat);
    ball.castShadow = true;
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.28, r * 0.28, 0.07, 8),
      new THREE.MeshStandardMaterial({ color: 0xd9b54a, metalness: 0.8, roughness: 0.3 }),
    );
    cap.position.y = r;
    const string = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, strLen, 4),
      new THREE.MeshBasicMaterial({ color: 0xe8dcb5 }),
    );
    string.position.y = r + strLen / 2;
    mesh.add(ball, cap, string);
    this.scene.add(mesh);
    const orn: Ornament = {
      body,
      collider,
      joint,
      mesh,
      string,
      r,
      points,
      color,
      isBell,
      attached: true,
      looseT: 0,
      prevSpeed: 0,
      dead: false,
      y0,
    };
    this.ents.set(collider.handle, { kind: 'ornament', orn });
    this.ornaments.push(orn);
    branch.ornaments.push(orn);
  }

  /**
   * The way up is laid out by hand, on the side of the tree that faces the room.
   * Every fourth level is a wide landing. Between two landings there are three ways:
   * left, three broad safe boughs; right, three trapped boughs heavy with ornaments;
   * and the shortcut, one dry bough half way, two big leaps and no time to rest.
   * The back of the tree is filled in with plain boughs.
   */
  private buildBranches(): void {
    const rng = this.rng;
    const front = Math.PI / 2;
    const deg = Math.PI / 180;
    const GREEN = 0x9dff8a;
    const lights: { pos: THREE.Vector3; color: number }[] = [];
    const yOf = (tier: number): number => TIER_Y0 + tier * TIER_DY;
    const reach = (tier: number): number => radiusAt(yOf(tier)) - trunkR(yOf(tier)) * 0.7;

    const place = (
      tier: number,
      angleDeg: number,
      type: BranchType,
      opts: {
        len?: number;
        w?: number;
        orn?: number;
        power?: PowerKind;
        light?: number;
        bell?: boolean;
        back?: number;
      } = {},
    ): void => {
      const angle = front + angleDeg * deg;
      const base = reach(tier) * (opts.len ?? 1);
      const branch = this.addBranch(
        tier,
        yOf(tier),
        angle,
        base + (opts.bell === true ? 1.1 : 0),
        type,
        opts.w,
        opts.back ?? 0,
      );
      if (opts.bell === true) {
        branch.bellHost = true;
        this.addBell(branch, angle);
      }
      const count = opts.orn ?? 0;
      for (let i = 0; i < count; i++) {
        const along = base * (0.9 - i * 0.24);
        if (along < 0.45) break;
        this.addOrnament(branch, along, (i % 2 === 0 ? 1 : -1) * branch.halfW * 0.6, yOf(tier));
      }
      if (opts.power !== undefined) {
        this.powerSpots.push({
          kind: opts.power,
          pos: toWorld(branch.body, { x: base * 0.6, y: 0.7, z: 0 }, new THREE.Vector3()),
        });
      }
      if (type === 'normal' && (opts.back ?? 0) === 0) {
        for (const f of [0.35, 0.65, 0.95]) {
          if (opts.light === undefined && rng() < 0.5) continue;
          const side = rng() < 0.5 ? 1 : -1;
          lights.push({
            pos: toWorld(branch.body, { x: base * f, y: 0.06, z: side * branch.halfW }, new THREE.Vector3()),
            color: opts.light ?? LIGHT_COLORS[Math.floor(rng() * LIGHT_COLORS.length)] ?? 0xffffff,
          });
        }
      }
    };

    const rightTraps: BranchType[][] = [
      ['normal', 'icy', 'normal'],
      ['icy', 'electric', 'normal'],
      ['electric', 'icy', 'electric'],
      ['icy', 'electric', 'icy'],
    ];
    const leftPower: PowerKind[] = ['fish', 'wings', 'fish', 'wings'];
    const rightPower: PowerKind[] = ['catnip', 'sap', 'fish', 'catnip'];
    const midPower: (PowerKind | undefined)[] = [undefined, 'catnip', undefined, 'wings'];

    for (let s = 0; s < 4; s++) {
      const t0 = s * 4;
      // The landing: three broad boughs side by side, with a ball of yarn from the second one on.
      place(t0, 0, 'normal', { w: 0.5, orn: 1, power: s > 0 ? 'yarn' : undefined });
      // Only the very first landing is dressed on all three boughs.
      place(t0, 17, 'normal', { w: 0.5, orn: s === 0 ? 1 : 0 });
      place(t0, -17, 'normal', { w: 0.5, orn: s === 0 ? 1 : 0 });
      // Left: out, further out, and back in. Green lights, nothing nasty.
      place(t0 + 1, 44, 'normal', { w: 0.55, orn: 1, light: GREEN });
      place(t0 + 2, 74, 'normal', { w: 0.55, light: GREEN, power: leftPower[s] });
      place(t0 + 3, 44, 'normal', { w: 0.55, orn: 1, light: GREEN });
      // Right: the same shape, trapped, and with most of the ornaments.
      const traps = rightTraps[s] ?? [];
      place(t0 + 1, -44, traps[0] ?? 'normal', { w: 0.5, orn: 1 });
      place(t0 + 2, -74, traps[1] ?? 'normal', { w: 0.5, orn: 2, power: rightPower[s] });
      place(t0 + 3, -44, traps[2] ?? 'normal', { w: 0.5, orn: 1, bell: s > 0 });
      // Shortcut: one dry bough half way up, straight above the landing: two leaps of two levels.
      place(t0 + 2, 0, 'brittle', { w: 0.45, orn: 1, power: midPower[s] });
    }

    // The crown: one last landing, then a short spiral to the star.
    place(16, 0, 'normal', { w: 0.5, orn: 1, power: 'yarn' });
    place(16, 22, 'normal', { w: 0.45, orn: 1 });
    place(16, -22, 'normal', { w: 0.45, orn: 1 });
    place(17, 75, 'normal', { w: 0.45, orn: 1, light: GREEN });
    place(17, -75, 'electric', { w: 0.45, orn: 1 });
    place(18, 180, 'normal', { w: 0.45, orn: 1 });
    place(18, 0, 'brittle', { w: 0.4, orn: 1 });
    place(19, 60, 'normal', { w: 0.4, orn: 1 });
    place(19, -60, 'normal', { w: 0.4, orn: 1 });
    place(19, 180, 'normal', { w: 0.4 });

    // The back of the tree: bare boughs that hang steeper, narrower and slipperier the further
    // round they are, so the only real way up is the laid-out one in front. No ornaments there.
    for (let tier = 0; tier < 17; tier++) {
      const n = tier < 8 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const a = 125 + ((i + 0.5) / n) * 110 + (rng() - 0.5) * 14;
        // 125 degrees from the front is merely awkward, 180 is hopeless.
        const back = clamp(0.35 + (1 - Math.abs(a - 180) / 55) * 0.65, 0.35, 1);
        place(tier, a, 'normal', { len: 0.8 + rng() * 0.2, back });
      }
    }

    const lightMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.06, 6, 5),
      new THREE.MeshBasicMaterial(),
      lights.length,
    );
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    for (const [i, l] of lights.entries()) {
      lightMesh.setMatrixAt(i, m.makeTranslation(l.pos.x, l.pos.y, l.pos.z));
      lightMesh.setColorAt(i, c.set(l.color));
    }
    lightMesh.frustumCulled = false;
    this.scene.add(lightMesh);
  }

  private addBell(host: Branch, angle: number): void {
    const len = 2.5;
    const pivot = toWorld(host.body, { x: host.len - 0.12, y: -0.14, z: 0 }, new THREE.Vector3());
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pivot.x, pivot.y - len, pivot.z),
    );
    const collider = this.world.createCollider(RAPIER.ColliderDesc.ball(0.45).setRestitution(0.6), body);
    this.ents.set(collider.handle, { kind: 'bell' });
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 20, 14),
      new THREE.MeshStandardMaterial({
        color: 0xb5161f,
        metalness: 0.7,
        roughness: 0.2,
        emissive: 0x3a0508,
      }),
    );
    mesh.castShadow = true;
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.455, 0.035, 6, 24),
      new THREE.MeshStandardMaterial({ color: 0xf2c230, metalness: 0.8, roughness: 0.3 }),
    );
    band.rotation.x = Math.PI / 2;
    mesh.add(band);
    const rope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 1, 5),
      new THREE.MeshBasicMaterial({ color: 0xe8dcb5 }),
    );
    this.scene.add(mesh, rope);
    this.bells.push({
      body,
      mesh,
      rope,
      pivot,
      tangent: new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle)),
      len,
      phase: this.rng() * 6,
      period: 2.5 + this.rng() * 0.6,
      pos: new THREE.Vector3(pivot.x, pivot.y - len, pivot.z),
      hitCd: 0,
    });
  }

  private buildGarlands(): void {
    for (const y of [5.4, 10.4, 15.4]) {
      const r = radiusAt(y) + 0.45;
      const pts: THREE.Vector3[] = [];
      const n = 28;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, (i % 2 === 0 ? 0.14 : -0.14), Math.sin(a) * r));
      }
      const curve = new THREE.CatmullRomCurve3(pts, true);
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 140, 0.1, 6, true),
        new THREE.MeshStandardMaterial({
          color: 0xffcf3f,
          emissive: 0x8a5a00,
          metalness: 0.6,
          roughness: 0.35,
          flatShading: true,
        }),
      );
      mesh.position.y = y;
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.garlands.push({ y, r, mesh, cd: 0, wobble: 0 });
    }
  }

  private buildGifts(): void {
    const rng = this.rng;
    const wraps = [0x2f6fe0, 0xe9e9f2, 0x1f9d55, 0xf2b632, 0xc64fd6, 0xd92b3a, 0x23b5a8];
    const ribbon = new THREE.MeshStandardMaterial({ color: 0xf5e6b8, roughness: 0.5 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.5;
      const rad = 2 + rng() * 3.4;
      const sx = 0.5 + rng() * 0.6;
      const sy = 0.35 + rng() * 0.6;
      const sz = 0.5 + rng() * 0.6;
      const q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, rng() * Math.PI);
      const pos = { x: Math.cos(a) * rad, y: sy / 2, z: Math.sin(a) * rad };
      this.fixedCollider(RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2).setFriction(0.9), pos, { kind: 'gift' }, q);
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(sx, sy, sz),
        new THREE.MeshStandardMaterial({ color: wraps[i % wraps.length], roughness: 0.6 }),
      );
      box.castShadow = box.receiveShadow = true;
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.02, sy + 0.02, sz * 0.16), ribbon);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.16, sy + 0.02, sz + 0.02), ribbon);
      box.add(r1, r2);
      box.position.set(pos.x, pos.y, pos.z);
      box.quaternion.copy(q);
      this.scene.add(box);
    }

    // Two jack-in-the-box springs outside the lowest boughs.
    // Further round to the front than the side table and the bed, which stand where they used to be.
    for (const a of [Math.PI / 2 + 0.62, Math.PI / 2 - 0.62]) {
      const pos = new THREE.Vector3(Math.cos(a) * 7.9, 0, Math.sin(a) * 7.9);
      this.fixedCollider(RAPIER.ColliderDesc.cuboid(0.45, 0.25, 0.45).setFriction(0.9), { x: pos.x, y: 0.25, z: pos.z }, {
        kind: 'gift',
      });
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.5, 0.9),
        new THREE.MeshStandardMaterial({ color: 0x6b2fb5, roughness: 0.5 }),
      );
      base.position.set(pos.x, 0.25, pos.z);
      base.castShadow = base.receiveShadow = true;
      const top = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 0.14, 16),
        new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0x6b4a00, roughness: 0.4 }),
      );
      top.position.set(pos.x, 0.6, pos.z);
      top.castShadow = true;
      const arrow = new THREE.Mesh(
        new THREE.ConeGeometry(0.16, 0.3, 4),
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
      );
      arrow.position.y = 0.3;
      top.add(arrow);
      this.scene.add(base, top);
      this.pads.push({ pos, top, cd: 0, squash: 0 });
    }
  }

  private buildStar(): THREE.Group {
    const star = new THREE.Group();
    const mesh = new THREE.Mesh(
      starGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0xffd84a,
        emissive: 0xffa800,
        emissiveIntensity: 0.9,
        metalness: 0.6,
        roughness: 0.25,
      }),
    );
    star.add(mesh);
    const light = new THREE.PointLight(0xffdf8a, 40, 14, 1.6);
    star.add(light);
    star.position.copy(this.starPos);
    this.scene.add(star);
    return star;
  }

  /** Is this point on, under or right beside the bough? */
  near(b: Branch, p: Vec, margin: number): boolean {
    const t = b.body.translation();
    const r = b.body.rotation();
    this.tmpQ.set(r.x, r.y, r.z, r.w).invert();
    this.tmpP.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(this.tmpQ);
    return (
      this.tmpP.x > -margin &&
      this.tmpP.x < b.len + margin &&
      Math.abs(this.tmpP.y) < 0.3 + margin &&
      Math.abs(this.tmpP.z) < b.halfW + margin
    );
  }

  /** Is this point inside some bough, give or take the thickness of the cat? */
  /**
   * The bough a cat at `p` could climb on to: one whose top is within a cat's reach above it
   * and whose edge is close by. The nearest above wins. Boughs far round the back offer nothing.
   */
  ledgeFor(p: Vec): Branch | null {
    let best: Branch | null = null;
    let bestY = -Infinity;
    for (const b of this.branches) {
      if (b.removed || b.broken || b.back > 0.55) continue;
      const t = b.body.translation();
      if (p.y > t.y + 0.4 || p.y < t.y - 2.6) continue;
      const r = b.body.rotation();
      this.tmpQ.set(r.x, r.y, r.z, r.w).invert();
      this.tmpP.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(this.tmpQ);
      if (this.tmpP.y > 0.05 || this.tmpP.y < -0.95) continue;
      if (this.tmpP.x < -0.1 || this.tmpP.x > b.len + 0.75 || Math.abs(this.tmpP.z) > b.halfW + 0.75) continue;
      if (this.tmpP.y > bestY) {
        bestY = this.tmpP.y;
        best = b;
      }
    }
    return best;
  }

  /** The ornaments still hanging from bough `b`. */
  hangingFrom(b: Branch): Ornament[] {
    const out: Ornament[] = [];
    const t = b.body.translation();
    const r = b.body.rotation();
    this.tmpQ.set(r.x, r.y, r.z, r.w).invert();
    for (const o of this.ornaments) {
      if (!o.attached || o.dead) continue;
      const p = o.body.translation();
      this.tmpP.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(this.tmpQ);
      if (this.tmpP.y > 0.2 || this.tmpP.y < -1.7) continue;
      if (this.tmpP.x < -0.4 || this.tmpP.x > b.len + 0.6 || Math.abs(this.tmpP.z) > b.halfW + 0.6) continue;
      out.push(o);
    }
    return out;
  }

  insideBough(p: Vec): boolean {
    for (const b of this.branches) {
      if (b.removed) continue;
      const t = b.body.translation();
      if (Math.abs(p.y - t.y) > 1.2) continue;
      const r = b.body.rotation();
      this.tmpQ.set(r.x, r.y, r.z, r.w).invert();
      this.tmpP.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(this.tmpQ);
      if (
        this.tmpP.x > -0.5 &&
        this.tmpP.x < b.len + 0.55 &&
        Math.abs(this.tmpP.y) < 0.24 &&
        Math.abs(this.tmpP.z) < b.halfW + 0.5
      )
        return true;
    }
    return false;
  }

  detach(o: Ornament): void {
    if (!o.attached || o.dead) return;
    if (o.joint !== null) this.world.removeImpulseJoint(o.joint, true);
    o.joint = null;
    o.attached = false;
    o.looseT = 0;
    o.string.visible = false;
    o.body.setLinearDamping(0.02);
    o.body.wakeUp();
  }

  removeOrnament(o: Ornament): void {
    if (o.dead) return;
    this.detach(o);
    o.dead = true;
    this.ents.delete(o.collider.handle);
    this.world.removeRigidBody(o.body);
    this.scene.remove(o.mesh);
  }

  /** A dry bough gives way: it becomes a loose body and takes its ornaments with it. */
  breakBranch(b: Branch): void {
    if (b.broken) return;
    b.broken = true;
    for (const o of b.ornaments) this.detach(o);
    b.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    b.body.setAngvel({ x: (this.rng() - 0.5) * 2, y: 0, z: (this.rng() - 0.5) * 2 }, true);
    // It does not sag first: it drops.
    b.body.setLinvel({ x: 0, y: -5, z: 0 }, true);
    b.body.setGravityScale(1.8, true);
  }

  removeBranch(b: Branch): void {
    if (b.removed) return;
    b.removed = true;
    this.ents.delete(b.collider.handle);
    this.world.removeRigidBody(b.body);
    this.tmpM.makeScale(0, 0, 0);
    this.boughs.setMatrixAt(b.index, this.tmpM);
    this.fringes.setMatrixAt(b.index, this.tmpM);
    this.boughs.instanceMatrix.needsUpdate = true;
    this.fringes.instanceMatrix.needsUpdate = true;
  }

  updateBell(bell: Bell, time: number, dt: number): void {
    const phi = 1.05 * Math.sin((time * Math.PI * 2) / bell.period + bell.phase);
    bell.pos
      .copy(bell.pivot)
      .addScaledVector(bell.tangent, Math.sin(phi) * bell.len)
      .addScaledVector(Y_AXIS, -Math.cos(phi) * bell.len);
    bell.body.setNextKinematicTranslation(bell.pos);
    bell.hitCd -= dt;
    bell.mesh.position.copy(bell.pos);
    bell.rope.position.copy(bell.pivot).add(bell.pos).multiplyScalar(0.5);
    bell.rope.scale.y = bell.len;
    this.tmpP.copy(bell.pivot).sub(bell.pos).normalize();
    bell.rope.quaternion.setFromUnitVectors(Y_AXIS, this.tmpP);
  }
}
