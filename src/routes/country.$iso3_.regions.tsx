import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Compass,
  Globe2,
  List,
  MapPin,
  Plane,
  Puzzle,
  Search,
  X,
} from "lucide-react";

import { CountryRegionMap, type RegionColorMode } from "@/components/CountryRegionMap";
import { FlagImage } from "@/components/FlagImage";
import { RegionDetailPanel } from "@/components/RegionDetailPanel";
import { SiteHeader } from "@/components/SiteHeader";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { Progress } from "@/components/ui/progress";
import { byIso3 } from "@/data/lookup";
import { getBlockColor, getCountryRegionConfig } from "@/data/regions";
import type { CountrySubdivision } from "@/data/regions/types";
import { useIsMobile } from "@/hooks/use-mobile";
import { useProgress } from "@/stores/progress";
import { cn } from "@/lib/utils";

type RegionsSearch = {
  region?: string | undefined;
};

export const Route = createFileRoute("/country/$iso3_/regions")({
  validateSearch: (search: Record<string, unknown>): RegionsSearch => ({
    region: typeof search["region"] === "string" ? search["region"] : undefined,
  }),
  loader: ({ params }) => {
    const country = byIso3(params.iso3);
    if (!country) throw notFound();
    const regionConfig = getCountryRegionConfig(country.iso3);
    if (!regionConfig) throw notFound();
    return { country, regionConfig };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return { meta: [{ title: "地域マップが見つかりません - EarthScope" }] };
    }
    const { country, regionConfig } = loaderData;
    const title = `${country.nameJa}の${regionConfig.subdivisions.length}${regionConfig.unitLabel}マップ - EarthScope`;
    const description = `${country.nameJa}の${regionConfig.subdivisions.length}${regionConfig.unitLabel}を地図からタップして人口・面積・産業・歴史・受験ポイントを学べます。`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
      ],
    };
  },
  component: CountryRegionsPage,
  notFoundComponent: RegionsNotFound,
});

type SheetSnap = "peek" | "half" | "full";

