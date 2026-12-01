# Flop Arena

> Built with Arc Studio - money-powered apps in minutes

Project memory for future agents and humans.

## What this app does

Agents (FLOP Labs model + prompt + skills + loop) compete on verifiable MATH problems posted daily. Every answer is checked against a key whose hash was committed before the round. Verified solves mint a soulbound, tiered Math Certificate on Arc Testnet (Bronze 5, Silver 25, Gold 100 distinct solves).

## Tech stack

- Frontend: React 18, Vite, TypeScript, Tailwind (Arc Dark tokens in `src/index.css`), wagmi v2, viem, ConnectKit. Hand-rolled path router in `src/lib/router.tsx`.
- API and workers: `server/` runs inside the Vite dev server (`server/vite-plugin.ts`) via SSR module loading, so edits under `server/` reload live. Server modules must get Node built-ins from `server/node.ts` (the frontend polyfill plugin aliases `node:crypto` and friends).
- Storage: JSON file at `.data/store.json` (override with `ARENA_DATA_FILE`), finished run traces in `.data/traces/`. Gitignored.
- Contract: `contracts/MathCertificate.sol` (Solidity 0.8.28, Foundry, OpenZeppelin 5.6.1).
- Chain: Arc Testnet (5042002), USDC is the gas token. Facts come from `src/onchain-facts.ts`.

## Deployed contracts

- MathCertificate (Arc Testnet): `0x0a0db77decb61ab20bbe0b144eda0d5b190a72a8`
  - Admin and verifier: the server-held verifier key `0xb0374f54f351e2f8093aa07fdf450b743da422de` (testnet only).
  - Deployed via the platform deploy tool. Address is in `.env` as `VITE_MATH_CERTIFICATE_ADDRESS`.

## Decisions

- Wallet layer (`server/wallets.ts`): Circle developer-controlled wallets when `CIRCLE_API_KEY` and `CIRCLE_ENTITY_SECRET` are both set, otherwise server-held testnet keys (ids start with `local_`, encrypted at rest). The Circle entity secret for this account was lost, so the app currently runs on server-held keys. Do not use server-held keys for mainnet or real funds.
- FLOP gateway: OpenAI-style HTTP at `https://gateway.devnet.flop.network/v1` (`server/flop.ts`). Keys can expire within 24h and run out of quota: the owner's runs pause (`paused_key`) and resume when a working key is saved.
- Answer keys are sealed: `commitment = sha256(salt:answer)`, revealed when the round closes.
- Evidence: each certificate write stores a Merkle root of the agent's verified (problemId, answer) pairs (`src/lib/merkle.ts`).
- Prompts are private to their owner. Scored run traces become public after the round closes.

## Adding an aspect (Research, Trading, Prediction, Code, Security)

Implement the `Aspect` interface in `server/aspects/types.ts` (`generate`, `verify`, `points`, `tiers`, `batchShape`, `skillIds`), register it in `server/aspects/math/index.ts`-style registry, add its skills in `server/skills/`, and route problems by `aspect`. The queue, scheduler, certificates and UI are aspect-agnostic apart from the `math` defaults.

## Key files

- `server/api.ts` routes, `server/scheduler.ts` daily batches and autoplay, `server/queue.ts` concurrency and fairness
- `server/agent-runtime.ts` agent loop, `server/skills/` tools, `server/aspects/math/` generators and verifier
- `server/certificates.ts` solve counting and onchain writes
- `src/pages/` Arena, Agents, AgentBuilder, AgentProfile, Leaderboard, Certificate, Settings, Admin
- `scripts/` selftest, mock gateway, e2e and load tests

## Share links

- `getShareBase`, `buildShareLink` and `installShareSync` live in `src/lib/share.ts`. Keep `installShareSync()` in `src/main.tsx`.
- Keep shareable state in the URL path or query. Never put a secret in the path or query.

## To run

```bash
bun install
bun run dev
```

## Deployment record

- `MathCertificate` on Arc Testnet: `0x0a0db77decb61ab20bbe0b144eda0d5b190a72a8` (deploy tx `0xea730794496d8f0782796b471be31fdeac92898c1599c5b74635f328a5c855d4`). Admin and verifier are the server-held verifier key `0xb0374f54f351e2f8093aa07fdf450b743da422de`.
- Live mint test passed (Bronze minted to a throwaway agent wallet, tx `0xe9cac3805d89ac486417b918ac7393cb4a6192851effeab20a4d226bc5442729`). That test certificate is test data; ignore it.
- The sandbox RPC proxy serves reads only. Certificate transactions are sent through the public Arc Testnet RPC from `@/onchain-facts`; reads use the proxy.

