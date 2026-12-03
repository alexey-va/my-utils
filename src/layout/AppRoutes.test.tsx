import { App as AntApp } from "antd";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../api/client";
import AppRoutes from "./AppRoutes";

vi.mock("../features/workout/WorkoutPage", () => ({
  default: () => <div>Workout route</div>,
}));

describe("AppRoutes", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the installed app’s public start URL without waiting for a module or session recovery", () => {
    vi.spyOn(api, "refreshSession").mockReturnValue(new Promise(() => {}));
    render(
      <AntApp>
        <MemoryRouter initialEntries={["/"]}><AppRoutes /></MemoryRouter>
      </AntApp>,
    );
    expect(screen.getByText("Workout route")).toBeInTheDocument();
    expect(api.refreshSession).toHaveBeenCalled();
  });

  it("renders a feature for each of its additional public paths", async () => {
    render(
      <AntApp>
        <MemoryRouter initialEntries={["/workout/journal"]}>
          <AppRoutes />
        </MemoryRouter>
      </AntApp>,
    );

    expect(await screen.findByText("Workout route")).toBeInTheDocument();
    expect(screen.queryByText("Page not found")).not.toBeInTheDocument();
  });
});
