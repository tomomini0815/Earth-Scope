import { useMemo, useState } from "react";
import {
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Compass,
  Eye,
  Factory,
  GraduationCap,
  History,
  Landmark,
  MapPin,
  Maximize2,
  Mountain,
  Plane,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { computeSubdivisionRanking, getBlockColor, getBlockLabel } from "@/data/regions";
import type { CountryRegionConfig, CountrySubdivision } from "@/data/regions/types";
import { useProgress } from "@/stores/progress";
import { cn } from "@/lib/utils";

const nf = new Intl.NumberFormat("ja-JP");

type Props = {
  config: CountryRegionConfig;
  subdivision: CountrySubdivision;
  isPreview?: boolean;
  inSheet?: boolean;
  onClose?: () => void;
  onSelectNeighbor?: (neighborName: string) => void;
  activeTab?: "geo" | "culture" | "history";
  onTabChange?: (tab: "geo" | "culture" | "history") => void;
};

export function RegionDetailPanel({
  config,
  subdivision,
  isPreview,
  inSheet,
  onClose,
  onSelectNeighbor,
  activeTab: controlledTab,
  onTabChange,
}: Props) {
  const learnedRegions = useProgress((s) => s.learnedRegions ?? []);
  const visitedRegions = useProgress((s) => s.visitedRegions ?? []);
  const toggleRegionLearned = useProgress((s) => s.toggleRegionLearned);
  const toggleRegionVisited = useProgress((s) => s.toggleRegionVisited);

  const isLearned = learnedRegions.includes(subdivision.id);
  const isVisited = visitedRegions.includes(subdivision.id);

  const [internalTab, setInternalTab] = useState<"geo" | "culture" | "history">("geo");
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: "geo" | "culture" | "history") => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };
  const [revealedAnswers, setRevealedAnswers] = useState<Record<number, boolean>>({});

  const ranking = useMemo(
    () => computeSubdivisionRanking(config, subdivision),
    [config, subdivision],
  );
  const blockLabel = getBlockLabel(config, subdivision.blockId);
  const blockColor = getBlockColor(config, subdivision.blockId);
  const density = Math.round(subdivision.stats.population / Math.max(1, subdivision.stats.area));

  const toggleAnswer = (idx: number) => {
    setRevealedAnswers((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className={cn("flex flex-col", !inSheet && "h-full overflow-hidden")}>
      {/* ホバープレビューバー（PCホバー時のみ表示） */}
      {isPreview && (
        <div className="flex h-7 shrink-0 items-center justify-between px-3.5 bg-sky-500/10 border-b border-sky-500/20 text-sky-600 dark:text-sky-400 text-[11px] font-semibold">
          <span className="flex items-center gap-1.5">
            <Eye className="size-3" />
            <span>ホバー・プレビュー中（クリックで固定）</span>
          </span>
        </div>
      )}

      <div className={cn("px-3.5 pb-4 space-y-3", inSheet ? "pt-2.5" : "pt-3 flex-1 overflow-y-auto")}>
        {/* ヘッダー（モバイルシート時は上部ドラッグバーと重複するためタイトル行を省略） */}
        <div className="space-y-2">
          {!inSheet && (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-foreground leading-tight">
                    {subdivision.nameJa}
                  </h2>
                  <span className="text-[11px] font-medium text-muted-foreground">{subdivision.nameEn}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-foreground/80">
                  <MapPin className="size-3 text-sky-500 shrink-0" />
                  <span>
                    {config.capitalLabel}: {subdivision.capital}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Badge
                  variant="secondary"
                  className="shrink-0 font-semibold text-[10px] px-2 py-0.5"
                  style={{
                    backgroundColor: `${blockColor}22`,
                    color: "var(--foreground)",
                    borderColor: `${blockColor}55`,
                  }}
                >
                  {blockLabel}
                </Badge>
                {onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="閉じる"
                    className="flex size-7 items-center justify-center rounded-full bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs active:scale-90 transition-transform cursor-pointer touch-manipulation"
                  >
                    <X className="size-4 stroke-[2.5]" />
                  </button>
                )}
              </div>
            </div>
          )}

          <p className="text-xs leading-snug text-muted-foreground bg-muted/45 rounded-lg px-2.5 py-1.5 border border-border/50">
            {subdivision.tagline}
          </p>

          {/* 学習済み・訪問済みアクションボタン */}
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={isLearned ? "default" : "outline"}
              onClick={() => toggleRegionLearned(subdivision.id)}
              className={cn(
                "h-8 text-xs font-bold gap-1 cursor-pointer",
                isLearned && "bg-sky-600 hover:bg-sky-700 text-white",
              )}
            >
              {isLearned ? <Check className="size-3.5" /> : <BookmarkCheck className="size-3.5" />}
              {isLearned ? "学習達成！" : "学習済みにする"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isVisited ? "default" : "outline"}
              onClick={() => toggleRegionVisited(subdivision.id)}
              className={cn(
                "h-8 text-xs font-bold gap-1 cursor-pointer",
                isVisited && "bg-emerald-600 hover:bg-emerald-700 text-white",
              )}
            >
              <Plane className="size-3.5" />
              {isVisited ? "行ったことある！" : "訪問済みにする"}
            </Button>
          </div>
        </div>

        {/* 国内ランキング付きステータスカード */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Users className="size-3 text-sky-500" />
                人口
              </span>
              <span className="rounded-full bg-sky-500/10 px-1.5 py-0 text-[10px] font-bold text-sky-600 dark:text-sky-400">
                {ranking.populationRank}位/{ranking.total}
              </span>
            </div>
            <div className="mt-0.5 text-sm font-extrabold tabular-nums">
              {(subdivision.stats.population / 10000).toFixed(1)}
              <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">万人</span>
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Maximize2 className="size-3 text-emerald-500" />
                面積
              </span>
              <span className="rounded-full bg-emerald-500/10 px-1.5 py-0 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                {ranking.areaRank}位/{ranking.total}
              </span>
            </div>
            <div className="mt-0.5 text-sm font-extrabold tabular-nums">
              {nf.format(subdivision.stats.area)}
              <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">km²</span>
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Compass className="size-3 text-violet-500" />
                人口密度
              </span>
              <span className="rounded-full bg-violet-500/10 px-1.5 py-0 text-[10px] font-bold text-violet-600 dark:text-violet-400">
                {ranking.densityRank}位/{ranking.total}
              </span>
            </div>
            <div className="mt-0.5 text-sm font-extrabold tabular-nums">
              {nf.format(density)}
              <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">人/km²</span>
            </div>
          </div>

          {subdivision.stats.gdp !== undefined && (
            <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <TrendingUp className="size-3 text-amber-500" />
                  域内総生産
                </span>
                {ranking.gdpRank && (
                  <span className="rounded-full bg-amber-500/10 px-1.5 py-0 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                    {ranking.gdpRank}位/{ranking.total}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-sm font-extrabold tabular-nums">
                {subdivision.stats.gdp.toFixed(1)}
                <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">{config.gdpUnitLabel}</span>
              </div>
            </div>
          )}
        </div>

        {/* コンパクト3タブ（スクロール時は最上端に隙間なくSticky固定） */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "geo" | "culture" | "history")}
          className="w-full"
        >
          <div className="sticky top-0 z-20 -mx-3.5 px-3.5 py-1.5 bg-background/95 backdrop-blur-md border-b border-border/50">
            <TabsList className="grid w-full grid-cols-3 h-8">
              <TabsTrigger value="geo" className="text-[11px] font-semibold gap-1">
                <Mountain className="size-3" />
                基本・地理
              </TabsTrigger>
              <TabsTrigger value="culture" className="text-[11px] font-semibold gap-1">
                <Sparkles className="size-3" />
                産業・文化
              </TabsTrigger>
              <TabsTrigger value="history" className="text-[11px] font-semibold gap-1">
                <GraduationCap className="size-3" />
                歴史・入試
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="geo" className="mt-2.5 space-y-2">
            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <CloudSun className="size-3.5 text-sky-500" />
                気候の特徴
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{subdivision.geography.climate}</p>
            </div>

            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <Mountain className="size-3.5 text-sky-500" />
                地形・河川・山脈
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{subdivision.geography.features}</p>
            </div>

            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <Compass className="size-3.5 text-sky-500" />
                隣接する{config.unitLabel}
              </div>
              <div className="flex flex-wrap gap-1">
                {subdivision.geography.neighbors.map((nb) => {
                  const cleanName = nb.replace(/（.*）/, "");
                  const isClickable = !!onSelectNeighbor && config.subdivisions.some((s) => s.nameJa === cleanName);
                  return isClickable ? (
                    <button
                      key={nb}
                      type="button"
                      onClick={() => onSelectNeighbor(cleanName)}
                      className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
                    >
                      {nb}
                    </button>
                  ) : (
                    <Badge key={nb} variant="secondary" className="text-[11px] font-normal">
                      {nb}
                    </Badge>
                  );
                })}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="culture" className="mt-2.5 space-y-2">
            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <Sparkles className="size-3.5 text-sky-500" />
                特産品・名物
              </div>
              <div className="flex flex-wrap gap-1">
                {subdivision.culture.specialties.map((item) => (
                  <Badge key={item} variant="secondary" className="text-[11px] font-medium">
                    {item}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <Factory className="size-3.5 text-sky-500" />
                主要産業
              </div>
              <div className="flex flex-wrap gap-1">
                {subdivision.culture.industries.map((item) => (
                  <Badge key={item} variant="outline" className="text-[11px] font-normal bg-background">
                    {item}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <Landmark className="size-3.5 text-sky-500" />
                名所・世界遺産
              </div>
              <div className="flex flex-wrap gap-1">
                {subdivision.culture.landmarks.map((item) => (
                  <Badge key={item} variant="secondary" className="text-[11px] font-normal">
                    {item}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <UtensilsCrossed className="size-3.5 text-sky-500" />
                ご当地グルメ
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{subdivision.culture.food}</p>
            </div>
          </TabsContent>

          <TabsContent value="history" className="mt-2.5 space-y-2">
            <div className="rounded-lg bg-muted/40 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
                <History className="size-3.5 text-sky-500" />
                歴史ハイライト
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{subdivision.history}</p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground px-0.5">
                <GraduationCap className="size-3.5 text-sky-500" />
                受験・地理チェック（タップで解答表示）
              </div>
              {subdivision.examPoints.map((qa, idx) => {
                const open = !!revealedAnswers[idx];
                return (
                  <button
                    key={qa.q}
                    type="button"
                    onClick={() => toggleAnswer(idx)}
                    className="w-full text-left rounded-lg border border-border/70 bg-card p-2.5 transition-colors hover:border-sky-500/50 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold leading-snug text-foreground">
                        Q{idx + 1}. {qa.q}
                      </span>
                      {open ? (
                        <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                    </div>
                    {open && (
                      <div className="mt-1.5 rounded-md bg-sky-500/10 px-2 py-1.5 text-xs font-bold text-sky-700 dark:text-sky-300">
                        A. {qa.a}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </TabsContent>
        </Tabs>

        {/* 公式統計データの出典・基準年 */}
        {config.sources && config.sources.length > 0 && (
          <div className="border-t border-border/50 pt-2.5 text-[10px] leading-relaxed text-muted-foreground/85 space-y-0.5">
            {config.sources.map((src) => (
              <div key={src}>{src}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
