# syntax=docker/dockerfile:1
# SceneFlow Studio: one container with the backend (:9899), the production-built frontend (:9898),
# Remotion (+ headless Chrome), ffmpeg, the Claude Code CLI and CPU transcription (parakeet).
# Voicebox is NOT in this image: set VOICEBOX_URL in .env to point at your Voicebox server.
#
#   docker build -t sceneflow-studio .
#   docker run -d --name sceneflow --env-file .env \
#     --add-host=host.docker.internal:host-gateway \
#     -p 127.0.0.1:9898:9898 -v sceneflow-data:/data sceneflow-studio
#   open http://127.0.0.1:9898        (only 9898 needs publishing: it proxies /api and /media to the backend)
#
# Optional NVIDIA GPU (Settings → Hardware: Chromium on the GPU through Vulkan, NVENC). Needs the NVIDIA driver and the NVIDIA Container
# Toolkit on the HOST (https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/), then just add --gpus all:
#   docker run -d --name sceneflow --gpus all --env-file .env --add-host=host.docker.internal:host-gateway \
#     -p 127.0.0.1:9898:9898 -v sceneflow-data:/data sceneflow-studio
#   docker compose: under the service add  deploy: { resources: { reservations: { devices: [ { driver: nvidia, count: all, capabilities: [gpu] } ] } } }
# Check inside:  docker exec sceneflow nvidia-smi   and   docker exec sceneflow vulkaninfo --summary   (Settings → Hardware shows both).
# Without --gpus everything works on the CPU: the GPU options are off by default and a failed GPU render is retried on the CPU.
#
# First run, if you did not put ANTHROPIC_API_KEY / CLAUDE_CODE_OAUTH_TOKEN in .env:  docker exec -it sceneflow claude login

FROM node:22-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.327
# Build-time switch for LibreOffice (PowerPoint -> nodes slide pictures, ~0.5 GB). Set to 0 to skip it.
ARG WITH_PPTX=1
# Build-time switch for the CPU transcription tool (onnx-asr + onnxruntime, ~0.5 GB). Set to 0 to skip it.
ARG WITH_TRANSCRIPTION=1

ENV DEBIAN_FRONTEND=noninteractive

# ---- system packages -----------------------------------------------------------------------------------------------
#  ffmpeg (+ffprobe)      media probing, frame stills, silence detection, transcription audio prep
#  chrome libraries       Remotion renders with its own headless Chrome (downloaded below); these are its runtime deps
#  libvulkan1/vulkan-tools  Vulkan loader + vulkaninfo: Chromium renders on the NVIDIA GPU through Vulkan when the container has --gpus
#  fonts                  text in rendered scenes (Latin, emoji, CJK fallbacks)
#  poppler-utils          pdftoppm: PDF pages -> PNG (PowerPoint -> nodes slide pictures)
#  libreoffice-impress    PowerPoint -> PDF (WITH_PPTX=1, about 0.5 GB; without it, upload a PDF export next to the .pptx)
#  tini/curl/git/tar/...  init, healthcheck, claude CLI needs git, skill packs are downloaded as tarballs
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git tar gzip tini procps \
      ffmpeg poppler-utils \
      libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgbm1 libasound2 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libxkbcommon0 libx11-6 libxcb1 libxext6 \
      libpango-1.0-0 libcairo2 libglib2.0-0 libexpat1 \
      libvulkan1 vulkan-tools \
      fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
 && if [ "$WITH_PPTX" = "1" ]; then apt-get install -y --no-install-recommends libreoffice-impress; fi \
 && if [ "$WITH_TRANSCRIPTION" = "1" ]; then apt-get install -y --no-install-recommends python3 python3-venv python3-pip; fi \
 && rm -rf /var/lib/apt/lists/*

# ---- NVIDIA GPU plumbing (only used when the container is started with --gpus) ---------------------------------------
# The NVIDIA runtime injects the driver libraries (libGLX_nvidia.so.0, libnvidia-encode...) at start-up, but only for the capabilities asked
# for here: graphics = Vulkan/OpenGL, video = NVENC, compute + utility = CUDA / nvidia-smi. The Vulkan loader needs an ICD file that points to
# the injected driver; the runtime does not always provide one, so ship it. Harmless on machines without a GPU.
RUN mkdir -p /etc/vulkan/icd.d \
 && printf '{\n  "file_format_version" : "1.0.0",\n  "ICD": { "library_path": "libGLX_nvidia.so.0", "api_version" : "1.3.0" }\n}\n' > /etc/vulkan/icd.d/nvidia_icd.json
ENV NVIDIA_DRIVER_CAPABILITIES=compute,utility,graphics,video

# ---- Claude Code CLI (the backend runs every agent as `claude -p`) ---------------------------------------------------
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force

# ---- CPU transcription (core/parakeet.sh uses PARAKEET_PYTHON) -------------------------------------------------------
RUN if [ "$WITH_TRANSCRIPTION" = "1" ]; then \
      python3 -m venv /opt/parakeet \
   && /opt/parakeet/bin/pip install --no-cache-dir onnx-asr==0.12.0 onnxruntime huggingface_hub numpy ; \
    fi

# ---- app user + persistent data dir --------------------------------------------------------------------------------
RUN mkdir -p /app /data && chown node:node /app /data
USER node
WORKDIR /app

ENV HOME=/home/node \
    HOST=0.0.0.0 \
    PORT=9899 \
    FRONTEND_PORT=9898 \
    VITE_HOST=0.0.0.0 \
    SCENEFLOW_HOME=/data \
    CLAUDE_CONFIG_DIR=/data/.claude \
    HF_HOME=/data/.cache/huggingface \
    PARAKEET_PYTHON=/opt/parakeet/bin/python \
    NODE_ENV=production

# ---- dependencies first (layer cache) --------------------------------------------------------------------------------
# core = Remotion (cli, player, transitions, google-fonts), react, uisfx + node-web-audio-api (sound effects)
COPY --chown=node:node core/package.json core/package-lock.json core/
RUN cd core && npm ci --include=dev && npm cache clean --force
# Remotion's headless Chrome is fetched now so the first render does not need the network (non-fatal: it retries at render time)
RUN cd core && (npx remotion browser ensure || echo "WARNING: could not pre-download Chrome; Remotion will fetch it on the first render")

COPY --chown=node:node backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci --include=dev && npm cache clean --force   # vite is a devDependency but is needed at build and at runtime (vite preview)

# ---- application code -------------------------------------------------------------------------------------------------
COPY --chown=node:node . .
RUN cd frontend && npm run build
COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/sceneflow-entrypoint
USER root
RUN chmod +x /usr/local/bin/sceneflow-entrypoint
USER node

VOLUME ["/data"]
EXPOSE 9898 9899
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/agents" >/dev/null || exit 1

ENTRYPOINT ["tini", "--", "sceneflow-entrypoint"]
