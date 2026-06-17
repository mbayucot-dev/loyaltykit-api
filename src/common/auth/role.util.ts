import { Role } from "@/generated/prisma/client";

// Roles that may see and manage every record in their tenant (not just their own).
const ELEVATED: ReadonlySet<string> = new Set([Role.ADMIN, Role.MANAGER]);

export function isElevated(role: string): boolean {
  return ELEVATED.has(role);
}