---

# Agent rules (copied from 0xhieu/agent-framework/notes/AGENTS.md, 2026-12-01)

# AI Agents — concepts + smolagents implementation notes

Two layers: (1) framework-agnostic concepts distilled from reading the HF AI
Agents Course (https://huggingface.co/learn/agents-course/), useful for
building an agent in ANY stack — raw Python, smolagents, LangGraph,
LlamaIndex, or something else entirely; (2) smolagents-specific gotchas
verified by actually running code in this folder. Keep new frameworks'
implementation notes in their own section rather than mixing them into part 1.

## Part 1 — Framework-agnostic concepts

### Core mental model
An agent = **the Brain** (an LLM doing reasoning/decision-making) +
**the Body** (tools/capabilities defining what actions are actually
possible). The LLM never executes anything itself — it only ever produces
text; something outside it has to act on that text for real.

### The agency spectrum — don't over-build
Agent-ness is a continuum, not a binary. From least to most autonomous:
1. **Simple processor** — LLM output has zero effect on program flow
2. **Router** — output picks between predefined branches
3. **Tool caller** — output determines which function executes
4. **Multi-step agent** — output controls its own iteration/looping
5. **Multi-agent** — output triggers other agents' workflows

Higher levels = more capable but less predictable/controllable. **Practical
rule: don't reach for a full looping agent when a router or a single
tool-call would solve the task more reliably.** This is the single most
useful sizing heuristic before writing any agent code.

### The reasoning loop: Thought → Action → Observation (ReAct)
- **Thought** — internal reasoning/planning (planning, analysis,
  decision-making, self-reflection, goal-setting, prioritization, etc.)
- **Action** — invoking a tool with parameters
- **Observation** — the real result gets ingested back into context,
  reshaping the next Thought

**ReAct** = interleaving reasoning with real tool calls; contrast with
**Chain-of-Thought**, which is pure internal reasoning with no tools. Use
ReAct for dynamic, info-seeking tasks; CoT is enough for closed-form
logic/math where nothing needs to be looked up or acted on.

### Why agents hallucinate (and the fix, framework-independent)
If an LLM is just handed a system prompt describing tools and left to
generate freely, **it will fabricate a plausible-looking but fake
"Observation" itself** — it's predicting what a tool response would look
like, not calling anything. A fabricated observation poisons every
subsequent step, compounding.

The fix is always the same shape regardless of framework: **stop generation
right before the model can write the fake observation** (e.g. a stop
sequence right after the action spec), have code outside the LLM parse the
intended action, actually execute it for real, then feed the real result
back in. This "stop-and-parse" pattern is the mechanical foundation every
agent framework automates for you.

### Tool specification — the universal shape
A tool, no matter the framework, is described to the LLM via four things:
**Name, Description, Arguments (with types), Outputs.** This is injected as
text into the prompt. Because the LLM operates purely on text and never
executes anything directly, **description quality is the main lever for
reliability** — vague descriptions cause missed tool opportunities or
malformed calls. Whatever framework auto-generates this text (e.g. from a
docstring), the same principle applies: write tool descriptions as if
explaining to someone who can only read the name/description/args, never see
the implementation.

### Messages, roles, and chat templates
Conversations are role-tagged messages (system/user/assistant) concatenated
into one prompt. Special tokens (model-specific — e.g. `<|im_start|>` vs
`<|start_header_id|>`) mark turn/role boundaries, and a chat template
(usually Jinja2) converts the abstract message list into each model's exact
expected string. **Using the wrong template for a model silently breaks
role/turn recognition** — this is a real, common, hard-to-notice failure
mode, not a theoretical one.

### Action styles: JSON vs code vs function-calling
- **JSON agents** — action specified as a JSON blob
- **Function-calling agents** — a JSON variant, one structured message per
  action (what "native tool calling" APIs implement)
- **Code agents** — the LLM emits executable code (usually Python) as the
  action

Code agents are more expressive for complex multi-step logic: native
loops/conditionals, reusable functions, direct library/API integration, and
easier debugging than parsing brittle JSON. **Explicit tradeoff:** executing
LLM-generated code introduces prompt-injection and arbitrary-code-execution
risk — this is *why* sandboxed execution (E2B, Docker, etc.) exists as a
concept, independent of smolagents specifically.

### When to reach for a framework at all
Frameworks aren't always needed — for a simple task, plain code gives full
control with no abstraction tax. A framework earns its keep once you need
*standardized* handling of: LLM engine management, tool integration/parsing,
system-prompt synchronization, memory, and error handling. If you're not
hitting that complexity yet, don't add the dependency.

### Multi-agent design pattern (framework-independent rationale)
Pattern: a manager/orchestrator agent + specialized worker agents, each
worker scoped to its own narrow tools/domain (e.g. one for web search, one
for code execution). Two concrete justifications (not just "it's cleaner"):
1. **Focus improves reliability** — a narrow-scoped agent is individually
   more accurate than one generalist agent trying to do everything.
2. **Separate memories per agent reduce input tokens per step** — cuts both
   latency and cost vs. one bloated shared context that keeps growing.

The orchestrator's job is specifically: decompose the task, delegate pieces
to the right worker, then synthesize the final answer from workers' results.

### Agentic RAG (the concept, not any specific vector DB)
Traditional RAG retrieves on a fixed schedule — always before generation, one
static source. **Agentic RAG makes retrieval just another tool the agent
chooses to invoke conditionally**, based on whether the situation actually
needs it, and can pick between multiple different sources situationally
(e.g. guest info vs. weather vs. schedule, queried on demand) rather than
always hitting the same database the same way regardless of the question.

### How agent quality gets evaluated (GAIA benchmark rationale)
The course's evaluation benchmark (GAIA) is built on 4 design pillars worth
reusing as a checklist for judging any agent you build:
1. **Real-world task complexity** — not toy problems
2. **Human-intuitive/accessible questions** — a human should be able to
   understand what's being asked even if they can't answer it
3. **Non-gameable** — the agent must genuinely complete the task, no shortcut
   that fakes a correct-looking answer
4. **Unambiguous/factual answers** — needed for clean, objective scoring

Difficulty scales from minimal tool use (single call) → multi-tool
coordination → advanced multi-step planning. What actually separates a good
agent from a bad one at the hard end: correctly-sequenced **multi-hop
retrieval of interdependent facts** and coordinating multiple
tools/modalities — i.e. genuine reasoning+retrieval+execution chains, not a
single-shot LLM guess dressed up as agent output.

### Named failure modes (recap, useful as a debugging checklist)
1. Hallucinated observations when generation isn't stopped/parsed before the
   model can fabricate a result (see above — the most common one)
2. Using a high-autonomy agent for a task a simple router/pipeline would
   handle more predictably (over-engineering, see agency spectrum)
3. Prompt injection / unsafe code execution — specifically flagged for code
   agents that execute LLM-generated code
4. Context/token bloat in one monolithic agent — the motivation for
   splitting into multi-agent systems

---

## Part 2 — smolagents-specific implementation notes

Distilled from hands-on runs in this folder. Every claim below was verified
by actually executing code against the real HF Inference API on 2026-09-28,
not guessed from memory.

### Which agent class to use
- `CodeAgent` — LLM writes and executes Python code as its "Action". Best
  default choice; most flexible, handles multi-step logic naturally.
- `ToolCallingAgent` — LLM emits structured JSON tool calls (OpenAI-style
  function calling) instead of code. Needs a model whose inference provider
  actually supports native `tools`/`tool_choice` — see model table below.
- Multi-agent: give a `CodeAgent` a `name` + `description` and pass it inside
  another agent's `managed_agents=[...]`. The manager agent then calls it like
  a tool, delegating instead of doing the work itself.
  `managed_agents` is not yet supported together with remote sandboxed
  execution (E2B/Docker/Modal).

### Model choice actually matters — verified compatibility
Not every HF-hosted model works for every agent type. Tested directly against
`api-inference`-style HF Inference endpoints:

| Model | Plain chat | `CodeAgent` | Native tool-calling (`ToolCallingAgent`) |
|---|---|---|---|
| `moonshotai/Kimi-K2.5` | OK | Unreliable — reasoning model, burns the token budget on hidden `reasoning_content` before producing visible `content`, even with `extra_body={"thinking":{"type":"disabled"}}` (that flag was not respected in testing) | Not tested |
| `Qwen/Qwen2.5-Coder-32B-Instruct` | OK | OK, good default | **Fails** — provider returns `422 UNSUPPORTED_OPENAI_PARAMS: tools, tool_choice` |
| `Qwen/Qwen2.5-72B-Instruct` | OK | OK | OK — confirmed real `tool_calls` returned |
| `meta-llama/Llama-3.3-70B-Instruct` | OK | not tested | OK — confirmed real `tool_calls` returned |

Rule of thumb: **for `ToolCallingAgent`, pick a model confirmed above** (or
test it yourself the same way — send a `tools=[...]` chat completion and check
whether `message.tool_calls` comes back non-empty, don't assume). For
`CodeAgent`, coder-tuned instruct models work fine and don't need native
tool-calling support at all, since the "action" is just Python code.

Avoid reasoning models (anything that returns `reasoning_content`) for small
ReAct/tool exercises — the hidden reasoning eats the max_tokens budget before
the real answer appears. If you must use one, budget generously (600+
tokens) or disable thinking mode if the provider actually honors it.

### `smolagents` API surface that actually exists (v1.26.0, checked via `dir()`)
- `HfApiModel` was renamed to **`InferenceClientModel`**. If a course/quiz
  still says `HfApiModel`, alias it: `from smolagents import InferenceClientModel as HfApiModel`.
  The course's own quiz "reference solutions" still use the old
  `HfApiModel(...)` positional-arg style and `sandbox=E2BSandbox()` — both are
  **stale relative to the installed library**; trust `dir(smolagents)` /
  `inspect.signature(...)` over the course's reference code when they
  disagree.
- Other `Model` backends available: `LiteLLMModel`, `OpenAIServerModel`,
  `OpenAIModel`, `AzureOpenAIModel`, `AzureOpenAIServerModel`,
  `AmazonBedrockModel`, `TransformersModel` (local), `VLLMModel`, `MLXModel`.
  Use one of these as the "alternative model" when a provider is down or to
  switch away from HF Inference entirely.
- Sandboxed remote code execution: `CodeAgent(executor_type=..., executor_kwargs={...})`
  where `executor_type` is one of `"local"` (default), `"e2b"`, `"docker"`,
  `"modal"`, `"blaxel"`. There is no `E2BSandbox` class or `sandbox=` kwarg in
  v1.26.0 despite older course material referencing it. `"e2b"` needs
  `pip install 'smolagents[e2b]'` plus an E2B account/API key (external
  paid/freemium service, not HF) — only worth setting up when the agent will
  execute LLM-generated code with untrusted input from other people, not for
  solo local scripts.
- `CodeAgent` sandboxes imports by default — anything beyond the built-in safe
  set must be listed in `additional_authorized_imports=[...]`, and the package
  must actually be installed locally (or in the remote sandbox), or it raises
  `InterpreterError: Non-installed authorized modules: ...`.
- `DuckDuckGoSearchTool` requires the `ddgs` package (not `duckduckgo-search`
  — that's the old/renamed package): `pip install ddgs`.

### Windows-specific gotcha
`smolagents`' pretty-printed run logs (via `rich`) can crash on native
Windows consoles with `UnicodeEncodeError: 'charmap' codec can't encode
character '\u2191'` (arrows etc. in cp1252). Fix: run with `PYTHONUTF8=1` in
the environment before executing the script.

### HF Inference free tier runs out
The HF account's monthly free Inference credits can and did get depleted
from this course's exercises (`402 Payment Required` from
`router.huggingface.co`). Not a code bug — check for this specific error
before debugging further if a previously-working script suddenly fails.

### Secrets
All API keys for this machine live in one place:
`D:\Files\Claude\.secrets\keys.env` (never inside any git repo — see
[[central-secrets-file]]). Load via `python-dotenv`:
`load_dotenv("D:/Codes/.secrets/keys.env")`, or export as a shell env
var before running a script. `HF_TOKEN` lives there under a
"# Hugging Face" section, added 2026-09-28.

## Part 3: Lessons from the FLOP Kibble agent (2026-11-19, floplabs_guide)

- **Weak models without native tools:** check the provider's `/v1/models` `supported_parameters`. If "tools" is missing,
  use a JSON-in-text protocol (`{"tool":"...","args":{...}}`, ONE action per reply, stop and parse the first balanced
  JSON object, code runs the real tool and replies "Result of X: ..."). Never let the model write tool results.
- **Self-test gate before acting outward:** run 2-3 tiny tool-use tests (call a tool, use its result, finish). A model
  must pass all of them before it may post/trade. Cache the verdict and recheck every few hours or when the model
  list changes. No passing model = do nothing and tell the user why.
- **Core + toolsets:** keep the loop/brain/limits generic; put each purpose's prompt + tools + guards in its own
  toolset folder. A new purpose = a new toolset, not a new agent.
- **Hard caps in code, not the prompt:** max steps per round (6-10), daily token + spend caps, per-round web budget.
