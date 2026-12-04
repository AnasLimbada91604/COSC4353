const PDFDocument = require("pdfkit");

const REPORTS = {
  participation: {
    title: "User Participation Report",
    filename: "user-participation",
    columns: [
      { key: "fullName", title: "Full Name", width: 90 },
      { key: "email", title: "Email", width: 150 },
      { key: "serviceName", title: "Service", width: 110 },
      { key: "joinTime", title: "Join Time", width: 120 },
      { key: "endTime", title: "End Time", width: 120 },
      { key: "outcome", title: "Outcome", width: 62 },
      { key: "waitMinutes", title: "Wait Time (minutes)", width: 60 },
    ],
  },
  services: {
    title: "Service Activity Report",
    filename: "service-activity",
    columns: [
      { key: "serviceName", title: "Service", width: 150 },
      { key: "duration", title: "Duration (minutes)", width: 80 },
      { key: "priority", title: "Priority", width: 70 },
      { key: "queueStatus", title: "Queue Status", width: 80 },
      { key: "joined", title: "Joined", width: 60 },
      { key: "served", title: "Served", width: 60 },
      { key: "left", title: "Left", width: 60 },
      { key: "removed", title: "Removed", width: 70 },
    ],
  },
  stats: {
    title: "Queue Usage Statistics",
    filename: "queue-usage-statistics",
    columns: [
      { key: "serviceName", title: "Service", width: 180 },
      { key: "usersServed", title: "Users Served", width: 90 },
      { key: "averageWaitMinutes", title: "Average Wait (minutes)", width: 140 },
      { key: "longestWaitMinutes", title: "Longest Wait (minutes)", width: 140 },
      { key: "cancellationRate", title: "Cancellation Rate", width: 110 },
    ],
  },
};

function blank(value) {
  return value === null || value === undefined ? "" : value;
}

function describeFilters(filters) {
  const from = filters.from || "any date";
  const to = filters.to || "any date";
  const service = filters.serviceName || "All services";
  return `From ${from} to ${to}. Service: ${service}.`;
}

function exportRows(reportKey, rows) {
  const columns = REPORTS[reportKey].columns;
  return rows.map((row) => {
    const copy = {};
    for (const column of columns) {
      let value = row[column.key];
      if (reportKey === "stats" && column.key === "cancellationRate" && value !== null && value !== undefined) {
        value = `${value}%`;
      }
      copy[column.key] = blank(value);
    }
    return copy;
  });
}

function cellText(value) {
  return value === null || value === undefined || value === "" ? "-" : String(value);
}

function drawRow(doc, columns, values, y, bold) {
  let x = doc.page.margins.left;
  doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9);
  columns.forEach((column, index) => {
    doc.text(cellText(values[index]), x, y, {
      width: column.width - 6,
      height: 14,
      ellipsis: true,
      lineBreak: false,
    });
    x += column.width;
  });
}

function toPdf(reportKey, rows, filters) {
  const report = REPORTS[reportKey];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margin: 40,
      size: "LETTER",
      layout: "landscape",
      compress: false,
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const printableBottom = doc.page.height - doc.page.margins.bottom;
    let y = doc.page.margins.top;

    doc.font("Helvetica-Bold").fontSize(16).text(report.title, doc.page.margins.left, y);
    y += 24;
    doc.font("Helvetica").fontSize(10).text(describeFilters(filters), doc.page.margins.left, y, {
      width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
    });
    y += 28;

    function header() {
      drawRow(doc, report.columns, report.columns.map((column) => column.title), y, true);
      y += 18;
    }

    header();
    const records = exportRows(reportKey, rows);
    if (records.length === 0) {
      doc.font("Helvetica").fontSize(10).text("No matching records.", doc.page.margins.left, y);
    } else {
      for (const record of records) {
        if (y > printableBottom - 16) {
          doc.addPage();
          y = doc.page.margins.top;
          header();
        }
        const values = report.columns.map((column) => record[column.key]);
        const bold = reportKey === "stats" && record.serviceName === "Overall";
        drawRow(doc, report.columns, values, y, bold);
        y += 16;
      }
    }

    doc.end();
  });
}

module.exports = { REPORTS, toPdf };
