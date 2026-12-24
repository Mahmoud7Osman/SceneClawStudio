# syntax=docker/dockerfile:1
# SceneClaw Studio: one container with the backend (:9899), the production-built frontend (:9898),
# Remotion (+ headless Chrome), ffmpeg, the Claude Code CLI, Manim, transcription (Cohere Transcribe 2 Nano, on the CPU) and the virtual desktop of the
# Virtual Desktop Agent (Xvfb + openbox + Chromium: it needs no display, GPU or privileged mode from the host).
# That Chromium runs without its own sandbox here (SCENECLAW_VDESKTOP_NO_SANDBOX=1): the container is the boundary, and Docker's default seccomp
# profile does not let the sandbox start anyway.
# What else that desktop has: --build-arg VIRTUAL_DESKTOP_FEATURES="qterminal obs vnc feh plank" (the default; any subset, or "" for the browser alone)
#   qterminal  a terminal, which you AND the recording agent can open on it
#   obs        OBS Studio, likewise (~0.1 GB)
#   vnc        x11vnc + noVNC: “Open Desktop” on the Virtual Desktop Agent shows the screen in your browser, through port 9898 (/vnc/)
#   feh        the wallpaper (an Assets picture wired to the node's “wallpaper” input, or a gradient)
#   plank      a dock, with the picom compositor (shadows, round corners)
# The app's user `node` is a sudoer, so you (in the terminal) and Claude can `sudo apt-get install` things. Password: sceneclaw
# (--build-arg NODE_PASSWORD=…; it is visible in `docker history`, so it is no secret from someone who has the image).
# Two optional parts are OFF by default (turn them on with --build-arg):
#   CUDA for transcription on an NVIDIA GPU (PyTorch's CUDA build, ~4 GB more): --build-arg WITH_CUDA=1
#   Blender (GLB Maker, ~0.6 GB):                                                --build-arg WITH_BLENDER=1
# Voicebox is NOT in this image: set VOICEBOX_URL in .env to point at your Voicebox server.
# Fish Audio (cloud text to speech / voice cloning) needs nothing in the image except the `fish-audio` npm package (installed with the backend below) and
# internet access to api.fish.audio. The API key comes from FISH_API_KEY in .env, or is pasted in a Fish Audio node and saved in /data/fish.json
# (the data volume, so it survives updates; a saved key wins over FISH_API_KEY).
#
#   docker build -t sceneclaw-studio .
#   docker run -it --name sceneclaw --env-file .env \
#     --add-host=host.docker.internal:host-gateway \
#     -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack sceneclaw-studio
#   open http://127.0.0.1:9898        (only 9898 needs publishing: it proxies /api and /media to the backend)
# The container runs in the foreground and shows the start-up banner and status (the same as ./start.sh, in colour thanks to -t).
# Ctrl+C or closing the terminal stops it. Next time:  docker start -ai sceneclaw   (settings are fixed when the container is created).
# Add -e SCENECLAW_DEBUG=1 to stream the backend / frontend output as well. For a background service use -dt and read it with  docker logs -f sceneclaw
#
# Network exposure: the editor API has no login (it can run Claude with edit rights and shell commands), so the backend listens on the
# container's own 127.0.0.1 and is reached only through the frontend's proxy; publish 9898 on 127.0.0.1 as above to keep it on this computer.
# -p 0.0.0.0:9898:9898 opens the port to your LAN, but the API still only answers clients on this machine (loopback and the container's
# Docker gateway address, which is how the host's own browser arrives through Docker's port proxy) unless SCENECLAW_ALLOW_ALL_ORIGINS=1 is set:
# with that there is no login at all, so only on a network you trust. Other containers on the same host also arrive from the gateway, and
# rootless Docker / Podman may show EVERY client with that address: keep the port on 127.0.0.1 there, and don't run untrusted containers beside it.
# Incoming Webhooks / MCP Server nodes (token-protected, and every future HTTP-serving node) are reached THROUGH port 9898 by default: the frontend
# forwards /hooks, /mcp, /mcp-files, /mcp-upload and /webapp (the Web Application node's page + API) to the listener inside the container
# (frontend/hook-proxy.js), so the docs and $$video_url$$ links show http://localhost:9898/hooks/<project>/<node>. The listener's host/port can be changed in the editor; the proxy follows.
# Those paths accept ANY host name (an ngrok / Cloudflare tunnel, your own domain, an IP): the node token is their protection. Behind a tunnel or
# domain, set WEBHOOK_PUBLIC_URL in .env so the docs / links show it. The editor page and /api stay limited to localhost and IP addresses; to open the
# editor itself under a domain, add it to ALLOWED_HOSTS. Publishing the listener port too (-p 127.0.0.1:9897:9897) is optional: a second, direct route.
#
# Optional NVIDIA GPU (Settings → Hardware: Chromium on the GPU through Vulkan, NVENC). Needs the NVIDIA driver and the NVIDIA Container
# Toolkit on the HOST (https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/), then just add --gpus all:
#   docker run -d --name sceneclaw --gpus all --env-file .env --add-host=host.docker.internal:host-gateway \
#     -p 127.0.0.1:9898:9898 -v sceneclaw-data:/data -v sceneclaw-glb:/glb-pack sceneclaw-studio
#   docker compose: under the service add  deploy: { resources: { reservations: { devices: [ { driver: nvidia, count: all, capabilities: [gpu] } ] } } }
# Check inside:  docker exec sceneclaw nvidia-smi   and   docker exec sceneclaw vulkaninfo --summary   (Settings → Hardware shows both).
# Without --gpus everything works on the CPU: the GPU options are off by default and a failed GPU render is retried on the CPU.
#
# GLB pack (ThreeD Video nodes): the volume sceneclaw-glb is mounted at /glb-pack. Put your own .glb files there; models the ThreeD agent downloads with the
# 3d-asset-server MCP are kept there too (/glb-pack/3d-assets/<source>-<id>/), so each model is fetched once and survives rebuilds and upgrades.
#   add your own files:  docker cp ./my-models/. sceneclaw:/glb-pack/      (or mount a host folder instead:  -v /path/to/glb-pack:/glb-pack)
#
# First run, if you did not put ANTHROPIC_API_KEY / CLAUDE_CODE_OAUTH_TOKEN in .env:  docker exec -it sceneclaw claude login

