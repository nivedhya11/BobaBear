/**
 * Distinguishes CHECKOUT_CONFLICT from CHECKOUT_STATE_CONFLICT under repeated
 * and concurrent checkout writes. Does not weaken revision or lifecycle guards.
 */
import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { seedRecognizedCoupon } from "../database/support/cart-fixtures";
import { withCheckoutReadyHarness } from "../database/support/checkout-fixtures";
import {
  mintCustomerSessionCookieHeader,
  withCustomerCommerceHttpService,
} from "./support/service-harness";

type Json = Record<string, unknown>;

function jsonHeaders(cookie: string): HeadersInit {
  return { "content-type": "application/json", cookie };
}

async function readJson(response: Response): Promise<Json> {
  return (await response.json()) as Json;
}

function checkoutOf(body: Json): Json {
  const value = body.checkout;
  if (typeof value !== "object" || value === null) {
    throw new Error("response did not include checkout");
  }
  return value as Json;
}

describe("checkout conflict classification under repeat and concurrency", () => {
  it("returns CHECKOUT_CONFLICT for a stale revision and CHECKOUT_STATE_CONFLICT for a closed predecessor", async () => {
    await withCheckoutReadyHarness(async (harness) => {
      const cookie = await mintCustomerSessionCookieHeader(
        harness.database.connectionString,
        harness.actors.customerAId,
      );

      await withCustomerCommerceHttpService(harness.database.connectionString, async ({ baseUrl }) => {
        const started = checkoutOf(
          await readJson(
            await fetch(`${baseUrl}/api/v1/checkouts`, {
              method: "POST",
              headers: jsonHeaders(cookie),
              body: JSON.stringify({ cartId: harness.cartId }),
            }),
          ),
        );

        const destination = await fetch(`${baseUrl}/api/v1/checkouts/${started.id}/destination`, {
          method: "PUT",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({
            expectedCheckoutRevision: started.revision,
            destination: { kind: "SAVED_ADDRESS", savedAddressId: harness.addressId },
          }),
        });
        expect(destination.status).toBe(200);
        const destined = checkoutOf(await readJson(destination));

        const stale = await fetch(`${baseUrl}/api/v1/checkouts/${started.id}/destination`, {
          method: "PUT",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({
            expectedCheckoutRevision: started.revision,
            destination: { kind: "SAVED_ADDRESS", savedAddressId: harness.addressId },
          }),
        });
        expect(stale.status).toBe(409);
        const staleBody = await readJson(stale);
        expect(staleBody.code).toBe("CHECKOUT_CONFLICT");
        expect(typeof staleBody.requestId).toBe("string");

        const evaluated = await fetch(`${baseUrl}/api/v1/checkouts/${started.id}/evaluate`, {
          method: "POST",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({ expectedCheckoutRevision: destined.revision }),
        });
        expect(evaluated.status).toBe(200);
        const ready = checkoutOf(await readJson(evaluated));
        expect(ready.status).toBe("READY_FOR_PAYMENT");

        const coupon = await seedRecognizedCoupon(
          harness.persistence,
          harness.actors.tree.brand.id,
          harness.actors.brandAdminActor,
          `CFL${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`,
        );
        const cart = (
          await readJson(
            await fetch(
              `${baseUrl}/api/v1/cart?brandId=${harness.actors.tree.brand.id}`,
              { headers: { cookie } },
            ),
          )
        ).cart as Json;
        const applied = await fetch(`${baseUrl}/api/v1/cart/coupon`, {
          method: "POST",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({
            brandId: harness.actors.tree.brand.id,
            couponCode: coupon.canonicalCode,
            expectedRevision: cart.revision,
          }),
        });
        expect(applied.status).toBe(200);

        const successor = checkoutOf(
          await readJson(
            await fetch(`${baseUrl}/api/v1/checkouts`, {
              method: "POST",
              headers: jsonHeaders(cookie),
              body: JSON.stringify({ cartId: harness.cartId }),
            }),
          ),
        );
        expect(successor.id).not.toBe(started.id);

        const closed = await fetch(`${baseUrl}/api/v1/checkouts/${started.id}/evaluate`, {
          method: "POST",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({ expectedCheckoutRevision: ready.revision }),
        });
        expect(closed.status).toBe(409);
        const closedBody = await readJson(closed);
        expect(closedBody.code).toBe("CHECKOUT_STATE_CONFLICT");
        expect(closedBody.code).not.toBe("CHECKOUT_CONFLICT");
        expect(typeof closedBody.requestId).toBe("string");
      });
    });
  });

  it("classifies overlapping evaluate writes without inventing a 500", async () => {
    await withCheckoutReadyHarness(async (harness) => {
      const cookie = await mintCustomerSessionCookieHeader(
        harness.database.connectionString,
        harness.actors.customerAId,
      );

      await withCustomerCommerceHttpService(harness.database.connectionString, async ({ baseUrl }) => {
        const started = checkoutOf(
          await readJson(
            await fetch(`${baseUrl}/api/v1/checkouts`, {
              method: "POST",
              headers: jsonHeaders(cookie),
              body: JSON.stringify({ cartId: harness.cartId }),
            }),
          ),
        );
        const destination = await fetch(`${baseUrl}/api/v1/checkouts/${started.id}/destination`, {
          method: "PUT",
          headers: jsonHeaders(cookie),
          body: JSON.stringify({
            expectedCheckoutRevision: started.revision,
            destination: { kind: "SAVED_ADDRESS", savedAddressId: harness.addressId },
          }),
        });
        const destined = checkoutOf(await readJson(destination));

        const overlapping = await Promise.all(
          Array.from({ length: 6 }, () =>
            fetch(`${baseUrl}/api/v1/checkouts/${started.id}/evaluate`, {
              method: "POST",
              headers: jsonHeaders(cookie),
              body: JSON.stringify({ expectedCheckoutRevision: destined.revision }),
            }),
          ),
        );
        const bodies = await Promise.all(overlapping.map((response) => readJson(response)));
        const statuses = overlapping.map((response) => response.status);
        expect(statuses.every((status) => status !== 500)).toBe(true);
        expect(statuses.some((status) => status === 200)).toBe(true);
        for (const [index, status] of statuses.entries()) {
          if (status === 200) continue;
          expect(status).toBe(409);
          expect(["CHECKOUT_CONFLICT", "CHECKOUT_STATE_CONFLICT", "CHECKOUT_CART_CHANGED"]).toContain(
            bodies[index]?.code,
          );
          expect(typeof bodies[index]?.requestId).toBe("string");
        }
      });
    });
  });
});
