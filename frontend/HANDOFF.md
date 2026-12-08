# BestHire — Frontend Handoff Spec

> **For the OpenCode session on the other laptop:** read this entire file first.
> It describes the BestHire frontend exactly as built (frontend-only, mock auth,
> dummy LLM, dummy jobs) so it can be rebuilt identically and then wired to the
> real backend that exists on that machine. Sections marked **"backend swap
> point"** are the only places that change when connecting real APIs.

---

## 1. Project summary

**BestHire** is a React + TypeScript job-matching app. Current user flow:

```
Login / Sign-up → (sign-up only) one-by-one A/B choice wizard → Claude-style Chat (default landing)
→ Jobs action inside chat → one-card job carousel → Yes/No decisions
→ Show all (right pane list) or click a card (right pane JD)
```

The older "Today's picks" dashboard and "Hidden jobs" board still exist as
components but are **currently unreachable** — the sidebar was deliberately
cleared and is being rebuilt item by item (brand+toggle, Chat, Sign out so
far). Chat is the default landing view after sign-in.

**Branding rule:** display name is **BestHire** everywhere (page title,
sidebar, login, choices, chat). Package/storage name is lowercase `besthire`.
There is no "Anti Job Board" text left anywhere in the repo.

## 2. Stack, commands, assets

```bash
npm install
npm run dev      # Vite → http://localhost:5173
npm run build    # tsc -b && vite build
npm run lint     # oxlint (must be clean, zero warnings)
npm run preview
```

From `package.json` (name: `besthire`, private, ESM):

- `react` / `react-dom` ^19.3.1
- `lucide-react` ^1.88.0 (all icons; no icon fonts/SVG sprite usage in app code)
- `@fontsource/inter` 400/500/600, `@fontsource/instrument-serif` 400 — bundled
  locally, imported at the top of `src/index.css`
- Vite ^8.4.0, TypeScript ~7.0.2, oxlint ^1.94.0, `@vitejs/plugin-react`

**No router, no Tailwind, no state library, no tests, no env vars.** View
switching is `useState`; styling is one plain CSS file using design tokens.

Assets:

- `public/hero-bg.webp` — misty meadow photo; used as the backdrop on the
  login screen, the post-signup choices screen, and the dashboard hero.
- `public/favicon.svg` — favicon (referenced from `index.html`).
- `public/icons.svg` — present in repo, not used by app code.

`index.html`: `<title>BestHire</title>`, favicon `/favicon.svg`, mounts
`/src/main.tsx` → `<App/>` in StrictMode, imports `./index.css`.

Design tokens (`src/index.css`, `:root`):

```css
--paper:#f7f6f3; --card:#fffdfa; --white:#ffffff;
--ink:#171717; --ink-soft:#3d3d3a; --muted:#77776f; --faint:#a3a29a;
--line:#ece9e2; --line-strong:#e2ded4;
--rose:#dc5161; --rose-soft:#fcf2f2; --rose-line:#f3d8da;
--yellow:#f3d268; --yellow-pale:#f7e29f; --yellow-wash:#fdf8e8;
--mint:#edfcf7; --green:#2f7d4f;
--radius-xl:28px; --radius-lg:20px; --radius-md:14px; --radius-sm:10px;
--sans:'Inter',system-ui,-apple-system,sans-serif;
--serif:'Instrument Serif',Georgia,serif;
```

Signature look: cream translucent cards (`rgba(255,253,248,0.9)` +
`backdrop-filter: blur(14px)`) floating over the hero photo, serif (Instrument
Serif) display headings, Inter body text, pill buttons (`.btn.primary` =
black pill, `.btn.yellow`, `.btn.ghost`), rose (`--rose`) for
selected/active/error states, green/mint for positive states.

## 3. File map

