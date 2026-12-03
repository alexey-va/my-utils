import WorkoutPage from "../features/workout/WorkoutPage";
import { lazySection } from "../shared/lazySection";
import type { AppFeature } from "../types/feature";
import { featureCatalog } from "./featureCatalog";

const pagesById: Record<string, AppFeature["Page"]> = {
  workout: WorkoutPage,
  business: lazySection(() => import("../features/business/BusinessPage")),
  properties: lazySection(() => import("../features/properties/PropertiesPage")),
  agents: lazySection(() => import("../features/agents/AgentsPage")),
  wireguard: lazySection(() => import("../features/wireguard/WireGuardPage")),
  network: lazySection(() => import("../features/network/NetworkPage")),
  observability: lazySection(() => import("../features/observability/GrafanaPage")),
  temporal: lazySection(() => import("../features/temporal/TemporalPage")),
  dashboard: lazySection(() => import("../features/admin/AdminPage")),
};

/**
 * Register new tabs in featureCatalog.tsx (metadata) and map the page here.
 * Access metadata hides restricted items and wraps routes in the matching server-backed gate.
 */
export const appFeatures: AppFeature[] = featureCatalog.map((entry) => {
  const Page = pagesById[entry.id];
  if (!Page) {
    throw new Error(`No page component for feature id: ${entry.id}`);
  }
  return { ...entry, Page };
});

export { featureById, featurePath } from "./featureCatalog";
