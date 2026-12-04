const express = require("express");
const { authenticate, requireRole } = require("../middleware/authenticate");
const { findService } = require("../store/services");
const { participationReport, serviceActivityReport, usageStatsReport } = require("../store/reports");
const { REPORTS, toPdf } = require("../logic/reportExport");

const router = express.Router();

router.use(authenticate, requireRole("admin"));

function parseDay(value, endOfDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  if (endOfDay) utc.setUTCHours(23, 59, 59, 999);
  return utc.toISOString();
}

function parseFilters(query) {
  const errors = [];
  let from = null;
  let to = null;
  let serviceId = null;

  if (query.from !== undefined && String(query.from).trim() !== "") {
    from = parseDay(String(query.from).trim(), false);
    if (!from) errors.push("from must be a real date in YYYY-MM-DD form.");
  }
  if (query.to !== undefined && String(query.to).trim() !== "") {
    to = parseDay(String(query.to).trim(), true);
    if (!to) errors.push("to must be a real date in YYYY-MM-DD form.");
  }
  if (from && to && from > to) {
    errors.push("The start date must be on or before the end date.");
  }

  if (query.serviceId !== undefined && String(query.serviceId).trim() !== "") {
    const raw = String(query.serviceId).trim();
    if (!/^[1-9]\d*$/.test(raw)) {
      errors.push("serviceId must be a positive whole number.");
    } else {
      serviceId = Number(raw);
    }
  }

  const format = String(query.format || "json").trim().toLowerCase();
  if (!["json", "pdf"].includes(format)) {
    errors.push("format must be json or pdf.");
  }

  return {
    errors,
    format,
    filters: {
      from,
      to,
      serviceId,
      fromLabel: from ? String(query.from).trim() : null,
      toLabel: to ? String(query.to).trim() : null,
    },
  };
}

function sendFile(res, filename, contentType, body) {
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(body);
}

function handle(reportKey, build) {
  return async (req, res, next) => {
    try {
      const parsed = parseFilters(req.query);
      if (parsed.errors.length > 0) {
        return res.status(400).json({ message: parsed.errors[0], errors: parsed.errors });
      }

      const { filters, format } = parsed;
      let serviceName = null;
      if (filters.serviceId !== null) {
        const service = findService(filters.serviceId);
        if (!service) {
          return res.status(404).json({ message: "Service not found." });
        }
        serviceName = service.name;
      }

      const result = build(filters);
      const rows = result.rows || result;
      const overall = result.overall || null;
      const fileRows = overall ? [...rows, overall] : rows;
      const described = {
        from: filters.fromLabel,
        to: filters.toLabel,
        serviceId: filters.serviceId,
        serviceName,
      };

      if (format === "pdf") {
        const pdf = await toPdf(reportKey, fileRows, described);
        return sendFile(res, `${REPORTS[reportKey].filename}.pdf`, "application/pdf", pdf);
      }

      const body = { report: reportKey, filters: described, rows };
      if (overall) body.overall = overall;
      return res.json(body);
    } catch (error) {
      return next(error);
    }
  };
}

router.get("/participation", handle("participation", participationReport));
router.get("/services", handle("services", serviceActivityReport));
router.get("/stats", handle("stats", usageStatsReport));

module.exports = router;