```
index.html            title "BestHire", favicon, #root, /src/main.tsx entry
package.json          name "besthire"; scripts dev/build/lint/preview
README.md             project readme (stack, screens, structure)
HANDOFF.md            THIS FILE

src/
  main.tsx            StrictMode + createRoot + import './index.css'
  App.tsx             session gate + post-signup choices gate + view switching (the brain)
  Login.tsx           login + sign-up form (one component, mode toggle)
  auth.ts             MOCK auth layer + mock session/choices storage  ← backend swap point
  ChoiceCards.tsx     post-sign-up A/B wizard, one card at a time (dummy content)
  Chat.tsx            Claude-style chat + Jobs action + job carousel + Show-all/JD split
                      (dummy LLM replies, dummy jobs)                 ← backend swap points
  Sidebar.tsx         toggleable left sidebar: brand+toggle, Chat (top), Sign out (bottom)
  Dashboard.tsx       LEGACY "Today's picks" screen (exists, unreachable today)
  HiddenJobs.tsx      LEGACY hidden-jobs board (exists, unreachable today)
  data.ts             LEGACY sample content for Dashboard/HiddenJobs only
  ui.tsx              BrandMark (sparkle logo, used everywhere), Ring, Switch (legacy screens)
  index.css           ALL styles (~2,600 lines), sectioned:
                      tokens/reset → shell → sidebar → main/dashboard → composer →
                      hidden jobs → login → signup choices → chat → responsive

public/
  hero-bg.webp, favicon.svg, icons.svg
```

Screenshot PNGs in the repo root are reference images only, not app assets.

## 4. Global flow / state machine (`src/App.tsx`)

State:

```ts
const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
const [needsChoices, setNeedsChoices] = useState<boolean>(/* see below */);
const [view, setView] = useState<View>('chat');   // View = 'chat' | 'dashboard' | 'hidden'
```

Render decision order:

1. `!user` → `<Login onAuthenticated={handleAuthenticated}/>` (full-screen).
2. `user && needsChoices` → `<ChoiceCards user onComplete onSkip/>` (full-screen, no sidebar).
3. `view === 'hidden'` → legacy full-width `<HiddenJobs/>` + fixed "← Back to picks"
   button (currently unreachable: nothing calls `setView('hidden')` anymore).
4. Otherwise shell layout: `<Sidebar chatSelected onSelectChat onSignOut/>` +
   (`view === 'chat'` ? `<Chat user/>` : `<Dashboard/>`). In practice always Chat today.

Initial `needsChoices`: true **only if** a stored user exists AND
`getPendingChoicesEmail() === storedUser.email` AND
`!hasCompletedChoices(storedUser.email)`. So a refresh mid-signup-wizard
returns to the wizard, but a plain logged-in user never sees it.

Handlers:

- `handleAuthenticated(authUser, mode)` — set user, `setView('chat')`. If
  `mode === 'signup'` and the email has no stored choices →
  `markChoicesPending(email); setNeedsChoices(true)`. Otherwise (login, or
  re-signup with completed choices) → `clearChoicesPending(); setNeedsChoices(false)`.
- `handleChoicesComplete(selections)` — `storeChoices(email, selections)`,
  clear pending, `needsChoices=false` → lands on Chat.
- `handleChoicesSkip()` — clear pending, `needsChoices=false` → lands on Chat
  (choices are NOT marked complete).
- `handleSignOut()` — `clearStoredUser()`, `clearChoicesPending()`,
  `setUser(null)`, `setNeedsChoices(false)`, `setView('chat')` → back to Login.

## 5. Auth + Login/Sign-up

### 5.1 Mock auth layer (`src/auth.ts`) — THE backend swap point

```ts
export type AuthUser = { name: string; email: string };   // no id/token yet
export class AuthError extends Error {}

export async function loginWithEmail(email, password): Promise<AuthUser>
export async function signupWithEmail(name, email, password): Promise<AuthUser>
export function storeUser(user, remember: boolean): void
export function getStoredUser(): AuthUser | null
export function clearStoredUser(): void

// post-signup choices (also mock storage)
export type ChoiceValue = 'a' | 'b';
export type ChoiceSelections = Record<string, ChoiceValue>;
export function storeChoices(email, selections): void
export function getStoredChoices(email): ChoiceSelections | null
export function hasCompletedChoices(email): boolean
export function markChoicesPending(email): void
export function getPendingChoicesEmail(): string | null
export function clearChoicesPending(): void
```

Behaviour:

