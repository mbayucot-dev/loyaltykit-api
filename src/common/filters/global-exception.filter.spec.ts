import { BadRequestException, HttpStatus, NotFoundException } from "@nestjs/common";
import { GlobalExceptionFilter } from "./global-exception.filter";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TransitionError,
  ValidationError,
} from "@/common/errors/domain.error";

function mockHost() {
  const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
  const req: any = { url: "/api/v1/x", id: "req-123" };
  const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  return { host, res };
}

describe("GlobalExceptionFilter", () => {
  const filter = new GlobalExceptionFilter();

  it("emits the envelope (code, path, timestamp, requestId) for HttpException", () => {
    const { host, res } = mockHost();
    filter.catch(new NotFoundException("nope"), host);
    expect(res.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        code: "NotFoundException",
        path: "/api/v1/x",
        requestId: "req-123",
        timestamp: expect.any(String),
      }),
    );
  });

  it("preserves extra fields like Zod's errors array", () => {
    const { host, res } = mockHost();
    filter.catch(
      new BadRequestException({ message: "Validation failed", errors: ["title: required"] }),
      host,
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "BadRequestException",
        message: "Validation failed",
        errors: ["title: required"],
      }),
    );
  });

  it.each([
    [new NotFoundError("a"), HttpStatus.NOT_FOUND, "NotFoundError"],
    [new ConflictError("b"), HttpStatus.CONFLICT, "ConflictError"],
    [new TransitionError("c"), HttpStatus.UNPROCESSABLE_ENTITY, "TransitionError"],
    [new ForbiddenError("d"), HttpStatus.FORBIDDEN, "ForbiddenError"],
    [new ValidationError("e"), HttpStatus.BAD_REQUEST, "ValidationError"],
  ])("maps %s to status + code", (err, status, code) => {
    const { host, res } = mockHost();
    filter.catch(err, host);
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  });

  it("returns a generic 500 envelope for unknown errors", () => {
    const { host, res } = mockHost();
    filter.catch(new Error("boom"), host);
    expect(res.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "InternalServerError",
        message: "Internal server error",
      }),
    );
  });
});
