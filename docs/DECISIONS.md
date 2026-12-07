# DECISIONS.md

Append-only log of why-we-chose-X. New entries go at the top. Each entry: date, decision, why, alternatives considered, and any open questions.

## 2026-07-29 — Transit report: channel headers, consolidated Who Feels It Most, Sky-in-Motion removed

**Decision.** Three consolidations to the daily transit report at Kaycee's request. (1) The Channels sub-section in The Weather Today now gives each active channel a standardized document header, `Name | Type | Centers | Keynote`, matching the per-placement header pattern. Name/Type/Keynote come from the synced HD Channels metadata (new `channel()` accessor on `LibraryNames`); the two centers are derived from the gate pair. The model writes a bare `#### Channel {id}` heading plus a grounded description; `injectChannelHeaders()` rewrites the heading. (2) "Who Feels It Most" and the separate ranked appendix are merged into ONE section: the full roster, ranked, each person a synthesis paragraph followed by their exact ranking data. (3) The embedded "Sky in Motion" mandala is removed from the daily report (the animated chart is delivered separately).

**Cost note (new Claude path: `buildPersonReads`).** One Haiku 4.5 call per batch of 6 people, roster ~16 so ~3 calls. Input per batch is the person's completions plus the grounded library bodies for the channels/gates involved (a few thousand tokens), with IDENTITY/VOICE cached across batches; output is ~60-70 words per person. Estimated ~$0.02 per report on top of the existing narrative + syntheses spend, well under the run's ceiling. Replaces nothing in cost (the old top-few prose was inside the one narrative call) but buys a grounded read for every person instead of the top few.

**Why.** The channel headers make the collective channels scannable like the placements. The merged Who section is what Kaycee reads for her daily analysis: she wanted a read for everyone, not just the top few, each next to its driving data. Sky-in-Motion was not relevant to this report and cost a 5-minute subprocess per run.

**Open.** Channel Type is shown verbatim from the library (for example "PROJECTED" title-cased to "Projected"); if Kaycee prefers circuit names (Individual / Tribal / Collective) instead, that is a one-line metadata swap.

---

## 2026-05-27 — Delphi mandala chart is a programmatic SVG renderer

**Decision.** The Delphi mandala chart, embedded in the Planetary Overview report, is a programmatic SVG renderer driven by chart data. Two outputs ship in Phase 1:

1. `renderFullMandala(chart)` — full Planetary Mandala, used as the **cover page** of the Planetary Overview. Includes all 26 planetary activations (13 Personality + 13 Design), the Delphi-styled bodygraph at center (sourced from the `mybodygraph` `design=delphi` SVG), and four soft quarter color bands behind the wheel.
2. `renderCrossMandala(chart)` — Incarnation Cross Mandala, used at the **start of the Incarnation Cross section**. Highlights only the four cross gates on the ring; quarter *labels* (no color bands) for Mutation, Initiation, Civilization, Duality.

Both functions return SVG strings. The same data contract feeds the current `.docx` deliverable today and a future interactive client-portal embed later. Module location: `lib/render/mandala.ts` (data contract at `lib/render/mandala.types.ts`, gate→longitude lookup at `lib/hd/gate-longitude.ts`).

**Why.** Two outputs, one engine, one data contract. Kaycee's stated horizon is "this is Phase 1 to get the reports usable; at some point I want it as an interactive element in the client portal." A hand-designed template approach (Figma/Illustrator with overlays) cannot drive an interactive portal element. Programmatic SVG can: the same `<g>` paths the docx pipeline flattens are the same paths a React component later mounts and binds hover/click handlers to. One renderer, two consumers, no design-tool round-trip when chart data changes.

**Render rules.** Encoded in canonical brand memory (`brand_delphi.md`):
- Unactivated gates: gray (template default). Activated gates: filled with color so they pop.
- Spokes (384 line subdivisions): unactivated stay gray; activated take a slightly muted version of the *activating center's* color, with a fade near the center and outer ring so the brightest part is mid-spoke.
- Activation glyphs in spokes: Personality black, Design `#e06666`.
- Channels: undefined white outline, Personality black, Design `#e06666`, mixed = half-and-half stripes.
- Bodygraph center: composited from the `mybodygraph` `design=delphi` SVG; colors already match the Delphi palette, no color-swap pass needed.
- Quarter palette (full mandala only): Mutation `#e8d8ed`, Initiation `#fbf7b2` at ~40% opacity, Civilization `#e8e8e8`, Duality `#f5d4d4`.

**Gate→longitude anchor.** 0° Aquarius = Gate 41.1. Each gate spans 5.625° of the ecliptic; each line spans 0.9375°. Lookup table is canonical for both the renderer and any future ephemeris work.

**Alternatives considered.**
- (a) Hand-designed PNG/SVG template with per-chart overlay layer — ruled out because it cannot drive a future interactive portal element and forces a design-tool step into every chart update.
- (b) Use a third-party HD mandala API (none of high quality exist; Maia Mechanics is the closest visually but is closed and image-only) — ruled out for the same portal reason and for cost/dependency.
- (c) Embed the mandala in the Foundation Report alongside the bodygraph — ruled out: the bodygraph is the Foundation visual; the mandala is the Planetary Overview's visual. Separation is intentional.

**How to apply.** Any new chart visual that needs the wheel reuses this renderer. Skill workflows (`hd-phase2-reports`, `hd-analysis`) call into `lib/render/mandala.ts` rather than generating their own visuals. The Phase 5 PDF / portal work inherits the same module without rewriting.

**Cost note.** No Claude API calls in this path; the renderer is deterministic compute. Zero per-report cost beyond the existing `mybodygraph` SVG fetch (already in the Foundation Report path).

**Open.** Mixed-activation channel rendering (gate active on both Personality and Design) defaults to half-and-half stripes; revisit if it reads poorly at docx-embed size. Quarter palette is provisional pending visual review of the first rendered output.

---

## 2026-05-10 — Phase 1 scaffold landed (Next.js 16 + Tailwind 4 + Supabase SSR)

**Decision.** Phase 1 foundation scaffolded directly into the repo root: Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4 (PostCSS plugin, no `tailwind.config.js`), `@supabase/ssr` for auth, shadcn/ui in `new-york` style with `neutral` base color and CSS variables, Radix primitives for `Button`/`Input`/`Label`/`Card`. Auth pages: `/login` (password + magic link), `/signup`, `/auth/callback`, `/portal/welcome` (gated). Root `middleware.ts` refreshes cookies on every request and redirects unauthenticated traffic away from `/portal/*`. First migration `supabase/migrations/20260510_init_profiles.sql` creates `public.profiles` with RLS on, own-row read/update, and a `handle_new_user()` trigger.

**Why.** Master plan Phase 1 lines 245–351 plus `docs/PHASE_1_HANDOFF.md`. Couldn't run `create-next-app` against a non-empty repo (already had PostHog wizard output, docs, `.env.example`, hooks); merged the scaffold by hand instead of nesting under a sub-directory, since the handoff explicitly says repo-root is the project root. Scripts use Turbopack for `dev` since Next 16 ships it as the default. `next lint` is deprecated in Next 16, so `npm run lint` calls `eslint` directly via `eslint-config-next`.

