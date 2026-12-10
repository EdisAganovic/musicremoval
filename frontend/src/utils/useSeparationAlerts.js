import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { separationAPI } from "../api/index.js";
import { translate } from "../i18n";

const KEY = "separation.notify";
const POLL_MS = 4000;

export const notificationsSupported = () => typeof Notification !== "undefined";

export const getNotifyEnabled = () =>
  notificationsSupported() && Notification.permission === "granted" && localStorage.getItem(KEY) !== "off";

// Asks the browser for permission the first time, then just flips the saved choice.
export const setNotifyEnabled = async (on) => {
  if (!notificationsSupported()) return false;
  if (on && Notification.permission === "default") await Notification.requestPermission();
  const allowed = on && Notification.permission === "granted";
  try { localStorage.setItem(KEY, allowed ? "on" : "off"); } catch { /* storage unavailable */ }
  return allowed;
};

const span = (seconds) => {
  const s = Math.round(seconds || 0);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

// Tells you when a separation finishes, even while you are in another tab or another window.
export function useSeparationAlerts() {
  const activeIds = useRef(null); // ids that were running or waiting at the last check

  useEffect(() => {
    let stopped = false;

    const check = async () => {
      try {
        const { data } = await separationAPI.getQueue();
        if (stopped) return;
        const nowActive = new Set([data.running?.task_id, ...data.waiting.map((j) => j.task_id)].filter(Boolean));
        const before = activeIds.current;
        activeIds.current = nowActive;
        if (!before) return; // first look only sets the baseline

        data.recent
          .filter((job) => before.has(job.task_id) && !nowActive.has(job.task_id) && ["completed", "failed"].includes(job.status))
          .forEach((job) => {
            const ok = job.status === "completed";
            const text = ok
              ? job.processing_time
                ? translate("alerts.readyWithTime", { filename: job.filename, time: span(job.processing_time) })
                : translate("alerts.ready", { filename: job.filename })
              : translate("alerts.failed", { filename: job.filename });
            if (ok) toast.success(text, { duration: 7000 });
            else toast.error(text, { duration: 9000 });
            if (getNotifyEnabled() && document.hidden) {
              try { new Notification(ok ? translate("alerts.notifFinished") : translate("alerts.notifFailed"), { body: text }); } catch { /* blocked */ }
            }
          });
      } catch {
        /* backend busy or restarting: try again next time */
      }
    };

    check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
}
