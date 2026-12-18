"use strict";
// Pure date and filter rules, shared by the page and the tests.
const AOE_MS = 36 * 3600000; // a date is over everywhere once it has ended at UTC-12

function isPast(date, now) { return Date.parse(date + "T00:00:00Z") + AOE_MS <= now; }

// Stored status is what the source said when checked; a passed date overrides it.
function statusOf(item, now) {
  if (item.type === "conference") {
    // Open while an abstract or paper date is still ahead; "extra" dates are only information.
    const main = (item.deadlines || []).filter((d) => d.kind !== "extra");
    if (!main.length) return "unknown";
    return main.some((d) => !isPast(d.date, now)) ? "open" : "closed";
  }
  if (item.deadline && isPast(item.deadline, now)) return "closed";
  return item.status;
}

function inRegion(item, region) {
  if (region === "all") return true;
  if (region === "europe") return item.region === "de" || item.region === "eu";
  return item.region === region;
}

// Every dated deadline of an entry: a conference lists abstract, paper and extra dates.
const DEFAULT_LABEL = { abstract: "Abstract deadline", paper: "Full paper deadline" };
function deadlinesOf(item) {
  if (item.type === "conference") {
    return (item.deadlines || []).map((d) => ({ date: d.date, kind: d.kind, tz: d.tz, label: d.label || DEFAULT_LABEL[d.kind] || "Deadline" }));
  }
  return item.deadline ? [{ date: item.deadline, kind: "deadline", label: item.deadline_label }] : [];
}

function upcoming(items, now) {
  return items.flatMap((item) => [
    ...deadlinesOf(item).map((d) => ({ item, date: d.date, what: d.tz && item.type === "conference" ? `${d.label} (${d.tz})` : d.label })),
    item.opens && { item, date: item.opens, what: item.deadline_label && !item.deadline ? item.deadline_label : "Applications reopen" },
  ]).filter((r) => r && !isPast(r.date, now)).sort((a, b) => a.date.localeCompare(b.date));
}

if (typeof module !== "undefined") module.exports = { isPast, statusOf, inRegion, upcoming, deadlinesOf };
