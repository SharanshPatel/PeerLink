const LOCAL_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

export function createOriginValidator(configuredOrigin: string) {
  const allowedList = configuredOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowLocalLan = allowedList.some((o) => LOCAL_LAN_ORIGIN_RE.test(o));

  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ): void => {
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowedList.includes(origin) || (allowLocalLan && LOCAL_LAN_ORIGIN_RE.test(origin))) {
      callback(null, true);
      return;
    }
    callback(new Error(`Origin ${origin} not allowed by CORS`));
  };
}