- Both login/signup `await delay(600)` first (simulated latency so loading UI works).
- Email: trimmed + lowercased, validated against `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
- Login: any valid email + non-empty password passes. Display name is derived
  from the email local part: split on `[._-]+`, capitalise each part, join
  with spaces (`iamsagar762@…` → `Iamsagar762`, `sagar.kumar@…` → `Sagar Kumar`).
- Signup: name required (trimmed, internal whitespace collapsed to single
  spaces), password **min 8 chars**.
- Errors thrown as `AuthError` with user-facing messages
  ("Enter your email address.", "Enter a valid email address.",
  "Enter your password.", "Enter your name.",
  "Password must be at least 8 characters.").

Storage keys and rules:

- **`besthire.user`** — JSON `{name,email}`. `storeUser` clears both stores
  first, then writes to `localStorage` if remember-me, else `sessionStorage`.
  `getStoredUser` checks localStorage first, then sessionStorage; validates
  shape (non-empty string name+email) else returns `null`. Password is
  **never stored**. All storage access is try/catch (private-mode safe).
- **`besthire.choices:<email>`** — JSON `ChoiceSelections` in localStorage.
  Read validates every value is `'a'|'b'`.
- **`besthire.pendingChoices`** — plain email string in localStorage. Set only
  right after signup; cleared on complete / skip / sign-out / plain login.

### 5.2 Login UI (`src/Login.tsx`)

- Full-screen page: `hero-bg.webp` cover background, centred card
  (`min(440px,100%)`, `--card` at 94% + blur, radius-xl, generous shadow).
- Header: rose `BrandMark` (24px) + "BestHire" in serif 22px. Serif title 36px:
  login = "Welcome back", signup = "Create your account".
  Subtext: login = "Sign in to see today's picks and hidden jobs written for you.",
  signup = "Add your name and email — we'll find roles and write to the people
  who can hire you."
- One component with `mode: 'login' | 'signup'` (default login). Toggle link at
  the bottom switches mode ("No account? Create one" / "Already have an
  account? Sign in"), clearing errors/form-error/notice/passwords but keeping email.
- Fields (label above input, 12.5px semibold):
  - **Name** — signup only. Placeholder "Your name", `autocomplete="name"`.
  - **Email** — placeholder "you@example.com", `autocomplete="email"`, autofocused.
  - **Password** — placeholder "Your password" (login) / "Create a password"
    (signup), `autocomplete="current-password"` / `"new-password"`. Signup shows
    hint "At least 8 characters."
  - **Confirm password** — signup only, placeholder "Repeat your password".
  - Show/hide password: eye toggle button inside the password fields
    (`Eye`/`EyeOff`, `aria-pressed`); one shared `showPassword` state drives
    both password and confirm fields.
- Login-only row: **Remember me** checkbox (default **checked**) +
  **Forgot password?** button → mint notice: "Password reset isn't available
  yet — it will connect with real auth later." (placeholder, no reset flow).
- Validation mirrors §5.1 (name required on signup; email format; password
  required, min 8 on signup; confirm required + must match). Per-field inline
  errors with `aria-invalid`/`aria-describedby`; top-level error banner
  (`role="alert"`, rose-soft) reserved for backend-style errors.
- Submit: full-width black pill. While submitting: disabled + spinning
  `LoaderCircle` + "Signing in…" / "Creating account…".
- On success: `storeUser(user, remember)` then `onAuthenticated(user, mode)`.
  On `AuthError`: banner shows its message; submitting resets.
- Footnote: "Demo sign-in for now — real auth connects later."

## 6. Post-signup choices wizard (`src/ChoiceCards.tsx`)

Shown **only after signup** (never after login), full-screen over the hero
background. One card at a time — explicitly NOT all four at once.

Top row: BestHire brand (mark + serif name) left, user email right (muted).

Hero (centred): kicker pill with Sparkles **"Card X of 4"**; serif title
**"Welcome, \<firstName\> — pick A or B"**; sub *"Just a few quick choices to
tailor your picks. One card at a time — pick A or B on each to continue."*;
then **segmented progress steps** — 4 bars: rose-filled if answered, ring
outline if current step. Steps at/behind the current index are clickable
buttons (`aria-current="step"`); future steps are disabled.

Card (centred, max-width 680px, cream blur card, keyed by card id so each
step re-mounts with a fade/slide-in animation):

- Head: serif title = `card.title || "Choice N"`, status pill right
  ("Not chosen" muted, or "A chosen"/"B chosen" mint/green).
- Options row (2 columns): each option is a button with letter badge
  (A/B circle, rose-filled when selected), label ("Option A"/"Option B"),
  a **dashed empty placeholder slot** (~96px on this screen) where real
  content will go, optional description text, optional image if `imageUrl`
  set. Selected: rose border + rose-soft bg + check badge top-right.
  `aria-pressed` on options; group labelled "Choose A or B".

Footer row: **Back** (ghost, disabled on card 1), **Skip for now** (ghost),
live hint text (`aria-live="polite"`: "Choose A or B to continue." /
"Option X picked — head to the next card when ready." / on last card
"All set — continue to your picks."), **Next**/**Continue** primary black
pill with ArrowRight — **disabled until the current card has a pick**
(Continue on card 4 additionally requires all 4 answered, naturally enforced
by sequencing). Picks from earlier cards are preserved when going Back.

Skip → Chat immediately (NOT stored as completed). Complete → stored via
`storeChoices` → Chat.

Dummy data model (fill in when real A/B content is known; rendering already
supports all fields — image replaces the empty slot, description renders
only if non-empty, title replaces the "Choice N" fallback):

```ts
type ChoiceOptionData = { label: string; description: string; imageUrl?: string };
type ChoiceCardData = {
  id: string;            // 'choice-1' … 'choice-4'
  title: string;         // currently '' for all
  optionA: ChoiceOptionData;  // { label: 'Option A', description: '' }
  optionB: ChoiceOptionData;  // { label: 'Option B', description: '' }
};
const CHOICE_CARDS: ChoiceCardData[] = /* 4 generated cards, ids choice-1..4 */;
```

Quirk: wizard selections always initialise to `{}` — the pending flag is
only a gate, so refreshing mid-wizard restarts at card 1 with nothing picked.

## 7. Sidebar (`src/Sidebar.tsx`)

Props: `{ chatSelected: boolean; onSelectChat: () => void; onSignOut: () => void }`.
Internal state: `collapsed` only (not persisted).

Structure, top to bottom:

1. **Brand row** (height 101px, same height the old brand block had so the
   dashboard hero alignment is preserved): rose `BrandMark` (24px) + "BestHire"
   (serif 29px) on the left; round **toggle button** on the right
   (`PanelLeftClose` when expanded / `PanelLeftOpen` when collapsed,
   `aria-expanded`, tooltip "Collapse/Expand sidebar").
2. **Panel** (cream card, radius-xl, flex-1): currently contains only:
   - **Chat** — top item, just below branding ("a little below", panel
     padding-top): `MessageCircle` icon + "Chat" label, nav-item style
     (hover grey wash; **active** = grey bg + rose icon + medium weight).
     It is the default selected view (`aria-current="page"` when active).
     Dummy for now: clicking just (re)selects the chat view.
   - **Sign out** — pinned to the very bottom (`margin-top:auto`, divider
     line above it group): `LogOut` icon + "Sign out", muted, rose-soft
     hover. Fully wired to `handleSignOut` in App.
   - Middle is intentionally empty — future items are added here one by one.

Collapse behaviour:

- Expanded width: 323px column (`flex:0 0 323px`; 290px at ≤1400px viewport).
- Collapsed: **76px rail** — brand name fades out (`opacity:0`, still in DOM),
  brand row becomes a centred column (mark on top, toggle below, 14px gap),
  Chat/Sign-out become centred icon-only buttons (labels `display:none`,
  keeping `aria-label` + `title`). Width/flex-basis animate 200ms; the main
  content widens accordingly.
- ≤1100px (stacked layout): collapsed switches back to a full-width top bar
  and the brand name stays visible.

The original sidebar (Autopilot brain card, "add a link" card, nav items
Today's picks/Posted jobs/Hidden jobs/Sent/Search settings/More, portfolio
rows, autopilot toggle, Manage plan, user row) was **removed entirely** at
user request. Some of its CSS classes remain in `index.css` but are unused.

## 8. Chat screen (`src/Chat.tsx`) — main landing screen

Layout: `.chat-layout` flex row filling the shell width at `height:100vh`.
Main child `.chat-page` (flex column): topbar → scrollable message area →
composer footer. Optional right sibling `.job-detail` pane in split mode (§8.6).

### 8.1 Topbar and empty state

- Topbar: model pill left (Sparkles icon + **"BestHire AI"** + ChevronDown —
  decorative/non-interactive), mint **"Demo"** badge right.
- Empty state (zero messages): top margin `min(16vh,130px)` inside a centred
  column (max-width 768px). Serif greeting (38px) by time of day —
  morning <12, afternoon <18, else evening — plus `, <firstName>` when
  available ("Good evening, Sagar"). Computed once via lazy `useState`
  initializer. Subtext "How can I help you today?".
- Suggestion cards (2-col grid, 1-col on ≤640px), click sends immediately:
  1. "Help me write a cold email for a role I like"
  2. `FIND_JOBS_PROMPT` = "Find hidden jobs matching my profile"
  3. "Turn my portfolio link into a pitch"
  4. "Review my application email draft"

### 8.2 Message rendering

- **User**: right-aligned bubble, max-width 75% (88% on mobile), `#f1efe8`
  bg, radius 18px, preserved whitespace.
