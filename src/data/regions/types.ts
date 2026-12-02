export type RegionBlock = {
  id: string;
  label: string;
  color: string;
};

export type RegionQA = {
  q: string;
  a: string;
};

export type CountrySubdivision = {
  /** 国別ユニークID（例: "jp-01"） */
  id: string;
  /** 地図データ（TopoJSON）のフィーチャーID文字列（日本なら "1"〜"47"） */
  mapId: string;
  /** 親国の ISO3 コード（大文字、例: "JPN"） */
  countryIso3: string;
  nameJa: string;
  nameEn: string;
  /** 検索用の読みがな */
  kana?: string;
  /** 県庁所在地・州都 */
  capital: string;
  /** 所属地方ブロックID */
  blockId: string;
  /** 1行ハイライト */
  tagline: string;
  stats: {
    /** 人口（人） */
    population: number;
    /** 面積（km²） */
    area: number;
    /** 域内総生産（国の gdpUnitLabel に準拠） */
    gdp?: number;
  };
  geography: {
    climate: string;
    features: string;
    neighbors: string[];
  };
  culture: {
    specialties: string[];
    industries: string[];
    landmarks: string[];
    food: string;
  };
  history: string;
  examPoints: RegionQA[];
};

export type MapInsetConfig = {
  id: string;
  label: string;
  featureIds: string[];
  box: { x: number; y: number; width: number; height: number };
  center: [number, number];
  scale: number;
};

export type CountryRegionConfig = {
  countryIso3: string;
  /** 行政区画の日本語呼称（例: "都道府県", "州"） */
  unitLabel: string;
  /** 庁所在地の呼称（例: "県庁所在地", "州都"） */
  capitalLabel: string;
  /** 域内GDPの単位表記（例: "兆円"） */
  gdpUnitLabel: string;
  blocks: RegionBlock[];
  mapConfig: {
    width: number;
    height: number;
    objectKey: string;
    featureIdProp: string;
    main: {
      center: [number, number];
      scale: number;
      translate: [number, number];
    };
    insets?: MapInsetConfig[];
  };
  subdivisions: CountrySubdivision[];
  /** 統計データの出典・基準年 */
  sources?: string[];
  /** TopoJSON の動的インポート */
  loadTopoJson: () => Promise<unknown>;
};

export type SubdivisionRanking = {
  populationRank: number;
  areaRank: number;
  densityRank: number;
  gdpRank?: number | undefined;
  total: number;
};
