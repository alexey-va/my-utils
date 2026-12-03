import { afterEach, expect, it, vi } from "vitest";
import type { AuthUser } from "../api/types";
import { loginDestination, rememberSection } from "./authNavigation";

const admin: AuthUser = {
  id: "admin-id", username: "admin", email: "admin@example.test", role: "ADMIN", mustChangePassword: false,
};

afterEach(() => vi.restoreAllMocks());

it("remembers only eligible visits for the signed-in account on this device", () => {
  expect(loginDestination(admin)).toBe("/");
  rememberSection(admin, "/workout/journal");
  expect(loginDestination(admin)).toBe("/workout/journal");
  rememberSection(admin, "/business");

  for (const route of ["/admin", "/workflows", "/agents", "/account", "/login", "/missing"]) {
    rememberSection(admin, route);
  }
  expect(loginDestination(admin)).toBe("/business");
  expect(loginDestination({ ...admin, id: "another-admin-id" })).toBe("/");
  expect(loginDestination({ ...admin, role: "USER" })).toBe("/");
});

it("prefers an authorized explicit target, including hidden features and the account page", () => {
  rememberSection(admin, "/business");
  for (const target of ["/", "/admin", "/workflows", "/agents", "/account", "/wireguard?view=A%26B#peers"]) {
    expect(loginDestination(admin, target)).toBe(target);
  }
  const regular: AuthUser = { ...admin, role: "USER" };
  rememberSection(regular, "/workout/journal");
  expect(loginDestination(regular, "/admin")).toBe("/workout/journal");
  expect(loginDestination({ ...admin, mustChangePassword: true }, "/wireguard")).toBe("/account");
});

it("falls back safely for external, unknown, and auth form targets", () => {
  rememberSection(admin, "/business");
  for (const target of ["https://example.test/workout", "//example.test", "/\\example.test", "/missing", "/login", "/register"]) {
    expect(loginDestination(admin, target)).toBe("/business");
  }
});

it("still opens an allowed route when device storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("unavailable"); });
  rememberSection(admin, "/business");
  expect(loginDestination(admin)).toBe("/");
  expect(loginDestination(admin, "/admin")).toBe("/admin");
});
