import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { it } from "node:test";
import { AuthorizationRepository } from "../modules/authorization/authorization.repository.js";
import {
  authorizeTicketCloseDate,
  authorizeTicketCreateStatus,
} from "./authorization.middleware.js";

const profileId = "e74da7ac-9c95-42d2-b882-a692f1084ea3";

it("exige TICKETS_CLOSE para alterar a data de conclusão via PATCH", async (t) => {
  const checked: string[] = [];
  t.mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (_id: string, code: string) => {
      checked.push(code);
      return false;
    },
  );
  const request = {
    body: { closedAt: "2026-12-10T12:00:00Z" },
    user: { id: "user-id", accessProfileId: profileId },
  } as unknown as Request;
  let nextError: unknown;
  const next = ((error?: unknown) => {
    nextError = error;
  }) as NextFunction;

  await authorizeTicketCloseDate()(request, {} as Response, next);

  assert.deepEqual(checked, ["TICKETS_CLOSE"]);
  assert.equal((nextError as { code?: string }).code, "FORBIDDEN");
});

it("permite PATCH sem data de conclusão sem exigir TICKETS_CLOSE", async (t) => {
  const checked: string[] = [];
  t.mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (_id: string, code: string) => {
      checked.push(code);
      return false;
    },
  );
  const request = {
    body: { name: "Atualização" },
    user: { id: "user-id", accessProfileId: profileId },
  } as unknown as Request;
  let nextCalled = false;
  const next = (() => {
    nextCalled = true;
  }) as NextFunction;

  await authorizeTicketCloseDate()(request, {} as Response, next);

  assert.deepEqual(checked, []);
  assert.equal(nextCalled, true);
});

it("exige a permissão granular correspondente ao status inicial", async (t) => {
  const checked: string[] = [];
  t.mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (_id: string, code: string) => {
      checked.push(code);
      return code === "TICKETS_CLOSE";
    },
  );
  const request = {
    body: { status: "CLOSED" },
    user: { id: "user-id", accessProfileId: profileId },
  } as unknown as Request;
  let nextCalled = false;
  const next = (() => {
    nextCalled = true;
  }) as NextFunction;

  await authorizeTicketCreateStatus()(request, {} as Response, next);

  assert.deepEqual(checked, ["TICKETS_CLOSE"]);
  assert.equal(nextCalled, true);
});

it("mantém criação OPEN apenas sob TICKETS_CREATE, sem status extra", async (t) => {
  const checked: string[] = [];
  t.mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (_id: string, code: string) => {
      checked.push(code);
      return false;
    },
  );
  const request = {
    body: { status: "OPEN" },
    user: { id: "user-id", accessProfileId: profileId },
  } as unknown as Request;
  let nextCalled = false;
  const next = (() => {
    nextCalled = true;
  }) as NextFunction;

  await authorizeTicketCreateStatus()(request, {} as Response, next);

  assert.deepEqual(checked, []);
  assert.equal(nextCalled, true);
});
