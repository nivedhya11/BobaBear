/**
 * Repeated and concurrent promotion-create over the Admin HTTP boundary.
 * Records status and requestId. Does not treat a later success as proof that
 * an earlier intermittent 500 cannot recur.
 */
import { createServer } from "node:http";

import { serializeSignedCookie } from "better-call";
import { afterEach, describe, expect, it } from "vitest";
import { inject } from "vitest";

import { createMembership, grantRole } from "../../src/server/access-control";
import {
  getWorkforceAuthRuntime,
  WORKFORCE_AUTH_SESSION_COOKIE_NAME,
} from "../../src/server/auth/workforce";
import { loadAuthFoundationConfig } from "../../src/server/auth/shared/config";
import { routeOperationsRequest } from "../../src/server/operations/http/router";
import { getApplicationPersistence } from "../../src/server/persistence";
import type { WebConfig } from "../../src/platform/config";
import {
  createEligibleWorkforceUser,
  seedBrandTree,
} from "../database/support/access-control-fixtures";
import { applyMigrations, withIsolatedTestDatabase } from "../database/support/test-database";
import { uniqueCode } from "../database/support/promotions-fixtures";

type InternalAdapter = { createSession: (userId: string) => Promise<{ token: string }> };

function adminConnectionInfo() {
  return {
    connectionString: inject("bobaBearTestAdminConnectionString"),
    host: inject("bobaBearTestAdminHost"),
    port: inject("bobaBearTestAdminPort"),
  };
}

function applicationConfig(databaseUrl: string): WebConfig {
  return {
    environment: "test",
    processKind: "web",
    publicOrigin: "http://localhost:3000",
    logLevel: "warn",
    release: null,
    allowUnsafeAdapters: true,
    databaseSslMode: "disable",
    port: 3000,
    databaseUrl,
  };
}

function workforceAuthConfig() {
  return loadAuthFoundationConfig(
    {
      CUSTOMER_AUTH_SECRET: "promo-create-repeat-customer-auth-secret32",
      CUSTOMER_AUTH_BASE_URL: "http://localhost:3100",
      WORKFORCE_AUTH_SECRET: "promo-create-repeat-workforce-auth-secret",
      WORKFORCE_AUTH_BASE_URL: "http://localhost:3200",
    },
    "test",
  );
}

async function signedCookie(token: string): Promise<string> {
  const cookie = await serializeSignedCookie(
    WORKFORCE_AUTH_SESSION_COOKIE_NAME,
    token,
    workforceAuthConfig().workforce.secret,
  );
  return cookie.split(";", 1)[0]!;
}

async function adapterFor(runtime: {
  getAuth: () => Promise<{ $context: Promise<unknown> }>;
}): Promise<InternalAdapter> {
  const auth = await runtime.getAuth();
  return ((await auth.$context) as { internalAdapter: InternalAdapter }).internalAdapter;
}

const openHandles: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(openHandles.splice(0).map((h) => h.close()));
});

const STARTS_AT = "2026-06-01T00:00:00.000Z";

describe("promotion create repeated and concurrent HTTP", () => {
  it("keeps sequential and overlapping creates off HTTP 500", async () => {
    await withIsolatedTestDatabase(adminConnectionInfo(), async (database) => {
      await applyMigrations(database.connectionString);
      const persistence = getApplicationPersistence(applicationConfig(database.connectionString));
      openHandles.push(persistence);

      const tree = await persistence.transaction((tx) => seedBrandTree(tx, "pcrp"));
      const brandAdmin = await createEligibleWorkforceUser(persistence);
      await persistence.transaction(async (tx) => {
        const membership = await createMembership(tx, {
          workforceUserId: brandAdmin.id,
          scope: { scopeType: "brand", brandId: tree.brand.id },
          status: "active",
        });
        await grantRole(tx, { membershipId: membership.id, roleKey: "brand_admin" });
      });

      const runtime = getWorkforceAuthRuntime({
        auth: workforceAuthConfig().workforce,
        persistence: applicationConfig(database.connectionString),
      });
      openHandles.push(runtime);
      const adapter = await adapterFor(runtime);
      const server = createServer((req, res) => {
        void routeOperationsRequest(
          req,
          res,
          {
            runtime,
            persistence,
            trustedOrigin: workforceAuthConfig().workforce.baseURL.origin,
            stepUpSessionHashSecret: workforceAuthConfig().workforce.secret,
          },
          "promotion-create-repeat-request",
        );
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test server address");
      const base = `http://127.0.0.1:${address.port}`;
      openHandles.push({
        close: () =>
          new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
          }),
      });

      const headers = async () => {
        const session = await adapter.createSession(brandAdmin.id);
        return {
          cookie: await signedCookie(session.token),
          origin: workforceAuthConfig().workforce.baseURL.origin,
          "content-type": "application/json",
        };
      };

      const promoPath = `/api/admin/v1/brands/${tree.brand.id}/promotions`;
      const outcomes: Array<{ status: number; requestId: unknown; code: unknown }> = [];

      for (let i = 0; i < 12; i += 1) {
        const res = await fetch(`${base}${promoPath}`, {
          method: "POST",
          headers: await headers(),
          body: JSON.stringify({
            code: uniqueCode(`seq${i}`),
            displayName: `Sequential ${i}`,
            scopeType: "brand",
            triggerType: "automatic",
            startsAt: STARTS_AT,
          }),
        });
        const body = (await res.json()) as Record<string, unknown>;
        outcomes.push({
          status: res.status,
          requestId: body.requestId ?? res.headers.get("x-request-id"),
          code: body.code ?? null,
        });
        expect(res.status, JSON.stringify(outcomes.at(-1))).not.toBe(500);
        expect(res.status).toBe(200);
      }

      const concurrent = await Promise.all(
        Array.from({ length: 8 }, async (_, i) => {
          const res = await fetch(`${base}${promoPath}`, {
            method: "POST",
            headers: await headers(),
            body: JSON.stringify({
              code: uniqueCode(`con${i}`),
              displayName: `Concurrent ${i}`,
              scopeType: "brand",
              triggerType: "automatic",
              startsAt: STARTS_AT,
            }),
          });
          const body = (await res.json()) as Record<string, unknown>;
          return {
            status: res.status,
            requestId: body.requestId ?? res.headers.get("x-request-id"),
            code: body.code ?? null,
          };
        }),
      );
      outcomes.push(...concurrent);
      for (const outcome of concurrent) {
        expect(outcome.status, JSON.stringify(outcome)).not.toBe(500);
        expect(outcome.status).toBe(200);
      }
      expect(outcomes).toHaveLength(20);
    });
  });
});