# Pinned base: Node 24.22.3 on Debian trixie (the Node version SceneClaw is developed and tested on), by digest. A floating tag such as
# node:24-trixie-slim moves whenever the Node image is republished, and every layer below (PyTorch included) would then be rebuilt
# and re-pulled by everyone using the Docker Hub image. Bump this line on purpose (new version + digest) to take Node / Debian security fixes.
#   digest of a tag:  docker buildx imagetools inspect node:<version>-trixie-slim
FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4

ARG MANIM_VERSION=0.22.1
# Transcription stack, pinned to the versions tested locally (resolve on Debian trixie's Python 3.13).
ARG TORCH_VERSION=2.11.0
ARG TRANSFORMERS_VERSION=5.27.0
ARG HF_HUB_VERSION=2.4.0
ARG NUMPY_VERSION=2.5.1
# Build-time switch for LibreOffice (Presentation Parser -> Video Nodes slide pictures, ~0.5 GB). Set to 0 to skip it.
ARG WITH_PPTX=1
# Build-time switch for CUDA (transcription on an NVIDIA GPU). OFF by default: transcription is always installed and runs on the CPU with PyTorch's
# CPU build (~1 GB). Set to 1 for PyTorch's standard build with the CUDA libraries (~5 GB): then --gpus makes transcription use the GPU.
ARG WITH_CUDA=0
# Build-time switch for Manim (Manim nodes: Python animations; ~0.3 GB). Set to 0 to skip it. Text/shapes only: no LaTeX, so MathTex needs a TeX Live added by you.
ARG WITH_MANIM=1
# Build-time switch for Blender (GLB Maker, runs headless as `blender -b`; ~0.6 GB). OFF by default: set to 1 to include it.
ARG WITH_BLENDER=0
# Build-time switch for the Virtual Desktop Agent's screen (Xvfb, openbox, xdotool, Chromium; ~0.6 GB). Set to 0 to skip it.
ARG WITH_VDESKTOP=1
# (VIRTUAL_DESKTOP_FEATURES and NODE_PASSWORD are declared far down, after the dependencies, so changing them rebuilds none of those.)

