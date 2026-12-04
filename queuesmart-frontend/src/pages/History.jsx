import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { formatWait } from "../data/currentQueue";
import { usePolling } from "../usePolling";

function formatDate(isoTimestamp) {
  return new Date(isoTimestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Average minutes in line across the visits that ended with the user being served.
function averageServedWait(entries) {
  const served = entries.filter(
    (entry) => entry.outcome === "Served" && entry.actualWaitMinutes !== null,
  );
  if (served.length === 0) return null;
  const total = served.reduce((sum, entry) => sum + entry.actualWaitMinutes, 0);
  return { minutes: Math.round(total / served.length), visits: served.length };
}

function History() {
  const navigate = useNavigate();
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api("/history")
      .then((data) => {
        setEntries(data.history);
        setError("");
      })
      .catch((err) => {
        if (err.status === 401) {
          navigate("/login");
        } else {
          setError("Couldn't load your history. Try again in a moment.");
        }
      });
  }, [navigate]);

  useEffect(() => {
    load();
  }, [load]);
  // A visit the admin serves or removes shows up here without a reload.
  usePolling(load);

  const summary = entries ? averageServedWait(entries) : null;

  return (
    <main>
      <h1>History</h1>
      {error && <p role="alert">{error}</p>}
      {!entries && !error && <p>Loading...</p>}
      {entries?.length === 0 && <p>You haven't joined any queues yet.</p>}
      {summary && (
        <p>
          Average time in line when served: {formatWait(summary.minutes)} (
          {summary.visits} {summary.visits === 1 ? "visit" : "visits"})
        </p>
      )}
      {entries?.map((entry) => (
        <article key={entry.id}>
          <h2>{entry.serviceName}</h2>
          <p>Date: {formatDate(entry.joinedAt)}</p>
          <p>Outcome: {entry.outcome}</p>
          {entry.actualWaitMinutes !== null && (
            <p>Time in line: {formatWait(entry.actualWaitMinutes)}</p>
          )}
        </article>
      ))}
    </main>
  );
}

export default History;
