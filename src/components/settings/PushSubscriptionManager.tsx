import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { listPushSubscriptions, removePushSubscription } from "@/lib/pushSubscriptions";

type Subscriptions = Awaited<ReturnType<typeof listPushSubscriptions>>;

export function PushSubscriptionManager({
  userId,
  onClose,
}: {
  userId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("settings", { keyPrefix: "pushNotifications.subscriptions" });
  const [subscriptions, setSubscriptions] = useState<Subscriptions>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<"removed" | "unverified" | "removeFailed">();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void listPushSubscriptions(userId).then(
      (result) => {
        if (active) setSubscriptions(result);
      },
      () => {
        if (active) setLoadFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [userId, attempt]);

  function refresh() {
    setSubscriptions(undefined);
    setLoadFailed(false);
    setAttempt((previous) => previous + 1);
  }

  async function remove(target: Subscriptions["others"][number]) {
    const current = subscriptions?.current;
    if (!current || removing) return;

    const provider = t(`providers.${target.provider}`);
    if (!window.confirm(t("confirm", { provider, id: target.fingerprint }))) return;

    setRemoving(true);
    setNotice(undefined);
    try {
      setNotice(await removePushSubscription(userId, current.endpoint, target.endpoint));
    } catch {
      setNotice("removeFailed");
    } finally {
      setRemoving(false);
      refresh();
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={t("title")}>
      <div className="space-y-4 text-sm text-gray-900 dark:text-gray-200">
        <p className="text-gray-600 dark:text-gray-400">{t("description")}</p>
        {notice && <p role={notice === "removed" ? "status" : "alert"}>{t(notice)}</p>}
        {loadFailed && <p role="alert">{t("loadFailed")}</p>}
        {!subscriptions && !loadFailed && <p role="status">{t("loading")}</p>}
        {removing && <p role="status">{t("removing")}</p>}
        {subscriptions && (
          <>
            {subscriptions.current ? (
              <div className="rounded-xl bg-gray-100 p-3 dark:bg-gray-800">
                <h3 className="font-semibold">{t("current")}</h3>
                <p>
                  {t(`providers.${subscriptions.current.provider}`)} ·{" "}
                  <code>{subscriptions.current.fingerprint}</code>
                </p>
              </div>
            ) : (
              <p>{t("currentUnavailable")}</p>
            )}
            <div>
              {subscriptions.others.length ? (
                <>
                  <h3 className="font-semibold">{t(subscriptions.current ? "others" : "saved")}</h3>
                  <ul className="max-h-[40dvh] divide-y divide-gray-200 overflow-y-auto overscroll-contain dark:divide-gray-700">
                    {subscriptions.others.map((subscription) => {
                      const provider = t(`providers.${subscription.provider}`);
                      return (
                        <li
                          key={subscription.endpoint}
                          className="flex items-center justify-between gap-3 py-2"
                        >
                          <div>
                            <p>{provider}</p>
                            <code className="text-xs text-gray-600 dark:text-gray-400">
                              {subscription.fingerprint}
                            </code>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t("removeNamed", {
                              provider,
                              id: subscription.fingerprint,
                            })}
                            disabled={!subscriptions.current || removing}
                            onClick={() => void remove(subscription)}
                          >
                            {t("remove")}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <p>{t(subscriptions.current ? "noOthers" : "empty")}</p>
              )}
            </div>
          </>
        )}
        {(subscriptions || loadFailed) && (
          <Button
            variant="outline"
            className="w-full"
            disabled={removing}
            onClick={() => {
              setNotice(undefined);
              refresh();
            }}
          >
            {t(loadFailed ? "retry" : "refresh")}
          </Button>
        )}
      </div>
    </Modal>
  );
}
