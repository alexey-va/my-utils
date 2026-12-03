import type { ResourceProps } from "@refinedev/core";
import { featureCatalog } from "./featureCatalog";

/** Refine menu resources — derived from the feature registry. */
export const appResources: ResourceProps[] = featureCatalog.map(
  ({ id, path, label, icon, hideFromMenu, requiresAuth, requiresAdmin }) => ({
    name: id,
    list: path,
    meta: { label, icon, hide: hideFromMenu, requiresAuth, requiresAdmin },
  }),
);
