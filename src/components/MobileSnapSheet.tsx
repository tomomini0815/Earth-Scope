import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type SheetSnap = "peek" | "half" | "full" | "max";

const SNAP_ORDER: readonly SheetSnap[] = ["peek", "half", "full", "max"];
// Apple iOS シートと同等の心地よい減速カーブ
const SPRING_TRANSITION = "transform 380ms cubic-bezier(0.32, 0.72, 0, 1)";

interface MobileSnapSheetProps {
  snap: SheetSnap;
  onSnapChange: (next: SheetSnap) => void;
  /** ハンドルバー内に表示するヘッダー内容（国名・都道府県名・閉じるボタンなど） */
  header: React.ReactNode;
  /** シート本体（スクロール領域内） */
  children: React.ReactNode;
  /** half 状態で下にスクロールした時に自動で full へ広げる閾値(px) */
  autoExpandScrollTop?: number;
  /** ヘッダーの横パディング等を追加調整したい場合 */
  headerClassName?: string;
}

export function MobileSnapSheet({
  snap,
  onSnapChange,
  header,
  children,
  autoExpandScrollTop = 90,
  headerClassName,
}: MobileSnapSheetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);

  const [containerHeight, setContainerHeight] = useState<number>(() =>
    typeof window !== "undefined" ? Math.max(360, window.innerHeight - 56) : 680,
  );
  const [headerHeight, setHeaderHeight] = useState<number>(68);

  const isDraggingRef = useRef(false);
  const hasMountedRef = useRef(false);
  const dragRef = useRef<{
    startY: number;
    startOffset: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    currentOffset: number;
  } | null>(null);

  // クリップ領域とハンドルバーの実高さを監視（端末回転・2行折り返しにも自動追従）
  useEffect(() => {
    const containerEl = containerRef.current;
    const headerEl = headerRef.current;
    if (typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === containerEl) {
          const h = Math.round(entry.contentRect.height);
          if (h > 200) setContainerHeight(h);
        } else if (entry.target === headerEl) {
          const h = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
          if (h >= 48) setHeaderHeight(h);
        }
      }
    });

    if (containerEl) ro.observe(containerEl);
    if (headerEl) ro.observe(headerEl);
    return () => ro.disconnect();
  }, []);

  // 各スナップ段階の高さと translateY オフセットを計算
  const metrics = useMemo(() => {
    const topGap = 12;
    const maxH = Math.max(320, containerHeight - topGap);
    const peekH = Math.min(maxH, Math.max(62, headerHeight));
    const viewportH = typeof window !== "undefined" ? window.innerHeight : containerHeight + 56;
    const halfH = Math.min(maxH - 40, Math.max(peekH + 80, Math.round(viewportH * 0.47)));
    const fullH = Math.min(maxH - 24, Math.max(halfH + 60, Math.round(viewportH * 0.68)));

    const offsets: Record<SheetSnap, number> = {
      max: 0,
      full: Math.max(0, maxH - fullH),
      half: Math.max(0, maxH - halfH),
      peek: Math.max(0, maxH - peekH),
    };

    return { maxH, offsets };
  }, [containerHeight, headerHeight]);

  const targetOffset = metrics.offsets[snap];

  // snap / metrics 変化時に transform をスムーズに反映（ドラッグ中は干渉しない）
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el || isDraggingRef.current) return;

    if (!hasMountedRef.current) {
      el.style.transition = "none";
      el.style.transform = `translate3d(0, ${targetOffset}px, 0)`;
      hasMountedRef.current = true;
      return;
    }

    el.style.transition = SPRING_TRANSITION;
    el.style.transform = `translate3d(0, ${targetOffset}px, 0)`;
  }, [targetOffset]);

  const getVisualOffsetY = useCallback((): number => {
    const el = sheetRef.current;
    if (!el) return targetOffset;
    const computed = window.getComputedStyle(el).transform;
    if (!computed || computed === "none") return targetOffset;
    try {
      const matrix = new DOMMatrixReadOnly(computed);
      return Number.isFinite(matrix.m42) ? matrix.m42 : targetOffset;
    } catch {
      return targetOffset;
    }
  }, [targetOffset]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = sheetRef.current;
    if (!el) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    // アニメーション途中で掴んでも現在の視覚位置からシームレスに追従
    const currentY = getVisualOffsetY();
    el.style.transition = "none";
    el.style.transform = `translate3d(0, ${currentY}px, 0)`;

    isDraggingRef.current = true;
    dragRef.current = {
      startY: e.clientY,
      startOffset: currentY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocity: 0,
      currentOffset: currentY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragRef.current;
    const el = sheetRef.current;
    if (!ds || !el) return;

    const now = performance.now();
    const dt = Math.max(1, now - ds.lastTime);
    const instVelocity = (e.clientY - ds.lastY) / dt; // px/ms
    // 指数移動平均で指ブレを抑えつつフリック速度を正確に捉える
    ds.velocity = ds.velocity * 0.45 + instVelocity * 0.55;
    ds.lastY = e.clientY;
    ds.lastTime = now;

    const rawOffset = ds.startOffset + (e.clientY - ds.startY);
    const peekOffset = metrics.offsets.peek;

    // 上端・下端を超えた時は心地よいラバーバンド抵抗を掛ける
    let dampedOffset = rawOffset;
    if (rawOffset < 0) {
      dampedOffset = rawOffset * 0.18;
    } else if (rawOffset > peekOffset) {
      dampedOffset = peekOffset + (rawOffset - peekOffset) * 0.22;
    }

    ds.currentOffset = dampedOffset;
    // React再レンダリング無しでGPU合成レイヤーを直接移動（60/120fps）
    el.style.transform = `translate3d(0, ${dampedOffset}px, 0)`;
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragRef.current;
    const el = sheetRef.current;
    dragRef.current = null;
    isDraggingRef.current = false;
    if (!ds || !el) return;

    const dy = e.clientY - ds.startY;
    let nextSnap: SheetSnap = snap;

    if (Math.abs(dy) < 8) {
      // タップ扱い：peek → half → full → max → peek 循環
      nextSnap = snap === "peek" ? "half" : snap === "half" ? "full" : snap === "full" ? "max" : "peek";
    } else {
      // 慣性を加味した予測位置から最も近いスナップ段階を決定
      const projected = ds.currentOffset + ds.velocity * 170;
      let bestSnap: SheetSnap = snap;
      let bestDist = Number.POSITIVE_INFINITY;
      for (const candidate of SNAP_ORDER) {
        const dist = Math.abs(metrics.offsets[candidate] - projected);
        if (dist < bestDist) {
          bestDist = dist;
          bestSnap = candidate;
        }
      }

      // 意図的な短いスワイプ／フリック時は最低1段階は動かす
      if (bestSnap === snap) {
        const curIdx = SNAP_ORDER.indexOf(snap);
        if (dy < -32 || ds.velocity < -0.3) {
          bestSnap = SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, curIdx + 1)] ?? snap;
        } else if (dy > 32 || ds.velocity > 0.3) {
          bestSnap = SNAP_ORDER[Math.max(0, curIdx - 1)] ?? snap;
        }
      }
      nextSnap = bestSnap;
    }

    // 同じスナップに戻る場合も含め、現在位置から目標位置へ滑らかにスナップ
    const nextOffset = metrics.offsets[nextSnap];
    el.style.transition = SPRING_TRANSITION;
    el.style.transform = `translate3d(0, ${nextOffset}px, 0)`;

    if (nextSnap !== snap) {
      onSnapChange(nextSnap);
    }
  };

  return (
    <div
      ref={containerRef}
      className="pointer-events-none fixed inset-x-0 z-30 flex flex-col justify-end overflow-hidden"
      style={{
        top: "env(safe-area-inset-top, 0px)",
        bottom: "calc(3.5rem + env(safe-area-inset-bottom, 0px))",
      }}
    >
      <div
        ref={sheetRef}
        className="pointer-events-auto flex w-full flex-col rounded-t-2xl border-t border-border/80 bg-background/98 shadow-[0_-8px_30px_rgba(0,0,0,0.14)] backdrop-blur-xl will-change-transform"
        style={{
          height: `${metrics.maxH}px`,
        }}
      >
        {/* ドラッグハンドルバー（上下スワイプ／フリックまたはタップで4段階スナップ） */}
        <div
          ref={headerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className={cn(
            "flex shrink-0 flex-col items-center justify-center px-3.5 pt-2 pb-1.5 cursor-grab active:cursor-grabbing touch-none select-none border-b border-border/40",
            headerClassName,
          )}
        >
          <div className="h-1 w-10 rounded-full bg-muted-foreground/35 mb-1.5" />
          {header}
        </div>

        {/* シート本体（常にマウント維持して展開時のカクつきを防止し、peek時のみ非インタラクティブに） */}
        <div
          onScroll={(e) => {
            if (snap === "half" && e.currentTarget.scrollTop > autoExpandScrollTop) {
              onSnapChange("full");
            }
          }}
          className={cn(
            "flex-1 min-h-0 overflow-y-auto overscroll-contain transition-opacity duration-200",
            snap === "peek" ? "opacity-0 pointer-events-none" : "opacity-100",
          )}
          style={{
            paddingBottom: snap === "peek" ? 0 : `${targetOffset}px`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
