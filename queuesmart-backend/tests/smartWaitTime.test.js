const assert = require("node:assert/strict");
const { describe, test, beforeEach, afterEach } = require("node:test");
const { once } = require("events");
const createApp = require("../src/app");
const { resetUsers } = require("../src/store/users");
const { resetServices, findService } = require("../src/store/services");
const { resetQueues } = require("../src/store/queues");
const { resetNotifications } = require("../src/store/notifications");
const {
  ESTIMATE_SOURCE,
  measureServiceTimes,
  averageServiceMinutes,
  minutesPerPersonFor,
} = require("../src/logic/waitTime");
const { addServedEntry, addServedHistory } = require("./dbHelpers");
const { send } = require("./http");

const START = Date.parse("2026-11-20T15:00:00.000Z");
const at = (minutes) => new Date(START + minutes * 60 * 1000).toISOString();

// Everyone already waiting at the start, then served at the given minute marks.
function servedAt(...minuteMarks) {
  return minuteMarks.map((minute) => ({ joinedAt: at(-60), endedAt: at(minute) }));
}

beforeEach(() => {
  resetUsers();
  resetServices();
  resetQueues();
  resetNotifications();
});

describe("measuring real service times", () => {
  test("measures the time between one person being served and the next", () => {
    assert.deepEqual(measureServiceTimes(servedAt(0, 10, 18, 30)), [10, 8, 12]);
  });

  test("doesn't count idle time when nobody was waiting", () => {
    // The second person joined 30 minutes after the first was served, then took 8 minutes.
    const entries = [
      { joinedAt: at(-60), endedAt: at(0) },
      { joinedAt: at(30), endedAt: at(38) },
    ];
    assert.deepEqual(measureServiceTimes(entries), [8]);
  });

  test("skips gaps longer than any service can take, like closing overnight", () => {
    assert.deepEqual(measureServiceTimes(servedAt(0, 10, 10 + 16 * 60, 10 + 16 * 60 + 9)), [10, 9]);
  });

  test("needs at least two served people to measure anything", () => {
    assert.deepEqual(measureServiceTimes([]), []);
    assert.deepEqual(measureServiceTimes(servedAt(0)), []);
  });
});

describe("averaging service times", () => {
  test("averages the measured times", () => {
    assert.equal(averageServiceMinutes(servedAt(0, 10, 18, 30, 40, 50)), 10);
  });

  test("returns null with fewer than 5 measured times", () => {
    assert.equal(averageServiceMinutes(servedAt(0, 8, 16, 24, 32)), null);
    assert.equal(averageServiceMinutes(servedAt(0, 8, 16, 24, 32, 40)), 8);
  });

  test("rounds to a whole minute and never goes below 1", () => {
    assert.equal(averageServiceMinutes(servedAt(0, 7, 14, 22, 29, 37)), 7);
    assert.equal(averageServiceMinutes(servedAt(0, 0.1, 0.2, 0.3, 0.4, 0.5)), 1);
  });

  test("uses only the 20 most recent times", () => {
    // Ten slow 30-minute visits, then twenty quick 5-minute ones.
    const slow = Array.from({ length: 11 }, (_, i) => i * 30);
    const fast = Array.from({ length: 20 }, (_, i) => 300 + (i + 1) * 5);
    assert.equal(averageServiceMinutes(servedAt(...slow, ...fast)), 5);
  });
});

describe("minutes per person for a service", () => {
  test("uses the configured duration when nobody has been served yet", () => {
    assert.deepEqual(minutesPerPersonFor(findService(1)), {
      minutesPerPerson: 15,
      source: ESTIMATE_SOURCE.CONFIGURED,
    });
  });

  test("keeps using the configured duration until there are 5 measured times", () => {
    addServedHistory(1, 5, 8);
    assert.equal(minutesPerPersonFor(findService(1)).source, ESTIMATE_SOURCE.CONFIGURED);

    addServedHistory(1, 1, 8, -8);
    assert.deepEqual(minutesPerPersonFor(findService(1)), {
      minutesPerPerson: 8,
      source: ESTIMATE_SOURCE.HISTORY,
    });
  });

  test("learns from the most recent visits, not older ones", () => {
    addServedHistory(1, 10, 30, 200);
    addServedHistory(1, 21, 6);
    assert.equal(minutesPerPersonFor(findService(1)).minutesPerPerson, 6);
  });

  test("ignores people who left and visits at other services", () => {
    addServedHistory(2, 10, 40);
    addServedHistory(1, 6, 9, 60);
    addServedEntry(1, at(-60), new Date().toISOString(), "canceled");
    assert.equal(minutesPerPersonFor(findService(1)).minutesPerPerson, 9);
  });
});

describe("smart estimates through the API", () => {
  let server;
  let base;

  beforeEach(async () => {
    server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  async function signIn(email, role = "user") {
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

  test("queue status uses the learned time once there is enough history", async () => {
    // Academic Advising is set to 15 minutes but has really been taking 8.
    addServedHistory(1, 6, 8);
    const token = await signIn("student@queuesmart.edu");
    await send(base, "/api/queue/join", { method: "POST", token, body: { serviceId: 1 } });

    const status = await send(base, "/api/queue/status", { token });
    assert.equal(status.body.position, 5);
    assert.equal(status.body.minutesPerPerson, 8);
    assert.equal(status.body.estimatedWaitMinutes, 40);
    assert.equal(status.body.estimateSource, "history");
  });

  test("the join estimate uses the learned time too", async () => {
    addServedHistory(1, 6, 8);
    const token = await signIn("student@queuesmart.edu");

    const response = await send(base, "/api/queue/1/estimate", { token });
    assert.equal(response.body.peopleInLine, 4);
    assert.equal(response.body.minutesPerPerson, 8);
    assert.equal(response.body.estimatedWaitMinutes, 40);
    assert.equal(response.body.estimateSource, "history");
  });

  test("the joined notification quotes the learned estimate", async () => {
    addServedHistory(1, 6, 8);
    const token = await signIn("student@queuesmart.edu");

    const joined = await send(base, "/api/queue/join", { method: "POST", token, body: { serviceId: 1 } });
    assert.match(joined.body.notifications[0].message, /estimated wait of 40 min/);
  });

  test("learns from people the admin actually serves", async () => {
    const adminToken = await signIn("admin@queuesmart.edu", "admin");
    const token = await signIn("student@queuesmart.edu");

    // Financial Aid starts with 7 walk-ins; serving 6 of them back to back gives 5 measured times.
    for (let i = 0; i < 6; i += 1) {
      await send(base, "/api/queue/2/serve", { method: "POST", token: adminToken });
    }
    const response = await send(base, "/api/queue/2/estimate", { token });

    assert.equal(findService(2).duration, 20);
    assert.equal(response.body.estimateSource, "history");
    assert.equal(response.body.minutesPerPerson, 1);
    assert.equal(response.body.estimatedWaitMinutes, 2);
  });
});