- **Assistant**: row — 28px round avatar (rose-soft bg, rose `BrandMark` 15px)
  + plain text (14.5px, line-height 1.65). No bubble.
- **Thinking**: same assistant row with 3 bouncing dots
  (`role="status"`, aria-label "BestHire AI is thinking").
- The scroll container auto-scrolls to bottom whenever `messages` or
  `thinking` changes. Message type:
  `{ id: number; role: 'user' | 'assistant' | 'jobs'; text: string }`
  (ids from an incrementing ref counter).

### 8.3 Composer (chat sender, bottom)

Rounded-24px card row: **[＋ attach] [Jobs pill] [textarea] [↑ send]**.
Notice banner (mint) can appear above the composer for dummy actions and
clears on send.

- Attach (`Plus`, icon button): dummy — notice
  "That will work once the real chat is connected."
- **Jobs action button**: pill with `Briefcase` icon + label **"Jobs"**
  (icon-only ≤640px). `aria-pressed` once jobs are shown; black-filled when
  active. Behaviour in §8.4. **There is intentionally NO mic/voice button**
  (removed at user request).
- Textarea: rows=2, placeholder "How can I help you today?" before any
  message, "Reply to BestHire AI…" afterwards. **Enter sends, Shift+Enter
  newline.** `aria-label="Message BestHire AI"`.
