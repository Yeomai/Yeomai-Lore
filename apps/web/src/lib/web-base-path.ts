export const WEB_BASE_PATH = (
  process.env.NEXT_PUBLIC_WEB_BASE_PATH ?? ""
).replace(/\/$/, "");

export function withWebBasePath(path: string): string {
  if (
    !WEB_BASE_PATH ||
    !path.startsWith("/") ||
    path === WEB_BASE_PATH ||
    path.startsWith(`${WEB_BASE_PATH}/`)
  ) {
    return path;
  }
  return `${WEB_BASE_PATH}${path}`;
}
