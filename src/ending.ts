import * as THREE from 'three';

/** Which way it ended: with or without the star, with or without a fire. */
export interface EndingKind {
  won: boolean;
  fire: boolean;
  /** Every single ornament is gone. */
  clean: boolean;
  /** The cat gave up on the tree and went to sleep in its bed. */
  nap: boolean;
  /** How many ornaments are gone. */
  smashed: number;
}

export interface EndingText {
  title: string;
  text: string;
  /** What is said in the room, and when, in seconds from the door opening. */
  lines: [number, string][];
}

export const ENDING_LENGTH = 8.5;

export function endingText(k: EndingKind): EndingText {
  if (k.nap && k.fire) {
    return {
      title: 'Ending: This Is Fine',
      text: 'The tree is on fire, the fire brigade is in the garden, and you are asleep in your bed. Not your problem.',
      lines: [
        [1.6, '“THE TREE IS ON FIRE!”'],
        [4.0, '“…and Sisi is just asleep?”'],
        [6.2, 'Zzz. One ear turns. That is all.'],
      ],
    };
  }
  if (k.nap) {
    return k.smashed === 0
      ? {
          title: 'Ending: The Good Cat',
          text: 'You looked at the tree, thought better of it, and went to bed. Nobody will ever believe it.',
          lines: [
            [1.6, '“Oh! The tree is still standing.”'],
            [4.0, '“Who is a good cat? Sisi is. Yes you are.”'],
            [6.2, 'Zzz. There is always tomorrow night.'],
          ],
        }
      : {
          title: 'Ending: Asleep at the Scene',
          text: 'A few ornaments short, one cat fast asleep. There is no proof of anything.',
          lines: [
            [1.6, '“Did we not have more baubles than that?”'],
            [4.0, '“Well, it cannot have been Sisi. Just look.”'],
            [6.2, 'Zzz. The perfect alibi.'],
          ],
        };
  }
  // The fire starts by itself long before the last ornament, so a bare tree always means a burnt one.
  if (k.won && k.clean) {
    return {
      title: 'Ending: Total Havoc',
      text: 'Not one ornament left, the star is down, the tree is charcoal and the fire brigade is in the garden. A perfect evening.',
      lines: [
        [1.6, '“There is… nothing left. Nothing.”'],
        [4.0, '“It got every single one. And then it set fire to it.”'],
        [6.2, 'Sisi has never seen this tree before, not in any of nine lives.'],
      ],
    };
  }
  if (k.won && k.fire) {
    return {
      title: 'Ending: Scorched Earth',
      text: 'The star is down, the tree is charcoal, the fire brigade is in the garden and you smell of smoke. Worth it.',
      lines: [
        [1.6, '“We were gone for TWO HOURS.”'],
        [4.0, '“Is that… Sisi? Why is Sisi black?”'],
        [6.2, '“Next year we are getting a plastic one.”'],
      ],
    };
  }
  if (k.won) {
    return {
      title: 'Ending: The Clean Getaway',
      text: 'The star is on the rug, the tree still looks more or less like a tree, and you are washing a paw as if nothing happened.',
      lines: [
        [1.6, '“…where is the star?”'],
        [4.0, '“And were there not more baubles than that?”'],
        [6.2, 'Sisi has never seen this tree before, not in any of nine lives.'],
      ],
    };
  }
  if (k.fire) {
    return {
      title: 'Ending: Caught, and on Fire',
      text: 'The key turns in the lock, the hose comes in through the window, and you are still up the burning tree.',
      lines: [
        [1.6, '“WHAT. DID. YOU. DO.”'],
        [4.0, '“Get Sisi! No, get the hose! No, Sisi!”'],
        [6.2, 'You let go. It seems the moment.'],
      ],
    };
  }
  return {
    title: 'Ending: Caught Red-Pawed',
    text: 'The key turns in the lock while you are still up the tree. You will be hearing about this.',
    lines: [
      [1.6, '“GET. DOWN. FROM. THERE.”'],
      [4.0, '“Every year. Every single year.”'],
      [6.2, 'You let go. It seems the moment.'],
    ],
  };
}

