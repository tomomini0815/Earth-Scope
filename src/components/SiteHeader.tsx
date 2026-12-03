import { Link, useMatches } from "@tanstack/react-router";
import { HeaderQuickSearch } from "@/components/HeaderQuickSearch";
import { cn } from "@/lib/utils";

const nav = [
  { to: "/", label: "地図" },
  { to: "/puzzle", label: "パズル" },
  { to: "/quiz", label: "クイズ" },
  { to: "/compare", label: "比較" },
  { to: "/mypage", label: "マイページ" },
] as const;

export function SiteHeader({ hiddenOnMobile }: { hiddenOnMobile?: boolean }) {
  const matches = useMatches();
  const routeIds = matches.map((m) => m.routeId);
  const isNavActive = (to: (typeof nav)[number]["to"]) => {
    if (to === "/") {
      return routeIds.some((id) => id === "/" || id.startsWith("/country/"));
    }
    return routeIds.some((id) => id === to || id.startsWith(`${to}/`));
  };
  return (
    <header
      className={
        hiddenOnMobile
          ? "hidden sm:block sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-md"
          : "sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-md"
      }
    >
      <div className="mx-auto flex max-w-[1600px] w-full items-center justify-between gap-4 px-4 py-2.5 sm:px-6 sm:py-3 lg:px-8">
        {/* ロゴ — モバイルでは小さく、デスクトップで通常サイズ */}
        <Link to="/" className="flex items-center gap-2 sm:gap-3 font-display group min-w-0">
          <div className="relative flex size-8 sm:size-9 shrink-0 items-center justify-center transition-transform group-hover:scale-105">
            <img
              src={`${import.meta.env.BASE_URL}logo.svg`}
              alt="EarthScope"
              className="size-full drop-shadow-md"
            />
          </div>
          <div className="flex flex-col justify-center leading-none min-w-0">
            <span className="text-lg sm:text-xl font-bold tracking-tight text-foreground leading-none">
              <span className="font-black text-xl sm:text-2xl text-sky-500 dark:text-sky-400">E</span>
              arth
              <span className="font-black text-xl sm:text-2xl text-teal-500 dark:text-teal-400">S</span>
              cope
            </span>
            {/* サブタイトルはスマートフォンでは非表示 */}
            <span className="hidden sm:block text-[11px] font-bold text-muted-foreground tracking-wide -mt-0.5">
              地球まるごと大探検
            </span>
          </div>
        </Link>

        {/* 右側エリア：検索アイコン（地図ボタンの左）＋ 区切り線 ＋ デスクトップ用ナビゲーション */}
        <div className="flex items-center gap-2 shrink-0">
          <HeaderQuickSearch />

          <span aria-hidden="true" className="hidden sm:block h-4 w-px bg-border/80" />

          {/* デスクトップ専用ナビゲーション — モバイルは MobileBottomNav を使用 */}
          <nav className="hidden sm:flex items-center gap-1 text-sm shrink-0">
            {nav.map((item) => {
              const isActive = isNavActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "rounded-full px-3 py-1.5 transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-muted-foreground hover:bg-secondary hover:text-secondary-foreground",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
    </header>
  );
}
