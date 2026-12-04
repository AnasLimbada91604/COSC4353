import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import QuickActionButton from "../components/QuickActionButton";
import { api } from "../api";
import { formatWait, servicesFrom } from "../queueDisplay";
import { usePolling } from "../usePolling";

function JoinQueue() {
  const navigate = useNavigate();
  const location = useLocation();

  const [services, setServices] = useState([]);
  const [status, setStatus] = useState(null); // GET /queue/status
  const [selectedId, setSelectedId] = useState(null);
  const [estimate, setEstimate] = useState(null); // GET /queue/:id/estimate
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const closedServices = services.filter((service) => !service.isOpen);
  const selected = services.find((service) => service.id === selectedId) ?? null;
  const selectedIsClosed = Boolean(selected && !selected.isOpen);

  const loadPage = useCallback(async () => {
    try {
      const [servicesData, statusData] = await Promise.all([
        api("/queue/services"),
        api("/queue/status"),
      ]);
      const list = servicesFrom(servicesData).map((service) => ({
        ...service,
        id: Number(service.id),
      }));
      setServices(list);
      setStatus(statusData);
      setError("");

      const preferred = [location.state?.serviceId, statusData.service?.id]
        .map((id) => Number(id))
        .find((id) => Number.isInteger(id) && list.some((service) => service.id === id));
      setSelectedId((current) => current ?? preferred ?? list[0]?.id ?? null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [location.state]);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

 const refreshLive = useCallback(async () => {
    await loadPage();
    const serviceId = selectedIdRef.current;
    if (serviceId == null) return;
    try {
      const nextEstimate = await api(`/queue/${serviceId}/estimate`);
      setEstimate((current) => (selectedIdRef.current === serviceId ? nextEstimate : current));
    } catch {
      // The next refresh will try again.
    }
  }, [loadPage]);
  usePolling(refreshLive, { paused: busy || confirmingLeave });

  // Fetch the wait estimate whenever a different service is picked.
  useEffect(() => {
    if (selectedId == null) return;
    let cancelled = false;
    setEstimate(null);
    api(`/queue/${selectedId}/estimate`)
      .then((data) => !cancelled && setEstimate(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  async function handleJoin() {
    if (selectedId == null || selectedIsClosed) return;
    setBusy(true);
    setNotice("");
    try {
      const joined = await api("/queue/join", {
        method: "POST",
        body: { serviceId: selectedId },
      });
      setStatus(joined);
      setNotice(
        joined.notifications?.[0]?.message ??
          `You joined ${joined.service.name}.`,
      );
      setError("");
      // The line just got longer, so refresh the estimate for the queue they joined.
      const joinedId = selectedId;
      const nextEstimate = await api(`/queue/${joinedId}/estimate`);
      setEstimate((current) => (selectedIdRef.current === joinedId ? nextEstimate : current));
    } catch (err) {
      setError(err.message);
      if (/closed/i.test(err.message)) {
        try {
          const servicesData = await api("/queue/services");
          setServices(
            servicesFrom(servicesData).map((service) => ({
              ...service,
              id: Number(service.id),
            })),
          );
        } catch {
          // The join error is already on screen.
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLeave() {
    setBusy(true);
    try {
      const leftName = status.service.name;
      await api("/queue/leave", { method: "POST" });
      setStatus({ inQueue: false });
      setConfirmingLeave(false);
      setNotice(`You left the ${leftName} queue.`);
      setError("");
      // The line just got shorter, so refresh the estimate.
      if (selectedId != null) {
        const leftServiceId = selectedId;
        const nextEstimate = await api(`/queue/${leftServiceId}/estimate`);
        setEstimate((current) => (selectedIdRef.current === leftServiceId ? nextEstimate : current));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main>
        <h1>Join Queue</h1>
        <p>Loading services...</p>
      </main>
    );
  }

  const inQueue = Boolean(status?.inQueue);
  const inThisQueue = Boolean(
    inQueue && selected && Number(status.service?.id) === selected.id,
  );
  const inAnotherQueue = Boolean(inQueue && selected && !inThisQueue);

  return (
    <main>
      <h1>Join Queue</h1>

      {error && (
        <p role="alert">
          {error}{" "}
          {/token|sign in|log in|unauthorized/i.test(error) && (
            <Link to="/login">Log in</Link>
          )}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!inQueue && status?.status === "removed" && (
        <p role="status">
          An admin removed you from the {status.service.name} queue.
        </p>
      )}

      {inQueue && (
        <section>
          <h2>Your queue</h2>
          <p>
            You are #{status.position} in line for {status.service.name}.
            Estimated wait: {formatWait(status.estimatedWaitMinutes)}.
          </p>
          {confirmingLeave ? (
            <>
              <p>Leave the queue? You will lose your spot.</p>
              <QuickActionButton
                label="Yes, leave queue"
                onClick={handleLeave}
                disabled={busy}
              />{" "}
              <QuickActionButton
                label="Stay in queue"
                onClick={() => setConfirmingLeave(false)}
              />
            </>
          ) : (
            <>
              <QuickActionButton
                label="Leave queue"
                onClick={() => setConfirmingLeave(true)}
              />{" "}
              <QuickActionButton
                label="View live status"
                onClick={() => navigate("/queue-status")}
              />
            </>
          )}
        </section>
      )}

      <h2>Choose a service</h2>
      {services.length === 0 ? (
        <p>No services are available right now. Check back later.</p>
      ) : (
        <>
          <label htmlFor="join-service">Service</label>
          <select
            id="join-service"
            value={selectedId ?? ""}
            onChange={(event) => setSelectedId(Number(event.target.value))}
          >
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {service.isOpen ? service.name : `${service.name} (closed)`}
              </option>
            ))}
          </select>

          {selected && (
            <>
              <h3>{selected.name}</h3>
              <p>{selected.description}</p>
              {estimate && estimate.serviceId === selected.id ? (
                <>
                  <p>People in line: {estimate.peopleInLine}</p>
                  <p>Average time per person: {estimate.minutesPerPerson} min</p>
                  {selectedIsClosed ? (
                    <p>This queue is closed, so you can't join it right now.</p>
                  ) : inThisQueue ? null : (
                    <p>
                      Estimated wait if you join now:{" "}
                      {formatWait(estimate.estimatedWaitMinutes)}
                    </p>
                  )}
                </>
              ) : (
                <p>Checking the wait time...</p>
              )}

              {!inQueue && !selectedIsClosed && (
                <QuickActionButton
                  label="Join queue"
                  onClick={handleJoin}
                  disabled={busy}
                />
              )}
              {inThisQueue && <p>You're already in this queue.</p>}
              {inAnotherQueue && !selectedIsClosed && (
                <p>
                  You can be in one queue at a time. Leave {status.service.name} to
                  join this one.
                </p>
              )}
            </>
          )}
        </>
      )}

      {closedServices.length > 0 && (
        <p>
          Closed right now:{" "}
          {closedServices.map((service) => service.name).join(", ")}
        </p>
      )}
    </main>
  );
}

export default JoinQueue;
