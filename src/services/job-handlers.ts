import { registerJobHandler } from "./jobs.js";
import { buildActivityRecommendations } from "./recommendations.js";

interface RecommendationPayload {
  radius?: number;
  excludeIds?: string[];
  extended?: boolean;
}

registerJobHandler("ACTIVITY_RECOMMENDATIONS", async (job) => {
  if (!job.tripId) throw new Error("Recommendation job is missing a trip");
  const payload = (job.payload ?? {}) as RecommendationPayload;
  return buildActivityRecommendations(job.tripId, {
    radius: payload.radius,
    excludeIds: payload.excludeIds,
    extended: payload.extended,
  });
});
