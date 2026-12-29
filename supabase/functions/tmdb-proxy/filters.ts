import type { DiscoverFilters, NormalizedItem } from "./types.ts";

const NON_EN_LANGUAGES = "ko|ja|fr|es|de|it|zh|pt|sv|da|hi|no|pl|ru|th|tr|nl|fa";

export function parseDiscoverFilters(raw: unknown): DiscoverFilters {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const out: DiscoverFilters = {};
  if (typeof obj.minYear === "number" && Number.isFinite(obj.minYear) && obj.minYear >= 1900) {
    out.minYear = Math.floor(obj.minYear);
  }
  if (typeof obj.maxYear === "number" && Number.isFinite(obj.maxYear) && obj.maxYear >= 1900) {
    out.maxYear = Math.floor(obj.maxYear);
  }
  if (typeof obj.minRuntime === "number" && Number.isFinite(obj.minRuntime) && obj.minRuntime >= 1) {
    out.minRuntime = Math.floor(obj.minRuntime);
  }
  if (typeof obj.maxRuntime === "number" && Number.isFinite(obj.maxRuntime) && obj.maxRuntime >= 30) {
    out.maxRuntime = Math.floor(obj.maxRuntime);
  }
  if (Array.isArray(obj.languages)) {
    const langs = [
      ...new Set(
        obj.languages
          .map((x) => String(x ?? "").trim().toLowerCase())
          .filter((l) => l === "non-en" || /^[a-z]{2}$/.test(l))
      ),
    ];
    if (langs.length > 0) out.languages = langs.slice(0, 12);
  } else if (typeof obj.language === "string" && obj.language.trim()) {
    const lang = obj.language.trim().toLowerCase();
    if (lang === "non-en" || /^[a-z]{2}$/.test(lang)) {
      out.language = lang;
      out.languages = [lang];
    }
  }
  if (Array.isArray(obj.watchProviders)) {
    const ids = [
      ...new Set(obj.watchProviders.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)),
    ];
    if (ids.length > 0) out.watchProviders = ids.slice(0, 8);
  }
  if (typeof obj.watchRegion === "string" && /^[a-zA-Z]{2}$/.test(obj.watchRegion.trim())) {
    out.watchRegion = obj.watchRegion.trim().toUpperCase();
  }
  return out;
}

export function applyDiscoverFilters(
  params: Record<string, string>,
  mediaType: "movie" | "tv",
  filters?: DiscoverFilters
) {
  if (!filters) return;
  const datePrefix = mediaType === "movie" ? "primary_release_date" : "first_air_date";
  if (filters.minYear) params[`${datePrefix}.gte`] = `${filters.minYear}-01-01`;
  if (filters.maxYear) params[`${datePrefix}.lte`] = `${filters.maxYear}-12-31`;
  if (filters.minRuntime) params["with_runtime.gte"] = String(filters.minRuntime);
  if (filters.maxRuntime) params["with_runtime.lte"] = String(filters.maxRuntime);
  const langs =
    filters.languages && filters.languages.length > 0
      ? filters.languages
      : filters.language
        ? [filters.language]
        : [];
  if (langs.length > 0) {
    const hasEn = langs.includes("en");
    const hasNonEn = langs.includes("non-en");
    if (hasNonEn && !hasEn) {
      params.with_original_language = NON_EN_LANGUAGES;
    } else if (!hasNonEn) {
      const codes = [...new Set(langs.filter((l) => /^[a-z]{2}$/.test(l)))];
      if (codes.length > 0) params.with_original_language = codes.join("|");
    }
  }
  if (filters.watchProviders && filters.watchProviders.length > 0) {
    params.with_watch_providers = filters.watchProviders.join("|");
    params.watch_region = filters.watchRegion || "US";
  }
}

export function matchesServerDiscoverFilters(
  item: NormalizedItem,
  filters?: DiscoverFilters
): boolean {
  if (!filters) return true;
  if (filters.minYear && item.release_year < filters.minYear) return false;
  if (filters.maxYear && item.release_year > filters.maxYear) return false;
  if (filters.minRuntime && item.runtime && item.runtime > 0 && item.runtime < filters.minRuntime) {
    return false;
  }
  if (filters.maxRuntime && item.runtime && item.runtime > 0 && item.runtime > filters.maxRuntime) {
    return false;
  }
  const langs =
    filters.languages && filters.languages.length > 0
      ? filters.languages
      : filters.language
        ? [filters.language]
        : [];
  if (langs.length > 0) {
    const hasEn = langs.includes("en");
    const hasNonEn = langs.includes("non-en");
    if (!(hasEn && hasNonEn)) {
      const itemLang = (item.original_language || "").toLowerCase();
      if (
        itemLang &&
        !langs.some((lang) => (lang === "non-en" ? itemLang !== "en" : itemLang === lang))
      ) {
        return false;
      }
    }
  }
  return true;
}

export function parseStringList(raw: unknown, max = 6): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = String(item ?? "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= max) break;
  }
  return out;
}
