import React, {useEffect} from 'react';
import {useCurrentFrame, useDelayRender, useRemotionEnvironment} from 'remotion';
import {useThree} from '@react-three/fiber';

// <ThreeCanvas> advances R3F in an effect that fires before <EffectComposer> has
// built its passes, so the first capture is empty. Hold the render for two animation
// frames, then advance once more. Not animation: purely a render-readiness barrier.
export const ComposerSettle: React.FC = () => {
  const {advance} = useThree();
  const frame = useCurrentFrame();
  const {isRendering} = useRemotionEnvironment();
  const {delayRender, continueRender} = useDelayRender();
  useEffect(() => {
    if (!isRendering) return;
    const h = delayRender(`Waiting for postprocessing, frame ${frame}`);
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        advance(performance.now());
        continueRender(h);
      });
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
      continueRender(h);
    };
  }, [frame, isRendering, advance, delayRender, continueRender]);
  return null;
};

