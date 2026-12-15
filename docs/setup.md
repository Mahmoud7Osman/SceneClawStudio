# Setup without Docker

[← Back to the README](../README.md) · [Docker setup (easier)](dockersetup.md)

Run SceneClaw Studio straight on your computer. This is best if you want to change the code.

- [What you need](#what-you-need)
- [Start and stop](#start-and-stop)
- [Settings in a `.env` file](#settings-in-a-env-file)
- [Optional extras](#optional-extras)
- [Where your projects are](#where-your-projects-are)
- [For developers](#for-developers)

---

## What you need

- **Node.js 24** (22.12 or newer works too)
- **ffmpeg** (with ffprobe)
- **Claude Code**, installed and logged in:

```bash
npm install -g @anthropic-ai/claude-code
```

```bash
claude login
```

---

## Start and stop

Get the code:

```bash
git clone https://github.com/Mahmoud7Osman/SceneClawStudio.git
```

```bash
cd SceneClawStudio
```

Start (the first time, it installs everything it needs):

```bash
./start.sh
```

Then open **http://127.0.0.1:9898**.

Stop:

```bash
./start.sh stop
```

Restart:

```bash
./start.sh restart
```

To update, stop it, then run `git pull` and start it again. New packages are installed by themselves when the start finds that a package list changed.

### Settings in a `.env` file

Instead of typing settings in the terminal each time, copy [`.env.example`](../.env.example) to `.env` (next to `start.sh`) and fill in what you need. `./start.sh` reads these from it:

| Setting | What it does |
|---|---|
| `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | Use a Claude key instead of `claude login`. |
| `FISH_API_KEY` | Your Fish Audio key (see [Optional extras](#optional-extras)). |
| `TRANSCRIBE_LANGUAGE` | Force a transcription language, like `en` or `ar`. |
| `SCENECLAW_HOST`, `SCENECLAW_PORT`, `SCENECLAW_ALLOW_ALL_ORIGINS` | Where the editor listens, and who may use it. |
| `SCENECLAW_LOG_PROMPTS=0` | Stop printing every prompt sent to Claude in the log. |

A setting that is already in your terminal's environment wins over the file, and a line with no value (`KEY=`) is ignored. The other lines of the example file are for Docker only.


---

## Optional extras

The editor works without these. Add them for the features you want.

**Manim nodes** (math and diagram animations). Also needs the cairo and pango libraries from your system's package manager:

```bash
python3 -m venv ~/sceneclaw-studio/manim-venv && ~/sceneclaw-studio/manim-venv/bin/pip install manim
```

**3D model maker** needs [Blender](https://www.blender.org/download/) 4.2 or newer.

**Transcription** needs Python 3.11 or newer with these packages:

```bash
pip install torch torchaudio "transformers>=5.27"
```

Then tell SceneClaw where that Python is, for example:

```bash
export TRANSCRIBE_PYTHON=/path/to/python
```

It uses your NVIDIA GPU if you have one. The language is detected by itself; set `TRANSCRIBE_LANGUAGE=en` (or `ar`, `fr`…) to force one.

**Text to speech** uses [Voicebox](https://github.com/jamiepine/voicebox), which runs as its own app.

**Fish Audio** (voice profiles, voice cloning and speech in the cloud) needs a [Fish Audio API key](https://fish.audio/app/api-keys) and an internet connection. Nothing else to install. Paste the key in the side panel of a Fish Audio node: it is saved once for the whole studio in `fish.json` in your projects folder, never inside a project. Or set it before you start:

```bash
export FISH_API_KEY=your-key
```

A key saved in a node wins over `FISH_API_KEY`. You can also put `FISH_API_KEY=your-key` in a `.env` file (see [Settings in a `.env` file](#settings-in-a-env-file)).

---

## Where your projects are

Your projects are normal folders in `~/sceneclaw-studio`.

By default, only your own computer can open the editor. To open it from other devices, start it with `./start.sh --host 0.0.0.0 --allow-all-origins`. The editor has no password, so only do this on a network you trust.

---

## For developers

<details>
<summary><b>Start each part yourself</b></summary>

```bash
cd core && npm install
```

```bash
cd backend && npm install && npm start
```

```bash
cd frontend && npm install && npm run dev
```

The backend runs on port 9899 and the editor on 9898.

</details>

<details>
<summary><b>Extend SceneClaw</b></summary>

You can add things without changing existing code:

- **Agents:** a JSON file in `backend/agents/`, or in `agents/` in your projects folder.
- **Tools:** a script in `core/` or `core/tools/`. A `# description:` line at the top is shown in the editor.
- **ToolBox nodes:** a JSON file in `backend/toolbox/`.
- **Backend features:** a file in `backend/src/routes/`.
- **New run types:** a file in `backend/src/lib/executors/`.
- **Editor nodes and panels:** register them in `frontend/src/lib/registry.js`.

See [CONTRIBUTING.md](../CONTRIBUTING.md) before sending changes.

</details>
