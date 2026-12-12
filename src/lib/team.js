/* The ALKÉ team portal (app side): everything goes through the alkeTeam
 * callable (functions/team.js); the server decides who is on the team and
 * who may make an entry public. */
import { httpsCallable } from "firebase/functions";
import { functions } from "./firebase";

const team = async (data) => (await httpsCallable(functions, "alkeTeam")(data)).data;

/** { role: admin | lead | core, canPublish, name }, or null when not on the team. */
export async function myTeamRole() {
  try {
    return await team({ action: "me" });
  } catch {
    return null;
  }
}

export const teamLog = {
  list: (days = 14) => team({ action: "list", days }),
  add: (entry) => team({ action: "add", entry }),
  edit: (id, entry) => team({ action: "edit", id, entry }),
  remove: (id) => team({ action: "remove", id }),
  publish: (id, isPublic) => team({ action: "publish", id, public: isPublic }),
  members: () => team({ action: "members" }),
  setMember: (memberId, role) => team({ action: "setMember", memberId, role }),
};

export const AREAS = [
  ["team", "Team"],
  ["community", "Community"],
  ["foundation", "Foundation"],
  ["network", "Network"],
  ["dev", "Development"],
];
export const STATUSES = [
  ["done", "Done"],
  ["live", "Live"],
  ["in_development", "In development"],
  ["planned", "Planned"],
];
export const label = (list, v) => (list.find(([k]) => k === v) || [v, v])[1];
