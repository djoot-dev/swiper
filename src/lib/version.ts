export function formatCalVer(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}.${month}.${day}`
}

export function formatVersionLabel(version: string, commitSha: string): string {
  const cleanVersion = version.trim()
  const cleanSha = commitSha.trim()
  return cleanSha ? `${cleanVersion} · ${cleanSha}` : cleanVersion
}

export function formatBuildTime(iso: string): string {
  if (!iso) return 'Unknown'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
  } catch {
    return iso
  }
}

export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev'
export const APP_COMMIT_SHA =
  typeof __APP_COMMIT_SHA__ !== 'undefined' ? __APP_COMMIT_SHA__ : 'local'
export const APP_BUILD_TIME =
  typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : ''
export const APP_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev-local'
export const APP_SEMVER =
  typeof __APP_SEMVER__ !== 'undefined' ? __APP_SEMVER__ : '1.0.0'

export const APP_VERSION_LABEL = formatVersionLabel(APP_VERSION, APP_COMMIT_SHA)
export const APP_FULL_VERSION_TEXT = `Swiper ${APP_VERSION_LABEL} (v${APP_SEMVER})`
