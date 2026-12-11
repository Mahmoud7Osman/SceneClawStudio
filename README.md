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

## Contents

| Get started | Run it | Learn more |
|---|---|---|
| [SceneClaw Studio](#sceneclaw-studio) | [Managing the container](#managing-the-container) | [Why SceneClaw](#why-sceneclaw-over-manual-editors) |
| [Quick start (Docker)](#quick-start-docker) | [Updating](#updating) | [Security](#security) |
| [Choose your `docker run`](#choose-your-docker-run) | [GPU setup (NVIDIA)](#gpu-setup-nvidia) | [Contribution](#contribution) |
| [Settings (`.env`)](#settings-env) | [Build the image yourself](#build-the-image-yourself) | [Support the project](#support-the-project) |
| [Troubleshooting](#troubleshooting) | [Run from source (no Docker)](#run-from-source-no-docker) | [License](#license) |

---

## SceneClaw Studio

SceneClaw Studio is an app for making videos by connecting nodes on a canvas. You put your video or audio on a timeline, describe what you want in plain words, and AI agents design and write animated scenes that you can preview instantly in your browser. When you are happy, you render the whole thing to an MP4.

It also comes with tools for the boring parts: transcribing speech word by word, cutting out filler sounds like "uh" and "um", writing and speaking narration, and researching a topic. The app and your projects live on your own computer, and the AI agents work through Claude Code.

Created and maintained by [Mahmoud7Osman](https://github.com/Mahmoud7Osman).

### What you can do

- **Compose on a canvas.** Chain Video, Hyperframe Video, Manim, ThreeD Video and Transition nodes from Start to Finish. The order of the chain is your timeline.
- **Attach what a node needs.** Prompt, Context (text, links, screenshots), Examples, Assets, Skills, Brand, Background Track and Sound Pack nodes attach to a node. Attach them to Start to share them with every node.
- **Let agents build the scenes.** A Visual Design agent plans the scene and an agent writes it as real, editable code, in the language of the node's engine. Agents run stage by stage, with configurable parallel jobs.
- **Preview live.** The whole timeline plays in the browser, every node type together. Nothing is rendered until you press Render video, so iterating is instant.
- **Use the tools and agents.** The Nodes menu groups them. **Agents:** Script Writer (a narration script), Research and Web Context (notes that become a Context node), Autocut (finds filler words and false starts, and you approve every cut before anything is removed), Media Injector (inserts pauses at exact words), Transcript Splitter, GLB (an animated 3D model made with Blender) and Template Generator. **Toolbox:** VoiceBox (speak a script), Transcribe (speech to text, with an optional word-level timing file), Chroma Key (green screen), Media Splitter, Media Merger, Single-Frame Puller, Presentation Parser and Presentation as Template (PowerPoint in), Recorder, Preview Screen and Base64 Encoder / Decoder.
- **Pick the engine per node.** Video nodes are written in React, Hyperframe Video nodes in HTML, CSS and GSAP, Manim nodes make Python math and diagram animations, and ThreeD Video nodes render a real-time 3D scene from GLB models. All are timeline nodes with the same sub-nodes, and each is written by its own engine's agent.
- **Automate and connect.** Logic nodes (Startup Trigger, Variable, Set Value, Random Number, Arithmetic and Comparison operators, Delay, Run Shell Command) drive other nodes. Incoming and Outgoing Webhooks talk to other services, an MCP Server node turns a project into an MCP server that AI clients such as Claude can use, and a Web Interface node turns it into a dashboard page you can use from any device (it shows a QR code of the page link, so you can open it on your phone).
- **Stay in control.** Suggest a change at a specific moment or frame, browse the scene version history with a diff and restore, undo and redo, split a long video into nodes by pauses, topics or silence.
- **Make it yours.** Brand kit, a Render dialog with format (MP4, H.265, WebM, GIF, audio), a quality slider and size controls to shrink files without visible loss, background track that ducks under speech, project groups, project menu actions (duplicate, clean up, delete) and sharing a project or a whole group as one ZIP that you choose the contents of, optional GPU acceleration (Render video, Hardware acceleration), and remote rendering: a SceneClaw on another machine can render for you (Settings → Remote rendering).

### How it works

- **Timeline nodes** form one chain: Start, Video nodes and Transition nodes, Finish.
- **Attachment nodes** have fixed titles and hang off a node's attach dot (Prompt, Examples, Assets, Skill, Context, Brand, Background Track, Sound Effect). Tools also take Media, Transcript and Template inputs, and an MCP Tool input exposes a parameter of an MCP Server node.
- **Agent, Toolbox, Logic and MCP / HTTP nodes** (the sections of the Nodes menu) are independent of the timeline and have their own inputs and outputs. The tool nodes you wire together run as a chain of their own.
- **Preview and render are separate.** Agent buttons only update the live preview. Rendering is explicit: the toolbar Render video button renders the whole timeline, and each node has its own render buttons.
- **Where your data lives.** Projects are plain folders in `~/sceneclaw-studio` (installs that predate the rename keep using `~/sceneflow-studio` or `~/claude-sceneflow-studio`). In Docker the data folder is `/data`, backed by the `sceneclaw-data` volume.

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

## Quick start (Docker)

One container holds everything: the backend, the editor, Remotion and HyperFrames with their headless Chrome, ffmpeg, the Claude Code CLI, transcription (GPU or CPU), Manim and Blender. You only need [Docker](https://docs.docker.com/get-docker/). You do not need to clone this repository.

**1. Pull the image**

```bash
docker pull mahmoud9osman/sceneclaw:latest
```

**2. (Optional) create a `.env` file** in an empty folder, with your Claude credential and any [other settings](#settings-env):

```dotenv
ANTHROPIC_API_KEY=sk-ant-...
```

No `.env`? That's fine: pick a command without `--env-file` below and log in to Claude once in step 4.

**3. Run it** with the command that [matches your setup](#choose-your-docker-run). Most people with an NVIDIA GPU on Linux use:

```bash
docker run -it --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

**4. Open the editor** at **http://127.0.0.1:9898**. If you skipped the credential, log in once from a second terminal:

```bash
docker exec -it sceneclaw claude login
```

> [!TIP]
> Your projects, settings, Claude login and the transcription model live in the `sceneclaw-data` volume, and your GLB models in `sceneclaw-glb`. They survive stopping, deleting and updating the container.

---

## Choose your `docker run`

Pick the one line that fits you and copy it. Each one works as it is; they only differ in a few flags ([what the flags do](#what-the-flags-do)). Run commands that use `--env-file .env` from the folder that holds `.env`.

> [!NOTE]
> The commands are kept on one line on purpose, so they paste the same way into bash, zsh, PowerShell and the Windows Command Prompt.

| Your setup | Command |
|---|---|
| NVIDIA GPU, with `.env` | [A](#a-nvidia-gpu-with-env) |
| NVIDIA GPU, no `.env` | [B](#b-nvidia-gpu-no-env) |
| No NVIDIA GPU (Mac, AMD, Intel, or no toolkit), with `.env` | [C](#c-no-gpu-with-env) |
| No NVIDIA GPU, no `.env` (the simplest) | [D](#d-no-gpu-no-env) |
| Run in the background and start again after a reboot | [E](#e-background-service) |
| Use the editor from other devices on your network | [F](#f-open-to-your-network) |
| Also accept renders from other machines | [G](#g-remote-rendering-server) |

#### A. NVIDIA GPU, with `.env`

```bash
docker run -it --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### B. NVIDIA GPU, no `.env`

Log in afterwards with `docker exec -it sceneclaw claude login`.

```bash
docker run -it --name sceneclaw --gpus all --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### C. No GPU, with `.env`

For macOS, AMD or Intel graphics, or an NVIDIA machine without the [Container Toolkit](#gpu-setup-nvidia). Everything works on the CPU.

```bash
docker run -it --name sceneclaw --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### D. No GPU, no `.env`

The simplest start. Log in afterwards with `docker exec -it sceneclaw claude login`.

```bash
docker run -it --name sceneclaw --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### E. Background service

Runs without a terminal and starts again with Docker after a reboot. Shown with a GPU; remove `--gpus all` if you have none, or `--env-file .env` if you have no `.env`. Read its banner with `docker logs -f sceneclaw`.

```bash
docker run -dt --restart unless-stopped --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### F. Open to your network

> [!WARNING]
> The editor has **no login**. Anyone who can reach the port can read your projects and run Claude and shell commands. Use this only on a network you trust, never on public Wi-Fi.

```bash
docker run -it --name sceneclaw --env-file .env -e SCENECLAW_ALLOW_ALL_ORIGINS=1 --add-host=host.docker.internal:host-gateway -p 0.0.0.0:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

Then open `http://<this-computer's-IP>:9898` on the other device. Add `--gpus all` if you have an NVIDIA GPU.

#### G. Remote rendering server

Lets another SceneClaw render on this machine (Settings → Remote rendering). It is protected by an access token and has no TLS: use it on a LAN or a VPN.

```bash
docker run -it --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -p 9988:9988 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

#### What the flags do

| Flag | Meaning |
|---|---|
| `-it` | Runs in this terminal, with colours and the start-up banner. **Ctrl+C or closing the terminal stops it.** |
| `-dt` | Runs in the background instead. |
| `--restart unless-stopped` | Starts it again after a reboot, unless you stopped it yourself. |
| `--name sceneclaw` | The name every command below uses. |
| `--gpus all` | Gives the container your NVIDIA GPU. Needs the [NVIDIA Container Toolkit](#gpu-setup-nvidia); without it Docker refuses to start. |
| `--env-file .env` | Loads your [settings](#settings-env). |
| `--add-host=host.docker.internal:host-gateway` | Lets the container reach services on your computer, such as Voicebox. |
| `-p 127.0.0.1:9898:9898` | Publishes the editor on this computer only. Publish only 9898: the internal API (9899) must never be exposed. |
| `-v sceneclaw-data:/data` | Your projects, settings, Claude login and the transcription model. |
| `-v sceneclaw-glb:/glb-pack` | Your GLB models (ThreeD nodes). |
| `-e SCENECLAW_DEBUG=1` | Optional: also stream the backend and frontend output to the terminal (it is always kept in `/data/logs`). |

> [!IMPORTANT]
> Flags, ports and `.env` are read when the container is **created**. To change any of them, delete the container and run it again ([how](#updating)). Your data stays in the volumes.

---

## Managing the container

Day to day you never type the long `docker run` again. None of these commands touch your projects.

**Start it** (it remembers all its settings)

```bash
docker start -ai sceneclaw
```

Runs in this terminal with the banner; Ctrl+C stops it. To start it in the background instead:

```bash
docker start sceneclaw
```

**Stop it.** In its own terminal press **Ctrl+C**, or from any terminal:

```bash
docker stop sceneclaw
```

**Restart it** (interrupts running renders)

```bash
docker restart sceneclaw
```

**See its output** (Ctrl+C leaves the logs and keeps it running)

```bash
docker logs -f sceneclaw
```

**Is it running?**

```bash
docker ps -a --filter name=sceneclaw
```

**Log in to Claude** (once, if you have no credential in `.env`)

```bash
docker exec -it sceneclaw claude login
```

**Open a shell inside it**

```bash
docker exec -it sceneclaw bash
```

> [!NOTE]
> Running `docker run` a second time fails with "name already in use" while the old container exists. Use `docker start` as above, or delete it first as in [Updating](#updating).

---

## Updating

Updating replaces the container with a new one from the newest image. Your projects stay in the volumes. Use the same steps after changing `.env`, a port or the GPU flag.

**1. Stop and delete the old container**

```bash
docker stop sceneclaw
```

```bash
docker rm sceneclaw
```

**2. Get the newest image**

```bash
docker pull mahmoud9osman/sceneclaw:latest
```

If you [build the image yourself](#build-the-image-yourself), rebuild it instead, from your clone of the repository:

```bash
git pull
```

```bash
docker build -t sceneclaw-studio .
```

**3. Create the container again** with the same [`docker run`](#choose-your-docker-run) as before (with a self-built image, put `sceneclaw-studio` in place of `mahmoud9osman/sceneclaw:latest`).

**4. Optional: free the disk space** of the old image (removes only images that no container uses):

```bash
docker image prune
```

> [!CAUTION]
> Never add `-v` to `docker rm`, and never run `docker volume rm sceneclaw-data` or `docker volume rm sceneclaw-glb`: that **deletes your projects and models** for good.

---

## GPU setup (NVIDIA)

A GPU is optional: without one everything runs on the CPU, and a render whose GPU options fail is retried on the CPU automatically.

**What the GPU does in the container**

| | Linux + NVIDIA | Windows + NVIDIA (Docker Desktop, WSL2) | macOS |
|---|---|---|---|
| Transcription (CUDA) | Yes | Yes | No |
| Rendering in Chromium (Vulkan) | Yes | No, CPU | No, CPU |
| NVENC for node previews | Yes | Probably | No |
| Final MP4 encode | CPU¹ | CPU | CPU |

¹ Remotion encodes the audio with `libfdk_aac`, which Debian's ffmpeg cannot include for licence reasons, so the image encodes the final MP4 on the CPU. Settings → Hardware shows this.

Turn the GPU options on per project in the Render video dialog (Hardware acceleration). GPU transcription needs NVIDIA driver **580 or newer** (the image's PyTorch is built for CUDA 13); with an older driver it runs on the CPU by itself.

**Windows:** Docker Desktop sets up the GPU itself; you only need the NVIDIA Windows driver. **macOS:** containers cannot use the GPU, so use a command without `--gpus all`.

**Linux, once:**

1. Install the NVIDIA driver, and check it:

   ```bash
   nvidia-smi
   ```

2. Install the NVIDIA Container Toolkit ([NVIDIA's guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) covers every distribution).

   Debian / Ubuntu:

   ```bash
   curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
   curl -s -L https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' | sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list
   sudo apt-get update && sudo apt-get install -y nvidia-container-toolkit
   ```

   Fedora / RHEL:

   ```bash
   curl -s -L https://nvidia.github.io/libnvidia-container/stable/rpm/nvidia-container-toolkit.repo | sudo tee /etc/yum.repos.d/nvidia-container-toolkit.repo
   sudo dnf install -y nvidia-container-toolkit
   ```

3. Register the NVIDIA runtime with Docker and restart Docker (this restarts your running containers):

   ```bash
   sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
   ```

4. Check that Docker lists `nvidia` among its runtimes:

   ```bash
   docker info | grep -i runtimes
   ```

   Once SceneClaw runs with `--gpus all`, `docker exec sceneclaw nvidia-smi` shows your GPU, and Settings → Hardware shows the Vulkan GPU and the NVENC test.

---

## Settings (`.env`)

All settings are optional. The full list with explanations is in [`.env.example`](.env.example); copy it to start:

```bash
cp .env.example .env
```

| Setting | What it does |
|---|---|
| `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | Your Claude credential. Or leave both empty and run `docker exec -it sceneclaw claude login` once. |
| `VOICEBOX_URL` | Your Voicebox text-to-speech server, which runs outside the container. On the same computer: `http://host.docker.internal:17493/mcp` (Voicebox must listen on `0.0.0.0`). Empty disables speech. |
| `TRANSCRIBE_LANGUAGE` | Forces a transcription language (`en`, `ar`, `fr`…). Default: detected automatically. Clips under about 4 seconds are recognised better with it. |
| `SCENECLAW_ALLOW_ALL_ORIGINS=1` | Lets other devices use the editor. No login: only on a network you trust ([see F](#f-open-to-your-network)). |
| `SCENECLAW_DEBUG=1` | Streams the backend and frontend output into the terminal or `docker logs`. |
| `WEBHOOK_PUBLIC_URL` | The public address (tunnel or domain) that Incoming Webhook, MCP Server and Web Interface nodes show in their links. |
| `ALLOWED_HOSTS` | Extra host names (comma-separated) the editor page answers to, to open it under your own domain. |

> [!NOTE]
> The first transcription downloads the model (about 0.9 GB) into the data volume, so it takes longer once. After that, a 41-second clip takes about 10 seconds on a desktop CPU, or about 6 seconds on the GPU.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `could not select device driver` or `failed to discover GPU vendor from CDI` | No NVIDIA Container Toolkit. Install it ([GPU setup](#gpu-setup-nvidia)), or use a command without `--gpus all`. |
| `AMD CDI spec not found` (Docker 29) with the toolkit installed | Run step 3 of [GPU setup](#gpu-setup-nvidia), or replace `--gpus all` with `--device nvidia.com/gpu=all`. |
| `name "/sceneclaw" is already in use` | The container already exists: start it with `docker start -ai sceneclaw`, or delete it first ([Updating](#updating)). |
| The agents fail with an authentication error | Log in: `docker exec -it sceneclaw claude login`, or put a credential in `.env` and create the container again. |
| Another device sees the page but nothing works | Expected: only this computer may use the editor. See [F. Open to your network](#f-open-to-your-network). |
| Speech does not work | Set `VOICEBOX_URL`, make Voicebox listen on `0.0.0.0`, and keep `--add-host=host.docker.internal:host-gateway`. |
| Transcription is slow | It runs on the CPU. Add `--gpus all` (NVIDIA driver 580 or newer). |
| Docker Desktop renders slowly | Give the Docker VM more CPU and memory: Settings → Resources (Windows with WSL2: `%UserProfile%\.wslconfig`). |

---

## Build the image yourself

Instead of pulling it, you can build the image from a clone of this repository. The first build downloads a few gigabytes; later builds reuse Docker's cache.

```bash
git clone https://github.com/Mahmoud7Osman/SceneClawStudio.git
```

```bash
cd SceneClawStudio
```

```bash
docker build -t sceneclaw-studio .
```

Then use any [`docker run`](#choose-your-docker-run) with `sceneclaw-studio` in place of `mahmoud9osman/sceneclaw:latest`.

**Smaller image.** Add any of these to `docker build` to leave a part out:

| Build argument | Leaves out | Saves |
|---|---|---|
| `--build-arg WITH_TRANSCRIPTION=0` | Transcription (Cohere Transcribe 2 Nano on PyTorch with CUDA) | about 5 GB |
| `--build-arg WITH_BLENDER=0` | Blender (GLB Maker) | about 0.6 GB |
| `--build-arg WITH_PPTX=0` | LibreOffice (Presentation Parser then needs a PDF export next to the `.pptx`) | about 0.5 GB |
| `--build-arg WITH_MANIM=0` | Manim (Manim nodes) | about 0.3 GB |

For example, a build without transcription:

```bash
docker build --build-arg WITH_TRANSCRIPTION=0 -t sceneclaw-studio .
```

The image's Manim has no LaTeX, so `MathTex` needs a TeX Live you add yourself (`Text` and shapes work as they are).

---

## Run from source (no Docker)

**Requirements:** Node.js 24 (22.12 or newer also works), ffmpeg with ffprobe, and the Claude Code CLI, logged in:

```bash
npm install -g @anthropic-ai/claude-code
```

**Start** (installs missing dependencies, then starts the backend and the editor):

```bash
./start.sh
```

Open **http://127.0.0.1:9898**. Stop or restart it with:

```bash
./start.sh stop
```

```bash
./start.sh restart
```

<details>
<summary><b>Start the pieces yourself</b></summary>

```bash
cd core && npm install
```

```bash
cd backend && npm install && npm start
```

```bash
cd frontend && npm install && npm run dev
```

The backend runs on 127.0.0.1:9899 and the editor on 127.0.0.1:9898. Remotion downloads its headless Chrome the first time it needs it; to fetch it ahead of time:

```bash
cd core && npx remotion browser ensure
```

</details>

<details>
<summary><b>Optional: Manim, Blender and transcription</b></summary>

- **Manim nodes** need Manim, plus the cairo and pango system libraries:

  ```bash
  python3 -m venv ~/sceneclaw-studio/manim-venv && ~/sceneclaw-studio/manim-venv/bin/pip install manim
  ```

- **GLB Maker** needs Blender 4.2 or newer on your `PATH` (or set `BLENDER_BIN`).
- **Transcription** (`core/transcribe.sh` and `core/tools/transcribe-words.sh`) runs [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) locally, with its own word timestamps and the language detected automatically. It needs Python 3.11+ with `torch`, `torchaudio` and `transformers>=5.27`; point `TRANSCRIBE_PYTHON` at that Python. It uses the GPU when there is one. `TRANSCRIBE_LANGUAGE` forces a language.

</details>

---

## Security

SceneClaw can run Claude with file-edit rights and execute shell commands, and **the editor has no login**. Whoever can use the editor controls your projects and your computer (or your container).

- **Only this computer can use the editor by default.** The API refuses other host names, other origins and other machines, which also blocks DNS-rebinding and cross-site attacks. `SCENECLAW_ALLOW_ALL_ORIGINS=1` (or `./start.sh --allow-all-origins`) turns these checks off.
- **In Docker,** the internal API (9899) never leaves the container, and the editor port is published on `127.0.0.1` by the commands above. With `-p 0.0.0.0:9898:9898` the port opens on your network, but other machines are still refused unless `SCENECLAW_ALLOW_ALL_ORIGINS=1` is set. With rootless Docker or Podman every client can appear to come from Docker's own address, so keep the port on `127.0.0.1` there. Other containers on the same computer count as this computer: don't run untrusted containers next to SceneClaw.
- **From source,** `./start.sh` listens on `127.0.0.1` only. `./start.sh --host 0.0.0.0` (or `SCENECLAW_HOST`) listens on your network; the API checks still apply.
- **Webhooks, MCP Server and Web Interface nodes** use the same port (`/hooks`, `/mcp`, `/webapp`). They accept any host name, so a tunnel or your own domain works, and each node's token protects it.
- **Remote rendering** (port 9988, off unless you switch it on) uses an access token and no TLS: use a LAN, a VPN or an SSH tunnel. The scenes it renders are code that the server runs.
- **Never expose the editor to the internet** without your own authentication in front of it, such as a reverse proxy with a login, or a VPN.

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
| **Result** | A project file | A finished clip | Real code you can open and edit |
| **Speed** | Slow, precise | Fast, uncontrolled | Fast, and controlled at every node |

Nodes decide **what happens where**. Prompts, context and skills decide **how it looks and sounds**. Neither is enough alone: structure without direction gives you empty boxes, and direction without structure gives you a prompt you cannot steer. You can change the structure without rewriting a prompt, or tune one node's prompt without touching the rest.

### You stay in control

- A **live preview** updates as agents finish, with no render in between.
- **Suggest changes** at a specific moment or frame, and only that span is revised.
- **Version history** keeps every scene version with a diff, and you can restore any of them.
- Scenes are plain **code** (React, HTML or Python, depending on the node), so a human can always take over.
- **Rendering is explicit**: nothing becomes an MP4 until you press Render.

### Where a manual editor is still better

SceneClaw Studio shines for motion graphics, explainers and educational videos with narration. For footage-heavy work such as multi-camera edits, color grading or fine audio mixing, a traditional editor is the better tool, and you can use both: render from SceneClaw Studio and finish elsewhere.

---

## Contribution

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or a pull request.

---

## Support the project

SceneClaw Studio is free and open source. If it saves you time and you want to help keep it developed, you can send a donation. It is entirely optional, and every contribution is appreciated.

| Currency | Network | Address |
|---|---|---|
| **USDC** | Solana | `ENFij8feShsm4pbB81Y7QVMDfmsJT4cfFQfPwmzoWN1X` |
| **Bitcoin (BTC)** | Bitcoin | `1KNfcfvjER7ssdGhqGZZtz3Eoz6XDhwAey` |

> Send each currency only on the network shown in the table. Funds sent on a different network (for example USDC on Ethereum, or BTC on a non-Bitcoin chain) cannot be recovered. Copy the address carefully and check it before you confirm.

You can also support the project by starring the repository, reporting bugs and sharing what you make.

---

## License

SceneClaw Studio is released under the [MIT License](LICENSE).
