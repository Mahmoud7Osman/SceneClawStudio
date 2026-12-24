# Docker setup

[← Back to the README](../README.md) · [Install without Docker](setup.md)

Docker is the easiest way to run SceneClaw Studio. One container holds the editor, the video engines, ffmpeg, Claude Code, Manim and transcription. To keep the image small, transcription runs on the CPU and Blender is left out by default; see [Build the image yourself](#build-the-image-yourself) to add GPU transcription or Blender. You only need [Docker](https://docs.docker.com/get-docker/).

Text to speech is not inside the container: it comes from your own [Voicebox](https://github.com/jamiepine/voicebox) server, or from the [Fish Audio](https://fish.audio) cloud (see [Settings](#settings)).

- [Install](#install)
- [Everyday commands](#everyday-commands)
- [Update](#update)
- [Use your NVIDIA GPU](#use-your-nvidia-gpu)
- [Settings](#settings)
- [More ways to run](#more-ways-to-run)
- [Build the image yourself](#build-the-image-yourself)
- [Troubleshooting](#troubleshooting)

---

## Install

**1. Get the image**

```bash
docker pull mahmoud9osman/sceneclaw:latest
```

**2. Add your Claude key (optional)**

Make a file named `.env` in an empty folder:

```dotenv
ANTHROPIC_API_KEY=sk-ant-...
```

You can skip this and log in to Claude in step 4 instead.

**3. Start it**

From the folder with your `.env`, run **one** of these.

With an NVIDIA GPU ([set it up first](#use-your-nvidia-gpu)):

```bash
docker run -it --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

Without a GPU (Mac, AMD, Intel, or no GPU at all):

```bash
docker run -it --name sceneclaw --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

> [!TIP]
> No `.env` file? Delete `--env-file .env` from the command.

**4. Open it**

Go to **http://127.0.0.1:9898**.

If you skipped step 2, log in to Claude once, from a second terminal:

```bash
docker exec -it sceneclaw claude login
```

Your projects, settings, Claude login and a saved Fish Audio key are kept in the `sceneclaw-data` volume, so they stay safe when you stop, delete or update the container.

---

## Everyday commands

You only type the long `docker run` once. After that, use these.

Start:

```bash
docker start -ai sceneclaw
```

Stop (or press **Ctrl+C** in its terminal):

```bash
docker stop sceneclaw
```

Restart:

```bash
docker restart sceneclaw
```

See what it is doing:

```bash
docker logs -f sceneclaw
```

Check if it is running:

```bash
docker ps -a --filter name=sceneclaw
```

---

## Update

Your projects are not touched by any of these steps.

**1. Stop and remove the old container**

```bash
docker stop sceneclaw
```

```bash
docker rm sceneclaw
```

**2. Get the new image**

```bash
docker pull mahmoud9osman/sceneclaw:latest
```

**3. Start it again** with the same `docker run` command you used in [Install](#install).

**4. Free up space (optional)** by removing the old image:

```bash
docker image prune
```

Use the same steps if you change your `.env`, a port or the GPU option: these are only read when the container is created.

> [!CAUTION]
> Never run `docker rm -v` or `docker volume rm`. That deletes your projects for good.

---

## Use your NVIDIA GPU

The GPU is optional. Without it, everything runs on the CPU, just slower.

| | Linux | Windows | Mac |
|---|---|---|---|
| Faster transcription | Yes | Yes | No |
| Faster rendering | Yes | No | No |

Faster transcription also needs an image built with `--build-arg WITH_CUDA=1` (see [Build the image yourself](#build-the-image-yourself)). Without it, transcription stays on the CPU.

You need NVIDIA driver 580 or newer. On **Windows**, Docker Desktop sets up the GPU for you. On **Linux**, do this once:

**1. Check your driver**

```bash
nvidia-smi
```

**2. Install the NVIDIA Container Toolkit**

Ubuntu / Debian:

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

Other systems: see [NVIDIA's guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

**3. Connect it to Docker** (this restarts Docker and any running containers)

```bash
sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
```

**4. Turn it on** in the editor: Render video → Hardware acceleration.

---

## Settings

Put these in your `.env` file. All are optional. The full list is in [`.env.example`](../.env.example).

| Setting | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Your Claude key (or use `CLAUDE_CODE_OAUTH_TOKEN`, or log in instead). |
| `VOICEBOX_URL` | Your Voicebox server, for text to speech. Example: `http://host.docker.internal:17493/mcp` |
| `FISH_API_KEY` | Your [Fish Audio](https://fish.audio/app/api-keys) key, for the Fish Audio nodes (voice profiles, voice cloning, speech). You can also paste it in a Fish Audio node instead. A key saved there wins over this one. |
| `TRANSCRIBE_LANGUAGE` | Force a transcription language, like `en` or `ar`. By default it is detected. |
| `SCENECLAW_DEBUG=1` | Show more output in the terminal. |
| `SCENECLAW_ALLOW_ALL_ORIGINS=1` | Let other devices use the editor. See the warning in [More ways to run](#more-ways-to-run). |

---

## More ways to run

These are the [Install](#install) command with one change. Add `--gpus all` if you have an NVIDIA GPU.

**In the background**, starting again after a reboot:

```bash
docker run -dt --restart unless-stopped --name sceneclaw --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

**From other devices on your network:**

> [!WARNING]
> The editor has no password. Anyone on your network could open your projects and run commands. Only do this on a network you trust.

```bash
docker run -it --name sceneclaw --env-file .env -e SCENECLAW_ALLOW_ALL_ORIGINS=1 --add-host=host.docker.internal:host-gateway -p 0.0.0.0:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

Then open `http://<your-computer-IP>:9898` on the other device.

**As a render server** for other SceneClaw installs (Settings → Remote rendering). Use it on your own network or a VPN only:

```bash
docker run -it --name sceneclaw --env-file .env --add-host=host.docker.internal:host-gateway -p 127.0.0.1:9898:9898 -p 9988:9988 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack mahmoud9osman/sceneclaw:latest
```

### The virtual desktop

**The Virtual Desktop Agent** works with the commands above. The image gives its screen a browser, a **terminal** (QTerminal), **OBS Studio**, a dock (Plank) with a modern window theme, and a viewer. Its browser runs without Chromium's own sandbox in Docker (the container is the boundary).

**Wallpaper:** add an **Assets** node, pick a picture in it (png, jpg, gif, webp or bmp) and wire its **give** dot to the recorder's **wallpaper** input. The recorder's windows then leave a margin, so the picture shows in the video. Without one, the background is a soft gradient and windows fill the screen above the dock.

**Watch the agent work:** wire the recorder's **live preview** port to a **Preview Screen** node. It shows the agent's screen while it records, a few frames a second, and takes no clicks or keys; **Watch large** opens it in its own tab.

**See it and use it:** press **Open Desktop** on a Virtual Desktop Agent. A new tab shows the screen, through the same port 9898 (`/vnc/`); nothing else needs publishing.

- Normally it is **your own desktop** (one per project). Open the browser, the terminal and OBS from the dock, or by right-clicking the background; `Ctrl+Alt+T` opens a terminal. **Close desktop** on the node shuts it down, and so do two hours without anyone looking.
- While a recording runs, it shows **that screen**, view only. Switch "View only" off in the viewer's side bar to take over; what you then do is filmed.
- **Sign in** (for sites that need an account) opens the page on your own desktop. Sign in there; recordings of that project then use that sign-in.

The recording agent may use the terminal and OBS too, when the narration or the task is about them.

`claude` typed in the terminal uses the same sign-in as the app (kept in `/data/.claude`), so you log in only once.

**Root:** the user inside the container, `node`, may use `sudo`. The password is `sceneclaw`. Claude's agents that have a shell know this, so both of you can install programs:

```bash
sudo apt-get update && sudo apt-get install -y htop
```

**What is kept:** browser sign-ins, your desktop's files and app settings (terminal, OBS) are on the `/data` volume, in `/data/.desktop`, so they survive an [update](#update). Programs you installed with `apt-get` live in the container: a new container starts without them.

> **Know what this allows.** Whoever can open the editor gets a terminal that can become root inside the container. The recording agent reads web pages, and a page written to trick it could get it to run commands there, where your projects, your Claude login and your browser sign-ins (`/data`) are. Keep the port on `127.0.0.1`. To leave the terminal out, build the image with `--build-arg VIRTUAL_DESKTOP_FEATURES="obs vnc feh plank"`.

---

## Build the image yourself

Instead of downloading the image, you can build it:

```bash
git clone https://github.com/Mahmoud7Osman/SceneClawStudio.git
```

```bash
cd SceneClawStudio
```

```bash
docker build -t sceneclaw-studio .
```

Then use `sceneclaw-studio` instead of `mahmoud9osman/sceneclaw:latest` in the commands above. To update a self-built image, run `git pull` and build again.

By default, transcription runs on the CPU and the 3D model maker is **not** in the image. Add them if you need them:

| Add to `docker build` | Adds | Size |
|---|---|---|
| `--build-arg WITH_CUDA=1` | Transcription on your NVIDIA GPU (CUDA) | ~4 GB more |
| `--build-arg WITH_BLENDER=1` | 3D model maker (Blender) | ~0.6 GB |

To make the image smaller still, leave out what you don't need:

| Add to `docker build` | Leaves out | Saves |
|---|---|---|
| `--build-arg WITH_PPTX=0` | PowerPoint import | ~0.5 GB |
| `--build-arg WITH_MANIM=0` | Manim nodes | ~0.3 GB |
| `--build-arg WITH_VDESKTOP=0` | Virtual Desktop Agent (screen recording) | ~0.75 GB |

The [virtual desktop](#the-virtual-desktop) has two settings of its own:

| Add to `docker build` | What it does |
|---|---|
| `--build-arg VIRTUAL_DESKTOP_FEATURES="qterminal obs vnc feh plank"` | What the desktop has besides the browser (this is the default; give any of them, or `""`). `qterminal` = a terminal, `obs` = [OBS Studio](https://obsproject.com), `vnc` = the **Open Desktop** viewer, `feh` = the wallpaper, `plank` = the dock (with shadows and round corners). |
| `--build-arg NODE_PASSWORD=…` | The `sudo` password, instead of `sceneclaw`. Anyone who has the image can read it (`docker history`). |

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `could not select device driver` or a `CDI` error | The GPU is not set up. Do [Use your NVIDIA GPU](#use-your-nvidia-gpu), or use the command without `--gpus all`. |
| `name "/sceneclaw" is already in use` | It already exists. Start it with `docker start -ai sceneclaw`. |
| The AI agents don't work | Log in: `docker exec -it sceneclaw claude login` |
| Another device can't use the editor | That is the safe default. See [More ways to run](#more-ways-to-run). |
| Text to speech doesn't work | Set `VOICEBOX_URL` in `.env`, and make Voicebox listen on `0.0.0.0`. |
| A Fish Audio node says there is no key, or that the key was rejected | Put the key in `FISH_API_KEY` in `.env` (then [update](#update) the container), or paste it in the node's side panel. A key saved in the panel wins over `.env`: press **Remove saved key** to use the `.env` one. The start-up text says which key is used. Use a **Fish Audio Health Check** node to test it. The container also needs internet access. |
| Transcription is slow | It is using the CPU. For the GPU, build the image with `--build-arg WITH_CUDA=1` and use the GPU command. The first run also downloads the model (~0.9 GB). |
| Everything is slow on Mac or Windows | Give Docker more CPU and memory in Docker Desktop → Settings → Resources. |
