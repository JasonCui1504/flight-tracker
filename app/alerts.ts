// Switching alerts on and off for this phone or computer. The server side is lib/alerts.ts.
import { api } from "./code";

export type AlertState = "on" | "off" | "blocked" | "install" | "unsupported";

/** Read once from the browser, so call it only there. */
export async function alertState(): Promise<AlertState> {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    // On an iPhone or iPad, only sites opened from the Home Screen can send alerts.
    const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    return apple ? "install" : "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  const sub = Notification.permission === "granted" ? await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription() : null;
  if (!sub) return "off";
  await api("alerts", "POST", { subscription: sub.toJSON() }).catch(() => {}); // in case the site lost track of it
  return "on";
}

/** Call straight from a tap: iPhones only show the permission question then. */
export async function startAlerts(): Promise<AlertState> {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "off";
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api<{ key: string }>("alerts");
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // one signed with another key would be in the way
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    await api("alerts", "POST", { subscription: sub.toJSON(), hello: true });
  } catch (e) {
    await sub.unsubscribe();
    throw e;
  }
  return "on";
}

export async function stopAlerts(): Promise<AlertState> {
  const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (sub) {
    await sub.unsubscribe();
    await api("alerts", "DELETE", { endpoint: sub.endpoint }).catch(() => {}); // else it's dropped at the next failed send
  }
  return "off";
}
