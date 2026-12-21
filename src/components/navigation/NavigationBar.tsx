import { memo, type Ref } from "react";
import { preloadCharts } from "@/lib/loadCharts";
import { useLocation } from "react-router-dom";
import { Wallet, PieChart, PlusCircle, LayoutGrid, Settings, type LucideIcon } from "lucide-react";
import { NavigationLink } from "@/components/ui/NavigationLink";
import { useTranslation } from "react-i18next";
import { tabOrder, tabPaths, type Tab, type TabPath } from "./tabPaths";
import { getTransactionCreateUrl, getTransactionsUrl } from "@/lib/transactionNavigation";

interface NavItem {
  href: TabPath;
  key: Tab;
  icon: LucideIcon;
  exact?: boolean;
}

const navItems: NavItem[] = [
  { href: tabPaths.transactions, key: "transactions", icon: Wallet },
  { href: tabPaths.charts, key: "charts", icon: PieChart },
  { href: tabPaths.create, key: "create", icon: PlusCircle },
  { href: tabPaths.categories, key: "categories", icon: LayoutGrid },
  { href: tabPaths.settings, key: "settings", icon: Settings, exact: true },
];

interface NavLinkProps {
  item: NavItem;
  href: string;
  isActive: boolean;
  label: string;
  showLabel?: boolean;
  isDesktop?: boolean;
}

function NavLink({
  item,
  href,
  isActive,
  label,
  showLabel = true,
  isDesktop = false,
}: NavLinkProps) {
  const Icon = item.icon;
  const preload = item.key === "charts" && !isActive ? preloadCharts : undefined;

  return (
    <NavigationLink
      href={href}
      onPointerEnter={preload}
      onPointerDown={preload}
      onFocus={preload}
      className={`
        flex min-w-[44px] items-center
        rounded-2xl justify-start
        ${
          isDesktop
            ? "flex-row w-[calc(100%-8px)] transition-all duration-200 pl-[24px] gap-0 group-hover:gap-3 py-2"
            : "relative flex-col gap-1 pt-2 pb-2 motion-safe:transition-colors"
        }
        ${
          isActive
            ? `text-accent-500 dark:text-accent-400 ${isDesktop ? "bg-gray-300 dark:bg-gray-800" : ""}`
            : `text-gray-800 dark:text-gray-100 hover:text-black dark:hover:text-white ${isDesktop ? "hover:bg-gray-300 dark:hover:bg-gray-800" : ""}`
        }
      `}
      aria-current={isActive ? "page" : undefined}
    >
      <Icon className="h-7 w-7 shrink-0" strokeWidth={isActive ? 1.5 : 1} />
      {showLabel && (
        <span
          className={`
            whitespace-nowrap
            ${
              isDesktop
                ? "text-md ml-1 font-medium max-w-0 overflow-hidden opacity-0 group-hover:max-w-[120px] group-hover:opacity-100 transition-all duration-200"
                : "text-[10px] leading-tight font-medium mt-0.5"
            }
          `}
        >
          {label}
        </span>
      )}
    </NavigationLink>
  );
}

interface NavigationBarProps {
  isLanguageReady?: boolean;
  mobileTransactionsSearch?: string;
  indicatorRef?: Ref<HTMLDivElement>;
}

export const NavigationBar = memo(function NavigationBar({
  isLanguageReady = true,
  mobileTransactionsSearch = "",
  indicatorRef,
}: NavigationBarProps) {
  const { pathname, search } = useLocation();
  const { t } = useTranslation("nav");

  const getIsActive = (item: NavItem) => {
    if (item.exact) return pathname === item.href;
    if (item.href === "/transactions") {
      return pathname === "/transactions" || pathname.startsWith("/transactions/update");
    }
    return pathname.startsWith(item.href);
  };

  const getHref = (item: NavItem) =>
    item.key === "create" ? getTransactionCreateUrl(pathname, search) : item.href;

  const getMobileHref = (item: NavItem) => {
    if (item.key === "transactions") return getTransactionsUrl(mobileTransactionsSearch);
    if (item.key === "create" && !pathname.startsWith("/transactions")) {
      return getTransactionCreateUrl(tabPaths.transactions, mobileTransactionsSearch);
    }
    return getHref(item);
  };

  const activeIndex = tabOrder.findIndex((path) =>
    navItems.some((item) => item.href === path && getIsActive(item))
  );

  return (
    <>
      {/* Mobile Bottom Navigation */}
      {isLanguageReady && (
        <nav
          data-page-swipe-nav
          className="fixed bottom-0 left-0 right-0 z-50 bg-gray-200/80 backdrop-blur-md dark:bg-gray-900/80 lg:hidden pb-safe"
        >
          <div className="relative grid h-[5rem] grid-cols-5 items-start pt-1">
            {activeIndex !== -1 && (
              <div
                aria-hidden="true"
                ref={indicatorRef}
                className="pointer-events-none absolute left-0 top-1 flex w-1/5 justify-center motion-safe:transition-transform motion-safe:duration-[220ms] motion-safe:ease-out"
                style={{ transform: `translateX(var(--swipe-highlight, ${activeIndex * 100}%))` }}
              >
                <div className="h-[3.625rem] w-[calc(100%-0.25rem)] max-w-[5.5rem] rounded-2xl bg-gray-300 dark:bg-gray-800" />
              </div>
            )}
            {navItems.map((item) => (
              <NavLink
                key={item.href}
                item={item}
                href={getMobileHref(item)}
                isActive={getIsActive(item)}
                label={t(item.key)}
              />
            ))}
          </div>
        </nav>
      )}

      {/* Desktop Side Navigation */}
      <nav className="fixed left-0 top-0 z-20 hidden h-screen w-[5.2rem] hover:w-[200px] flex-col border-gray-200 dark:border-gray-800 bg-gray-100 dark:bg-gray-950 lg:flex group transition-all duration-300 overflow-hidden">
        <div className="flex flex-1 flex-col items-start justify-center gap-8 py-4 pl-[4px]">
          {navItems.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              href={getHref(item)}
              isActive={getIsActive(item)}
              label={t(item.key)}
              showLabel={true}
              isDesktop={true}
            />
          ))}
        </div>
      </nav>
    </>
  );
});
