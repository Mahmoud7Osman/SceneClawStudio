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
  <img src="https://img.shields.io/badge/video%20engine-Remotion%204-0B84F3" alt="Video engine: Remotion 4" />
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
  <sub>This tour was made with <a href="https://www.remotion.dev">Remotion</a>, the same video engine SceneClaw Studio uses to render your videos.<br />
  Click the GIF for the full quality MP4. The source is in <code>core/tour</code>, and you can play the same film inside the app by clicking the logo.</sub>
</p>

---

## SceneClaw Studio

SceneClaw Studio is an app for making videos by connecting nodes on a canvas. You put your video or audio on a timeline, describe what you want in plain words, and AI agents design and write animated scenes that you can preview instantly in your browser. When you are happy, you render the whole thing to an MP4.

It also comes with tools for the boring parts: transcribing speech word by word, cutting out filler sounds like "uh" and "um", writing and speaking narration, and researching a topic. The app and your projects live on your own computer, and the AI agents work through Claude Code.

Created and maintained by [Mahmoud7Osman](https://github.com/Mahmoud7Osman).

### What you can do

- **Compose on a canvas.** Chain Video and Transition nodes from Start to Finish. The order of the chain is your timeline.
- **Attach what a node needs.** Prompt, Context (text, links, screenshots), Examples, Assets, Skills, Brand, Background Track and Sound Pack nodes attach to a node. Attach them to Start to share them with every node.
- **Let agents build the scenes.** A Visual Design agent plans the scene and a Remotion agent writes it as real React code. Agents run stage by stage, with configurable parallel jobs.
- **Preview live.** The composition plays in the browser with the Remotion Player. Nothing is rendered until you press Render video, so iterating is instant.
- **Use the ToolBox.** Script Writer (write a narration script), VoiceBox (speak it), Transcribe (speech to text, with an optional word-level timing file), WebAV Autocut (find filler words and approve every cut before anything is removed) and Research (web notes that become a Context node).
- **Stay in control.** Suggest a change at a specific moment or frame, browse the scene version history with a diff and restore, undo and redo, split a long video into nodes by pauses, topics or silence.
- **Make it yours.** Brand kit, a Render dialog with format (MP4, H.265, WebM, GIF, audio), a quality slider and size controls to shrink files without visible loss, background track that ducks under speech, project groups, and optional GPU acceleration (Render video, Hardware acceleration).

### How it works

- **Timeline nodes** form one chain: Start, Video nodes and Transition nodes, Finish.
- **Attachment nodes** have fixed titles and hang off a node's attach dot (Prompt, Examples, Assets, Skill, Context, Brand, Background Track, Sound Effect).
- **ToolBox nodes** (Script Writer, VoiceBox, Transcribe, Autocut, Research) are independent of the timeline and have their own inputs and outputs.
- **Preview and render are separate.** Agent buttons only update the live preview. Rendering is explicit: the toolbar Render video button renders the whole timeline, and each node has its own render buttons.
- **Where your data lives.** Projects are plain folders in `~/sceneclaw-studio` (installs that predate the rename keep using `~/sceneflow-studio` or `~/claude-sceneflow-studio`).

### Extension points

You can extend SceneClaw Studio without changing existing code:

- **Agents:** a JSON file in `backend/agents/` or in the `agents/` folder of your data folder.
- **Tools:** a script in `core/` or `core/tools/` (an optional `# description:` header is shown in the UI).
- **ToolBox definitions:** a JSON file in `backend/toolbox/` (models, system prompt, allowed tools).
- **Backend features:** a file in `backend/src/routes/` that exports `mount` and a default router factory.
- **New run kinds** (agent, render, pipeline, tool and so on): one file in `backend/src/lib/executors/` plus a line in `index.js`.
- **UI:** register node types and inspector sections in `frontend/src/lib/registry.js`.
- **Node data** is free-form. Add a line in `backend/src/lib/context.js` to feed it to agents.
- Agents with `"producesScene": true` have their `src/scenes/<node>.tsx` compile-checked, with one automatic repair round.

---

## Installation

### Docker (recommended)

One container holds everything: the backend, the production frontend, Remotion with its headless Chrome, ffmpeg, the Claude Code CLI, CPU transcription, Manim and Blender. You only need Docker.

1. Get the code, then from its folder create your settings file:

   ```bash
   cp .env.example .env
   ```

   Open `.env` and set one Claude credential: `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`. (Or skip this and log in once in step 4.)

2. Build the image. The first build downloads a few gigabytes and takes a while. Later rebuilds reuse Docker's cache, so after code changes they take seconds.

   ```bash
   docker build -t sceneclaw-studio .
   ```

3. Run it:

   ```bash
   docker run -d --name sceneclaw --env-file .env \
     --add-host=host.docker.internal:host-gateway \
     -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data sceneclaw-studio
   ```

4. Open **http://127.0.0.1:9898**. If you did not put a credential in `.env`, log in to Claude once:

   ```bash
   docker exec -it sceneclaw claude login
   ```

Projects, agents, skills and Claude's login live in the `sceneclaw-data` volume, so they survive rebuilds. Only publish port 9898: the backend (9899) can run Claude with edit rights and must not be exposed.

**Optional extras**

- **NVIDIA GPU.** Install the NVIDIA driver and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/) on the host and add `--gpus all` to the `docker run` command. Chromium then renders on the GPU through Vulkan, and NVENC encoding becomes available. Turn these on per project in the Render video dialog, Hardware acceleration. Without `--gpus` everything runs on the CPU, and a render whose GPU options fail is retried on the CPU automatically.
- **Speech (Voicebox).** Text to speech runs outside the container. Set `VOICEBOX_URL` in `.env` (on the host: `http://host.docker.internal:17493/mcp`, and Voicebox must listen on `0.0.0.0`). Leave it empty to disable speech.
- **Smaller image.** Build with `--build-arg WITH_TRANSCRIPTION=0` to skip the CPU transcription tools (about 0.5 GB), and `--build-arg WITH_PPTX=0` to skip LibreOffice (about 0.5 GB). Without LibreOffice, Presentation Parser → Video Nodes needs a PDF export of the deck next to the `.pptx`. `--build-arg WITH_MANIM=0` skips Manim (Manim nodes, about 0.3 GB) and `--build-arg WITH_BLENDER=0` skips Blender (GLB Maker, about 0.6 GB). The image's Manim has no LaTeX, so `MathTex` needs a TeX Live you add yourself (`Text` and shapes work as they are).

