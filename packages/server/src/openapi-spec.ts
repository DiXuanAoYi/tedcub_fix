import { SCOPED_API_SCOPES } from "./scoped-api-keys.js";

export interface OpenApiSpecOptions {
  baseUrl?: string;
  version?: string;
}

/**
 * Generates an OpenAPI 3.1.0 specification describing Tedcub's scoped external API (/api/v1/*).
 */
export function buildScopedOpenApiSpec(options?: OpenApiSpecOptions) {
  const serverUrl = (options?.baseUrl || "http://127.0.0.1:4310").replace(/\/+$/, "");
  const version = options?.version || "1.1.0";

  const authSecurity = [{ BearerAuth: [] }, { ApiKeyHeader: [] }];
  const errorResponses = {
    "401": { description: "Missing or invalid scoped API key" },
    "403": { description: "Insufficient scope, disabled/expired key, or room outside allowlist" },
    "429": { description: "Per-key rate limit exceeded" },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "Tedcub Scoped Automation API",
      version,
      description:
        "Scoped external automation API for Tedcub. Authenticate with a hashed API key (`tcub_<prefix>_<secret>`) created in Mission Control → OpenAPI. Every endpoint enforces explicit scopes and optional per-room allowlists.",
    },
    servers: [{ url: serverUrl, description: "Tedcub Local Server" }],
    "x-tedcub-scopes": [...SCOPED_API_SCOPES],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Authorization: Bearer tcub_<prefix>_<secret>",
        },
        ApiKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "X-Tedcub-Api-Key",
          description: "X-Tedcub-Api-Key: tcub_<prefix>_<secret>",
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            ok: { type: "boolean", const: false },
            error: { type: "string" },
            requiredScope: { type: "string" },
          },
          required: ["error"],
        },
        RoomSummary: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            kind: { type: "string", enum: ["direct", "group"] },
            icon: { type: "string" },
            activeSegmentId: { type: "string" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        MessageRecordInput: {
          type: "object",
          properties: {
            role: { type: "string", enum: ["user", "assistant", "system"], default: "user" },
            content: { type: "string", minLength: 1 },
            personaId: { type: "string" },
            meta: { type: "object", additionalProperties: true },
          },
          required: ["content"],
        },
        ScheduleCreateInput: {
          type: "object",
          properties: {
            title: { type: "string" },
            roomId: { type: "string" },
            prompt: { type: "string" },
            mode: { type: "string", enum: ["notify", "execute"], default: "notify" },
            kind: { type: "string", enum: ["once", "interval", "cron"], default: "once" },
            delaySeconds: { type: "integer", minimum: 1 },
            intervalSeconds: { type: "integer", minimum: 1 },
            cronExpr: { type: "string" },
            runAt: { type: "string", format: "date-time" },
            maxRuns: { type: ["integer", "null"] },
          },
          required: ["roomId", "prompt"],
        },
      },
    },
    paths: {
      "/api/v1/openapi.json": {
        get: {
          tags: ["Meta"],
          summary: "Get OpenAPI 3.1.0 specification",
          responses: {
            "200": { description: "OpenAPI JSON document" },
          },
        },
      },
      "/api/v1/meta": {
        get: {
          tags: ["Meta"],
          summary: "Inspect current API key identity, scopes, and server version",
          security: authSecurity,
          "x-required-scope": null,
          responses: {
            "200": { description: "Key introspection response" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/rooms": {
        get: {
          tags: ["Rooms"],
          summary: "List accessible rooms",
          security: authSecurity,
          "x-required-scope": "rooms:read",
          responses: {
            "200": { description: "Room list filtered by key room allowlist" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/rooms/{id}": {
        get: {
          tags: ["Rooms"],
          summary: "Get single room detail",
          security: authSecurity,
          "x-required-scope": "rooms:read",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "Room object" },
            "404": { description: "Room not found" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/rooms/{id}/messages": {
        get: {
          tags: ["Messages"],
          summary: "Read recent messages in a room",
          security: authSecurity,
          "x-required-scope": "messages:read",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
          ],
          responses: {
            "200": { description: "Message window" },
            "404": { description: "Room not found" },
            ...errorResponses,
          },
        },
        post: {
          tags: ["Messages"],
          summary: "Append a message record to a room",
          security: authSecurity,
          "x-required-scope": "messages:write",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/MessageRecordInput" } },
            },
          },
          responses: {
            "201": { description: "Message appended" },
            "400": { description: "Invalid payload" },
            "404": { description: "Room not found" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/schedules": {
        get: {
          tags: ["Schedules"],
          summary: "List scheduled tasks",
          security: authSecurity,
          "x-required-scope": "schedules:read",
          parameters: [
            { name: "roomId", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string", enum: ["active", "paused", "completed", "error"] } },
          ],
          responses: {
            "200": { description: "Scheduled tasks list" },
            ...errorResponses,
          },
        },
        post: {
          tags: ["Schedules"],
          summary: "Create a scheduled task",
          security: authSecurity,
          "x-required-scope": "schedules:write",
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ScheduleCreateInput" } },
            },
          },
          responses: {
            "201": { description: "Scheduled task created" },
            "400": { description: "Invalid payload" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/schedules/{id}": {
        patch: {
          tags: ["Schedules"],
          summary: "Update or pause/resume a scheduled task",
          security: authSecurity,
          "x-required-scope": "schedules:write",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "Updated scheduled task" },
            "404": { description: "Task not found" },
            ...errorResponses,
          },
        },
        delete: {
          tags: ["Schedules"],
          summary: "Delete a scheduled task",
          security: authSecurity,
          "x-required-scope": "schedules:write",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "Task deleted" },
            "404": { description: "Task not found" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/templates": {
        get: {
          tags: ["Templates"],
          summary: "List workflow & squad templates",
          security: authSecurity,
          "x-required-scope": "templates:read",
          parameters: [
            { name: "category", in: "query", schema: { type: "string" } },
            { name: "q", in: "query", schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Templates list" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/templates/{id}/instantiate": {
        post: {
          tags: ["Templates"],
          summary: "Instantiate a workflow template into a new room",
          security: authSecurity,
          "x-required-scope": "templates:write",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    goal: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Room created from template" },
            "404": { description: "Template not found" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/mission-control/snapshot": {
        get: {
          tags: ["Mission Control"],
          summary: "Read global runtime health & queue summary",
          security: authSecurity,
          "x-required-scope": "mission:read",
          responses: {
            "200": { description: "Runtime snapshot" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/audit-logs": {
        get: {
          tags: ["Audit"],
          summary: "Read unified audit log entries",
          security: authSecurity,
          "x-required-scope": "audit:read",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 100 } },
            { name: "category", in: "query", schema: { type: "string" } },
            { name: "outcome", in: "query", schema: { type: "string" } },
            { name: "roomId", in: "query", schema: { type: "string" } },
            { name: "q", in: "query", schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Audit log records" },
            ...errorResponses,
          },
        },
      },
      "/api/v1/plugins": {
        get: {
          tags: ["Plugins"],
          summary: "List installed local plugins (Manifest v1)",
          security: authSecurity,
          "x-required-scope": "plugins:read",
          responses: {
            "200": { description: "Installed local plugins summary" },
            ...errorResponses,
          },
        },
      },
    },
  };
}
