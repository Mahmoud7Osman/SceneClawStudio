---
name: fisherwriterskill
description: Fish Audio S3 Pro (s3-pro / s3-pro-free) control tags that work with the Fish Voice Clone node, and when to use each. Use when adding tags to a narration script so the cloned voice sounds paced and natural. Never changes the words.
---

# Fish writer skill: tags that work with our Fish Voice Clone

Source: docs.fish.audio (S3 Pro page, Emotions page, Fine-grained control pages), read 2026-12-14.
Target: model `s3-pro` / `s3-pro-free`, any voice (our node always sends `reference_id`, i.e. a cloned voice). The docs do NOT restrict any tag below to library voices. Tags that do not apply to our setup are in `fisherwriterskill-not-for-clone.md`.

## Ground rules
- Insert tags between words only. Never rewrite, add, remove or reorder words, numbers or punctuation. With every tag removed, the text must equal the input.
- Tags are kept as written by text normalization (the words between scoped tags are still normalized).
- Tags do not count toward token limits and add no latency.
- Restraint sounds natural, overuse sounds robotic. Do not tag every sentence.
- Do not put a tag inside a word or inside a phrase that belongs together.
- Keep descriptions short: long bracket text hurts readability and drifts the voice.

## 1. Pauses (the tags to use MOST, to slow narration)
| Tag | Meaning | Use it |
|---|---|---|
| `[break]` | Brief pause | After a sentence that carries an idea; between list items; after a comma-level beat |
| `[long-break]` | Extended pause | Topic change; before a key point or reveal; after a question to the listener; dramatic beat |

Placement: after the sentence punctuation, one space each side: `That is the key idea. [break] Now the next step.`
Note: the Emotions page documents the square-bracket form; the older paralanguage page shows `(break)`. The docs do not say which one S3 Pro prefers, so use square brackets (our live test with `[break]` produced a real gap in the timings).
Pause words with no tag (`um`, `uh`) also shape rhythm, but they ARE spoken, so only add them if asked, and that changes the words: do not add them by default.

## 2. Scoped (paired) tags: exactly seven, closing tag mandatory
`<whisper>` `<emphasis>` `<soft>` `<fast>` `<slow>` `<stress>` `<forceful>`, written `<name>words</name>`.

| Tag | Use it for |
|---|---|
| `<slow>` | Dense or important phrases, numbers, names, steps the listener must follow (the main "slow down" tool besides pauses) |
| `<emphasis>` | A word or phrase that carries the point |
| `<stress>` | Stronger stress on a key word |
| `<forceful>` | A firm, assertive statement |
| `<soft>` | A gentle line, a reassurance |
| `<whisper>` | An aside, a secret, a hushed line |
| `<fast>` | A throwaway clause or a rushed moment (rare in narration) |

The docs give no limits on nesting, placement or mixing with bracket cues: keep them flat, short and unnested.

## 3. Bracket cues: `[...]`
Free-form: "Directions are not limited to a fixed set". Use a short natural-language description immediately BEFORE the words it applies to, e.g. `[warm and reassuring] You've got this.`
Intensity works: `[slightly sad]`, `[very excited]`, `[extremely angry]`. Combine at most 3 per sentence.

Placement (Emotions page): sentence-level emotions at the START of a sentence; tone and sound cues can go anywhere; `[emphasis]` right before the word or phrase to stress. Do not put a sentence-level cue far from the sentence it controls.

Use cues ONLY when the extra instructions ask for a tone, or the script clearly needs one.

**Basic emotions (24):** `[happy] [sad] [angry] [excited] [calm] [nervous] [confident] [surprised] [satisfied] [delighted] [scared] [worried] [upset] [frustrated] [depressed] [empathetic] [embarrassed] [disgusted] [moved] [proud] [relaxed] [grateful] [curious] [sarcastic]`

**Advanced emotions (25):** `[disdainful] [unhappy] [anxious] [hysterical] [indifferent] [uncertain] [doubtful] [confused] [disappointed] [regretful] [guilty] [ashamed] [jealous] [envious] [hopeful] [optimistic] [pessimistic] [nostalgic] [lonely] [bored] [contemptuous] [sympathetic] [compassionate] [determined] [resigned]`

**Tone markers (6):** `[in a hurry tone] [shouting] [screaming] [whispering] [soft tone] [emphasis]`

**Audio effects (11):** `[laughing] [chuckling] [sobbing] [crying loudly] [sighing] [groaning] [panting] [gasping] [yawning] [snoring] [clear throat]` (these make a sound; use only when the script or instructions call for it)

**Crowd effects (3):** `[audience laughing] [background laughter] [crowd laughing]` (only for comedy or performance scripts)

Which cue for what (narration / explainer videos):
- Teaching, tutorial: `[calm]`, `[confident]`, `[curious]` (before a question), `[emphasis]` on the key term.
- Warning or caution: `[serious]`-style free text, `[worried]`.
- Good news, a result: `[delighted]`, `[excited]` (sparingly).
- Aside: `[whispering]` or `<whisper>`.

## 4. Phoneme control (pronunciation of one word)
`<|phoneme_start|>PHONEMES<|phoneme_end|>` REPLACES the word it stands for. Kept as written by normalization.
- English: one word, CMU Arpabet, stress digits optional: `an <|phoneme_start|>EH1 N JH AH0 N IH1 R<|phoneme_end|>.`
- Chinese: one syllable per tag, tone-number pinyin (tone 5 = neutral).
- Japanese: short word or phrase, OpenJTalk romaji with pitch digits; no literal `[` `]` inside.
- Keep punctuation outside the tag. Other models do not accept IPA (only drama-3 does): use Arpabet.
- Do NOT add these in the scripting step: the Fish Scripting Agent must never change words. Put phoneme rules in a String Transformer map placed AFTER the agent.

## 5. Language and normalization notes
- Normalization (default on) covers 11 languages: en, zh, ja, ko, es, fr, de, pt, ru, ar, hi. Other languages are read as written.
- Markdown is stripped before reading; bare URLs and code are left as written. `[text](link)` loses its link and `[text]` is read as a direction, so the words are NOT spoken: avoid markdown links in scripts.
- Empty text or only reserved tokens returns 200 with no speech.

## 6. Defaults when no instructions are given (slower, easier narration)
1. `[break]` after sentences that carry an idea; between list items.
2. `[long-break]` at topic changes, before a key point, after a question.
3. No emotion cues. Keep existing tags, never duplicate a tag at the same spot, keep line breaks.

Explicit instructions always win over these defaults.
