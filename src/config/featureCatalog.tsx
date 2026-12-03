import {
  DashboardOutlined,
  ApiOutlined,
  HomeOutlined,
  MessageOutlined,
  ScheduleOutlined,
  SettingOutlined,
  TrophyOutlined,
  SafetyCertificateOutlined,
  BankOutlined,
} from "@ant-design/icons";
import type { ReactNode } from "react";

export const PATH_WORKOUT_OVERVIEW = "/workout/overview";
export const PATH_WORKOUT_JOURNAL = "/workout/journal";

/** Sidebar / route metadata without page components (avoids import cycles). */
export type FeatureCatalogEntry = {
  id: string;
  path: string;
  label: string;
  labelRu?: string;
  icon: ReactNode;
  hideFromMenu?: boolean;
  requiresAuth?: boolean;
  requiresAdmin?: boolean;
  index?: boolean;
  /** Additional browser paths that render this feature directly. */
  paths?: string[];
  aliases?: string[];
};

export const featureCatalog: FeatureCatalogEntry[] = [
  {
    id: "workout",
    path: "/",
    label: "Workout",
    labelRu: "Тренировки",
    icon: <TrophyOutlined />,
    index: true,
    paths: [PATH_WORKOUT_OVERVIEW, PATH_WORKOUT_JOURNAL],
    aliases: ["workout", "generators", "json"],
  },
  {
    id: "business",
    path: "/business",
    label: "Business",
    labelRu: "Бизнес",
    icon: <BankOutlined />,
    requiresAdmin: true,
  },
  {
    id: "properties",
    path: "/properties",
    label: "Properties",
    labelRu: "Настройки",
    icon: <SettingOutlined />,
    requiresAdmin: true,
  },
  {
    id: "agents",
    path: "/agents",
    label: "Agents",
    labelRu: "Агенты",
    icon: <MessageOutlined />,
    hideFromMenu: true,
    requiresAdmin: true,
  },
  {
    id: "wireguard",
    path: "/wireguard",
    label: "VPN",
    icon: <SafetyCertificateOutlined />,
    requiresAdmin: true,
  },
  {
    id: "network",
    path: "/network",
    label: "RCNet",
    icon: <ApiOutlined />,
    requiresAdmin: true,
  },
  {
    id: "observability",
    path: "/observability",
    label: "Grafana",
    icon: <DashboardOutlined />,
    requiresAdmin: true,
  },
  {
    id: "temporal",
    path: "/workflows",
    label: "Temporal",
    icon: <ScheduleOutlined />,
    aliases: ["temporal"],
    hideFromMenu: true,
    requiresAdmin: true,
  },
  {
    id: "dashboard",
    path: "/admin",
    label: "Admin panel",
    labelRu: "Администрирование",
    icon: <HomeOutlined />,
    hideFromMenu: true,
    requiresAdmin: true,
  },
];

export function featureById(id: string): FeatureCatalogEntry | undefined {
  return featureCatalog.find((f) => f.id === id);
}

export function featureByPath(pathname: string): FeatureCatalogEntry | undefined {
  return featureCatalog.find((feature) => feature.path === pathname || feature.paths?.includes(pathname));
}

export function featurePath(id: string): string {
  const feature = featureById(id);
  if (!feature) {
    throw new Error(`Unknown feature id: ${id}`);
  }
  return feature.path;
}
