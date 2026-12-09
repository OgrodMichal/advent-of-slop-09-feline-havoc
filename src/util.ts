import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';

export interface Vec {
  x: number;
  y: number;
  z: number;
}

/** Small seeded random generator, so the tree is the same on every visit. */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** A world point in the local frame of a body. */
export function toLocal(body: RAPIER.RigidBody, p: Vec): Vec {
  const t = body.translation();
  const r = body.rotation();
  _q.set(r.x, r.y, r.z, r.w).invert();
  _v.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(_q);
  return { x: _v.x, y: _v.y, z: _v.z };
}

/** A point in the local frame of a body, in the world. */
export function toWorld(body: RAPIER.RigidBody, l: Vec, out: THREE.Vector3): THREE.Vector3 {
  const t = body.translation();
  const r = body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  return out.set(l.x, l.y, l.z).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
}
