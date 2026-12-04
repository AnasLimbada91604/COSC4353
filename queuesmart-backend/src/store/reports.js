const { getDb } = require("../db");

// Optional bounds are passed twice so SQLite can skip the comparison when the filter is absent.
const DATE_AND_SERVICE = `
  AND (? IS NULL OR e.join_time >= ?)
  AND (? IS NULL OR e.join_time <= ?)
  AND (? IS NULL OR s.id = ?)
`;

const VISIT_SQL = `
  SELECT p.full_name, c.email, s.name AS service_name,
    e.join_time, e.ended_at, e.status, e.end_reason
  FROM queue_entry e
  INNER JOIN user_credentials c ON c.id = e.user_id
  INNER JOIN user_profile p ON p.user_id = c.id
  INNER JOIN queue q ON q.id = e.queue_id
  INNER JOIN service s ON s.id = q.service_id
  WHERE e.user_id IS NOT NULL
  ${DATE_AND_SERVICE}
  ORDER BY p.full_name, e.join_time, e.id
`;

const USERS_WITHOUT_VISITS_SQL = `
  SELECT p.full_name, c.email
  FROM user_credentials c
  INNER JOIN user_profile p ON p.user_id = c.id
  WHERE NOT EXISTS (SELECT 1 FROM queue_entry e WHERE e.user_id = c.id)
  ORDER BY p.full_name, c.email
`;

const SERVICE_ACTIVITY_SQL = `
  SELECT s.id, s.name, s.duration, s.priority, q.status AS queue_status,
    COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN 1 ELSE 0 END), 0) AS joined,
    COALESCE(SUM(CASE WHEN e.status = 'served' THEN 1 ELSE 0 END), 0) AS served,
    COALESCE(SUM(CASE WHEN e.end_reason = 'left' THEN 1 ELSE 0 END), 0) AS left_count,
    COALESCE(SUM(CASE WHEN e.end_reason = 'removed' THEN 1 ELSE 0 END), 0) AS removed
  FROM service s
  INNER JOIN queue q ON q.service_id = s.id
  LEFT JOIN queue_entry e ON e.queue_id = q.id
    AND (? IS NULL OR e.join_time >= ?)
    AND (? IS NULL OR e.join_time <= ?)
  WHERE (? IS NULL OR s.id = ?)
  GROUP BY s.id, s.name, s.duration, s.priority, q.status
  ORDER BY s.id
`;

const STATS_BY_SERVICE_SQL = `
  SELECT s.id, s.name,
    COALESCE(SUM(CASE WHEN e.status = 'served' THEN 1 ELSE 0 END), 0) AS served,
    COALESCE(SUM(CASE WHEN e.status = 'canceled' THEN 1 ELSE 0 END), 0) AS canceled,
    COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN 1 ELSE 0 END), 0) AS joined,
    ROUND(AVG(CASE WHEN e.status = 'served' AND e.ended_at IS NOT NULL
      THEN (julianday(e.ended_at) - julianday(e.join_time)) * 1440 END)) AS avg_wait,
    ROUND(MAX(CASE WHEN e.status = 'served' AND e.ended_at IS NOT NULL
      THEN (julianday(e.ended_at) - julianday(e.join_time)) * 1440 END)) AS max_wait
  FROM service s
  INNER JOIN queue q ON q.service_id = s.id
  LEFT JOIN queue_entry e ON e.queue_id = q.id
    AND (? IS NULL OR e.join_time >= ?)
    AND (? IS NULL OR e.join_time <= ?)
  WHERE (? IS NULL OR s.id = ?)
  GROUP BY s.id, s.name
  ORDER BY s.id
`;

