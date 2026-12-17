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
