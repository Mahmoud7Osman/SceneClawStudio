import React from 'react';

const GITHUB = 'https://github.com/Mahmoud7Osman';
const GitHubMark = () => (<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>);

// "About" tab of the SceneClaw Studio overlay: what the app is (in plain words) and who made it.
export default function AboutPanel() {
  return (<div className="about-panel">
    <div className="about-hero">
      <img src="/logo.svg" width="64" height="64" alt="" />
      <div><h2>SceneClaw <em>Studio</em></h2><p className="about-tag">Build videos as a chain of nodes.</p></div>
    </div>

    <section>
      <h3>What is SceneClaw Studio?</h3>
      <p>SceneClaw Studio is an app for making videos by connecting nodes on a canvas. You put your video or audio on a timeline, describe what you want in plain words, and AI agents design and write animated scenes that you can preview instantly in your browser. When you are happy, you render the whole thing to an MP4.</p>
      <p>It also comes with tools for the boring parts: transcribing speech word by word, cutting out filler sounds like “uh” and “um”, writing and speaking narration, and researching a topic. The app and your projects live on your own computer, and the AI agents work through Claude Code.</p>
    </section>

    <section className="about-creator">
      <h3>About the creator</h3>
      <div className="creator-row">
        <div className="creator-avatar" aria-hidden="true">M</div>
        <div className="creator-body">
          <div className="creator-name">Mahmoud7Osman</div>
          <p>SceneClaw Studio is created and maintained by Mahmoud7Osman. It is built around Claude Code today, and support for other coding agents (for example Codex or OpenCode) is a welcome contribution.</p>
          <a className="creator-gh" href={GITHUB} target="_blank" rel="noopener noreferrer"><GitHubMark /><span>github.com/Mahmoud7Osman</span><i>↗</i></a>
        </div>
      </div>
    </section>

    <div className="about-built"><span>Built with</span>{['React', 'Remotion', 'Node.js', 'Claude Code'].map((t) => <b key={t}>{t}</b>)}</div>
  </div>);
}
