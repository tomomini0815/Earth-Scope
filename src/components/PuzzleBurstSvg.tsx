/**
 * ピース正解配置時に地図SVG上で再生する達成感バースト演出（世界・日本パズル共通）
 * - 二重リップル波紋
 * - 放射状に弾けるカラフルなパーティクル（8粒）
 * - ふわっと浮かび上がる「Nice! / COMBO!」フローティングテキスト
 */

export type PlacementBurst = {
  id: number;
  x: number;
  y: number;
  combo: number;
  label: string;
  insetId?: string | undefined;
};

const PARTICLE_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
const PARTICLE_COLORS = [
  "#38bdf8", // sky
  "#fbbf24", // amber
  "#34d399", // emerald
  "#f472b6", // pink
  "#a78bfa", // violet
  "#fb923c", // orange
  "#22d3ee", // cyan
  "#facc15", // yellow
];

export function PuzzleBurstSvg({
  bursts,
  scale = 1,
}: {
  bursts: PlacementBurst[];
  /** ズーム倍率に応じて一定の見やすさを保つためのスケール係数（通常 1 / Math.sqrt(mapZoom)） */
  scale?: number;
}) {
  if (bursts.length === 0) return null;

  return (
    <g className="pointer-events-none">
      {bursts.map((b) => {
        const isHighCombo = b.combo >= 3;
        const primaryColor = isHighCombo ? "#f59e0b" : "#0ea5e9";
        const secondaryColor = isHighCombo ? "#fbbf24" : "#34d399";
        const badgeText =
          b.combo >= 5
            ? `★ ${b.combo} COMBO!`
            : b.combo >= 2
              ? `${b.combo} COMBO!`
              : "Nice!";

        return (
          <g key={b.id} transform={`translate(${b.x}, ${b.y}) scale(${scale})`}>
            {/* 広がる二重波紋リング */}
            <circle
              r={10}
              fill="none"
              stroke={primaryColor}
              strokeWidth={2.6}
              className="puzzle-burst-ring"
            />
            <circle
              r={8}
              fill="none"
              stroke={secondaryColor}
              strokeWidth={1.8}
              className="puzzle-burst-ring-delayed"
            />

            {/* 放射状に弾ける星・紙吹雪パーティクル */}
            {PARTICLE_ANGLES.map((deg, idx) => {
              const rad = (deg * Math.PI) / 180;
              const dist = isHighCombo ? 38 : 30;
              const tx = Math.cos(rad) * dist;
              const ty = Math.sin(rad) * dist;
              const color = PARTICLE_COLORS[idx % PARTICLE_COLORS.length]!;
              return (
                <circle
                  key={deg}
                  r={idx % 2 === 0 ? 3.2 : 2.3}
                  fill={color}
                  className="puzzle-burst-particle"
                  style={
                    {
                      "--tx": `${tx.toFixed(1)}px`,
                      "--ty": `${ty.toFixed(1)}px`,
                    } as React.CSSProperties
                  }
                />
              );
            })}

            {/* ふわっと浮かび上がる達成感バッジテキスト */}
            <g className="puzzle-burst-float">
              <text
                y={-14}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={isHighCombo ? 12 : 10.5}
                fontWeight="900"
                fill={isHighCombo ? "#d97706" : "#0284c7"}
                stroke="rgba(255, 255, 255, 0.96)"
                strokeWidth={3.6}
                strokeLinejoin="round"
                style={{ paintOrder: "stroke" }}
              >
                {badgeText}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}
