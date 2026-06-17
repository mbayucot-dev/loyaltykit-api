import { Injectable, NestMiddleware } from "@nestjs/common";
import type { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";

// Gate the Prometheus scrape endpoint.
// If METRICS_TOKEN is set: require `Authorization: Bearer <token>`.
// If unset: allow all (dev/CI convenience — production deployments should always set it).
@Injectable()
export class MetricsAuthMiddleware implements NestMiddleware {
  constructor(private readonly config: ConfigService) {}

  use(req: Request, res: Response, next: () => void) {
    if (!req.originalUrl.endsWith("/metrics")) {
      return next();
    }

    const token = this.config.get<string>("METRICS_TOKEN");
    if (!token) {
      return next();
    }

    const auth = req.headers.authorization;
    if (auth === `Bearer ${token}`) {
      return next();
    }

    res.status(401).json({ statusCode: 401, message: "Unauthorized" });
  }
}
