import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Download } from "lucide-react";
import { TRANSACTION_ENDPOINT } from "@/lib/api";
import { ApiTokenDisplay } from "@/components/settings/ApiTokenDisplay";
import { SetupIllustration, type SetupStepId } from "@/components/settings/SetupIllustration";
import { ShortcutCopyField } from "@/components/settings/ShortcutCopyField";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";

type Guide = "shortcut" | "wallet";

const walletSteps = ["wallet", "transactions", "card", "notifications"] as const;

function OctopusIcon() {
  return <img src="/icons/octopus.svg" alt="" width={24} height={24} className="size-6 shrink-0" />;
}

function DownloadLink({
  shortcut,
  children,
}: {
  shortcut: "api" | "octopus";
  children: ReactNode;
}) {
  const name = shortcut === "api" ? "Spendy API" : "Spendy Octopus";

  return (
    <a
      href={`/shortcuts/spendy-${shortcut}.shortcut`}
      download={`${name}.shortcut`}
      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-gray-400 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:border-black hover:text-black dark:border-gray-500 dark:bg-gray-800 dark:text-gray-300 dark:hover:border-gray-400 dark:hover:text-white"
    >
      {shortcut === "api" ? <Download className="size-4" aria-hidden="true" /> : <OctopusIcon />}
      {children}
    </a>
  );
}

interface SetupStepProps {
  step: SetupStepId;
  children?: ReactNode;
}

function SetupStep({ step, children }: SetupStepProps) {
  const { t } = useTranslation("settings");

  return (
    <li className="space-y-3 marker:font-semibold marker:text-gray-900 dark:marker:text-gray-200">
      <h3 className="font-semibold text-gray-900 dark:text-gray-200">
        {t(`iosShortcut.steps.${step}.title`)}
      </h3>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {t(`iosShortcut.steps.${step}.description`)}
      </p>
      {children}
      <SetupIllustration step={step} />
    </li>
  );
}

export function IosShortcutDownload({ userId }: { userId: string }) {
  const { t } = useTranslation("settings");
  const [guide, setGuide] = useState<Guide | null>(null);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  function openGuide(event: MouseEvent<HTMLButtonElement>, nextGuide: Guide) {
    trigger.current = event.currentTarget;
    setGuide(nextGuide);
  }

  const endpoint =
    guide === "shortcut" ? new URL(TRANSACTION_ENDPOINT, window.location.origin).href : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("iosShortcut.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={(event) => openGuide(event, "shortcut")}
        >
          <OctopusIcon />
          {t("iosShortcut.shortcutSetup")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={(event) => openGuide(event, "wallet")}
        >
          <Bell className="size-4" aria-hidden="true" />
          {t("iosShortcut.walletSetup")}
        </Button>
      </CardContent>

      {guide && (
        <Modal
          isOpen
          stickyHeader
          onClose={() => {
            if (isRegenerating) return;
            setGuide(null);
            trigger.current?.focus();
          }}
          title={t(guide === "shortcut" ? "iosShortcut.shortcutSetup" : "iosShortcut.walletSetup")}
          size="lg"
        >
          <ol className="list-decimal space-y-6 pl-6">
            {guide === "shortcut" ? (
              <>
                <SetupStep step="install">
                  <DownloadLink shortcut="api">{t("iosShortcut.apiDownload")}</DownloadLink>
                </SetupStep>
                <SetupStep step="token">
                  <ApiTokenDisplay
                    userId={userId}
                    isRegenerating={isRegenerating}
                    onRegeneratingChange={setIsRegenerating}
                  />
                </SetupStep>
                <SetupStep step="endpoint">
                  <ShortcutCopyField
                    value={endpoint}
                    displayValue={endpoint ?? ""}
                    copyLabel={t("iosShortcut.copyEndpoint")}
                    successMessage={t("iosShortcut.endpointCopied")}
                    errorMessage={t("iosShortcut.endpointCopyError")}
                  />
                </SetupStep>
                <SetupStep step="octopus">
                  <DownloadLink shortcut="octopus">{t("iosShortcut.octopusDownload")}</DownloadLink>
                </SetupStep>
                <SetupStep step="automation" />
              </>
            ) : (
              walletSteps.map((step) => <SetupStep key={step} step={step} />)
            )}
          </ol>
        </Modal>
      )}
    </Card>
  );
}
