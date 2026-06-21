import { Injectable } from "@nestjs/common";
import { AbilityBuilder, createMongoAbility, type MongoAbility } from "@casl/ability";
import { GrantEffect } from "@/generated/prisma/client";

export type Action = "manage" | "create" | "read" | "update" | "delete";
export type Subject =
  | "Member"
  | "Reward"
  | "Campaign"
  | "RewardTransaction"
  | "User"
  | "ChatMessage"
  | "all";
export type AppAbility = MongoAbility<[Action, Subject]>;

export type Grant = { action: string; subject: string; effect: GrantEffect };

/** Cache namespace for a user's permission grants (invalidated when their grants change). */
export const grantsCacheNs = (userId: string) => `grants:${userId}`;

// Catalog the UI exposes as the permission matrix.
export const ACTIONS: Action[] = ["create", "read", "update", "delete"];
export const SUBJECTS: Subject[] = ["Member", "Reward", "Campaign", "RewardTransaction", "User"];

@Injectable()
export class CaslAbilityFactory {
  /** Compose a user's effective ability: role baseline, then per-user ALLOW/DENY overrides
   *  (DENY applied last so a revocation always wins). */
  build(role: string, grants: Grant[] = []): AppAbility {
    const { can, cannot, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

    if (role === "ADMIN") {
      can("manage", "all");
    } else if (role === "MANAGER") {
      can("manage", ["Member", "Reward", "Campaign"]);
      can("read", ["RewardTransaction", "User"]);
      can("manage", "ChatMessage");
    } else {
      // Staff MEMBER — read-only on the domain, can use chat.
      can("read", ["Member", "Reward", "Campaign", "RewardTransaction", "User"]);
      can("manage", "ChatMessage");
    }

    for (const g of grants.filter((x) => x.effect === GrantEffect.ALLOW)) {
      can(g.action as Action, g.subject as Subject);
    }
    for (const g of grants.filter((x) => x.effect === GrantEffect.DENY)) {
      cannot(g.action as Action, g.subject as Subject);
    }

    return build();
  }
}
