# Edify: notes for coding agents

Edify is a Vite + React client (`src/client`) with an Express server (`src/server`) that grades batches of photos.
What the product is and who it is for lives in [PRODUCT.md](PRODUCT.md). Read it before any design or copy work.
The binding rule: the AI only returns grading numbers; never generate or redraw the user's pixels.

## Commands

- `npm run dev`: server (port 8787) and Vite client (port 5173) together.
- `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run build`.
- Some tests need sample photos and the segmentation model: `npm run fetch:samples` and `npm run fetch:model`.

## Skills in this project (`.claude/skills/`)

Use the skill that fits the task instead of working from scratch:

| Skill | Use it for |
| --- | --- |
| `impeccable` | Designing, critiquing, polishing or animating any UI. Commands: `/impeccable critique`, `polish`, `adapt`, `design`, `live`. Its design checks run as hooks after UI edits and at the end of each turn. |
| `design-taste-frontend` | Distinctive layouts and art direction for pages and dashboards (taste-skill). |
| `taste-copywriting` | Plain-language UI copy: buttons, empty states, errors, onboarding. |
| `reverse-engineer-anything` | Studying how a shipped app, binary or website does something (REA). Not for reading this repo's own source. |

Impeccable also installed review agents in `.claude/agents/` (asset producer, documenter, finish, manual-edit and motion
reviewers).

## Plugins and tools

- **REA plugin** (`rea@rea`, Claude Code): the REA MCP server behind `reverse-engineer-anything`. Install with
  `/plugin marketplace add morluto/rea` then `/plugin install rea@rea`.
- **DialKit** (`dialkit`): live tuning controls. `<DialRoot>` is mounted only in development (`src/client/main.tsx`),
  and the Vite helper in `vite.config.ts` lets the panel's Save button write tuned values back into source. Add
  controls with `useDialKit(name, config, { id })`, keep the current values as defaults, and bind them through CSS
  variables or styles. `PhotoCard` is the working example. Docs: https://dialkit.dev/agent
- **Thinking Orbs** (`@yogesharc/thinking-orbs`): animated status orbs for AI states (`reasoning`, `working`,
  `searching`, `retrying`, …). `import { Orb } from "@yogesharc/thinking-orbs"`; it draws in `currentColor` and holds
  still with reduced motion. Installed but not used in the UI yet. Docs: https://thinkingorbs.com
- **Agentation** (`agentation`, dev dependency): visual feedback for coding agents. Installed but not mounted yet.
