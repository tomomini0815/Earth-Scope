import { useEffect, useMemo, useRef, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { Topology, GeometryCollection } from "topojson-specification";
import { Layers, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

import type { CountryRegionConfig, CountrySubdivision } from "@/data/regions/types";
import { getBlockColor } from "@/data/regions";
import { cn } from "@/lib/utils";

export type RegionColorMode = "block" | "population" | "area" | "progress";

const COLOR_MODES: { id: RegionColorMode; label: string }[] = [
  { id: "block", label: "地方別" },
  { id: "population", label: "人口" },
  { id: "area", label: "面積" },
  { id: "progress", label: "制覇マップ" },
];

type Props = {
  config: CountryRegionConfig;
  selectedId?: string | undefined;
  hoveredId?: string | undefined;
  activeBlockId: string | "all";
  colorMode: RegionColorMode;
  onColorModeChange?: (mode: RegionColorMode) => void;
  topRightSlot?: React.ReactNode;
  learnedIds: Set<string>;
  visitedIds: Set<string>;
  onSelect: (sub: CountrySubdivision) => void;
  onHover: (sub: CountrySubdivision | undefined) => void;
};

const nf = new Intl.NumberFormat("ja-JP");

/** 対数スケールで 0..1 に正規化し、美しい青緑〜インディゴのヒートマップ色を返す */
function getHeatColor(value: number, min: number, max: number, palette: "sky" | "amber"): string {
  const safeVal = Math.max(1, value);
  const safeMin = Math.max(1, min);
  const safeMax = Math.max(safeMin + 1, max);
  const t = Math.min(1, Math.max(0, (Math.log(safeVal) - Math.log(safeMin)) / (Math.log(safeMax) - Math.log(safeMin))));

  if (palette === "sky") {
    // 薄い水色 → 鮮やかなスカイ → 深いインディゴ
    const lightness = Math.round(86 - t * 48);
    const saturation = Math.round(62 + t * 28);
    const hue = Math.round(198 + t * 26);
    return `hsl(${hue} ${saturation}% ${lightness}%)`;
  }
  // 面積用: 薄いライム/エメラルド → 深いティール
  const lightness = Math.round(86 - t * 48);
  const saturation = Math.round(52 + t * 30);
  const hue = Math.round(145 + t * 30);
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

export function CountryRegionMap({
  config,
  selectedId,
  hoveredId,
  activeBlockId,
  colorMode,
  onColorModeChange,
  topRightSlot,
  learnedIds,
  visitedIds,
  onSelect,
  onHover,
}: Props) {
  const [topoData, setTopoData] = useState<Topology | null>(null);
  const [loadError, setLoadError] = useState(false);

  // ズーム・パン・2本指ピンチ状態
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    initialDistance: number;
    initialZoom: number;
    initialPan: { x: number; y: number };
    initialCenter: { x: number; y: number };
  } | null>(null);
  const suppressClickRef = useRef(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTopoData(null);
    setLoadError(false);
    config
      .loadTopoJson()
      .then((raw) => {
        if (!cancelled) {
          setTopoData(raw as Topology);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [config]);

  const byMapId = useMemo(() => {
    const m = new Map<string, CountrySubdivision>();
    for (const s of config.subdivisions) {
      m.set(s.mapId, s);
    }
    return m;
  }, [config.subdivisions]);

  const statRanges = useMemo(() => {
    const pops = config.subdivisions.map((s) => s.stats.population);
    const areas = config.subdivisions.map((s) => s.stats.area);
    return {
      minPop: Math.min(...pops),
      maxPop: Math.max(...pops),
      minArea: Math.min(...areas),
      maxArea: Math.max(...areas),
    };
  }, [config.subdivisions]);

  // TopoJSON → GeoJSON FeatureCollection 変換
  const features = useMemo<Feature<Geometry, Record<string, unknown>>[]>(() => {
    if (!topoData) return [];
    const obj = topoData.objects[config.mapConfig.objectKey] as GeometryCollection | undefined;
    if (!obj) return [];
    const fc = feature(topoData, obj) as unknown as FeatureCollection<Geometry, Record<string, unknown>>;
    return fc.features ?? [];
  }, [topoData, config.mapConfig.objectKey]);

  const insetFeatureIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const inset of config.mapConfig.insets ?? []) {
      for (const fid of inset.featureIds) set.add(fid);
    }
    return set;
  }, [config.mapConfig.insets]);

  // 本土用パス生成器
  const mainPathGen = useMemo(() => {
    const { center, scale, translate } = config.mapConfig.main;
    const proj = geoMercator().center(center).scale(scale).translate(translate);
    return geoPath(proj);
  }, [config.mapConfig.main]);

  // インセット用パス生成器マップ
  const insetRenderers = useMemo(() => {
    return (config.mapConfig.insets ?? []).map((inset) => {
      const proj = geoMercator()
        .center(inset.center)
        .scale(inset.scale)
        .translate([inset.box.x + inset.box.width / 2, inset.box.y + inset.box.height / 2 + 6]);
      return {
        inset,
        pathGen: geoPath(proj),
        featureIdSet: new Set(inset.featureIds),
      };
    });
  }, [config.mapConfig.insets]);

  const getFillColor = (sub: CountrySubdivision | undefined): string => {
    if (!sub) return "#cbd5e1";

    if (colorMode === "population") {
      return getHeatColor(sub.stats.population, statRanges.minPop, statRanges.maxPop, "sky");
    }
    if (colorMode === "area") {
      return getHeatColor(sub.stats.area, statRanges.minArea, statRanges.maxArea, "amber");
    }
    if (colorMode === "progress") {
      const isVisited = visitedIds.has(sub.id);
      const isLearned = learnedIds.has(sub.id);
      if (isVisited && isLearned) return "#10b981"; // 両方達成: 濃いエメラルド
      if (isVisited) return "#34d399"; // 訪問済み: エメラルド
      if (isLearned) return "#38bdf8"; // 学習済み: スカイ
      return "#cbd5e1"; // 未達成
    }
    return getBlockColor(config, sub.blockId);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2本指ピンチズーム開始
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      pinchRef.current = {
        initialDistance: Math.max(1, dist),
        initialZoom: zoom,
        initialPan: { ...pan },
        initialCenter: {
          x: (pts[0]!.x + pts[1]!.x) / 2,
          y: (pts[0]!.y + pts[1]!.y) / 2,
        },
      };
      dragRef.current = null;
      suppressClickRef.current = true;
      return;
    }

    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // 2本指ピンチイン／ピンチアウト（中点フォーカスパン補正付き）
    if (pointersRef.current.size === 2 && pinchRef.current && svgRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const center = {
        x: (pts[0]!.x + pts[1]!.x) / 2,
        y: (pts[0]!.y + pts[1]!.y) / 2,
      };
      const pinch = pinchRef.current;
      const rawRatio = dist / Math.max(1, pinch.initialDistance);
      const boostedRatio = Math.pow(rawRatio, 1.3);
      const nextZoom = Math.max(1, Math.min(8, Math.round(pinch.initialZoom * boostedRatio * 100) / 100));

      const rect = svgRef.current.getBoundingClientRect();
      const scaleX0 = width / Math.max(1, rect.width);
      const scaleY0 = height / Math.max(1, rect.height);
      const dx = (center.x - pinch.initialCenter.x) * scaleX0;
      const dy = (center.y - pinch.initialCenter.y) * scaleY0;

      setZoom(nextZoom);
      if (nextZoom <= 1.02) {
        setPan({ x: 0, y: 0 });
      } else {
        const focalX = (pinch.initialCenter.x - (rect.left + rect.width / 2)) * scaleX0;
        const focalY = (pinch.initialCenter.y - (rect.top + rect.height / 2)) * scaleY0;
        const ratioZ = nextZoom / pinch.initialZoom;
        setPan({
          x: pinch.initialPan.x * ratioZ + dx + focalX * (1 - ratioZ),
          y: pinch.initialPan.y * ratioZ + dy + focalY * (1 - ratioZ),
        });
      }
      suppressClickRef.current = true;
      return;
    }

    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      d.moved = true;
      suppressClickRef.current = true;
    }
    if (d.moved && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const sx = width / Math.max(1, rect.width);
      const sy = height / Math.max(1, rect.height);
      const maxPanX = width * 0.48 * zoom;
      const maxPanY = height * 0.48 * zoom;
      const nextX = Math.max(-maxPanX, Math.min(maxPanX, d.origX + dx * sx));
      const nextY = Math.max(-maxPanY, Math.min(maxPanY, d.origY + dy * sy));
      setPan({ x: nextX, y: nextY });
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (e) {
      pointersRef.current.delete(e.pointerId);
    } else {
      pointersRef.current.clear();
    }
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    dragRef.current = null;
    if (suppressClickRef.current) {
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const hoveredSub = hoveredId ? config.subdivisions.find((s) => s.id === hoveredId) : undefined;
  const { width, height, featureIdProp } = config.mapConfig;

  const renderFeaturePath = (
    feat: Feature<Geometry, Record<string, unknown>>,
    d: string | null,
    keyPrefix: string,
  ) => {
    if (!d) return null;
    const rawId = feat.properties?.[featureIdProp];
    const mapId = rawId !== undefined && rawId !== null ? String(rawId) : "";
    const sub = byMapId.get(mapId);
    if (!sub) return null;

    const isSelected = selectedId === sub.id;
    const isHovered = hoveredId === sub.id;
    const isDimmed = activeBlockId !== "all" && sub.blockId !== activeBlockId;
    const fill = getFillColor(sub);

    return (
      <path
        key={`${keyPrefix}-${sub.id}`}
        d={d}
        fill={fill}
        fillOpacity={isDimmed ? 0.18 : isSelected || isHovered ? 1 : 0.86}
        stroke={isSelected ? "#0f172a" : isHovered ? "#0284c7" : "#ffffff"}
        strokeWidth={isSelected ? 2.2 / zoom : isHovered ? 1.8 / zoom : 0.85 / zoom}
        strokeLinejoin="round"
        className="cursor-pointer transition-[fill-opacity,filter] duration-150 outline-none"
        style={{
          filter: isSelected
            ? "drop-shadow(0 0 6px rgba(14,165,233,0.65))"
            : isHovered
              ? "brightness(1.06)"
              : undefined,
        }}
        role="button"
        tabIndex={0}
        aria-label={`${sub.nameJa}（${config.capitalLabel}: ${sub.capital}）`}
        onMouseEnter={() => onHover(sub)}
        onMouseLeave={() => onHover(undefined)}
        onClick={() => {
          if (dragRef.current?.moved || suppressClickRef.current) return;
          onSelect(sub);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(sub);
          }
        }}
      />
    );
  };

  return (
    <div className="relative flex w-full h-full items-center justify-center overflow-hidden rounded-2xl border border-border/70 bg-gradient-to-b from-sky-50/80 via-cyan-50/40 to-slate-50/80 dark:from-slate-900 dark:via-slate-900/95 dark:to-slate-950 select-none">
      {/* マップ内上部：左にカラーモード切替タブ、右端にアクションスロット（パズルボタン等） */}
      {(onColorModeChange || topRightSlot) && (
        <div className="absolute top-2 inset-x-2 z-10 flex items-center justify-between gap-2 pointer-events-none">
          {onColorModeChange ? (
            <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-background/90 p-0.5 shadow-sm backdrop-blur-md">
              <Layers className="ml-2 mr-1 size-3 text-muted-foreground hidden sm:block shrink-0" />
              {COLOR_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onColorModeChange(m.id)}
                  className={cn(
                    "rounded-full px-2 sm:px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer touch-manipulation",
                    colorMode === m.id
                      ? "bg-primary text-primary-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
          ) : (
            <div />
          )}
          {topRightSlot && <div className="pointer-events-auto shrink-0">{topRightSlot}</div>}
        </div>
      )}

      {/* ズームコントロール（パズルページと完全統一した横並びバー・右下配置） */}
      <div className="absolute right-2 bottom-2 z-10 flex items-center gap-1.5 rounded-xl border border-border/80 bg-background/92 p-1 shadow-sm backdrop-blur-md">
        {zoom > 1.01 && (
          <button
            type="button"
            onClick={resetView}
            aria-label="表示をリセット"
            title="表示をリセット"
            className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer active:scale-95 transition-all touch-manipulation"
          >
            <RotateCcw className="size-[17px] stroke-[2.2]" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setZoom((z) => {
              const next = Math.max(1, +(z / 1.35).toFixed(2));
              if (next <= 1.02) setPan({ x: 0, y: 0 });
              return next;
            });
          }}
          disabled={zoom <= 1.01}
          aria-label="地図を縮小"
          title="地図を縮小"
          className={cn(
            "flex size-9 items-center justify-center rounded-lg cursor-pointer active:scale-95 transition-all disabled:opacity-35 touch-manipulation",
            zoom > 1.01
              ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25"
              : "hover:bg-secondary text-foreground",
          )}
        >
          <ZoomOut className="size-[18px] stroke-[2.2]" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(8, +(z * 1.35).toFixed(2)))}
          disabled={zoom >= 8}
          aria-label="地図を拡大"
          title="地図を拡大"
          className={cn(
            "flex size-9 items-center justify-center rounded-lg cursor-pointer active:scale-95 transition-all disabled:opacity-45 touch-manipulation",
            zoom > 1.01
              ? "bg-sky-500 text-white shadow-xs hover:bg-sky-600"
              : "hover:bg-secondary text-foreground",
          )}
        >
          <ZoomIn className="size-[18px] stroke-[2.2]" />
        </button>
      </div>

      {/* ホバー中のコンパクトツールチップ（PC向け：上部タブと被らない位置に配置） */}
      {hoveredSub && (
        <div className="pointer-events-none absolute right-2.5 top-12 z-10 hidden sm:flex items-center gap-2.5 rounded-xl border border-border/80 bg-background/95 px-3 py-2 shadow-md backdrop-blur-md">
          <span
            className="size-2.5 rounded-full shrink-0"
            style={{ backgroundColor: getBlockColor(config, hoveredSub.blockId) }}
          />
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-bold text-foreground">{hoveredSub.nameJa}</span>
              <span className="text-[11px] text-muted-foreground">{hoveredSub.capital}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              人口 {nf.format(hoveredSub.stats.population)}人 ・ 面積 {nf.format(hoveredSub.stats.area)}km²
            </div>
          </div>
        </div>
      )}

      {/* 凡例（左下配置：超スリム1行ピルバー） */}
      {colorMode === "population" && (
        <div className="absolute left-2 bottom-2 z-10 flex items-center gap-1.5 rounded-full border border-border/80 bg-background/92 px-2.5 py-1 text-[10px] shadow-sm backdrop-blur-md">
          <span className="font-bold text-foreground">人口</span>
          <span className="text-muted-foreground tabular-nums">少</span>
          <span
            className="h-1.5 w-16 sm:w-22 rounded-full border border-black/10 dark:border-white/10"
            style={{
              background:
                "linear-gradient(to right, hsl(198 62% 86%), hsl(211 76% 62%), hsl(224 90% 38%))",
            }}
          />
          <span className="text-muted-foreground tabular-nums">多</span>
        </div>
      )}

      {colorMode === "area" && (
        <div className="absolute left-2 bottom-2 z-10 flex items-center gap-1.5 rounded-full border border-border/80 bg-background/92 px-2.5 py-1 text-[10px] shadow-sm backdrop-blur-md">
          <span className="font-bold text-foreground">面積</span>
          <span className="text-muted-foreground tabular-nums">狭</span>
          <span
            className="h-1.5 w-16 sm:w-22 rounded-full border border-black/10 dark:border-white/10"
            style={{
              background:
                "linear-gradient(to right, hsl(145 52% 86%), hsl(160 67% 62%), hsl(175 82% 38%))",
            }}
          />
          <span className="text-muted-foreground tabular-nums">広</span>
        </div>
      )}

      {colorMode === "progress" && (
        <div className="absolute left-2 bottom-2 z-10 flex items-center gap-2 rounded-full border border-border/80 bg-background/92 px-2.5 py-1 text-[10px] shadow-sm backdrop-blur-md">
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-emerald-400" />
            訪問
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-sky-400" />
            学習
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
            未
          </span>
        </div>
      )}

      {/* ローディング / エラー / SVG本体 */}
      {loadError ? (
        <div className="flex aspect-[64/55] max-h-[68vh] items-center justify-center text-sm text-muted-foreground">
          地図データの読み込みに失敗しました。再読み込みしてください。
        </div>
      ) : !topoData ? (
        <div className="flex aspect-[64/55] max-h-[68vh] items-center justify-center gap-2 text-sm text-muted-foreground">
          <span className="size-4 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
          <span>地図データを読み込み中...</span>
        </div>
      ) : (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            handlePointerUp();
            onHover(undefined);
          }}
        >
          <defs>
            {insetRenderers.map(({ inset }) => (
              <clipPath key={`clip-${inset.id}`} id={`inset-clip-${inset.id}`}>
                <rect x={inset.box.x} y={inset.box.y} width={inset.box.width} height={inset.box.height} rx={12} />
              </clipPath>
            ))}
          </defs>

          <g
            transform={`translate(${width / 2 + pan.x}, ${height / 2 + pan.y}) scale(${zoom}) translate(${-width / 2}, ${-height / 2})`}
          >
            {/* 本土フィーチャー */}
            <g>
              {features
                .filter((feat) => !insetFeatureIdSet.has(String(feat.properties?.[featureIdProp] ?? "")))
                .map((feat) => renderFeaturePath(feat, mainPathGen(feat), "main"))}
            </g>

            {/* インセット領域（沖縄など） */}
            {insetRenderers.map(({ inset, pathGen, featureIdSet }) => (
              <g key={`inset-${inset.id}`}>
                <rect
                  x={inset.box.x}
                  y={inset.box.y}
                  width={inset.box.width}
                  height={inset.box.height}
                  rx={12}
                  className="fill-background/70 stroke-border"
                  strokeWidth={1.2 / zoom}
                  strokeDasharray="4 3"
                />
                <text
                  x={inset.box.x + 10}
                  y={inset.box.y + 22}
                  className="fill-muted-foreground text-[15px] font-bold"
                >
                  {inset.label}
                </text>
                <g clipPath={`url(#inset-clip-${inset.id})`}>
                  {features
                    .filter((feat) => featureIdSet.has(String(feat.properties?.[featureIdProp] ?? "")))
                    .map((feat) => renderFeaturePath(feat, pathGen(feat), inset.id))}
                </g>
              </g>
            ))}
          </g>
        </svg>
      )}
    </div>
  );
}
