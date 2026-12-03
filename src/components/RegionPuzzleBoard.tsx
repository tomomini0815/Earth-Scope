import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { geoArea, geoBounds, geoCentroid, geoMercator, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";
import {
  Check,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Lightbulb,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Target,
  Trophy,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { PuzzleBurstSvg, type PlacementBurst } from "@/components/PuzzleBurstSvg";
import { RegionDetailPanel } from "@/components/RegionDetailPanel";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { byIso3 } from "@/data/lookup";
import { getBlockColor, getBlockLabel } from "@/data/regions";
import type { CountryRegionConfig, CountrySubdivision } from "@/data/regions/types";
import { useIsMobile } from "@/hooks/use-mobile";
import { playPuzzleFeedbackSound } from "@/lib/puzzleAudio";
import { useProgress } from "@/stores/progress";
import { cn } from "@/lib/utils";

type SubMode = "all" | "east" | "west";

type Props = {
  config: CountryRegionConfig;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  timerEnabled?: boolean;
  onToggleTimer?: () => void;
};

type PieceGeom = {
  sub: CountrySubdivision;
  /** ボードSVG座標系でのパス（本土またはインセット内） */
  boardPath: string;
  /** ボードSVG座標系での正解中心座標 */
  targetX: number;
  targetY: number;
  /** ピース一覧・ドラッグ表示用の 100x100 正規化シルエットパス */
  thumbPath: string;
  /** インセットに属するかどうか */
  insetId?: string;
};

type DragState = {
  id: string;
  clientX: number;
  clientY: number;
  isTouch: boolean;
  isNearTarget: boolean;
};

const MAX_MAP_ZOOM = 8;
const SNAP_MOUSE_RADIUS = 38;
const SNAP_TOUCH_RADIUS = 56;
const TOUCH_DRAG_OFFSET_Y = -64;

function getTouchDragOffsetY(clientY: number): number {
  if (clientY < 140) {
    return -Math.max(16, Math.round((clientY / 140) * Math.abs(TOUCH_DRAG_OFFSET_Y)));
  }
  return TOUCH_DRAG_OFFSET_Y;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * 遠方離島（東京都の小笠原諸島・沖縄県の大東諸島・鹿児島県の奄美群島・長崎県の対馬など）によって
 * ピースのサムネイルが極小化したり、正解中心座標・ラベルが海上にズレるのを防ぐため、
 * 本土（最大ポリゴン）とその周辺島嶼クラスターを抽出する。
 */
function extractMainlandCluster(feat: Feature<Geometry>): {
  cluster: Feature<Geometry>;
  mainPoly: Feature<Geometry>;
} {
  if (feat.geometry.type !== "MultiPolygon" || feat.geometry.coordinates.length <= 1) {
    return { cluster: feat, mainPoly: feat };
  }
  const polys = feat.geometry.coordinates.map((coords) => {
    const f: Feature<Geometry> = {
      type: "Feature",
      properties: feat.properties,
      geometry: { type: "Polygon", coordinates: coords },
    };
    return {
      coords,
      area: geoArea(f),
      centroid: geoCentroid(f),
      bounds: geoBounds(f),
    };
  });
  polys.sort((a, b) => b.area - a.area);
  const main = polys[0]!;
  const [[minLon, minLat], [maxLon, maxLat]] = main.bounds;
  const pad = Math.max(0.45, Math.max(maxLon - minLon, maxLat - minLat) * 0.45);
  const kept = polys
    .filter((p, idx) => {
      if (idx === 0) return true;
      const [lon, lat] = p.centroid;
      return lon >= minLon - pad && lon <= maxLon + pad && lat >= minLat - pad && lat <= maxLat + pad;
    })
    .map((p) => p.coords);

  return {
    cluster: {
      type: "Feature",
      properties: feat.properties,
      geometry: { type: "MultiPolygon", coordinates: kept },
    },
    mainPoly: {
      type: "Feature",
      properties: feat.properties,
      geometry: { type: "Polygon", coordinates: main.coords },
    },
  };
}

function formatStopwatch(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function RegionPuzzleBoard({
  config,
  soundEnabled = true,
  onToggleSound,
  timerEnabled = true,
  onToggleTimer,
}: Props) {
  const country = byIso3(config.countryIso3);
  const isMobile = useIsMobile();
  const recordPuzzleClear = useProgress((s) => s.recordPuzzleClear);
  const puzzleRecords = useProgress((s) => s.puzzleRecords ?? {});

  const [topoData, setTopoData] = useState<Topology | null>(null);
  const [subMode, setSubMode] = useState<SubMode>("all");
  const [blindMode, setBlindMode] = useState(false);

  // ゲーム進行ステート（世界パズルと統一）
  const [shuffledIds, setShuffledIds] = useState<string[]>([]);
  const [placedIds, setPlacedIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [mistakes, setMistakes] = useState(0);
  const [combo, setCombo] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isCleared, setIsCleared] = useState(false);
  const [isNewBest, setIsNewBest] = useState(false);
  const [wrongFeedbackId, setWrongFeedbackId] = useState<string | null>(null);
  const [justPlacedId, setJustPlacedId] = useState<string | null>(null);
  const [bursts, setBursts] = useState<PlacementBurst[]>([]);
  const burstIdRef = useRef(0);
  const [toast, setToast] = useState<{ type: "ok" | "ng"; text: string; subId?: string } | null>(null);
  const [detailSubId, setDetailSubId] = useState<string | null>(null);
  const [mobilePiecesSheetOpen, setMobilePiecesSheetOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [pieceSearchQuery, setPieceSearchQuery] = useState("");
  const dockContainerRef = useRef<HTMLDivElement | null>(null);
  const dockItemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // ズーム・パン・2本指ピンチ
  const [mapZoom, setMapZoom] = useState(1);
  const [mapPan, setMapPan] = useState({ x: 0, y: 0 });
  const boardSvgRef = useRef<SVGSVGElement | null>(null);
  const boardPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const boardPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const boardPinchRef = useRef<{
    initialDistance: number;
    initialZoom: number;
    initialPan: { x: number; y: number };
    initialCenter: { x: number; y: number };
  } | null>(null);
  const suppressBoardClickRef = useRef(false);

  // ドラッグ＆ドロップ（タブレット横・縦・スマホ・マウス全対応）
  const [dragging, setDragging] = useState<DragState | null>(null);
  const pendingDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    isTouch: boolean;
    isGridLayout: boolean;
    longPressTimer?: ReturnType<typeof setTimeout>;
  } | null>(null);

  const clearPendingDrag = () => {
    if (pendingDragRef.current?.longPressTimer) {
      clearTimeout(pendingDragRef.current.longPressTimer);
    }
    pendingDragRef.current = null;
  };

  useEffect(() => {
    let cancelled = false;
    setTopoData(null);
    config
      .loadTopoJson()
      .then((raw) => {
        if (!cancelled) setTopoData(raw as Topology);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [config]);

  const targetSubdivisions = useMemo(() => {
    if (config.countryIso3 === "JPN") {
      if (subMode === "east") {
        return config.subdivisions.filter((s) => ["hokkaido", "tohoku", "kanto", "chubu"].includes(s.blockId));
      }
      if (subMode === "west") {
        return config.subdivisions.filter((s) => ["kinki", "chugoku", "shikoku", "kyushu"].includes(s.blockId));
      }
    }
    return config.subdivisions;
  }, [config, subMode]);

  const targetIdSet = useMemo(() => new Set(targetSubdivisions.map((s) => s.id)), [targetSubdivisions]);

  // TopoJSON → 全ピースのジオメトリ（ボード座標＆サムネイルシルエット）
  const { pieces, pieceById, insetRenderers } = useMemo(() => {
    const empty = {
      pieces: [] as PieceGeom[],
      pieceById: new Map<string, PieceGeom>(),
      insetRenderers: [] as { inset: NonNullable<CountryRegionConfig["mapConfig"]["insets"]>[number] }[],
    };
    if (!topoData) return empty;
    const obj = topoData.objects[config.mapConfig.objectKey] as GeometryCollection | undefined;
    if (!obj) return empty;
    const fc = feature(topoData, obj) as unknown as FeatureCollection<Geometry, Record<string, unknown>>;

    const byMapId = new Map<string, CountrySubdivision>();
    for (const s of config.subdivisions) byMapId.set(s.mapId, s);

    const { center, scale, translate } = config.mapConfig.main;
    const mainPathGen = geoPath(geoMercator().center(center).scale(scale).translate(translate));

    const insetList = (config.mapConfig.insets ?? []).map((inset) => ({
      inset,
      pathGen: geoPath(
        geoMercator()
          .center(inset.center)
          .scale(inset.scale)
          .translate([inset.box.x + inset.box.width / 2, inset.box.y + inset.box.height / 2 + 6]),
      ),
      featureIdSet: new Set(inset.featureIds),
    }));

    const out: PieceGeom[] = [];
    const map = new Map<string, PieceGeom>();

    for (const feat of fc.features ?? []) {
      const mapId = String(feat.properties?.[config.mapConfig.featureIdProp] ?? "");
      const sub = byMapId.get(mapId);
      if (!sub) continue;

      const matchedInset = insetList.find((ir) => ir.featureIdSet.has(mapId));
      const pathGen = matchedInset ? matchedInset.pathGen : mainPathGen;
      const boardPath = pathGen(feat);
      if (!boardPath) continue;

      const { cluster, mainPoly } = extractMainlandCluster(feat);
      // 正解中心・ラベル位置は本土（最大ポリゴン）の重心を使用して海上ズレを防止
      const [cx, cy] = pathGen.centroid(mainPoly);
      // ピース形状サムネイルは遠方離島を除いた本土クラスターで正規化
      const thumbProj = geoMercator().fitExtent(
        [
          [8, 8],
          [92, 92],
        ],
        cluster,
      );
      const thumbPath = geoPath(thumbProj)(cluster) ?? "";

      const geom: PieceGeom = {
        sub,
        boardPath,
        targetX: Number.isFinite(cx) ? cx : config.mapConfig.width / 2,
        targetY: Number.isFinite(cy) ? cy : config.mapConfig.height / 2,
        thumbPath,
        ...(matchedInset ? { insetId: matchedInset.inset.id } : {}),
      };
      out.push(geom);
      map.set(sub.id, geom);
    }

    return {
      pieces: out,
      pieceById: map,
      insetRenderers: insetList.map((i) => ({ inset: i.inset })),
    };
  }, [topoData, config]);

  const startNewGame = (mode: SubMode = subMode) => {
    setSubMode(mode);
    let list = config.subdivisions;
    if (config.countryIso3 === "JPN") {
      if (mode === "east") {
        list = config.subdivisions.filter((s) => ["hokkaido", "tohoku", "kanto", "chubu"].includes(s.blockId));
      } else if (mode === "west") {
        list = config.subdivisions.filter((s) => ["kinki", "chugoku", "shikoku", "kyushu"].includes(s.blockId));
      }
    }
    const order = shuffle(list.map((s) => s.id));
    setShuffledIds(order);
    setPlacedIds(new Set());
    setSelectedId(order[0] ?? null);
    setHintLevel(0);
    setMistakes(0);
    setCombo(0);
    setElapsedMs(0);
    setHasStarted(false);
    setIsPaused(false);
    setIsCleared(false);
    setIsNewBest(false);
    setToast(null);
    setMapZoom(1);
    setMapPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    startNewGame("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.countryIso3]);

  // ストップウォッチ（タイマーON時のみカウント・最初のピース配置操作でスタート・一時停止対応）
  useEffect(() => {
    if (!timerEnabled || !hasStarted || isPaused || isCleared || shuffledIds.length === 0) return;
    const t = window.setInterval(() => {
      setElapsedMs((ms) => ms + 250);
    }, 250);
    return () => window.clearInterval(t);
  }, [timerEnabled, hasStarted, isPaused, isCleared, shuffledIds.length]);

  const unplacedPieces = useMemo(() => {
    return shuffledIds
      .filter((id) => !placedIds.has(id))
      .map((id) => pieceById.get(id))
      .filter((p): p is PieceGeom => !!p);
  }, [shuffledIds, placedIds, pieceById]);

  const activePiece = useMemo(() => {
    if (selectedId && !placedIds.has(selectedId)) {
      return pieceById.get(selectedId) ?? unplacedPieces[0] ?? null;
    }
    return unplacedPieces[0] ?? null;
  }, [selectedId, placedIds, pieceById, unplacedPieces]);

  // モバイル設定メニューが開いている時、他の場所をタップ／クリックしたら確実に閉じる
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMenuOpen]);

  // 選択中のピースが変わったらカルーセル横スクロールを中央へ自動追従（世界パズルと完全統一）
  useEffect(() => {
    if (!activePiece) return;
    const container = dockContainerRef.current;
    const el = dockItemRefs.current.get(activePiece.sub.id);
    if (container && el && window.innerWidth < 1024) {
      const targetLeft = el.offsetLeft - (container.clientWidth - el.clientWidth) / 2;
      container.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }, [activePiece?.sub.id]);

  const stageKey = `region-${config.countryIso3.toLowerCase()}-${subMode}`;
  const bestRecord = puzzleRecords[stageKey];
  const { width: BOARD_W, height: BOARD_H } = config.mapConfig;

  /** クライアント座標 → SVG ボード内部座標（ズーム・パン逆変換込み） */
  const clientToBoard = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = boardSvgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    // preserveAspectRatio="xMidYMid meet" の実際の描画領域を計算
    const scale = Math.min(rect.width / BOARD_W, rect.height / BOARD_H);
    const drawW = BOARD_W * scale;
    const drawH = BOARD_H * scale;
    const offsetX = rect.left + (rect.width - drawW) / 2;
    const offsetY = rect.top + (rect.height - drawH) / 2;

    const svgX = (clientX - offsetX) / scale;
    const svgY = (clientY - offsetY) / scale;

    // ズーム・パンの逆変換
    const bx = (svgX - (BOARD_W / 2 + mapPan.x)) / mapZoom + BOARD_W / 2;
    const by = (svgY - (BOARD_H / 2 + mapPan.y)) / mapZoom + BOARD_H / 2;
    return { x: bx, y: by };
  };

  const commitPlace = (piece: PieceGeom) => {
    setHasStarted(true);
    const nextPlaced = new Set(placedIds);
    nextPlaced.add(piece.sub.id);
    const nextCombo = combo + 1;
    setPlacedIds(nextPlaced);
    setCombo(nextCombo);
    setHintLevel(0);
    setToast({
      type: "ok",
      text: `${piece.sub.nameJa}（${piece.sub.capital}）`,
      subId: piece.sub.id,
    });

    // 正解配置時のフラッシュ＆バースト演出（達成感フィードバック）
    setJustPlacedId(piece.sub.id);
    window.setTimeout(() => {
      setJustPlacedId((cur) => (cur === piece.sub.id ? null : cur));
    }, 680);
    const burstId = ++burstIdRef.current;
    setBursts((prev) => [
      ...prev,
      {
        id: burstId,
        x: piece.targetX,
        y: piece.targetY,
        combo: nextCombo,
        label: piece.sub.nameJa,
        insetId: piece.insetId,
      },
    ]);
    window.setTimeout(() => {
      setBursts((prev) => prev.filter((b) => b.id !== burstId));
    }, 900);

    const remaining = shuffledIds.filter((id) => !nextPlaced.has(id));
    setSelectedId(remaining[0] ?? null);

    if (remaining.length === 0) {
      setIsCleared(true);
      playPuzzleFeedbackSound("clear", soundEnabled);
      const stars = mistakes <= 2 ? 3 : mistakes <= 8 ? 2 : 1;
      const label =
        subMode === "all"
          ? `${country?.nameJa ?? config.countryIso3} ${targetSubdivisions.length}${config.unitLabel}`
          : subMode === "east"
            ? "日本 東日本"
            : "日本 西日本";
      const nb = recordPuzzleClear({
        stageKey,
        stageLabel: label,
        timeSec: Math.max(1, Math.round(elapsedMs / 1000)),
        stars,
        pieceCount: targetSubdivisions.length,
      });
      setIsNewBest(nb);
    } else {
      const isMilestone =
        nextPlaced.size === Math.ceil(targetSubdivisions.length / 2) ||
        remaining.length === 1;
      playPuzzleFeedbackSound("snap", soundEnabled, { combo: nextCombo, isMilestone });
    }
  };

  const triggerWrong = (clickedName?: string, wrongPieceId?: string) => {
    setHasStarted(true);
    setMistakes((m) => m + 1);
    setCombo(0);
    playPuzzleFeedbackSound("wrong", soundEnabled);
    setToast({
      type: "ng",
      text: clickedName ? `そこは ${clickedName} です！` : "位置が違います！もう一度チャレンジ",
    });
    if (wrongPieceId) {
      setWrongFeedbackId(wrongPieceId);
      window.setTimeout(() => setWrongFeedbackId((cur) => (cur === wrongPieceId ? null : cur)), 450);
    }
  };

  // グローバルポインター移動・ドロップ監視（iPad Safari / Androidタブレット / スマホ / マウス完全対応）
  useEffect(() => {
    const startDragFromPending = (
      pending: NonNullable<typeof pendingDragRef.current>,
      clientX: number,
      clientY: number,
    ) => {
      if (pending.longPressTimer) {
        clearTimeout(pending.longPressTimer);
      }
      const piece = pieceById.get(pending.id);
      const effY = pending.isTouch ? clientY + getTouchDragOffsetY(clientY) : clientY;
      const pt = clientToBoard(clientX, effY);
      const snapRadius = (pending.isTouch ? SNAP_TOUCH_RADIUS : SNAP_MOUSE_RADIUS) / Math.sqrt(mapZoom);
      const isNear = !!piece && !!pt && Math.hypot(pt.x - piece.targetX, pt.y - piece.targetY) <= snapRadius;

      setDragging({
        id: pending.id,
        clientX,
        clientY,
        isTouch: pending.isTouch,
        isNearTarget: isNear,
      });
      pendingDragRef.current = null;
    };

    const onMove = (e: PointerEvent) => {
      // 1. ドラッグ待機状態から本ドラッグへの移行判定
      if (pendingDragRef.current && !dragging) {
        const pending = pendingDragRef.current;
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        const dist = Math.hypot(dx, dy);

        if (pending.isTouch) {
          if (pending.isGridLayout) {
            // タブレット横（右側縦スクロール一覧）：上下移動はスクロール優先、左方向（地図側）へ引いたら即ドラッグ開始
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.1) {
              clearPendingDrag();
              return;
            }
            if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.05) {
              startDragFromPending(pending, e.clientX, e.clientY);
              return;
            }
          } else {
            // スマホ・タブレット縦（下部横スクロール一覧）：左右移動はスクロール優先、上方向（地図側）へ引いたら即ドラッグ開始
            if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.1) {
              clearPendingDrag();
              return;
            }
            if (dy < -10 && Math.abs(dy) > Math.abs(dx) * 1.05) {
              startDragFromPending(pending, e.clientX, e.clientY);
              return;
            }
          }
          return;
        }

        if (dist >= 7) {
          startDragFromPending(pending, e.clientX, e.clientY);
        }
        return;
      }

      // 2. 本ドラッグ中の追従とターゲット吸着判定
      if (dragging) {
        const piece = pieceById.get(dragging.id);
        if (!piece) return;

        const effY = dragging.isTouch ? e.clientY + getTouchDragOffsetY(e.clientY) : e.clientY;
        const pt = clientToBoard(e.clientX, effY);
        const snapRadius = (dragging.isTouch ? SNAP_TOUCH_RADIUS : SNAP_MOUSE_RADIUS) / Math.sqrt(mapZoom);
        const isNear = !!pt && Math.hypot(pt.x - piece.targetX, pt.y - piece.targetY) <= snapRadius;

        setDragging({
          id: dragging.id,
          clientX: e.clientX,
          clientY: e.clientY,
          isTouch: dragging.isTouch,
          isNearTarget: isNear,
        });
      }
    };

    const onUp = (e: PointerEvent) => {
      clearPendingDrag();
      if (!dragging) return;

      const piece = pieceById.get(dragging.id);
      if (piece && !placedIds.has(piece.sub.id)) {
        const effY = dragging.isTouch ? e.clientY + getTouchDragOffsetY(e.clientY) : e.clientY;
        const pt = clientToBoard(e.clientX, effY);
        const snapRadius = (dragging.isTouch ? SNAP_TOUCH_RADIUS : SNAP_MOUSE_RADIUS) / Math.sqrt(mapZoom);
        if (pt && Math.hypot(pt.x - piece.targetX, pt.y - piece.targetY) <= snapRadius) {
          commitPlace(piece);
        } else if (pt && pt.x >= 0 && pt.x <= BOARD_W && pt.y >= 0 && pt.y <= BOARD_H) {
          triggerWrong(undefined, piece.sub.id);
        }
      }
      setDragging(null);
    };

    const onCancel = () => {
      clearPendingDrag();
      setDragging(null);
    };

    // タッチドラッグ中はブラウザのスクロールを完全にロック（iPad Safari / Androidタブレット対応）
    const handleTouchMovePrevent = (e: TouchEvent) => {
      if (dragging) {
        e.preventDefault();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("touchmove", handleTouchMovePrevent, { passive: false });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("touchmove", handleTouchMovePrevent);
    };
  });

  const handlePiecePointerDown = (e: React.PointerEvent, piece: PieceGeom) => {
    if (isCleared) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    setHasStarted(true);
    setSelectedId(piece.sub.id);
    setHintLevel(0);

    const isTouch = e.pointerType === "touch";
    const startX = e.clientX;
    const startY = e.clientY;
    const isGridLayout = typeof window !== "undefined" && window.innerWidth >= 1024;
    clearPendingDrag();

    // タッチ操作時：180ms長押しでも即ドラッグ開始（iPad・スマホでのスクロール競合を回避）
    const longPressTimer = isTouch
      ? setTimeout(() => {
          const pending = pendingDragRef.current;
          if (pending && pending.id === piece.sub.id) {
            const effY = startY + getTouchDragOffsetY(startY);
            const pt = clientToBoard(startX, effY);
            const snapRadius = SNAP_TOUCH_RADIUS / Math.sqrt(mapZoom);
            const isNear = !!pt && Math.hypot(pt.x - piece.targetX, pt.y - piece.targetY) <= snapRadius;
            setDragging({
              id: piece.sub.id,
              clientX: startX,
              clientY: startY,
              isTouch: true,
              isNearTarget: isNear,
            });
            pendingDragRef.current = null;
          }
        }, 180)
      : undefined;

    pendingDragRef.current = {
      id: piece.sub.id,
      startX,
      startY,
      isTouch,
      isGridLayout,
      ...(longPressTimer ? { longPressTimer } : {}),
    };
  };

  const handleBoardSocketClick = (piece: PieceGeom, e?: React.MouseEvent<SVGElement>) => {
    if (isCleared || !activePiece) return;
    if (!targetIdSet.has(piece.sub.id) || placedIds.has(piece.sub.id)) return;
    if (piece.sub.id === activePiece.sub.id) {
      commitPlace(piece);
      return;
    }
    // 東京・大阪・香川などの小さい都道府県でもタブレット／スマホのタップで配置しやすいよう許容範囲チェック
    if (e) {
      const pt = clientToBoard(e.clientX, e.clientY);
      const snapRadius = SNAP_TOUCH_RADIUS / Math.sqrt(mapZoom);
      if (pt && Math.hypot(pt.x - activePiece.targetX, pt.y - activePiece.targetY) <= snapRadius) {
        commitPlace(activePiece);
        return;
      }
    }
    triggerWrong(piece.sub.nameJa, activePiece.sub.id);
  };

  const handleStepZoomIn = () => setMapZoom((z) => Math.min(MAX_MAP_ZOOM, +(z * 1.35).toFixed(2)));
  const handleStepZoomOut = () =>
    setMapZoom((z) => {
      const next = Math.max(1, +(z / 1.35).toFixed(2));
      if (next <= 1.02) setMapPan({ x: 0, y: 0 });
      return next;
    });

  const handleTriggerHint = () => {
    if (!activePiece || hintLevel >= 2) return;
    const next = (hintLevel + 1) as 1 | 2;
    setHintLevel(next);
  };

  const draggingPieceData = dragging ? pieceById.get(dragging.id) : null;
  const totalCount = targetSubdivisions.length;

  const renderSocketPath = (piece: PieceGeom, prefix: string) => {
    const isTarget = targetIdSet.has(piece.sub.id);
    const isPlaced = placedIds.has(piece.sub.id);
    const isHintTarget = hintLevel === 2 && activePiece?.sub.id === piece.sub.id;
    const isHintBlock = hintLevel >= 1 && activePiece?.sub.blockId === piece.sub.blockId && !isPlaced;
    const isDragNearThis = dragging?.id === piece.sub.id && dragging.isNearTarget;

    let fill = "#e2e8f0";
    if (!isTarget) {
      fill = "#cbd5e1";
    } else if (isPlaced) {
      fill = getBlockColor(config, piece.sub.blockId);
    } else if (isDragNearThis || isHintTarget) {
      fill = "#38bdf8";
    } else if (isHintBlock) {
      fill = "#bae6fd";
    }

    return (
      <path
        key={`${prefix}-${piece.sub.id}`}
        d={piece.boardPath}
        fill={fill}
        fillOpacity={!isTarget ? 0.35 : isPlaced ? 0.94 : 0.92}
        stroke={isDragNearThis || isHintTarget ? "#0284c7" : isPlaced ? "#ffffff" : "#94a3b8"}
        strokeWidth={isDragNearThis || isHintTarget ? 2.2 / mapZoom : 0.85 / mapZoom}
        strokeLinejoin="round"
        className={cn(
          "transition-colors duration-150 outline-none",
          isTarget && !isPlaced && !isCleared ? "cursor-pointer hover:brightness-95" : "",
          isHintTarget && "animate-pulse",
          justPlacedId === piece.sub.id && "puzzle-piece-just-placed",
        )}
        onClick={(e) => {
          if (boardPanRef.current?.moved || suppressBoardClickRef.current) return;
          handleBoardSocketClick(piece, e);
        }}
      />
    );
  };

  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-1.5 sm:gap-2.5 lg:gap-3 lg:items-stretch">
        {/* 左／上：大型白地図パズルボード（世界パズルと完全統一） */}
        <div className="flex-1 min-h-[250px] lg:flex-none lg:col-span-8 lg:h-[636px] surface-card p-1 sm:p-2 relative overflow-hidden flex flex-col">
          <div className="relative w-full flex-1 min-h-0 rounded-xl overflow-hidden bg-[var(--ocean)] border border-border shadow-inner">
            {/* 地図上部オーバーレイHUD */}
            <div className="pointer-events-none absolute inset-x-1.5 sm:inset-x-2.5 top-1.5 sm:top-2.5 z-10 flex items-center justify-between gap-1.5">
              {/* 左上：スマホ＝進捗＆タイマーHUD、PC＝やり直す＆エリア切替 */}
              <div className="pointer-events-auto flex items-center gap-1.5 bg-background/88 backdrop-blur-md border border-border/75 px-2 py-1 lg:p-1 rounded-xl shadow-sm shrink-0">
                <div className="flex md:hidden items-center gap-1.5">
                  <span
                    className={cn(
                      "text-[11px] font-black text-sky-600 dark:text-sky-400 tabular-nums transition-transform duration-200",
                      justPlacedId && "scale-120 text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {placedIds.size}/{totalCount}
                  </span>
                  {timerEnabled && (
                    <>
                      <span className="text-border/80 text-[10px]">|</span>
                      <Clock className="size-3 text-sky-500 shrink-0" />
                      <span className="font-mono text-[11px] font-black tabular-nums text-foreground">
                        {formatStopwatch(elapsedMs)}
                      </span>
                      {hasStarted && !isCleared && (
                        <button
                          type="button"
                          onClick={() => setIsPaused((p) => !p)}
                          aria-label={isPaused ? "タイマーを再開" : "タイマーを一時停止"}
                          title={isPaused ? "再開" : "一時停止"}
                          className={cn(
                            "flex size-5 items-center justify-center rounded-md transition-colors cursor-pointer",
                            isPaused
                              ? "bg-amber-500 text-white"
                              : "bg-secondary/80 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {isPaused ? <Play className="size-3 fill-current" /> : <Pause className="size-3" />}
                        </button>
                      )}
                    </>
                  )}
                  {combo >= 2 && (
                    <span
                      key={`rp-m-combo-${combo}`}
                      className="px-1 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 text-[10px] font-black flex items-center gap-0.5 animate-pop"
                    >
                      <Flame className="size-2.5" />
                      {combo}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => startNewGame(subMode)}
                  title="パズルを最初からやり直す"
                  className="hidden lg:flex items-center justify-center gap-1 px-2.5 h-8 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground text-xs font-bold cursor-pointer active:scale-95 transition-all"
                >
                  <RotateCcw className="size-4 shrink-0" />
                  <span>やり直す</span>
                </button>

                {config.countryIso3 === "JPN" && (
                  <div className="hidden lg:flex items-center gap-0.5 pl-1 border-l border-border/70">
                    {(
                      [
                        { id: "all", label: "全国47" },
                        { id: "east", label: "東日本" },
                        { id: "west", label: "西日本" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => startNewGame(m.id)}
                        className={cn(
                          "px-2 h-8 rounded-lg text-xs font-bold cursor-pointer transition-all",
                          subMode === m.id
                            ? "bg-primary text-primary-foreground shadow-2xs"
                            : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                        )}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* PC・タブレット用：地図上部中央の進捗＆タイマーHUD（flex配置で左タブと絶対に重ならない） */}
              <div className="hidden md:flex pointer-events-auto items-center gap-2 bg-background/90 backdrop-blur-md border border-border/75 px-3 h-9 lg:h-10 rounded-xl shadow-sm shrink-0">
                <span
                  className={cn(
                    "text-xs font-black text-sky-600 dark:text-sky-400 tabular-nums transition-transform duration-200",
                    justPlacedId && "scale-120 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {placedIds.size}/{totalCount}
                </span>
                {timerEnabled && (
                  <>
                    <span className="text-border/80">|</span>
                    <Clock className="size-3.5 text-sky-500 shrink-0" />
                    <span className="font-mono text-xs sm:text-sm font-black tabular-nums text-foreground">
                      {formatStopwatch(elapsedMs)}
                    </span>
                    {hasStarted && !isCleared && (
                      <button
                        type="button"
                        onClick={() => setIsPaused((p) => !p)}
                        aria-label={isPaused ? "タイマーを再開" : "タイマーを一時停止"}
                        title={isPaused ? "タイマーを再開" : "タイマーを一時停止"}
                        className={cn(
                          "flex size-6 items-center justify-center rounded-md transition-colors cursor-pointer active:scale-95",
                          isPaused
                            ? "bg-amber-500 text-white"
                            : "bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground",
                        )}
                      >
                        {isPaused ? <Play className="size-3.5 fill-current" /> : <Pause className="size-3.5" />}
                      </button>
                    )}
                  </>
                )}
                {combo >= 2 && (
                  <span
                    key={`rp-pc-combo-${combo}`}
                    className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 text-[10px] font-black flex items-center gap-0.5 animate-pop"
                  >
                    <Flame className="size-2.5" />
                    {combo}
                  </span>
                )}
              </div>

              {/* 右上：モバイル＝ヒント＆設定メニュー、PC＝ズーム操作群（世界パズルと完全統一） */}
              <div
                ref={mobileMenuRef}
                className="pointer-events-auto relative flex items-center gap-1 bg-background/88 backdrop-blur-md border border-border/75 p-0.5 sm:p-1 rounded-xl shadow-sm shrink-0"
              >
                {/* モバイル用操作：高頻度の「ヒント」＋設定メニュー集約 */}
                {activePiece && !isCleared && (
                  <button
                    type="button"
                    onClick={handleTriggerHint}
                    disabled={hintLevel >= 2}
                    className={cn(
                      "lg:hidden h-8 px-2 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all shrink-0",
                      hintLevel === 0
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : hintLevel === 1
                          ? "bg-sky-500 text-white"
                          : "bg-secondary/60 text-muted-foreground opacity-55",
                    )}
                  >
                    <Lightbulb className="size-3.5 shrink-0" />
                    <span>{hintLevel === 0 ? "ヒント" : hintLevel === 1 ? "場所" : "点滅"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((o) => !o)}
                  aria-label="パズル設定メニュー"
                  title="設定・やり直す"
                  className={cn(
                    "lg:hidden size-8 rounded-lg flex items-center justify-center cursor-pointer active:scale-95 transition-colors",
                    mobileMenuOpen || blindMode
                      ? "bg-primary/15 text-primary"
                      : "hover:bg-secondary text-muted-foreground hover:text-foreground",
                  )}
                >
                  <SlidersHorizontal className="size-4" />
                </button>

                {/* モバイル設定ポップオーバー（世界パズルと完全統一デザイン） */}
                {mobileMenuOpen && (
                  <div className="lg:hidden absolute right-0 top-10 z-30 w-48 rounded-2xl bg-card/98 backdrop-blur-md border border-border shadow-xl p-1.5 space-y-0.5 animate-in fade-in zoom-in-95 duration-150">
                      {config.countryIso3 === "JPN" && (
                        <>
                          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-secondary/60">
                            {(
                              [
                                { id: "all", label: "全国47" },
                                { id: "east", label: "東日本" },
                                { id: "west", label: "西日本" },
                              ] as const
                            ).map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  startNewGame(m.id);
                                  setMobileMenuOpen(false);
                                }}
                                className={cn(
                                  "h-7 rounded-lg text-[11px] font-bold cursor-pointer transition-all",
                                  subMode === m.id
                                    ? "bg-primary text-primary-foreground shadow-2xs"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>
                          <div className="my-1 border-t border-border/60" />
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setBlindMode((b) => !b);
                          setMobileMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-secondary text-xs font-bold text-foreground cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          {blindMode ? <EyeOff className="size-4 text-primary" /> : <Eye className="size-4 text-muted-foreground" />}
                          <span>達人モード</span>
                        </span>
                        <span
                          className={cn(
                            "text-[10px] px-1.5 py-0.5 rounded-md font-bold",
                            blindMode ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground",
                          )}
                        >
                          {blindMode ? "ON" : "OFF"}
                        </span>
                      </button>

                      {onToggleTimer && (
                        <button
                          type="button"
                          onClick={() => {
                            onToggleTimer();
                            setMobileMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-secondary text-xs font-bold text-foreground cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <Clock className={cn("size-4", timerEnabled ? "text-sky-500" : "text-muted-foreground")} />
                            <span>タイマー</span>
                          </span>
                          <span className="text-[10px] text-muted-foreground font-bold">
                            {timerEnabled ? "ON" : "OFF"}
                          </span>
                        </button>
                      )}

                      {onToggleSound && (
                        <button
                          type="button"
                          onClick={() => {
                            onToggleSound();
                            setMobileMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-secondary text-xs font-bold text-foreground cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            {soundEnabled ? <Volume2 className="size-4 text-sky-500" /> : <VolumeX className="size-4 text-muted-foreground" />}
                            <span>効果音</span>
                          </span>
                          <span className="text-[10px] text-muted-foreground font-bold">
                            {soundEnabled ? "ON" : "OFF"}
                          </span>
                        </button>
                      )}

                      <div className="my-1 border-t border-border/60" />

                      <Link
                        to="/country/$iso3/regions"
                        params={{ iso3: config.countryIso3.toLowerCase() }}
                        onClick={() => setMobileMenuOpen(false)}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-sky-500/10 text-xs font-bold text-sky-600 dark:text-sky-400 cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <MapIcon className="size-4" />
                          <span>{country?.nameJa ?? ""}地図を見る</span>
                        </span>
                        <span className="text-[11px]">↗</span>
                      </Link>

                      <button
                        type="button"
                        onClick={() => {
                          startNewGame(subMode);
                          setMobileMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-destructive/10 text-xs font-bold text-destructive cursor-pointer"
                      >
                        <RotateCcw className="size-4" />
                        <span>最初からやり直す</span>
                      </button>
                    </div>
                )}

                {/* PC用操作：ズーム（世界パズルと完全統一） */}
                <button
                  type="button"
                  onClick={handleStepZoomOut}
                  disabled={mapZoom <= 1.01}
                  title="地図を縮小"
                  className={cn(
                    "hidden lg:flex size-9 rounded-xl items-center justify-center cursor-pointer active:scale-95 transition-all shrink-0 disabled:opacity-35",
                    mapZoom > 1.01
                      ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500/25"
                      : "bg-secondary/80 hover:bg-secondary text-foreground",
                  )}
                >
                  <ZoomOut className="size-5 stroke-[2.2]" />
                </button>
                <button
                  type="button"
                  onClick={handleStepZoomIn}
                  disabled={mapZoom >= MAX_MAP_ZOOM}
                  title="地図を拡大"
                  className={cn(
                    "hidden lg:flex size-9 rounded-xl items-center justify-center cursor-pointer active:scale-95 transition-all shrink-0 disabled:opacity-45",
                    mapZoom > 1.01
                      ? "bg-sky-500 text-white shadow-xs hover:bg-sky-600"
                      : "bg-secondary/80 hover:bg-secondary text-foreground",
                  )}
                >
                  <ZoomIn className="size-5 stroke-[2.2]" />
                </button>
              </div>
            </div>

            {/* 正解・不正解バー（世界パズルと完全統一：左下端配置＋詳細↗ボタン） */}
            {toast && (
                <div
                  className={cn(
                    "pointer-events-auto absolute bottom-1.5 lg:bottom-2 left-1.5 lg:left-2 z-20 flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 shadow-md backdrop-blur-md max-w-[calc(100%-8.5rem)] lg:max-w-md",
                    toast.type === "ok"
                      ? "border-border bg-background/92 text-foreground"
                      : "border-rose-500/40 bg-rose-500/95 text-white",
                  )}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {toast.type === "ok" && (
                      <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 shrink-0">✓</span>
                    )}
                    <span className="text-xs sm:text-sm font-bold truncate">{toast.text}</span>
                  </div>
                  {toast.type === "ok" && toast.subId && (
                    <button
                      type="button"
                      onClick={() => setDetailSubId(toast.subId!)}
                      className="text-xs font-bold px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 shrink-0 active:scale-95 cursor-pointer touch-manipulation"
                    >
                      詳細↗
                    </button>
                  )}
                </div>
            )}

            {/* モバイル用：地図右下のズームバー（世界パズルと完全統一） */}
            <div className="lg:hidden pointer-events-auto absolute right-1.5 bottom-1.5 z-10 flex items-center gap-1.5 bg-background/92 backdrop-blur-md border border-border/80 p-1 rounded-xl shadow-sm">
              <button
                type="button"
                onClick={handleStepZoomOut}
                disabled={mapZoom <= 1.01}
                aria-label="地図を縮小"
                className={cn(
                  "size-9 rounded-lg disabled:opacity-35 flex items-center justify-center cursor-pointer active:scale-95 transition-all",
                  mapZoom > 1.01
                    ? "bg-sky-500/15 text-sky-600 dark:text-sky-300"
                    : "hover:bg-secondary text-foreground",
                )}
              >
                <ZoomOut className="size-[18px] stroke-[2.2]" />
              </button>
              <button
                type="button"
                onClick={handleStepZoomIn}
                disabled={mapZoom >= MAX_MAP_ZOOM}
                aria-label="地図を拡大"
                className={cn(
                  "size-9 rounded-lg disabled:opacity-45 flex items-center justify-center cursor-pointer active:scale-95 transition-all",
                  mapZoom > 1.01
                    ? "bg-sky-500 text-white shadow-xs"
                    : "hover:bg-secondary text-foreground",
                )}
              >
                <ZoomIn className="size-[18px] stroke-[2.2]" />
              </button>
            </div>

            {/* 一時停止中のオーバーレイ */}
            {isPaused && !isCleared && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/80 backdrop-blur-md p-4">
                <div className="surface-card max-w-xs w-full p-5 text-center space-y-3 shadow-lg">
                  <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                    <Pause className="size-6" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-foreground">一時停止中</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      タイム {formatStopwatch(elapsedMs)} ・ 残り {unplacedPieces.length} ピース
                    </p>
                  </div>
                  <Button onClick={() => setIsPaused(false)} className="w-full font-bold gap-1.5 cursor-pointer">
                    <Play className="size-4 fill-current" />
                    パズルを再開する
                  </Button>
                </div>
              </div>
            )}

            {/* クリア時のオーバーレイ */}
            {isCleared && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4">
                <div className="surface-card max-w-sm w-full p-5 text-center space-y-3 shadow-xl">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                    <Trophy className="size-7" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-foreground">クリアおめでとう！</h2>
                    {isNewBest && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                        <Sparkles className="size-3" />
                        自己ベスト更新！
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-center gap-1">
                    {[1, 2, 3].map((n) => {
                      const stars = mistakes <= 2 ? 3 : mistakes <= 8 ? 2 : 1;
                      return (
                        <Star
                          key={n}
                          className={cn(
                            "size-6",
                            n <= stars ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30",
                          )}
                        />
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-muted/60 p-2">
                      <div className="text-[10px] text-muted-foreground">タイム</div>
                      <div className="font-mono text-base font-extrabold">{formatStopwatch(elapsedMs)}</div>
                    </div>
                    <div className="rounded-xl bg-muted/60 p-2">
                      <div className="text-[10px] text-muted-foreground">ミス</div>
                      <div className="text-base font-extrabold">{mistakes}回</div>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <Button onClick={() => startNewGame(subMode)} className="w-full font-bold cursor-pointer">
                      もう一度挑戦する
                    </Button>
                    <Button asChild variant="outline" className="w-full font-bold">
                      <Link to="/country/$iso3/regions" params={{ iso3: config.countryIso3.toLowerCase() }}>
                        <MapIcon className="size-4 mr-1.5" />
                        {config.subdivisions.length}
                        {config.unitLabel}マップで復習する
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* SVG 白地図本体 */}
            {!topoData ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <span className="size-4 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
                <span>地図を読み込み中...</span>
              </div>
            ) : (
              <svg
                ref={boardSvgRef}
                viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
                preserveAspectRatio="xMidYMid meet"
                className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if (dragging) return;
                  boardPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                  if (boardPointersRef.current.size === 2) {
                    const pts = Array.from(boardPointersRef.current.values());
                    const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
                    boardPinchRef.current = {
                      initialDistance: Math.max(1, dist),
                      initialZoom: mapZoom,
                      initialPan: { ...mapPan },
                      initialCenter: {
                        x: (pts[0]!.x + pts[1]!.x) / 2,
                        y: (pts[0]!.y + pts[1]!.y) / 2,
                      },
                    };
                    boardPanRef.current = null;
                    suppressBoardClickRef.current = true;
                    return;
                  }
                  boardPanRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: mapPan.x,
                    origY: mapPan.y,
                    moved: false,
                  };
                }}
                onPointerMove={(e) => {
                  if (dragging) return;
                  if (boardPointersRef.current.has(e.pointerId)) {
                    boardPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                  }
                  if (boardPointersRef.current.size === 2 && boardPinchRef.current && boardSvgRef.current) {
                    const pts = Array.from(boardPointersRef.current.values());
                    const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
                    const center = {
                      x: (pts[0]!.x + pts[1]!.x) / 2,
                      y: (pts[0]!.y + pts[1]!.y) / 2,
                    };
                    const pinch = boardPinchRef.current;
                    const rawRatio = dist / Math.max(1, pinch.initialDistance);
                    const boostedRatio = Math.pow(rawRatio, 1.3);
                    const nextZoom = Math.max(
                      1,
                      Math.min(MAX_MAP_ZOOM, Math.round(pinch.initialZoom * boostedRatio * 100) / 100),
                    );
                    const rect = boardSvgRef.current.getBoundingClientRect();
                    const scaleX = BOARD_W / Math.max(1, rect.width);
                    const scaleY = BOARD_H / Math.max(1, rect.height);
                    const dx = (center.x - pinch.initialCenter.x) * scaleX;
                    const dy = (center.y - pinch.initialCenter.y) * scaleY;
                    setMapZoom(nextZoom);
                    if (nextZoom <= 1.02) {
                      setMapPan({ x: 0, y: 0 });
                    } else {
                      const focalX = (pinch.initialCenter.x - (rect.left + rect.width / 2)) * scaleX;
                      const focalY = (pinch.initialCenter.y - (rect.top + rect.height / 2)) * scaleY;
                      const ratioZ = nextZoom / pinch.initialZoom;
                      setMapPan({
                        x: pinch.initialPan.x * ratioZ + dx + focalX * (1 - ratioZ),
                        y: pinch.initialPan.y * ratioZ + dy + focalY * (1 - ratioZ),
                      });
                    }
                    suppressBoardClickRef.current = true;
                    return;
                  }
                  const p = boardPanRef.current;
                  if (!p) return;
                  const dx = e.clientX - p.startX;
                  const dy = e.clientY - p.startY;
                  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                    p.moved = true;
                    suppressBoardClickRef.current = true;
                  }
                  if (p.moved && boardSvgRef.current) {
                    const rect = boardSvgRef.current.getBoundingClientRect();
                    const sx = BOARD_W / Math.max(1, rect.width);
                    const sy = BOARD_H / Math.max(1, rect.height);
                    const maxPanX = BOARD_W * 0.48 * mapZoom;
                    const maxPanY = BOARD_H * 0.48 * mapZoom;
                    const nextX = Math.max(-maxPanX, Math.min(maxPanX, p.origX + dx * sx));
                    const nextY = Math.max(-maxPanY, Math.min(maxPanY, p.origY + dy * sy));
                    setMapPan({ x: nextX, y: nextY });
                  }
                }}
                onPointerUp={(e) => {
                  boardPointersRef.current.delete(e.pointerId);
                  if (boardPointersRef.current.size < 2) boardPinchRef.current = null;
                  boardPanRef.current = null;
                  if (suppressBoardClickRef.current) {
                    window.setTimeout(() => {
                      suppressBoardClickRef.current = false;
                    }, 60);
                  }
                }}
                onPointerCancel={(e) => {
                  boardPointersRef.current.delete(e.pointerId);
                  if (boardPointersRef.current.size < 2) boardPinchRef.current = null;
                  boardPanRef.current = null;
                }}
                onPointerLeave={() => {
                  boardPointersRef.current.clear();
                  boardPinchRef.current = null;
                  boardPanRef.current = null;
                }}
              >
                <defs>
                  {insetRenderers.map(({ inset }) => (
                    <clipPath key={`rp-clip-${inset.id}`} id={`rp-inset-clip-${inset.id}`}>
                      <rect x={inset.box.x} y={inset.box.y} width={inset.box.width} height={inset.box.height} rx={12} />
                    </clipPath>
                  ))}
                </defs>

                <g
                  transform={`translate(${BOARD_W / 2 + mapPan.x}, ${BOARD_H / 2 + mapPan.y}) scale(${mapZoom}) translate(${-BOARD_W / 2}, ${-BOARD_H / 2})`}
                >
                  <g>
                    {pieces.filter((p) => !p.insetId).map((p) => renderSocketPath(p, "main"))}
                  </g>

                  {/* 配置完了した地域名ラベル（本土・白フチ文字で視認性を確保） */}
                  <g className="pointer-events-none">
                    {pieces
                      .filter((p) => !p.insetId && placedIds.has(p.sub.id))
                      .map((p) => {
                        const fontSize = 8.5 / Math.pow(mapZoom, 0.45);
                        const strokeWidth = 2.4 / Math.pow(mapZoom, 0.45);
                        return (
                          <text
                            key={`rp-label-${p.sub.id}`}
                            x={p.targetX}
                            y={p.targetY}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#0f172a"
                            fontSize={fontSize}
                            fontWeight="900"
                            stroke="rgba(255, 255, 255, 0.94)"
                            strokeWidth={strokeWidth}
                            strokeLinejoin="round"
                            style={{ paintOrder: "stroke" }}
                          >
                            {p.sub.nameJa}
                          </text>
                        );
                      })}
                  </g>

                  {insetRenderers.map(({ inset }) => (
                    <g key={`rp-inset-${inset.id}`}>
                      <rect
                        x={inset.box.x}
                        y={inset.box.y}
                        width={inset.box.width}
                        height={inset.box.height}
                        rx={12}
                        className="fill-background/70 stroke-border"
                        strokeWidth={1.2 / mapZoom}
                        strokeDasharray="4 3"
                      />
                      <g clipPath={`url(#rp-inset-clip-${inset.id})`}>
                        {pieces.filter((p) => p.insetId === inset.id).map((p) => renderSocketPath(p, inset.id))}
                        {/* 配置完了した地域名ラベル（インセット内） */}
                        {pieces
                          .filter((p) => p.insetId === inset.id && placedIds.has(p.sub.id))
                          .map((p) => {
                            const fontSize = 8.5 / Math.pow(mapZoom, 0.45);
                            const strokeWidth = 2.4 / Math.pow(mapZoom, 0.45);
                            return (
                              <text
                                key={`rp-inset-label-${p.sub.id}`}
                                x={p.targetX}
                                y={p.targetY}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill="#0f172a"
                                fontSize={fontSize}
                                fontWeight="900"
                                stroke="rgba(255, 255, 255, 0.94)"
                                strokeWidth={strokeWidth}
                                strokeLinejoin="round"
                                style={{ paintOrder: "stroke" }}
                              >
                                {p.sub.nameJa}
                              </text>
                            );
                          })}
                      </g>
                    </g>
                  ))}

                  {/* 選択中ピースの透明タップ判定アシスト（東京・大阪・香川など小さい県もタブレットで確実にタップ配置可能） */}
                  {activePiece && !isCleared && !placedIds.has(activePiece.sub.id) && (
                    <circle
                      cx={activePiece.targetX}
                      cy={activePiece.targetY}
                      r={Math.max(14, 22 / Math.sqrt(mapZoom))}
                      fill="transparent"
                      className="cursor-pointer"
                      style={{ pointerEvents: "all" }}
                      onClick={(e) => {
                        if (boardPanRef.current?.moved || suppressBoardClickRef.current) return;
                        handleBoardSocketClick(activePiece, e);
                      }}
                    />
                  )}

                  {/* 正解配置時の達成感バースト演出（波紋・パーティクル・COMBOテキスト） */}
                  <PuzzleBurstSvg bursts={bursts} scale={1 / Math.sqrt(mapZoom)} />
                </g>
              </svg>
            )}
          </div>
        </div>

        {/* 右／下：モバイルは1段特大カルーセル、PCは地図と同高のグリッド一覧（世界パズルと完全統一） */}
        <div className="relative shrink-0 lg:col-span-4 lg:h-[636px] surface-card p-1.5 sm:p-2.5 lg:p-3 flex flex-col gap-1.5 lg:gap-2 overflow-hidden">
          {/* モバイル用：カルーセルタイトル＋一覧表示（上向き矢印）ボタン */}
          <div className="flex lg:hidden items-center justify-between gap-2 px-1 pt-0.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <Target className="size-3.5 text-sky-500 shrink-0" />
              <h2 className="font-display text-xs font-bold text-foreground shrink-0">
                ピース一覧
              </h2>
              <span className="text-[11px] font-bold text-muted-foreground shrink-0 tabular-nums">
                (残り{unplacedPieces.length})
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                to="/country/$iso3/regions"
                params={{ iso3: config.countryIso3.toLowerCase() }}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-sky-500/12 border border-sky-500/35 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 active:scale-95 transition-all shrink-0 touch-manipulation"
              >
                <MapIcon className="size-3 shrink-0" />
                <span>{country?.nameJa ?? ""}地図</span>
              </Link>

              {unplacedPieces.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMobilePiecesSheetOpen(true)}
                  aria-label="ピース一覧を開く"
                  title="ピース一覧を開く"
                  className="size-7 rounded-full bg-secondary/80 border border-border/70 text-foreground hover:bg-secondary flex items-center justify-center cursor-pointer active:scale-95 transition-all shrink-0 touch-manipulation"
                >
                  <ChevronUp className="size-4 stroke-[2.4]" />
                </button>
              )}
            </div>
          </div>

          {/* モバイル用：ヒント発動時のみ表示する1行エリア＆庁所在地バー */}
          {activePiece && !isCleared && hintLevel >= 1 && (
            <div className="lg:hidden rounded-xl border border-amber-500/30 bg-amber-500/12 px-2.5 py-1 text-[11px] text-amber-800 dark:text-amber-300 font-medium flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <span className="shrink-0 font-bold">
                🗺️ {getBlockLabel(config, activePiece.sub.blockId)}地方
              </span>
              <span className="text-amber-900/80 dark:text-amber-200/90 whitespace-nowrap">
                📍 {config.capitalLabel}: {activePiece.sub.capital}
              </span>
            </div>
          )}

          {/* PC・タブレット横用トレイヘッダー */}
          <div className="hidden lg:block space-y-2">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <Target className="size-4 text-sky-500 shrink-0" />
                <h2 className="font-display text-sm font-bold text-foreground shrink-0">ピース一覧</h2>
                <span className="text-[11px] font-bold text-muted-foreground shrink-0">
                  (残り{unplacedPieces.length})
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {activePiece && !isCleared && (
                  <button
                    type="button"
                    onClick={handleTriggerHint}
                    disabled={hintLevel >= 2}
                    className={cn(
                      "h-7.5 px-2.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer border active:scale-95 transition-all shrink-0",
                      hintLevel === 0
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25"
                        : hintLevel === 1
                          ? "border-sky-500/40 bg-sky-500/20 text-sky-600 dark:text-sky-300 hover:bg-sky-500/30"
                          : "opacity-50 border-border bg-secondary text-muted-foreground",
                    )}
                  >
                    <Lightbulb className="size-3.5 shrink-0" />
                    <span>{hintLevel === 0 ? "ヒント" : hintLevel === 1 ? "場所" : "点滅"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setBlindMode((b) => !b)}
                  title="シルエットのみ表示（県名を隠す達人モード）"
                  className={cn(
                    "h-7.5 px-2.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer border active:scale-95 transition-all shrink-0",
                    blindMode
                      ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                      : "bg-secondary/50 text-muted-foreground border-border/60 hover:bg-secondary hover:text-foreground",
                  )}
                >
                  {blindMode ? <EyeOff className="size-3.5 shrink-0" /> : <Eye className="size-3.5 shrink-0" />}
                  <span>{blindMode ? "達人" : "名前あり"}</span>
                </button>
              </div>
            </div>

            {activePiece && hintLevel >= 1 && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300 font-medium flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="shrink-0 font-bold">
                  🗺️ {getBlockLabel(config, activePiece.sub.blockId)}地方
                </span>
                <span className="text-muted-foreground text-[11px]">
                  📍 {config.capitalLabel}: {activePiece.sub.capital}
                </span>
              </div>
            )}
          </div>

          {unplacedPieces.length === 0 ? (
            <div className="py-4 text-center space-y-1 flex-1 flex flex-col items-center justify-center">
              <Check className="size-6 text-emerald-500 mx-auto" />
              <p className="text-xs font-bold text-foreground">すべてのピースを配置しました！</p>
            </div>
          ) : (
            <div
              ref={dockContainerRef}
              className="flex items-center lg:items-stretch lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:content-start gap-2 overflow-x-auto lg:overflow-x-visible lg:flex-1 lg:min-h-0 lg:overflow-y-auto px-1 lg:px-0 py-1 lg:py-0 lg:pr-1 touch-pan-x lg:touch-pan-y [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
            >
              {unplacedPieces.map((piece) => {
                const isSelected = activePiece?.sub.id === piece.sub.id;
                const isWrong = wrongFeedbackId === piece.sub.id;
                const isBeingDragged = dragging?.id === piece.sub.id;
                const fillColor = getBlockColor(config, piece.sub.blockId);

                return (
                  <div
                    key={piece.sub.id}
                    ref={(el) => {
                      if (el) dockItemRefs.current.set(piece.sub.id, el);
                      else dockItemRefs.current.delete(piece.sub.id);
                    }}
                    role="button"
                    tabIndex={0}
                    onPointerDown={(e) => handlePiecePointerDown(e, piece)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(piece.sub.id);
                      }
                    }}
                    className={cn(
                      "group relative flex flex-col items-center justify-between rounded-2xl lg:rounded-xl border transition-all duration-200 cursor-grab active:cursor-grabbing select-none touch-pan-x lg:touch-pan-y lg:w-auto shrink-0",
                      isSelected
                        ? "w-[136px] sm:w-[148px] p-2 lg:p-1.5 -translate-y-0.5 lg:translate-y-0"
                        : "w-[106px] sm:w-[116px] p-1.5 opacity-70 scale-[0.94] lg:opacity-100 lg:scale-100",
                      isBeingDragged && "opacity-35 scale-95",
                      isWrong && "border-destructive bg-destructive/15 animate-bounce",
                      isSelected && !isWrong
                        ? "border-sky-500 bg-sky-500/12 ring-2 ring-sky-400/35 shadow-md lg:shadow-xs"
                        : "border-border/70 bg-secondary/40 hover:bg-secondary/80 hover:border-border",
                    )}
                  >
                    {/* 都道府県のシルエットSVG（選択中のピースが大きく浮き上がる） */}
                    <div
                      className={cn(
                        "w-full flex items-center justify-center transition-all duration-200 pointer-events-none",
                        isSelected ? "h-16 sm:h-17 lg:h-16" : "h-12 sm:h-13 lg:h-16",
                      )}
                    >
                      <svg viewBox="0 0 100 100" className="h-full w-auto max-w-full">
                        <path
                          d={piece.thumbPath}
                          fill={fillColor}
                          stroke="#0f172a"
                          strokeWidth={1.3}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </div>
                    <div className="w-full mt-1 pt-1 border-t border-border/50 text-center pointer-events-none">
                      {!blindMode ? (
                        <span
                          className={cn(
                            "font-bold text-foreground truncate block",
                            isSelected ? "text-xs lg:text-[11px]" : "text-[11px]",
                          )}
                        >
                          {piece.sub.nameJa}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-muted-foreground">
                          {isSelected ? "選択中" : "タップ/ドラッグ"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 下部フッター：自己ベスト＆マップ復習導線 */}
          <div className="hidden lg:flex items-center justify-between gap-2 border-t border-border/60 pt-2 mt-2 text-[11px]">
            {bestRecord ? (
              <span className="text-muted-foreground font-semibold tabular-nums">
                ベスト {formatStopwatch(bestRecord.bestTimeSec * 1000)}（★{bestRecord.bestStars}）
              </span>
            ) : (
              <span className="text-muted-foreground">ドラッグまたはタップで配置</span>
            )}
            <Link
              to="/country/$iso3/regions"
              params={{ iso3: config.countryIso3.toLowerCase() }}
              className="font-bold text-sky-600 dark:text-sky-400 hover:underline shrink-0"
            >
              地図で予習 ➜
            </Link>
          </div>
        </div>
      </div>

      {/* ドラッグ中にポインターに追従するフローティング・シルエットピース（世界パズルと完全統一） */}
      {dragging && draggingPieceData && (
        <div
          className="fixed pointer-events-none z-50 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
          style={{
            left: dragging.clientX,
            top: dragging.clientY + (dragging.isTouch ? getTouchDragOffsetY(dragging.clientY) : 0),
          }}
        >
          <div className="relative size-20 flex items-center justify-center">
            <svg viewBox="0 0 100 100" className="size-full drop-shadow-xl">
              <path
                d={draggingPieceData.thumbPath}
                fill={getBlockColor(config, draggingPieceData.sub.blockId)}
                stroke={dragging.isNearTarget ? "#10b981" : "#ffffff"}
                strokeWidth={2.2}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {/* 照準マーク */}
            <div
              className={cn(
                "absolute size-6 rounded-full border-2 flex items-center justify-center transition-all",
                dragging.isNearTarget
                  ? "border-emerald-300 bg-emerald-400/35 scale-125"
                  : "border-white/80 bg-slate-950/40",
              )}
            >
              <div className="size-1.5 rounded-full bg-white" />
            </div>
          </div>

          {!blindMode && (
            <div className="mt-1 px-2.5 py-0.5 rounded-full bg-slate-950/92 border border-white/25 text-white text-xs font-bold shadow-lg">
              {draggingPieceData.sub.nameJa}
            </div>
          )}

          {dragging.isTouch && (
            <div className="w-0.5 h-8 bg-gradient-to-b from-sky-400/80 to-transparent mt-0.5" />
          )}
        </div>
      )}

      {/* モバイル・タブレット縦向け：未配置ピース一覧ボトムシート（上矢印ボタンで展開） */}
      <Drawer open={mobilePiecesSheetOpen} onOpenChange={setMobilePiecesSheetOpen}>
          <DrawerContent className="max-h-[84dvh]">
            <div className="flex flex-col max-h-[78dvh]">
              <div className="flex items-center justify-between border-b border-border/60 px-4 py-2.5">
                <div className="flex items-center gap-1.5 text-sm font-extrabold text-foreground">
                  <Target className="size-4 text-sky-500" />
                  <span>未配置ピース一覧（残り{unplacedPieces.length}）</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobilePiecesSheetOpen(false)}
                  aria-label="閉じる"
                  className="rounded-full p-1 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </div>

              {!blindMode && (
                <div className="px-4 py-2 border-b border-border/40">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <input
                      type="text"
                      value={pieceSearchQuery}
                      onChange={(e) => setPieceSearchQuery(e.target.value)}
                      placeholder={`${config.unitLabel}名で検索...`}
                      className="h-9 w-full rounded-full border border-border bg-muted/40 pl-9 pr-8 text-base sm:text-xs focus:border-sky-500 focus:bg-background focus:outline-none"
                    />
                    {pieceSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setPieceSearchQuery("")}
                        aria-label="クリア"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-3">
                <div className="grid grid-cols-3 gap-2">
                  {unplacedPieces
                    .filter((p) => {
                      const q = pieceSearchQuery.trim().toLowerCase();
                      if (!q || blindMode) return true;
                      return (
                        p.sub.nameJa.toLowerCase().includes(q) ||
                        p.sub.nameEn.toLowerCase().includes(q) ||
                        (p.sub.kana ?? "").includes(q)
                      );
                    })
                    .map((piece) => {
                      const isSelected = activePiece?.sub.id === piece.sub.id;
                      return (
                        <button
                          key={piece.sub.id}
                          type="button"
                          onClick={() => {
                            setSelectedId(piece.sub.id);
                            setHintLevel(0);
                            setMobilePiecesSheetOpen(false);
                          }}
                          className={cn(
                            "flex flex-col items-center justify-between rounded-xl border p-2 transition-colors cursor-pointer touch-manipulation",
                            isSelected
                              ? "border-sky-500 bg-sky-500/12 ring-2 ring-sky-500/20"
                              : "border-border/70 bg-card active:bg-secondary",
                          )}
                        >
                          <div className="size-16 flex items-center justify-center">
                            <svg viewBox="0 0 100 100" className="size-full">
                              <path
                                d={piece.thumbPath}
                                fill={getBlockColor(config, piece.sub.blockId)}
                                stroke="#0f172a"
                                strokeWidth={1.3}
                                vectorEffect="non-scaling-stroke"
                              />
                            </svg>
                          </div>
                          <span className="mt-1 w-full border-t border-border/50 pt-1 text-center text-[11px] font-bold text-foreground truncate">
                            {blindMode ? (isSelected ? "選択中" : "選ぶ") : piece.sub.nameJa}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>
          </DrawerContent>
        </Drawer>

      {/* 詳細パネル：モバイルは下から Drawer、PC・タブレットは右から Sheet でその場表示 */}
      {(() => {
        const detailSub = detailSubId ? config.subdivisions.find((s) => s.id === detailSubId) : undefined;
        const handleSelectNeighbor = (neighborName: string) => {
          const found = config.subdivisions.find((s) => s.nameJa === neighborName);
          if (found) setDetailSubId(found.id);
        };

        if (isMobile) {
          return (
            <Drawer open={!!detailSub} onOpenChange={(open) => !open && setDetailSubId(null)}>
              <DrawerContent className="max-h-[88dvh]">
                {detailSub && (
                  <div className="overflow-y-auto max-h-[82dvh]">
                    <RegionDetailPanel
                      key={detailSub.id}
                      config={config}
                      subdivision={detailSub}
                      inSheet
                      onClose={() => setDetailSubId(null)}
                      onSelectNeighbor={handleSelectNeighbor}
                    />
                  </div>
                )}
              </DrawerContent>
            </Drawer>
          );
        }

        return (
          <Sheet open={!!detailSub} onOpenChange={(open) => !open && setDetailSubId(null)}>
            <SheetContent side="right" className="p-0 w-full sm:max-w-md flex flex-col [&>button]:hidden">
              <SheetTitle className="sr-only">
                {detailSub ? `${detailSub.nameJa}の詳細` : "地域の詳細"}
              </SheetTitle>
              {detailSub && (
                <RegionDetailPanel
                  key={detailSub.id}
                  config={config}
                  subdivision={detailSub}
                  onClose={() => setDetailSubId(null)}
                  onSelectNeighbor={handleSelectNeighbor}
                />
              )}
            </SheetContent>
          </Sheet>
        );
      })()}
    </>
  );
}
