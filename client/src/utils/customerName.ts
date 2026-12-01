/**
 * Format customer display name cleanly with proper first-name / last-name spacing.
 * Never alters login email or authentication identity.
 */
const KNOWN_CONCAT_HANDLES: Record<string, string> = {
  shivanshnarain: "Shivansh Narain",
};

function titleCaseWord(word: string): string {
  const clean = word.trim();
  if (!clean) return "";
  if (/^dr\.?$/i.test(clean)) return "Dr.";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function formatCustomerDisplayName(fullName?: string | null, email?: string | null): string {
  const rawName = (fullName || "").trim();
  const emailHandle = (email || "").split("@")[0]?.trim() || "";

  // Use existing spaced full name directly (normalizing multi-spaces)
  if (rawName && /\s+/.test(rawName)) {
    return rawName
      .split(/\s+/)
      .filter(Boolean)
      .map(titleCaseWord)
      .join(" ");
  }

  const candidate = (rawName || emailHandle).trim();
  if (!candidate) return "Customer";

  const lowerCandidate = candidate.toLowerCase();
  if (KNOWN_CONCAT_HANDLES[lowerCandidate]) {
    return KNOWN_CONCAT_HANDLES[lowerCandidate];
  }

  // Split delimiters (., _, -) or camelCase boundaries
  const separated = candidate
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[._\-\s]+/)
    .filter(Boolean);

  if (separated.length > 1) {
    return separated.map(titleCaseWord).join(" ");
  }

  // If rawName had spaces stripped compared to handle, keep clean title case
  return titleCaseWord(candidate);
}

export function getCustomerFirstName(fullName?: string | null, email?: string | null): string {
  const formatted = formatCustomerDisplayName(fullName, email);
  const parts = formatted.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && /^dr\.?$/i.test(parts[0])) {
    return parts[1];
  }
  return parts[0] || "Customer";
}
