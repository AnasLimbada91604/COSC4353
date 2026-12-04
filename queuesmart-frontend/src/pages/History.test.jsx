import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import History from "./History";

jest.mock("../api", () => ({
  api: jest.fn(),
}));

function visit(id, outcome, actualWaitMinutes) {
  return {
    id,
    serviceName: "Academic Advising",
    joinedAt: "2026-11-20T15:00:00.000Z",
    outcome,
    actualWaitMinutes,
  };
}

function renderWith(history) {
  api.mockResolvedValue({ history });
  return render(
    <MemoryRouter>
      <History />
    </MemoryRouter>,
  );
}

describe("History", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test("averages time in line over served visits only", async () => {
    renderWith([
      visit(1, "Served", 10),
      visit(2, "Served", 21),
      visit(3, "Left queue", 90),
      visit(4, "In queue", null),
    ]);

    expect(
      await screen.findByText("Average time in line when served: 16 min (2 visits)"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(4);
  });

  test("leaves the average out until the user has been served", async () => {
    renderWith([visit(1, "Left queue", 5)]);

    expect(await screen.findByText("Outcome: Left queue")).toBeInTheDocument();
    expect(screen.queryByText(/Average time in line/)).not.toBeInTheDocument();
  });

  test("shows the empty message with no visits", async () => {
    renderWith([]);

    expect(await screen.findByText("You haven't joined any queues yet.")).toBeInTheDocument();
  });
});
