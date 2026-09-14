const eventDateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  // Event dates are calendar dates stored as UTC midnight.
  timeZone: "UTC",
});

export function formatEventDate(date: Date): string {
  return eventDateFormatter.format(date);
}

export function roleLabel(role: "ADMIN" | "TEAM_MEMBER"): string {
  return role === "ADMIN" ? "Admin" : "Team member";
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}
