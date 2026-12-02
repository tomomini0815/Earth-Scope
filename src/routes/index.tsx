import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { CountryDetail } from "@/components/CountryDetail";
import { CountryDirectory } from "@/components/CountryDirectory";
import { FlagImage } from "@/components/FlagImage";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { WorldMap } from "@/components/WorldMap";
import { Progress } from "@/components/ui/progress";
import { byIso3, byMapId, learnedIds, sortedCountries } from "@/data/lookup";
import { CONTINENTS, continentLabel, type ContinentId, type Country } from "@/data/types";
import { countries } from "@/data/countries";
import { MICROSTATES, microstateById } from "@/data/microstates";
import { getCountryPhoto } from "@/data/countryPhotos";
import { ChevronUp, Plane, X } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useProgress } from "@/stores/progress";
import { cn } from "@/lib/utils";

// おすすめ主要15ヵ国（G7＋各大陸の代表的大国）
const MAJOR_COUNTRIES_ISO3 = [
  "JPN", // 日本
  "USA", // アメリカ合衆国
  "CHN", // 中国
  "GBR", // イギリス
  "FRA", // フランス
  "DEU", // ドイツ
  "ITA", // イタリア
  "CAN", // カナダ
  "AUS", // オーストラリア
  "KOR", // 韓国
  "IND", // インド
  "BRA", // ブラジル
  "EGY", // エジプト
  "ZAF", // 南アフリカ
  "RUS", // ロシア
];

// ピックアップ探検国（世界各地の魅惑的な国々）
const FEATURED_EXPLORER_ISO3S = [
  "ISL", // アイスランド（火山と氷河）
  "NZL", // ニュージーランド（大自然）
  "PER", // ペルー（マチュピチュ）
  "NOR", // ノルウェー（フィヨルド）
  "BTN", // ブータン（ヒマラヤ）
  "KEN", // ケニア（サバンナ）
  "GRC", // ギリシャ（エーゲ海・古代文明）
  "CHE", // スイス（アルプス）
  "MDV", // モルディブ（インド洋の環礁）
  "EGY", // エジプト（ピラミッド）
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "EarthScope - 世界地図で学ぶ地理・歴史" },
      {
        name: "description",
        content:
          "世界地図をクリックして各国の歴史・文化・人口・経済・地理・入試ポイントを学べる EarthScope。クイズと比較機能で学習・受験対策に最適。",
      },
      { property: "og:title", content: "EarthScope - 世界地図で学ぶ" },
      {
        property: "og:description",
        content: "地図から国を選んで学び、クイズで定着。全世界198ヵ国の世界地図学習プラットフォーム EarthScope。",
      },
    ],
  }),
  component: Index,
});

type FilterType = ContinentId | "all" | "microstates" | "visited";
type SheetSnap = "peek" | "half" | "full";

