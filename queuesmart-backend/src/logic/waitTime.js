const { recentServedEntries } = require("../store/queues");

const ALMOST_READY_POSITION = 2;
const MS_PER_MINUTE = 60 * 1000;

// Smart estimate settings.
const HISTORY_SAMPLE_SIZE = 20; // how many recent service times to average
const MIN_HISTORY_SAMPLES = 5; // fewer than this and we use the admin's configured duration
const MAX_SERVICE_MINUTES = 480; // longest duration a service can have; longer gaps are breaks, not service

const ESTIMATE_SOURCE = { HISTORY: "history", CONFIGURED: "configured" };

function estimateWaitMinutes(position, minutesPerPerson) {
  if (!Number.isInteger(position) || position < 1) {
    throw new RangeError("Position must be a whole number of 1 or more.");
  }
  if (!Number.isFinite(minutesPerPerson) || minutesPerPerson <= 0) {
    throw new RangeError("Minutes per person must be greater than 0.");
  }
  return position * minutesPerPerson;
}

function estimateServeAt(position, minutesPerPerson, now = new Date()) {
  const minutes = estimateWaitMinutes(position, minutesPerPerson);
  return new Date(now.getTime() + minutes * MS_PER_MINUTE);
}

function getQueueStatus(position) {
  return position <= ALMOST_READY_POSITION ? "almost-ready" : "waiting";
}

// How long each person actually took at the desk, from served entries in the order they were served.
// A person's time starts when the desk was free for them: when the previous person was served,
// or when they joined if the line was empty, so idle time with nobody waiting isn't counted.
function measureServiceTimes(servedEntries) {
  const times = [];
  for (let i = 1; i < servedEntries.length; i += 1) {
    const deskFreeAt = Math.max(
      Date.parse(servedEntries[i - 1].endedAt),
      Date.parse(servedEntries[i].joinedAt),
    );
    const minutes = (Date.parse(servedEntries[i].endedAt) - deskFreeAt) / MS_PER_MINUTE;
    if (Number.isFinite(minutes) && minutes >= 0 && minutes <= MAX_SERVICE_MINUTES) {
      times.push(minutes);
    }
  }
  return times;
}

// Average real minutes per person, rounded to a whole minute (at least 1),
// or null when there isn't enough history to trust yet.
function averageServiceMinutes(servedEntries) {
  const times = measureServiceTimes(servedEntries).slice(-HISTORY_SAMPLE_SIZE);
  if (times.length < MIN_HISTORY_SAMPLES) return null;
  const average = times.reduce((sum, minutes) => sum + minutes, 0) / times.length;
  return Math.max(1, Math.round(average));
}

// The minutes-per-person figure every wait estimate uses: learned from the service's recent
// history when there is enough of it, otherwise the duration the admin configured.
function minutesPerPersonFor(service) {
  // One extra entry, because N service times need N + 1 served people to measure.
  const served = recentServedEntries(service.id, HISTORY_SAMPLE_SIZE + 1);
  const learned = averageServiceMinutes(served);
  if (learned === null) {
    return { minutesPerPerson: service.duration, source: ESTIMATE_SOURCE.CONFIGURED };
  }
  return { minutesPerPerson: learned, source: ESTIMATE_SOURCE.HISTORY };
}

module.exports = {
  ALMOST_READY_POSITION,
  HISTORY_SAMPLE_SIZE,
  MIN_HISTORY_SAMPLES,
  MAX_SERVICE_MINUTES,
  ESTIMATE_SOURCE,
  estimateWaitMinutes,
  estimateServeAt,
  getQueueStatus,
  measureServiceTimes,
  averageServiceMinutes,
  minutesPerPersonFor,
};