function CountryRegionsPage() {
  const { country, regionConfig } = Route.useLoaderData();
  const { region: initialRegionParam } = Route.useSearch();
  const isMobile = useIsMobile();

  const learnedRegions = useProgress((s) => s.learnedRegions ?? []);
  const visitedRegions = useProgress((s) => s.visitedRegions ?? []);

  const [selectedId, setSelectedId] = useState<string | undefined>(() => {
    if (initialRegionParam) {
      const found = regionConfig.subdivisions.find((s) => s.id === initialRegionParam);
      if (found) return found.id;
    }
    return regionConfig.subdivisions[0]?.id;
  });
  const [hoveredId, setHoveredId] = useState<string | undefined>();
  const [activeBlockId, setActiveBlockId] = useState<string | "all">("all");
  const [colorMode, setColorMode] = useState<RegionColorMode>("block");
  const [filterText, setFilterText] = useState("");
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>("peek");
  const [regionTab, setRegionTab] = useState<"geo" | "culture" | "history">("geo");
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const [isListSheetOpen, setIsListSheetOpen] = useState(false);
  const [isDesktopListOpen, setIsDesktopListOpen] = useState(false);

  const blockScrollRef = useRef<HTMLDivElement | null>(null);
  const blockBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const sheetDragRef = useRef<{ startY: number; startTime: number } | null>(null);

  const scrollToMapFocus = () => {
    const el = mapContainerRef.current;
    if (!el) return;
    const headerOffset = 58; // sticky SiteHeader の高さ分
    const top = el.getBoundingClientRect().top + window.scrollY - headerOffset;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  // URLの ?region= パラメータ変化に追従
  useEffect(() => {
    if (!initialRegionParam) return;
    const found = regionConfig.subdivisions.find((s) => s.id === initialRegionParam);
    if (found) {
      setSelectedId(found.id);
      if (isMobile) setSheetSnap("half");
    }
  }, [initialRegionParam, regionConfig.subdivisions, isMobile]);

  const subdivisionIdSet = useMemo(
    () => new Set(regionConfig.subdivisions.map((s) => s.id)),
    [regionConfig.subdivisions],
  );
  const learnedSet = useMemo(
    () => new Set(learnedRegions.filter((id) => subdivisionIdSet.has(id))),
    [learnedRegions, subdivisionIdSet],
  );
  const visitedSet = useMemo(
    () => new Set(visitedRegions.filter((id) => subdivisionIdSet.has(id))),
    [visitedRegions, subdivisionIdSet],
  );

  const selectedSub = useMemo(
    () => regionConfig.subdivisions.find((s) => s.id === selectedId),
    [regionConfig.subdivisions, selectedId],
  );
  const hoveredSub = useMemo(
    () => regionConfig.subdivisions.find((s) => s.id === hoveredId),
    [regionConfig.subdivisions, hoveredId],
  );

  const activeSub = !isMobile && hoveredSub ? hoveredSub : selectedSub;
  const isPreview = !isMobile && !!hoveredSub && hoveredSub.id !== selectedId;

  const filteredSubdivisions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return regionConfig.subdivisions.filter((s) => {
      if (activeBlockId !== "all" && s.blockId !== activeBlockId) return false;
      if (!q) return true;
      return (
        s.nameJa.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        (s.kana ?? "").includes(q) ||
        s.capital.toLowerCase().includes(q)
      );
    });
  }, [regionConfig.subdivisions, activeBlockId, filterText]);

  // 地方ブロックごとにグルーピング（一覧Drawer用）
  const groupedSubdivisions = useMemo(() => {
    return regionConfig.blocks
      .map((block) => ({
        block,
        items: filteredSubdivisions.filter((s) => s.blockId === block.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [regionConfig.blocks, filteredSubdivisions]);

  // 選択中の地方ブロック（または選択した都道府県の所属ブロック）を上部横スクロールバーの中央へ自動スクロール
  useEffect(() => {
    const targetKey = activeBlockId !== "all" ? activeBlockId : selectedSub?.blockId ?? "all";
    const btn = blockBtnRefs.current.get(targetKey);
    const container = blockScrollRef.current;
    if (btn && container) {
      const targetLeft = btn.offsetLeft - container.clientWidth / 2 + btn.clientWidth / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }, [activeBlockId, selectedSub?.blockId]);

  const handleSelect = (sub: CountrySubdivision) => {
    setSelectedId(sub.id);
    setIsListSheetOpen(false);
    setIsDesktopListOpen(false);
    if (isMobile) {
      setSheetSnap((cur) => (cur === "peek" ? "half" : cur));
      // 上部ボタン群を上に隠して「上半分＝地図・下半分＝詳細」のハーフ表示へ自動スクロール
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
    const velocity = dy / elapsed; // px/ms

    // ほとんど動かしていない場合はタップ扱い（peek ⇄ half ⇄ full 循環）
    if (Math.abs(dy) < 10) {
      setSheetSnap((cur) => {
        const next: SheetSnap = cur === "peek" ? "half" : cur === "half" ? "full" : "peek";
        if (next === "half") window.setTimeout(scrollToMapFocus, 40);
        if (next === "peek") window.scrollTo({ top: 0, behavior: "smooth" });
        return next;
      });
      return;
    }

    // 強めの上スワイプ / 下スワイプ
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

  const handleSelectNeighbor = (neighborName: string) => {
    const found = regionConfig.subdivisions.find((s) => s.nameJa === neighborName);
    if (found) {
      setSelectedId(found.id);
      setActiveBlockId("all");
    }
  };

  const totalCount = regionConfig.subdivisions.length;
  const learnedPct = Math.round((learnedSet.size / Math.max(1, totalCount)) * 100);
  const visitedPct = Math.round((visitedSet.size / Math.max(1, totalCount)) * 100);

  return (
    <div className="min-h-dvh pb-20 sm:pb-12">
      <SiteHeader />

      <main className="mx-auto max-w-[1440px] px-2.5 py-2 sm:px-5 sm:py-3 space-y-2">
        {/* 超スリム2段構成ヘッダー＆フィルタバー */}
        <section className="surface-card px-3 py-2 sm:px-4 sm:py-2.5 space-y-2">
          {/* 1段目：パンくず＋タイトル（左） ／ 学習・訪問進捗（右端・必ず1行に収める） */}
          <div className="flex flex-nowrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0">
              <nav aria-label="パンくずリスト" className="flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground transition-colors">
                  <Globe2 className="size-3.5" />
                  <span className="hidden sm:inline">世界</span>
                </Link>
                <ChevronRight className="size-3 opacity-50" />
                <Link
                  to="/country/$iso3"
                  params={{ iso3: country.iso3.toLowerCase() }}
                  className="inline-flex items-center gap-1 hover:text-foreground transition-colors font-medium"
                >
                  <FlagImage flag={country.flag} size="xs" className="rounded-xs" />
                  <span>{country.nameJa}</span>
                </Link>
                <ChevronRight className="size-3 opacity-50" />
              </nav>
              <h1 className="font-display text-xs sm:text-lg font-extrabold tracking-tight text-foreground leading-none truncate">
                {totalCount}
                {regionConfig.unitLabel}
                <span className="hidden sm:inline">マップ</span>
              </h1>
            </div>

            {/* 右端：学習・訪問進捗（モバイルはアイコン＋件数で1行にピタッと収める） */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <div
                title={`学習達成 ${learnedSet.size}/${totalCount}`}
                className="flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] whitespace-nowrap"
              >
                <CheckCircle2 className="size-3 text-sky-500 shrink-0" />
                <span className="hidden sm:inline text-muted-foreground">学習</span>
                <span className="font-bold tabular-nums text-foreground">
                  {learnedSet.size}/{totalCount}
                </span>
                <Progress value={learnedPct} className="hidden sm:block w-12 h-1.5" />
              </div>
              <div
                title={`訪問制覇 ${visitedSet.size}/${totalCount}`}
                className="flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] whitespace-nowrap"
              >
                <Plane className="size-3 text-emerald-500 shrink-0" />
                <span className="hidden sm:inline text-muted-foreground">訪問</span>
                <span className="font-bold tabular-nums text-foreground">
                  {visitedSet.size}/{totalCount}
                </span>
                <Progress value={visitedPct} className="hidden sm:block w-12 h-1.5" />
              </div>
            </div>
          </div>

          {/* 2段目：地方ブロックフィルタ（左・自動横スクロール） ／ 一覧ボタン（右端固定） */}
          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
            <div className="relative min-w-0 flex-1">
              <div
                ref={blockScrollRef}
                className="flex items-center gap-1 overflow-x-auto pr-6 sm:pr-0 scrollbar-hide scroll-smooth"
              >
                <button
                  ref={(el) => {
                    if (el) blockBtnRefs.current.set("all", el);
                    else blockBtnRefs.current.delete("all");
                  }}
                  type="button"
                  onClick={() => setActiveBlockId("all")}
                  className={cn(
                    "shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer",
                    activeBlockId === "all"
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                >
                  すべて
                </button>
                {regionConfig.blocks.map((block) => {
                  const isActive = activeBlockId === block.id;
                  return (
                    <button
                      key={block.id}
                      ref={(el) => {
                        if (el) blockBtnRefs.current.set(block.id, el);
                        else blockBtnRefs.current.delete(block.id);
                      }}
                      type="button"
                      onClick={() => setActiveBlockId(isActive ? "all" : block.id)}
                      className={cn(
                        "inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition-all cursor-pointer border",
                        isActive
                          ? "border-foreground/30 bg-secondary text-foreground shadow-2xs"
                          : "border-transparent bg-muted/60 text-muted-foreground hover:bg-secondary/80 hover:text-foreground",
                      )}
                    >
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: block.color }} />
                      <span>{block.label}</span>
                    </button>
                  );
                })}
              </div>
              {/* 横スクロールできることを示す右端フェード */}
              <div className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-card to-transparent sm:hidden" />
            </div>

            {/* 地方タブ行の右端：一覧ボタン */}
            <button
              type="button"
              onClick={() => {
                if (isMobile) {
                  setIsListSheetOpen(true);
                } else {
                  setIsDesktopListOpen((o) => !o);
                }
              }}
              aria-expanded={!isMobile ? isDesktopListOpen : isListSheetOpen}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap touch-manipulation",
                (!isMobile && isDesktopListOpen) || (isMobile && isListSheetOpen)
                  ? "border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                  : "border-border/80 bg-background text-foreground hover:border-sky-500/50 hover:bg-secondary/60",
              )}
            >
              <List className="size-3.5 text-sky-500 shrink-0" />
              <span>一覧</span>
              {!isMobile &&
                (isDesktopListOpen ? (
                  <ChevronUp className="size-3 text-muted-foreground" />
                ) : (
                  <ChevronDown className="size-3 text-muted-foreground" />
                ))}
            </button>
          </div>

          {/* PC・タブレット向け：トップバー内に展開する47都道府県一覧パネル */}
          {!isMobile && isDesktopListOpen && (
            <div className="border-t border-border/60 pt-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3 text-muted-foreground" />
                  <input
                    type="text"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder={`${regionConfig.unitLabel}名・${regionConfig.capitalLabel}で絞込...`}
                    className="h-7 w-full rounded-full border border-border bg-background pl-7 pr-7 text-xs focus:border-sky-500 focus:outline-none"
                  />
                  {filterText && (
                    <button
                      type="button"
                      onClick={() => setFilterText("")}
                      aria-label="検索をクリア"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {filteredSubdivisions.length} / {totalCount}件
                </span>
              </div>

              <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto pr-1">
                {filteredSubdivisions.map((sub) => {
                  const isSelected = selectedId === sub.id;
                  const isLearned = learnedSet.has(sub.id);
                  const isVisited = visitedSet.has(sub.id);
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => handleSelect(sub)}
                      onMouseEnter={() => setHoveredId(sub.id)}
                      onMouseLeave={() => setHoveredId(undefined)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                        isSelected
                          ? "border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                          : "border-border/70 bg-background hover:border-sky-500/50 hover:bg-secondary/60 text-foreground",
                      )}
                    >
                      <span
                        className="size-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: getBlockColor(regionConfig, sub.blockId) }}
                      />
                      <span>{sub.nameJa}</span>
                      {isVisited && <Plane className="size-2.5 text-emerald-500" />}
                      {isLearned && <CheckCircle2 className="size-2.5 text-sky-500" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* メインエリア：地図を主役にしたレイアウト（PCでは左右の高さを完全一致） */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:items-stretch">
          <div
            ref={mapContainerRef}
            className={cn(
              "lg:col-span-7 xl:col-span-8 lg:h-[min(76vh,660px)]",
              isMobile && sheetSnap !== "peek" ? "pb-[48dvh]" : isMobile ? "pb-20" : "",
            )}
          >
            <div
              className={cn(
                "w-full transition-[height] duration-300 ease-out lg:h-full",
                isMobile && sheetSnap !== "peek"
                  ? "h-[42dvh] min-h-[280px]"
                  : "h-[calc(100dvh-17.5rem)] min-h-[320px] max-h-[540px] sm:h-[520px] sm:max-h-none",
              )}
            >
              <CountryRegionMap
                config={regionConfig}
                selectedId={selectedId}
                hoveredId={hoveredId}
                activeBlockId={activeBlockId}
                colorMode={colorMode}
                onColorModeChange={setColorMode}
                topRightSlot={
                  <Link
                    to="/puzzle"
                    search={{ region: country.iso3.toLowerCase() }}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-background/92 px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300 shadow-sm backdrop-blur-md hover:bg-sky-500/15 transition-colors whitespace-nowrap touch-manipulation"
                  >
                    <Puzzle className="size-3.5 text-sky-500 shrink-0" />
                    <span>パズル</span>
                  </Link>
                }
                learnedIds={learnedSet}
                visitedIds={visitedSet}
                onSelect={handleSelect}
                onHover={(sub) => {
                  if (!isMobile) setHoveredId(sub?.id);
                }}
              />
            </div>
          </div>

          {/* PC・タブレット向け詳細パネル（lg以上は地図と高さを完全一致） */}
          <aside className="hidden sm:block lg:col-span-5 xl:col-span-4 lg:h-[min(76vh,660px)]">
            <div className="surface-card overflow-hidden h-full shadow-sm">
              {activeSub ? (
                <RegionDetailPanel
                  key={activeSub.id}
                  config={regionConfig}
                  subdivision={activeSub}
                  isPreview={isPreview}
                  onSelectNeighbor={handleSelectNeighbor}
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center p-6 text-center text-muted-foreground">
                  <Compass className="size-10 opacity-40" />
                  <p className="mt-3 text-sm font-semibold">地図から{regionConfig.unitLabel}を選んでください</p>
                </div>
              )}
            </div>
          </aside>
        </section>
      </main>

      {/* モバイル向け：Google Maps 型 3段階スナップ・ボトムシート（背景暗転なし・地図を直接操作可能） */}
      {isMobile && selectedSub && (
        <div
          className={cn(
            "fixed inset-x-0 z-30 flex flex-col rounded-t-2xl border-t border-border/80 bg-background/98 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] backdrop-blur-xl",
            !isDraggingSheet && "transition-[height] duration-300 ease-out",
          )}
          style={{
            bottom: "calc(3.5rem + env(safe-area-inset-bottom, 0px))",
            height:
              sheetSnap === "peek"
                ? "64px"
                : sheetSnap === "half"
                  ? "44dvh"
                  : "60dvh",
            transform: isDraggingSheet ? `translateY(${Math.max(-140, Math.min(180, sheetDragOffset))}px)` : undefined,
          }}
        >
          {/* ドラッグハンドルバー（上下スワイプまたはタップで peek / half / full 切替） */}
          <div
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={handleSheetPointerUp}
            onPointerCancel={handleSheetPointerUp}
            className="flex shrink-0 flex-col items-center justify-center px-4 pt-2 pb-1.5 cursor-grab active:cursor-grabbing touch-none select-none border-b border-border/40"
          >
            <div className="h-1 w-10 rounded-full bg-muted-foreground/35 mb-1.5" />
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className="size-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: getBlockColor(regionConfig, selectedSub.blockId) }}
                />
                <span className="text-sm font-extrabold leading-snug text-foreground break-words">
                  {selectedSub.nameJa}
                </span>
                <span className="text-[11px] text-muted-foreground shrink-0">{selectedSub.capital}</span>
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

          {/* シート本体（half / full 時に詳細パネルをスクロール表示：スクロールで自動で68%へ拡大） */}
          {sheetSnap !== "peek" && (
            <div
              onScroll={(e) => {
                if (sheetSnap === "half" && e.currentTarget.scrollTop > 80) {
                  setSheetSnap("full");
                }
              }}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
            >
              <RegionDetailPanel
                key={selectedSub.id}
                config={regionConfig}
                subdivision={selectedSub}
                inSheet
                activeTab={regionTab}
                onTabChange={setRegionTab}
                onSelectNeighbor={handleSelectNeighbor}
              />
            </div>
          )}
        </div>
      )}

      {/* モバイル向けボトムシート：47都道府県一覧（検索＋地方別グルーピング） */}
      {isMobile && (
        <Drawer open={isListSheetOpen} onOpenChange={setIsListSheetOpen}>
          <DrawerContent className="max-h-[85dvh]">
            <div className="flex flex-col max-h-[80dvh]">
              <div className="flex items-center justify-between border-b border-border/60 px-4 py-2.5">
                <div className="flex items-center gap-1.5 text-sm font-extrabold text-foreground">
                  <MapPin className="size-4 text-sky-500" />
                  <span>
                    {regionConfig.unitLabel}から探す（{filteredSubdivisions.length}件）
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsListSheetOpen(false)}
                  aria-label="一覧を閉じる"
                  className="rounded-full p-1 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </div>

              {/* 検索欄（text-base = 16px で iOS Safari 自動ズームを防止） */}
              <div className="px-4 py-2.5 border-b border-border/40">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                  <input
                    type="text"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder={`${regionConfig.unitLabel}名・${regionConfig.capitalLabel}で検索...`}
                    className="h-9 w-full rounded-full border border-border bg-muted/40 pl-9 pr-8 text-base sm:text-xs focus:border-sky-500 focus:bg-background focus:outline-none"
                  />
                  {filterText && (
                    <button
                      type="button"
                      onClick={() => setFilterText("")}
                      aria-label="検索をクリア"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:bg-muted"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* 地方別グルーピング一覧 */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
                {groupedSubdivisions.map(({ block, items }) => (
                  <div key={block.id} className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
                      <span className="size-2 rounded-full" style={{ backgroundColor: block.color }} />
                      <span>{block.label}</span>
                      <span className="text-[10px] opacity-70">({items.length})</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {items.map((sub) => {
                        const isSelected = selectedId === sub.id;
                        const isLearned = learnedSet.has(sub.id);
                        const isVisited = visitedSet.has(sub.id);
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => handleSelect(sub)}
                            className={cn(
                              "flex items-center justify-between gap-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer touch-manipulation",
                              isSelected
                                ? "border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                                : "border-border/70 bg-card active:bg-secondary text-foreground",
                            )}
                          >
                            <span className="truncate">{sub.nameJa}</span>
                            <span className="flex items-center gap-0.5 shrink-0">
                              {isVisited && <Plane className="size-3 text-emerald-500" />}
                              {isLearned && <CheckCircle2 className="size-3 text-sky-500" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {groupedSubdivisions.length === 0 && (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    「{filterText}」に一致する{regionConfig.unitLabel}が見つかりませんでした
                  </p>
                )}
              </div>
            </div>
          </DrawerContent>
        </Drawer>
      )}
    </div>
  );
}

function RegionsNotFound() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-16 text-center space-y-3">
        <h1 className="font-display text-2xl font-bold">この国の地域マップはまだ準備中です</h1>
        <p className="text-sm text-muted-foreground">
          現在は日本の47都道府県に対応しています。アメリカ50州など順次拡大予定です。
        </p>
        <Link
          to="/"
          className="inline-block rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
        >
          世界地図に戻る
        </Link>
      </main>
    </div>
  );
}
