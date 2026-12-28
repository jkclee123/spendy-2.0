import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { NavigationLink } from "@/components/ui/NavigationLink";

export function Header({ transactionsHref = "/transactions" }: { transactionsHref?: string }) {
  const { offlineUserId } = useAuth();
  const { t } = useTranslation("common");
  return (
    <header className="bg-gray-100 dark:bg-gray-950 lg:pl-20">
      <div className="mx-auto flex h-[3.2rem] max-w-4xl items-center justify-center px-4">
        <NavigationLink href={transactionsHref} className="flex items-center gap-2">
          <h1 className="text-3xl font-[1000] font-dancing-script text-black dark:text-white">
            Spendy
          </h1>
        </NavigationLink>
      </div>
      {offlineUserId && (
        <div role="status" className="px-4 text-center text-sm text-gray-600 dark:text-gray-300">
          {t("offline.status")}
        </div>
      )}
    </header>
  );
}
