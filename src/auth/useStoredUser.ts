import { useSyncExternalStore } from "react";
import { readStoredUser, subscribeToSession } from "./session";

export function useStoredUser() {
  return useSyncExternalStore(subscribeToSession, readStoredUser, readStoredUser);
}
