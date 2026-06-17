import { Global, Module } from "@nestjs/common";
import { CaslAbilityFactory } from "./ability.factory";
import { PoliciesGuard } from "./policies.guard";

@Global()
@Module({
  providers: [CaslAbilityFactory, PoliciesGuard],
  exports: [CaslAbilityFactory, PoliciesGuard],
})
export class CaslModule {}
