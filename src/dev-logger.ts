type LogFields = Record<string, string | number | boolean | null | undefined | string[]>;

const enabled = !import.meta.env.PROD || new URLSearchParams(window.location.search).get("debug") === "1";

export function debugLog(event: string, fields: LogFields = {}) {
  if (!enabled) return;
  console.debug("[RoamTeX]", event, fields);
}

export function shortId(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}
