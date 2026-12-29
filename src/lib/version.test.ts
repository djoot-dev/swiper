import { describe, expect, test } from 'bun:test'
import {
  APP_BUILD_ID,
  APP_BUILD_TIME,
  APP_COMMIT_SHA,
  APP_FULL_VERSION_TEXT,
  APP_SEMVER,
  APP_VERSION,
  APP_VERSION_LABEL,
  formatBuildTime,
  formatCalVer,
  formatVersionLabel,
} from './version'

describe('version helpers', () => {
  test('formatCalVer formats UTC dates with zero-padded month and day', () => {
    expect(formatCalVer(new Date('2026-01-05T23:59:59.000Z'))).toBe('2026.01.05')
    expect(formatCalVer(new Date('2026-12-29T08:30:00.000Z'))).toBe('2026.12.29')
  })

  test('formatVersionLabel combines version and commit SHA when present', () => {
    expect(formatVersionLabel('2026.12.29', '5235185')).toBe('2026.12.29 · 5235185')
    expect(formatVersionLabel('2026.12.29', '')).toBe('2026.12.29')
    expect(formatVersionLabel('2026.12.29', '   ')).toBe('2026.12.29')
  })

  test('formatBuildTime handles empty, invalid, and valid ISO timestamps', () => {
    expect(formatBuildTime('')).toBe('Unknown')
    expect(formatBuildTime('not-a-date')).toBe('not-a-date')
    const formatted = formatBuildTime('2026-12-29T08:30:00.000Z')
    expect(formatted.length).toBeGreaterThan(0)
    expect(formatted).not.toBe('Unknown')
  })

  test('provides safe fallback constants outside Vite builds', () => {
    expect(APP_VERSION).toBe('dev')
    expect(APP_COMMIT_SHA).toBe('local')
    expect(APP_BUILD_TIME).toBe('')
    expect(APP_BUILD_ID).toBe('dev-local')
    expect(APP_SEMVER).toBe('1.0.0')
    expect(APP_VERSION_LABEL).toBe('dev · local')
    expect(APP_FULL_VERSION_TEXT).toBe('Swiper dev · local (v1.0.0)')
  })
})
