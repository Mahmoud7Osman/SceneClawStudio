// Frame-driven (stateless, seeded) replacements for drei components that use their own clock.
// Rule: output = pure function of (props, useCurrentFrame()). No useFrame, no Math.random, no refs holding history.
import React, {useLayoutEffect, useMemo, useRef} from 'react';
import {random, useCurrentFrame, useVideoConfig} from 'remotion';
import {Line} from '@react-three/drei';
import * as THREE from 'three';

type V3 = [number, number, number];
const glow = (c: string, k: number) => new THREE.Color(c).multiplyScalar(k); // >1 so Bloom picks it up

/** Replaces drei <Float>. Bobbing + gentle rotation from the frame. */
export const FrameFloat: React.FC<{children: React.ReactNode; speed?: number; amp?: number; rot?: number; seed?: string; position?: V3}> = ({
  children, speed = 1, amp = 0.3, rot = 0.25, seed = 'float', position = [0, 0, 0],
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = (frame / fps) * speed;
  const p = random(`${seed}-p`) * Math.PI * 2;
  return (
    <group position={[position[0], position[1] + Math.sin(t * 2 + p) * amp, position[2]]}
      rotation={[Math.sin(t * 1.3 + p) * rot, Math.cos(t * 1.1 + p) * rot, Math.sin(t * 0.9 + p) * rot * 0.5]}>
      {children}
    </group>
  );
};

/** Replaces drei <Sparkles>. Instanced, per-instance seeded drift + twinkle. */
export const FrameSparkles: React.FC<{count?: number; scale?: V3; size?: number; speed?: number; color?: string; seed?: string}> = ({
  count = 200, scale = [8, 5, 4], size = 0.05, speed = 1, color = '#ffd24a', seed = 'sparkles',
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(() => Array.from({length: count}, (_, i) => ({
    x: random(`${seed}x${i}`), y: random(`${seed}y${i}`), z: random(`${seed}z${i}`),
    p: random(`${seed}p${i}`) * Math.PI * 2, s: 0.5 + random(`${seed}s${i}`), v: 0.5 + random(`${seed}v${i}`),
  })), [count, seed]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const t = (frame / fps) * speed;
    seeds.forEach((s, i) => {
      dummy.position.set(
        (s.x - 0.5) * scale[0] + Math.sin(t * s.v + s.p) * 0.25,
        ((s.y + t * 0.04 * s.s) % 1 - 0.5) * scale[1],
        (s.z - 0.5) * scale[2] + Math.cos(t * s.v + s.p) * 0.25,
      );
      dummy.scale.setScalar(size * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 3 * s.s + s.p))));
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [frame, fps, speed, seeds, scale, size, dummy]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <sphereGeometry args={[1, 8, 8]} />
      <meshBasicMaterial color={glow(color, 3)} toneMapped={false} />
    </instancedMesh>
  );
};

/** Replaces drei <Stars>. Static seeded shell of points with a slow frame-driven spin. */
export const FrameStars: React.FC<{count?: number; radius?: number; size?: number; spin?: number; seed?: string}> = ({
  count = 2500, radius = 40, size = 0.12, spin = 0.0006, seed = 'stars',
}) => {
  const frame = useCurrentFrame();
  const pos = useMemo(() => {
    const a = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = random(`${seed}u${i}`) * 2 - 1, th = random(`${seed}t${i}`) * Math.PI * 2;
      const r = radius * (0.6 + 0.4 * random(`${seed}r${i}`)), s = Math.sqrt(1 - u * u);
      a.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3);
    }
    return a;
  }, [count, radius, seed]);
  return (
    <group rotation={[0, frame * spin, 0]}>
      <points frustumCulled={false}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[pos, 3]} /></bufferGeometry>
        <pointsMaterial size={size} sizeAttenuation color={glow('#ffffff', 2)} toneMapped={false} transparent opacity={0.9} depthWrite={false} />
      </points>
    </group>
  );
};

/** Replaces drei <Trail>. History is COMPUTED as path(frame - k*step), never stored. */
export const FrameTrail: React.FC<{path: (frame: number) => V3; length?: number; step?: number; color?: string; width?: number}> = ({
  path, length = 28, step = 0.6, color = '#ffd24a', width = 3,
}) => {
  const frame = useCurrentFrame();
  const {points, colors} = useMemo(() => {
    const pts: V3[] = [], cols: V3[] = [];
    for (let i = 0; i < length; i++) {
      pts.push(path(Math.max(0, frame - i * step)));
      const k = Math.pow(1 - i / (length - 1), 1.6), c = glow(color, 2.2 * k);
      cols.push([c.r, c.g, c.b]);
    }
    return {points: pts, colors: cols};
  }, [frame, path, length, step, color]);
  return (
    <>
      <Line points={points} vertexColors={colors} lineWidth={width} />
      <mesh position={points[0]}><sphereGeometry args={[0.13, 16, 16]} /><meshBasicMaterial color={glow(color, 3)} toneMapped={false} /></mesh>
    </>
  );
};

/** Replaces drei <Cloud> (no CDN texture). Seeded soft sprites drifting with the frame; texture drawn locally. */
export const FrameFog: React.FC<{count?: number; color?: string; opacity?: number; spread?: V3; seed?: string; drift?: number}> = ({
  count = 36, color = '#7a5cff', opacity = 0.07, spread = [12, 2.5, 5], seed = 'fog', drift = 0.012,
}) => {
  const frame = useCurrentFrame();
  const tex = useMemo(() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }, []);
  const seeds = useMemo(() => Array.from({length: count}, (_, i) => ({
    x: random(`${seed}x${i}`), y: random(`${seed}y${i}`), z: random(`${seed}z${i}`), s: 3 + random(`${seed}s${i}`) * 3, v: 0.5 + random(`${seed}v${i}`),
  })), [count, seed]);
  return (
    <group>
      {seeds.map((s, i) => (
        <sprite key={i} scale={[s.s, s.s, 1]}
          position={[(((s.x + frame * drift * s.v * 0.1) % 1) - 0.5) * spread[0], (s.y - 0.5) * spread[1] - 1.2, -s.z * spread[2]]}>
          <spriteMaterial map={tex} color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
        </sprite>
      ))}
    </group>
  );
};
