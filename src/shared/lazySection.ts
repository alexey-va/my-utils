import { lazy, type ComponentType } from "react";
import { ModuleUnavailable } from "./components/ModuleStatus";

export function lazySection<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(() => load().catch(() => ({ default: ModuleUnavailable })));
}
