import { JPN_REGION_CONFIG } from "./jpn";
import type { CountryRegionConfig, CountrySubdivision, SubdivisionRanking } from "./types";

/**
 * 行政区画（都道府県・州など）対応国のレジストリ。
 * Phase 2 で USA（アメリカ50州）などを追加する際はここに登録するだけで
 * 地図・詳細・検索・進捗が自動で連動する。
 */
export const COUNTRY_REGIONS: Record<string, CountryRegionConfig> = {
  JPN: JPN_REGION_CONFIG,
};

export function getCountryRegionConfig(iso3: string): CountryRegionConfig | undefined {
  return COUNTRY_REGIONS[iso3.toUpperCase()];
}

export function hasCountryRegions(iso3: string): boolean {
  return iso3.toUpperCase() in COUNTRY_REGIONS;
}

export function getAllSubdivisions(): CountrySubdivision[] {
  return Object.values(COUNTRY_REGIONS).flatMap((cfg) => cfg.subdivisions);
}

export function getSubdivisionById(iso3: string, regionId: string): CountrySubdivision | undefined {
  const cfg = getCountryRegionConfig(iso3);
  if (!cfg) return undefined;
  return cfg.subdivisions.find((s) => s.id === regionId || s.mapId === regionId);
}

export function getBlockLabel(config: CountryRegionConfig, blockId: string): string {
  return config.blocks.find((b) => b.id === blockId)?.label ?? "";
}

export function getBlockColor(config: CountryRegionConfig, blockId: string): string {
  return config.blocks.find((b) => b.id === blockId)?.color ?? "#94a3b8";
}

/**
 * 同一国内でのランキング（人口・面積・人口密度・GDP）を算出
 */
export function computeSubdivisionRanking(
  config: CountryRegionConfig,
  sub: CountrySubdivision,
): SubdivisionRanking {
  const list = config.subdivisions;
  const total = list.length;

  const popSorted = [...list].sort((a, b) => b.stats.population - a.stats.population);
  const areaSorted = [...list].sort((a, b) => b.stats.area - a.stats.area);
  const densitySorted = [...list].sort(
    (a, b) => b.stats.population / Math.max(1, b.stats.area) - a.stats.population / Math.max(1, a.stats.area),
  );

  const populationRank = popSorted.findIndex((x) => x.id === sub.id) + 1;
  const areaRank = areaSorted.findIndex((x) => x.id === sub.id) + 1;
  const densityRank = densitySorted.findIndex((x) => x.id === sub.id) + 1;

  let gdpRank: number | undefined;
  if (sub.stats.gdp !== undefined) {
    const gdpSorted = list
      .filter((x) => x.stats.gdp !== undefined)
      .sort((a, b) => (b.stats.gdp ?? 0) - (a.stats.gdp ?? 0));
    const idx = gdpSorted.findIndex((x) => x.id === sub.id);
    if (idx >= 0) gdpRank = idx + 1;
  }

  return {
    populationRank,
    areaRank,
    densityRank,
    gdpRank,
    total,
  };
}
