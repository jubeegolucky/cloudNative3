type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/**
 * Event scope is stored as JSON so older seeds/decks can keep using { all: true }.
 * WorkArea IDs are the production path; siteIds are accepted as a legacy alias.
 */
export function eventWorkAreaIds(scope: unknown): string[] | null {
  if (!isRecord(scope) || scope.all === true) return null;
  const ids = [
    ...stringArray(scope.workAreaId),
    ...stringArray(scope.workAreaIds),
    ...stringArray(scope.siteId),
    ...stringArray(scope.siteIds),
  ];
  return ids.length > 0 ? Array.from(new Set(ids)) : null;
}

export function eventVisibleToWorkArea(
  scope: unknown,
  workAreaId: string | null | undefined,
): boolean {
  const ids = eventWorkAreaIds(scope);
  if (ids === null) return true;
  return typeof workAreaId === "string" && ids.includes(workAreaId);
}

export function normalizeEventScopeForActor(
  requestedScope: unknown,
  actorWorkAreaId: string | null | undefined,
): { all: true } | { workAreaIds: string[] } {
  if (actorWorkAreaId) return { workAreaIds: [actorWorkAreaId] };
  const ids = eventWorkAreaIds(requestedScope);
  return ids && ids.length > 0 ? { workAreaIds: ids } : { all: true };
}