function Index() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<FilterType>("all");
  const [selectedMapId, setSelectedMapId] = useState<string | undefined>();
  const [hoveredMapId, setHoveredMapId] = useState<string | undefined>();
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>("peek");
  const [sheetTab, setSheetTab] = useState<string>("basic");
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);

  const filterScrollRef = useRef<HTMLDivElement | null>(null);
  const filterBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const mapSectionRef = useRef<HTMLDivElement | null>(null);
  const sheetDragRef = useRef<{ startY: number; startTime: number } | null>(null);

  const learned = useProgress((s) => s.learned);
  const visited = useProgress((s) => s.visited ?? []);
  const markLearned = useProgress((s) => s.markLearned);
  const isMobile = useIsMobile();

  const learnedSet = useMemo(() => learnedIds(learned), [learned]);
  const visitedSet = useMemo(() => {
    const s = new Set<string>();
    for (const iso3 of visited) {
      const c = byIso3(iso3);
      if (c) s.add(c.id);
    }
    return s;
  }, [visited]);
  const selected = selectedMapId ? byMapId(selectedMapId) : undefined;
  const hoveredCountry = hoveredMapId ? byMapId(hoveredMapId) : undefined;
  // ホバーした国を優先してリアルタイムプレビュー表示（マウスが外れたら選択中の国に戻る）
  const activeCountry = hoveredCountry ?? selected;
  const isPreview = !!hoveredCountry && hoveredCountry.id !== selectedMapId;

  const rate = Math.round((learned.length / countries.length) * 100);

  const scrollToMapFocus = () => {
    const el = mapSectionRef.current;
    if (!el) return;
    const headerOffset = 58; // sticky SiteHeader の高さ分
    const top = el.getBoundingClientRect().top + window.scrollY - headerOffset;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  // 大陸フィルターまたは選択中の国の所属大陸を上部横スクロールバーの中央へ自動スクロール
  useEffect(() => {
    const targetKey = filter !== "all" ? filter : selected?.continent ?? "all";
    const btn = filterBtnRefs.current.get(targetKey);
    const container = filterScrollRef.current;
    if (btn && container) {
      const targetLeft = btn.offsetLeft - container.clientWidth / 2 + btn.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }, [filter, selected?.continent]);

  const select = (mapId: string) => {
    setSelectedMapId(mapId);
    if (isMobile) {
      setSheetSnap((cur) => (cur === "peek" ? "half" : cur));
      window.setTimeout(scrollToMapFocus, 40);
    }
  };

  // モバイル地図タップ時：上部ボタン群を上に隠してハーフ表示（すでに開いていればそのままの状態とタブを維持）
  const selectFromMap = (mapId: string) => {
    setSelectedMapId(mapId);
    if (isMobile) {
      setSheetSnap((cur) => (cur === "peek" ? "half" : cur));
      window.setTimeout(scrollToMapFocus, 40);
    }
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetDragRef.current = { startY: e.clientY, startTime: Date.now() };
    setIsDraggingSheet(true);
    setSheetDragOffset(0);
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = sheetDragRef.current;
    if (!ds) return;
    setSheetDragOffset(e.clientY - ds.startY);
  };

  const handleSheetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = sheetDragRef.current;
    sheetDragRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffset(0);
    if (!ds) return;

    const dy = e.clientY - ds.startY;
    const elapsed = Math.max(1, Date.now() - ds.startTime);
    const velocity = dy / elapsed;

    if (Math.abs(dy) < 10) {
      setSheetSnap((cur) => {
        const next: SheetSnap = cur === "peek" ? "half" : cur === "half" ? "full" : "peek";
        if (next === "half") window.setTimeout(scrollToMapFocus, 40);
        if (next === "peek") window.scrollTo({ top: 0, behavior: "smooth" });
        return next;
      });
      return;
    }

    if (dy < -45 || velocity < -0.35) {
      setSheetSnap((cur) => {
        const next: SheetSnap = cur === "peek" ? "half" : "full";
        if (next === "half") window.setTimeout(scrollToMapFocus, 40);
        return next;
      });
    } else if (dy > 45 || velocity > 0.35) {
      setSheetSnap((cur) => {
        const next: SheetSnap = cur === "full" ? "half" : "peek";
        if (next === "peek") window.scrollTo({ top: 0, behavior: "smooth" });
        return next;
      });
    }
  };

  const majorCountries = useMemo(() => {
    return MAJOR_COUNTRIES_ISO3.map((iso3) => byIso3(iso3)).filter((c): c is Country => !!c);
  }, []);

  const microstateCountries = useMemo(() => {
    return MICROSTATES.map((m) => byMapId(m.id)).filter((c): c is Country => !!c);
  }, []);

  const [featuredIso3, setFeaturedIso3] = useState<string>("ISL");

  // 初回表示時にランダムな国を選出
  useEffect(() => {
    const randomIndex = Math.floor(Math.random() * countries.length);
    const c = countries[randomIndex];
    if (c) {
      setFeaturedIso3(c.iso3);
    }
  }, []);

  const featuredCountry = useMemo(() => {
    return byIso3(featuredIso3) || countries[0]!;
  }, [featuredIso3]);

  const featuredPhoto = useMemo(() => {
    return getCountryPhoto(featuredCountry.iso3, featuredCountry.continent);
  }, [featuredCountry]);

  // 次のピックアップ国をランダム選出
  const nextFeatured = () => {
    let next: Country;
    do {
      next = countries[Math.floor(Math.random() * countries.length)]!;
    } while (next.iso3 === featuredCountry.iso3 && countries.length > 1);
    setFeaturedIso3(next.iso3);
  };

  const list = useMemo(() => {
    if (filter === "microstates") {
      return MICROSTATES.map((m) => byMapId(m.id)).filter(Boolean) as typeof sortedCountries;
    }
    if (filter === "visited") {
      return sortedCountries.filter((c) => visited.includes(c.iso3));
    }
    return filter === "all" ? sortedCountries : sortedCountries.filter((c) => c.continent === filter);
  }, [filter, visited]);

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-[1600px] w-full px-4 pt-2.5 pb-4 sm:px-6 sm:pt-3 sm:pb-6 lg:px-8">
        {/* コンパクトヘッダー：タイトルと学習進捗を1行に統合 */}
        <section className="mb-2.5 flex flex-col gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight leading-tight">
              <span className="md:hidden">世界をタップして、学ぼう。</span>
              <span className="hidden md:inline">世界をクリックして、学ぼう。</span>
            </h1>
            <p className="hidden lg:inline text-xs text-muted-foreground truncate">
              国を選ぶと歴史・文化・人口・経済・地理が読めます（右下の「学習済」で進捗表示）
            </p>
          </div>
          <div className="flex items-center gap-2.5 md:w-64 lg:w-72 shrink-0">
            <Progress value={rate} className="h-1.5 flex-1" />
            <span className="whitespace-nowrap text-[11px] font-medium text-muted-foreground">
              {learned.length} / {countries.length} ヵ国（{rate}%）
            </span>
          </div>
        </section>

        {/* 大陸 & 小国フィルター — モバイルで横スクロール（自動追従）、デスクトップでラップ */}
        <div className="mb-2.5 -mx-4 sm:mx-0">
          <div
            ref={filterScrollRef}
            className="flex gap-1.5 overflow-x-auto scrollbar-hide scroll-smooth px-4 sm:px-0 pb-0.5 sm:pb-0 sm:flex-wrap"
          >
            <button
              ref={(el) => {
                if (el) filterBtnRefs.current.set("all", el);
                else filterBtnRefs.current.delete("all");
              }}
              onClick={() => setFilter("all")}
              className={cn(
                "shrink-0 rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-all active:scale-95 touch-manipulation",
                filter === "all" ? "bg-foreground text-background" : "bg-card hover:bg-secondary",
              )}
            >
              すべて
            </button>
            {CONTINENTS.map((c) => (
              <button
                key={c.id}
                ref={(el) => {
                  if (el) filterBtnRefs.current.set(c.id, el);
                  else filterBtnRefs.current.delete(c.id);
                }}
                onClick={() => setFilter(c.id)}
                className={cn(
                  "shrink-0 flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-all active:scale-95 touch-manipulation",
                  filter === c.id ? "bg-foreground text-background" : "bg-card hover:bg-secondary",
                )}
              >
                <span className="size-2 rounded-full" style={{ backgroundColor: c.colorVar }} />
                {c.label}
              </button>
            ))}
            {/* 小国・島国専用フィルター */}
            <button
              ref={(el) => {
                if (el) filterBtnRefs.current.set("microstates", el);
                else filterBtnRefs.current.delete("microstates");
              }}
              onClick={() => setFilter("microstates")}
              className={cn(
                "shrink-0 flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-all active:scale-95 touch-manipulation",
                filter === "microstates" ? "bg-foreground text-background" : "bg-card hover:bg-secondary",
              )}
            >
              <span>🏝️</span>
              <span>小国・島国 (32)</span>
            </button>

            {/* 訪問した国（渡航歴）フィルター */}
            {visited.length > 0 && (
              <button
                ref={(el) => {
                  if (el) filterBtnRefs.current.set("visited", el);
                  else filterBtnRefs.current.delete("visited");
                }}
                onClick={() => setFilter("visited")}
                className={cn(
                  "shrink-0 flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-all active:scale-95 touch-manipulation cursor-pointer",
                  filter === "visited"
                    ? "border-orange-500 bg-orange-500 text-white shadow-xs"
                    : "bg-card hover:bg-secondary text-foreground",
                )}
              >
                <Plane className={cn("size-3.5", filter === "visited" ? "text-white" : "text-orange-500")} />
                <span>訪問した国 ({visited.length})</span>
              </button>
            )}
          </div>
        </div>

        <div
          id="map-section"
          ref={mapSectionRef}
          className="scroll-mt-14 sm:scroll-mt-16 grid grid-cols-1 md:grid-cols-[1.15fr_1fr] lg:grid-cols-[1.25fr_1fr] gap-4 xl:gap-5 items-stretch"
        >
          <div
            className={cn(
              "transition-[height] duration-300 ease-out md:h-[clamp(560px,calc(100vh-165px),740px)]",
              isMobile && selected && sheetSnap !== "peek"
                ? "h-[43dvh] min-h-[300px]"
                : "h-[58dvh] min-h-[420px] sm:h-[480px]",
            )}
          >
            <WorldMap
              learnedMapIds={learnedSet}
              visitedMapIds={visitedSet}
              activeContinent={filter === "visited" ? "all" : filter}
              isVisitedFilter={filter === "visited"}
              selectedId={selectedMapId}
              onSelect={selectFromMap}
              onHover={setHoveredMapId}
              onOpenDetail={
                isMobile
                  ? () => {
                      if (selected) {
                        void navigate({
                          to: "/country/$iso3",
                          params: { iso3: selected.iso3.toLowerCase() },
                        });
                      }
                    }
                  : undefined
              }
              onClearSelect={() => {
                setSelectedMapId(undefined);
                setSheetSnap("peek");
              }}
            />
          </div>

          <div
            className={cn(
              "surface-card overflow-hidden flex-col md:h-[clamp(560px,calc(100vh-165px),740px)]",
              isMobile && selected ? "hidden md:flex" : "flex",
            )}
          >
            {activeCountry ? (
              <CountryDetail
                country={activeCountry}
                compact
                isPreview={isPreview}
                onClose={() => {
                  setSelectedMapId(undefined);
                  setSheetSnap("peek");
                }}
              />
            ) : (
              <div className="flex flex-col justify-between p-3.5 sm:p-4 h-full overflow-y-auto space-y-3">
                  {/* ヘッダーエリア */}
                  <div className="shrink-0">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-foreground">
                        国を選んで学ぶ
                      </h2>
                      <span className="text-xs font-medium text-muted-foreground bg-muted/60 px-2.5 py-0.5 rounded-full border border-border/60">
                        198カ国 収録
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed line-clamp-2">
                      <span className="md:hidden">地図上の国をタップすると基本データが表示され、歴史・文化・受験ポイントなどの詳細を固定して学習できます。</span>
                      <span className="hidden md:inline">地図上の国をクリックすると基本データが表示され、歴史・文化・受験ポイントなどの詳細を固定して学習できます。</span>
                    </p>
                  </div>

                  {/* センターエリア：写真＋重要データ＋入試頻出ポイントをバランス良く凝縮 */}
                  <div className="my-auto py-1">
                    {/* ピックアップ探検国カード */}
                    <div
                      onClick={() => select(featuredCountry.id)}
                      className="group relative rounded-xl border border-border/80 bg-card overflow-hidden shadow-xs hover:border-primary/50 transition-all cursor-pointer"
                    >
                      <div className="relative h-40 sm:h-48 w-full overflow-hidden bg-muted">
                        <img
                          src={featuredPhoto.url}
                          alt={featuredCountry.nameJa}
                          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                          loading="lazy"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

                        {/* トップバー */}
                        <div className="absolute top-2 inset-x-2.5 flex items-center justify-between text-white">
                          <span className="rounded bg-black/60 backdrop-blur-xs px-2 py-0.5 text-xs font-semibold text-white/95 border border-white/15 tracking-wide">
                            注目ピックアップ国
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              nextFeatured();
                            }}
                            className="rounded bg-black/60 backdrop-blur-xs px-2.5 py-0.5 text-xs font-medium text-white/90 hover:bg-black/80 transition-colors border border-white/15 cursor-pointer touch-manipulation"
                            title="別の国を表示"
                          >
                            別の国を表示
                          </button>
                        </div>

                        {/* ボトムバー：国名・首都・アクションリンク */}
                        <div className="absolute bottom-2 inset-x-2.5 flex items-end justify-between gap-2 text-white">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <FlagImage flag={featuredCountry.flag} size="sm" className="rounded shadow-xs shrink-0" />
                              <span className="font-bold text-sm sm:text-base text-white truncate drop-shadow-xs">
                                {featuredCountry.nameJa}
                              </span>
                              <span className="text-xs text-white/80 font-normal hidden sm:inline">
                                ({featuredCountry.nameEn})
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-white/90 truncate drop-shadow-xs">
                              首都：{featuredCountry.basic.capital} ・ {continentLabel(featuredCountry.continent)}
                            </p>
                          </div>

                          <span className="shrink-0 text-xs font-semibold text-slate-900 bg-white/95 px-2.5 py-0.5 rounded shadow-xs group-hover:bg-white transition-colors">
                            詳細を見る ➜
                          </span>
                        </div>
                      </div>

                      {/* 写真下の国の特徴＆学習トピック */}
                      <div className="p-3 bg-card border-t border-border/50 space-y-2">
                        {/* 基本スペック */}
                        <div className="flex flex-wrap items-center justify-between gap-1 pb-1.5 border-b border-border/40">
                          <span className="font-bold text-xs sm:text-sm text-foreground">
                            {featuredCountry.nameJa}の基本データ
                          </span>
                          <span className="text-muted-foreground text-xs">
                            人口 約{(featuredCountry.society.population / 10000).toLocaleString()}万人 / 面積 約{featuredCountry.basic.area.toLocaleString()} km²
                          </span>
                        </div>

                        {/* クイック概要タグ */}
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-foreground/90 font-medium">
                            <span className="text-muted-foreground mr-1">言語:</span>
                            {featuredCountry.basic.languages.split("、")[0]}
                          </span>
                          <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-foreground/90 font-medium">
                            <span className="text-muted-foreground mr-1">時差:</span>
                            {featuredCountry.basic.timeDiffFromJapan}
                          </span>
                          {featuredCountry.culture.religion && (
                            <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-foreground/90 font-medium">
                              <span className="text-muted-foreground mr-1">宗教:</span>
                              {featuredCountry.culture.religion.split("（")[0]?.split("、")[0]}
                            </span>
                          )}
                          {featuredCountry.basic.government && (
                            <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-foreground/90 font-medium">
                              <span className="text-muted-foreground mr-1">政体:</span>
                              {featuredCountry.basic.government.split("（")[0]?.split("・")[0]}
                            </span>
                          )}
                        </div>

                        {/* 特徴リスト（地理・自然、産業・資源、文化・名物） */}
                        <div className="space-y-1.5">
                          {/* 地理・自然 */}
                          <div className="flex items-start gap-2 text-xs">
                            <span className="shrink-0 font-semibold text-muted-foreground bg-muted/80 px-2 py-0.5 rounded border border-border/50">
                              地理・自然
                            </span>
                            <span className="text-foreground/90 leading-snug line-clamp-1 sm:line-clamp-2 pt-0.5">
                              {featuredCountry.geography.climate}
                              {featuredCountry.geography.terrain && `。${featuredCountry.geography.terrain}`}
                            </span>
                          </div>

                          {/* 主要産業 & 資源 */}
                          {(featuredCountry.economy.industries.length > 0 || featuredCountry.economy.resources.length > 0) && (
                            <div className="flex items-start gap-2 text-xs">
                              <span className="shrink-0 font-semibold text-muted-foreground bg-muted/80 px-2 py-0.5 rounded border border-border/50">
                                産業・資源
                              </span>
                              <span className="text-foreground/90 leading-snug line-clamp-1 sm:line-clamp-2 pt-0.5">
                                {featuredCountry.economy.industries.length > 0 && featuredCountry.economy.industries.join("、")}
                                {featuredCountry.economy.resources.length > 0 && `（資源: ${featuredCountry.economy.resources.join("、")}）`}
                              </span>
                            </div>
                          )}

                          {/* 文化・食・世界遺産 */}
                          {(featuredCountry.culture.food || (featuredCountry.culture.heritage && featuredCountry.culture.heritage.length > 0)) && (
                            <div className="flex items-start gap-2 text-xs">
                              <span className="shrink-0 font-semibold text-muted-foreground bg-muted/80 px-2 py-0.5 rounded border border-border/50">
                                文化・名物
                              </span>
                              <span className="text-foreground/90 leading-snug line-clamp-1 sm:line-clamp-2 pt-0.5">
                                {featuredCountry.culture.food && `代表料理: ${featuredCountry.culture.food}`}
                                {featuredCountry.culture.heritage && featuredCountry.culture.heritage.length > 0 && `。世界遺産: ${featuredCountry.culture.heritage.slice(0, 2).join("、")}`}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* 入試・学習頻出Q&Aハイライト */}
                        {featuredCountry.examPoints[0] && (
                          <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="rounded-md border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 leading-none">
                                  高校受験
                                </span>
                                <span className="text-xs font-bold text-sky-600 dark:text-sky-400">
                                  受験・入試頻出ポイント
                                </span>
                              </div>
                              <span className="text-[10px] text-muted-foreground font-medium">
                                中・高・大 全30問
                              </span>
                            </div>
                            <p className="text-foreground font-semibold text-xs sm:text-sm leading-snug">
                              Q. {featuredCountry.examPoints[0].q}
                            </p>
                            <p className="text-muted-foreground text-xs leading-snug pt-0.5">
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">解答: </span>
                              {featuredCountry.examPoints[0].a}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* フッターエリア：主要15ヵ国 または 小国・島国32ヵ国 */}
                  <div className="border-t border-border/60 pt-2 shrink-0">
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        {filter === "microstates"
                          ? "🏝️ 小国・島国から始める（全32ヵ国）"
                          : "主要国から始める（15ヵ国）"}
                      </p>
                      {filter === "microstates" && (
                        <span className="text-[10px] text-sky-600 dark:text-sky-400 font-medium">
                          地図上の水色ピンと連動中
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto scrollbar-thin pr-1">
                      {(filter === "microstates" ? microstateCountries : majorCountries).map((c) => (
                        <button
                          key={c.iso3}
                          onClick={() => select(c.id)}
                          className="flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5 text-[11px] font-medium hover:bg-secondary hover:border-primary/40 transition-colors shadow-2xs cursor-pointer"
                        >
                          <FlagImage flag={c.flag} size="xs" />
                          <span>{c.nameJa}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

        {/* 高機能 国の一覧ディレクトリ（198か国） */}
        <CountryDirectory
          countries={countries}
          activeRegionFilter={filter === "visited" ? "all" : filter}
          onRegionFilterChange={(f) => setFilter(f)}
          selectedCountryId={selectedMapId}
          onSelectCountry={(c) => {
            setSelectedMapId(c.id);
            if (isMobile) {
              setSheetSnap("half");
              window.setTimeout(scrollToMapFocus, 40);
            } else {
              const mapEl = document.getElementById("map-section");
              if (mapEl) {
                mapEl.scrollIntoView({ behavior: "smooth", block: "start" });
              } else {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }
            }
          }}
          className="mt-8 sm:mt-10"
        />


      </main>
      <SiteFooter />

      {/* モバイル向け：Google Maps 型 3段階スナップ・ボトムシート（背景暗転なし・世界地図を直接操作可能） */}
      {isMobile && selected && (
        <div
          className={cn(
            "fixed inset-x-0 z-30 flex flex-col rounded-t-2xl border-t border-border/80 bg-background/98 shadow-[0_-8px_30px_rgba(0,0,0,0.14)] backdrop-blur-xl",
            !isDraggingSheet && "transition-[height] duration-300 ease-out",
          )}
          style={{
            bottom: "calc(3.5rem + env(safe-area-inset-bottom, 0px))",
            height:
              sheetSnap === "peek"
                ? "auto"
                : sheetSnap === "half"
                  ? "45dvh"
                  : "60dvh",
            minHeight: sheetSnap === "peek" ? "64px" : undefined,
            transform: isDraggingSheet ? `translateY(${Math.max(-140, Math.min(180, sheetDragOffset))}px)` : undefined,
          }}
        >
          {/* ドラッグハンドルバー（上下スワイプまたはタップで peek / half / full 切替） */}
          <div
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={handleSheetPointerUp}
            onPointerCancel={handleSheetPointerUp}
            className="flex shrink-0 flex-col items-center justify-center px-3.5 pt-2 pb-1.5 cursor-grab active:cursor-grabbing touch-none select-none border-b border-border/40"
          >
            <div className="h-1 w-10 rounded-full bg-muted-foreground/35 mb-1.5" />
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <FlagImage flag={selected.flag} size="xs" className="rounded-xs shrink-0 shadow-2xs" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold leading-snug text-foreground break-words">
                    {selected.nameJa}
                  </div>
                  <div className="text-[11px] leading-tight text-muted-foreground truncate">
                    首都: {selected.basic.capital}
                  </div>
                </div>
              </div>

              {sheetSnap === "peek" ? (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSheetSnap("half");
                    window.setTimeout(scrollToMapFocus, 40);
                  }}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-600 dark:text-sky-400 active:scale-95 transition-transform cursor-pointer touch-manipulation"
                >
                  <span>詳細を開く</span>
                  <ChevronUp className="size-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedMapId(undefined);
                    setSheetSnap("peek");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  aria-label="閉じる"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs active:scale-90 transition-transform cursor-pointer touch-manipulation"
                >
                  <X className="size-4 stroke-[2.5]" />
                </button>
              )}
            </div>
          </div>

          {/* シート本体（half / full 時に国詳細パネルをスクロール表示：基本タブが見えたら自動で68%へ拡大） */}
          {sheetSnap !== "peek" && (
            <div
              onScroll={(e) => {
                if (sheetSnap === "half" && e.currentTarget.scrollTop > 120) {
                  setSheetSnap("full");
                }
              }}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
            >
              <CountryDetail
                country={selected}
                compact
                inSheet
                activeTab={sheetTab}
                onTabChange={setSheetTab}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
