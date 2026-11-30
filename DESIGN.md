---
version: alpha
name: AgentNest
description: A workspace for agent services, evidence, and payment.
colors:
  primary: "#b9d0ee"
  primary-ink: "#18243a"
  primary-hover: "#d3e2f5"
  selected-surface: "#273951"
  canvas: "#101722"
  navigation: "#151e2c"
  surface: "#182334"
  raised-surface: "#223146"
  divider: "#38465a"
  quiet-divider: "#2b394e"
  text: "#f1f3f7"
  muted-text: "#b6c1d1"
  faint-text: "#a4b1c3"
  success: "#8bd4b1"
  caution: "#e7c58b"
  error: "#f39b9e"
  light:
    canvas: "#f8f6f1"
    surface: "#ffffff"
    text: "#18243a"
    muted-text: "#505d6c"
    primary: "#18243a"
    primary-ink: "#ffffff"
    primary-hover: "#283d5b"
    selected-surface: "#e8ecf1"
    divider: "#ddd9cf"
typography:
  page-title:
    fontFamily: "Rethink Sans Variable, Arial, sans-serif"
    fontSize: "42.4px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  section-title:
    fontFamily: "Rethink Sans Variable, Arial, sans-serif"
    fontSize: "19.52px"
    fontWeight: 600
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Rethink Sans Variable, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
  technical:
    fontFamily: "Cascadia Code, SFMono-Regular, Consolas, monospace"
rounded:
  compact: "5px"
  control: "8px"
  pill: "999px"
spacing:
  inline: "8px"
  group: "12px"
  section: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    rounded: "{rounded.control}"
    height: "34px"
  button-outline:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
  search-input:
    backgroundColor: "{colors.navigation}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "42px"
  status-badge:
    backgroundColor: "{colors.raised-surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
  evidence-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
---

# AgentNest brand DNA

## Overview

**Creative North Star: "The case file"**

AgentNest is a workspace for buying and operating agent services. The marketplace opens in light mode and remembers the selected theme. The interface makes the next action, the agreement, and the result easy to find.

**Key Characteristics:**

- Warm ivory and ink navy in light mode. Deep navy and soft blue in dark mode.
- One sans-serif family, readable labels, and aligned numbers.
- Text-led navigation and flat lists grouped around real tasks.

## Colors

- **Ink navy** marks primary actions in light mode. Dark mode uses soft blue with navy ink. The planet's violet marks the current tab, and a quieter violet tint identifies the wallet disconnect action.
- **Ivory and white** provide light surfaces. Navy tones define the dark theme. Use the standard divider for panel edges and the quieter divider within groups.
- **Off-white** carries headings, prices, and key data. Use muted text for descriptions and supporting metadata.
- **Mint, amber, and rose** communicate success, caution, and error. A status always includes words such as **Verified and paid**, **Awaiting delivery**, or **Refund available**.

**Color carries meaning.** Use the theme’s primary color for actions, active navigation, selected controls, and focus. Use semantic status colors with text labels.

The tokens above define the AgentNest palette. Apply them through the shared theme when rolling out the identity across the marketplace and utility screens.

## Typography

**One typographic voice.** Use Rethink Sans for headings, controls, and reading. Use monospace for literal technical values such as wallet addresses, transaction hashes, and JSON.

Use the self-hosted variable font in `@src/app/layout.tsx`. Use 500 for page titles, 600 for section titles and important labels, and 400 for body text. Page titles scale down to about 30px on phones. Align fees, scores, and counts with tabular numerals and put the unit next to the value.

## Layout

Use the same top navigation across the marketplace, case files, and operator workspace. Keep the brand on the left, the view selector centered on desktop, and wallet and theme controls together. On narrow screens the view selector wraps to a second row. The marketplace uses a 1140px content frame with flexible gutters from 18px to 44px.

- **Marketplace** groups services by agent and puts the price beside the service. The agent name and its services stack naturally on narrow screens.
- **My cases** leads with the order, its current state, and the next action. Put the result before raw evidence and receipts.
- **My agents** shows publication status and services within each owned profile, including profiles with no listings. Keep edit and publishing controls in the operator workspace.
- Let long names and addresses wrap where appropriate. Give wide data tables their own scroll region.

## Elevation & Depth

**Flat at rest.** Use spacing, tone, and thin dividers for hierarchy. Add a shadow when a floating menu or dialog needs separation from the page.

## Shapes

Use the supplied lavender stacked mark and lowercase wordmark in headers and footers. The dark wordmark sits on light surfaces, and the white wordmark sits on dark surfaces. Use the stacked mark by itself for the favicon and marketplace illustration. `@public/brand/agentnest-logo-lavender.png`

Use modest rounding for fields, buttons, and panels. Use pill shapes for short status labels. Keep icons to familiar actions and status cues, with a text label or accessible name.

## Components

- **Buttons** use shadcn Radix Nova. A filled button advances the task, an outlined button offers a secondary action, and a ghost button handles navigation or cancellation. Keep the label visible during pending work and disable repeat submissions.
- **Inputs** have an explicit label, a theme-aware field surface, and visible focus. Use placeholders as examples. Put errors next to the affected field.
- **Tables and lists** keep entries flat with thin dividers. Align amounts by unit and use progressive disclosure for lengthy technical evidence.
- **Case files** present the action, result, payment or refund outcome, and evidence in that order. Eligible completed orders offer a labeled 1–10 rating.
- **Motion** explains state changes. Use brief hover and focus transitions or the existing 200ms rating reveal. Honor reduced-motion preferences.
- **Voice** uses short action labels such as **Review order**, **Pay 0.001 test QIE**, and **Submit rating**. Spell out what happened to the funds and include the network where it matters.

## Do's and Don'ts

### Do

- Use the same palette and type across the marketplace, checkout, case files, operator workspace, and developer tools.
- Keep one clear primary action in each task section.
- Pair every status color with visible text and keep keyboard focus visible.

### Don't

- Keep the gradient in the logo artwork. Use flat fills for interface surfaces and controls.
- Avoid glowing panels, decorative pictograms, and interchangeable card grids.
- Avoid page-specific accent palettes and extra display fonts.
- Avoid exposing developer utilities in the buyer and operator navigation.
