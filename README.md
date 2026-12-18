# Edify

**AI batch photo color grading, powered by the LLM you already use.**

Drop in up to 20 photos, pick a vibe (wedding, rave, event, portrait, retro, black & white… or *let the AI decide*),
and Edify asks your AI — ChatGPT/OpenAI, Claude, Gemini, Kimi, or any OpenAI-compatible model — to look at each
photo and choose the best grade. Fine-tune anything, then download everything as a ZIP at full resolution.

## The one rule: your photos are never redrawn

For grading, a model returns filter parameters. Edify applies them to your original pixels.
Neither local nor online grading calls an image generator. Background replacement is a separate,
opt-in tool. Leave it off to keep the original scene.

## Features (MVP)

- **Batch grading**: up to 20 photos per batch; start the next batch when you're done.
- **Log in, no keys**: "Connect with OpenRouter" signs you in and gives Edify access to GPT, Claude, Gemini,
  Kimi and more through one account.
- **Any common image format**: JPEG, PNG, WebP, HEIC/HEIF (iPhone), TIFF, AVIF, GIF, BMP and SVG. Camera RAW
  imports use the largest readable embedded JPEG preview (at least 640 pixels on one side).
  Exports use that preview’s resolution and orientation. Sensor data is never developed.
- **Bring your own AI**: OpenAI, Anthropic Claude, Google Gemini, Moonshot Kimi, any OpenAI-compatible endpoint
  (OpenRouter, Ollama, LM Studio…), or **Edify Local** (local exposure model, face metering and presets, no API key).
- **AI decides the look**: natural, bright & airy, warm film, cinematic, moody, black & white, retro, vibrant,
  neon night, pastel, matte. The AI explains each choice.
- **Vibes and notes**: tell it the feel you want ("wedding, soft and warm, keep skin natural").
- **Per-photo looks or one consistent look** for the whole set (great for weddings and events).
- **Match a reference photo**: upload a photo whose colours you love and Edify transfers its palette.
- **Fine-tune editor**: before/after slider, every parameter adjustable, presets, "copy look to all".
- **Background change (opt-in)**: blur, solid colour, gradient, your own image, or AI-generated (OpenAI / Gemini).
- **Export**: full-resolution JPEGs in a ZIP, single photos, or the look as a `.cube` LUT (works in Premiere,
  DaVinci Resolve, Final Cut, and it's the bridge to the video phase).

## Getting individual edits

Leave **Per-photo looks** selected for mixed batches. Each preview gets its own analysis, sliders
and explanation. **One consistent look** is optional. Local matching uses median batch statistics
for style and keeps each photo’s technical adjustments. Reordering the batch keeps the same results.

- For a candlelit party, choose Birthday and add “preserve candlelight”. Try Wedding, Funeral / Memorial,
  Homes / Interiors, Pets, Wildlife or Nature for more specific guidance. Local Auto uses scene statistics
  and face detection. Select a vibe or mention the occasion in notes for context it cannot infer.
- Adjust **Sharpness** in Fine Tune. For portraits, select **Background → Blur background → Adaptive blur
  per photo** to use each photo’s suggested amount. Review hair and edges before export. Segmentation
  can miss people and does not isolate pets. Colour matching always measures the original scene.
- JPEG exports include spatial effects. A colour LUT cannot encode sharpening, blur, grain or vignette.

See [grading model and reference data](GRADING.md) for training, evaluation and limitations.

## Connecting your AI

The easiest way is **Connect with OpenRouter**: pick OpenRouter as the provider, click the button, log in on
OpenRouter in the pop-up and approve. Your editing tab stays open with its photos and edits. You pay OpenRouter for usage and choose any model it offers.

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

Use `http://localhost:3000` locally or HTTPS when hosted. Allow pop-ups for sign-in.
Edify sends the current origin plus a trailing slash as the callback URL.

For development with hot reload (web app on http://localhost:3000):

```bash
npm run dev
```

## Tests

```bash
npm run fetch:samples # required portrait and pose fixtures
npm test              # unit + API tests (engine, providers with mock servers, segmentation)
```

```bash
npm install --no-save playwright
npx playwright install chromium  # or set CHROMIUM_PATH to an installed Chromium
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
