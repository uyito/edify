# Edify

**AI batch photo color grading, powered by the LLM you already use.**

Drop in up to 20 photos, pick a vibe (wedding, rave, event, portrait, retro, black & white… or *let the AI decide*),
and Edify asks your AI — ChatGPT/OpenAI, Claude, Gemini, Kimi, or any OpenAI-compatible model — to look at each
photo and choose the best grade. Fine-tune anything, then download everything as a ZIP at full resolution.

## The one rule: your photos are never redrawn

The AI **never generates or edits pixels**. It only returns grading *numbers* (exposure, white balance, contrast,
split-toning, grain, …). Edify's own deterministic engine applies those numbers to your original pixels, so faces,
bodies and details stay exactly as they were. Background replacement is **off by default**; when you turn it on,
a person mask keeps the person's pixels bit-for-bit and only the background is swapped.

## Features (MVP)

- **Batch grading**: up to 20 photos per batch; start the next batch when you're done.
- **Log in, no keys**: "Connect with OpenRouter" signs you in and gives Edify access to GPT, Claude, Gemini,
  Kimi and more through one account.
- **Any common image format**: JPEG, PNG, WebP, HEIC/HEIF (iPhone), TIFF, AVIF, GIF, BMP and SVG. Camera RAW
  files are not supported yet.
- **Bring your own AI**: OpenAI, Anthropic Claude, Google Gemini, Moonshot Kimi, any OpenAI-compatible endpoint
  (OpenRouter, Ollama, LM Studio…), or **Edify Local** (built-in heuristics, no API key, works offline).
- **AI decides the look**: natural, bright & airy, warm film, cinematic, moody, black & white, retro, vibrant,
  neon night, pastel, matte. The AI explains each choice.
- **Vibes and notes**: tell it the feel you want ("wedding, soft and warm, keep skin natural").
- **Per-photo looks or one consistent look** for the whole set (great for weddings and events).
- **Match a reference photo**: upload a photo whose colours you love and Edify transfers its palette.
- **Fine-tune editor**: before/after slider, every parameter adjustable, presets, "copy look to all".
- **Background change (opt-in)**: blur, solid colour, gradient, your own image, or AI-generated (OpenAI / Gemini).
- **Export**: full-resolution JPEGs in a ZIP, single photos, or the look as a `.cube` LUT (works in Premiere,
  DaVinci Resolve, Final Cut, and it's the bridge to the video phase).

## Connecting your AI

The easiest way is **Connect with OpenRouter**: pick OpenRouter as the provider, click the button, log in on
OpenRouter and approve. No key to paste. You pay OpenRouter for usage and choose any model it offers.

Chat subscriptions (ChatGPT Plus, Claude Pro, Gemini Advanced) can't be used by third-party apps. To use a
provider directly, you need its **API key**:

| Provider | Get a key | Default model |
|---|---|---|
| OpenRouter | log in, or https://openrouter.ai/keys | `google/gemini-2.5-flash` |
| OpenAI (ChatGPT) | https://platform.openai.com/api-keys | `gpt-5-mini` |
| Anthropic (Claude) | https://console.anthropic.com/settings/keys | `claude-opus-5-5` |
| Google Gemini | https://aistudio.google.com/apikey | `gemini-2.5-flash` |
| Moonshot Kimi | https://platform.moonshot.ai/console/api-keys | `kimi-latest` |
| OpenAI-compatible | your provider | your choice |
| Edify Local | none needed | built-in |

Paste the key in **AI provider** settings in the app. It's saved only in your browser and sent only to your own
Edify server to call the provider. Model names change often, so use **Fetch models** to pick from your account's
list. You can also set keys on the server instead (then users don't need to enter one):

```bash
export OPENAI_API_KEY=...      # or OPENROUTER_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, MOONSHOT_API_KEY, OPENAI_COMPATIBLE_API_KEY
```

## Run it

Requires Node 20+.

```bash
npm install
```

```bash
npm run fetch:model   # one-time: downloads the person-segmentation model (~170 MB) used for background changes
```

```bash
npm start             # builds the web app and serves everything on http://localhost:3000
```

Keep the default port when using the OpenRouter login on your own machine: its login page only returns to
`localhost` on port 3000 (or to an `https` address once the app is hosted).

For development with hot reload (web app on http://localhost:3000):

```bash
npm run dev
```

## Tests

```bash
npm test              # unit + API tests (engine, providers with mock servers, segmentation)
```

```bash
npm run fetch:samples # downloads public sample photos into ./samples
```

```bash
npm run test:e2e      # full browser test: upload 25 photos, batch limit, grade, edit, background, HEIC/TIFF, login, export ZIP
```

## Project layout

```
src/shared/          contracts (types.ts, params.ts), presets, local analyzer
src/shared/engine/   deterministic grading engine (LUT-based, pure TypeScript; runs in browser workers and Node)
src/server/          Express API: provider adapters, prompts, analysis, segmentation, background generation
src/client/          React web app (Vite), web workers for preview/export rendering
tests/unit/          vitest suites      tests/e2e/   Playwright end-to-end test
```

## Roadmap

1. **MVP (this)**: AI photo color grading in batches, background change on request.
2. **Video color grading**: apply a look taken from a movie still or photo to video (the `.cube` export is the
   first step).
3. **AI video editing**: feed raw photos and clips; the AI picks the best moments, cuts, grades and adds
   voice-overs (provider TTS or your preferred voice tool).
