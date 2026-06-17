import { Module } from "@nestjs/common";
import { StaffController } from "./staff.controller";
import { AbilitiesController } from "./abilities.controller";
import { StaffService } from "./staff.service";

@Module({
  controllers: [StaffController, AbilitiesController],
  providers: [StaffService],
})
export class StaffModule {}
