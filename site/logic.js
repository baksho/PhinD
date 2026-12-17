"use strict";
// Pure date and filter rules, shared by the page and the tests.
const AOE_MS = 36 * 3600000; // a date is over everywhere once it has ended at UTC-12

function isPast(date, now) { return Date.parse(date + "T00:00:00Z") + AOE_MS <= now; }

// Stored status is what the source said when checked; a passed date overrides it.
function statusOf(item, now) {
  if (item.type === "conference") {
    if (item.deadline) return isPast(item.deadline, now) ? "closed" : "open";
    return "unknown";
  }
  if (item.deadline && isPast(item.deadline, now)) return "closed";
  return item.status;
}

function inRegion(item, region) {
  if (region === "all") return true;
  if (region === "europe") return item.region === "de" || item.region === "eu";
  return item.region === region;
}

function upcoming(items, now) {
  return items.flatMap((item) => [
    item.deadline && { item, date: item.deadline, what: item.deadline_label },
    item.opens && { item, date: item.opens, what: item.deadline_label && !item.deadline ? item.deadline_label : "Applications reopen" },
  ]).filter((r) => r && !isPast(r.date, now)).sort((a, b) => a.date.localeCompare(b.date));
}

if (typeof module !== "undefined") module.exports = { isPast, statusOf, inRegion, upcoming };