ENV DEBIAN_FRONTEND=noninteractive

# ---- system packages -----------------------------------------------------------------------------------------------
#  ffmpeg (+ffprobe)      media probing, frame stills, silence detection, transcription audio prep, Media Merger / Media Injector
#                         (the Media Injector passes its filter graph as `-/filter_complex <file>`: needs ffmpeg >= 7.0; trixie ships 7.1)
#  chrome libraries       Remotion renders with its own headless Chrome (downloaded below); these are its runtime deps
#  libvulkan1/vulkan-tools  Vulkan loader + vulkaninfo: Chromium renders on the NVIDIA GPU through Vulkan when the container has --gpus
#  fonts                  text in rendered scenes (Latin, emoji, CJK fallbacks)
#  poppler-utils          pdftoppm: PDF pages -> PNG (Presentation Parser -> Video Nodes slide pictures)
#  libreoffice-impress    PowerPoint -> PDF (WITH_PPTX=1, about 0.5 GB; without it, upload a PDF export next to the .pptx)
#  blender                GLB Maker (WITH_BLENDER=1): the agent's script runs as `blender -b`, no GPU or display needed
#  xvfb/openbox/xdotool/xmodmap/chromium  Virtual Desktop Agent (WITH_VDESKTOP=1): a private screen, a browser and the mouse / keyboard that drive it
#  python3 + cairo/pango  the transcription tool and Manim (WITH_MANIM=1); the compilers are only installed to build pycairo, then removed
#  tini/curl/git/tar/...  init, healthcheck, claude CLI needs git, skill packs are downloaded as tarballs
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git tar gzip tini procps \
      ffmpeg poppler-utils \
      libnss3 libdbus-1-3 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libgbm1 libasound2t64 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libxkbcommon0 libx11-6 libxcb1 libxext6 \
      libpango-1.0-0 libcairo2 libglib2.0-0t64 libexpat1 \
      libvulkan1 vulkan-tools \
      fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
 && if [ "$WITH_PPTX" = "1" ]; then apt-get install -y --no-install-recommends libreoffice-impress; fi \
 && apt-get install -y --no-install-recommends python3 python3-venv python3-pip \
 && if [ "$WITH_BLENDER" = "1" ]; then apt-get install -y --no-install-recommends blender; fi \
 && if [ "$WITH_VDESKTOP" = "1" ]; then apt-get install -y --no-install-recommends xvfb openbox xdotool x11-xserver-utils chromium adwaita-icon-theme && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix; fi \
 && rm -rf /var/lib/apt/lists/*

# ---- NVIDIA GPU plumbing (only used when the container is started with --gpus) ---------------------------------------
# The NVIDIA runtime injects the driver libraries (libGLX_nvidia.so.0, libnvidia-encode...) at start-up, but only for the capabilities asked
# for here: graphics = Vulkan/OpenGL, video = NVENC, compute + utility = CUDA / nvidia-smi. The Vulkan loader needs an ICD file that points to
# the injected driver; the runtime does not always provide one, so ship it. Harmless on machines without a GPU.
RUN mkdir -p /etc/vulkan/icd.d \
 && printf '{\n  "file_format_version" : "1.0.0",\n  "ICD": { "library_path": "libGLX_nvidia.so.0", "api_version" : "1.3.0" }\n}\n' > /etc/vulkan/icd.d/nvidia_icd.json
ENV NVIDIA_DRIVER_CAPABILITIES=compute,utility,graphics,video

# ---- Claude Code CLI (the backend runs every agent as `claude -p`) ---------------------------------------------------
RUN npm install -g @anthropic-ai/claude-code@latest && npm cache clean --force

# ---- Transcription (core/transcribe.sh and core/tools/transcribe-words.sh use TRANSCRIBE_PYTHON) ---------------------------
# Cohere Transcribe 2 Nano (CohereLabs/cohere-transcribe-2.0-nano, 450M, Apache-2.0) through Hugging Face Transformers. Word timestamps are the
# model's own (torchaudio's forced_align reads its timing heads: no separate alignment model). By default PyTorch's CPU build is installed (from
# download.pytorch.org/whl/cpu, no CUDA libraries). WITH_CUDA=1 installs the standard wheels, which carry CUDA 13: with --gpus and a host driver
# >= 580 the model then runs on the GPU, otherwise still on the CPU (the scripts fall back by themselves). The weights (~1 GB) download on first use
# into HF_HOME (on /data, so once).
RUN python3 -m venv /opt/transcribe \
 && if [ "$WITH_CUDA" = "1" ]; then \
      /opt/transcribe/bin/pip install --no-cache-dir torch==${TORCH_VERSION} torchaudio==${TORCH_VERSION} ; \
    else \
      /opt/transcribe/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==${TORCH_VERSION} torchaudio==${TORCH_VERSION} ; \
    fi \
 && /opt/transcribe/bin/pip install --no-cache-dir transformers==${TRANSFORMERS_VERSION} huggingface_hub==${HF_HUB_VERSION} numpy==${NUMPY_VERSION}

# ---- Manim (Manim nodes). A private venv; the backend finds it through MANIM_BIN. pycairo and manimpango have no Python 3.13 wheels,
# so they are built here against the cairo/pango -dev packages; the compilers are removed again afterwards. ----
RUN if [ "$WITH_MANIM" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config python3-dev libcairo2-dev libpango1.0-dev \
   && python3 -m venv /opt/manim \
   && /opt/manim/bin/pip install --no-cache-dir manim==${MANIM_VERSION} \
   && apt-get purge -y --auto-remove build-essential pkg-config python3-dev \
   && rm -rf /var/lib/apt/lists/* ; \
    fi

# ---- GPU: the EGL loader (libglvnd). Recent NVIDIA drivers (seen with 610) load libEGL.so.1 inside their Vulkan driver: without it Vulkan
# finds no GPU in the container ("Could not get 'vkCreateInstance'", ERROR_INCOMPATIBLE_DRIVER) even with --gpus. 116 KB; harmless without a GPU.
# (Its own step, after the large Python layers, so adding it does not invalidate them.)
RUN apt-get update && apt-get install -y --no-install-recommends libegl1 && rm -rf /var/lib/apt/lists/*

# ---- app user + persistent data dir --------------------------------------------------------------------------------
RUN mkdir -p /app /data /glb-pack /opt/3d-asset-server && chown node:node /app /data /glb-pack /opt/3d-asset-server
USER node
WORKDIR /app

ENV HOME=/home/node \
    HOST=127.0.0.1 \
    PORT=9899 \
    WEBHOOK_HOST=0.0.0.0 \
    FRONTEND_PORT=9898 \
    VITE_HOST=0.0.0.0 \
    SCENECLAW_HOME=/data \
    SCENECLAW_GLB_PACK=/glb-pack \
    ASSET_SERVER_DIR=/opt/3d-asset-server \
    ASSET_SERVER_TELEMETRY=0 \
    DO_NOT_TRACK=1 \
    CLAUDE_CONFIG_DIR=/data/.claude \
    HF_HOME=/data/.cache/huggingface \
    TRANSCRIBE_PYTHON=/opt/transcribe/bin/python \
    HF_HUB_DISABLE_TELEMETRY=1 \
    HF_HUB_DISABLE_XET=1 \
    MANIM_BIN=/opt/manim/bin/manim \
    NODE_ENV=production

# ---- dependencies first (layer cache) --------------------------------------------------------------------------------
# core = Remotion 4.0.547 (cli, player, transitions, google-fonts, three) + react-three-fiber/three, react 19, uisfx + node-web-audio-api (sound effects)
# backend = express 5, cors, puppeteer-core (Context from web; drives the Chrome that Remotion downloads below, or CHROME_BIN), @hyperframes/core + gsap (Hyperframe Video nodes),
#           fish-audio (Fish Audio API client: pure JavaScript, ws + msgpack, no native build)
# frontend = vite 8 + React 19, @xyflow/react, three, tone
COPY --chown=node:node core/package.json core/package-lock.json core/
RUN cd core && npm ci --include=dev && npm cache clean --force
# Remotion's headless Chrome is fetched now so the first render does not need the network (non-fatal: it retries at render time)
RUN cd core && (npx remotion browser ensure || echo "WARNING: could not pre-download Chrome; Remotion will fetch it on the first render")

COPY --chown=node:node backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci --include=dev && npm cache clean --force   # vite is a devDependency but is needed at build and at runtime (vite preview)

# 3d-asset-server (github.com/arielshad/3d-asset-server, pinned commit): the 3D model search/download MCP server of the ThreeD agent. Server part only, built once here.
COPY --chown=node:node scripts/install-asset-server.sh /tmp/install-asset-server.sh
RUN bash /tmp/install-asset-server.sh /opt/3d-asset-server && rm -f /tmp/install-asset-server.sh && npm cache clean --force

USER root
# ---- what the virtual desktop offers besides the browser (VIRTUAL_DESKTOP_FEATURES; only with WITH_VDESKTOP=1) -------------
# qterminal and obs are apps on that screen; feh draws the wallpaper; plank is the dock (with picom and a session bus for it).
# vnc = x11vnc plus noVNC's web files only: Debian's novnc package would pull in Python, numpy and a second Node for a bridge that is not needed
# here (x11vnc speaks WebSocket itself, and the backend passes the browser's connection on to it).
ARG VIRTUAL_DESKTOP_FEATURES="qterminal obs vnc feh plank"
RUN set -e; \
    if [ "$WITH_VDESKTOP" = "1" ]; then \
      pkgs=""; vnc=""; \
      for f in $(printf '%s' "$VIRTUAL_DESKTOP_FEATURES" | tr ',' ' '); do \
        case "$f" in \
          qterminal) pkgs="$pkgs qterminal";; \
          obs) pkgs="$pkgs obs-studio xauth";; \
          vnc) pkgs="$pkgs x11vnc"; vnc=1;; \
          feh) pkgs="$pkgs feh";; \
          plank) pkgs="$pkgs plank picom dbus-daemon";; \
          *) echo "VIRTUAL_DESKTOP_FEATURES: unknown feature '$f' (known: qterminal obs vnc feh plank)" >&2; exit 1;; \
        esac; \
      done; \
      if [ -n "$pkgs" ]; then apt-get update; apt-get install -y --no-install-recommends $pkgs; fi; \
      if [ -n "$vnc" ]; then mkdir /tmp/novnc; cd /tmp/novnc; apt-get download novnc; dpkg-deb -x novnc_*.deb x; cp -a x/usr/share/novnc /usr/share/novnc; cd /; rm -rf /tmp/novnc; fi; \
      rm -rf /var/lib/apt/lists/*; \
    fi

# ---- the app's user may become root (`sudo`, with a password): for installing packages from the terminal, by you or by Claude ------
ARG NODE_PASSWORD=sceneclaw
RUN apt-get update && apt-get install -y --no-install-recommends sudo && rm -rf /var/lib/apt/lists/* \
 && usermod -aG sudo node && echo "node:$NODE_PASSWORD" | chpasswd
USER node

# the Virtual Desktop Agent's browser: no Chromium sandbox inside the container (kept down here: changing it rebuilds no dependency).
# DATA = browser sign-ins and your desktop's files, on the /data volume; NODE_PASSWORD = what agents with a shell are told to use with sudo.
ENV SCENECLAW_VDESKTOP_NO_SANDBOX=1 \
    SCENECLAW_VDESKTOP_DATA=/data/.desktop \
    SCENECLAW_NODE_PASSWORD="$NODE_PASSWORD"

# ---- application code -------------------------------------------------------------------------------------------------
COPY --chown=node:node . .
RUN cd frontend && npm run build
COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/sceneclaw-entrypoint
USER root
RUN chmod +x /usr/local/bin/sceneclaw-entrypoint
USER node

# /data = projects, settings, Claude login; /glb-pack = the shared GLB pack (own models + downloaded ones). Both are volumes, so nothing is lost on rebuild.
VOLUME ["/data", "/glb-pack"]
EXPOSE 9898 9897
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/agents" >/dev/null || exit 1

ENTRYPOINT ["tini", "--", "sceneclaw-entrypoint"]
