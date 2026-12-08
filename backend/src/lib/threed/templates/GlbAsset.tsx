// SceneClaw ThreeD Video Node: load a GLB and fit it to a size (generated, do not edit).
//   <GlbAsset src="assets/laptop.glb" size={2} />        a project asset (an Assets node)
//   <GlbAsset src="glb/<folder>/laptop.glb" .../>        a model from the user's GLB pack (listed in the prompt)
// The model is cloned; its bottom sits on y=0, it is centred on x/z, and scaled so its LARGEST dimension equals `size` (or fitted into `fitSize`).
// An animated GLB: pass `clip` (name or index) and `time` in seconds (frame / fps). The pose is SET from that time on every frame, never advanced by a clock,
// so every render worker produces the same picture.
import React, { useMemo } from 'react';
import { staticFile } from 'remotion';
import { useGLTF } from '@react-three/drei';
import { SkeletonUtils } from 'three-stdlib';
import * as THREE from 'three';

type V3 = [number, number, number];
export const GlbAsset: React.FC<{ src: string; size?: number; fitSize?: V3; position?: V3; rotation?: V3; envK?: number; shadows?: boolean; clip?: string | number; time?: number }> = ({
  src, size = 1, fitSize, position = [0, 0, 0], rotation = [0, 0, 0], envK = 1, shadows = true, clip, time = 0,
}) => {
  const gltf = useGLTF(staticFile(src), false, true) as any; // true = meshopt decoder enabled
  const fit = fitSize ? fitSize.join(',') : '';
  const base = useMemo(() => {
    const root = SkeletonUtils.clone(gltf.scene) as THREE.Object3D;
    const clips: THREE.AnimationClip[] = gltf.animations || [];
    const pick = typeof clip === 'number' ? clips[clip] : clip ? clips.find((c) => c.name === clip) : undefined;
    let mixer: THREE.AnimationMixer | null = null;
    if (pick) { mixer = new THREE.AnimationMixer(root); mixer.clipAction(pick).play(); mixer.setTime(0); }
    root.updateMatrixWorld(true);
    root.traverse((o: any) => { if (o.isSkinnedMesh) o.skeleton.update(); });
    const box = new THREE.Box3().setFromObject(root, true); // precise: skinning applied
    const sz = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
    root.traverse((o: any) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; if (o.material) { o.material = o.material.clone(); o.material.envMapIntensity = envK; } } });
    const s = fitSize ? Math.min(fitSize[0] / (sz.x || 1), fitSize[1] / (sz.y || 1), fitSize[2] / (sz.z || 1)) : size / Math.max(sz.x, sz.y, sz.z, 1e-6);
    return { root, mixer, scale: s, offset: new THREE.Vector3(-c.x * s, -box.min.y * s, -c.z * s) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf.scene, gltf.animations, size, fit, envK, shadows, clip]);
  if (base.mixer) { base.mixer.setTime(Math.max(0, time)); base.root.updateMatrixWorld(true); } // pose from the frame
  return (
    <group position={position} rotation={rotation}>
      <group position={base.offset} scale={base.scale}><primitive object={base.root} /></group>
    </group>
  );
};
