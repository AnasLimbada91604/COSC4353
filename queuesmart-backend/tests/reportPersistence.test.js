const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, test, beforeEach, after } = require("node:test");

// A real file on disk: these tests prove report data survives a restart, which :memory: can't show.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "queuesmart-reports-"));
process.env.DB_PATH = path.join(directory, "test.sqlite");

const createApp = require("../src/app");
const { closeDb } = require("../src/db");
const { resetUsers } = require("../src/store/users");
const { resetServices } = require("../src/store/services");
const { resetQueues } = require("../src/store/queues");
const { withServer, send } = require("./http");

after(() => {
    closeDb();
    fs.rmSync(directory, { recursive: true, force: true });
});

beforeEach(() => {
    resetUsers();
    resetServices();
    resetQueues(); // after resetServices: service 1 starts with 4 walk-ins in line
});

async function signIn(base, email, role = "user") {
    await send(base, "/api/auth/register", {
        method: "POST",
        body: { fullName: "Test User", email, password: "password123", role },
    });
    const response = await send(base, "/api/auth/login", {
        method: "POST",
        body: { email, password: "password123" },
    });
    return response.body.token;
}

// Runs the steps against a fresh app, then closes the database, like stopping the server.
async function runServer(steps) {
    const result = await withServer(createApp(), steps);
    closeDb();
    return result;
}

function report(base, token, name, query = "") {
    return send(base, `/api/reports/${name}${query}`, { token });
}

