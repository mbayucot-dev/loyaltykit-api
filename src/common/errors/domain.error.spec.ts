import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  TransitionError,
  ValidationError,
} from "./domain.error";

describe("DomainError hierarchy", () => {
  it("sets name to the subclass name and keeps the message", () => {
    const err = new NotFoundError("missing");
    expect(err).toBeInstanceOf(DomainError);
    expect(err.name).toBe("NotFoundError");
    expect(err.message).toBe("missing");
  });

  it("each subclass is distinguishable", () => {
    expect(new ConflictError("c").name).toBe("ConflictError");
    expect(new TransitionError("t").name).toBe("TransitionError");
    expect(new ForbiddenError("f").name).toBe("ForbiddenError");
    expect(new ValidationError("v").name).toBe("ValidationError");
  });
});
