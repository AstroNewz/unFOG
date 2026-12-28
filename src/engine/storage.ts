import type { BriefReview } from './types';

const STORAGE_KEY = 'unfog_local_drafts_v1';
const ACTIVE_SESSION_KEY = 'unfog_active_session_review_v1';

function isValidDraftLike(item: unknown): item is BriefReview {
  if (!item || typeof item !== 'object') return false;
  const r = item as Partial<BriefReview>;
  return (
    typeof r.id === 'string' &&
    typeof r.title === 'string' &&
    typeof r.pack === 'string' &&
    Boolean(r.scan && typeof r.scan.maskedText === 'string') &&
    Array.isArray(r.items) &&
    Boolean(r.gate && (r.gate.status === 'GO' || r.gate.status === 'HOLD')) &&
    Boolean(r.brief && Array.isArray(r.brief.sections))
  );
}

export function loadDrafts(): BriefReview[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidDraftLike);
  } catch {
    return [];
  }
}

export function saveDraft(review: BriefReview): BriefReview[] {
  if (typeof window === 'undefined') return [];
  const existing = loadDrafts();
  const idx = existing.findIndex((d) => d.id === review.id);
  const updatedList =
    idx >= 0
      ? existing.map((d, i) => (i === idx ? review : d))
      : [review, ...existing].slice(0, 40);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedList));
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedList.slice(0, 15)));
  }
  return updatedList;
}

export function importDraftsFromJson(rawJson: string): {
  importedCount: number;
  drafts: BriefReview[];
} {
  const parsed = JSON.parse(rawJson);
  const incomingList: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const validIncoming = incomingList.filter(isValidDraftLike);
  if (validIncoming.length === 0) {
    throw new Error('No valid UnFOG BriefReview drafts found in JSON file.');
  }

  const existing = loadDrafts();
  const byId = new Map<string, BriefReview>();
  for (const item of validIncoming) {
    byId.set(item.id, item);
  }
  for (const item of existing) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const merged = Array.from(byId.values()).slice(0, 40);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  }
  return { importedCount: validIncoming.length, drafts: merged };
}

export function deleteDraft(id: string): BriefReview[] {
  if (typeof window === 'undefined') return [];
  const updated = loadDrafts().filter((d) => d.id !== id);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

export function clearAllDrafts(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
}

/**
 * Mirrors the active Studio review in `sessionStorage` so navigating `/app -> /reply -> /app`
 * always restores and collapses the exact unsaved review without requiring a manual Save Draft click.
 */
export function saveActiveSessionReview(review: BriefReview): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(review));
  } catch {
    // Ignore sessionStorage quota issues
  }
}

export function loadActiveSessionReview(): BriefReview | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidDraftLike(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
