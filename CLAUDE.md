# CLAUDE.md: arc_flop-arena

Project notes: `AGENTS.md` (top half = app, bottom = agent rules) and `docs/PROJECT-GUIDE.md`. State: `HANDOFF.md`.

## Rules

- Brain = FLOP compute only. No other AI provider, not even as backup. FLOP unusable → wait and say why.
- Changing LLM, tool-calling style, tool list, loop limits or pay mode → ask Hiếu first.
  Approvals given for `floplabs_agent` (Kibble) do not carry over.
- A paid FLOP call is never retried silently (a timed-out call is still charged).
- One FLOP wallet = one session at a time: never run Arena and the Kibble agent on the same wallet together.
- Keys: `<code root>\.secrets\keys.env` only.
- FLOP facts: `floplabs_guide/CLAUDE.md` and `floplabs_agent/HANDOFF.md`. Check endpoints live.
