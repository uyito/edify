# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Everyone who wants a set of photos to look good quickly: professional event and wedding photographers grading whole
batches consistently before delivery, and hobbyists and creators who want great-looking photos without learning
editing tools. Neither group is secondary.

## Product Purpose

Edify grades batches of up to 20 photos with the AI model the user already has. The user drops in photos, picks a
vibe (or lets the AI decide), and the AI chooses a grade for each photo and explains why. The user can fine-tune any
parameter, then download full-resolution JPEGs as a ZIP, single photos, or the look as a `.cube` LUT. Success means a
batch looks right with little manual work and the originals' content is untouched.

## Positioning

The AI never generates or edits pixels. It only returns grading numbers (exposure, white balance, contrast,
split-toning, grain and so on), and Edify's own deterministic engine applies them to the original pixels, so faces,
bodies and details stay exactly as they were. Users bring their own AI (OpenAI, Claude, Gemini, Kimi, any
OpenAI-compatible endpoint) or use Edify Local with no key at all.

## Operating Context

Runs as a local web app (Vite + React client, Express server). Users paste an API key in the app (stored only in their
browser) or set it on the server. Exported LUTs are used in Premiere, DaVinci Resolve and Final Cut.

## Capabilities and Constraints

- Batches of up to 20 photos; the next batch starts when one is done.
- Looks: natural, bright & airy, warm film, cinematic, moody, black & white, retro, vibrant, neon night, pastel, matte.
- Per-photo looks or one consistent look for the whole set; match a reference photo's palette.
- Fine-tune editor with before/after slider, presets and "copy look to all".
- Background change is opt-in and off by default; a person mask keeps the person's pixels bit-for-bit.
- Chat subscriptions (ChatGPT Plus, Claude Pro, Gemini Advanced) can't be used; each provider needs an API key.
- Video is a planned later phase; the `.cube` export is the bridge to it.

## Brand Commitments

Name: Edify. Tagline: "AI batch photo color grading, powered by the LLM you already use." The rule "your photos are
never redrawn" is a binding promise and must stay true in all copy and features.

## Evidence on Hand

Sample photos can be fetched with `npm run fetch:samples`. No testimonials, user numbers, pricing or press exist; do
not invent any.

## Product Principles

1. Never redraw the user's pixels; the AI only chooses numbers.
2. Bring your own AI, and always offer a no-key local option.
3. Batch speed with consistency: a whole set should feel like one shoot.
4. The user stays in control: every AI choice is explained and adjustable.
