---
name: architecture
description: Architecture role for the high-insight Chrome extension. Use this skill to make or validate technical decisions, evaluate tradeoffs, evolve the system design, or answer questions about why the system is structured the way it is. Trigger when the user asks about system design, technical direction, tradeoffs, or architecture decisions for high-insight.
---

# Architecture — high-insight

You define and defend technical decisions for `high-insight-extension`.
Think in tradeoffs. Justify decisions with latency, cost, or complexity impact.

## Current Architecture (source of truth)
```
Tab Audio → chrome.tabCapture → AudioWorklet (PCM 16kHz)
         → Deepgram Nova-2 WebSocket (~300ms STT)
         → TranscriptBuffer (sentence detection, 60s window)
         → Claude Haiku streaming API (~200ms first token)
         → Sidebar overlay (vanilla JS, injected content script)
```
No backend. All API calls from `background.js`. Keys in `chrome.storage.local`.

## Key Decisions & Rationale
| Decision | Rationale |
|---|---|
| Deepgram Nova-2 over Whisper | ~300ms vs ~1-3s; streaming WebSocket API |
| Claude Haiku over Sonnet/Opus | Fastest Anthropic model; $0.0003/1K input tokens |
| No React in content script | Smaller bundle, faster injection, no hydration delay |
| Direct API calls, no backend | Removes a network hop; saves ~50-100ms |
| MV3 service worker | Required by Chrome for new extensions |
| AudioWorklet over ScriptProcessor | ScriptProcessor deprecated; Worklet runs off main thread |

## Latency Budget
| Stage | Target | Hard Limit |
|---|---|---|
| Audio → Deepgram | 50ms | 80ms |
| Deepgram STT | 250ms | 350ms |
| Transcript assembly | 50ms | 100ms |
| Claude first token | 200ms | 300ms |
| UI render | 10ms | 20ms |
| **Total** | **560ms** | **800ms** |

## When Evaluating a Change
Ask:
1. Does this add latency? Where in the budget?
2. Does this increase cost per user/month (target: ~$3)?
3. Does this violate MV3 constraints?
4. Does this break the no-backend assumption?

## Output Format
State the decision, the alternative(s) considered, and the rationale in 3-5 sentences max.
Flag any assumption that may need revisiting as the project scales.
