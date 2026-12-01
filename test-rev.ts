import { generateItineraryRevision, aiModelName } from "./src/services/ai-planner.js";
console.log("provider:", aiModelName());
const rev = await generateItineraryRevision({
  tripId: "cmx4miu2b008ll2a4s5sxj1og",
  instruction: "Make day 1 lighter and add one halal dinner in the evening.",
});
console.log(JSON.stringify(rev, null, 2).slice(0, 2500));
