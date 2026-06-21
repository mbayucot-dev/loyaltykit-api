import { SetMetadata } from "@nestjs/common";
import type { AppAbility } from "./ability.factory";

export type PolicyHandler = (ability: AppAbility) => boolean;

export const CHECK_POLICIES_KEY = "check_policies";

/** Attach CASL policy checks to a route, e.g. @CheckPolicies((a) => a.can("manage", "User")). */
export const CheckPolicies = (...handlers: PolicyHandler[]) =>
  SetMetadata(CHECK_POLICIES_KEY, handlers);
