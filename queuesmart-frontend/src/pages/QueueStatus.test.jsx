import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import QueueStatus from "./QueueStatus";

jest.mock("../api", () => ({
  api: jest.fn(),
}));

const waiting = {
  inQueue: true,
  service: { id: 1, name: "Academic Advising", description: "Course planning and degree questions" },
  position: 5,
  status: "waiting",
  joinedAt: "2026-11-20T15:00:00.000Z",
};

function renderWith(status) {
  api.mockResolvedValue(status);
  return render(
    <MemoryRouter>
      <QueueStatus />
    </MemoryRouter>,
  );
}

describe("Queue Status", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test("shows a wait learned from recent visits", async () => {
    renderWith({ ...waiting, minutesPerPerson: 8, estimatedWaitMinutes: 40, estimateSource: "history" });

    expect(await screen.findByText("You are #5 in line")).toBeInTheDocument();
    expect(screen.getByText("Estimated wait: 40 min")).toBeInTheDocument();
    expect(
      screen.getByText("Based on how long recent visits actually took (about 8 min per person)."),
    ).toBeInTheDocument();
  });

  test("says when the wait still uses the planned duration", async () => {
    renderWith({ ...waiting, minutesPerPerson: 15, estimatedWaitMinutes: 75, estimateSource: "configured" });

    expect(await screen.findByText("Estimated wait: 1 hr 15 min")).toBeInTheDocument();
    expect(
      screen.getByText("Based on the planned 15 min per person. This will adjust as more people are served."),
    ).toBeInTheDocument();
  });

  test("shows the not-in-queue message", async () => {
    renderWith({ inQueue: false });

    expect(await screen.findByText("You're not in a queue right now.")).toBeInTheDocument();
    expect(screen.queryByText(/Estimated wait/)).not.toBeInTheDocument();
  });
});
