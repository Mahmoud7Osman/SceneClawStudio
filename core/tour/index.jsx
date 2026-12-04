// Renders the "How SceneClaw Studio works" film (the same composition the app plays when you click the logo) to an MP4.
//   cd core && npm run render:tour        ->  ../docs/media/sceneclaw-studio-tour.mp4
// StudioFilm.jsx here is a copy made by the npm script from frontend/src/components/about/StudioFilm.jsx (the single source of truth).
import React from 'react';
import { registerRoot, Composition, AbsoluteFill } from 'remotion';
import { loadFont } from '@remotion/google-fonts/Inter';
import StudioFilm, { FILM } from './StudioFilm.jsx';

loadFont('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] }); // the font the app UI uses, so the video matches it

const Root = () => (<Composition id="Tour" component={() => <AbsoluteFill><StudioFilm /></AbsoluteFill>} durationInFrames={FILM.duration} fps={FILM.fps} width={FILM.width} height={FILM.height} />);
registerRoot(Root);
