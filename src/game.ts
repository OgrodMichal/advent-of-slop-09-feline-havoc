import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Sfx } from './audio';
import { Cat, PAW_COLORS, type Basis, type CatHooks, type CatInput, type Mods } from './cat';
import { ENDING_LENGTH, Ending, endingText } from './ending';
import { Fire } from './fire';
import { Hud } from './hud';
import { Input } from './input';
import { GRAVITY, Level, STAR_Y, radiusAt, type Ornament, type PowerKind } from './level';
import { clamp } from './util';

const STEP = 1 / 60;
const TIME_LIMIT = 120;
const START = { x: 0, y: 0.6, z: 8.6 };

interface Power {
  kind: PowerKind;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  taken: boolean;
}

export interface Result {
  won: boolean;
  score: number;
  smashed: number;
  total: number;
  height: number;
  timeLeft: number;
  best: number;
  /** The name of the ending and what it says under it. */
  title: string;
  text: string;
}

const POWER_TEXT: Record<PowerKind, string> = {
  catnip: 'Catnip! Zoomies for 12 s',
  yarn: 'Yarn line tied here. It catches your fall',
  fish: 'Fish! Stronger claws for good',
  wings: 'Angel wings. They open when you fall',
  sap: 'Sticky sap paws for 20 s',
};

function powerMesh(kind: PowerKind): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: number, emissive = color): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0.45, roughness: 0.4 });
  if (kind === 'catnip') {
    for (const [i, a] of [-0.6, 0, 0.6].entries()) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.42, 5), mat(0x58d94a));
      leaf.scale.z = 0.35;
      leaf.rotation.z = a;
      leaf.position.set(-Math.sin(a) * 0.16, 0.1 + (i === 1 ? 0.06 : 0), 0);
      g.add(leaf);
    }
  } else if (kind === 'yarn') {
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), mat(0xff6fa8)));
    for (const r of [0, 1.1, 2.2]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.018, 5, 20), mat(0xffc2dc));
      ring.rotation.set(r, r * 0.7, 0);
      g.add(ring);
    }
  } else if (kind === 'fish') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), mat(0x5ab8ff));
    body.scale.set(1.7, 1, 0.55);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.2, 4), mat(0x2f7fd6));
    tail.rotation.z = -Math.PI / 2;
    tail.scale.z = 0.3;
    tail.position.x = -0.34;
    g.add(body, tail);
  } else if (kind === 'wings') {
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.5, 5), mat(0xffffff, 0xaabbee));
      wing.scale.z = 0.2;
      wing.rotation.z = s * 1.1;
      wing.position.x = s * 0.2;
      g.add(wing);
    }
  } else {
    const drop = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), mat(0xffa51f));
    const top = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.26, 10), mat(0xffa51f));
    top.position.y = 0.22;
    g.add(drop, top);
  }
  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.02, 5, 28),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }),
  );
  halo.name = 'halo';
  g.add(halo);
  return g;
}

export class Game {
  state: 'ready' | 'playing' | 'finale' | 'ending' | 'over' = 'ready';
  onEnd: (r: Result) => void = () => {};

  readonly sfx = new Sfx();
  readonly cat: Cat;
  readonly level: Level;
  readonly fire: Fire;
  readonly ending: Ending;
  private spoken = 0;
  /** How long the cat has lain still in its bed, and whether it fell asleep there. */
  private bedT = 0;
  private nap = false;
  private zT = 0;
  private singeCd = 0;
  /** What the clock showed when the fire started. */
  private fireClock = 0;
  /** Ornaments the fire destroyed before the cat could. */
  private burnt = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
  private readonly world: RAPIER.World;
  private readonly input = new Input();
  private readonly hud = new Hud();
  private readonly powers: Power[] = [];
  private readonly basis: Basis = {
    right: new THREE.Vector3(1, 0, 0),
    slope: new THREE.Vector3(0, 1, 0),
    out: new THREE.Vector3(0, 0, 1),
  };
  private readonly hooks: CatHooks;
  private readonly ledgeFor = (p: { x: number; y: number; z: number }) => this.level.ledgeFor(p);
  private readonly insideBough = (p: { x: number; y: number; z: number }): boolean => this.level.insideBough(p);
  private readonly marker: THREE.Sprite;
  private readonly tetherLine: THREE.Line;
  private readonly tetherKnot: THREE.Mesh;
  private readonly shards: THREE.InstancedMesh;
  private readonly shardData: { p: THREE.Vector3; v: THREE.Vector3; life: number; spin: number }[] = [];
  private shardNext = 0;

  private time = 0;
  private acc = 0;
  private last = 0;
  private timeLeft = TIME_LIMIT;
  private score = 0;
  private smashed = 0;
  private combo = 0;
  private comboT = 0;
  private maxHeight = 0;
  private camAngle = Math.PI / 2;
  private camY = 3;
  private camR = 17;
  private catnipT = 0;
  private sapT = 0;
  private wingT = 0;
  private wingCharges = 0;
  private slowT = 0;
  private zapCd = 0;
  private cutCd = 0;
  private pullUp = false;
  private reeling = false;
  private reelTold = false;
  private tether: THREE.Vector3 | null = null;
  private meowed = false;
  private finaleT = 0;
  private won = false;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();