### From source (without Docker)

Requirements: **Node.js 24** (22.12 or newer also works), **ffmpeg** (with ffprobe), and the **Claude Code CLI** installed and logged in (`npm install -g @anthropic-ai/claude-code`).

```bash
./start.sh            # installs missing dependencies, starts backend and frontend, streams their output
```

Then open **http://127.0.0.1:9898** (the API runs on 127.0.0.1:9899). `./start.sh stop` stops both, and `./start.sh restart` restarts them (this interrupts running renders).

Prefer to start the pieces yourself?

```bash
cd core     && npm install                  # Remotion and the shared node_modules
cd backend  && npm install && npm start     # 127.0.0.1:9899
cd frontend && npm install && npm run dev   # 127.0.0.1:9898
```

Remotion downloads its headless Chrome the first time it needs it. To fetch it ahead of time, run `cd core && npx remotion browser ensure`.

**Optional:** Manim nodes need Manim (`python3 -m venv ~/sceneclaw-studio/manim-venv && ~/sceneclaw-studio/manim-venv/bin/pip install manim`, plus the cairo and pango system libraries), and GLB Maker needs Blender 4.2 or newer on your `PATH` (or `BLENDER_BIN`).

**Optional:** transcription (`core/parakeet.sh`) needs a Python environment with `onnx-asr` installed. Point the `PARAKEET_PYTHON` environment variable at that Python.

### Security

Both servers listen on `127.0.0.1` only, and the backend rejects cross-site and DNS-rebinding requests, because it can run Claude with file-edit rights and execute scripts from `core/`. Override with `HOST=...` only on a network you trust.

---

## Why SceneClaw over manual editors

A manual editor gives you total control, but you build every motion by hand: keyframes, layers, easing, one clip at a time. A prompt-only video generator is fast, but it is a black box: you get one result, and when one scene is wrong you rewrite the whole prompt and hope. SceneClaw Studio sits between the two, and the balance between **thinking visually** and **directing with words** is the point.

### Think visually with nodes

The canvas is your storyboard. Each Video node is a part of your video, the order of the chain is the timeline, and a Transition node sits exactly where two parts meet. You can see the whole structure at a glance, reorder it by dragging, and attach things where they belong: a piece of music on the node it plays under, a screenshot on the node that explains it. Nothing about the structure is hidden inside a prompt.

### Direct with words, context and skills

Structure alone does not tell an agent what a scene should look and feel like, so each node takes direction in words:

- **Prompt** says what should happen in this part.
- **Context** holds the facts: notes, links, screenshots, a transcript. It is background information, not commands.
- **Skills** are Markdown files that teach the agents your conventions and procedures, so you explain them once instead of in every prompt.
- **Brand** carries your colors, fonts and logo, **Examples** show the look you want, and **Sound packs** and **Music** set the audio.

Attach any of these to **Start** to share them with every node, or to a single node to override them there. You can also choose which agents see which attachment. The agents receive exactly what is attached, which makes results controllable and repeatable instead of a lucky prompt.

### The balance

| | Manual editor | Prompt-only generator | SceneClaw Studio |
|---|---|---|---|
| **Structure** | You build it by hand | Implicit, inside the prompt | Explicit: a chain of nodes you can see and rearrange |
| **Direction** | Keyframes and effects | One big prompt | A prompt per node, plus shared context and skills |
| **Fixing one part** | Edit that part | Regenerate and hope | Change that node and re-run only it |
| **Result** | A project file | A finished clip | Real Remotion code (React) you can open and edit |
| **Speed** | Slow, precise | Fast, uncontrolled | Fast, and controlled at every node |

Nodes decide **what happens where**. Prompts, context and skills decide **how it looks and sounds**. Neither is enough alone: structure without direction gives you empty boxes, and direction without structure gives you a prompt you cannot steer. You can change the structure without rewriting a prompt, or tune one node's prompt without touching the rest.

### You stay in control

- A **live preview** updates as agents finish, with no render in between.
- **Suggest changes** at a specific moment or frame, and only that span is revised.
- **Version history** keeps every scene version with a diff, and you can restore any of them.
- Scenes are plain **Remotion code**, so a human can always take over.
- **Rendering is explicit**: nothing becomes an MP4 until you press Render.

### Where a manual editor is still better

SceneClaw Studio shines for motion graphics, explainers and educational videos with narration. For footage-heavy work such as multi-camera edits, color grading or fine audio mixing, a traditional editor is the better tool, and you can use both: render from SceneClaw Studio and finish elsewhere.

---

## Contribution

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or a pull request.

---

SceneClaw Studio is released under the [MIT License](LICENSE).
