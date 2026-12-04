import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, downloadReport } from "../api";

const REPORT_OPTIONS = [
  { id: "participation", label: "User Participation" },
  { id: "services", label: "Service Activity" },
  { id: "stats", label: "Queue Usage Statistics" },
];

const COLUMNS = {
  participation: [
    ["fullName", "Full name"],
    ["email", "Email"],
    ["serviceName", "Service"],
    ["joinTime", "Join time"],
    ["endTime", "End time"],
    ["outcome", "Outcome"],
    ["waitMinutes", "Wait (min)"],
  ],
  services: [
    ["serviceName", "Service"],
    ["duration", "Duration (min)"],
    ["priority", "Priority"],
    ["queueStatus", "Queue status"],
    ["joined", "Joined"],
    ["served", "Served"],
    ["left", "Left"],
    ["removed", "Removed"],
  ],
  stats: [
    ["serviceName", "Service"],
    ["usersServed", "Users served"],
    ["averageWaitMinutes", "Average wait (min)"],
    ["longestWaitMinutes", "Longest wait (min)"],
    ["cancellationRate", "Cancellation rate"],
  ],
};

function formatCell(reportId, key, value) {
  if (value === null || value === undefined || value === "") return "—";
  if ((key === "joinTime" || key === "endTime") && typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  }
  if (key === "cancellationRate") return `${value}%`;
  return String(value);
}

function Reports() {
  const navigate = useNavigate();
  const [services, setServices] = useState([]);
  const [reportId, setReportId] = useState("participation");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [rows, setRows] = useState(null);
  const [overall, setOverall] = useState(null);
  const [shownReportId, setShownReportId] = useState("participation");
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);

  function reportPath(format) {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (serviceId) params.set("serviceId", serviceId);
    if (format) params.set("format", format);
    const query = params.toString();
    return `/reports/${reportId}${query ? `?${query}` : ""}`;
  }

  function handleAccessError(err) {
    if (err.status === 401) {
      navigate("/login");
      return true;
    }
    if (err.status === 403) {
      setForbidden(true);
      setError("Only admins can view reports. Log in with an admin account.");
      return true;
    }
    return false;
  }

  useEffect(() => {
    let active = true;
    api("/services")
      .then(async (data) => {
        if (!active) return;
        setServices(data.services);
        const report = await api("/reports/participation");
        if (!active) return;
        setRows(report.rows);
        setOverall(report.overall || null);
        setShownReportId("participation");
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        if (!handleAccessError(err)) {
          setError(err.message || "Can't reach the server. Try again in a moment.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // The screen loads once. Later views go through the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  async function viewReport(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const requestedId = reportId;
    try {
      const data = await api(reportPath());
      setRows(data.rows);
      setOverall(data.overall || null);
      setShownReportId(requestedId);
    } catch (err) {
      if (!handleAccessError(err)) {
        setRows(null);
        setOverall(null);
        setError(err.message || "Couldn't load that report. Try again in a moment.");
      }
    } finally {
      setLoading(false);
    }
  }

  async function exportReport(format) {
    setError("");
    try {
      await downloadReport(reportPath(format));
    } catch (err) {
      if (!handleAccessError(err)) {
        setError(err.message || "Couldn't export that report. Try again in a moment.");
      }
    }
  }

  if (forbidden) {
    return (
      <main>
        <h1>Reports</h1>
        <p role="alert">{error}</p>
      </main>
    );
  }

  const columns = COLUMNS[shownReportId];
  const tableRows = overall ? [...(rows || []), overall] : rows;

  return (
    <main>
      <h1>Reports</h1>
      <p>
        <Link to="/admin">Back to Admin Dashboard</Link>
      </p>
      <p>Filter a report, view it here, or download it as a PDF.</p>
      {error && <p role="alert">{error}</p>}
      <form className="report-filters" onSubmit={viewReport}>
        <div>
          <label htmlFor="report-type">Report</label>
          <select
            id="report-type"
            value={reportId}
            onChange={(event) => setReportId(event.target.value)}
          >
            {REPORT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="report-from">From</label>
          <input
            id="report-from"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="report-to">To</label>
          <input
            id="report-to"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="report-service">Service</label>
          <select
            id="report-service"
            value={serviceId}
            onChange={(event) => setServiceId(event.target.value)}
          >
            <option value="">All services</option>
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </select>
        </div>
        <div className="report-actions">
          <button type="submit">View report</button>
          <button type="button" onClick={() => exportReport("pdf")}>
            Export PDF
          </button>
        </div>
      </form>
      {loading && <p>Loading...</p>}
      {!loading && rows && rows.length === 0 && !overall && <p>No matching records.</p>}
      {!loading && tableRows && tableRows.length > 0 && (
        <table className="report-table">
          <thead>
            <tr>
              {columns.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row, index) => (
              <tr key={`${row.email || row.serviceName || "row"}-${index}`}>
                {columns.map(([key]) => (
                  <td key={key}>{formatCell(reportId, key, row[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}

export default Reports;
