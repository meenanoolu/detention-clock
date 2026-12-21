import React from "react";
import { Lozenge } from "@forge/react";

const MAP = {
  ACCRUING: ["removed", "Accruing"],
  FREE_TIME_ENDING: ["inprogress", "Free time ending"],
  ON_CLOCK: ["success", "On clock"],
  PENDING: ["default", "Not arrived"],
  CLOSED: ["default", "Closed"],
};
export const StateLozenge = ({ state }) => {
  const [appearance, label] = MAP[state] || ["default", state];
  return <Lozenge appearance={appearance} isBold={state === "ACCRUING"}>{label}</Lozenge>;
};

export const headline = (e) => {
  if (e.state === "ACCRUING") return `${e.exposure} and rising${e.burnPerHour ? ` ${e.burnPerHour}/hr` : ""}`;
  if (e.state === "FREE_TIME_ENDING" || e.state === "ON_CLOCK") return `Detention starts in ${e.minutesToDetention} min`;
  if (e.state === "CLOSED") return `Final exposure ${e.exposure}`;
  return "Waiting for the truck";
};

// One plain sentence telling the person what to do next.
export const nextStep = (e) => {
  switch (e.state) {
    case "PENDING": return "Next: press Gate in when the truck arrives. The clock starts then.";
    case "ON_CLOCK": return "Free time is running, so nothing is billable yet. Press Departed when the truck leaves.";
    case "FREE_TIME_ENDING": return "Free time is about to end. Move this load now to avoid a detention charge.";
    case "ACCRUING": return "Detention is building. Log any delay the carrier caused so it is not billed to you.";
    case "CLOSED": return "The truck has left. When the carrier invoices detention, check it against the evidence below.";
    default: return "";
  }
};
