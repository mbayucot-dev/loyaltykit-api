import "reflect-metadata";
import "./instrument"; // Sentry — must load before app modules
import "./tracing"; // OpenTelemetry — must load before instrumented modules
import { NestFactory } from "@nestjs/core";
import { VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { cleanupOpenApiDoc } from "nestjs-zod";
import { Logger } from "nestjs-pino";
import helmet from "helmet";
import compression from "compression";
import { AppModule } from "./app.module";

async function bootstrap() {
  // bufferLogs defers startup logs until the Pino logger is wired in below.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  const config = app.get(ConfigService);

  app.use(helmet());
  app.use(compression());

  app.enableCors({
    origin: config.getOrThrow("FRONTEND_URL"),
    credentials: true,
  });

  app.setGlobalPrefix("api");
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  // Close DB/Redis/queue connections and drain in-flight work on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  // OpenAPI / Swagger — served at /docs. Never expose the schema/UI in production.
  if (config.get("NODE_ENV") !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Loyalty Showcase API")
      .setDescription("Multi-tenant loyalty/rewards platform — NestJS + Prisma")
      .setVersion("1.0")
      .addBearerAuth()
      .build();
    // cleanupOpenApiDoc resolves the Zod DTO schemas into proper request-body definitions.
    const document = cleanupOpenApiDoc(SwaggerModule.createDocument(app, swaggerConfig));
    SwaggerModule.setup("docs", app, document);
  }

  await app.listen(config.getOrThrow<number>("PORT"));
}

bootstrap();
