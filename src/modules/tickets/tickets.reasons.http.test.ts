import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it, mock } from "node:test";
import jwt from "jsonwebtoken";
import pg from "pg";
import type {
  CreateTicketReasonInput,
  UpdateTicketReasonInput,
} from "./tickets.schemas.js";

const secret = "isolated-http-test-secret";
const reasonId = "e74da7ac-9c95-42d2-b882-a692f1084ea3";
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalJwtSecret = process.env.JWT_ACCESS_SECRET;
const permissionsByProfile: Record<string, string[]> = {
  none: [],
  manageOnly: ["TICKETS_MANAGE_REASONS"],
  occurrencesOnly: ["OCCURRENCES_ACCESS"],
  both: ["OCCURRENCES_ACCESS", "TICKETS_MANAGE_REASONS"],
};
const permissionChecks: string[] = [];
const reasonCalls: { operation: string; args: unknown }[] = [];
const reason = {
  id: reasonId,
  name: "Falha de rede",
  description: null,
  isActive: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

let server: Server;
let baseUrl: string;
let disconnect: (() => Promise<void>) | undefined;

before(async () => {
  // Override even an existing .env value before importing the application.
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/isolated";
  process.env.JWT_ACCESS_SECRET = secret;

  // Fail closed if a new or unmocked query ever reaches the PostgreSQL driver.
  mock.method(pg.Pool.prototype, "connect", (() => {
    throw new Error("PostgreSQL connections are forbidden in this test");
  }) as typeof pg.Pool.prototype.connect);
  mock.method(pg.Pool.prototype, "query", (() => {
    throw new Error("PostgreSQL queries are forbidden in this test");
  }) as typeof pg.Pool.prototype.query);
  mock.method(pg.Client.prototype, "connect", (() => {
    throw new Error("PostgreSQL connections are forbidden in this test");
  }) as typeof pg.Client.prototype.connect);

  const { prisma } = await import("../../database/prisma.js");
  disconnect = () => prisma.$disconnect();
  const { AuthRepository } = await import("../auth/auth.repository.js");
  const { AuthorizationRepository } =
    await import("../authorization/authorization.repository.js");
  const { TicketsService } = await import("./tickets.service.js");

  // Keep the middleware and controller real, but isolate their database-backed dependencies.
  // Sessão ativa simulada: o id da sessão é "session-<usuário>" (Entrega 3).
  mock.method(AuthRepository.prototype, "findSessionForAuth", (async (sessionId: string) => {
    const id = sessionId.replace(/^session-/, "");
    return {
      id: sessionId,
      userId: id,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: { id, status: "ACTIVE", accessProfileId: id, accessProfile: { status: "ACTIVE" } },
    };
  }) as unknown as typeof AuthRepository.prototype.findSessionForAuth);

  mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (profileId: string, code: string) => {
      permissionChecks.push(code);
      return permissionsByProfile[profileId]?.includes(code) ?? false;
    },
  );

  mock.method(
    TicketsService.prototype,
    "listReasons",
    async (includeInactive: boolean) => {
      reasonCalls.push({ operation: "listReasons", args: includeInactive });
      return [reason];
    },
  );
  mock.method(
    TicketsService.prototype,
    "createReason",
    async (input: CreateTicketReasonInput) => {
      reasonCalls.push({ operation: "createReason", args: input });
      return reason;
    },
  );
  mock.method(
    TicketsService.prototype,
    "updateReason",
    async (id: string, input: UpdateTicketReasonInput) => {
      reasonCalls.push({ operation: "updateReason", args: { id, input } });
      return { ...reason, isActive: false };
    },
  );

  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}/api/v1/tickets/reasons`;
});

after(async () => {
  try {
    if (server)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    await disconnect?.();
  } finally {
    mock.restoreAll();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalJwtSecret;
  }
});

const endpoints = [
  { method: "GET", path: "?includeInactive=true", body: undefined },
  { method: "POST", path: "", body: { name: "  Falha   de rede  " } },
  { method: "PATCH", path: `/${reasonId}`, body: { isActive: false } },
] as const;

async function request(endpoint: (typeof endpoints)[number], token?: string) {
  const response = await fetch(`${baseUrl}${endpoint.path}`, {
    method: endpoint.method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(endpoint.body ? { "content-type": "application/json" } : {}),
    },
    ...(endpoint.body ? { body: JSON.stringify(endpoint.body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

describe("HTTP authorization for ticket reasons", () => {
  for (const endpoint of endpoints) {
    for (const auth of ["missing", "invalid"] as const) {
      it(`${endpoint.method}: rejects ${auth} authentication before checking permissions`, async () => {
        permissionChecks.length = 0;
        reasonCalls.length = 0;
        const result = await request(
          endpoint,
          auth === "invalid" ? "invalid-token" : undefined,
        );
        assert.equal(result.status, 401);
        assert.equal(
          result.body.error.code,
          auth === "missing" ? "AUTH_TOKEN_MISSING" : "AUTH_TOKEN_INVALID",
        );
        assert.deepEqual(permissionChecks, []);
        assert.deepEqual(reasonCalls, []);
      });
    }

    for (const profile of [
      "none",
      "manageOnly",
      "occurrencesOnly",
      "both",
    ] as const) {
      it(`${endpoint.method}: enforces permissions for ${profile}`, async () => {
        permissionChecks.length = 0;
        reasonCalls.length = 0;
        // The middleware must use the active user's profile, not the JWT's profile claim.
        const token = jwt.sign(
          { accessProfileId: "both", sid: `session-${profile}`, typ: "access" },
          secret,
          { subject: profile },
        );
        const result = await request(endpoint, token);
        const hasOccurrences =
          profile === "occurrencesOnly" || profile === "both";
        const allowed =
          hasOccurrences && (endpoint.method === "GET" || profile === "both");

        assert.equal(
          result.status,
          allowed ? (endpoint.method === "POST" ? 201 : 200) : 403,
        );
        assert.deepEqual(permissionChecks, [
          "OCCURRENCES_ACCESS",
          ...(hasOccurrences && endpoint.method !== "GET"
            ? ["TICKETS_MANAGE_REASONS"]
            : []),
        ]);
        if (!allowed) {
          assert.equal(result.body.error.code, "FORBIDDEN");
          assert.deepEqual(reasonCalls, []);
          return;
        }

        assert.equal(result.body.status, "success");
        if (endpoint.method === "GET") {
          assert.equal(result.body.data[0].id, reasonId);
          assert.deepEqual(reasonCalls, [
            { operation: "listReasons", args: true },
          ]);
        } else if (endpoint.method === "POST") {
          assert.equal(result.body.data.id, reasonId);
          assert.deepEqual(reasonCalls, [
            {
              operation: "createReason",
              args: { name: "Falha de rede", description: null },
            },
          ]);
        } else {
          assert.equal(result.body.data.isActive, false);
          assert.deepEqual(reasonCalls, [
            {
              operation: "updateReason",
              args: { id: reasonId, input: { isActive: false } },
            },
          ]);
        }
      });
    }
  }
});
