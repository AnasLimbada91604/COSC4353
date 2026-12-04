const assert = require("node:assert/strict");
const { describe, test, beforeEach, afterEach } = require("node:test");
const { once } = require("events");
const createApp = require("../src/app");
const { getDb } = require("../src/db");
const { resetUsers } = require("../src/store/users");
const { resetServices } = require("../src/store/services");
const { send } = require("./http");

let server;
let base;

beforeEach(async () => {
  resetUsers();
  resetServices();
  getDb().exec("DELETE FROM queue_entry;");
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

function register(body) {
  return send(base, "/api/auth/register", {
    method: "POST",
    body: {
      fullName: "Queue Admin",
      email: "admin@queuesmart.edu",
      password: "password123",
      role: "admin",
      ...body,
    },
  });
}

function login(email, password) {
  return send(base, "/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
}

function addUser(id, fullName, email) {
  const db = getDb();
  db.prepare(
    "INSERT INTO user_credentials (id, email, password_hash, role) VALUES (?, ?, 'hash', 'user')"
  ).run(id, email);
  db.prepare("INSERT INTO user_profile (user_id, full_name) VALUES (?, ?)").run(id, fullName);
}

function queueIdFor(serviceId) {
  return getDb().prepare("SELECT id FROM queue WHERE service_id = ?").get(serviceId).id;
}

function addEntry({ serviceId, userId, position, joinTime, endedAt, status, endReason }) {
  getDb()
    .prepare(
      `INSERT INTO queue_entry
        (queue_id, user_id, position, priority, join_time, ended_at, status, end_reason)
       VALUES (?, ?, ?, 'Medium', ?, ?, ?, ?)`
    )
    .run(queueIdFor(serviceId), userId, position, joinTime, endedAt ?? null, status, endReason ?? null);
}

async function adminToken() {
  await register();
  const response = await login("admin@queuesmart.edu", "password123");
  assert.equal(response.status, 200);
  return response.body.token;
}

function seedVisits() {
  addUser(10, "Alex Student", "alex@queuesmart.edu");
  addUser(11, "Jordan Lee", "jordan@queuesmart.edu");
  addEntry({
    serviceId: 1,
    userId: 10,
    position: 1,
    joinTime: "2026-03-01T10:00:00.000Z",
    endedAt: "2026-03-01T10:20:00.000Z",
    status: "served",
  });
  addEntry({
    serviceId: 2,
    userId: 10,
    position: 1,
    joinTime: "2026-03-02T10:00:00.000Z",
    endedAt: "2026-03-02T10:05:00.000Z",
    status: "canceled",
    endReason: "left",
  });
  addEntry({
    serviceId: 1,
    userId: 11,
    position: 1,
    joinTime: "2026-04-01T10:00:00.000Z",
    endedAt: "2026-04-01T10:40:00.000Z",
    status: "served",
  });
  addEntry({
    serviceId: 1,
    userId: 11,
    position: 2,
    joinTime: "2026-04-02T10:00:00.000Z",
    endedAt: "2026-04-02T10:10:00.000Z",
    status: "canceled",
    endReason: "removed",
  });
}

// PDFKit writes text as hex, split wherever it adjusts the spacing between letters.
function pdfPlainText(buffer) {
  let text = "";
  for (const match of buffer.toString("latin1").matchAll(/<([0-9A-Fa-f]+)>/g)) {
    if (match[1].length % 2 === 0) {
      text += Buffer.from(match[1], "hex").toString("latin1");
    }
  }
  return text;
}

async function sendRaw(path, token) {
  const response = await fetch(base + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    disposition: response.headers.get("content-disposition"),
    text: body.toString("utf8"),
    body,
  };
}

describe("reports", () => {
  test("requires an admin", async () => {
    await register({ fullName: "Alex Student", email: "student@queuesmart.edu", role: "user" });
    const user = await login("student@queuesmart.edu", "password123");
    const paths = ["/api/reports/participation", "/api/reports/services", "/api/reports/stats"];

    for (const path of paths) {
      const anonymous = await send(base, path);
      const forbidden = await send(base, path, { token: user.body.token });
      assert.equal(anonymous.status, 401);
      assert.equal(forbidden.status, 403);
    }
  });

  test("lists every user and each queue they joined", async () => {
    const token = await adminToken();
    seedVisits();

    const response = await send(base, "/api/reports/participation", { token });
    assert.equal(response.status, 200);
    const alex = response.body.rows.filter((row) => row.email === "alex@queuesmart.edu");
    assert.deepEqual(
      alex.map((row) => [row.serviceName, row.outcome, row.waitMinutes]),
      [
        ["Academic Advising", "served", 20],
        ["Financial Aid", "left", 5],
      ]
    );
    const admin = response.body.rows.find((row) => row.email === "admin@queuesmart.edu");
    assert.equal(admin.fullName, "Queue Admin");
    assert.equal(admin.serviceName, null);
    assert.equal(admin.outcome, null);
  });

  test("filters participation by date range and service", async () => {
    const token = await adminToken();
    seedVisits();

    const response = await send(
      base,
      "/api/reports/participation?from=2026-04-01&to=2026-04-30&serviceId=1",
      { token }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.rows.map((row) => [row.fullName, row.outcome, row.waitMinutes]),
      [
        ["Jordan Lee", "served", 40],
        ["Jordan Lee", "removed", 10],
      ]
    );
    assert.equal(response.body.filters.serviceName, "Academic Advising");
    assert.equal(
      response.body.rows.some((row) => row.email === "admin@queuesmart.edu"),
      false
    );
  });

  test("counts joined, served, left, and removed entries per service", async () => {
    const token = await adminToken();
    seedVisits();

    const response = await send(base, "/api/reports/services?from=2026-03-01&to=2026-04-30", {
      token,
    });
    const byName = Object.fromEntries(response.body.rows.map((row) => [row.serviceName, row]));

    assert.equal(response.status, 200);
    assert.equal(byName["Academic Advising"].queueStatus, "open");
    assert.deepEqual(
      [byName["Academic Advising"].joined, byName["Academic Advising"].served, byName["Academic Advising"].left, byName["Academic Advising"].removed],
      [3, 2, 0, 1]
    );
    assert.deepEqual(
      [byName["Financial Aid"].joined, byName["Financial Aid"].served, byName["Financial Aid"].left, byName["Financial Aid"].removed],
      [1, 0, 1, 0]
    );
    assert.equal(byName.Registrar.joined, 0);
    assert.equal(byName.Registrar.queueStatus, "closed");
  });

  test("summarizes wait time and cancellation rate, including an overall row", async () => {
    const token = await adminToken();
    seedVisits();

    const response = await send(base, "/api/reports/stats", { token });
    const advising = response.body.rows.find((row) => row.serviceName === "Academic Advising");

    assert.equal(response.status, 200);
    assert.equal(advising.usersServed, 2);
    assert.equal(advising.averageWaitMinutes, 30);
    assert.equal(advising.longestWaitMinutes, 40);
    assert.equal(advising.cancellationRate, 33.3);
    assert.equal(response.body.overall.serviceName, "Overall");
    assert.equal(response.body.overall.usersServed, 2);
    assert.equal(response.body.overall.averageWaitMinutes, 30);
    assert.equal(response.body.overall.longestWaitMinutes, 40);
    assert.equal(response.body.overall.cancellationRate, 50);
  });

  test("exports a PDF with PDFKit", async () => {
    const token = await adminToken();
    seedVisits();

    const pdf = await sendRaw("/api/reports/stats?from=2026-03-01&to=2026-03-31&format=pdf", token);
    assert.equal(pdf.status, 200);
    assert.match(pdf.contentType, /application\/pdf/);
    assert.match(pdf.disposition, /queue-usage-statistics\.pdf/);
    const pdfText = pdfPlainText(pdf.body);
    assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
    assert.match(pdf.text, /PDFKit/);
    assert.match(pdfText, /Queue Usage Statistics/);
    assert.match(pdfText, /Academic Advising/);
    assert.match(pdfText, /From 2026-03-01 to 2026-03-31/);
  });

  test("rejects a bad date, a reversed range, an unknown format, and a missing service", async () => {
    const token = await adminToken();

    const badDate = await send(base, "/api/reports/services?from=March", { token });
    const reversed = await send(base, "/api/reports/stats?from=2026-05-01&to=2026-04-01", { token });
    const badFormat = await send(base, "/api/reports/participation?format=xml", { token });
    const missing = await send(base, "/api/reports/stats?serviceId=999", { token });

    assert.equal(badDate.status, 400);
    assert.equal(reversed.status, 400);
    assert.equal(badFormat.status, 400);
    assert.equal(missing.status, 404);
  });
});