**Files added.** `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `next-env.d.ts`, `components.json`, `app/{layout,page,globals.css}`, `app/login/*`, `app/signup/*`, `app/auth/callback/route.ts`, `app/portal/welcome/*`, `middleware.ts`, `lib/utils.ts`, `lib/supabase/{client,server,admin,middleware}.ts`, `lib/posthog/server.ts`, `lib/design/tokens.ts`, `components/ui/{button,input,label,card}.tsx`, `supabase/migrations/20260510_init_profiles.sql`, `vercel.json`, `AGENTS.md`, `docs/{CONTEXT,INTENT,IDENTITY,VOICE,ARCHITECTURE}.md`. Updated `package.json`, `.githooks/pre-push`, `.env.local.example`, `README.md`.

**Open.** `vercel link` and `supabase link --project-ref biufjcapnuzbdowoksnb` not yet run — operator action required (DB password from 1Password, Supabase anon + service-role keys pasted into `.env.local`). `vercel whoami` returns `hello-22519849`, which doesn't look like the DelphiHD account; verify before linking. No deploy attempted yet.

---

## 2026-05-10 — Security headers chosen per master plan Appendix B

**Decision.** `vercel.json` ships exactly the header set listed in master plan Appendix B: HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: accelerometer=(), camera=(), geolocation=(), microphone=(), payment=(self)`. No CSP yet.

**Why.** Appendix B is the agreed default. CSP is intentionally deferred — getting it right requires knowing the final set of third-party origins (Stripe, ElevenLabs CDN, PostHog, Supabase Storage signed URLs). Adding a partial CSP now would either be too loose to matter or break Stripe Checkout / PostHog autocapture. Revisit at Phase 2 (Stripe lands the first cross-origin script) and again at Phase 5 (audio).

**Open.** Add CSP at the start of Phase 2. Confirm `X-Frame-Options: SAMEORIGIN` doesn't block any future Stripe/HumanDesignHub iframe (master plan Appendix B chose `SAMEORIGIN` over the original `DENY` from the handoff text).

---

## 2026-05-10 — PostHog env var renamed: TOKEN → KEY

**Decision.** The PostHog project API key is read as `NEXT_PUBLIC_POSTHOG_KEY` everywhere. Updated `instrumentation-client.ts`, the new `lib/posthog/server.ts`, and `.env.local.example`.

**Why.** The PostHog setup wizard wrote `NEXT_PUBLIC_POSTHOG_TOKEN`, but the canonical multi-phase env contract in `.env.example` already used `NEXT_PUBLIC_POSTHOG_KEY`. Two names for the same value would have caused either a silent boot failure (one of the two reads `undefined`) or future copy-paste errors. PostHog's own docs use "project API key" terminology, so `_KEY` reads more naturally.

**How to apply.** Anything new that needs the key reads `process.env.NEXT_PUBLIC_POSTHOG_KEY`. The previous PostHog DECISIONS entry below is now slightly stale on the env-var name; this entry supersedes it.

---

## 2026-05-10 — `app/posthog.ts` moved to `lib/posthog/server.ts`

**Decision.** The PostHog server-side `PostHogClient()` factory now lives at `lib/posthog/server.ts`. The old `app/posthog.ts` was deleted.

**Why.** Under Next.js App Router, `app/` is for routes (pages, layouts, route handlers, loading/error boundaries). A non-route module placed there is at best wasted convention and at worst can confuse the router. Server-side helpers belong under `lib/`. The root-level `instrumentation-client.ts` stays where it is — that one is a Next.js file convention.

---

## 2026-05-10 — PostHog analytics wired up

**Decision.** Use PostHog (US Cloud, project 417782) for client-side and server-side analytics. SDK: `posthog-js` (client) and `posthog-node` (server). Initialized via `instrumentation-client.ts` at the Next.js app root using the new `instrumentation-client` file convention (Next.js 15+).

**Why.** PostHog was already chosen in the master plan for analytics. The `instrumentation-client.ts` approach is the current recommended pattern per PostHog docs (avoids the deprecated `_app.tsx` provider pattern). Token and host are stored as `NEXT_PUBLIC_POSTHOG_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST` per Next.js public env var conventions.

**Files added.** `instrumentation-client.ts` (client init), `app/posthog.ts` (server-side PostHogClient function), `.env.local.example` (env var template with real token and host).

**Open.** Add `posthog-js` and `posthog-node` to `package.json` when Phase 1 Next.js scaffold runs. Consider adding a reverse proxy via Next.js rewrites to reduce ad-blocker interference.

---

## 2026-05-10 — Supabase project: `biufjcapnuzbdowoksnb`

**Decision.** HD Reports' Supabase project is `biufjcapnuzbdowoksnb` ("DelphiHD's Project"), West US (Oregon), Free plan. Dashboard URL `https://supabase.com/dashboard/project/biufjcapnuzbdowoksnb`. API URL `https://biufjcapnuzbdowoksnb.supabase.co`.

**Why.** First Supabase project in the DelphiHD org. West US for low latency to Tennyson and Kaycee. Free plan covers Phase 1–3; upgrade to Pro before customer data lands (Phase 5+).

**How to apply.** Phase 1 runs `supabase link --project-ref biufjcapnuzbdowoksnb` to associate the local repo with this project. Migrations land in `supabase/migrations/` and apply via `supabase db push`. Anon key + service-role key come from the dashboard; service-role key never goes in a `NEXT_PUBLIC_*` env.

**Applying a migration without Tennyson.** Corrected 2026-09-12. The old note here said the database password lives in Tennyson's 1Password vault and had to be shared with Kaycee before she could run a migration. That is wrong twice over, and it sent a session hunting for a password nobody needs. Tennyson was a contractor during Phase 1 and Kaycee has none of his credentials.

Nothing is locked. The database password is only for connecting from outside the dashboard, it is not needed to run a migration, and it can be reset from Settings → Database at any time without knowing the old one. Two routes, neither of which involves him:

1. **Preferred.** A Supabase personal access token from Kaycee's own account (Account → Access Tokens), stored as `SUPABASE_ACCESS_TOKEN` in `.env.local`. `scripts/apply-migration.ts` then applies any migration file with no dashboard visit and no password. This is the route that takes it off her plate permanently.
2. **Fallback.** Paste the migration's SQL into the SQL editor at `https://supabase.com/dashboard/project/biufjcapnuzbdowoksnb/sql/new`. Needs only her dashboard login.

**Open.** Upgrade to Pro plan before Phase 5 (customer data + 7-day backup retention). Configure auth redirect URLs in the dashboard once Vercel domain is known.

---

## 2026-05-10 — Pricing model decision is deferred

**Decision.** No pricing tier (Option A vs Option B from master plan lines 144–177) is being chosen at this time. Phase 1 ships without any pricing-shaped code: no `prices` table, no Stripe products, no tier-gating in the UI. The `/portal/welcome` page is a flat landing for any signed-in user.

**Why.** Pricing decisions land best when the product is real enough to price against. Forcing a choice now would either lock in Option A by default (the master plan's recommendation) or scaffold dead code we'll rip out. Deferring also unblocks Phase 1 — the original handoff treated pricing as a prereq, which it isn't for foundation work.

**How to apply.** Phase 1 + Phase 2's payment scaffolding may need a placeholder. If the new session reaches a point where it would write a `prices` or `tiers` table, it should pause and surface the decision instead of guessing. Master plan Phase 2 ("Payments") cannot start until this gap is filled — that's the natural forcing function.

**Open.** When ready to revisit, A vs B is the question. Master plan's default recommendation is A unless we want engagement data.

---

## 2026-05-10 — lean-geck (lean-ctx) is dev-time tooling, not a Phase 4 cost lever

**Decision.** lean-ctx (Tennyson's fork: `lean-geck`) is installed on Tennyson's local machine to compress the context that AI coding tools (Claude Code, Cursor, Copilot, Windsurf, Gemini CLI) send to their LLMs during build sessions. It is **not** integrated into `invoke-llm`, **not** ported to TypeScript for the Edge Function, **not** run as a sidecar. Installed via `curl -fsSL https://leanctx.com/install.sh | sh` on 2026-05-10 (binary at `~/.local/bin/lean-ctx`, version 3.5.13).

**Why.** First-pass STACK_PORTED.md called lean-geck "the Phase 4 cost lever" and proposed porting its compression rules into `invoke-llm`. On a closer read of the upstream README, the 99% / 88% reduction figures apply to specifically *coding-agent input streams* — file reads, `git status`, `ls`, test runner output. None of that is what a customer report-generation call to Claude looks like. A report call sends a system prompt (IDENTITY + VOICE + template), retrieved chunks, and a user message — there's no shell-output bloat to compress. lean-ctx solves a different problem.

The Phase 4 cost target (under 30¢/report) is met by what the master plan already prescribes: Anthropic prompt caching, capped retrieval (top 12 chunks), Sonnet/Haiku model routing per output length. lean-ctx adds nothing on top of those for the customer flow.

**Alternatives considered.** (a) Port lean-ctx's compression rules to TypeScript and inline in `invoke-llm` — ruled out: the rules don't apply to report-shaped prompts. (b) Run lean-ctx as a sidecar HTTP service called by `invoke-llm` — ruled out: same. (c) Use lean-ctx only on the dev side — adopted.

**How to apply.** When STACK_PORTED.md, master plan Phase 4, or any prompt template references "lean-geck for Phase 4 cost reduction" treat it as stale and read the current `STACK_PORTED.md` `lean-geck` entry. The dev-side install is real value: it compounds savings every Claude Code session, every code review with Codex, every Cursor edit. Run `lean-ctx setup` once to auto-configure detected editors.

**Open.** None for HD Reports runtime. Optional: enable lean-ctx's MCP server in Tennyson's Claude Code config to also reduce file-read token costs across this project specifically.

---

## 2026-05-10 — OpenBrain (FSL-1.1-MIT) is safe to use in HD Reports

**Decision.** OpenBrain is approved for use as the canonical memory infrastructure in HD Reports. License is FSL-1.1-MIT (Functional Source License v1.1, MIT Future License).

**Why.** The FSL "Permitted Purpose" clause restricts use to anything except a "Competing Use", which it defines as a commercial product or service that (1) substitutes for OpenBrain itself, (2) substitutes for any other product/service the licensor offers using OpenBrain, or (3) offers the same or substantially similar functionality. The clause then explicitly enumerates Permitted Purposes: "for your internal use and access" (and non-commercial education, non-commercial research, etc.).

HD Reports uses OpenBrain as **internal memory infrastructure inside a paid Human Design product**. We are not offering memory-as-a-service; we are not selling OpenBrain or anything that substitutes for it. We are a downstream consumer using it for our own access, exactly the case the Permitted Purpose clause describes. Two years after each release, the FSL converts to plain MIT and even this constraint disappears.

This is an opinion based on a close read of OpenBrain's LICENSE.md, not legal advice. If HD Reports later raises money, ships at scale, or pivots toward a memory-product offering, get a real lawyer to confirm.

**Alternatives considered.** mnemo-cortex (MIT, fully local SQLite — kept as reference, not deployed because it duplicates the Supabase store), memory-palace (MIT, ChromaDB — same reason). OpenBrain wins on Supabase + pgvector alignment with our existing stack.

**How to apply.** Phase 3 ingestion writes to OpenBrain-shaped tables in the same Supabase project as the rest of HD Reports. No second database. Phase 4's `invoke-llm` queries those tables for retrieval.

**Open.** safe-chain-aikido-security has no license file at all. Separate problem, tracked in STACK_PORTED.md open questions.

---

## 2026-05-10 — Repo named `delphi`, not `hd-reports`

**Decision.** The GitHub repo is `github.com/DelphiHD/delphi`. The local clone lives at `~/delphi`. The product is still called HD Reports.

**Why.** "hd-reports" was a placeholder used in early drafts of the master plan. "Delphi" is the project codename Kaycee and Tennyson chose for the build. Master plan Phase 0 still says `hd-reports` in the Start Here block; treat that as a stale string, not a directive. The CLAUDE.md and this DECISIONS.md are the source of truth for naming.

**How to apply.** Any prompt or doc that says `~/code/hd-reports` or `gh repo create hd-reports` should be read as "the delphi repo at `~/delphi`". Don't rename the repo to match the master plan; update the master plan instead when there's a natural moment.

**Open.** None. Naming is stable.

---

## 2026-05-10 — Ported stack lives at `DelphiHD/*`, not `tennysonmilesperhour/*`

**Decision.** The 19 forks listed in `STACK_PORTED.md` have been re-forked into the `DelphiHD` GitHub org. That org is the canonical home for HD Reports work.

**Why.** Keeps everything HD-Reports-related under one org for access control, billing, and visibility. Tennyson's personal `tennysonmilesperhour` copies still exist as an upstream layer for many of these forks; we don't depend on them, but they're not deleted.

**How to apply.** When code, docs, or prompts reference a ported repo, point at `DelphiHD/<name>`. If you find a stale `tennysonmilesperhour/*` reference, update it.

**Open.** Branch protection, default-branch policy, and team permissions on the DelphiHD org are not yet configured. Decide before Phase 1 ships.

---

## 2026-07-13 — Daily transit report: new Claude path (cost note)

**Decision.** A new local script (`scripts/transit-report.ts`) generates a daily collective Human Design transit report. It casts the live sky via mybodygraph, scans the day for gate/line shifts, scores the client roster for who is most impacted, and calls Claude once to write the narrative. This is the first transit-flavored Claude path; it predates the Phase 6 portal build and is a standalone operator tool for now.

**Cost note (required by CLAUDE.md).** One Claude call per report on **Haiku 4.5**. Input is small: the static system prompt plus IDENTITY/VOICE (cached blocks) plus a compact deterministic brief (active sky table, shift timeline, roster impact), on the order of 2-4k input tokens. Output is capped at 3,500 tokens and lands around 1,200-1,500 words. Measured first run: **$0.0089** total. Cache hit rate is low here (the daily brief changes every run and IDENTITY/VOICE are still stubs), but the absolute cost is trivial at Haiku pricing. A hard 40-cent per-call ceiling is enforced. mybodygraph is the larger call-count cost (about 26 calls per run after natal charts cache: 25 day-scan samples at 60-min resolution plus one live cast; the 15 natal charts are cached to `.cache/charts/` on first run). Coarsen with `TRANSIT_INTERVAL_MIN` if the mybodygraph quota matters.

**Why.** Kaycee asked for a daily transit report showing what is active, what shifts through the day, who is most impacted, and the collective read. The wheel geometry (`lib/hd/gate-longitude.ts`) and roster already existed; this assembles them.

**How to apply.** Run `npx tsx scripts/transit-report.ts` (defaults to today, Mountain time). Output lands in `~/Desktop/HD Reports/Transits/`. Gate names (`lib/hd/gate-names.ts`) and channel names (`lib/hd/channels.ts`) are Ra-standard placeholders pending Kaycee's Black Book verification. Markdown-first by decision; branded `.docx` render and Notion-sourced gate names are the natural v2.

**Open.** Center-definition modeling reports the transit-side center only, not both centers a completed channel spans. Day-scan transition times are accurate to the sampling interval, not the minute.

---

## 2026-07-13 — Transit report: branded .docx + resvg rasterizer + daily schedule

**Decision.** The daily transit report now also emits a Delphi-branded `.docx` (Montserrat, purple, logo cover) and runs automatically every morning. The `.docx` uses NO mandala; instead it shows the transit sky as a BODYGRAPH at each Moon phase of the day (`scripts/render-transit-docx.ts`), so the reader watches the chart change from morning to evening. Both `.md` and `.docx` land in `~/Desktop/HD Reports/Transits/`.

**Bodygraph SVG.** The branded bodygraph is the `design=delphi` inline SVG from mybodygraph (`raw.SVG`), cast for a moment rather than a birth. Two gotchas were resolved: (1) the wrapper now supports `brandedSvg: true` and exposes `chart.bodygraphSvg`; (2) that SVG ships with an INVALID lowercase `viewbox` and no width/height, so it is normalized (`lib/transit/sky.ts` `normalizeBodygraphSvg`) before rasterizing.

**Rasterizer.** Switched bodygraph SVG→PNG from `qlmanage` to **`@resvg/resvg-js`** (added as a dependency; it was already referenced by `scripts/check-render.ts` but not installed). `qlmanage` forces a square canvas and clips the lower centers, which is exactly where the fast-moving Moon's gate lives, so every phase rasterized identically. resvg honors the viewBox and renders true portrait at an exact width. The Planetary Overview renderer still uses `qlmanage` for its square mandala; only the transit bodygraph needed resvg.

**Schedule.** A LaunchAgent (`~/Library/LaunchAgents/com.delphihd.transit-report.plist`, label `com.delphihd.transit-report`) runs `scripts/run-transit-report.sh` daily at 06:00 local, mirroring the existing `com.delphihd.delphi-pull` agent. `RunAtLoad` is false (calendar only). Logs to `~/Library/Logs/com.delphihd.transit-report.log`. Cost impact is unchanged from the note above: one Haiku call (~$0.01) plus a handful of extra `design=delphi` casts for the cover and phase bodygraphs.

**Open.** Gate/channel names still Ra-standard placeholders pending Kaycee's Black Book verification. `.docx` visual layout verified structurally (valid package, six distinct embedded images, headings/tables present) but not yet eyeballed as a rendered page (no LibreOffice on the box to auto-convert to PDF).

---

## 2026-07-13 — Transit bodygraphs: personality-only, with placements

**Decision.** The transit `.docx` bodygraphs now show the PERSONALITY side only (the live sky), and each bodygraph is paired with its planetary placements list to the right (glyph, planet, gate.line, gate name).

**Why.** A transit chart's Design side is the meaningless ~88-day-prior sky; drawing it (red) alongside the live Personality activations (black) clutters the chart and inflates center definition. Kaycee asked for personality-only plus a placements column.

**How.** The delphi bodygraph SVG draws both sides, coloring Personality black and Design red (#e06666) on both halves of each activated gate leg. `lib/transit/sky.ts` `personalityOnly()` rewrites the SVG data-driven from the known personality gates: every activation element (gate leg, channel connector, gate-number circle+numeral) survives only if all of its gates are personality-activated (recolored black), everything else is hidden, and any center not defined by a complete personality channel is re-opened to white (#ffffff). `castTransitBodygraph()` returns the transformed SVG plus the personality placements. Verified visually: red fully removed, centers recompute correctly (e.g., Sacral re-opens; Ajna/Throat stay defined via personality channel 17-62, Root/Solar-Plexus via 39-55).

---

## 2026-07-13 — Transit deliverable switched from .docx to branded HTML

**Decision.** The rich transit deliverable is now a self-contained **HTML** file (`scripts/render-transit-html.ts`), not `.docx`. `render-transit-docx.ts` was deleted. The `.md` is still written; the LaunchAgent is unchanged (same script now emits `.html`).

**Why.** Kaycee wanted the Genetic-Matrix-style layout: bodygraphs side by side, each with a compact vertical shorthand placement column (planet glyph + gate.line), personality side only. HTML embeds the personality-only SVG natively (no rasterizing, always crisp), makes the little placement boxes trivial with CSS, wraps the charts side by side, and matches the interactive-chart medium she already likes. docx tables made all of this fight the tool.

**How.** `renderTransitHtml()` builds one page: Delphi logo header, the narrative (a small markdown→HTML pass), a "sky right now" card, a wrapping grid of one card per Moon phase, and the deterministic data tables. Each card = inline personality-only bodygraph SVG + a `.cols` column of `.pbox` boxes (glyph + gate.line, exalted ▲ / detriment ▽). Inline SVG ids are namespaced per card (`namespaceSvg`) to avoid cross-chart id collisions. Brand tokens (purple #845095, gold, Montserrat) mirror the interactive chart. Verified in-browser: layout matches the Genetic Matrix reference, phases visibly differ (Solar Plexus lights via 39-55 in the Moon-39 phase). @resvg/resvg-js is no longer used by the transit path (still a dep, referenced by `scripts/check-render.ts`).

**Open.** Shorthand shows gate.line (e.g., 62.1) to match the reference; drop the line if Kaycee wants bare gate numbers. The narrative's own "As The Day Moves" text and the bodygraph grid are separate sections rather than interleaved. No Word/`.docx` output anymore (easy to re-add if a shareable Word file is ever needed).

---

## 2026-07-13 — Transit report: established names, changed-gate highlight, split shifts, babies section

**Decision.** Four refinements to the HTML transit report, all from Kaycee's feedback.

1. **Established names.** Gate and line names now come from her synced Notion library (`.cache/chunks.json`) via `lib/hd/library-names.ts` `loadLibraryNames()` (same source the interactive chart uses), with the static `gate-names.ts` as fallback. Threaded through the LLM brief (so the narrative speaks her vocabulary, e.g. "gate 52, Keeping Still (Mountain)", line "Routine"), the shorthand tooltips, all appendix tables, and the impact prose.
2. **Changed-gate highlight.** In the phase bodygraph shorthand columns, a placement box turns Delphi purple when that planet has changed gate since the previous chart (`.pbox.chg`), with a legend. Driven by passing the prior phase's positions into `shorthandColumn`.
3. **Shifts delineated.** The "shifts across the day" is now two tables: **Gate changes** (always visible, the field's theme turning over, "Enters" in purple) and **Line movements** (collapsed `<details>`, the finer within-gate shifts). Replaces the single mixed table.
4. **Babies Born on This Day.** New section: a FULL natal chart (both sides, not personality-only) cast for 12:00 UTC via `castNatalChart()`, shown as the branded bodygraph plus a Type/Strategy/Authority/Profile/Definition/Cross facts row and a short overview reading. The reading is a second Haiku 4.5 call, `buildBabyOverview()` in `lib/report/transit.ts`, ~180-260 words, with a one-line caveat that the exact birth hour can shift Profile/Definition.

**Cost.** Adds one Haiku call per run (~$0.002). Total per run now ~$0.012 in Claude spend plus the mybodygraph casts (one extra noon-UTC cast for the baby chart).

**Open.** Baby chart uses noon UTC as the representative snapshot (Profile can differ earlier/later in the day). Line-name coverage depends on the library cache being present and current (`.cache/chunks.json`); falls back to Ra gate names and blank line names if absent.

---

## 2026-07-13 — Baby charts per interval as clickable tabs; from/to columns; em-dash sanitizer

**Decision.** Three more refinements from Kaycee.

1. **Baby charts per interval, clickable.** Instead of one noon-UTC chart, the "Babies Born on This Day" section now casts one full natal chart per day-phase interval (the same Moon-phase times as "The Bodygraph Through the Day"), each with its own Haiku overview. They render as birth-time tabs (`.btab` + a small inline `<script>` toggling `.tabpanel[hidden]`); clicking a birth time shows that chart and reading. Value confirmed: on 2026-07-13 the profile shifts from 1/3 (morning) to 2/4 (evening), so the tabs actually differ. `buildBabyOverview` now takes the birth time and speaks to it.
2. **From/To columns.** Both shift tables (gate changes, line movements) now have explicit "Moving from" and "Moving to" columns, from left to right.
3. **Em-dash sanitizer.** Found a leak: the narrative lint only checked the collective text, but the baby overviews (a separate Haiku call) contained em dashes. Fixed at the source, `stripEmDashes()` in `lib/report/transit.ts` runs on every model output (em dash between words becomes a comma; en dashes in time ranges are left alone). Also fixed two hardcoded em dashes in our own copy (the HTML `<title>` and the "quiet day" impact line). The end-of-run lint now scans the published `.md` and `.html` files for em dashes rather than just the narrative string, so any future leak (including from a library name) is caught.

**Cost.** Now one collective narrative + N baby overviews per run (N = day phases, typically 3), all Haiku. Roughly $0.017 per run on 2026-07-13.

**Open.** Baby intervals follow the Moon phases (so their spacing is Moon-driven, not a fixed 3-hour grid like the Genetic Matrix rectification report); switch to fixed intervals if Kaycee wants that cadence.

---

## 2026-07-16 — Transit automation reliability (retries + backup run)

**Symptom.** The 6am LaunchAgent fired on 2026-07-16 (at 06:12, after wake) but exited 1: a transient `ECONNRESET` / "fetch failed" during the day scan aborted the whole run, so no report was produced. The morning automation was real but fragile.

**Fix.** (1) `lib/mybodygraph.ts` now wraps every API call in `fetchWithRetry` (4 attempts, 1s/2s/4s backoff, retrying thrown network errors and 429/5xx). This is the primary fix: a run makes dozens of sequential chart calls and any single blip used to kill it. (2) `scanDay` now skips a sample that still fails after retries instead of aborting (a missing sample only widens a shift-detection gap). (3) The LaunchAgent gained a second `StartCalendarInterval` at 07:30 as a backup, and `run-transit-report.sh` is now idempotent (exits early if today's HTML already exists), so the backup is a no-op after a successful 6am run and a real retry after a failed one.

**Open.** Idempotency keys on the machine's local date, which matches the default TRANSIT_TZ (America/Denver); revisit if the two ever diverge. Still Mac-local (needs the local Desktop path + env), so it only runs when the machine is on; launchd runs a missed calendar job once on wake.

---

## 2026-07-13 — Clickable placement columns (transit charts)

**Decision.** The shorthand placement columns on the transit bodygraphs (the "sky right now" card and each Moon-phase card) are now clickable. Clicking a placement box highlights that gate on the same card's bodygraph in brand gold (#c79a2e) and shows a readout below the chart: planet glyph, name, gate.line (purple), gate keynote, and line name. Clicking again clears it. Same teaching interaction as the interactive chart, scoped per card.

**How.** Each `.pbox` carries `data-gate/planet/gl/glyph/gname/lname`. A small inline `<script>` iterates `.chart` cards; on click it toggles `.sel` on the box, adds `.hl` (gold stroke) to the bodygraph elements whose namespaced id ends with `_<gate>` (the gate circle) or `personality-<gate>` (the personality leg), and fills the `.readout`. The `personality-<gate>` suffix match deliberately excludes the hidden `design-<gate>` legs so the personality-only chart does not sprout phantom gold outlines. No new dependency, no build step; it is plain DOM JS in the self-contained file. The babies section charts have no placement column, so they are unaffected.

**Open.** The appendix "Active sky right now" table is not clickable (it has no adjacent bodygraph to drive); only the per-chart columns are.

---

## 2026-07-13 — Baby overview: outer-planet (generational) paragraph

**Decision.** Each baby overview now includes a dedicated paragraph on the outer-planet influences (Uranus, Neptune, Pluto). The report passes their gate.line on both Personality and Design sides (with established names) into the facts, and `BABY_SYSTEM` now asks for a 4-paragraph reading whose third paragraph covers these as the slow, generational current the child shares with everyone born around that time, framed as collective backdrop, not individual. Length bumped to 210-300 words. Verified: all three overviews name the outer-planet gates and keynotes and explicitly mark them as shared. Adds ~$0.001 per baby (longer output); still under $0.02/run total.

---

## 2026-08-24 — Client chart links (delphihd.com/c/<token>)

**Decision.** A client's interactive chart can be published as a plain link on Kaycee's own domain: `https://delphihd.com/c/<token>`, no sign-in for the client, live until she pulls it. Chosen over emailing the .html (Drive and most mail clients will not render a shared HTML file, so it arrives as raw code or a download) and over the Claude artifact link (private to her workspace, so a client may not be able to open it at all). Kaycee's call, 2026-08-24: plain link, her domain, no expiry.

**How.** New `public.client_charts` table: one row per client, holding a 128-bit hex token, the client slug and name, and the path of the built HTML in a **private** `charts` storage bucket. RLS is on with **no policies**, so neither the anon key nor a signed-in user can read the table; the only reader is `/c/<token>`, a dynamic route that uses the service role, treats an unknown or revoked token as a plain 404, and streams the file with `X-Robots-Tag: noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer` and `Cache-Control: private, no-store`. `/c/` and `/portal/` are disallowed in robots.txt. `scripts/energy-flow-diagram.ts <slug> --publish` uploads and prints the link, reusing the client's existing token so a link already sent keeps working and shows the newest build; `--unpublish` sets `revoked_at` and the link goes dead.

**Security model.** The token is the credential, as with a Google Docs "anyone with the link" share. Not guessable, not crawlable (nothing links to it, and it is marked noindex), no referrer leakage (the page has no outbound links). The real exposure is forwarding, which revocation answers. If that stops being enough, the next step is a second factor the client knows (birth date or a short code), not a full login.

**Also fixed to get here.** The app did not build: `middleware.ts` had survived alongside its Next 16 replacement `proxy.ts` (same semantics, `proxy.ts` wins), and the production type check was failing on pre-existing errors in operator scripts. Removed the dead middleware file, and pointed the Next build at `tsconfig.build.json`, which excludes `scripts/**`. Those scripts are still checked by `npm run typecheck`; they are dev tools run with tsx and are not part of the deployed app, so an unrelated script error should never block a deploy. The four pre-existing script errors are untouched and still need a decision: two of them (`italic` should be `italics` in the docx runs) would change report output, so they are Kaycee's call, not a silent fix.

**Shipped 2026-08-24.** Migration applied, code pushed (`d4c20dc`) and deployed to production. The Supabase env vars were already present for Production, so nothing had to be added. Bryan's chart verified live end to end: 200 with the privacy headers, byte-identical 1,804,552-byte payload, popups pulling his report text, unknown and malformed tokens 404. Note that the previous production deployment (May 29) had been in an Error state, so this push also restored the site itself.

**Domain: a subdomain, not the apex.** The apex was attached to the Vercel project first, and pointing it would have been a mistake: `delphihd.com` already serves Kaycee's live Wix website (the apex redirects to `www.delphihd.com`, title "Home | Delphi Human Design"). Repointing the apex A record at Vercel would have taken her site off her own domain. Caught before any DNS was changed; the apex has been removed from the Vercel project so it cannot be pointed by accident.

Client links live at **`charts.delphihd.com/c/<token>`** instead — Kaycee's call, 2026-08-24, and **live the same day**. The record at Wix is a **CNAME**, host **charts**, value **8795503e42a0869e.vercel-dns-017.com**. Wix warned it could take 48 hours; it resolved and the certificate issued within minutes. Verified after the change: the chart serves over HTTPS on the subdomain, unknown tokens 404, and `delphihd.com` and `www.delphihd.com` still return her Wix site unchanged. `delphi-woad.vercel.app/c/<token>` also keeps working, so a link sent before the switch never breaks.

**Lesson.** Check what a domain is already serving before attaching or pointing it. A registrar record looks like config; on an apex it is the whole business's front door.

**Open.** No cost note: no Claude calls on this path; storage is a fraction of a cent per chart.

---

## Astrology view on the client chart (2026-08-27)

**The endpoint was there all along.** Natal astrology lives at
`GET /v240815/astro-data`, a different API version from the Human Design
`/v221006/hd-data`. Probing for it under the HD version returns
`{"error":"API endpoint not found"}`, which is how two separate sessions
concluded the subscription did not include it. It does. So does the
relationship chart, at `/v221006/hd-data` with `date[]`, `timezone[]` and
`relationship=1`. **Read the vendor's docs at https://bodygraph.com/docs before
concluding an API cannot do something.**

It returns 14 planets with sign, degree, element, modality and house, all twelve
cusps, ~50 aspects with orbs, the angles, and a rendered wheel.

**We draw our own wheel.** The provider's wheel draws every glyph and number as
a vector path rather than text, so its typography cannot be restyled and it
reads heavier than the brand. `scripts/astro-wheel.ts` draws from the same
numbers in Montserrat and `#845095`. Nothing on it is derived or estimated.

**Coordinates come from OpenStreetMap, not from the chart provider.** The
provider's `locations` endpoint returns a timezone and nothing else: no
latitude, no longitude, and `hd-data` carries none either. Human Design only
needs the instant, so this never mattered before. Astrology needs the place.

**And a missing coordinate is silent.** `astro-data` accepts a missing latitude
without complaint and returns a chart computed from a default point in the
ocean. For a 6:29am Utah birth that put the Ascendant in Sagittarius instead of
Cancer and moved every planet into the wrong house. `lib/astro.ts` now throws
rather than letting that through, and geocodes are cached in
`.cache/geocode.json`.

**The node names are misleading.** `Mean_Node` and `True_Node` come back exactly
180 degrees apart on every chart, which is the node axis, not the one degree
that separates a mean from a true north node. Checked against the Human Design
North Node, which we compute ourselves, on four charts: `True_Node` matched to
two decimals every time and `Mean_Node` was opposite. **`True_Node` is North,
`Mean_Node` is South.** Verify against HD before trusting a name in this API.

**The sign copy is Kaycee's.** The provider's zodiac text is written in the
second person for someone with that Sun sign, so used as a hover it tells every
client they are all twelve signs. Hers is in `SIGN_NOTE` in `lib/astro.ts`,
written about the sign rather than about the reader. Nine charts went out with
the provider's text before she caught it.

**Open.** No cost note: no Claude calls on this path, and charts are unlimited
on her subscription.

---

## Runs must outlive the dashboard (2026-08-27)

The form spawned `add-client` as a child of the server, so reloading the server
killed the queue. On 2026-08-27 a reload to pick up a dashboard change did
exactly that, thirty seconds after a three-client batch started: the report
already in flight finished, because those are detached, but nothing advanced the
queue and the dashboard showed "waiting" for ever. The run was gone and nothing
said so.

Runs are now their own process writing to `.cache/runs/<id>.log`. The server
follows that log for progress instead of a pipe, picks live runs back up on
startup, and closes out any that ended while it was down. **A run is current
only while its process is alive**; that is the only test, because a job from
before this change has no log to follow and would otherwise read "running" for
ever.

Verified by restarting the server repeatedly during live batches, including
Kaycee's own test run.

---

## The source library is never filtered (Kaycee, 2026-08-27)

**Non-negotiable. Do not strip, trim, or filter the source material before it
reaches the model, for any reason.** She has been down this road before and the
answer is settled.

Recorded because it is an attractive-looking idea that will occur again. 309 of
the 384 line-level chunks carry exaltation and detriment prose naming the fixing
planets, because that is how Ra's line material is written. When the model writes
about a fixing on a placement that carries none, the library sitting in the
prompt looks like the culprit, and "just don't send that passage for neutral
placements" looks clean. It is not on the table.

**And the measurement does not support the theory anyway.** Attributed at
paragraph level across 33 reports: of 650 fixation mentions, 88% sit in a
paragraph about a placement that genuinely has a fixing, 10% about one that does
not, 1% floating. The model is not mostly riffing on phantom fixing planets. It
is talking about real fixings two and a half times more often than it needs to:
211 fixings across the roster, 518 mentions.

So the levers are on the output side, where they belong:

- `fixation-over-mentioned` — hard, caps mentions at one per fixing in the chart.
  Removes 307 of 518 mentions roster-wide and loses no fixation. Proportional per
  chart, because charts carry between 2 and 13 fixings and an absolute ceiling
  would suppress real ones on a heavy chart (Lisa has 13).
- `fixation-claimed-without-fixing` — hard, catches the 10%: a fixing state
  claimed on a placement that has none.

---

## Conjunctions on the chart: shown in full, written up in part (2026-08-27)

The stats panel lists every gate holding two or more planets on the same side.
The Planetary Overview only writes up the ones its source material covers, so on
Kaycee's chart five conjunctions are listed and three have prose. The other two
open the gate library instead of opening empty.

**That fallback is deliberate. Do not hide the unwritten conjunctions.** They are
real features of the chart and Kaycee wants them visible; what is missing is the
astrology material to say what they mean, which is hers to gather. Kaycee,
2026-08-27: "I'm sure they have impacts, but I'll have to dig through the
astrology literature to identify them. Good enough for now."

---

## The final pass: report-wide rules get a second look (2026-08-30)

Each report builder already validated section by section and retried what that
section broke. Two failures could survive it by construction:

1. A report-wide budget rule is broken by no single chapter. `fixation-over-mentioned`
   caps mentions at one per fixing; each chapter adds two or three, all defensible
   alone, and only the total crosses the line.
2. An issue is keyed by the sentence that tripped it. Once a count first goes over,
   that sentence stops looking new, so the delta filter treats it as already handled
   and stops retrying while the number keeps climbing. On Meelad's Foundation it fired
   once and went quiet from ten mentions to twenty-three.

So after the whole report is assembled it is validated again, each surviving hard
failure is traced to the chapter carrying it, and those chapters are rewritten with
the whole-report context the per-section loop never had. Two passes, then the report
publishes flagged. Kaycee, 2026-08-30, on the retry ceiling: "two retries to publish
and flag so it doesn't get caught in endless loops."

A budget rule is spread across every chapter that spends against it, not dumped on
the heaviest one. Trimming only the heaviest does not reach the cap: Meelad's Centers
chapter held 16 of 23 mentions and cutting it to its proportional 6 still left 13
against a cap of 9. Each contributor is given its own share instead.

A pass is kept only if it lowers the hard-failure count, so the final pass can never
hand back something worse than it was given.

Measured on a Meelad Foundation: 5 hard failures to 1, three chapters rewritten,
$1.97 against $1.30 without, 33 minutes against about 20. Only failing reports pay it.

## Rollback copies and the chart change log (2026-08-30)

Publishing writes to one fixed address per client, so before this there was no way
back from a bad build except regenerating the report. Every publish now keeps the
version it replaced, five deep, and `--rollback` lists them and restores one. Each
publish also writes a line saying what moved: the report prose, the page around it,
or both. It reads out on the dashboard's Changes tab, because Kaycee asked for it
where she already looks rather than in a file: "That's easier for me to understand."

## Naming the definition type is enough (2026-08-30)

`definition-not-cited` required the canonical label verbatim inside the Definition
section. The labels end in the word "Definition", and prose that reads well does not
repeat it, so two correct reports failed on the same day: Sarah Marie's said "Triple
Split means the defined centers form three separate groups", Michael Jackson's said
"This chart has no defined centers. Every center is open." The only way to satisfy
the rule was to write the label as a label, which produced "The No Definition means
there is no fixed internal frequency."

The rule now requires the type to be named and treats the trailing "Definition" as
optional. The Reflector case is listed separately, because stripping the word from
"No Definition" leaves "No", which would match almost any sentence. Kaycee confirmed
both sections were correct: "Yes to the definition thing... They are correct."

This rule was not new and was not caused by that day's work: it has fired seven times
since the Phase 4 build, in May, June twice, July, and twice on 2026-08-30, when three
reports were generated in one day.

## Chart emails send from a subdomain, not the root (2026-09-09)

A chart made through the website used to exist only as a link in whichever tab made
it. Close the tab at an event and a stranger has lost the thing they just handed
their birth details over for. Chart emails now go out through Resend.

They send from `chart@send.delphihd.com`, not `delphihd.com`. A domain gets one SPF
record and Kaycee's already points at Google Workspace, so a second sender on the
root would have put `hello@delphihd.com` at risk. Records on `send.delphihd.com`
cannot touch her actual mail. All three (DKIM TXT, two SES CNAMEs) were added in the
Wix DNS panel and verified the same afternoon; the apex was never touched.

Replies go to `hello@delphihd.com`. The sending subdomain only sends, so without
that, anyone answering their chart email would have been talking to nobody.

Mail is never fatal: `sendChartEmail` returns whether it went and does not throw. A
chart that exists must not be undone by a mail server having a bad afternoon.

## Sync one database at a time (2026-09-13)

**Decision (Kaycee).** The Notion sync can run a single database:
`npx tsx scripts/sync-notion.ts --only "HD Types"`, or from the dashboard's
heartbeat bar (pick a database, Sync this one). It runs on the Mac, not in
GitHub, and takes a minute or two instead of half an hour. Kaycee: "I would love
to be able to just sync one database to avoid timeouts."

**How it stays safe.** Only the ticked row of that name in the HD Database
Directory is walked. Only that kind is replaced in `chunks`, under the same
guard as a full run (a thinner batch is refused, nothing changes). The
completeness guard compares against that kind's last copy only, and the local
`.cache/chunks.json` keeps every other kind as it was. First run, HD Types:
5 rows landed whole, the table still held 861 rows.

**Also 09-13.** Types gained `Delphi Strategy Basic` and `Delphi Frequencies
Basic` (Kaycee's go-ahead), read by the chart's Strategy and Frequencies cards.

## Delphi Basic everywhere, one hover rule (2026-09-13)

**Decision (Kaycee).** Her Delphi Basic columns are the client text on the chart;
The Definitive Book's Keynote, Function and DBHD Description no longer appear or
ship in the page. The rule for every view and list: hover shows a tip with the
Delphi Basic, click pins a card, and the card carries the person's own report
text when they have one. Tick-box lists: the box switches, the name pins.

**What reads what.** Gates, channels, crosses (matched on the four gates in the
Crosses `Cross` field), planets, profiles, profile lines, authorities (Ego is
Ego Manifested or Ego Projected by Type), variables (PHS notation), circuits
and circuit families, quarters, types: `Delphi Basic`. Strategy and
Frequencies: Types `Delphi Strategy Basic` and `Delphi Frequencies Basic`.
Centers: `Themes` plus the three Delphi state fields. Channel Types keep
`Description` (no Delphi column; Kaycee: fine as is). "Split Definition" gets no
text until simple and wide split is wired.

**Variables.** Cards, the panel and hovers show every piece of the Foundation
header (color, arrow, mode, variant, tone, Transference or Distraction), built by
lib/chart/variables.ts, each piece with its own text from the new HD Variable
Components database (108 rows: the four variables, 24 colors, 48 variants, 12
tones, 8 arrow modes, 6 Transference, 6 Distraction). Drafts written 09-13,
Reviewed checkbox per row for Kaycee. Digestion color 4 is Touch, not Taste
(lookup corrected; the Foundation headers change with it). Motivation and
Perspective sharing the same six variant pairs is correct (Kaycee's matrix).
Determination is labelled Digestion everywhere on the chart.

**Chart changes.** Mandala view renamed The Wheel; circuit colours by family
(Individual blues, Collective greens, Tribal orange and red, Integration
purple); circuitry toggle on the bodygraph and The Wheel; circuit family totals
and readable zeros; pills colour-coded on gates, channels (type colours) and
centers (function colours), white text on deep colours; body-part associations
on centers switched off until Kaycee corrects them. HD Circuits gained family
rows Individual, Collective, Tribal (drafts).

**Copy.** Tooltips rewritten and approved. Removed: the "Ask Kaycee" subscription
line on free charts, hover instructions, failure explanations, the line-number
help, the quarter stopgap. Her name never appears in client text.

## Two guards that exist because of today (2026-09-13)

**The copy check was blind.** It skipped any string containing a tag, an HTML
entity, a semicolon or a colon, which is how "Ask Kaycee" and a dozen other
unapproved lines reached client charts with every check passing. It now reads
text as a client sees it (tags stripped, entities decoded), ignores terminal
messages, and fails outright on "Kaycee" in client text.

**A page script can break silently.** The chart page is one template literal, and
backslashes inside it vanish. A regex that was valid in the editor arrived as a
syntax error and stopped every hover on the sandbox chart. `publishChart` now
parses every page script first and refuses to publish on failure. Inside the
page template, never use a backslash; split strings by hand.

## Sync one database, the gotchas (2026-09-13)

Dashboard: pick a database, Sync this one. A database must have Sync to Delphi
ticked and, for a new one, a KIND_MAP entry. After a sync, a chart rebuild reads
the chunks table, not `.cache/chunks.json`. Browsers can hold an old chart page:
verify a republish with a fresh URL or a no-cache fetch before concluding a
change did not land.

## Chart links never say Not found (2026-09-13)

A momentary database or storage error on /c/<token> came back as a bare "Not
found" with nothing logged; two live links did it during the 09-13 checks. The
route now retries each read twice, logs a lasting failure with its reason, and
shows "Chart could not be opened. Please try again." (Kaycee approved) in brand
colours. Unknown and revoked links get the same page, so it never reveals
whether a chart existed. The copy check now covers the link route.

## Charts never depend on the laptop (2026-09-13)

Two charts made through the website on 09-13 drew The Wheel with no hexagrams:
the server cannot read `~/Desktop/Delphi Brand Assets`. The 64 hexagrams, the
logo, the know thyself mark and the tab icon now ship in `assets/` with the
fonts, and are traced into the server build. Nothing in chart building reads the
Desktop. Kaycee: a missing picture must never be the reason a chart cannot be
made, so a missing image is logged and the chart still builds; the push check
(`scripts/copy-check.ts`) refuses any change that loses one from the code. The
docx report renderer still reads brand assets from the Desktop, which is fine
because reports are only run on the Mac.

## Public Figure charts (2026-09-14)

Kaycee wants public figures' charts for teaching and for content readings, starting
with Ra Uru Hu for the workshop's Origins page. She named the tag "Public Figure"
(not "Celebrity"). A public figure is a funnel chart with `source = "public-figure"`,
no account, no email, `visibility = "public"`, and a live link. Added with
`scripts/add-public-figure.ts` (name, date, time, place), which mirrors the website
form: the place goes through the provider's own list so the timezone always casts.
The dashboard labels them Public Figure and leaves them out of the people count, like
the sandbox. No event room pulls them (the workshop deck selects by event source).
`republish-all.ts` rebuilds them with everyone else. Ra Uru Hu: 1948-04-09 00:05,
Montreal, token 5f2133fe9c7aaceee745718497f5b3d1.

## Workshop Stage switches in the chart builder (2026-09-14, not yet committed)

The Stage opens attendees' charts from the workshop folder and needs to drive them
(build a chart design first, a pair for Conditioning, Origins highlights, first
names and no birth details on the big screen). A browser will not let a page reach
into a chart opened from the Desktop, so the chart page itself carries small switches
that run only when opened from the laptop (`file:` or localhost) with `#stage-build`,
`#stage-cond`, `#stage-view` or `#origin-view`. A live link never runs them. Kaycee
approved this on the condition that live charts do not change: no existing chart has
been republished with them. Ra Uru Hu's new public figure chart was the first page
published from this builder and carries them, switched off as on any live link.

## 2026-09-17 — A cross is its angle, its Personality Sun and its four gates

**Decision.** The Incarnation Cross text on a chart is found by the cross's angle,
its Personality Sun and its four gates, never by the gates alone. Fifty quads in
the Crosses database are two crosses, a Juxtaposition and an angled one, so keying
on gates alone let one overwrite the other: on 09-13 the cross hover was wired to
her Delphi Basic and twenty charts began reading another cross's words. Lettie
Crausby's Left Angle Cross of Cycles read the Juxtaposition Cross of Ambition.

**Guarded three ways**, because prompt-free rules leak the same way copy rules do:
the key cannot collide, the builder prints nothing when the page it lands on is not
the cross the provider named, and `publishChart` refuses outright rather than
publishing a chart whose cross text is about a different cross.

**Her data, corrected with her.** Fifteen Cross fields had their gate pairs read
across instead of down (Ra's pages print the four gates in two columns). Five more
have a wrong gate rather than a wrong pairing and are still open: JC of Possession,
JC of Empowering, JC of Oppression, JC of Bargains, LAC of Endeavor. Two pages are
the same cross written twice, and RAC of the Maia 1 has no gates; both are left
alone at her request ("dont delete anything").

**A daily check** over all 194 cross pages runs in the 5 AM health report: it fails
on gates that do not pair up, on a Personality Sun that is not the gate the entry
leads with, and on two different crosses that would land on one key.

## 2026-09-17 — Variations: a chart's birth day as the charts it holds

**Decision.** Every chart carries a Variations view, between Individual and
Transit, showing one card per stretch of the birth day where the reading changes.
Cards carry the bodygraph, Type, Profile, Authority, Definition and channels, with
anything that changed from the card before in purple. Opening a card adds the
Incarnation Cross, the centres and both placement tables, where a different gate
takes a purple pill and a different line a gold underline.

**Cast on first open, then kept.** `/api/variations` casts the day (about ten
seconds, roughly eighty provider calls) and keeps the answer in storage beside the
charts, recast only when the birth data behind the chart changes. The website form
and republishing stay as fast as they were.

**Only an exact chart marks its own card.** An unknown or approximate time has no
"Your chart" to mark, because its recorded time is a placeholder.

## 2026-09-20 — What holds all day is drawn as hers

**Decision.** On a chart whose birth time is not exact, only what actually changes
across the day is drawn as unfinished. Kaycee, on Sabrina Carpenter's 25 and 4:
"I would expect to see that any defined elements that are consistent across the
whole day would be defined on the working chart."

Four rules, each of which was wrong before:
- A planet that changes line has not changed gate. Design Earth reading 4.4 then
  4.5 leaves gate 4 hers.
- A gate a steady planet holds all day is hers even if a fast planet also wanders
  through it.
- Each leg is judged on its own side, so her design 25 is solid while her
  personality 25 stays open.
- A centre defined at every hour is defined even when a different channel does the
  defining early and late, which is how her Ajna, wired by 23-43 throughout, was
  being drawn open.
- A channel with one certain end keeps that end: the 4 side of her 4-63 is red and
  only the 63 side is open.

## 2026-09-20 — Public figures' birth times, named without a new field

**Decision.** A public figure's time comes from the astrology databases, and the
funnel says so in the Birth Time column, derived from the chart being a public
figure. An `astrodb` value was added to `time_accuracy` first and then reverted:
Kaycee asked why a dashboard label needed a database change, and it did not. The
charts table keeps its four answers.

## 2026-09-28 — The daily transit report runs in the cloud

**Decision.** Generation moves off her Mac to GitHub Actions, at six in the morning
Mountain all year: both UTC hours are scheduled and the one that is not six in
Denver stops at the first step. Vercel is not an option at about eighteen minutes a
run, the same reasoning as the Notion sync.

**Why.** The report only existed if the machine was awake, and it ran from whatever
code that copy held. On 09-28 that copy was nine days old because the nightly pull
had been refusing to run since the 17th.

**Delivery, three ways.** Storage keeps the day; `/t/<date>` serves it behind a key
held in the environment (`TRANSIT_LINK_KEY`), noindex, no-store; and a LaunchAgent
on her Mac collects anything missing into HD Reports → Transits every hour, so
Evening Echoes and the health check read the folder they always have. The run's own
output is kept as a GitHub artifact for fourteen days.

**This edition is private.** It names her roster and reads their charts. The public
edition for the blog is the same day with the people taken out, a separate render,
and is not built.

**Blast radius noted at the time:** Evening Echoes and the 5 AM health check both
read that folder and keep working through the collector; the report's own library
now comes from the database into `.cache/chunks.json` on the runner; the brand logo
lives in the repo so a cloud render is branded.

## 2026-09-28 — A short answer from the model is a failure, not a result

**Decision.** The transit report asks again for any synthesis that comes back
empty, twice, and names what is still missing. On 09-28 the model returned 17 of 25
and the published report carried three gate popups with nothing in them.

## 2026-09-28 — The Stage switches are committed

**Decision.** The workshop deck, the Stage, the Living Mandala tables, the light QR
card, the worksheet and the chart builder's local-only Stage switches are in the
repo. They had lived only on her Mac since the BFKI workshop, which is why the
nightly pull had refused to run since the 17th. The switches still only wake on a
`file:` page or on localhost, so a published chart behaves exactly as before.

## 2026-10-03 — A chart with a section missing is not published at all

**Decision.** The chart builder refuses to publish a page that is short a
bodygraph, a mandala, an astrology wheel, placement tables or the panel, and a
failed astrology cast throws rather than logging and carrying on.

**Why.** Jim Jones' chart was wanted for its astrology and shipped without it:
the provider does not know a place called Lynn, Indiana, the cast failed, and
the build logged the failure and finished the page anyway. Kaycee: "DON'T EVER
SERVE ME A CHART WITH A FUCKING SECTION MISSING AGAIN." A chart that is missing
a section is worse than no chart, because it looks finished.

**Blast radius.** Every path that builds a chart, which is all of them: her own
publishes, the website form, the public-figure script and now the dashboard. A
place the provider cannot resolve is now a refusal with a reason instead of a
quiet hole.

## 2026-10-03 — The Ascendant sits at nine o'clock on every astrology wheel

**Decision.** `WheelAnchor` defaults to `ascendant` in `scripts/astro-wheel.ts`
and at every call site: the chart page, the saved image, and both sides of the
relationship wheel.

**Why.** Kaycee: "Can we adjust the astrology charts so that the ascendant is
always at 9:00?" The wheel could already do it. The default was the fixed-zodiac
anchor, chosen so two sets of planets would land on comparable positions in an
overlay. That reasoning was about overlays; reading houses is what the wheel is
for, and the houses are only in their familiar places when the rising degree is
on the left.

**Blast radius.** Every astrology wheel drawn from now on. Charts published
before today still carry the Aries-anchored wheel baked into their page and will
show it until they are rebuilt, which is hers to say.

## 2026-10-03 — Charts are made from the dashboard, not from a terminal

**Decision.** `New chart` on the dashboard, posting to `/api/admin/chart`, which
is gated on `public.delphi_admins`. Name, place from the provider's lookup, date
and time, then the four funnel columns as selectors: how they got here, birth
time accuracy, tier, and who can see it. Choosing who it is for pre-sets the
usual tier and visibility for that kind of person; both stay editable.

**Why.** Kaycee: "can you just make me a widget on the dashboard with a chart
creator so I don't have to deal with this kind of bullshit every fucking time I
need a chart?" A chart she wanted for herself meant a terminal:
`add-public-figure` for a famous person, `make-sandbox-charts` for a test, a
hand-written insert for anything else. None of it reachable from a phone, and
none of it at all with the laptop shut.

**What this is not.** It is not a replacement for `add-client.ts`. That script
takes a real client the whole way: roster entry, folder, Foundation and
Planetary Overview, chart, link, Notion row. The dashboard makes a chart and
files it in the funnel, which is what she needed for a public figure, a test, or
somebody who walked in at an event.

**Not the public route.** `/api/chart` is the website form and carries rate
limits, account creation and an email on the end. None of that belongs on a
chart she is making deliberately, so this is its own route. Both call the same
`runBuilder`, so a fix to one chart is a fix to every chart.

**Cost.** No Claude call. One provider place lookup, cached a day, and one chart
cast, which is what the chart would have cost from the terminal.

**Blast radius.** New rows in `charts` and `client_charts` only. The scripts
stay where they are; nothing was removed.

## 2026-10-03 — Nothing asks her Desktop whether a report exists

**Decision.** The Evening Echoes wrapper and the 5 AM health check read storage,
not `~/Desktop/HD Reports`. `scripts/run-evening-echoes.sh` no longer gates on
anything; `scripts/evening-echoes.ts` asks storage both questions (is today's
Echoes already published, and is there a morning report to echo) and exits
quietly on either. `lib/report/verify.ts` gained `verifyReportBody`, the same
verdict from the report's text rather than from a file on disk.

**Why.** Generation moved to the cloud on 09-28 and the Desktop collector was
switched off on 10-02, because Kaycee: "I don't want it on my desktop, that was
the whole damn point of moving it online." Three things were still looking
there. Evening Echoes skipped every evening from 10-02 with "no morning report;
nothing to echo" while the report sat in storage, and the health check reported
the morning report missing every morning while it was complete. A check that
cries wolf daily is worse than no check.

**Also.** The LaunchAgent check no longer looks for `com.delphihd.transit-report`,
which has been parked as `.plist.off` since the job moved to GitHub Actions.

**Not backfilled.** Evening Echoes for 10-02 was not rebuilt: it searches the
news of the last twenty hours, so a late run would file today's news under
yesterday's date. The gap stands as a gap.

## 2026-10-03 — The client reads are filed by the cloud run, and catch themselves up

**Decision.** `scripts/push-transit-reads.ts` runs as a step of the GitHub
Actions workflow, reading the day's report out of storage (`--from-storage`)
rather than off a disk, and `--catch-up` files any other published day whose
reads were never filed. A new health check watches the gap: yesterday's reads
for the whole roster, or a failure with the command that fixes it.

**Why.** The push lived only in `scripts/run-transit-report.sh`, the wrapper the
LaunchAgent ran, and was left behind when the job moved to the cloud on 09-28.
The reports kept arriving and every chart's transit view kept showing the last
read her laptop had filed. Kaycee, 2026-10-03: "everything should still function
the same, all we did was move it from my laptop to online, I never said to stop
publishing the syntheses."

**The lesson, written down.** Moving a job is not moving a script, it is moving
every step that script did. The wrapper had three jobs in it: generate, verify,
push. Two came across. Nothing watched the third, which is why a missing step
took five days to be noticed, by her.

**Backfilled.** 10-01, 10-02 and 10-03, all 37 of the roster. 09-29 and 09-30
have no reads because no report was published those days, the late-cron failure
already recorded on 10-01.

**Blast radius.** `lib/transit/reads.ts` gained an optional directory on both
loaders and a `transitsDir()` that honours `TRANSIT_OUT_DIR`; the default is
unchanged, so the chart builder on her Mac behaves exactly as before.

## 2026-10-05 — The transit report fires hours early, off the hour

**Decision.** The workflow's schedule is seven crons, none of them on the hour,
the first at 07:11 UTC: 07:11, 08:37, 09:53, 11:19, 12:41, 14:07, 16:33. The
first to actually run writes the day; the rest stop at "already published" in
about forty seconds. Nothing fires before 07:11 UTC, which is one minute past
midnight in Denver in winter; a minute earlier and the run would rebuild
yesterday.

**Why.** Kaycee, 2026-10-05: "Was I not clear that I want this to run
autonomously every morning? Why do I have to ask every day?" She was clear, and
the schedule was wrong. GitHub's scheduler is not a clock: it queues scheduled
runs, drops them under load, and is worst on the hour, which is when every cron
in the world fires. Measured on this repository, every scheduled run between
10-03 and 10-04 was two and a half to four and a half hours late, and on 10-05
the six o'clock run had not fired at all by 13:41 UTC. So the report arrived at
nine or ten in the morning, or not at all, and she had to come and ask for it.

**Why firing early is free.** The report anchors itself to 12:00 UTC whatever
time of day it is generated (`nowTime = "12:00"` in `scripts/transit-report.ts`,
her own edit). A run at one in the morning produces exactly the same report as a
run at six. So the fix is not to ask GitHub to be punctual, which it will not
be, but to start so far ahead that four hours late is still early.

**Loud, not silent.** The 5 AM health digest now checks TODAY's report and its
reads, not only yesterday's. Under this schedule the day's report exists hours
before the digest runs, so an absence is real, and she hears it from the system
instead of from an empty chart.

**Rejected.** A Vercel Cron pinging a route that dispatches the workflow would
be punctual to the minute, which this is not; it needs a GitHub token stored in
Vercel, and this change needed no input from her. Worth revisiting if the ladder
ever proves not to be enough.

## 2026-10-05 — Five cross entries corrected in Notion

**Decision.** `JC of Empowering` 14/8 | 59/5 becomes 59/55. `JC of Bargains`
47/40 | 5/35 becomes 37/40. `LAC of Endeavor` 21/48 | 54/43 becomes 54/53.
`JC of Possession` 45/25 | 36/6 becomes 45/26. `JC of Oppression` 47/22 | 12/22
becomes 12/11. Each was a single mistyped digit.

**How each was checked, not guessed.** Three independent tests. The two gates in
a pair must be opposite each other on the mandala. The four gates must sit in
the shape every other cross page has, which was measured across all 194 rows
rather than assumed: two opposite pairs a quarter turn apart, 188 of them in one
of two separations. And the page's own `Personality Sun Gate` relation must name
the first gate.

**Bargains was the one with a choice in it.** Its gates said 47 and its Sun said
37, so one of them was wrong. 37 is right: 37 opposes 40, which is the gate
already written beside it, the Sun relation says 37, and Bargains is gate 37's
own keynote. Reading it the other way would mean two wrong fields and a name
that fits neither.

**Not touched.** `RAC of Planning 4` (9/16 | 64/63, an axis belonging to another
cross), `RAC of the Maia 1` (blank, and the Maya family is already complete
spelled Maya) and the duplicate `LAC of The Clarion 1`. Those two extras are
exactly the difference between 194 pages and the 192 Kaycee expects. Hers to
decide, and she has asked for nothing to be deleted.

**The library still holds the old values** until the Notion sync runs, which is
never run without asking her.

## 2026-10-05 — The design chart is a chart, not a ring

**Decision.** The Astrology view gets a Personality / Design switch. Design draws
the design moment as a chart in its own right, on its own horizon, with its own
Ascendant, Midheaven, house ring and aspects, and the panel's placements, houses
and aspects all follow it.

**Why.** Kaycee, 2026-10-05: "I thought we had created a feature in the
astrology module that allowed someone to create a full astrology chart using
their design date, am I crazy? Where did that go?" She was not crazy and it had
not gone: the design chart has always been cast in full and shipped into the
page. Only its planets were ever drawn, as an inner ring on the personality
wheel, which is the bi-wheel convention. The view was the missing piece, not the
data, so this costs no extra provider call.

**How it is drawn.** The design wheel is rendered once at build time into an
inert template and swapped into the live container on request. Every listener in
the astrology view is bound to that container rather than to the glyphs inside
it, so a swap needs no rewiring. Its planets are coloured in the design red the
bodygraph uses, by CSS rather than by teaching the renderer a third kind of
chart.

**A bug this uncovered.** The unsettled marks on the angles and house ring were
applied once at load. Any replacement of the drawn wheel dropped them, which was
already true of the pair's wheel on a connection and would have been true of
this. On a chart with no birth time that meant a horizon presented as fact. The
marking is now re-runnable and runs after every swap, and the design horizon
wears the same marks as the personality one, being exactly as unknown.

**Not republished.** No live chart has been touched. Kaycee, 2026-10-05, on the
Ascendant change: "hold off, we'll be making more adjustments to that section."

## 2026-10-05 — The database is what a chart is; the roster is how one is made

**Decision.** Every chart, roster or website, is rebuilt from its row in
`public.charts`. `scripts/client-roster.ts` becomes seed data for creating a
chart, not the record of what a chart is. `scripts/republish-all.ts` rebuilds
all 81 by token.

**Why.** People can now correct their own birth details from their chart
(`/api/chart/edit`, signed-in owners only), and a correction writes to the
database. Roster charts were rebuilt from the file by slug, so for 37 of 81
charts a correction held until the next full republish and was then silently
undone by the file. Two sources of truth, and the one that wins is whichever
ran last. Kaycee, asked to choose: "1 seems right."

**Blast radius.** The 37 roster charts change where their birth data is read
from. Checked before the switch: every one has a chart row and a link row, and
its date, time and place match the file exactly, so the first run after this
changes nothing. Publishing by token is safe because `publishChart` reuses the
existing `storage_path`, so the file behind a link already in somebody's inbox
is overwritten rather than a new address being created; that trap is what
produced a stray link on 2026-10-05 and is guarded against in that function.

**Consequence to remember.** Editing `client-roster.ts` no longer changes a
published chart. A correction Kaycee makes by hand in the file has to be made
in the database too, or made through the chart's own form.

## 2026-10-05 — The Transit chart type is the hub; all four views cast it

**Decision.** Transit is a Chart Type beside Individual and Relationship, not a
set of controls inside one view. It opens on the current moment with nothing
cast over it, and Bodygraph, Circuits, The Wheel and Astrology each render the
same cast their own way. No view is disabled under it.

**Why.** Kaycee: "We already have a Transit button on the left side control
panel under Chart Type. Basically I want that to be the hub for all transit
work, not extra buttons on the astrology view." The moment, the place and what
the transit is cast over live at the top of the right panel in every view, so
switching view never loses them.

**Default.** The current moment, Transit Only. "Sometimes people just want to
view the transit without interference."

---

## 2026-10-05 — A transit chart is two colours

**Decision.** On the Bodygraph and The Wheel under the Transit chart type, the
sky is teal and the person is black. The design red is not used there at all. A
gate both carry reads teal.

**Why.** Three things can land on one gate and a bodygraph leg has two halves,
so there is nowhere honest to put a third. An outline was tried: a leg is four
pixels across and a 1.6 pixel stroke takes forty per cent of it. A ring on the
gate disc was tried: nobody reads gate discs for this. Kaycee: "let's go back
to two colors... If they want to dig into all of the sides they can do it in
the individual view." The question goes away rather than being answered.

---

## 2026-10-05 — Cycle charts are connections, not transits

**Decision.** Pulling a Saturn Return, Uranus Opposition, Kiron Return or
Second Saturn Return casts it through /api/connection and renders it as a
relationship chart against the natal one.

**Why.** A return is a whole chart cast for the instant it happens and has its
own design side, 88 degrees of solar arc earlier. A transit is the sky over a
chart and has no design side. Kaycee: "these are relationship charts, not
transit charts." The codebase had already reached the same conclusion in a
comment and then not acted on it.

**Note.** cyclesFor had always computed the instants to the second; the builder
was keeping only the day. The instant is converted to the clock at the natal
place before casting, because the provider reads a time as local to the place
it is given. Checked against Maia Mechanics: agrees to one minute on the cycle
and two on its design moment.

---

## 2026-10-05 — Cycle times are UTC; birth times stay local

**Decision.** Cycle and cycle-design moments are displayed in UTC. Birth
details keep the clock the person was born on.

**Why.** Kaycee: "we don't know where the person will be at that time in the
future. Some people move very far away from their birth location." It is also
how Maia reports them. Where a cycle chart is cast changes only the houses and
ascendant: every gate and line comes from a longitude at an instant, which is
the same everywhere.

---

## 2026-10-05 — The South Node is exactly opposite the North Node

**Decision.** The astrology layer holds the nodes as one axis. The South Node
is computed as the North Node plus 180 rather than read from the provider's
Mean_Node field.

**Why.** That field comes back on an exact whole degree every time: 149.000,
158.000, 169.000, 199.000. It is rounded, not computed, and up to a degree from
the true node's opposite. Across 36 charts it put the South Node on the WRONG
LINE in 16 of them, 44 per cent, worst case 0.972 degrees against a line of
0.9375. The provider's own Human Design endpoint has the nodes exactly opposite
on every chart checked, so this is one sloppy field and not its method. The
bodygraphs were never affected.

**Not done.** The provider's aspect list still measures the node from the
rounded value. Kaycee does not report on nodal aspects; recomputing the set is
a larger change than this warranted.

---

## 2026-10-05 — Only signed-in owners may correct birth details

**Decision.** /api/chart/edit requires a session and ownership of the chart.
Somebody holding the link but not signed in is invited to sign in.

**Why.** Every other endpoint takes the chart token as its credential, which is
right for reading and wrong for writing: a link gets forwarded, and a birth
time quietly changed by a stranger would invalidate a written report with
nothing to show who did it. Kaycee: "Definitely only signed in owners." Every
change is written to chart_edits with its old value, so an edit can be read
back and undone.

---

## 2026-10-06 — The two side classes have exactly one owner

**Decision.** Nothing writes `off-s-personality` or `off-s-design` directly any
more. Three things want a side hidden, and each now states what it wants: the
reader's own Personality and Design buttons, the astrology view's habit of
opening on personality alone, and the transit type's cast over one side. A
single resolver works out the answer and sets the buttons from the same answer.
Under a transit the cast settles both sides by itself and outranks the view's
habit, because casting the sky over a side that is not drawn is incoherent.
The side buttons and the cast selector are one question asked twice, so while a
transit is up a click on either moves the other: both sides on is the whole
chart, one off is a cast over the one still showing, and neither is the sky
alone.

**Why.** All three used to write the classes straight onto the body, and the
transit put them back on the way out from a copy taken on the way in. The copy
was taken after the astrology view had already hidden design, so leaving the
transit replayed a state nobody had chosen, and none of the three ever told the
buttons. Kaycee, 2026-10-06: "if cast over the design side is selected ... when
I switch back to the individual type the personality side is still hidden", and
"it takes a few refreshes to get the other side to show back up" — the refreshes
were her clicking a button that was lit while its side was hidden, so the first
click moved it the wrong way. A saved copy of a shared state is always a guess
about who else touched it; resolving it on demand cannot go stale.

**Both bodygraphs.** The side classes already drive the mandala hub through the
same stylesheet rules, so the big drawing and the small one answer to the one
resolver and cannot drift apart.

---

## 2026-10-08 — A connection can be cast against a chart somebody already has

**Decision.** The Relationship panel offers a signed-in reader the charts on
their account, and an analyst their clients' charts as well, as an alternative
to typing birth details. Choosing one casts the connection from that chart's
record: `/api/connection` takes `other=<token>` and reads the birth time, place
and timezone server side. Creating someone new can also save them to the
account, which makes an ordinary chart with its own link, recorded as "I was
told" about the birth time, after the connection is drawn rather than before.

**Why.** Somebody who has already given us a birth time should never be asked
for it again, and a parent moving between their children's charts was the case
that made the picker non-negotiable in the first place. Saving afterwards
rather than first is because casting and publishing a whole chart takes about
as long again as the connection, and the connection is the thing being waited
for.

**The security rule.** A saved chart belongs to the VIEWER, never to the page.
`other=` requires a session and ownership, or an analyst link to the owner, or
admin, which is the same rule /api/my-charts answers by. A chart link is a
public address: without this, holding two links would be enough to cast a
connection between two people who had told this system nothing about each
other. Nothing about the second person is sent to the page either, beyond the
name and birth date already needed to label the option.

---

## 2026-10-08 — The hub is a bodygraph, so the chart type governs it too

**Decision.** The bodygraph in the mandala's hub now paints a connection the
same way the big composite does, from one shared painter rather than two
pieces of code. Leaving the Relationship type puts the hub back exactly as it
was, because unlike the composite canvas the hub is the one drawing every
chart type shares.

**Why.** Kaycee, 2026-10-08: "why would the small bodygraph not match the big
bodygraph? I thought we had settled that in the transit view." It was settled.
What the transit work gave the hub was every gate, ready to light in one
colour, which is all a transit needs. A pair needs something a transit never
did: two people on the same gate at once. The hub turned out to already have
the geometry for it, a full-width leg and a half-width overlay per gate, so
nothing had to be invented and no colour rule had to be chosen.

**Three things were in the way, all of them small and all of them old.** A
gate held inside a DEFINED channel is drawn by the channel shape, so its own
leg was never tagged and nothing could ever paint it: gate 60 lit for the
partner on the big drawing and could not on the hub. Tagging is now done for
all 64 gates rather than only the ones the person lacks; an unclaimed leg is
still fill:none and still invisible. The stylesheet also hid the hub's
unclaimed legs outside a transit, which hid the partner's gates along with
them, so that rule now lets a connection through as well.

---

## 2026-10-08 — A variation is a preview until it is saved

**Decision.** The Variations chart type offers the Bodygraph view only; Circuits,
The Wheel and Astrology are greyed out, and switching to Variations from one of
them drops to the Bodygraph. Selecting a variation puts it on the stage and the
header block switches to that variation's own Profile, Type, Authority,
Definition and Cross. Saving one makes an ordinary chart with its own link,
named `<Person> HH:MM` by default and editable first, in a window of its own
that then opens the new chart.

**Why.** Kaycee, 2026-10-08: "All views except for Bodygraph should be greyed
out when Variations is selected, if someone wants to explore a timepoint more
closely they can save that chart." A variation is a reading of one moment of
the birth day, not a chart this page holds: there is no wheel, no astrology and
no circuitry cast for it, and pretending otherwise would mean drawing things
nobody computed. Saving is the door to all of it, because a saved variation is
a chart like any other.

**The header follows the stage.** A variation with a different type under a
panel still reading the birth chart's is the same mismatch as a tooltip
answering out of the wrong chart, which is the fault this whole chart has been
chasing all week. The cards behind those fields go quiet while a variation is
up: that writing is the chart's own report and is not about the variation.

**Capitalisation.** Buttons, headings and field labels are Title Case. Kaycee,
2026-10-08: "remember to capitalize so Save this variation becomes Save this
Variation, Chart Name becomes Chart Name, etc." Whole sentences stay as
sentences.

---

## 2026-10-10 — Chiron from NASA Horizons, Lilith from the provider's longitude

**Decision.** Astro-cartography draws Chiron's lines from its right ascension
and declination as given by NASA JPL Horizons (geocentric, apparent, one lookup
per instant, cached on disk), and Lilith's from the provider's own ecliptic
longitude with its latitude worked out on the mean lunar orbit (inclination
5.1454 degrees about the mean node, Meeus ch. 47). Code: `lib/horizons.ts`,
`lilithEquatorial` in `lib/astrocartography.ts`.

**Why.** Kaycee, 2026-10-10: "we do need their lines too. Are you sure we
don't get that data through our api?" Checked: neither the astrology endpoint
nor the HD endpoint returns declination, latitude or right ascension for any
body; ecliptic longitude only. astronomy-engine, which supplies every other
body, has neither Chiron nor Lilith. Drawing them flat on the ecliptic was the
third option and was rejected: on her chart it would move Chiron's ASC line
198 miles and Lilith's 240 miles at 40N, most of a grade band.

**Checks.** Horizons' Chiron converted back to ecliptic longitude agrees with
the provider's Chiron to 0.4 arcminutes. Lilith starts from the provider's
longitude on purpose, so the map agrees with her charts: the textbook mean
apogee differs from the provider's by 7 arcminutes, which a latitude worked out
from either barely notices. Her natal Chiron sat 3.2 degrees below the ecliptic,
her Lilith 3.6.

**Cost.** Horizons is free and keyless. It is the second outside service the
chart pipeline calls besides the provider, after OpenStreetMap geocoding.

---

## 2026-10-10 — Astro-cartography: what was decided building the preview

All Kaycee's calls, in a standalone preview on the `astrocartography` branch
(`scripts/astrocartography-preview.ts`); none of it is on the live charts yet.
The detail and the measurements are in `docs/ASTROCARTOGRAPHY_PLAN.md`.

- **Bodies.** The thirteen, each switchable; Earth and both Nodes start off.
  Chiron and Lilith have their own switches, off to start, as the live charts.
- **Parans are in**, as solid bands with a 1 degree orb (confirmed).
- **Coastline** world-atlas land-50m, borders from countries-50m, cities
  from Natural Earth. All public domain; no credit line on the map.
- **Place search** uses the provider's own place list, not GeoNames, because
  GeoNames would need a credit on the map. Coordinates for a chosen place come
  the way a birthplace's do (`locate()`). On the live site it needs a sibling
  of `/api/places` that returns coordinates.
- **Grades** Strong within 300 miles, Moderate to 500, Mild to 700. Parans
  graded within the 1 degree orb by thirds. Proposed by us, accepted by her.
- **Find My Places** lets the person choose the planets. Nothing labels a
  planet good or bad: "I'm trying to resist telling them that certain planets
  are always good or always bad." A Latitude Limit, starting at 60 degrees,
  because across 12 charts 56% of top matches lay beyond 60 degrees against
  5% of cities.
- **Relocated chart** cast by the provider for the birth instant at the new
  coordinates (`getAstro` gained an optional `coords`). Personality and
  design each on their own relocated horizon, and both together.
- **Gates on relocated angles** shown, with any match to the person's own
  activations marked once in gold. Shown as plain tables, not pills.
- **Next features go to the live charts**, not the preview: transits on the
  map, relationship map, place report, local space. They must work within the
  existing chart code.

## 2026-10-11 — The World: every decision taken building it

These are Kaycee's calls from 10 and 11 October, from the preview through to the live charts. They follow on from the 2026-10-10 preview entry above. The detail, the measurements and the history are in `docs/ASTROCARTOGRAPHY_PLAN.md`. The code is `assets/world/world.client.js`, `assets/world/world.css`, `lib/world*.ts` and `lib/astrocartography.ts`.

**Name and place.**
- It is called **The World**: a view on every chart with an exact birth time ("document" or "told"), beside Bodygraph, Circuits, The Wheel and Astrology. "Told is fine for a map."
- A chart carries only its own sky (about 8 KB). The page draws the lines and parans itself. The coast, borders and cities are one shared file (`public/world/world-v1.json`), fetched once.

**How it draws.**
- Line styles: ASC solid, DSC dashed, MC a dash pattern, IC dotted.
- Glyphs sit outside the frame, travel with zoom, and are spread out so none overlap.
- Personality lines are ink and Design lines are the design red.
- The map is grey on white. Hovers and pins are solid gold, never a glow.
- Parans are solid bands with a 1 degree orb.
- Earth and both Nodes start off here without being turned off in the chart's other views. Chiron and Lilith start off.
- Tooltips do not zoom with the page. The stage keeps the controls in view when zoomed.
- Faint country borders. Cities appear as you zoom, most important first.

**Places.**
- Clicking a place lists the lines within 700 miles and the parans within the orb, graded Strong (within 300 miles), Moderate (to 500) and Mild (to 700). Parans are graded in thirds of the orb.
- Search uses the provider's own place list, so the map carries no outside credit.
- Pinning a line shows her Delphi Basic for the planet and names the angle. Her own words for each planet on each angle are still to come, and she writes them.
- The relocated chart is a fold-out, closed to begin with. It gives each side's angles with their gates (gates she carries in gold, as plain tables, not pills), the planets that change house, and a View Chart wheel with Personality, Design and Both, hovers and Save Chart Image.
- Saved places, Compare Places, and Save As PDF reports for Find My Places and Compare Places, each with the map image and its dates.
- Find My Places: the person chooses the planets, a Continent filter, and a Latitude Limit starting at 60 degrees. It lives in the right panel, and choosing a city drops a dot on the map. It never says a planet is good or bad.

**On the live chart.**
- Personality, Design and Show live in the chart's own left panel. Lines, Angles and Parans stay on the map.
- The toolbar has two rows: city search and Find My Places, with zoom on the right; then Lines, Angles and Parans.
- The chart's own Save Image and Reset serve The World as well.
- The person's name sits over the map, as on every view.
- In The World, the right panel puts the date picker or the people buttons first and Find My Places under them. Between You, Side by Side, Placements, Centers and Swap Perspective are hidden there.

**Transit.**
- Transiting bodies' lines against the natal sidereal time, so they answer "where on Earth is this transit on my angles".
- Teal, with lighter teal for the design side. Transit Only shows the sky alone, and the transit Moon has its own switch.
- The date picker drives it. Orbs are 1 degree, 3 for the Sun and Moon.
- A place gets Upcoming Transits: a year of transits to its relocated angles, with dates within orb and the exact moments.

**Relationship.**
- Both people on one map. The first person is purple, with light purple for design. The second person is teal, with light teal for design.
- Find My Places offers both modes: "Each Person" (somewhere good for both) and "Combined".
- If the second person's birth time is not exact, the map shows the first person only and says why.
- The people buttons take either person off the map.
- Compare Places for a pair: grade counts per person, each person's relocated chart, and their lines and parans under their own name. Sections fold: Lines open, Relocated Chart and Parans folded.

**Added after.**
- **Place report:** View Place Report on a place gives one page with the map close in, lines and parans with grades, each person's relocated chart, a relocated wheel per side in view (Personality and Design, or just one), and under Transit the year's transits.
- **Local space:** from the birthplace or any place chosen (Local Space From Here, Use Birthplace). Each side has its own switch in the Angles menu, off to begin with. The lines are thin and long-dashed on the same map, and graded in a place's panel. Find My Places keeps to the four angles.
- **On a phone:** controls in rows that swipe sideways, the map at full height sliding sideways, and everything that opens comes up from the bottom. Pinch is handled by the map itself, from a 120px floor so fingers close together still zoom smoothly. The search box is 16px so Safari does not zoom the page.
- **Checks:** `scripts/world-sweep.js` hovers every mark and row in Individual, Transit, Transit Only and Relationship and compares them with the chart's data. It ran 1,176 checks on 11 October with none failing.

**Two things open.**
- Saved places and Compare Places are to become two things: keepers, and a working list for one decision. See the plan.
- Saved places now live in the account's journal when signed in (the entry below).

---

## 2026-10-11 — The journal: one table for everything a person keeps

**Decided by Kaycee:**
- One journal per account, not one per chart.
- Entries are tagged by person, place and date, plus the person's own tags, so they can slice it any way they like. Custom fields start as plain tags.
- Completely private: no admin access, nothing on the dashboard.
- Places saved in a browser move into the account on first sign-in.
- Entries must export to the journaling and editing tools people already use.

**Why one table:** saved places, snapshots of a view and journal notes are the same thing underneath: something a signed-in person kept, tied to a chart. So `journal_entries` holds them all, with `kind` telling them apart. Saved places are its first use. Snapshots and notes add kinds, not tables.

**Why these shapes:**
- Text is Markdown, tags are plain lists, a picture is an ordinary image file in storage, and date, people and place are plain fields. Day One, Obsidian, Notion and Apple Notes all take that, so export is a conversion, not a rebuild.
- `view` holds everything needed to reopen the chart exactly as it was. Saved places and snapshots both need it.
- An entry outlives the chart it was made on: `chart_token` is not a foreign key, and the person's name is kept on the entry. It goes when the account goes.
- A signed-in person who saves a place on someone else's chart link keeps it in their own journal, tagged with that person's name.

**Size:** entries live in the database and are fetched only when a signed-in person opens a chart. The journal browser belongs in the portal, so chart pages grow by a few kilobytes at most.

**Privacy is tested:** `scripts/test-journal-rls.ts` runs in the database as real roles, in a transaction that always rolls back. It checks that people see only their own entries, that an admin cannot read anyone else's, and that a browser that is not signed in gets nothing.

---

## 2026-10-11 — Portal: My Chart, archive and delete; recording chart visits

**My Chart.**
- One stray tap on a radio button set hers to a chart called "test". Choosing My Chart now lives in Manage (Make This My Chart) and asks "Make <name> your chart?" first.
- That chart always sits at the top of the list, gold-tinted.

**Archive and delete.**
- Archive takes a chart out of the owner's list. The link keeps working, and Restore undoes it.
- Delete is "really erased", after a window that says it cannot be undone and offers Download Chart Data first (the chart page with `?export=data`, saved as a PDF).
- `lib/erase-chart.ts` removes the file and every earlier version first, then visit counts, daily reads and the link, which takes the chart row and its edits with it. Owner only. Tested on a throwaway chart.

**Visits.**
- Opens of every chart link, and each view chosen on it, are recorded with the device type only (phone, tablet or computer). No cookies, no IP address.
- Her own opens and her own chart are left out of the counts.
- They show on the dashboard's Visits tab. The point is to steer the mobile work.


---

## 2026-10-11 — Charts on a phone: what was decided

**Background:** most clients open their charts on phones. Kaycee: "I keep telling people it's better in a browser, but I don't think anyone looks at it there." So mobile comes before new features. A view-by-view review (`docs/MOBILE_PLAN.md`) set the list, and she reviewed the result on her iPhone. Everything here applies under 760px only; the desktop layout is unchanged.

**Every view.**
- Chart Type and View are two slim rows.
- Show is one slim row that opens as a sheet from the bottom, with Reset, Save Image and Copy Chart Data inside it.
- Anything that opens slides up from the bottom.
- A gate's details sit along the bottom of the screen at about a third of its height, never over the bodygraph they explain.

**Bodygraph and the placement columns.** This took her four rounds, and the reasons matter.
- They stay columns beside the bodygraph, always on screen. "They need to be columns unfortunately, that's the traditional way that people are used to seeing them."
- The link she teaches with must stay visible: "if someone clicks the gate in the placement table it highlights it in the bodygraph". A sheet and a drawer both broke it and were turned down.
- Delphi's own style, not the competitors'. "We are Delphi and we want our style to stand out." Her screenshots of other apps were an example of the idea only.
  - Headings in capitals, spaced out, in their side's colour, over a rule of the same colour.
  - Every other row tinted lavender.
  - Red for Design, black for Personality.
  - All of it read from the desktop columns, so the two can't drift apart.
- Rows sit close together under the heading.
- The type, the name included, is about half the name's full-width size. "The bodygraph image is SUPER small and it really needs to be the star of the show."
- Harmonious alignment is the standard. Every glyph is drawn at one scale and every row is a fixed grid. "My expectation is that fonts will be of similar styles and sizes and that everything on the page will be harmoniously aligned."
- A tap on a row lights its gate, and a gate lights its row.
- Columns rebuild whenever the drawing repaints: a pair loading, the transit date, Transit Only or over the chart, the people buttons, a side switched off.
- Transit: the combined column keeps Design and Personality side by side, red and black. Under Transit Only, the Transit column sits alone on the right.
- Relationship: one column per person, as the browser version draws it, with PERS and DESIGN in that person's two colours. The names come off the columns; the names over the drawing are coloured to say whose is whose (her suggestion).
- Circuits is a switch on Bodygraph rather than a view of its own.
- Save Image still saves the whole chart, columns and name included.

**The other views.**
- **The Wheel and Astrology:** Safari's own pinch, as the bodygraph has always had. Our own zoom redrew thousands of elements on every finger movement and was "sooo challenging". Her name sits over The Wheel. The blank space around the Astrology wheel is gone.
- **The World:** keeps its own pinch, because the edge glyphs and controls must stay put. During the pinch it moves the picture as it stands and redraws on lift. The pinch counts finger spread from a 120px floor, so fingers held close together still zoom smoothly.
- **Transit:** the date sits just under the chart type, not 740px down the page.
- **Relationship:** the person picker and the people buttons sit just under the chart type.
- **Variations:** in the page under the controls, one variation at a time, swiped sideways.

**Process.** `scripts/type-check.js` runs before anything visual goes to her. It checks fonts, sizes, weights, glyph sizes and centre lines, numbers on one line, row spacing and overlaps. She asked for it "so I don't have to tell you this every single time".

**Traps found:**
- A backslash in a regular expression inside the page script is eaten by the TypeScript template literal. Write such code without regexes.
- The body must never carry a class that a cleanup selector removes. A marker named like the columns could have removed the page.
- A pair's columns are built differently from a single chart's. Check the browser version before assuming.

---

## 2026-10-11 — Report A Problem: the bug hunt, semi-automated

Kaycee: "would it be possible to semi-automate the bug hunt? ... it automatically captures an image of what's on the stage, but also gives a text box." Her decisions:
- Reports go to the dashboard plus an email: "I think this will be more useful ultimately and we both work out of it already."
- The dashboard keeps columns for notes and resolution: "put your project and account manager hat on."
- The link is for everyone.
- The wording as proposed, except the box, which she rewrote: "What happened, and how did that differ from what you were expecting? Please be as descriptive as possible."
- The reporter's account is logged when they are signed in.

**What it is:**
- **Report A Problem** sits under the sessions on every chart.
- Its panel holds a picture of the stage (made as Save Image makes one, so it includes the columns), a box, and Send.
- With the report go:
  - the chart type and view
  - the transit date
  - the device, screen size and browser
  - the site version
  - the page's own errors since it loaded
  - the signed-in account, from the verified session
- The table is `problem_reports`, service role only. Pictures are kept privately at `charts/reports/<id>.jpg`.
- Each report is emailed to hello@delphihd.com, not anyone's own inbox (Kaycee, same day).
- Statuses: New, Looking Into It, Fixed, Not A Bug, Duplicate.

**Working through them:**
- The dashboard's Reports tab has an Open reports card.
- `npx tsx scripts/reports.ts` lists the open ones for a session to work through, with the pictures saved to `.cache/reports/`. Status, notes and resolution are then kept on the dashboard.

Tested on her chart with one report marked TEST. It arrived with its picture and details, and was then marked Fixed with a note.

---

## 2026-10-11 — Storage: staying on the free plan until launch

**What happened:** Supabase warned that the project was past the free plan's storage (1.1 GB). By evening the total was nearly 3 GB, made up of:
- 2.65 GB of rollback copies
- 0.29 GB of live chart pages
- about 22 MB of everything else

**Why the copies grew:**
- Every publish keeps the page it replaces, and we republished all charts seven times that day.
- The clean-up that keeps five copies per chart looked in the wrong folder, so most charts held about nine.
- Every copy was stored uncompressed.

**Kaycee's decisions:**
- Upgrade to Pro ($25 a month) at the official launch, not now: "probably not right now if we can get away with the free version until official launch."
- Keep five copies per chart and clear the rest.

**What was done:**
- Copies are now stored gzipped. A chart page goes from 3.4 MB to under 1 MB.
- The clean-up and `--rollback` look where the copies actually are. The restore had the same folder bug, so some charts could not have been rolled back at all.
- `scripts/tidy-rollbacks.ts` cleared 397 older copies and compressed the 411 kept, taking the copies from 2.53 GB to about 0.37 GB.

**At launch, upgrade to Pro for:**
- 100 GB of storage
- daily database backups (the free plan has none, and clients now have accounts and journals)
- no pausing after a quiet week

The upgrade is hers to do: Supabase dashboard, then the DelphiHD organization, then Billing, then Change Plan.

---

## 2026-10-29 — Reports could not read the library after the September sync

**What happened:** Josh Stuart's reports refused to run: "Channel metadata is empty (0 of 36 channels loaded)." No report had been written since 2026-08-30, so nobody had seen it. The library was complete; the report writer could not read it.

**How:**
- 2026-08-24 (commit d4c20dc, inside "Client chart links"): the sync began saving relations as the linked pages' titles joined with ", " instead of as objects. No decision entry, never shown to Kaycee.
- That did no harm at first, because the sync was not writing properties to the database at all, so the old object form stayed there. The August reports read that.
- 2026-09-09 (e19a32b, 0be3d58): the sync was fixed to write properties, on Kaycee's instruction that every bit of metadata and page content matters. The next full sync replaced the object form with text. Charts were taught to read the text and checked; the report writer (`lib/chart/datapass.ts`) was not checked.
- The health check counted that properties exist, not that anything could read them, so it kept passing.

**Fix (Kaycee approved 2026-10-29):** the report writer reads relations stored as text by looking for each known library title whole (gates, channels, centers, circuits), never by splitting on commas, because "Ego (Heart, Will)" contains one. The object form is still read. Nothing else changed: not the sync, not charts, not the prompts, voice or report checks.

**Verified:** report facts built for all 37 clients with a cached chart match the provider's chart (channels, defined centers, split count) with every channel's centers, circuit and type found and no warnings. Josh's matched his Notion reading exactly before his reports were run.

**Still open, Kaycee to decide:** (1) edits to the sync, the library reader and the report-data step should stop and ask her before they happen (a Claude Code permission rule); (2) a push touching those files should be refused without a decision entry; (3) every sync should test-build report facts for a known chart, so a break shows that night.

**Report cost ceiling (Kaycee approved 2026-10-29):** Foundation and Planetary first calls now cost about $1.14 (they write the prompt cache), over the shared 80-cent per-call ceiling. The ceiling is checked after the call is paid, so each first draft was bought and discarded, then retried. Reports now use `REPORT_COST_CEILING_CENTS`, default 200; transit and Evening Echoes keep `HARD_COST_CEILING_CENTS` (80). The .docx/PDF render makes no model calls, so it is not part of the cost. Kaycee no longer needs .docx or PDF: client reports live on the online chart as markdown, HTML in the portal later. Turning the .docx render off is a separate change, not yet made.

---

## 2026-10-29 — Core files are locked

**Why:** structural changes are Kaycee's decision, but that rule lived only in instructions an agent reads. On 2026-08-24 a sync change rode in inside an unrelated commit and broke the reports for two months.

**What (Kaycee approved 2026-10-29):**
- `.claude/hooks/protect-core.sh`, run before every agent edit. Core files ask her where a prompt can be shown, and are refused in auto, bypass and dontAsk modes. Tested in this session: the "ask" rules in `.claude/settings.json` and an "ask" from the hook were both approved silently in auto mode, so refusing there is the only real lock. A test edit to `lib/chart/datapass.ts` was then refused.
- `.githooks/pre-push` refuses a push that touches a core file without an entry in `docs/DECISIONS.md` in the same push. Tested: it refuses d40220b (report code, no decision) and passes 64c2348 (today's fix, with its decision).

**Core files:** `scripts/sync-notion.ts`, `lib/hd/chunks-source.ts`, `lib/hd/library-names.ts`, `lib/retrieval/`, `lib/chart/datapass.ts`, `lib/chart/types.ts`, `lib/report/`, `scripts/generate-report.ts`, `scripts/add-client.ts`, `lib/llm/core.ts`, `lib/mybodygraph.ts`, `lib/transit/sky.ts`, `lib/render/mandala.ts`, `supabase/migrations/`, `.githooks/`, `.claude/settings.json`, `.claude/hooks/`.

**Limits, said plainly:** the edit check sees the editing tools, not shell commands; the push check is what catches those, at push time. Bodygraphs: not touched.

---

## 2026-10-29 — Dashboard phase 1: the operations log is in the cloud

**What (Kaycee approved phase 1, 2026-10-29):** new table `ops_log` (migration `20261029_ops_log.sql`): one row per log line, the whole line kept as written, keyed by its hash so a line is never stored twice. RLS on, no policies, no browser grants; tested: the browser key is refused both reading and writing, the server key reads.
- `generate-report.ts` writes every report attempt (now with what a failed attempt cost), every finished report and every check failure to it, beside the files.
- `add-client.ts` writes every delivery; `energy-flow-diagram.ts` writes every chart publish, including publishes from the website, which had no log at all.
- `scripts/ops-sync.ts` copies the Mac files in and compares counts; safe to re-run. First run: 15 attempts, 99 reports, 250 check failures, 11 deliveries, 744 publishes, all matching.

**Not changed:** the files on the Mac (still written), the Mac dashboard, the charts, the sync, report writing. Next: the online dashboard reads `ops_log` (phase 2).

**Also:** the Supabase access token used for migrations had expired; Kaycee made a new one 2026-10-29. A pre-existing type error at `generate-report.ts:550` (a "planetary" comparison inside a branch TypeScript has already narrowed) was there before today and is untouched.

---

## 2026-10-29 — Every client is on the dashboard list

Josh Stuart had a live chart and was missing from Everyone: the list read only `charts`, and `add-client.ts` never wrote a row there (the roster had been added once by `seed-charts.ts`). Kaycee: "ALL FUCKING CLIENTS. Every. Single. One. Regardless of where they came from." Now:
- The online list also shows any live published chart with no `charts` row, and counts it under People.
- The morning check fails, naming them, if any live chart has no list record (fix: `npx tsx scripts/seed-charts.ts`). Today: none missing; Josh was seeded.
- `add-client.ts` runs `seed-charts.ts` after publishing (Kaycee approved the core-file edit 2026-10-29), so a new client is on the list with their full record at once. `seed-charts.ts` now resolves a new client's timezone with the provider when no chart is cached yet, instead of skipping them, which is what left Josh off.

---

## 2026-11-04 — Exalted and detriment: the rule stays exactly as it is

Kaycee, 2026-11-04: "The exaltation/detriment rule is only relevant for naming fixing planets for placements when it isn't relevant (if they aren't in detriment or exalted) because it's confusing. It's ok if the placement is actually in detriment or exalted."

**Do not change the `fixing-planet-named` rule in `lib/report/validate.ts`.** It is stricter than her rule on purpose. Kaycee: "The rule we have now kind of works as a dam. It's not perfect, but it's better than it was." Loosened, the model writes "40 pages... ONLY talking about exaltations and detriments." She wants to keep seeing its flags: "I'm hoping that future versions of AI are smart enough to know how to interpret this rule."

**Reading a flag:** a sentence naming a placement that really is exalted or in detriment is acceptable to her; raising exaltation or detriment for a placement that is neither is the real problem. Report the flags; never ask her to re-explain or re-validate the rule. Joel's six flagged sentences (2026-11-04) were all true placements.

**And, in her words: "DO NOT CHANGE ANYTHING WITHOUT ASKING FIRST THAT IS HOW THINGS BREAK AND THE THINGS WE CREATED WERE CREATED FOR A REASON."**

## 2026-11-12 — Fix and Delete on the dashboard; an admin may correct or erase any chart

Kaycee mistyped a birth date on a chart made from the New chart tab and had no way to correct it, and the duplicate-name guard stopped her making it again. "Can I just have a system so I can do it myself? And fix problems/delete charts made in error without having to write you a dissertation?"

Every chart on the Everyone tab now has a Fix button: name, place, date, time and birth-time accuracy, saved through the same `/api/chart/edit` the owners use (edit history kept, chart redrawn on the same link), and a Delete that asks once and then uses the portal's own delete. Both routes now accept the chart's owner OR a Delphi admin; before, only the owner. Nothing else about who can edit changed: a link holder still cannot. A name change also renames the link's record and keeps the birth-time scan; any birth-detail change still throws the scan away. The duplicate-name refusal now says where Fix and Delete are.

---

## 2026-12-07 — Report cost: how a $0.95 report became $5 and nobody told Kaycee

Dimitris's Foundation cost $5.68 and his Planetary Overview $5.19 ($10.87 together). Kaycee, 2026-12-07: "This is a huge operational expense increase." Nothing changed between Joel's run (2026-11-04) and Dimitris's: same report code, same library. The cost had been climbing for months through changes made by agents, each defensible alone, none of which put the total cost of a report in front of her. Kaycee did not make any of these changes.

**How it got here:**
- **2026-05-29.** The Planetary engine (`ff707fc`) sends each section the person's full set of library chunks, re-sends them on every retry, and caches them for 5 minutes (Anthropic's default). Cost then: about $0.95 a chart, because the library was small. The plan's own target was under 30 cents, with retrieval capped at the top 12 chunks; the build did not cap it.
- **August.** Validator checks were added, and a section that fails one is rewritten from scratch (`c3b6890` and earlier). Every rewrite sends the full library again.
- **September.** The full Notion sync captured whole page bodies and all metadata (correct, and required). Each person's library material grew to roughly 290,000 to 340,000 tokens. No one rechecked report cost.
- **2026-10-29.** Reports were failing the 80-cent per-call ceiling. The ceiling for reports was raised to $2 per call (`64c2348`) and put to Kaycee as "first calls cost about $1.14". The resulting cost per report ($2 to $6) was not stated.
- **2026-12-07.** Dimitris's two reports were run at the same time, which may have slowed calls.

**Why the cost swings with no code change:** writing the library into the prompt cache costs about $1.15 to $1.25. A reuse within 5 minutes costs about 10 cents. When a section or its retry starts more than 5 minutes after the cache was last used, the whole library is written again. Same code, same library: Josh Foundation $2.30 (2026-10-29), Joel Foundation $3.92 (2026-11-04), Dimitris Foundation $5.68 (three cache writes; four of five sections retried), Josh Planetary $1.10, Dimitris Planetary $5.19 (three cache writes; all four sections retried). Library volume per person was similar: Josh about 287,000 tokens, Joel 313,000, Dimitris 337,000.

**Options, not decided (Kaycee's call; report code is locked):**
1. One-hour cache instead of five minutes: the library is written once per report. On Dimitris's two reports, roughly $4 saved.
2. Send less library per call. Bigger change; touches what the report reads.
3. Fewer failed first drafts, so fewer full re-sends.

**Until she decides:** run reports one at a time. Change nothing in the report process. Any future change that could affect what a report costs states the expected cost per report, not per call, before it is made.

## 2026-12-07 — Reports cache the library for an hour; report limit $2.50

Kaycee approved, 2026-12-07, after Dimitris's two reports cost $10.87 (entry above). The Foundation and Planetary Overview now send their cached blocks (system prompt, IDENTITY, VOICE, library) with a one-hour cache instead of five minutes (`cache_ttl: "1h"` in `lib/llm/core.ts`, set only by `lib/report/foundation.ts` and `lib/report/planetary.ts`). The library is written once per report instead of again after every expiry. A one-hour write costs 2x the input price ($6.00 per million tokens on Sonnet 4.6, against $3.75 for five minutes); `costInCents` now prices it that way, so the dashboard and the limit see the real figure.

**Cost note:** about 330,000 library tokens per report. One write: about $1.97. Every later section reads it at $0.30 per million (about 10 cents). Dimitris's reports priced this way: Foundation about $4.15 (was $5.68), Planetary about $3.67 (was $5.19). A lucky run that never expired the five-minute cache now costs about 75 cents more; the swing is gone. The floor stays $3 to $4 a report while each call carries the whole library; sending less library is the remaining lever, not decided.

**Limit:** the first call of a report now costs about $2.10, over the old $2.00 per-call limit, which is checked after payment and would have bought and discarded every first draft. `REPORT_COST_CEILING_CENTS` defaults to 250. Transit, Evening Echoes and Quickstart are unchanged (five-minute cache, their own limits).

Not changed: what the reports read, prompts, checks, retries, the sync, charts. Bodygraphs: neither drawing changed.
