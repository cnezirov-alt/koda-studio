/**
 * Single source of truth for the product's public identity.
 *
 * IMPORTANT (legal): This app deliberately does NOT use the "Claude" name,
 * logo, colour scheme or mascot. "Claude" is Anthropic's trademark. Rename the
 * product here in ONE place if you want a different brand before sharing it
 * publicly. Do not reintroduce Anthropic branding into the UI.
 */
export const BRANDING = {
  name: 'Koda Studio',
  tagline: 'Yerli AI İş Stansiyası',
  version: '0.1.0',
  // Neutral, self-chosen accent (indigo) — not Anthropic's palette.
  accent: '#6366f1'
} as const
