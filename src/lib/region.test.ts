import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  REGION_OPTIONS,
  REGION_STORAGE_KEY,
  detectBrowserRegion,
  getEffectiveRegion,
  getRegionLabel,
  getRegionName,
  normalizeRegionCode,
  preferredRegion,
  regionCodeToFlag,
  setPreferredRegion,
  syncRegionFromUserMetadata,
} from './region'

const originalLocalStorage = globalThis.localStorage

function createMemoryStorage() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => {
      store.clear()
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size
    },
  } as Storage
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  })
  setPreferredRegion(null)
})

afterEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: originalLocalStorage,
    configurable: true,
    writable: true,
  })
})

describe('normalizeRegionCode', () => {
  test('normalizes valid 2-letter codes', () => {
    expect(normalizeRegionCode('us')).toBe('US')
    expect(normalizeRegionCode(' gb ')).toBe('GB')
    expect(normalizeRegionCode('DE')).toBe('DE')
  })

  test('treats AUTO, empty, invalid, and non-string values as null', () => {
    expect(normalizeRegionCode('')).toBeNull()
    expect(normalizeRegionCode('   ')).toBeNull()
    expect(normalizeRegionCode('auto')).toBeNull()
    expect(normalizeRegionCode('AUTO')).toBeNull()
    expect(normalizeRegionCode('USA')).toBeNull()
    expect(normalizeRegionCode('1')).toBeNull()
    expect(normalizeRegionCode('12')).toBeNull()
    expect(normalizeRegionCode(null)).toBeNull()
    expect(normalizeRegionCode(undefined)).toBeNull()
    expect(normalizeRegionCode(42)).toBeNull()
  })
})

describe('setPreferredRegion & getEffectiveRegion', () => {
  test('persists valid region to localStorage and updates effectiveRegion', () => {
    expect(setPreferredRegion('se')).toBe('SE')
    expect(preferredRegion.value).toBe('SE')
    expect(getEffectiveRegion()).toBe('SE')
    expect(globalThis.localStorage.getItem(REGION_STORAGE_KEY)).toBe('SE')
  })

  test('removes localStorage entry when cleared and falls back to browser region', () => {
    setPreferredRegion('JP')
    expect(setPreferredRegion(null)).toBeNull()
    expect(preferredRegion.value).toBeNull()
    expect(globalThis.localStorage.getItem(REGION_STORAGE_KEY)).toBeNull()
    expect(getEffectiveRegion()).toBe(detectBrowserRegion())
  })
})

describe('syncRegionFromUserMetadata', () => {
  test('updates region when metadata includes a valid region', () => {
    syncRegionFromUserMetadata({ region: 'fr' })
    expect(preferredRegion.value).toBe('FR')
    expect(globalThis.localStorage.getItem(REGION_STORAGE_KEY)).toBe('FR')
  })

  test('resets region to null when metadata explicitly sets region to null', () => {
    setPreferredRegion('CA')
    syncRegionFromUserMetadata({ region: null })
    expect(preferredRegion.value).toBeNull()
    expect(globalThis.localStorage.getItem(REGION_STORAGE_KEY)).toBeNull()
  })

  test('leaves current local region intact when metadata omits region key', () => {
    setPreferredRegion('AU')
    syncRegionFromUserMetadata({ theme: 'dark' })
    expect(preferredRegion.value).toBe('AU')
    syncRegionFromUserMetadata(undefined)
    expect(preferredRegion.value).toBe('AU')
    syncRegionFromUserMetadata(null)
    expect(preferredRegion.value).toBe('AU')
  })
})

describe('getRegionLabel & REGION_OPTIONS', () => {
  test('returns formatted label for known region codes', () => {
    expect(getRegionLabel('US')).toBe('United States (US)')
    expect(getRegionLabel('se')).toBe('Sweden (SE)')
    expect(getRegionLabel('GB')).toBe('United Kingdom (GB)')
  })

  test('falls back cleanly for codes outside REGION_OPTIONS', () => {
    expect(getRegionLabel('IS')).toBe('Iceland (IS)')
    expect(getRegionLabel('ZZ')).toBe('ZZ')
  })

  test('REGION_OPTIONS is sorted alphabetically by name and has unique 2-letter codes', () => {
    const names = REGION_OPTIONS.map((r) => r.name)
    const sorted = [...names].sort((a, b) => a.localeCompare(b))
    expect(names).toEqual(sorted)

    const codes = new Set(REGION_OPTIONS.map((r) => r.code))
    expect(codes.size).toBe(REGION_OPTIONS.length)
    for (const code of codes) {
      expect(/^[A-Z]{2}$/.test(code)).toBe(true)
    }
  })
})

describe('regionCodeToFlag & getRegionName', () => {
  test('converts valid 2-letter codes to regional indicator flag emojis', () => {
    expect(regionCodeToFlag('US')).toBe('🇺🇸')
    expect(regionCodeToFlag('se')).toBe('🇸🇪')
    expect(regionCodeToFlag(' gb ')).toBe('🇬🇧')
  })

  test('returns empty string for invalid codes', () => {
    expect(regionCodeToFlag('')).toBe('')
    expect(regionCodeToFlag('AUTO')).toBe('')
    expect(regionCodeToFlag('USA')).toBe('')
    expect(regionCodeToFlag('12')).toBe('')
  })

  test('returns region name without code suffix and falls back cleanly', () => {
    expect(getRegionName('US')).toBe('United States')
    expect(getRegionName('se')).toBe('Sweden')
    expect(getRegionName('IS')).toBe('Iceland')
    expect(getRegionName('ZZ')).toBe('ZZ')
  })
})
