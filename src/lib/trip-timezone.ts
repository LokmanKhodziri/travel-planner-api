/** Timezone helpers shared by the AI planner, revisions and repairs. */

export function validTimeZone(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return value;
  } catch {
    return null;
  }
}

/**
 * The timezone most stops agree on. A lone mis-geocoded address should not
 * decide the trip timezone, which is what happened when the first activity
 * was geocoded to another continent.
 */
export function pickModeTimeZone(
  zones: (string | null | undefined)[],
): { zone: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const zone of zones) {
    if (!zone) continue;
    counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }

  let best: { zone: string; count: number } | null = null;
  for (const [zone, count] of counts) {
    if (!best || count > best.count) best = { zone, count };
  }
  return best;
}

export function centroid(
  points: { latitude: number; longitude: number }[],
): { latitude: number; longitude: number } | null {
  if (points.length === 0) return null;
  return {
    latitude:
      points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
    longitude:
      points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
  };
}

/** Median is less sensitive than the mean when one stop is on another continent. */
export function medianPoint(
  points: { latitude: number; longitude: number }[],
): { latitude: number; longitude: number } | null {
  if (points.length === 0) return null;
  const middle = (values: number[]) => {
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.floor((sorted.length - 1) / 2)];
  };
  return {
    latitude: middle(points.map((point) => point.latitude)),
    longitude: middle(points.map((point) => point.longitude)),
  };
}