const STATS_OVERALL_SQL = `
  SELECT
    COUNT(e.id) AS joined,
    COALESCE(SUM(CASE WHEN e.status = 'served' THEN 1 ELSE 0 END), 0) AS served,
    COALESCE(SUM(CASE WHEN e.status = 'canceled' THEN 1 ELSE 0 END), 0) AS canceled,
    ROUND(AVG(CASE WHEN e.status = 'served' AND e.ended_at IS NOT NULL
      THEN (julianday(e.ended_at) - julianday(e.join_time)) * 1440 END)) AS avg_wait,
    ROUND(MAX(CASE WHEN e.status = 'served' AND e.ended_at IS NOT NULL
      THEN (julianday(e.ended_at) - julianday(e.join_time)) * 1440 END)) AS max_wait
  FROM queue_entry e
  INNER JOIN queue q ON q.id = e.queue_id
  INNER JOIN service s ON s.id = q.service_id
  WHERE (? IS NULL OR e.join_time >= ?)
    AND (? IS NULL OR e.join_time <= ?)
    AND (? IS NULL OR s.id = ?)
`;

function filterParams({ from, to, serviceId }) {
  return [from, from, to, to, serviceId, serviceId];
}

function outcomeFor(status, endReason) {
  if (status === "served") return "served";
  if (status === "canceled" && endReason === "left") return "left";
  if (status === "canceled" && endReason === "removed") return "removed";
  if (status === "waiting") return "waiting";
  return status;
}

// Wait time is how long the visit lasted. Waiting visits have not ended yet.
function waitMinutes(joinTime, endedAt) {
  if (!endedAt) return null;
  const waitedMs = Date.parse(endedAt) - Date.parse(joinTime);
  return Math.max(0, Math.round(waitedMs / 60000));
}

function emptyVisit(row) {
  return {
    fullName: row.full_name,
    email: row.email,
    serviceName: null,
    joinTime: null,
    endTime: null,
    outcome: null,
    waitMinutes: null,
  };
}

function visitFrom(row) {
  return {
    fullName: row.full_name,
    email: row.email,
    serviceName: row.service_name,
    joinTime: row.join_time,
    endTime: row.ended_at,
    outcome: outcomeFor(row.status, row.end_reason),
    waitMinutes: waitMinutes(row.join_time, row.ended_at),
  };
}

function participationReport(filters) {
  const visits = getDb().prepare(VISIT_SQL).all(...filterParams(filters)).map(visitFrom);
  if (filters.from || filters.to || filters.serviceId) return visits;

  const neverJoined = getDb().prepare(USERS_WITHOUT_VISITS_SQL).all().map(emptyVisit);
  return [...visits, ...neverJoined].sort((a, b) => {
    const byName = a.fullName.localeCompare(b.fullName);
    if (byName !== 0) return byName;
    return String(a.joinTime).localeCompare(String(b.joinTime));
  });
}

function serviceActivityReport(filters) {
  return getDb()
    .prepare(SERVICE_ACTIVITY_SQL)
    .all(filters.from, filters.from, filters.to, filters.to, filters.serviceId, filters.serviceId)
    .map((row) => ({
      serviceId: Number(row.id),
      serviceName: row.name,
      duration: Number(row.duration),
      priority: row.priority,
      queueStatus: row.queue_status,
      joined: Number(row.joined),
      served: Number(row.served),
      left: Number(row.left_count),
      removed: Number(row.removed),
    }));
}

function minutesOrNull(value) {
  if (value === null || value === undefined) return null;
  return Math.round(Number(value));
}

function cancellationRate(canceled, joined) {
  if (!joined) return 0;
  return Math.round((Number(canceled) / Number(joined)) * 1000) / 10;
}

function statsFrom(row, serviceName, serviceId) {
  return {
    serviceId,
    serviceName,
    usersServed: Number(row.served),
    averageWaitMinutes: minutesOrNull(row.avg_wait),
    longestWaitMinutes: minutesOrNull(row.max_wait),
    cancellationRate: cancellationRate(row.canceled, row.joined),
  };
}

function usageStatsReport(filters) {
  const rows = getDb()
    .prepare(STATS_BY_SERVICE_SQL)
    .all(filters.from, filters.from, filters.to, filters.to, filters.serviceId, filters.serviceId)
    .map((row) => statsFrom(row, row.name, Number(row.id)));

  const overallRow = getDb().prepare(STATS_OVERALL_SQL).get(...filterParams(filters));
  return {
    rows,
    overall: statsFrom(overallRow, "Overall", null),
  };
}

module.exports = { participationReport, serviceActivityReport, usageStatsReport };
