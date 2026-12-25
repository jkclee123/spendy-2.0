import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";

// All illustrations share a 390-point canvas. Reserve their space before lazy loading.
const heights = {
  install: 305,
  token: 230,
  endpoint: 230,
  octopus: 200,
  automation: 323,
  wallet: 150,
  transactions: 225,
  card: 237,
  notifications: 180,
};

export type SetupStepId = keyof typeof heights;

export function SetupIllustration({ step }: { step: SetupStepId }) {
  const { t, i18n } = useTranslation("settings");
  const [expanded, setExpanded] = useState(false);
  const locale = i18n.resolvedLanguage === "zh-HK" ? "zh-HK" : "en";
  const title = t(`iosShortcut.steps.${step}.title`);
  const image = (
    <img
      src={`/setup/${locale}/${step}.webp`}
      width={390}
      height={heights[step]}
      alt={title}
      loading="lazy"
      className="w-full rounded-xl"
    />
  );

  return (
    <>
      <button
        type="button"
        aria-label={t("iosShortcut.enlarge", { title })}
        aria-haspopup="dialog"
        className="block w-full cursor-zoom-in rounded-xl"
        onClick={() => setExpanded(true)}
      >
        {image}
      </button>
      {expanded && (
        <dialog
          ref={(viewer) => viewer?.showModal()}
          aria-label={title}
          className="m-auto w-full max-w-3xl bg-transparent p-0 backdrop:bg-black/90"
          onKeyDown={(event) => event.stopPropagation()}
          onClose={() => setExpanded(false)}
          onClick={(event) => event.currentTarget.close()}
        >
          <button
            type="button"
            className="block w-full cursor-zoom-out"
            aria-label={t("iosShortcut.closeImage")}
          >
            <X className="ml-auto size-11 p-2 text-white" aria-hidden="true" />
            {image}
          </button>
        </dialog>
      )}
    </>
  );
}
