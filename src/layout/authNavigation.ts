import { createPath, parsePath } from "react-router-dom";
import type { AuthUser } from "../api/types";
import { canAccessResource } from "../auth/access";
import { featureByPath, featureCatalog } from "../config/featureCatalog";
import { LOGIN_REDIRECT_QUERY, PATH_ACCOUNT, PATH_HOME, PATH_LOGIN } from "../config/paths";

export function loginPathWithRedirect(to: string): string {
  return `${PATH_LOGIN}?${LOGIN_REDIRECT_QUERY}=${encodeURIComponent(to)}`;
}

function lastSectionKey(user: AuthUser) {
  return `my-utils.last-section.${user.id}`;
}

function isEligibleSection(pathname: string, user: AuthUser) {
  const feature = featureByPath(pathname);
  return feature && !feature.hideFromMenu && canAccessResource(feature, user);
}

function canonicalPathname(pathname: string) {
  return pathname.toLowerCase().replace(/\/+$/, "") || PATH_HOME;
}

export function rememberSection(user: AuthUser, pathname: string) {
  const path = canonicalPathname(pathname);
  if (!isEligibleSection(path, user)) return;
  try {
    localStorage.setItem(lastSectionKey(user), path);
  } catch {
    // The section remains usable when device storage is unavailable.
  }
}

export function loginDestination(user: AuthUser, target?: unknown): string {
  if (user.mustChangePassword) return PATH_ACCOUNT;

  if (typeof target === "string" && target.startsWith("/") && !target.startsWith("//")) {
    const { pathname, search, hash } = parsePath(target);
    if (pathname) {
      const path = canonicalPathname(pathname);
      const feature = featureByPath(path) ?? featureCatalog.find((entry) => entry.aliases?.includes(path.slice(1)));
      if (path === PATH_ACCOUNT || (feature && canAccessResource(feature, user))) {
        return createPath({ pathname: path, search, hash });
      }
    }
  }

  try {
    const saved = localStorage.getItem(lastSectionKey(user));
    if (saved && isEligibleSection(saved, user)) return saved;
  } catch {
    // A first visit and unavailable device storage share the public start page.
  }
  return PATH_HOME;
}
