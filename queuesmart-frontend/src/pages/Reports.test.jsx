import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api, downloadReport } from "../api";
import Reports from "./Reports";

jest.mock("../api", () => ({
  api: jest.fn(),
  downloadReport: jest.fn(),
}));

const tutoring = { id: 8, name: "Tutoring" };

const participation = {
  rows: [
    {
      fullName: "Alex Student",
      email: "alex@queuesmart.edu",
      serviceName: "Tutoring",
      joinTime: "2026-03-01T15:00:00.000Z",
      endTime: "2026-03-01T15:20:00.000Z",
      outcome: "served",
      waitMinutes: 20,
    },
  ],
};

function renderReports() {
  return render(
    <MemoryRouter initialEntries={["/reports"]}>
      <Routes>
        <Route path="/reports" element={<Reports />} />
        <Route path="/login" element={<h1>Login</h1>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Reports", () => {
  beforeEach(() => {
    api.mockReset();
    downloadReport.mockReset();
    api.mockImplementation((path) => {
      if (path === "/services") return Promise.resolve({ services: [tutoring] });
      if (path.startsWith("/reports/")) return Promise.resolve(participation);
      return Promise.reject(new Error(`Unexpected path ${path}`));
    });
  });

  test("views a report with the date range and service the admin picked", async () => {
    renderReports();

    expect(await screen.findByText("Alex Student")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-03-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-31" } });
    await userEvent.selectOptions(screen.getByLabelText("Report"), "stats");
    await userEvent.selectOptions(screen.getByLabelText("Service"), "8");
    api.mockResolvedValueOnce({
      rows: [
        {
          serviceName: "Tutoring",
          usersServed: 2,
          averageWaitMinutes: 30,
          longestWaitMinutes: 40,
          cancellationRate: 33.3,
        },
      ],
      overall: {
        serviceName: "Overall",
        usersServed: 2,
        averageWaitMinutes: 30,
        longestWaitMinutes: 40,
        cancellationRate: 33.3,
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "View report" }));

    expect(await screen.findAllByText("33.3%")).toHaveLength(2);
    expect(screen.getByText("Overall")).toBeInTheDocument();
    expect(api).toHaveBeenLastCalledWith(
      "/reports/stats?from=2026-03-01&to=2026-03-31&serviceId=8"
    );
  });

  test("downloads the current report as a PDF", async () => {
    downloadReport.mockResolvedValue(undefined);
    renderReports();
    await screen.findByText("Alex Student");

    await userEvent.click(screen.getByRole("button", { name: "Export PDF" }));

    expect(downloadReport).toHaveBeenCalledWith("/reports/participation?format=pdf");
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
  });

  test("sends an anonymous visitor to login", async () => {
    const error = new Error("Authentication required.");
    error.status = 401;
    api.mockRejectedValue(error);

    renderReports();

    expect(await screen.findByRole("heading", { name: "Login" })).toBeInTheDocument();
  });

  test("tells a signed-in user that reports are for admins", async () => {
    const error = new Error("You do not have permission to do that.");
    error.status = 403;
    api.mockRejectedValue(error);

    renderReports();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only admins can view reports. Log in with an admin account."
    );
    expect(screen.queryByRole("button", { name: "View report" })).not.toBeInTheDocument();
  });
});
