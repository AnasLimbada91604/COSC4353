import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import QuickActionButton from "../components/QuickActionButton";
import { api } from "../api";
import { formatWait, servicesFrom } from "../queueDisplay";
import { usePolling } from "../usePolling";

const NOTIFICATIONS_SHOWN = 5;

const NOTIFICATION_STATUS_LABELS = { sent: "Sent", viewed: "Viewed" };

function formatDateTime(isoString) {
  return new Date(isoString).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function UserDashboard() {
  const navigate = useNavigate();

  const [status, setStatus] = useState(null);
  const [services, setServices] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notificationError, setNotificationError] = useState("");

  const load = useCallback(async () => {
      try {
        const [statusData, servicesData, notificationData] = await Promise.all([
          api("/queue/status"),
          api("/queue/services"),
          api("/notifications"),
        ]);
        const open = servicesFrom(servicesData).filter(
          (service) => service.isOpen,
        );
        const estimates = await Promise.all(
          open.map((service) => api(`/queue/${service.id}/estimate`)),
        );

        setStatus(statusData);
        setServices(
          open.map((service, index) => ({
            ...service,
            estimate: estimates[index],
          })),
        );
        setNotifications(notificationData.notifications);
        setError("");
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  usePolling(load);

  async function markViewed(id) {
    try {
      const { notification } = await api(`/notifications/${id}/viewed`, {
        method: "PATCH",
      });
      setNotifications((current) =>
        current.map((item) => (item.id === id ? notification : item)),
      );
      setNotificationError("");
    } catch (err) {
      setNotificationError(err.message);
    }
  }

  const errorBanner = error ? (
    <p role="alert">
      {error}{" "}
      {/token|sign in|log in|unauthorized/i.test(error) && (
        <Link to="/login">Log in</Link>
      )}
    </p>
  ) : null;

  // The first load has nothing to show. A later refresh keeps the last good data.
  if (loading && !status) {
    return (
      <main>
        <h1>User Dashboard</h1>
        <p>Loading your dashboard...</p>
      </main>
    );
  }

  if (!status) {
    return (
      <main>
        <h1>User Dashboard</h1>
        {errorBanner}
      </main>
    );
  }

  return (
    <main>
      <h1>User Dashboard</h1>
      {errorBanner}

      <h2>Your queue status</h2>
      {status.inQueue ? (
        <>
          <p>
            You are #{status.position} in line for {status.service.name}.
            Estimated wait: {formatWait(status.estimatedWaitMinutes)}.
          </p>
          <QuickActionButton
            label="View live status"
            onClick={() => navigate("/queue-status")}
          />{" "}
          <QuickActionButton
            label="Leave or change queue"
            onClick={() => navigate("/join")}
          />
        </>
      ) : (
        <>
          <p role={status.status === "removed" ? "alert" : undefined}>
            {status.status === "served"
              ? `You were served at ${status.service.name}. You're not in a queue right now.`
              : status.status === "removed"
                ? `An admin removed you from the ${status.service.name} queue.`
                : "You're not in a queue right now."}
          </p>
          <QuickActionButton
            label="Join a queue"
            onClick={() => navigate("/join")}
          />
        </>
      )}

      <h2>Active services</h2>
      {services.length === 0 ? (
        <p>No services are open right now.</p>
      ) : (
        <ul>
          {services.map((service) => (
            <li key={service.id}>
              <strong>{service.name}</strong>: {service.estimate.peopleInLine}{" "}
              in line, about {formatWait(service.estimate.estimatedWaitMinutes)}{" "}
              wait if you join now
            </li>
          ))}
        </ul>
      )}

      <h2>Notifications</h2>
      {notificationError && <p role="alert">{notificationError}</p>}
      {notifications.length === 0 ? (
        <p>
          No notifications yet. You'll get one when you join a queue and when
          you're almost up.
        </p>
      ) : (
        <ul>
          {notifications.slice(0, NOTIFICATIONS_SHOWN).map((notification) => (
            <li key={notification.id}>
              {notification.message} ({formatDateTime(notification.createdAt)}).
              Status: {NOTIFICATION_STATUS_LABELS[notification.status]}{" "}
              {notification.status === "sent" && (
                <QuickActionButton
                  label="Mark as viewed"
                  onClick={() => markViewed(notification.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

export default UserDashboard;
