/**
 * Day / night appearance. The choice is per device (localStorage); "auto"
 * follows the device's own light/dark setting. index.html applies the saved
 * choice before React loads so the page never flashes white at night.
 */
export type ThemePref = 'light' | 'dark' | 'auto'

const KEY = 'portal-theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function applyTheme(pref: ThemePref = getThemePref()): void {
  const dark = pref === 'dark' || (pref === 'auto' && media().matches)
  document.documentElement.classList.toggle('dark', dark)
  window.dispatchEvent(new Event(THEME_EVENT))
}

/** Fired on window whenever the look changes. */
export const THEME_EVENT = 'portal-theme-change'

export function isNightNow(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
  } catch {
    /* storage blocked: still apply for this visit */
  }
  applyTheme(pref)
}

/** Keep "auto" in step when the device switches between day and night. */
export function watchSystemTheme(): void {
  media().addEventListener('change', () => {
    if (getThemePref() === 'auto') applyTheme('auto')
  })
}
