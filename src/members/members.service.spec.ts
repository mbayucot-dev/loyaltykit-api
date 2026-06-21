import { MembersService } from "./members.service";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";

const member = { id: "m1", tenantId: "t1", email: "a@b.com", birthMonth: 6, deletedAt: null };

function make() {
  const prisma: any = {
    member: {
      findMany: jest.fn().mockResolvedValue([member]),
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn().mockResolvedValue(member),
      update: jest.fn().mockResolvedValue(member),
      findFirst: jest.fn().mockResolvedValue(member),
    },
    $transaction: jest.fn((arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
  };
  const tenant: any = {
    require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }),
    get: () => ({ tenantId: "t1", userId: "u1" }),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new MembersService(prisma, tenant, audit), prisma, audit };
}

describe("MembersService", () => {
  it("lists only non-deleted members with optional search", async () => {
    const { service, prisma } = make();
    const res = await service.findAll(1, 10, "ali");
    expect(res.total).toBe(1);
    expect(prisma.member.findMany.mock.calls[0][0].where.deletedAt).toBeNull();
    expect(prisma.member.findMany.mock.calls[0][0].where.OR).toBeDefined();
  });

  it("orders by a whitelisted sort column + direction", async () => {
    const { service, prisma } = make();
    await service.findAll(1, 10, undefined, "email", "asc");
    expect(prisma.member.findMany.mock.calls[0][0].orderBy).toEqual({ email: "asc" });
  });

  it("falls back to createdAt desc for an unknown sort column", async () => {
    const { service, prisma } = make();
    await service.findAll(1, 10, undefined, "ssn", "asc");
    expect(prisma.member.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: "desc" });
  });

  it("creates a member and derives birthMonth", async () => {
    const { service, prisma } = make();
    prisma.member.findFirst.mockResolvedValueOnce(null); // no existing
    await service.create({ email: "a@b.com", birthDate: new Date("1998-06-15") } as any);
    expect(prisma.member.create.mock.calls[0][0].data.birthMonth).toBe(6);
  });

  it("rejects creating an email held by an active member", async () => {
    const { service, prisma } = make();
    prisma.member.findFirst.mockResolvedValueOnce({ id: "m9", deletedAt: null });
    await expect(
      service.create({ email: "a@b.com", birthDate: new Date() } as any),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("revives a soft-deleted member instead of failing on the unique email", async () => {
    const { service, prisma } = make();
    prisma.member.findFirst.mockResolvedValueOnce({ id: "m9", deletedAt: new Date() });
    await service.create({ email: "a@b.com", birthDate: new Date("1990-03-20") } as any);
    expect(prisma.member.create).not.toHaveBeenCalled();
    expect(prisma.member.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "m9" },
        data: expect.objectContaining({ deletedAt: null, birthMonth: 3 }),
      }),
    );
  });

  it("recomputes birthMonth on update when birthDate changes", async () => {
    const { service, prisma } = make();
    await service.update("m1", { birthDate: new Date("1990-03-20") } as any);
    expect(prisma.member.update.mock.calls[0][0].data.birthMonth).toBe(3);
  });

  it("404s update/remove when the member is missing", async () => {
    const { service, prisma } = make();
    prisma.member.findFirst.mockResolvedValue(null);
    await expect(service.update("x", {} as any)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.remove("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("soft-deletes a member (preserves the row + ledger)", async () => {
    const { service, prisma } = make();
    await service.remove("m1");
    expect(prisma.member.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { deletedAt: expect.any(Date) },
    });
  });
});
