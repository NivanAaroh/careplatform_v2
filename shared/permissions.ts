export const ROLES = ["super_admin", "admin", "doctor", "care_team", "patient"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: "Super Admin", admin: "Admin", doctor: "Doctor", care_team: "Care Team", patient: "Patient",
};

export const PERMISSIONS = {
  "patients.view": "View patients",
  "patients.create": "Register patients",
  "patients.edit": "Edit patients",
  "appointments.manage": "Manage appointments",
  "records.view": "View medical records",
  "records.edit": "Add medical records",
  "notes.write": "Write clinical notes",
  "careplans.manage": "Manage care plans",
  "modules.assign": "Assign care modules",
  "modules.manage": "Configure care modules",
  "agents.create": "Create and test AI agents",
  "agents.publish": "Publish AI agents",
  "agents.assign": "Assign AI agents",
  "users.manage": "Manage users",
  "roles.manage": "Manage role permissions",
  "analytics.view": "Access analytics",
  "billing.manage": "Manage billing",
  "settings.manage": "Manage system settings",
} as const;
export type Permission = keyof typeof PERMISSIONS;

const ADMIN: Permission[] = [
  "patients.view", "patients.create", "patients.edit", "appointments.manage", "modules.assign", "modules.manage",
  "agents.create", "agents.publish", "users.manage", "analytics.view", "billing.manage", "settings.manage",
];

/** Defaults for a new organization. Super Admin always holds every permission. */
export const DEFAULT_GRANTS: Record<Exclude<Role, "super_admin" | "patient">, Permission[]> = {
  admin: ADMIN,
  doctor: ["patients.view", "patients.create", "patients.edit", "appointments.manage", "records.view", "records.edit",
    "notes.write", "careplans.manage", "modules.assign", "agents.assign"],
  care_team: ["patients.view", "appointments.manage", "records.view", "notes.write"],
};