/** Drops of water in the jet, and in all with the spray where it lands. */
const JET = 2600;
const DROPS = 4200;

/** The last scene: the door opens, the humans come in, and, if need be, so does a fire hose. */
export class Ending {
  t = -1;
  /** How far the fire has been put out, 0 to 1. */
  doused = 0;
  private kind: EndingKind = { won: false, fire: false, clean: false, nap: false, smashed: 0 };
  private readonly humans: { group: THREE.Group; bag: THREE.Mesh; side: number; arms: THREE.Mesh[] }[] = [];
  private readonly doorLight = new THREE.PointLight(0xffd9a0, 0, 40, 1.2);
  private readonly water: THREE.Points;
  private readonly from = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly doorPivot: THREE.Group,
    private readonly doorQ: THREE.Quaternion,
    /** The middle of the doorway, on the floor. */
    private readonly doorPos: THREE.Vector3,
    /** From the doorway into the room. */
    private readonly doorIn: THREE.Vector3,
    windowPos: THREE.Vector3,
  ) {
    this.from.copy(windowPos);
    const along = new THREE.Vector3(-doorIn.z, 0, doorIn.x);
    const coats = [0x2f5d8a, 0x8a2f3f];
    for (const [i, side] of [-1, 1].entries()) {
      const group = new THREE.Group();
      const coat = new THREE.MeshStandardMaterial({ color: coats[i], roughness: 0.8 });
      const skin = new THREE.MeshStandardMaterial({ color: 0xf0c8a0, roughness: 0.7 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.4, 6, 12), coat);
      body.position.y = 2.6;
      const legs = new THREE.Mesh(
        new THREE.CylinderGeometry(0.6, 0.5, 1.5, 10),
        new THREE.MeshStandardMaterial({ color: 0x2a2a33, roughness: 0.9 }),
      );
      legs.position.y = 0.75;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), skin);
      head.position.y = 5.1;
      const hat = new THREE.Mesh(
        new THREE.ConeGeometry(0.62, 0.9, 12),
        new THREE.MeshStandardMaterial({ color: i === 0 ? 0xd92b3a : 0x1f9d55, roughness: 0.9 }),
      );
      hat.position.y = 5.85;
      const bobble = new THREE.Mesh(
        new THREE.SphereGeometry(0.17, 8, 6),
        new THREE.MeshStandardMaterial({ color: 0xffffff }),
      );
      bobble.position.y = 6.35;
      const arms: THREE.Mesh[] = [];
      for (const s of [-1, 1]) {
        const geo = new THREE.CapsuleGeometry(0.2, 1.5, 4, 8);
        geo.translate(0, -0.85, 0);
        const arm = new THREE.Mesh(geo, coat);
        arm.position.set(s * 0.95, 4.1, 0);
        arms.push(arm);
        group.add(arm);
      }
      const bag = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 1.1, 0.5),
        new THREE.MeshStandardMaterial({ color: 0xc9a66b, roughness: 0.9 }),
      );
      group.add(body, legs, head, hat, bobble, bag);
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
      // They face into the room.
      group.rotation.y = Math.atan2(doorIn.x, doorIn.z);
      // A third of the height of the tree, and just under the top of the door.
      group.scale.setScalar(1.33);
      group.visible = false;
      scene.add(group);
      this.humans.push({ group, bag, side, arms });
      group.userData.base = doorPos.clone().addScaledVector(along, side * 1.25);
    }
    this.doorLight.position.copy(doorPos).addScaledVector(doorIn, 1.5).setY(5);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 3), 3));
    geo.setDrawRange(0, 0);
    this.water = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0xcdeeff, size: 0.3, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    this.water.frustumCulled = false;
    scene.add(this.doorLight, this.water);
  }

  get running(): boolean {
    return this.t >= 0;
  }

  start(kind: EndingKind): void {
    this.kind = kind;
    this.t = 0;
  }

  update(dt: number, now: number, fireTop: number): void {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const ease = (x: number): number => {
      const c = Math.min(1, Math.max(0, x));
      return c * c * (3 - 2 * c);
    };

    // The door swings out into the hall, out of the way of the two coming in, and lets the light through.
    const open = ease(t / 0.7) * 1.9;
    this.doorPivot.quaternion.copy(this.doorQ).multiply(this.tmpQ.setFromAxisAngle(UP, open));
    this.doorLight.intensity = 60 * ease(t / 0.7);

    // In they come, one after the other, and stop dead.
    for (const [i, h] of this.humans.entries()) {
      const walk = ease((t - 0.5 - i * 0.35) / 1.1);
      h.group.visible = t > 0.4 + i * 0.35;
      const base = h.group.userData.base as THREE.Vector3;
      h.group.position.copy(base).addScaledVector(this.doorIn, -2 + walk * (4.5 - i * 1.4));
      h.group.position.y = walk < 1 ? Math.abs(Math.sin(t * 9 + i)) * 0.18 : 0;
      // Hands up in horror, and the shopping goes.
      const shock = ease((t - 1.5 - i * 0.2) / 0.25);
      for (const [k, arm] of h.arms.entries()) {
        arm.rotation.z = (k === 0 ? -1 : 1) * shock * (2.5 + 0.12 * Math.sin(now * 14 + i + k));
      }
      const fall = Math.max(0, t - 1.6 - i * 0.2);
      h.bag.position.set(h.side * 1.2, Math.max(0.55, 2.2 - 9 * fall * fall), 0.5);
      h.bag.rotation.z = Math.min(1.3, fall * 3) * h.side;
    }

    // The fire brigade, through the window.
    if (this.kind.fire) {
      const flow = ease((t - 2.4) / 0.5) * (1 - ease((t - 7.3) / 0.6));
      this.doused = ease((t - 3) / 3.6);
      const pos = this.water.geometry.getAttribute('position');
      // The jet sweeps up and down the tree and a little from side to side.
      const aimY = Math.max(2, Math.min(fireTop, 20) * (0.2 + 0.7 * (0.5 + 0.5 * Math.sin(now * 1.3))));
      this.tmp.set(1.2 * Math.sin(now * 0.9), aimY, 1.0);
      const rnd = (i: number, k: number): number => ((i * k) % 1) - 0.5;
      for (let i = 0; i < JET; i++) {
        // A thick column out of the window that fans out as it flies.
        const u = (i / JET + now * 1.9) % 1;
        const wide = 0.35 + u * u * 2.4;
        pos.setXYZ(
          i,
          this.from.x + (this.tmp.x - this.from.x) * u + rnd(i, 0.618) * wide,
          this.from.y + (this.tmp.y - this.from.y) * u + 2.6 * Math.sin(Math.PI * u) + rnd(i, 0.377) * wide,
          this.from.z + (this.tmp.z - this.from.z) * u + rnd(i, 0.831) * wide,
        );
      }
      for (let i = JET; i < DROPS; i++) {
        // Where it hits, it bursts into spray and pours down through the boughs.
        const u = (i / (DROPS - JET) + now * (0.7 + ((i * 0.29) % 1) * 0.6)) % 1;
        const out = 0.6 + u * (2.5 + 4 * ((i * 0.53) % 1));
        const a = i * 2.399;
        pos.setXYZ(
          i,
          this.tmp.x + Math.cos(a) * out,
          Math.max(0.1, this.tmp.y + 1.8 * u - 14 * u * u * (0.4 + ((i * 0.71) % 1))),
          this.tmp.z + Math.sin(a) * out,
        );
      }
      pos.needsUpdate = true;
      this.water.geometry.setDrawRange(0, Math.floor(DROPS * flow));
    }
  }

  private readonly tmpQ = new THREE.Quaternion();
}

const UP = new THREE.Vector3(0, 1, 0);
