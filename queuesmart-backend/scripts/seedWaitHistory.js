// Demo helper: gives one service a recent history of served walk-ins, so the smart
// wait-time estimate has real data to learn from.
// Usage: npm run demo:history -- [serviceId=1] [minutesPerPerson=8]
const { withTransaction } = require("../src/db");
const { findService } = require("../src/store/services");
const { HISTORY_SAMPLE_SIZE, MAX_SERVICE_MINUTES, minutesPerPersonFor } = require("../src/logic/waitTime");

const MS_PER_MINUTE = 60 * 1000;
const serviceId = Number(process.argv[2] ?? 1);
const minutesPerPerson = Number(process.argv[3] ?? 8);

const service = findService(serviceId);
if (!service) {
  console.error(`No service with id ${process.argv[2]}.`);
  process.exit(1);
}
if (!Number.isInteger(minutesPerPerson) || minutesPerPerson < 1 || minutesPerPerson > MAX_SERVICE_MINUTES) {
  console.error(`Minutes per person must be a whole number from 1 to ${MAX_SERVICE_MINUTES}.`);
  process.exit(1);
}

const before = minutesPerPersonFor(service);

// Enough served people for a full sample, the last one served a minute ago.
const count = HISTORY_SAMPLE_SIZE + 1;
const lastServed = Date.now() - MS_PER_MINUTE;
const firstServed = lastServed - (count - 1) * minutesPerPerson * MS_PER_MINUTE;
const joinedAt = new Date(firstServed - 30 * MS_PER_MINUTE).toISOString();

withTransaction((db) => {
  const insert = db.prepare(`
    INSERT INTO queue_entry (queue_id, position, priority, join_time, ended_at, status)
    SELECT id, 1, ?, ?, ?, 'served' FROM queue WHERE service_id = ?
  `);
  for (let i = 0; i < count; i += 1) {
    const endedAt = new Date(firstServed + i * minutesPerPerson * MS_PER_MINUTE).toISOString();
    insert.run(service.priority, joinedAt, endedAt, service.id);
  }
});

const after = minutesPerPersonFor(service);
console.log(`${service.name}: configured for ${service.duration} min per person.`);
console.log(`Before: ${before.minutesPerPerson} min per person (${before.source}).`);
console.log(`After:  ${after.minutesPerPerson} min per person (${after.source}), from ${count} served walk-ins.`);
