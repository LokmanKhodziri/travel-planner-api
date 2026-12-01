import { getSmartTravelEstimate } from "./distance-matrix.js";
import type { TravelMode } from "./distance-matrix.js";

export interface RouteActivity {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  startTime: Date;
  endTime: Date;
}

export interface RouteSegment {
  fromActivityId: string;
  fromTitle: string;
  toActivityId: string;
  toTitle: string;
  distanceText: string;
  distanceMeters: number;
  durationText: string;
  durationSeconds: number;
  mode: string;
  modeLabel: string;
  autoWalk: boolean;
}

export interface OptimizedDay {
  activities: Array<{
    id: string;
    title: string;
    startTime: Date;
    endTime: Date;
    order: number;
  }>;
  segments: RouteSegment[];
  currentTravelSeconds: number;
  optimizedTravelSeconds: number;
  savedSeconds: number;
}

const EARTH_RADIUS_METERS = 6_371_000;
const TRANSFER_BUFFER_SECONDS = 10 * 60;

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

export function dateKeyInTimeZone(value: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 10);
  }
}

export function haversineMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

function pathMeters(order: RouteActivity[]) {
  let total = 0;
  for (let index = 0; index < order.length - 1; index += 1) {
    total += haversineMeters(order[index], order[index + 1]);
  }
  return total;
}

function nearestNeighbour(
  points: RouteActivity[],
  start: RouteActivity,
  end: RouteActivity,
) {
  const remaining = points.filter(
    (point) => point.id !== start.id && point.id !== end.id,
  );
  const order = [start];
  let current = start;

  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < remaining.length; index += 1) {
      const distance = haversineMeters(current, remaining[index]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    current = remaining.splice(bestIndex, 1)[0];
    order.push(current);
  }

  order.push(end);
  return order;
}

function twoOpt(order: RouteActivity[]) {
  if (order.length < 4) return order;
  let improved = true;
  let iterations = 0;
  let best = [...order];

  while (improved && iterations < 40) {
    improved = false;
    iterations += 1;
    for (let start = 1; start < best.length - 2; start += 1) {
      for (let end = start + 1; end < best.length - 1; end += 1) {
        const candidate = [
          ...best.slice(0, start),
          ...best.slice(start, end + 1).reverse(),
          ...best.slice(end + 1),
        ];
        if (pathMeters(candidate) + 0.5 < pathMeters(best)) {
          best = candidate;
          improved = true;
        }
      }
    }
  }

  return best;
}

function fallbackSegment(
  from: RouteActivity,
  to: RouteActivity,
  mode: TravelMode,
): RouteSegment {
  const meters = haversineMeters(from, to) * 1.3;
  const metersPerSecond = mode === "walking" ? 1.4 : mode === "transit" ? 6 : 8.3;
  const seconds = Math.max(60, Math.round(meters / metersPerSecond));
  return {
    fromActivityId: from.id,
    fromTitle: from.title,
    toActivityId: to.id,
    toTitle: to.title,
    distanceText: `${(meters / 1000).toFixed(1)} km`,
    distanceMeters: Math.round(meters),
    durationText: `${Math.max(1, Math.round(seconds / 60))} min`,
    durationSeconds: seconds,
    mode,
    modeLabel: mode,
    autoWalk: false,
  };
}

async function segmentBetween(
  from: RouteActivity,
  to: RouteActivity,
  mode: TravelMode,
): Promise<RouteSegment> {
  try {
    const estimate = await getSmartTravelEstimate(
      { latitude: from.latitude, longitude: from.longitude },
      { latitude: to.latitude, longitude: to.longitude },
      mode,
    );
    return {
      fromActivityId: from.id,
      fromTitle: from.title,
      toActivityId: to.id,
      toTitle: to.title,
      distanceText: estimate.distanceText,
      distanceMeters: estimate.distanceMeters,
      durationText: estimate.durationText,
      durationSeconds: estimate.durationSeconds,
      mode: estimate.mode,
      modeLabel: estimate.modeLabel,
      autoWalk: estimate.autoWalk,
    };
  } catch {
    return fallbackSegment(from, to, mode);
  }
}

function durationMinutes(activity: RouteActivity) {
  const minutes = Math.round(
    (activity.endTime.getTime() - activity.startTime.getTime()) / 60_000,
  );
  return Math.min(Math.max(minutes, 30), 240);
}

export async function optimizeDayRoute(input: {
  activities: RouteActivity[];
  mode: TravelMode;
  startActivityId?: string;
  endActivityId?: string;
}): Promise<OptimizedDay> {
  const activities = input.activities;
  if (activities.length < 2) {
    throw new Error("Add at least two activities to optimize this day.");
  }

  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const currentOrder = [...activities].sort(
    (left, right) => left.startTime.getTime() - right.startTime.getTime(),
  );

  const start =
    (input.startActivityId ? byId.get(input.startActivityId) : null) ??
    currentOrder[0];
  let end =
    (input.endActivityId ? byId.get(input.endActivityId) : null) ??
    currentOrder[currentOrder.length - 1];
  if (end.id === start.id) {
    end = currentOrder[currentOrder.length - 1];
    if (end.id === start.id) {
      throw new Error("Choose different start and end stops.");
    }
  }

  const nearest = nearestNeighbour(activities, start, end);
  const optimizedOrder = twoOpt(nearest);

  const currentSegments: RouteSegment[] = [];
  for (let index = 0; index < currentOrder.length - 1; index += 1) {
    currentSegments.push(
      await segmentBetween(currentOrder[index], currentOrder[index + 1], input.mode),
    );
  }

  const optimizedSegments: RouteSegment[] = [];
  for (let index = 0; index < optimizedOrder.length - 1; index += 1) {
    optimizedSegments.push(
      await segmentBetween(optimizedOrder[index], optimizedOrder[index + 1], input.mode),
    );
  }

  const earliestStart = Math.min(
    ...currentOrder.map((activity) => activity.startTime.getTime()),
  );
  let cursor = new Date(earliestStart).getTime();
  const scheduled = optimizedOrder.map((activity, index) => {
    if (index > 0) {
      const travelSeconds = optimizedSegments[index - 1]?.durationSeconds ?? 0;
      cursor += (travelSeconds + TRANSFER_BUFFER_SECONDS) * 1000;
    }
    const startTime = new Date(cursor);
    const endTime = new Date(cursor + durationMinutes(activity) * 60_000);
    cursor = endTime.getTime();
    return {
      id: activity.id,
      title: activity.title,
      startTime,
      endTime,
      order: index,
    };
  });

  const currentTravelSeconds = currentSegments.reduce(
    (total, segment) => total + segment.durationSeconds,
    0,
  );
  const optimizedTravelSeconds = optimizedSegments.reduce(
    (total, segment) => total + segment.durationSeconds,
    0,
  );

  return {
    activities: scheduled,
    segments: optimizedSegments,
    currentTravelSeconds,
    optimizedTravelSeconds,
    savedSeconds: Math.max(0, currentTravelSeconds - optimizedTravelSeconds),
  };
}
