# Study Flow — Design System (`DESIGN.md`)

## 1. Visual Theme & Atmosphere

**Study Flow** is the focused, mobile-first AI personal revision workspace in the **日宅** web suite. Synthesizing **`Linear`**'s precision dark-mode surface hierarchy and **`Notion`**'s calm reading clarity and soft semantic color tags:

- **Focused Dual-Mode Precision:** Equally polished in daylight (`#f6f8fa` cool paper canvas) and late-night revision (`#0b0e14` deep charcoal-slate four-step surface ladder).
- **Single Brand Voltage (`#5e6ad2`):** Linear-inspired indigo drives primary CTAs (`Sign in`, `New course`, `Upload material`, `Practice`), progress bars, and keyboard focus rings—guaranteeing high contrast in both light and dark themes.
- **Readable Semantic Signals:** Soft pastel status badges (Mint for *Reviewed*, Amber for *To review*, Sky/Green/Lavender for dashboard metrics) restore scannable hierarchy without visual noise.
- **Privacy & Bilingual Ready:** Supports Traditional Chinese (`繁體中文`) and English (`EN`), unified with the **eTravel** brand name and the shared **日宅 App Switcher**.

---

## 2. Color Palette & Roles

### Light Mode
| Token | Hex | Functional Role |
| :--- | :--- | :--- |
| `--background` | `#f6f8fa` | Page canvas (bound to both `html` and `body`) |
| `--surface` | `#ffffff` | Cards, topbar, dialogs |
| `--surface-soft` | `#eef1f6` | Secondary buttons, Chinese explanation box, feedback wells |
| `--border` | `#dce2ea` | Default 1px card and input hairlines |
| `--border-strong` | `#c1cad6` | Hover and form control borders |
| `--text` | `#181c24` | Primary headings and body notes |
| `--muted` | `#5d6675` | Captions, metadata, helper copy |
| `--accent` | `#5e6ad2` | Primary CTA fill, progress fill, active workspace tab |
| `--accent-hover` | `#4c58bf` | Primary CTA hover state |
| `--on-accent` | `#ffffff` | Primary CTA text |

### Dark Mode (4-Step Surface Ladder)
| Token | Hex | Functional Role |
| :--- | :--- | :--- |
| `--background` | `#0b0e14` | Level-0 canvas (`html` + `body`, `min-height: 100dvh`) |
| `--surface` | `#131820` | Level-1 cards, sticky topbar, dialogs |
| `--surface-soft` | `#1a212e` | Level-2 secondary buttons, inset notes, inputs |
| `--surface-elevated` | `#232c3d` | Level-3 hover surfaces |
| `--border` | `#273145` | Crisp 1px dark hairline borders |
| `--border-strong` | `#3a4863` | Input and hover borders |
| `--text` | `#eef2f7` | High-contrast primary copy |
| `--muted` | `#94a0b8` | Secondary captions and timestamps |
| `--accent` | `#5e6ad2` | High-contrast primary CTA fill (`> 4.5:1` with white label) |
| `--accent-hover` | `#717ce0` | Primary CTA hover in dark mode |

### Semantic Status Tokens
| Role | Light Bg / Ink | Dark Bg / Ink | Usage |
| :--- | :--- | :--- | :--- |
| Success / Reviewed | `#e4f7ec` / `#157347` | `rgba(39,166,68,.2)` / `#7ee797` | `.badge.done`, `Pages reviewed` icon |
| Pending / To Review | `#fef3c7` / `#9a5b08` | `rgba(245,158,11,.2)` / `#fcd34d` | `.badge` (unreviewed) |
| Info / Courses | `#e7f1ff` / `#2563eb` | `rgba(59,130,246,.2)` / `#84b8ff` | `Courses` summary icon |
| Schedule / Exam | `#eef0ff` / `#5e6ad2` | `rgba(129,140,248,.22)` / `#b4beff` | `Next exam` summary icon |
| Danger | `#feeceb` / `#c9372c` | `rgba(239,68,68,.2)` / `#ff8f87` | `Delete course`, `Delete material` |

---

## 3. Typography Rules

- **Primary Font Stack:** `'Inter', 'Noto Sans TC', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`
- **Reading Notes (`.page-content`):** `15px`, line-height `1.68` for effortless bilingual English + Chinese reading.
- **Display `h1`:** `clamp(1.85rem, 4.4vw, 2.85rem)`, weight `750`, tracking `-0.035em`.

---

## 4. Component Stylings

- **Topbar (`64px`):** Sticky surface with 1px bottom border. Left holds Study Flow mark + title; right holds Language Toggle (`繁中 / EN`), Theme Toggle (`☀ / ☾`), Sign Out (when authenticated), and the **日宅 App Switcher**.
- **Primary Button (`.button.primary`):** Indigo `--accent`, white text, centered flex layout (`gap: 8px`), `min-height: 44px`, `10px` radius—crisp and obvious in both light and dark modes.
- **Text Link Button (`.text-button`):** Underlined secondary link styling with clear accent hover so actions like `Forgot your password?` are unmistakably interactive.
- **Course Workspace Tabs (`.workspace-tabs`):** Segmented horizontal pill tabs (`Notes`, `Materials`, `Attempts`) with live count badges below the progress + daily plan cards, preventing endless single-page scrolling on phones.
- **Knowledge Cards:** Distinct `.badge` (Amber *To review*) vs `.badge.done` (Mint *Reviewed*), soft inset Chinese explanation block, and ≥44px action buttons.

---

## 5. Layout Principles

- Max width `1120px`, clean `24px` desktop / `16px` mobile padding.
- Mobile sign-in screen condenses hero vertical spacing so the email, password, and primary `Sign in` CTA fit cleanly above the `844px` mobile fold.

---

## 6. Depth & Elevation

- Flat-layered elevation via distinct surface steps + `1px solid var(--border)` (no muddy shadows); dialogs elevate with soft backdrop blur (`rgba(8, 11, 18, 0.72)`).

---

## 7. Do's and Don'ts

### Do
- Always bind `background: var(--background)` on `html` AND `body` with `min-height: 100dvh`.
- Validate account authorization via `client.rpc('revision_is_authorized')`—never hardcode personal email addresses in public frontend files.
- Keep `Sign in` CTA centered with its trailing arrow (`gap: 8px`).

### Don't
- Don't flatten `.blue`, `.green`, `.purple`, or `.badge.done` back to identical monochrome gray.
- Don't use dark charcoal (`#24292f`) for primary buttons on dark-mode cards (`#131820`).
- Don't refer to `eTravel` as `Travel-planner` in user-facing copy.

---

## 8. Responsive Behavior

| Breakpoint | Width | Key Adjustments |
| :--- | :--- | :--- |
| Desktop | `≥ 900px` | 2-column Auth layout (`1fr 410px`); 3-column summary & course grids; 2-column progress/plan row |
| Tablet | `701px – 899px` | 2-column course grid; full workspace toolbar |
| Mobile | `≤ 700px` | Compact auth hero (sign-in above fold); 2+1 summary grid; single-column courses; tabbed course workspace |

---

## 9. Agent Prompt Guide

- Preserve all existing DOM IDs referenced by `revision-ui.js` (`material-list`, `draft-review`, `page-list`, `attempt-list`, all `<dialog>` IDs) and run `npm test` + `npm run check` after every change.
