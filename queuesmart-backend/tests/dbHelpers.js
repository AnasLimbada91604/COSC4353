const { getDb } = require("../src/db");

// A bare account, so queue_entry and notification rows have a real user to point at.
function addUser(id) {
  getDb()
    .prepare(
      "INSERT INTO user_credentials (id, email, password_hash, role) VALUES (?, ?, 'hash', 'user')",
    )
    .run(id, `user${id}@queuesmart.edu`);
}

// A finished visit with exact times, so wait-time history can be set up directly.
function addServedEntry(serviceId, joinedAt, endedAt, status = "served") {
  const endReason = status === "canceled" ? "left" : null;
  getDb()
    .prepare(`
      INSERT INTO queue_entry (queue_id, position, priority, join_time, ended_at, status, end_reason)
      SELECT id, 1, 'Medium', ?, ?, ?, ? FROM queue WHERE service_id = ?
    `)
    .run(joinedAt, endedAt, status, endReason, serviceId);
}

// `count` people served `minutesApart` minutes apart at one service, all already waiting
// at the start, with the last one served `endingMinutesAgo` minutes before now.
function addServedHistory(serviceId, count, minutesApart, endingMinutesAgo = 0) {
  const last = Date.now() - endingMinutesAgo * 60 * 1000;
  const first = last - (count - 1) * minutesApart * 60 * 1000;
  const joinedAt = new Date(first - 60 * 60 * 1000).toISOString();
  for (let i = 0; i < count; i += 1) {
    addServedEntry(serviceId, joinedAt, new Date(first + i * minutesApart * 60 * 1000).toISOString());
  }
}

module.exports = { addUser, addServedEntry, addServedHistory };
