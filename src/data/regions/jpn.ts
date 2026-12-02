import type { CountryRegionConfig } from "./types";
import { JPN_EAST_PREFECTURES } from "./jpnEast";
import { JPN_WEST_PREFECTURES } from "./jpnWest";

export const JPN_REGION_CONFIG: CountryRegionConfig = {
  countryIso3: "JPN",
  unitLabel: "都道府県",
  capitalLabel: "県庁所在地",
  gdpUnitLabel: "兆円",
  blocks: [
    { id: "hokkaido", label: "北海道", color: "#38bdf8" },
    { id: "tohoku", label: "東北", color: "#60a5fa" },
    { id: "kanto", label: "関東", color: "#34d399" },
    { id: "chubu", label: "中部", color: "#a3e635" },
    { id: "kinki", label: "近畿", color: "#fbbf24" },
    { id: "chugoku", label: "中国", color: "#fb923c" },
    { id: "shikoku", label: "四国", color: "#f472b6" },
    { id: "kyushu", label: "九州・沖縄", color: "#c084fc" },
  ],
  mapConfig: {
    width: 640,
    height: 550,
    objectKey: "japan",
    featureIdProp: "id",
    main: {
      center: [137.3, 38.0],
      scale: 1640,
      translate: [338, 286],
    },
    insets: [
      {
        id: "okinawa",
        label: "沖縄県",
        featureIds: ["47"],
        box: { x: 16, y: 58, width: 168, height: 118 },
        center: [127.5, 26.25],
        scale: 2850,
      },
    ],
  },
  subdivisions: [...JPN_EAST_PREFECTURES, ...JPN_WEST_PREFECTURES],
  sources: [
    "人口：総務省統計局「令和7年国勢調査（確定値）」（2025年10月1日現在・2026年9月29日公表）",
    "面積：国土地理院「全国都道府県市区町村別面積調」（2026年7月1日現在・2026年9月25日公表）",
    "域内総生産：内閣府「県民経済計算」（2023年度名目・2026年11月5日公表）",
  ],
  loadTopoJson: () => import("./jpn.topo.json").then((m) => m.default),
};
