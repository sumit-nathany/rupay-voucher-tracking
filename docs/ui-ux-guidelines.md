# CardPerks UI and UX guidelines

Apply these guidelines when designing, building, or reviewing web UI. They capture the direction agreed during the CardPerks redesign; product rules in [REQUIREMENTS.md](../REQUIREMENTS.md) and security and accessibility requirements still apply.

## A coherent visual identity

- Give the app a warm, calm, considered editorial feel with its own personality. Keep the experience recognizable across every screen rather than inventing a separate visual language for each feature.
- Reuse and evolve the shared design system before introducing one-off styles. Use the semantic color, typography, spacing, radius, and shadow tokens in `web/src/app/globals.css`, along with shared components in `web/src/components/ui/` and `web/src/components/layout/`. The existing visual direction combines a warm canvas and forest-green accents, a serif display face, and a clear sans-serif for everyday text. Honor both light and dark themes.
- Keep headings, controls, dropdown arrows, status treatments, spacing, and interaction patterns consistent. New or refactored components should improve the shared experience, not create a second design system.

## Layout and hierarchy

- Center page content in a comfortable, bounded column. Let the content determine its width; do not stretch cards or rows across a large screen simply to fill space. Give genuinely wide content, such as dense tables, more room where needed.
- Keep cards, lists, and dashboards compact enough to scan comfortably. Avoid large empty panels, unnecessary equal-height stretching, and information repeated solely to decorate a screen.
- Put the information and action needed for the task first. Use plain user-facing language such as “your account” and “your cards”; avoid exposing internal concepts such as workspaces unless they help someone make a decision.
- Use progressive disclosure for secondary details, advanced settings, and setup instructions after a connection has been established. Keep the current state and relevant primary action visible. A connected integration can offer setup again through a clear action such as “Reconnect.”
- Prefer a clear current status and a direct control over decorative multi-step “journey” indicators. Keep related labels and controls together, using an inline layout when space permits and wrapping cleanly on small screens.
- Make generic item names meaningful in context: for example, prefix an “any one of” offer with its category. Keep important readiness information visible rather than burying it in options; use a dedicated filter section when controls would otherwise clutter a list. Defaults should match the common task (for example, show all cards rather than silently selecting the first one).

## Mobile and task-focused interactions

- Design every screen for phones as well as desktop. Check representative phone widths (including a narrow screen around 320px and a typical screen around 390px) and a laptop-sized viewport. Check the actual layout, text wrapping, navigation, forms, disclosures, touch targets, overflow, and empty/loading/error states relevant to the change. Do not claim visual verification if it was not performed.
- Make controls easy to reach and tap, allow labels and actions to wrap or stack naturally, and avoid unintended horizontal scrolling. Preserve readable text, contrast, visible focus, accessible labels, and keyboard operation.
- Optimize coupons for quick use at a shop: show the merchant, value, expiry, and code controls prominently without unrelated category, holder, source card, or benefit details on each coupon card. Keep codes masked until explicitly revealed; after reveal, provide Copy and only then show Mark as used. Preserve the established domain rules and server-side security checks.

## Practical verification

For UI changes, inspect the affected states and interactions at desktop and mobile sizes, including expanded and collapsed controls where relevant. Check both themes when touching shared colors or components. Run the verification required by [web/AGENTS.md](../web/AGENTS.md); explain any visual or automated checks that could not be completed.
