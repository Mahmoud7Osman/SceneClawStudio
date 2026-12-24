<p align="center">
  <img src="frontend/public/logo.svg" width="84" alt="SceneClaw Studio logo" />
</p>

<h1 align="center">SceneClaw Studio</h1>

<p align="center">
  <b>Build videos as a chain of nodes.</b><br />
  Describe what you want, let AI agents build the scenes, preview them instantly, render to MP4.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker ready" />
  <img src="https://img.shields.io/badge/video%20engines-Remotion%20%C2%B7%20HyperFrames%20%C2%B7%20Manim%20%C2%B7%20Three.js-0B84F3" alt="Video engines: Remotion, HyperFrames, Manim, Three.js" />
  <img src="https://img.shields.io/badge/agents-Claude%20Code-D97757" alt="Agents: Claude Code" />
  <img src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/local--first-your%20files%20stay%20yours-7c5cff" alt="Local first" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="docs/media/sceneclaw-studio-tour.mp4">
    <img src="docs/media/sceneclaw-studio-tour.gif" width="820" alt="A 24 second animated tour of SceneClaw Studio: compose a chain of nodes, attach context, let agents build the scene, use the ToolBox, render to MP4." />
  </a>
</p>

<p align="center">
  <sub>Click the GIF for the full quality MP4. The source is in <code>core/tour</code>, and you can play the same film inside the app by clicking the logo.</sub>
</p>

---

## What is SceneClaw Studio?

SceneClaw Studio is an app for making videos by connecting nodes on a canvas. You put your video or audio on a timeline, describe each part in plain words, and AI agents build the animated scenes. You see the result right away in your browser, and render it to MP4 when you are happy.

Everything runs on your own computer. The AI agents work through [Claude Code](https://claude.com/claude-code).

Made by [Mahmoud7Osman](https://github.com/Mahmoud7Osman).

## Get started

| | |
|---|---|
| 🐳 **[Docker setup](docs/dockersetup.md)** | The easiest way. Everything in one container, with or without a GPU. |
| 💻 **[Setup without Docker](docs/setup.md)** | Run it straight on your computer. |

Already have Docker? This starts it without a GPU. Then open **http://127.0.0.1:9898** and log in to Claude once with `docker exec -it sceneclaw claude login`.

```bash
docker run -it --name sceneclaw --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

Optional settings (a Claude key, a Fish Audio key, a Voicebox address, a transcription language) go in a `.env` file. See [Settings](docs/dockersetup.md#settings).

## What you can do

**Build videos with nodes**
- Chain parts of your video on a canvas. The order of the chain is your timeline.
- Pick an engine for each part: **Remotion** (React), **HyperFrames** (HTML and GSAP), **Manim** (math animations) or **ThreeD** (3D models).
- Attach what each part needs: a prompt, notes, links, screenshots, examples, your brand, music and sound effects.

**Let AI agents do the work**
- Agents plan each scene and write it as real code that you can open and edit.
- Preview instantly in the browser. Nothing is rendered until you press Render.
- Point at a moment or a frame and ask for a change. Only that part is redone.
- Turn on **Accumulative** in Suggest changes to collect many changes while you watch the video, each with its time and a picture of that frame. Then press **Fix list** and the agents fix them one by one. You can use it from the editor and from the web page.
- Every version is saved. Compare and restore any of them.

**Handy tools**
- **Transcribe** speech to text, word by word, in many languages (Cohere Transcribe 2).
- **Autocut** finds "uh", "um" and false starts. You approve each cut.
- **Script Writer**, **Research** and **VoiceBox** (text to speech) for narration.
- **Screencast Scripting Agent**: turns your draft or your instructions into a voiceover that can be performed on screen. It checks every claim online first and lists its sources.
- **Virtual Desktop Agent** (Linux): records a browser on its own hidden screen while doing what that voiceover says, word for word, including typing into fields. **Open Desktop** shows that screen in your browser, to watch or to use it yourself. The desktop has a modern theme and a dock, takes your own wallpaper from an Assets node, and in Docker also has a terminal and OBS.
- **Action Sync**: lines the recording up with the voice (Fish Audio, VoiceBox or your own), so each action happens as it is said. The voice is left exactly as it is; only the recording is cut or held to fit it. Good for how-to videos.
- **WPM Calculator**: measures how many words a minute a voice speaks, from a recording of it and its transcript.
- **Fish Audio** (cloud voices, needs your own Fish Audio API key): a Voice Profile (clone a voice from samples), a Voice Clone (speak a script with your voice or a public one), a Scripting Agent (adds pause and delivery tags to a script) and a Health Check that tests your key and credit.
- **Green screen**, media splitting and merging, PowerPoint import, camera and microphone recording, and a 3D model maker.

**Automate and share**
- Triggers, variables, webhooks and delays let a project run by itself.
- Logic nodes (comparisons, arithmetic, random numbers) and loops (**List Iterator**, **Map Iterator**, **Repeat**) let it make decisions and repeat work.
- Turn a project into an **MCP server** that Claude and other AI apps can use.
- Turn it into a **web page** you can use from your phone (it shows a QR code). The page can take files and text, show results, and suggest changes to the video.
- The **Home page** lists your projects and opens a project's web page straight from there, without opening the canvas.
- Render on your GPU, or on another computer over your network.

## Why nodes?

| | Manual editor | Prompt-only AI | SceneClaw Studio |
|---|---|---|---|
| **Structure** | Built by hand | Hidden in the prompt | A chain of nodes you can see and move |
| **Fixing one part** | Edit that part | Regenerate everything | Re-run only that node |
| **Result** | A project file | A finished clip | Real code you can edit |

SceneClaw Studio is best for explainers, tutorials and motion graphics with narration. For heavy footage editing or color grading, a classic editor is still the better tool, and you can use both.

## Security

The editor has **no password**, and it can run Claude and shell commands. By default, only your own computer can use it. Only open it to other devices on a network you trust. Details are in the [Docker setup](docs/dockersetup.md#more-ways-to-run) and [setup](docs/setup.md#where-your-projects-are) guides.

> [!NOTE]
> **Coming in future updates:** accounts with login and logout, session management, and stronger isolation and sandboxing for agents and commands.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Support the project

SceneClaw Studio is free and open source. If it saves you time, you can help keep it going with a donation. It is completely optional, and every bit is appreciated.

| Currency | Network | Address |
|---|---|---|
| **USDC** | Solana | `ENFij8feShsm4pbB81Y7QVMDfmsJT4cfFQfPwmzoWN1X` |
| **Bitcoin (BTC)** | Bitcoin | `1KNfcfvjER7ssdGhqGZZtz3Eoz6XDhwAey` |

> [!WARNING]
> Send each currency only on the network shown. Money sent on another network (for example USDC on Ethereum) is lost. Check the address before you send.

You can also help by starring the repository, reporting bugs and sharing what you make.

## License

SceneClaw Studio is released under the [MIT License](LICENSE).