- Send: black circle `ArrowUp`, disabled when draft is empty/whitespace or
  assistant is thinking.
- Disclaimer under composer (11.5px, centred):
  "BestHire AI can make mistakes. This demo chat isn't connected to a real model yet."

### 8.4 Sending messages (dummy LLM) — backend swap point

`sendMessage(text)` (used by form submit, Enter key, suggestion cards):

- Trims; ignored if empty or `thinking`.
- Appends the user message, clears draft + notice, sets `thinking=true`.
- **Find-jobs intent** (`isFindJobsRequest`: case-insensitive, contains
  `job` AND (`find`|`relevant`|`show`)): after **900ms**, appends the jobs
  assistant message (§8.5) instead of a text reply.
- Otherwise after **700ms** appends dummy echo:
  `Got it — you asked: "TEXT". This is a dummy reply from the demo chat; real
  LLM responses will be connected here later.`
- `postUserMessage(text)` is the shared helper (append + clear notice +
  thinking=true) — it does NOT clear the draft, which is how the Jobs button
  preserves typed text.

### 8.5 Jobs action — simulates a dynamic LLM turn

`showJobs()` (the composer's Jobs button):

1. If jobs already shown: smooth-scrolls the jobs block into view
   (`jobsRef.scrollIntoView`, block center) and returns.
2. If assistant is thinking: ignored.
3. Otherwise posts the user message **`FIND_JOBS_PROMPT`**
   ("Find hidden jobs matching my profile") automatically, thinking dots for
   900ms, then appends one assistant **`jobs`** message whose text is:
   `I found ${JOBS.length} roles that match your profile. Scroll sideways to
   see them, tap a card for the full job description, use Yes / No if it's a
   fit, or hit Show all to compare them side by side.`
   and sets `jobsShown=true` (button turns active/black).

The jobs message renders as a normal assistant turn: avatar + body column
containing the intro paragraph, then the carousel, then controls. It must
look like the LLM dynamically produced it inside the chat — not a separate panel.

**Carousel (one card visible, horizontal scroll):**

- Track: `display:flex; gap:12px; overflow-x:auto; scroll-snap-type:x
  mandatory; scrollbar hidden`. Each tile `flex:0 0 100%` +
  `scroll-snap-align:start` — exactly one job card visible; scroll/swipe to
  move. Tiles fade-in staggered on mount (`animationDelay: index*120ms`).
- Stride math: `firstChild.offsetWidth + 12`. `handleCarouselScroll` sets
  `carouselIndex = clamp(round(scrollLeft / stride))`. `scrollToJob(i)`
  smooth-scrolls to `i * stride` (clamped).
- Controls bar under the track: ‹ prev button (disabled at index 0), dots
  (one per job; active = elongated rose pill; click jumps), › next (disabled
  at last), and **Show all** button right-aligned (LayoutGrid icon + text;
  active/black while the all-jobs list is the pane's current mode).

**Job tile (in-chat card):**

- Top: black logo square with company initial; serif title (21px);
  meta line `Company · Location · Posted`.
- Tag pills (first tag mint/green, rest white).
- Footer (dashed divider): **✓ Yes** and **✗ No** pill buttons + hint text
  right ("Pick one, or tap for the JD" → after deciding "Tap the card for the JD").
- Yes when chosen = black filled; No when chosen = rose-soft/rose. Decisions
  are **changeable** by clicking the other button. Yes/No clicks
  `stopPropagation` (and keyboard activation is guarded by
  `event.target === event.currentTarget`) so they never open the JD.
- Clicking/Enter/Space on the tile itself selects that job → JD pane (§8.6)
  and highlights the tile (rose border/soft bg).

### 8.6 Split pane (right 50%): All-jobs list ↔ JD detail

State: `panelOpen = showAllJobs || selectedJob !== null`;
`selectedJobId` = job shown in JD mode; `showAllJobs` = list mode flag.
In split mode chat page is `flex:0 0 50%`, `.job-detail` is `flex:0 0 50%`
(card bg, border-left, own vertical scroll, scrollTop resets whenever mode/job
changes). At ≤860px the split stacks vertically (chat 46% height on top, pane
below with border-top).

- **Show all mode** (carousel's **Show all** button; handler
  `showAllJobsList`: `selectedJobId=null, showAllJobs=true`):
  Header "All jobs" (serif 30px) + *"{n} relevant roles — tap one for the
  full description"* + ✕ close. Body: **all jobs stacked** as full-width
  list buttons — logo, serif title, meta line, tag pills, and on the right
  either the already-made decision badge (black "Yes" / rose "No", carried
  over from chat decisions) or a chevron. Clicking an item switches the pane
  to that job's JD.
- **JD mode** (from a carousel tile click or a list item click):
  Toolbar row: **"← All jobs"** back button (→ list mode) + ✕ close.
  Body: logo, serif title (30px), `Company · Location`, tag pills, 2×2 fact
  cards (Type / Salary / Location / Posted), sections **About the role**
  (paragraph), **What you'll do** (bullets), **What we're looking for**
  (bullets) — all straight from the `Job` object.
- ✕ in either mode (`closePanel`): clears both flags → pane closes, chat
  returns to full width.
- Clicking **Show all** while a JD is open returns the pane to the list.

State reset notes: `messages`, `decisions`, `jobsShown`, `carouselIndex`,
panel state are all **in-memory component state** — reload resets the chat,
decisions and pane entirely.

### 8.7 Dummy jobs data (exact current contents)

Type (defined in `Chat.tsx`):

```ts
type Job = {
  id: string; title: string; company: string; location: string;
  type: string; salary: string; posted: string; tags: string[];
  about: string; responsibilities: string[]; requirements: string[];
};
```

| id | Title | Company | Location | Type | Salary | Posted | Tags |
|----|-------|---------|----------|------|--------|--------|------|
| job-1 | Full Stack Engineer | Meridian Labs | Remote (US) | Full-time | $120k–$160k | 2 days ago | Remote (US), Full-time, Developer tools |
| job-2 | Product Designer | Craftline | Hybrid | Full-time | $90k–$120k | 5 days ago | Hybrid, Full-time, Product design |
| job-3 | Backend Engineer | Loopwork | Remote | Full-time | $110k–$150k | 1 week ago | Remote, Full-time, APIs |

JD text per job:

- **job-1** — About: "Meridian Labs is looking for a full stack engineer to
  help build developer-facing products end to end, from APIs to polished user
  interfaces." Do: "Design and ship features across the frontend and backend" /
  "Own services from sketch to production monitoring" / "Work directly with
  customers to prioritise what to build". Need: "Strong experience with React
  and a typed backend language" / "Comfort with relational databases and API
  design" / "A track record of shipping products users rely on".
- **job-2** — About: "Craftline needs a product designer to turn messy
  workflows into calm, clear product experiences alongside engineers and
  founders." Do: "Lead discovery and usability testing for core flows" /
  "Own the design system and component library" / "Prototype ideas quickly
  and validate with users". Need: "A portfolio showing end-to-end product
  work" / "Strong systems thinking and interaction craft" / "Experience
  collaborating closely with engineering".
- **job-3** — About: "Loopwork is hiring a backend engineer to build the APIs
  and data pipelines behind its automation platform, used by thousands of
  teams every day." Do: "Build and scale public APIs and internal services" /
  "Model data and background jobs for reliability" / "Improve observability
  and incident response". Need: "Deep experience with a backend stack such as
  Go, Node or Python" / "Solid understanding of queues, caching and
  consistency" / "Care for test coverage and operational excellence".

## 9. Legacy screens (still in repo, currently unreachable)

- **`src/Dashboard.tsx`** — "Today's picks": hero (kicker "+ 2 for today",
  serif title, subtexts over `hero-bg.webp`), autopilot toolbar pill +
  progress ring (4/5), "Seen a role I missed?" hint, paste-a-job-link row,
  job card (Infisical Full Stack Engineer from `data.ts`), and the
  "Send it with proof" email composer (rail with 3 quick tips + draft email
  to Austin Thompson, talent @infisical, subject "Full Stack Engineer - a
  small PR, not a cover letter"). All buttons are dummy.
- **`src/HiddenJobs.tsx`** — full-width board (no sidebar): "Today's five
  hidden jobs", 0/5 sent ring, dummy filter chips with counts, company cards
  from `data.ts` (Pai Defence 82% hire chance, Scialytics 64%; raised amount,
  source, quote, roles, "who to write" contacts).
- **`src/data.ts`** — `hiddenJobs`, `job`, `recipient`, `draftBody`,
  `quickThings`; used only by the two legacy screens.
- **`src/ui.tsx`** — `BrandMark` (two four-point stars SVG; used in sidebar,
  login, choices, chat avatar — import from here), `Ring` (progress ring),
  `Switch` (legacy screens).

`App.tsx` still contains the routing branches for both (`view` union +
HiddenJobs back button), so re-adding sidebar nav items later just calls
`setView('dashboard' | 'hidden')`.

## 10. CSS / responsive / accessibility notes

- One global stylesheet `src/index.css`; class naming by feature section.
  Legacy dashboard/hidden/sidebar styles remain in the file (some
  sidebar-era classes are now unused after the sidebar rebuild).
- Key heights: chat layout and split panes are `100vh` with internal scroll
  areas; `.app` has `overflow:hidden` — replicate carefully or the chat
  page will scroll the whole window instead of its message list.
- Breakpoints: 1400px (sidebar 290px, composer rail hidden), 1100px (shell
  stacks vertically, side-lower hidden, brand row 64px), 860px (chat split
  stacks vertically, choices title shrinks), 640px (chat suggestions 1-col,
  Jobs button icon-only, user bubble 88%, greeting 30px), 520px (login/
  choices padding).
- Accessibility already in: labelled inputs with error associations,
  `aria-expanded`/`aria-pressed`/`aria-current` on sidebar toggle, Chat nav
  item and wizard steps, wizard options as labelled toggle buttons,
  focus-visible rose outlines, `aria-live` hints/status, tiles keyboard
  operable (Enter/Space) with Yes/No keyboard-bubble guard.

## 11. Backend integration map (for the backend laptop)

Keep the frontend contracts; swap only the marked internals:

| Frontend dummy | Swap point | Real backend equivalent |
|---|---|---|
| `loginWithEmail` / `signupWithEmail` (600ms mock) | `src/auth.ts` bodies | POST login/signup; return user (+token — extend `AuthUser`/`storeUser` accordingly); keep throwing `AuthError` with messages for the banner |
| `storeUser`/`getStoredUser` local/session storage | `src/auth.ts` | Token/session storage per your auth scheme; `getStoredUser` becomes session restore |
| `storeChoices` / `hasCompletedChoices` / pending flag | `src/auth.ts` | POST onboarding preferences `{ 'choice-1': 'a', ... }`; ideally a server-side onboarding-completed flag on the user (then `pendingChoices` local flag can be deleted) |
| Generic chat reply (700ms echo) | `sendMessage` in `src/Chat.tsx` | POST/stream LLM chat; append streamed assistant text as `assistant` messages |
| Jobs turn: local `JOBS` array + 900ms `appendJobsReply` | `showJobs`/`appendJobsReply` + `JOBS` const | Send the find-jobs prompt to the LLM/search endpoint; returned `Job[]` (exact shape in §8.7) renders as the `jobs` message (intro text + carousel) |
| Yes/No `decisions` state | `decide()` in `Chat.tsx` | POST `{ jobId, decision: 'yes' | 'no' }`; currently in-memory only |
| Attach `+` button notice | `showComingSoonNotice` | Real file upload when ready |

Suggested payload shapes to align with existing backend (adapt names to yours):

```ts
type AuthUser = { id?: string; name: string; email: string };
type ChoiceSelections = Record<string, 'a' | 'b'>;
type Job = { id: string; title: string; company: string; location: string;
             type: string; salary: string; posted: string; tags: string[];
             about: string; responsibilities: string[]; requirements: string[] };
type JobDecision = 'yes' | 'no';
```

## 12. Known limitations / quirks (intentional dummies)

- Chat history, Yes/No decisions, jobs-shown flag, carousel index, sidebar
  collapsed state: **in-memory only** — page reload resets the whole chat.
- Wizard selections reset on mid-wizard refresh (only the pending gate persists).
- Mock auth accepts any well-formed email; re-signing-up with an email that
  already has stored choices skips the wizard; login display name is derived
  from the email prefix.
- Attach button, model pill (topbar), suggestion chips, forgot-password:
  placeholders/notices only. No mic/voice button (removed on purpose).
- Dashboard/HiddenJobs unreachable until sidebar nav is re-added item by item.
- Choice-card A/B content and jobs/JD content are empty/dummy placeholders.
- No tests. Verification to date: `npm run lint` clean + `npm run build`
  passes, plus manual dev testing of the flows below.

## 13. Rebuild checklist (order that worked here)

1. Scaffold Vite React-TS; install `lucide-react` + Fontsource Inter/Instrument Serif.
2. Copy design tokens + `hero-bg.webp`; port `ui.tsx` (BrandMark/Ring/Switch).
3. `auth.ts` mock layer with the exact storage keys in §5.1.
4. `Login.tsx` (§5.2) → `ChoiceCards.tsx` (§6).
5. `Sidebar.tsx` (§7), then `Chat.tsx` (§8: empty state → composer → dummy
   send → Jobs turn → carousel → Show-all/JD pane).
6. Wire `App.tsx` gates (§4); add legacy `Dashboard.tsx`/`HiddenJobs.tsx`/`data.ts`.
7. Port CSS section-by-section (§10); keep `overflow:hidden` + `100vh` chat panes.
8. `npm run lint && npm run build`, then run the manual test script (§14).

## 14. Manual test script (expected results)

1. Fresh visit (cleared storage) → Login screen. Submit empty/invalid →
   inline errors. Toggle "Create one" → signup fields appear.
2. Sign up (name, valid email, password ≥8, matching confirm) → wizard card 1
   of 4. Next disabled until A/B picked; pick → Next through all 4 (Back
   preserves picks; step bars clickable backwards) → **Continue** → Chat
   landing, greeting with your first name.
3. Sign out (sidebar bottom) → Login again → login goes **straight to Chat**
   (no wizard).
4. Refresh on Chat → still Chat. Sidebar toggle → rail (76px, icon-only
   Chat/Sign out), expand restores.
5. Send a normal message → user bubble + typing dots → dummy echo reply.
   Click **Jobs** → your "Find hidden jobs matching my profile" bubble →
   typing dots → assistant reply with one visible job card; scroll/dots/‹›
   move through all 3. Mark one Yes, one No (badges stay changeable; pane
   does not open).
6. Click the visible card → 50/50 split, JD on right. **← All jobs** → right
   pane becomes the stacked all-companies list (decision badges visible).
   Click another company → its JD. ✕ → pane closes, chat full width.
7. **Show all** from the carousel reopens the stacked list. Typing
   "find relevant jobs" in the composer produces the same in-chat flow.
8. Sign up with a *new* email → wizard again; refresh mid-wizard → wizard
   restarts at card 1; Skip → Chat (and next login skips wizard).
