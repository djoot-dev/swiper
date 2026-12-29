import { computed, ref } from 'vue'

export const REGION_STORAGE_KEY = 'swiper:region'

export interface RegionOption {
  code: string
  name: string
}

export const REGION_OPTIONS: RegionOption[] = [
  { code: 'AR', name: 'Argentina' },
  { code: 'AU', name: 'Australia' },
  { code: 'AT', name: 'Austria' },
  { code: 'BE', name: 'Belgium' },
  { code: 'BR', name: 'Brazil' },
  { code: 'CA', name: 'Canada' },
  { code: 'CL', name: 'Chile' },
  { code: 'CO', name: 'Colombia' },
  { code: 'CZ', name: 'Czechia' },
  { code: 'DK', name: 'Denmark' },
  { code: 'FI', name: 'Finland' },
  { code: 'FR', name: 'France' },
  { code: 'DE', name: 'Germany' },
  { code: 'GR', name: 'Greece' },
  { code: 'HK', name: 'Hong Kong' },
  { code: 'HU', name: 'Hungary' },
  { code: 'IN', name: 'India' },
  { code: 'ID', name: 'Indonesia' },
  { code: 'IE', name: 'Ireland' },
  { code: 'IL', name: 'Israel' },
  { code: 'IT', name: 'Italy' },
  { code: 'JP', name: 'Japan' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'MX', name: 'Mexico' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'NO', name: 'Norway' },
  { code: 'PH', name: 'Philippines' },
  { code: 'PL', name: 'Poland' },
  { code: 'PT', name: 'Portugal' },
  { code: 'RO', name: 'Romania' },
  { code: 'SG', name: 'Singapore' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'KR', name: 'South Korea' },
  { code: 'ES', name: 'Spain' },
  { code: 'SE', name: 'Sweden' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'TW', name: 'Taiwan' },
  { code: 'TH', name: 'Thailand' },
  { code: 'TR', name: 'Türkiye' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
]

const REGION_NAME_BY_CODE = new Map(REGION_OPTIONS.map((r) => [r.code, r.name]))

export function normalizeRegionCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const upper = value.trim().toUpperCase()
  if (!upper || upper === 'AUTO') return null
  return /^[A-Z]{2}$/.test(upper) ? upper : null
}

export function detectBrowserRegion(): string {
  try {
    const lang = typeof navigator !== 'undefined' ? navigator.language || '' : ''
    const parts = lang.split(/[-_]/)
    const region = parts[1]?.toUpperCase()
    if (region && /^[A-Z]{2}$/.test(region)) return region
  } catch {
    // ignore
  }
  return 'US'
}

export function regionCodeToFlag(code: string): string {
  const normalized = normalizeRegionCode(code)
  if (!normalized) return ''
  return String.fromCodePoint(
    0x1f1e6 + normalized.charCodeAt(0) - 65,
    0x1f1e6 + normalized.charCodeAt(1) - 65
  )
}

export function getRegionName(code: string): string {
  const normalized = normalizeRegionCode(code) ?? code.trim().toUpperCase()
  const known = REGION_NAME_BY_CODE.get(normalized)
  if (known) return known
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const display = new Intl.DisplayNames(['en'], { type: 'region' }).of(normalized)
      if (display && display !== normalized && display !== 'Unknown Region') {
        return display
      }
    }
  } catch {
    // ignore
  }
  return normalized
}

export function getRegionLabel(code: string): string {
  const normalized = normalizeRegionCode(code) ?? code.trim().toUpperCase()
  const name = getRegionName(normalized)
  return name !== normalized ? `${name} (${normalized})` : normalized
}

function readStoredRegion(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return normalizeRegionCode(localStorage.getItem(REGION_STORAGE_KEY))
  } catch {
    return null
  }
}

export const preferredRegion = ref<string | null>(readStoredRegion())

export const effectiveRegion = computed<string>(
  () => preferredRegion.value ?? detectBrowserRegion()
)

export function getEffectiveRegion(): string {
  return effectiveRegion.value
}

export function setPreferredRegion(code: string | null): string | null {
  const normalized = normalizeRegionCode(code)
  preferredRegion.value = normalized
  try {
    if (typeof localStorage !== 'undefined') {
      if (normalized) {
        localStorage.setItem(REGION_STORAGE_KEY, normalized)
      } else {
        localStorage.removeItem(REGION_STORAGE_KEY)
      }
    }
  } catch {
    // ignore storage errors
  }
  return normalized
}

export function syncRegionFromUserMetadata(
  metadata: Record<string, unknown> | undefined | null
): void {
  if (!metadata || typeof metadata !== 'object' || !('region' in metadata)) {
    return
  }
  setPreferredRegion(normalizeRegionCode(metadata.region))
}
