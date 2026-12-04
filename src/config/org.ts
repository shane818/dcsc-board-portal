// Organization-specific configuration driven by environment variables.
// Defaults are set for DCSC — the existing deployment needs no env changes.
// A second deployment (e.g. DC SCORES) sets VITE_ORG_* vars in Vercel.

const logoPath: string = import.meta.env.VITE_ORG_LOGO_PATH ?? '/dcsc-logo.png'
const shortName: string = import.meta.env.VITE_ORG_SHORT_NAME ?? 'DCSC'

// Month the fiscal year starts, 1–12. DCSC: August 1. DC SCORES: September 1.
// VITE_ORG_FISCAL_YEAR_START_MONTH overrides.
function fiscalYearStartMonth(): number {
  const n = Number(import.meta.env.VITE_ORG_FISCAL_YEAR_START_MONTH)
  if (Number.isInteger(n) && n >= 1 && n <= 12) return n
  return shortName.trim().toUpperCase() === 'DC SCORES' ? 9 : 8
}

export const org = {
  name:        import.meta.env.VITE_ORG_NAME         ?? 'DC Soccer Club',
  shortName,
  tagline:     import.meta.env.VITE_ORG_TAGLINE       ?? 'Developing Character, Strengthening Community',
  founded:     import.meta.env.VITE_ORG_FOUNDED       ?? '1977',
  location:    import.meta.env.VITE_ORG_LOCATION      ?? 'Washington, DC',
  logoPath,
  // Logo has dark lettering on a transparent background, so it needs a white
  // backing on dark surfaces (navy sidebar/login, night mode). The DC SCORES
  // logo does; the DCSC shield doesn't. VITE_ORG_LOGO_ON_LIGHT=true|false overrides.
  logoOnLight: (import.meta.env.VITE_ORG_LOGO_ON_LIGHT ?? String(logoPath.includes('dc-scores'))) === 'true',
  faviconPath: import.meta.env.VITE_ORG_FAVICON_PATH  ?? '/favicon.svg',
  accentColor: import.meta.env.VITE_ORG_ACCENT_COLOR  ?? '#C41E3A',
  fiscalYearStartMonth: fiscalYearStartMonth(),
}
