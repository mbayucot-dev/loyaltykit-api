import { Module } from "@nestjs/common";
import { IssuanceModule } from "@/issuance/issuance.module";
import { CampaignsController } from "./campaigns.controller";
import { CampaignsService } from "./campaigns.service";

@Module({
  imports: [IssuanceModule], // for the "run now" endpoint
  controllers: [CampaignsController],
  providers: [CampaignsService],
})
export class CampaignsModule {}
