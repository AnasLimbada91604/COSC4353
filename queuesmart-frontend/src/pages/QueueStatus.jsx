import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import QuickActionButton from "../components/QuickActionButton";
import { api } from "../api";
import { formatWait } from "../data/currentQueue";
import { LIVE_REFRESH_MS, usePolling } from "../usePolling";


const STATUS_LABELS = {
  waiting: "Waiting",
  "almost-ready": "Almost ready",
  served: "Served",
};

const STATUS_MESSAGES = {
  waiting: "Hang tight. We'll let you know when you're close.",
  "almost-ready": "You're almost up. Please make your way to the service desk.",
  served: "Please head to the service desk now.",
};

// Tells the user whether the estimate comes from real recent visits or the planned duration.
function estimateNote({ estimateSource, minutesPerPerson }) {
  if (estimateSource === "history") {
    return `Based on how long recent visits actually took (about ${minutesPerPerson} min per person).`;
  }
  return `Based on the planned ${minutesPerPerson} min per person. This will adjust as more people are served.`;
}

function QueueStatus() {
  const navigate = useNavigate();
  const [queue, setQueue] = useState(null);
  const [error, setError] = useState("");
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setQueue(await api("/queue/status"));
      setLastUpdated(new Date());
      setError("");
    } catch (err) {
      if (err.status === 401) {
        navigate("/login");
      } else {
        setError("Can't reach the server. Showing the last update.");
      }
    }
  }, [navigate]);

  // Load once, then keep reading the database so admin changes show up live.
  useEffect(() => {
    refresh();
  }, [refresh]);
  usePolling(refresh, { intervalMs: LIVE_REFRESH_MS });

  async function leaveQueue() {
    setConfirmingLeave(false);
    try {
      await api("/queue/leave", { method: "POST" });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!queue) {
    return (
      <main>
        <h1>Queue Status</h1>
        <p>{error || "Loading..."}</p>
      </main>
    );
  }

  if (!queue.inQueue) {
    return (
      <main>
        <h1>Queue Status</h1>
        {queue.status === "served" ? (
          <>
            <h2>{queue.service.name}</h2>
            <p>It's your turn!</p>
            <p>{STATUS_MESSAGES.served}</p>
          </>
        ) : queue.status === "removed" ? (
          <>
            <h2>{queue.service.name}</h2>
            <p role="alert">An admin removed you from the {queue.service.name} queue.</p>
          </>
        ) : (
          <p>You're not in a queue right now.</p>
        )}
        <QuickActionButton label="Join a queue" onClick={() => navigate("/join")} />
      </main>
    );
  }

  return (
    <main>
      <h1>Queue Status</h1>
      <h2>{queue.service.name}</h2>
      <p>{queue.service.description}</p>
      <div aria-live="polite">
        <p>You are #{queue.position} in line</p>
        <p>Estimated wait: {formatWait(queue.estimatedWaitMinutes)}</p>
        <p>{estimateNote(queue)}</p>
        <p>Status: {STATUS_LABELS[queue.status]}</p>
        <p>{STATUS_MESSAGES[queue.status]}</p>
      </div>
      <p>Last updated: {lastUpdated.toLocaleTimeString()}</p>
      {error && <p role="alert">{error}</p>}
      {confirmingLeave ? (
        <>
          <p>Leave the queue? You will lose your spot.</p>
          <QuickActionButton label="Yes, leave queue" onClick={leaveQueue} />{" "}
          <QuickActionButton label="Stay in queue" onClick={() => setConfirmingLeave(false)} />
        </>
      ) : (
        <QuickActionButton label="Leave queue" onClick={() => setConfirmingLeave(true)} />
      )}
    </main>
  );
}

export default QueueStatus;
