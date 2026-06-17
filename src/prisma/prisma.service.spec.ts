import { PrismaService } from "./prisma.service";

describe("PrismaService", () => {
  it("connects on module init", async () => {
    const svc = new PrismaService();
    const connect = jest.spyOn(svc, "$connect").mockResolvedValue(undefined as never);
    await svc.onModuleInit();
    expect(connect).toHaveBeenCalled();
  });
});