  constructor(host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    host.append(this.renderer.domElement);

    this.scene.fog = new THREE.Fog(0x160d18, 32, 80);
    this.scene.add(new THREE.HemisphereLight(0xffe6c0, 0x3a241a, 1.25));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(9, 34, 8);
    sun.target.position.set(0, 9, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -13;
    sc.right = 13;
    sc.top = 15;
    sc.bottom = -15;
    sc.near = 2;
    sc.far = 60;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun, sun.target);
    const hearth = new THREE.PointLight(0xff8a3c, 60, 30, 1.5);
    hearth.position.set(-10, 3, 9);
    this.scene.add(hearth);

    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = STEP;
    this.level = new Level(this.world, this.scene);
    this.fire = new Fire(this.scene, this.level.windowGlass);
    this.level.addBlock(this.fire.tablePos, this.fire.tableHalf);
    this.ending = new Ending(
      this.scene,
      this.level.doorPivot,
      this.level.doorQ,
      this.level.doorPos,
      this.level.doorIn,
      this.fire.windowPos,
    );
    this.cat = new Cat(this.world, this.scene, START, Math.PI / 2);

    for (const spot of this.level.powerSpots) {
      const mesh = powerMesh(spot.kind);
      mesh.position.copy(spot.pos);
      this.scene.add(mesh);
      this.powers.push({ kind: spot.kind, pos: spot.pos, mesh, taken: false });
    }

    // A ring that shows through the needles, so the cat is never lost.
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    if (g !== null) {
      g.strokeStyle = '#fff';
      g.lineWidth = 5;
      g.beginPath();
      g.arc(32, 32, 26, 0, Math.PI * 2);
      g.stroke();
    }
    this.marker = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(cv),
        depthTest: false,
        transparent: true,
        opacity: 0.3,
        fog: false,
      }),
    );
    this.marker.renderOrder = 10;
    this.marker.scale.setScalar(1.5);
    this.scene.add(this.marker);

    this.tetherLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0xff8fc0 }),
    );
    this.tetherLine.frustumCulled = false;
    this.tetherLine.visible = false;
    this.tetherKnot = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff6fa8 }),
    );
    this.tetherKnot.visible = false;
    this.scene.add(this.tetherLine, this.tetherKnot);

    const shardCount = 500;
    this.shards = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(0.07),
      new THREE.MeshStandardMaterial({ metalness: 0.5, roughness: 0.25 }),
      shardCount,
    );
    this.shards.frustumCulled = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < shardCount; i++) {
      this.shards.setMatrixAt(i, zero);
      this.shards.setColorAt(i, white);
      this.shardData.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, spin: 0 });
    }
    this.scene.add(this.shards);

    this.hooks = {
      swat: (orn, dir) => this.swat(orn, dir),
      grab: (speed) => {
        if (speed > 5) this.hud.toast('Claws in!', 'good');
        this.sfx.grab();
      },
      pounce: () => this.sfx.pounce(),
      exhausted: () => {
        this.hud.toast('Paws worn out! Rest on a bough', 'bad');
        this.sfx.slip();
      },
    };

    this.input.onKey = (code) => {
      this.sfx.wake();
      if (this.state === 'playing') this.sfx.startMusic();
      if (code === 'KeyM') this.toggleMute();
      if (code === 'KeyX') this.snapYarn();
      if (code === 'KeyE') this.cutBauble();
    };
    this.hud.muteButton.addEventListener('click', () => {
      this.sfx.wake();
      this.toggleMute();
    });
    this.hud.cutButton.addEventListener('click', () => {
      this.cutBauble();
      this.hud.cutButton.blur();
    });
    this.hud.snapButton.addEventListener('click', () => {
      this.snapYarn();
      // Give the keys back to the game: a focused button would swallow Space.
      this.hud.snapButton.blur();
    });
    this.hud.setTotals(this.level.totalOrnaments);

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** Cuts the yarn line. The next ball of yarn ties a new one. */
  /** A claw through the string: the nearest ornament on the bough under the cat drops straight down. */
  private cutBauble(): void {
    if (this.state !== 'playing' || this.cutCd > 0) return;
    const b = this.cat.standing;
    if (b === null) return;
    let best: Ornament | null = null;
    let bestD = Infinity;
    for (const o of this.level.hangingFrom(b)) {
      const t = o.body.translation();
      const d = Math.hypot(t.x - this.cat.pos.x, t.z - this.cat.pos.z);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (best === null) return;
    this.cutCd = 0.45;
    this.level.detach(best);
    best.body.setLinvel({ x: 0, y: -2, z: 0 }, true);
    for (const paw of this.cat.paws.slice(0, 2)) paw.swatT = 0.25;
    this.sfx.snip();
  }

  private snapYarn(): void {
    if (this.tether === null || this.state !== 'playing') return;
    this.tether = null;
    this.tetherLine.visible = this.tetherKnot.visible = false;
    this.sfx.snap();
    this.hud.toast('Yarn snapped. No safety line now', 'bad');
  }

  private toggleMute(): void {
    this.sfx.setMuted(!this.sfx.muted);
    this.hud.muteButton.textContent = this.sfx.muted ? '🔇' : '🔊';
  }

  start(): void {
    this.sfx.wake();
    this.state = 'playing';
    this.sfx.startMusic();
    this.hud.show(true);
    this.hud.toast('Hold Space in the air beside a bough to climb on to it', 'good');
    setTimeout(() => this.hud.toast('E swipes the baubles hanging below you', 'good'), 2600);
    setTimeout(() => this.hud.toast('Left is safe. Right is rich and trapped. Brown is the shortcut.', 'good'), 5200);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 72 : 55;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- effects

  private burst(pos: THREE.Vector3, color: THREE.Color, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.shardNext;
      this.shardNext = (this.shardNext + 1) % this.shardData.length;
      const s = this.shardData[idx];
      if (s === undefined) continue;
      s.p.copy(pos);
      s.v.set(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).multiplyScalar(speed * (0.5 + Math.random()));
      s.life = 0.8 + Math.random() * 0.7;
      s.spin = Math.random() * 10;
      this.shards.setColorAt(idx, color);
    }
    if (this.shards.instanceColor !== null) this.shards.instanceColor.needsUpdate = true;
  }

  private updateShards(dt: number): void {
    for (const [i, s] of this.shardData.entries()) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.v.y -= GRAVITY * dt;
      s.p.addScaledVector(s.v, dt);
      if (s.p.y < 0.04) {
        s.p.y = 0.04;
        s.v.y *= -0.35;
        s.v.x *= 0.6;
        s.v.z *= 0.6;
      }
      const scale = s.life <= 0 ? 0 : Math.min(1, s.life * 2.5);
      this.tmpQ.setFromAxisAngle(this.tmp.set(0.5, 0.7, 0.3).normalize(), s.spin + s.life * 9);
      this.shards.setMatrixAt(i, this.tmpM.compose(s.p, this.tmpQ, this.tmp2.setScalar(scale)));
    }
    this.shards.instanceMatrix.needsUpdate = true;
  }

  private popup(pos: THREE.Vector3, text: string, cls = ''): void {
    const v = this.tmp.copy(pos).project(this.camera);
    if (v.z > 1) return;
    this.hud.popup((v.x * 0.5 + 0.5) * window.innerWidth, (-v.y * 0.5 + 0.5) * window.innerHeight, text, cls);
  }

  // -------------------------------------------------------------- ornaments

  private swat(orn: Ornament, dir: THREE.Vector3): void {
    if (!orn.attached) return;
    this.level.detach(orn);
    const m = orn.body.mass();
    const t = orn.body.translation();
    const away = this.tmp.set(t.x - this.cat.pos.x, 0, t.z - this.cat.pos.z).normalize();
    away.addScaledVector(dir, 0.8).addScaledVector(this.basis.out, 0.6);
    away.y = 0.5;
    away.normalize().multiplyScalar(m * 5.5);
    orn.body.applyImpulse(away, true);
    this.sfx.tink();
  }

  private shatter(o: Ornament, burnt = false): void {
    const t = o.body.translation();
    const pos = this.tmp2.set(t.x, Math.max(0.1, t.y), t.z);
    if (burnt && this.state === 'playing') {
      // The fire got to it first: it counts as destroyed, but there are no points in it for the cat.
      this.burnt++;
      this.smashed++;
      this.burst(pos, new THREE.Color(0xff8a20), 10, 3.5);
      this.sfx.shatter(false);
      this.level.removeOrnament(o);
      if (this.burnt === 1) this.hud.toast('The fire pops every ornament it reaches: no points for those', 'bad');
      return;
    }
    if (this.state !== 'playing') {
      // After the star nothing scores any more: what breaks now is for show.
      this.burst(pos, o.color, 12, 4.5);
      this.sfx.shatter(false);
      this.level.removeOrnament(o);
      return;
    }
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = 2.6;
    const mult = Math.min(5, this.combo);
    const pts = o.points * mult;
    this.score += pts;
    this.smashed++;
    // Four in ten down: something was bound to hit the glass of water sooner or later.
    if (this.fire.t < 0 && this.smashed >= Math.ceil(this.level.totalOrnaments * 0.4)) this.startFire();
    this.burst(pos, o.color, o.points >= 25 ? 22 : 14, 4.5);
    this.popup(pos, `+${pts}`, mult > 1 ? 'combo' : '');
    if (o.isBell) this.sfx.bell();
    this.sfx.shatter(o.points >= 25);
    this.level.removeOrnament(o);
  }

  private updateOrnaments(dt: number): void {
    for (const o of this.level.ornaments) {
      if (o.dead) continue;
      const v = o.body.linvel();
      const sp = Math.hypot(v.x, v.y, v.z);
      if (o.attached) {
        if (this.time > 1.5 && sp > 1.9) {
          this.level.detach(o);
          this.sfx.tink();
        }
      } else {
        o.looseT += dt;
        const y = o.body.translation().y;
        if (y < o.r + 0.07 || (o.looseT > 0.12 && o.prevSpeed - sp > 2.2 && o.prevSpeed > 3) || o.looseT > 7) {
          this.shatter(o);
          continue;
        }
      }
      o.prevSpeed = sp;
    }
  }

  // ------------------------------------------------------------------ traps

  private updateTraps(dt: number): void {
    const cat = this.cat;
    const sticky = this.sapT > 0;
    this.zapCd -= dt;
    for (const b of this.level.specials) {
      if (b.removed) continue;
      const gripping = cat.paws.some((p) => p.joint !== null && p.ent?.kind === 'branch' && p.ent.branch === b);
      const near = gripping || (cat.touching && this.level.near(b, cat.pos, 0.36));
      if (b.type === 'brittle') {
        if (b.broken) {
          b.deadT += dt;
          this.level.syncBranch(b, clamp((4.5 - b.deadT) * 2, 0, 1));
          if (b.deadT > 4.5) this.level.removeBranch(b);
          continue;
        }
        // Once it has cracked there is no saving it: it goes, cat or no cat.
        if ((near && !sticky) || b.cracked) b.load += dt;
        else b.load = Math.max(0, b.load - dt * 0.4);
        if (b.load > 0.15 && !b.cracked) {
          b.cracked = true;
          this.sfx.crack();
          this.hud.toast('Crack… that bough is dry!', 'bad');
        }
        // Under a second of weight and it goes: enough for one quick leap off it, no more.
        if (b.load > 0.75) {
          cat.releaseFrom(b.body);
          this.level.breakBranch(b);
          this.sfx.snap();
          const at = b.body.translation();
          this.burst(this.tmp.set(at.x, at.y, at.z), new THREE.Color(0x8a5a2b), 10, 3);
        }
      } else if (b.type === 'icy') {
        if (sticky) continue;
        if (near) {
          // The whole bough is a slide: it carries the cat out towards the tip and off.
          const d = Math.hypot(cat.pos.x, cat.pos.z) || 1;
          const m = cat.body.mass();
          cat.body.applyImpulse({ x: (cat.pos.x / d) * 7 * m * dt, y: 0, z: (cat.pos.z / d) * 7 * m * dt }, true);
          if (!b.cracked) {
            b.cracked = true;
            this.sfx.slip();
            this.hud.toast('Ice! You are sliding off', 'bad');
          }
        } else b.cracked = false;
        for (const p of cat.paws) {
          if (p.joint !== null && p.ent?.kind === 'branch' && p.ent.branch === b && p.heldT > 0.18) {
            cat.release(p);
            p.swatT = 0.3;
            // And the paw skates for a while before it finds anything to hold.
            p.slipT = 0.9;
            this.sfx.slip();
            this.hud.toast('Icy! Claws slip', 'bad');
          }
        }
      } else if (b.type === 'electric' && b.bulbs !== null) {
        const t = (this.time + b.phase) % 4.8;
        const warn = t > 2.7 && t <= 3.5;
        b.live = t > 3.5;
        if (b.live) b.bulbs.color.setHex(Math.sin(this.time * 60) > 0 ? 0xffffff : 0xff2a2a);
        else if (warn) b.bulbs.color.setHex(Math.sin(this.time * 22) > 0 ? 0xffd23f : 0x5a4a10);
        else b.bulbs.color.setHex(0x3d6b3d);
        if (b.live && near && this.zapCd <= 0) {
          this.zapCd = 1.4;
          cat.knock({ x: this.basis.out.x * 4.5, y: 3, z: this.basis.out.z * 4.5 }, 0.8);
          this.sfx.zap();
          this.hud.toast('Zap! Faulty lights', 'bad');
          this.burst(this.tmp.copy(cat.pos), new THREE.Color(0xfff07a), 12, 5);
        }
      }
    }

    // Round the back the needles are thin: claws hold for a moment, and less the further back.
    for (const p of cat.paws) {
      if (p.joint === null || p.ent?.kind !== 'branch') continue;
      const back = p.ent.branch.back;
      if (back > 0 && p.heldT > 1.1 - 0.95 * back) {
        cat.release(p);
        p.swatT = 0.25;
        p.slipT = 0.5 + 1.3 * back;
        this.sfx.slip();
        this.hud.toast('Nothing to hold on to back here', 'bad');
      }
    }

    for (const bell of this.level.bells) {
      this.level.updateBell(bell, this.time, dt);
      if (bell.hitCd <= 0 && bell.pos.distanceTo(cat.pos) < 0.95) {
        bell.hitCd = 0.9;
        const away = this.tmp.copy(cat.pos).sub(bell.pos).normalize().multiplyScalar(6.5);
        away.y = Math.max(away.y, 1.5);
        cat.knock(away, 0.55);
        this.sfx.bell();
        this.hud.toast('Bonk!', 'bad');
      }
    }
  }

  // ---------------------------------------------------- catching the falls

  private updateSaves(dt: number): void {
    const cat = this.cat;
    const b = cat.body;
    const r = Math.hypot(cat.pos.x, cat.pos.z);
    const airborne = cat.grips === 0 && !cat.touching;

    for (const g of this.level.garlands) {
      g.cd -= dt;
      g.wobble = Math.max(0, g.wobble - dt * 1.5);
      g.mesh.position.y = g.y - Math.sin(g.wobble * 14) * g.wobble * 0.25;
      if (g.cd <= 0 && airborne && cat.vel.y < -4 && Math.abs(cat.pos.y - g.y) < 0.5 && Math.abs(r - g.r) < 1.1) {
        g.cd = 2.5;
        g.wobble = 1;
        b.setLinvel({ x: cat.vel.x * 0.2, y: cat.vel.y * 0.08, z: cat.vel.z * 0.2 }, true);
        this.slowT = 1.4;
        cat.stamina = Math.min(cat.maxStamina, cat.stamina + 35);
        cat.exhausted = false;
        this.sfx.catchFall();
        this.hud.toast('The garland caught you! Grab a bough', 'good');
      }
    }

    for (const pad of this.level.pads) {
      pad.cd -= dt;
      pad.squash = Math.max(0, pad.squash - dt * 3);
      pad.top.position.y = 0.6 + Math.sin(pad.squash * Math.PI) * 0.5;
      const d = Math.hypot(cat.pos.x - pad.pos.x, cat.pos.z - pad.pos.z);
      if (pad.cd <= 0 && d < 0.7 && cat.pos.y < 1.3 && cat.pos.y > 0.5) {
        pad.cd = 1;
        pad.squash = 1;
        cat.releaseAll();
        const inward = this.tmp.set(-pad.pos.x, 0, -pad.pos.z).normalize();
        b.setLinvel({ x: inward.x * 2.4, y: 15.5, z: inward.z * 2.4 }, true);
        this.sfx.boing();
      }
    }

    // Yarn: a line from the last ball of yarn that goes tight below it.
    if (this.tether !== null) {
      const d = this.tmp.copy(cat.pos).sub(this.tether);
      const dist = d.length();
      const slack = 3.2;
      if (dist > slack && d.y < 0) {
        d.multiplyScalar(1 / dist);
        const m = b.mass();
        const along = cat.vel.dot(d);
        // A soft line: the pull is capped, so a long fall is slowed and not shot back up.
        const f = -Math.min(34, (dist - slack) * 30) - along * 7;
        b.addForce({ x: d.x * f * m, y: d.y * f * m, z: d.z * f * m }, true);
      }
      // Paw over paw up the line: hanging below the knot and steering up, it reels itself in.
      this.reeling = this.pullUp && !cat.grounded && !cat.mantling && d.y < -0.6 && dist < 16;
      if (this.reeling) {
        // Straight up at a steady climb, drifting in under the knot as it goes.
        const h = Math.hypot(d.x, d.z);
        const drift = h > 0.3 ? Math.min(3, h * 2) / h : 0;
        b.setLinvel({ x: -d.x * drift, y: 4.8, z: -d.z * drift }, true);
        if (!this.reelTold) {
          this.reelTold = true;
          this.hud.toast('Up the yarn you go', 'good');
        }
      }
    } else this.reeling = false;

    // Wings open by themselves in a long fall.
    if (
      airborne &&
      cat.vel.y < -9.5 &&
      this.wingT <= 0 &&
      this.slowT <= 0 &&
      this.wingCharges > 0 &&
      cat.pos.y > 2.5 &&
      !(this.tether !== null && cat.pos.y > this.tether.y - 4)
    ) {
      this.wingCharges--;
      this.wingT = 3.6;
      this.sfx.power();
      this.hud.toast('Wings out! Steer back to the tree', 'good');
    }
    if (!airborne) {
      this.wingT = 0;
      this.slowT = 0;
    }
    this.wingT = Math.max(0, this.wingT - dt);
    this.slowT = Math.max(0, this.slowT - dt);
    const floating = this.wingT > 0 || this.slowT > 0;
    b.setGravityScale(floating ? 0.18 : 1, true);
    if (floating && cat.vel.y < -2.4) b.setLinvel({ x: cat.vel.x, y: -2.4, z: cat.vel.z }, true);

    // The room has no walls: keep the cat near the tree.
    if (r > 12.5) b.addForce({ x: -cat.pos.x * b.mass() * 3, y: 0, z: -cat.pos.z * b.mass() * 3 }, true);
    if (cat.pos.y < -3 || r > 40) cat.teleport(START);

    if (airborne && cat.vel.y < -9 && !this.meowed) {
      this.meowed = true;
      this.sfx.meow();
    }
    if (!airborne) this.meowed = false;
  }

  private updatePowers(dt: number): void {
    this.catnipT = Math.max(0, this.catnipT - dt);
    this.sapT = Math.max(0, this.sapT - dt);
    for (const p of this.powers) {
      if (p.taken) continue;
      p.mesh.rotation.y += dt * 1.8;
      p.mesh.position.y = p.pos.y + Math.sin(this.time * 2.5 + p.pos.x) * 0.1;
      if (p.pos.distanceTo(this.cat.pos) > 0.9) continue;
      p.taken = true;
      this.scene.remove(p.mesh);
      const cat = this.cat;
      if (p.kind === 'catnip') this.catnipT = 12;
      else if (p.kind === 'sap') this.sapT = 20;
      else if (p.kind === 'wings') this.wingCharges++;
      else if (p.kind === 'fish') cat.maxStamina += 25;
      else {
        this.tether = p.pos.clone();
        this.tetherKnot.position.copy(p.pos);
        this.tetherKnot.visible = this.tetherLine.visible = true;
        this.hud.toast('Yarn line tied. Below it, hold up to pull yourself back up', 'good');
      }
      cat.stamina = cat.maxStamina;
      cat.exhausted = false;
      this.score += 20;
      this.sfx.power();
      this.hud.toast(POWER_TEXT[p.kind], 'good');
      this.burst(this.tmp.copy(p.pos), new THREE.Color(0xfff2a8), 10, 3);
    }
  }

  // ------------------------------------------------------------------- loop

  private step(dt: number): void {
    this.time += dt;
    this.cutCd -= dt;
    const live = this.state === 'playing' || this.state === 'finale';
    const raw = this.input.read();
    this.pullUp = live && raw.my > 0.3;
    const inp: CatInput = live ? raw : { mx: 0, my: 0, held: [false, false, false, false], jump: false, jumpHeld: false };
    const catnip = this.catnipT > 0;
    const sap = this.sapT > 0;
    const mods: Mods = {
      strength: catnip ? 1.45 : 1,
      reach: sap ? 1.5 : 1,
      drain: catnip ? 0 : sap ? 0.35 : 1,
      air: this.wingT > 0 ? 5 : this.slowT > 0 ? 3.5 : 1,
    };
    this.cat.step(dt, inp, this.basis, mods, this.level.ents, this.hooks, this.insideBough, this.ledgeFor);
    // Whatever ornament it brushes against, it bats off: no key for that.
    if (live) {
      for (const o of this.level.ornaments) {
        if (!o.attached || o.dead) continue;
        const t = o.body.translation();
        if (Math.hypot(t.x - this.cat.pos.x, t.y - this.cat.pos.y, t.z - this.cat.pos.z) < 0.62 + o.r) {
          this.swat(o, this.tmp2.set(t.x - this.cat.pos.x, 0.4, t.z - this.cat.pos.z).normalize());
        }
      }
    }
    this.updateTraps(dt);
    this.updateSaves(dt);
    this.world.step();
    this.updateOrnaments(dt);
    if (this.fire.burning) {
      for (const b of this.level.branches) {
        if (b.removed || b.burnT >= 14) continue;
        const t = b.body.translation();
        if (t.y < this.fire.top) this.level.char(b, dt);
      }
      for (const o of this.level.ornaments) {
        if (o.dead) continue;
        const t = o.body.translation();
        if (this.fire.burns(this.tmp.set(t.x, t.y, t.z))) this.shatter(o, true);
      }
    }
    this.comboT -= dt;

    if (this.state === 'playing') {
      this.updatePowers(dt);
      // With the tree on fire the humans are on their way a good deal faster.
      this.timeLeft -= dt * this.clockRate();
      // As the clock runs out the fire comes up after the cat: with no time left it is at
      // the star, and a cat that keeps getting its paws burnt is chased all the way there.
      if (this.fire.t >= 0 && this.fireClock > 0) {
        const spent = 1 - clamp(this.timeLeft / this.fireClock, 0, 1);
        // For the first third of what was left it only creeps; the chase is the rest.
        this.fire.chase = (STAR_Y + 0.6) * clamp((spent - 0.33) / 0.6, 0, 1) ** 1.4;
      }
      // Lying still in the bed for a few seconds: good night.
      const b = this.level.bedPos;
      const inBed = Math.hypot(this.cat.pos.x - b.x, this.cat.pos.z - b.z) < 0.95 && this.cat.pos.y < 0.9;
      const still = raw.mx === 0 && raw.my === 0 && !raw.jump && !raw.held.some((h) => h);
      if (inBed && still) {
        if (this.bedT === 0) this.hud.toast('Lie still to go to sleep…', 'good');
        this.bedT += dt;
        if (this.bedT > 2.5) {
          this.nap = true;
          this.beginEnding(false);
          return;
        }
      } else this.bedT = 0;
      // A glass on the edge of a table is there to be pushed off.
      if (this.fire.t < 0 && this.cat.pos.distanceTo(this.fire.glassPos) < 0.8) this.startFire(true);
      this.singeCd -= dt;
      // Close to the heat is enough to pick up some soot.
      if (this.fire.near(this.cat.pos)) {
        if (this.cat.soot === 0) this.hud.toast('Too close to the heat: you are getting sooty', 'bad');
        this.cat.addSoot(dt * 0.02);
      }
      if (this.singeCd <= 0 && this.fire.burns(this.cat.pos)) {
        this.singeCd = 1.2;
        this.cat.releaseAll();
        // Up the tree, and in towards the trunk when it is out on the tips,
        // so that it comes down on a bough above the flames.
        // The jump is as high as it takes to clear the flames, and once they are near the
        // top it is aimed at the star itself.
        const p = this.cat.pos;
        const d = Math.hypot(p.x, p.z) || 1;
        const toStar = this.fire.top > STAR_Y - 3.5;
        const rise = toStar ? STAR_Y + 0.3 - p.y : Math.max(3.9, this.fire.top - p.y + 1.7);
        const vy = Math.min(24, Math.sqrt(2 * GRAVITY * Math.max(1, rise)));
        const air = vy / GRAVITY;
        const landR = toStar ? 0 : radiusAt(p.y + rise) * 0.55;
        const inward = clamp(Math.max((d - 1.6) * 0.7, (d - landR) / air), 0, 4.5);
        this.cat.scorch({ x: (-p.x / d) * inward, y: vy, z: (-p.z / d) * inward }, air + 0.15);
        this.cat.addSoot(0.07);
        this.sfx.hiss();
        this.hud.toast('Hot paws! Hssss!', 'bad');
      }
      this.maxHeight = Math.max(this.maxHeight, this.cat.pos.y);
      if (this.cat.pos.distanceTo(this.level.starPos) < 0.95) this.beginFinale();
      else if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.sfx.lose();
        this.beginEnding(false);
      }
    } else if (this.state === 'finale') {
      this.finaleT += dt;
      // Only the star comes down. Whatever is still hanging stays, unless the fire gets it.
      const star = this.level.star;
      star.position.y = Math.max(0.5, STAR_Y + this.finaleT * 3 - this.finaleT * this.finaleT * 5);
      star.position.x = this.finaleT * 1.2;
      star.rotation.z += dt * 7;
      if (this.finaleT > 4.5) this.beginEnding(true);
    } else if (this.state === 'ending') {
      // The humans are home. What they say comes up line by line.
      const lines = this.endingKind().lines;
      const next = lines[this.spoken];
      if (next !== undefined && this.ending.t >= next[0]) {
        this.spoken++;
        this.hud.caption(next[1]);
        if (this.spoken === 1) this.sfx.gasp();
        // Caught in the act, the cat lets go.
        if (!this.won && !this.nap && this.spoken === 3) this.cat.releaseAll();
      }
      if (this.nap) {
        this.zT -= dt;
        if (this.zT <= 0) {
          this.zT = 0.7;
          this.popup(this.tmp.copy(this.cat.pos).setY(this.cat.pos.y + 0.6), 'z', '');
        }
      }
      if (this.ending.t > ENDING_LENGTH) this.finish(this.won);
    }
  }

  private endingKind(): ReturnType<typeof endingText> {
    return endingText({
      won: this.won,
      fire: this.fire.t >= 0,
      clean: this.smashed >= this.level.totalOrnaments,
      nap: this.nap,
      smashed: this.smashed,
    });
  }

  /** The last scene: the door opens and the humans see what there is to see. */
  private beginEnding(won: boolean): void {
    if (this.state === 'ending' || this.state === 'over') return;
    this.state = 'ending';
    this.won = won;
    this.spoken = 0;
    this.sfx.stopMusic();
    this.sfx.door();
    if (this.fire.t >= 0) this.sfx.hose(2.4);
    this.ending.start({ won, fire: this.fire.t >= 0, clean: false, nap: this.nap, smashed: this.smashed });
    this.hud.caption(this.nap ? 'Zzz… and then the key turns in the lock.' : 'The key turns in the lock…');
  }

  private beginFinale(): void {
    this.state = 'finale';
    this.won = true;
    this.finaleT = 0;
    this.score += 500;
    this.sfx.win();
    this.fire.rush = true;
    this.hud.toast(this.fire.burning ? 'THE STAR IS DOWN! And up it all goes…' : 'THE STAR IS DOWN!', 'good');
    this.burst(this.tmp.copy(this.level.starPos), new THREE.Color(0xffe066), 40, 7);
    this.popup(this.level.starPos, '+500', 'combo');
  }

  /**
   * How fast the clock runs. A fire makes it half as fast again at once, and the higher the flames,
   * the faster it goes: three times over by the time they are at the star.
   */
  private clockRate(): number {
    return this.fire.t < 0 ? 1 : 1.5 + 1.5 * clamp(this.fire.top / STAR_Y, 0, 1) ** 1.5;
  }

  private startFire(byCat = false): void {
    this.fire.start();
    this.fireClock = this.timeLeft;
    this.sfx.tink();
    this.sfx.zap();
    this.sfx.startSiren(2.5);
    this.burst(this.tmp.copy(this.fire.stripPos), new THREE.Color(0xfff2a0), 26, 6);
    this.hud.toast(
      byCat
        ? 'You pushed the glass off the table, on to the fairy lights. FIRE! Time runs faster and faster'
        : 'The glass of water went over the fairy lights. FIRE! Time runs faster and faster',
      'bad',
    );
  }

  private finish(won: boolean): void {
    if (this.state === 'over') return;
    this.state = 'over';
    this.sfx.stopMusic();
    this.hud.caption('');
    const told = this.endingKind();
    const bonus = won ? Math.round(this.timeLeft) * 5 : 0;
    this.score += bonus;
    let best = 0;
    try {
      best = Number(localStorage.getItem('feline-havoc-best') ?? 0) || 0;
      if (this.score > best) localStorage.setItem('feline-havoc-best', String(this.score));
    } catch {
      // No storage: the best score is just this one.
    }
    this.onEnd({
      won,
      score: this.score,
      smashed: this.smashed,
      total: this.level.totalOrnaments,
      // In metres: the star is 5 m up, which is about three of the humans who walk in at the end.
      height: (Math.min(this.maxHeight, STAR_Y) / STAR_Y) * 5,
      timeLeft: this.timeLeft,
      best: Math.max(best, this.score),
      title: told.title,
      text: told.text,
    });
  }

  private updateCamera(dt: number): void {
    const cat = this.cat;
    const r = Math.hypot(cat.pos.x, cat.pos.z);
    const k = 1 - Math.exp(-dt * 3.5);
    if (r > 0.5) {
      const target = Math.atan2(cat.pos.z, cat.pos.x);
      let diff = target - this.camAngle;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.camAngle += diff * k * clamp(r / 2, 0.15, 1);
    }
    if (this.ending.running) {
      // A wide shot from the front, turned a little to the door, with the tree and the window in it.
      const e = 1 - Math.exp(-dt * 2.2);
      let diff = 1.95 - this.camAngle;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.camAngle += diff * e;
      this.camR += ((this.camera.aspect < 1 ? 44 : 31) - this.camR) * e;
      this.camY += (8.5 - this.camY) * e;
      this.camera.position.set(Math.cos(this.camAngle) * this.camR, this.camY, Math.sin(this.camAngle) * this.camR);
      this.camera.lookAt(-3.5, 6.5, 1);
      return;
    }
    const finale = this.state === 'finale' || (this.state === 'over' && this.won);
    const wantR = finale ? 27 : Math.max(r, radiusAt(cat.pos.y) * 0.75) + (this.camera.aspect < 1 ? 8.2 : 6.6);
    const wantY = finale ? 11 : cat.pos.y + 2.6;
    this.camR += (wantR - this.camR) * k;
    this.camY += (wantY - this.camY) * k;
    const c = Math.cos(this.camAngle);
    const s = Math.sin(this.camAngle);
    this.camera.position.set(c * this.camR, Math.max(1.2, this.camY), s * this.camR);
    if (finale) this.camera.lookAt(0, 10, 0);
    else this.camera.lookAt(cat.pos.x * 0.8, this.camY - 1.9, cat.pos.z * 0.8);
    this.basis.out.set(c, 0, s);
    this.basis.right.set(s, 0, -c);
    this.basis.slope.set(-c * 0.37, 0.93, -s * 0.37).normalize();
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 4) {
      this.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === 4) this.acc = 0;

    const cat = this.cat;
    cat.render(this.wingT > 0, this.catnipT > 0 ? 1 : 0);
    for (const o of this.level.ornaments) {
      if (o.dead) continue;
      const t = o.body.translation();
      const r = o.body.rotation();
      o.mesh.position.set(t.x, t.y, t.z);
      o.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    if (this.state !== 'finale') this.level.star.rotation.y += dt * 1.2;
    this.updateShards(dt);
    this.updateCamera(dt);
    this.marker.position.copy(cat.pos);
    if (this.tether !== null) {
      const pos = this.tetherLine.geometry.getAttribute('position');
      pos.setXYZ(0, this.tether.x, this.tether.y, this.tether.z);
      pos.setXYZ(1, cat.pos.x, cat.pos.y, cat.pos.z);
      pos.needsUpdate = true;
    }

    // The carol loses its composure as the ornaments go: a dozen down and it is already uneasy.
    this.ending.update(dt, this.time, this.fire.top);
    this.fire.doused = this.ending.doused;
    this.fire.update(dt, this.time);
    // A fire does the rest: from then on it only gets worse, ornaments or no ornaments.
    const calm = 1 - Math.exp(-this.smashed / (this.level.totalOrnaments * 0.3));
    const panic = this.fire.t < 0 ? calm : Math.max(calm, 0.72) + this.fire.t / 18;
    this.sfx.setChaos(this.state === 'finale' ? 1 : panic);
    this.hud.update({
      score: this.score,
      smashed: this.smashed,
      combo: this.comboT > 0 ? Math.min(5, this.combo) : 0,
      timeLeft: this.timeLeft,
      fire: this.fire.t >= 0,
      stamina: cat.stamina / cat.maxStamina,
      staminaScale: cat.maxStamina / 100,
      exhausted: cat.exhausted,
      cut: this.state === 'playing' && cat.standing !== null && this.level.hangingFrom(cat.standing).length > 0,
      height: clamp(cat.pos.y / STAR_Y, 0, 1),
      tether: this.tether === null ? -1 : clamp(this.tether.y / STAR_Y, 0, 1),
      buffs: [
        this.fire.t >= 0 ? `🔥 Tree on fire: time ×${this.clockRate().toFixed(1)}` : '',
        this.catnipT > 0 ? `🌿 Zoomies ${Math.ceil(this.catnipT)}s` : '',
        this.sapT > 0 ? `🍯 Sticky paws ${Math.ceil(this.sapT)}s` : '',
        this.wingCharges > 0 || this.wingT > 0 ? `🪽 Wings ×${this.wingCharges}${this.wingT > 0 ? ' (open)' : ''}` : '',
      ].filter((s) => s !== ''),
    });
    this.renderer.render(this.scene, this.camera);
  }
}

export { PAW_COLORS };
