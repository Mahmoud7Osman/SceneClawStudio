# Contributing to SceneClaw Studio

Thank you for wanting to help. SceneClaw Studio is a small, focused project, and the best contributions are the ones that make it better at what it already does. This page explains where help is most valuable, how to send it, and what we expect, especially from contributions written with the help of AI agents.

## Where help matters most

### 1. Making SceneClaw fully local

SceneClaw Studio's promise is that your files stay yours. Today the agents run through Claude Code, which means a hosted model. The most important long-term goal is that **the whole app can run on your own machine, with no cloud service required**. Contributions in this direction are the highest priority:

- **Support for open-weights models** (Qwen, Llama, DeepSeek, Mistral, Gemma and others), run locally with tools such as Ollama, llama.cpp, vLLM or LM Studio.
- **Support for other model providers** through a clean provider layer, so agents are not tied to one vendor. A provider should be a small, self-contained addition (see the extension points in the [README](README.md)), not a rewrite of the agent runner.
- **Local replacements for remote services**: speech, transcription (already local with Cohere Transcribe 2 Nano), image and 3D asset sources, research.
- **Honest handling of weaker models**: smaller models make more mistakes. Better prompts, stricter output checks, automatic repair rounds and clear error messages are all welcome.

If your change adds a provider or a local model, say which models you tried, on what hardware, and how the results compared. "It runs" is not enough: show it building a real scene.

### 2. Making it faster and more efficient

Rendering, previews, agent runs and startup should all get cheaper over time. Good contributions here:

- Fewer tokens per agent run (leaner context, better caching, no repeated work).
- Faster previews and renders, lower memory use, smarter parallelism.
- A smaller, faster-building Docker image.
- Removing work that does not need to happen.

Please **measure**. Include before and after numbers (time, tokens, memory, image size) and say how you measured them. A speed-up that is not measured is a guess.

### 3. Everything else

Bug fixes, clearer docs, better error messages, accessibility and polish are always welcome. For a new feature or node, please open an issue first (see below).

## AI-written contributions are welcome, with conditions

Many of us use AI agents to write code, and so will you. That is fine. What matters is the result and the person standing behind it. If an agent wrote part or all of your change, you must be able to say yes to all of these:

- **You ran it for real.** You tested the change with real scenarios in the running app: a real project, real media, a real render where it applies. Type checks and "it compiles" are not testing. Describe what you ran in the pull request.
- **You understand it.** You can explain what every part of the change does and why it is there. If a reviewer asks about a line, "the AI wrote it" is not an answer.
- **It is secure.** SceneClaw can run Claude with file-edit rights, run shell commands and accept webhooks. Think about untrusted input, paths that escape the data folder, command injection, secrets in logs, and anything that opens a port or loosens a check. Anything that touches the security model needs an explicit explanation.
- **It is small and fits the code.** It follows the existing patterns and uses the extension points instead of special cases. It does not add dependencies without a good reason.
- **You read the diff.** Agents leave behind dead code, unrelated edits, invented APIs and over-engineered abstractions. Remove them before you send it.

We will close, without a detailed review, contributions that look unreviewed: huge diffs, generic descriptions, untested claims, or code the author cannot explain.

### Please do not

- **Spam.** No mass pull requests, no drive-by "improvements" across many files, no automated issue or PR floods.
- **Add spaghetti features.** Every feature adds code that must be maintained and explained. A feature that only one person needs, that overlaps an existing node, or that adds many special cases will be declined, however well it works. Prefer improving what exists, and prefer small pieces that compose.
- **Mix unrelated changes.** One pull request, one purpose.
- **Reformat code you did not change.**

## How to contribute

1. **Open an issue first** for anything larger than a small fix: describe the problem, not just your solution, and wait for a reply before you build it. This saves everyone's time.
2. **Fork and branch** from `main`.
3. **Run the app** and test your change (see below).
4. **Open a pull request** that explains:
   - what problem it solves and why this is the right fix,
   - what you tested and how (scenarios, models, hardware, numbers for performance work),
   - whether an AI agent wrote part of it, and that you reviewed it,
   - anything risky or not tested.

## Setting up

Run it from source as described in [docs/setup.md](docs/setup.md), or build the Docker image yourself. There is no automated test suite yet, so manual testing in the running app matters a lot. If you add a test or a script that makes testing easier, that is a welcome contribution too.

Where to put code (more in [docs/setup.md](docs/setup.md#for-developers), "Extend SceneClaw"): agents in `backend/agents/`, ToolBox definitions in `backend/toolbox/`, run kinds in `backend/src/lib/executors/`, routes in `backend/src/routes/`, node types and inspector sections in `frontend/src/lib/registry.js`.

## Reporting a security problem

Please do not open a public issue for a vulnerability. Contact the maintainer privately through their [GitHub profile](https://github.com/Mahmoud7Osman) and give enough detail to reproduce it.

## License

By contributing, you agree that your contribution is released under the project's [MIT License](LICENSE).