describe("report data after a server restart", () => {
    test("keeps served visits in all three reports", async () => {
        const { adminToken } = await runServer(async (base) => {
            const student = await signIn(base, "student@queuesmart.edu");
            const admin = await signIn(base, "admin@queuesmart.edu", "admin");
            await send(base, "/api/queue/join", { method: "POST", token: student, body: { serviceId: 1 } });
            // The student is #5 behind the 4 walk-ins, so 5 serves reach them.
            for (let i = 0; i < 5; i += 1) {
                await send(base, "/api/queue/1/serve", { method: "POST", token: admin });
            }
            return { adminToken: admin };
        });

        await runServer(async (base) => {
            const participation = await report(base, adminToken, "participation");
            const services = await report(base, adminToken, "services");
            const stats = await report(base, adminToken, "stats");

            const visit = participation.body.rows.find((row) => row.email === "student@queuesmart.edu");
            assert.equal(visit.serviceName, "Academic Advising");
            assert.equal(visit.outcome, "served");
            assert.notEqual(visit.endTime, null);

            const advising = services.body.rows.find((row) => row.serviceId === 1);
            assert.equal(advising.served, 5);
            assert.equal(advising.joined, 5);

            const advisingStats = stats.body.rows.find((row) => row.serviceId === 1);
            assert.equal(advisingStats.usersServed, 5);
            assert.equal(stats.body.overall.usersServed, 5);
        });
    });

    test("keeps left and removed visits with the right outcome", async () => {
        const { adminToken } = await runServer(async (base) => {
            const leaver = await signIn(base, "leaver@queuesmart.edu");
            const removed = await signIn(base, "removed@queuesmart.edu");
            const admin = await signIn(base, "admin@queuesmart.edu", "admin");

            await send(base, "/api/queue/join", { method: "POST", token: leaver, body: { serviceId: 1 } });
            await send(base, "/api/queue/join", { method: "POST", token: removed, body: { serviceId: 1 } });
            await send(base, "/api/queue/leave", { method: "POST", token: leaver });

            const line = await send(base, "/api/queue/1", { token: admin });
            const entry = line.body.queue.find((e) => e.name === "removed@queuesmart.edu");
            const deleted = await send(base, `/api/queue/1/entries/${entry.id}`, { method: "DELETE", token: admin });
            assert.equal(deleted.status, 200);

            return { adminToken: admin };
        });

        await runServer(async (base) => {
            const participation = await report(base, adminToken, "participation");
            const outcomeOf = (email) => participation.body.rows.find((row) => row.email === email).outcome;
            assert.equal(outcomeOf("leaver@queuesmart.edu"), "left");
            assert.equal(outcomeOf("removed@queuesmart.edu"), "removed");

            const services = await report(base, adminToken, "services");
            const advising = services.body.rows.find((row) => row.serviceId === 1);
            assert.equal(advising.left, 1);
            assert.equal(advising.removed, 1);

            // 2 of the 6 people who joined Academic Advising were canceled.
            const stats = await report(base, adminToken, "stats", "?serviceId=1");
            assert.equal(stats.body.overall.cancellationRate, 33.3);
        });
    });

    test("keeps a service an admin created and a queue an admin closed", async () => {
        const { adminToken, tutoringId } = await runServer(async (base) => {
            const admin = await signIn(base, "admin@queuesmart.edu", "admin");
            const created = await send(base, "/api/services", {
                method: "POST",
                token: admin,
                body: { name: "Tutoring", description: "Homework help", duration: 30, priority: "Low" },
            });
            assert.equal(created.status, 201);
            await send(base, "/api/services/1", { method: "PATCH", token: admin, body: { isOpen: false } });
            return { adminToken: admin, tutoringId: created.body.service.id };
        });

        await runServer(async (base) => {
            const services = await report(base, adminToken, "services");
            const tutoring = services.body.rows.find((row) => row.serviceName === "Tutoring");
            assert.equal(tutoring.duration, 30);
            assert.equal(tutoring.priority, "Low");
            assert.equal(tutoring.joined, 0);

            const advising = services.body.rows.find((row) => row.serviceId === 1);
            assert.equal(advising.queueStatus, "closed");

            const onlyTutoring = await report(base, adminToken, "services", `?serviceId=${tutoringId}`);
            assert.deepEqual(onlyTutoring.body.rows.map((row) => row.serviceName), ["Tutoring"]);
            assert.equal(onlyTutoring.body.filters.serviceName, "Tutoring");
        });
    });

    test("filters saved visits by service and date after a restart", async () => {
        const { adminToken } = await runServer(async (base) => {
            const advisingStudent = await signIn(base, "advising@queuesmart.edu");
            const aidStudent = await signIn(base, "aid@queuesmart.edu");
            const admin = await signIn(base, "admin@queuesmart.edu", "admin");
            await send(base, "/api/queue/join", { method: "POST", token: advisingStudent, body: { serviceId: 1 } });
            await send(base, "/api/queue/join", { method: "POST", token: aidStudent, body: { serviceId: 2 } });
            return { adminToken: admin };
        });

        await runServer(async (base) => {
            const aidOnly = await report(base, adminToken, "participation", "?serviceId=2");
            assert.deepEqual(aidOnly.body.rows.map((row) => row.email), ["aid@queuesmart.edu"]);
            assert.equal(aidOnly.body.rows[0].outcome, "waiting");

            const today = new Date().toISOString().slice(0, 10);
            const todayVisits = await report(base, adminToken, "participation", `?from=${today}&to=${today}`);
            assert.equal(todayVisits.body.rows.length, 2);

            const future = await report(base, adminToken, "participation", "?from=2099-01-01");
            assert.deepEqual(future.body.rows, []);
        });
    });

    test("still exports the saved report as a PDF", async () => {
        const { adminToken } = await runServer(async (base) => {
            const admin = await signIn(base, "admin@queuesmart.edu", "admin");
            await send(base, "/api/queue/1/serve", { method: "POST", token: admin });
            return { adminToken: admin };
        });

        await runServer(async (base) => {
            const response = await fetch(`${base}/api/reports/stats?format=pdf`, {
                headers: { Authorization: `Bearer ${adminToken}` },
            });
            assert.equal(response.status, 200);
            assert.equal(response.headers.get("content-type"), "application/pdf");
            const bytes = Buffer.from(await response.arrayBuffer());
            assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
        });
    });

    test("a regular user still can't read reports after a restart", async () => {
        const { userToken } = await runServer(async (base) => ({
            userToken: await signIn(base, "student@queuesmart.edu"),
        }));

        await runServer(async (base) => {
            const response = await report(base, userToken, "participation");
            assert.equal(response.status, 403);
        });
    });
});
