// SceneClaw ThreeD Video Node: the one canvas wrapper every 3D scene uses (generated, do not edit).
//   <Scene3D> = Remotion's <ThreeCanvas> at the project size + the ComposerSettle readiness barrier + (optional) studio lighting.
// Rules for scene code: animate ONLY from useCurrentFrame()/interpolate()/spring(); never useFrame(), never Math.random (use random('seed')), never Date/performance.now.
import React from 'react';
import { AbsoluteFill, staticFile, useVideoConfig } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { Environment } from '@react-three/drei';
import { EffectComposer } from '@react-three/postprocessing';
import * as THREE from 'three';
import { ComposerSettle } from './ComposerSettle';

export const STUDIO_HDR = 'glb/_env/studio.hdr'; // soft studio lighting (CC0), shipped with SceneClaw

type Props = {
  children: React.ReactNode;
  /** CSS colour behind the 3D picture (the canvas itself is transparent so this shows through) */
  background?: string;
  camera?: Record<string, any>;
  orthographic?: boolean;
  shadows?: boolean | 'variance' | 'soft';
  /** image based lighting from the bundled studio HDR (soft, realistic reflections). Off = you light the scene yourself */
  studio?: boolean | number;
  /** post effects (Bloom, N8AO, SMAA, Vignette…) from @react-three/postprocessing */
  effects?: React.ReactElement | React.ReactElement[];
  toneMapping?: THREE.ToneMapping;
};

export const Scene3D: React.FC<Props> = ({ children, background = '#0b0d14', camera, orthographic, shadows = false, studio = false, effects, toneMapping = THREE.ACESFilmicToneMapping }) => {
  const { width, height } = useVideoConfig();
  const fx = effects ? (Array.isArray(effects) ? effects : [effects]) : [];
  return (
    <AbsoluteFill style={{ background }}>
      <ThreeCanvas width={width} height={height} orthographic={orthographic} shadows={shadows as any} camera={camera} gl={{ toneMapping, antialias: true, preserveDrawingBuffer: true }}>
        {studio ? <Environment files={staticFile(STUDIO_HDR)} environmentIntensity={typeof studio === 'number' ? studio : 1} /> : null}
        {children}
        {fx.length > 0 && <EffectComposer multisampling={0}>{fx as any}</EffectComposer>}
        {fx.length > 0 && <ComposerSettle />}
      </ThreeCanvas>
    </AbsoluteFill>
  );
};
