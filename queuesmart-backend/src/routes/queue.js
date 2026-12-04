const express = require("express");
const { withTransaction } = require("../db");
const { validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/authenticate");
const { serviceId, moveDirection, entryPriority, moveDirections, priorityOptions } = require("../validation/rules");
const { findService, listServices } = require("../store/services");
const {ENTRY_STATUS, findActiveEntry, findLatestEntry, joinQueue, leaveQueue, serveNext, getQueue, removeEntry, moveEntry, setEntryPriority,} = require("../store/queues");
const {
  estimateWaitMinutes,
  estimateServeAt,
  getQueueStatus,
  minutesPerPersonFor,
} = require("../logic/waitTime");
const { findById } = require("../store/users");
const { notifyJoined, notifyAlmostServed } = require("../logic/notifications");

const router = express.Router();

router.use(authenticate);

function buildStatus(found, now = new Date()) {
  const service = findService(found.serviceId);
  const { minutesPerPerson, source } = minutesPerPersonFor(service);
  return {
    inQueue: true,
    service: { id: service.id, name: service.name, description: service.description },
    position: found.position,
    minutesPerPerson,
    estimatedWaitMinutes: estimateWaitMinutes(found.position, minutesPerPerson),
    estimatedServeAt: estimateServeAt(found.position, minutesPerPerson, now).toISOString(),
    estimateSource: source,
    status: getQueueStatus(found.position),
    joinedAt: found.entry.joinedAt,
    updatedAt: now.toISOString(),
  };
}

// admin view needed for qm screen
function adminQueueView(service) {
  const { minutesPerPerson } = minutesPerPersonFor(service);
  const queue = getQueue(service.id).map((entry, index) => {
    const user = entry.userId === null ? null : findById(entry.userId);
    return {
      id: entry.id,
      name: user ? user.email : `Walk-in #${entry.id}`,
      priority: entry.priority,
      joinedAt: entry.joinedAt,
      position: index + 1,
    };
  });
  return {
    service: { id: service.id, name: service.name, duration: service.duration },
    minutesPerPerson,
    queue,
  };
}

router.get("/status", (req, res) => {
  const found = findActiveEntry(req.user.id);
  if (found) {
    return res.json(buildStatus(found));
  }

  const latest = findLatestEntry(req.user.id);
  if (latest && latest.status === ENTRY_STATUS.SERVED) {
    const service = findService(latest.serviceId);
    return res.json({
      inQueue: false,
      status: "served",
      service: { id: service.id, name: service.name },
      servedAt: latest.endedAt,
    });
  }
  // Tell the user an admin took them out of line, so their screen doesn't just go blank.
  if (latest && latest.endReason === "removed") {
    const service = findService(latest.serviceId);
    return res.json({
      inQueue: false,
      status: "removed",
      service: { id: service.id, name: service.name },
      removedAt: latest.endedAt,
    });
  }
  return res.json({ inQueue: false });
});

// What a signed-in user can join. /api/services stays admin-only.
router.get("/services", (req, res) => {
  res.json({ services: listServices() });
});

// admin: everyone waiting for one service, in served order

router.get("/:serviceId/estimate", (req, res) => {
  const service = findService(req.params.serviceId);
  if (!service) {
    return res.status(404).json({ message: "Service not found." });
  }
  const peopleInLine = getQueue(service.id).length;
  const { minutesPerPerson, source } = minutesPerPersonFor(service);
  return res.json({
    serviceId: service.id,
    isOpen: service.isOpen,
    peopleInLine,
    minutesPerPerson,
    estimatedWaitMinutes: estimateWaitMinutes(peopleInLine + 1, minutesPerPerson),
    estimateSource: source,
  });
});

router.get("/:serviceId", requireRole("admin"), (req, res) => {
  const service = findService(req.params.serviceId);
  if (!service) {
    return res.status(404).json({ message: "Service not found." });
  }
  return res.json(adminQueueView(service));
});

router.post("/join", validate({ serviceId }), (req, res) => {
  const service = findService(req.body.serviceId);
  if (!service) {
    return res.status(404).json({ message: "Service not found." });
  }
  if (!service.isOpen) {
    return res.status(409).json({ message: "That queue is closed right now." });
  }
  if (findActiveEntry(req.user.id)) {
    return res.status(409).json({ message: "You can be in one queue at a time." });
  }

  // Saved together, so a failed notification can't leave a half-finished join behind.
  const { status, notifications } = withTransaction(() => {
    const entry = joinQueue(req.user.id, service);
    const entryStatus = buildStatus(entry);
    return {
      status: entryStatus,
      notifications: [
        notifyJoined({
          userId: req.user.id,
          entryId: entry.entry.id,
          service,
          position: entry.position,
          estimatedWaitMinutes: entryStatus.estimatedWaitMinutes,
        }),
        ...notifyAlmostServed(service),
      ].filter((notification) => notification.userId === req.user.id),
    };
  });
  return res.status(201).json({ ...status, notifications });
});

router.post("/leave", (req, res) => {
  const entry = withTransaction(() => {
    const left = leaveQueue(req.user.id);
    if (left) {
      notifyAlmostServed(findService(left.serviceId));
    }
    return left;
  });
  if (!entry) {
    return res.status(404).json({ message: "You are not in a queue." });
  }
  return res.json({ inQueue: false });
});

router.post("/:serviceId/serve", requireRole("admin"), (req, res) => {
  const service = findService(req.params.serviceId);
  if (!service) {
    return res.status(404).json({ message: "Service not found." });
  }
  // Same transaction as the serve, so a failed notification can't leave the line changed
  // while the admin sees an error and serves the next person by mistake.
  const served = withTransaction(() => {
    const next = serveNext(service.id);
    if (next) notifyAlmostServed(service);
    return next;
  });
  if (!served) {
    return res.status(409).json({ message: "No one is waiting." });
  }
  return res.json({ served });
});
// for qm screen, take someone out of line (recorded as a no-show for real users)
router.delete("/:serviceId/entries/:entryId", requireRole("admin"), (req, res) => {
    const service = findService(req.params.serviceId);
    if (!service) {
      return res.status(404).json({ message: "Service not found." });
    }
    const removed = withTransaction(() => {
      const entry = removeEntry(service.id, req.params.entryId);
      if (entry) notifyAlmostServed(service);
      return entry;
    });
    if (!removed) {
      return res.status(404).json({ message: "That person is not in this queue." });
    }
    return res.json(adminQueueView(service));
  });
// for qm screen, move someone up or down one spot
router.patch(
  "/:serviceId/entries/:entryId/move",
  requireRole("admin"),
  validate({ direction: moveDirection }),
  (req, res) => {
    if (!moveDirections.includes(req.body.direction)) {
      return res.status(400).json({
        errors: [{ field: "direction", message: `Direction must be one of: ${moveDirections.join(", ")}.` }],
      });
    }
    const service = findService(req.params.serviceId);
    if (!service) {
      return res.status(404).json({ message: "Service not found." });
    }
    const result = withTransaction(() => {
      const moved = moveEntry(service.id, req.params.entryId, req.body.direction);
      if (!moved.error) notifyAlmostServed(service);
      return moved;
    });
    if (result.error === "not-found") {
      return res.status(404).json({ message: "That person is not in this queue." });
    }
    if (result.error === "at-end") {
      return res.status(409).json({ message: `Can't move ${req.body.direction} any further.` });
    }
    return res.json(adminQueueView(service));
  }
);

// for qm screen, change someone's priority; they're re-placed in line to match
router.patch(
    "/:serviceId/entries/:entryId/priority",
    requireRole("admin"),
    validate({ priority: entryPriority }),
    (req, res) => {
      if (!priorityOptions.includes(req.body.priority)) {
        return res.status(400).json({
          errors: [{ field: "priority", message: `Priority must be one of: ${priorityOptions.join(", ")}.` }],
        });
      }
      const service = findService(req.params.serviceId);
      if (!service) {
        return res.status(404).json({ message: "Service not found." });
      }
      const updated = withTransaction(() => {
        const entry = setEntryPriority(service.id, req.params.entryId, req.body.priority);
        if (entry) notifyAlmostServed(service);
        return entry;
      });
      if (!updated) {
        return res.status(404).json({ message: "That person is not in this queue." });
      }
      return res.json(adminQueueView(service));
    }
);

module.exports = router;
