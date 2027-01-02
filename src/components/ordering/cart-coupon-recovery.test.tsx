/**
 * Cart coupon recovery: invalid input and a failed request are separate cases.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CartClient } from "./CartClient";
import { IMP036J_COPY } from "./imp036j-copy";
import type { CustomerMenuProjection } from "@/shared/customer-menu/types";

const getActiveCart = vi.fn<(...args: unknown[]) => unknown>();
const getCustomerMenu = vi.fn<(...args: unknown[]) => unknown>();
const evaluateCart = vi.fn<(...args: unknown[]) => unknown>();
const getActiveCheckout = vi.fn<(...args: unknown[]) => unknown>();
const applyCartCoupon = vi.fn<(...args: unknown[]) => unknown>();
const removeCartCoupon = vi.fn<(...args: unknown[]) => unknown>();

vi.mock("@/lib/customer-commerce", async () => {
  const actual = await vi.importActual<typeof import("@/lib/customer-commerce")>(
    "@/lib/customer-commerce",
  );
  return {
    ...actual,
    getActiveCart: (...args: unknown[]) => getActiveCart(...args),
    getCustomerMenu: (...args: unknown[]) => getCustomerMenu(...args),
    evaluateCart: (...args: unknown[]) => evaluateCart(...args),
    getActiveCheckout: (...args: unknown[]) => getActiveCheckout(...args),
    applyCartCoupon: (...args: unknown[]) => applyCartCoupon(...args),
    removeCartCoupon: (...args: unknown[]) => removeCartCoupon(...args),
    setCartLineQuantity: vi.fn(),
    removeCartLine: vi.fn(),
    updateCartLineConfiguration: vi.fn(),
    clearCart: vi.fn(),
  };
});

vi.mock("@/lib/customer-commerce/ordering-outlet-context", () => ({
  resolveCustomerOrderingOutletContext: vi.fn(async () => ({ kind: "no_location" as const })),
  menuOutletIdFromOrderingContext: () => undefined,
}));

const brandId = "brand-1";
const variantId = "var-1";

const menu: CustomerMenuProjection = {
  brandId,
  menuId: "menu-1",
  name: "Primary Menu",
  sections: [{ id: "sec-1", parentSectionId: null, name: "Drinks", position: 1 }],
  items: [
    {
      productId: "prod-1",
      variantId,
      sectionId: "sec-1",
      name: "Classic Milk Tea",
      description: null,
      imagePath: null,
      displayPricePaise: 19900,
      currency: "INR",
    },
  ],
};

function cart(revision: string, coupon: string | null) {
  return {
    id: "cart-1",
    brandId,
    ownerMode: "guest" as const,
    revision,
    manualCouponCode: coupon,
    expiresAt: null,
    createdAt: "2026-08-13T00:00:00.000Z",
    updatedAt: "2026-08-13T00:00:00.000Z",
    lines: [
      {
        id: "line-1",
        variantId,
        quantity: 1,
        modifiers: [],
        bundleSelections: [],
      },
    ],
  };
}

function evaluation(revision: string, total: string, coupon: string | null) {
  return {
    ok: true,
    status: 200,
    data: {
      cartId: "cart-1",
      cartRevision: revision,
      evaluatedAt: "2026-08-13T00:00:00.000Z",
      status: "COMPLETE",
      evaluationId: `eval-${revision}`,
      quote: {
        commercialExplanation: {
          couponPresentationClass: coupon ? "APPLIED" : null,
          merchandiseOrOrderSavingPaise: coupon ? "1000" : "0",
          deliverySavingPaise: "0",
          totalSavedPaise: coupon ? "1000" : "0",
          grandTotalPaise: total,
          thresholdProgress: null,
          complimentary: null,
          submittedCouponResult: coupon
            ? { status: "APPLIED", reasonCode: "APPLIED", canonicalCode: coupon }
            : null,
        },
        grandTotalPaise: total,
        basePaise: "19900",
      },
    },
  };
}

function narrowCoupon() {
  return within(screen.getByTestId("cart-narrow-offer"));
}

function focusedCouponControl(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  return active.closest("[data-testid='coupon-field']") ? active : null;
}

beforeEach(() => {
  window.sessionStorage.clear();
  getActiveCart.mockReset();
  getCustomerMenu.mockReset();
  evaluateCart.mockReset();
  getActiveCheckout.mockReset();
  applyCartCoupon.mockReset();
  removeCartCoupon.mockReset();
  getActiveCheckout.mockResolvedValue({ ok: true, status: 200, data: { checkout: null } });
  getCustomerMenu.mockResolvedValue({ ok: true, status: 200, data: { menu } });
});

describe("Cart coupon invalid versus failed request", () => {
  it("returns focus to the coupon input after an invalid code", async () => {
    const user = userEvent.setup();
    getActiveCart.mockResolvedValue({
      ok: true,
      status: 200,
      data: { cart: cart("1", null) },
    });
    evaluateCart.mockResolvedValue(evaluation("1", "19900", null));
    applyCartCoupon.mockResolvedValue({ ok: false, code: "CART_COUPON_UNKNOWN", status: 404 });

    render(<CartClient brandId={brandId} />);
    await waitFor(() => expect(narrowCoupon().getByTestId("coupon-input")).toBeInTheDocument());

    await user.type(narrowCoupon().getByTestId("coupon-input"), "NOPE");
    await user.click(narrowCoupon().getByTestId("coupon-apply"));

    await waitFor(() => {
      expect(narrowCoupon().getByTestId("coupon-result")).toHaveTextContent(IMP036J_COPY.INVALID);
    });
    expect(narrowCoupon().getByTestId("coupon-input")).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => {
      expect(focusedCouponControl()).toHaveAttribute("data-testid", "coupon-input");
    });
    expect(narrowCoupon().queryByTestId("coupon-retry")).not.toBeInTheDocument();
    expect(screen.getAllByText(/199/).length).toBeGreaterThan(0);
  });

  it("restores focus to Apply, shows retry, and preserves the prior total after a failed apply", async () => {
    const user = userEvent.setup();
    getActiveCart.mockResolvedValue({
      ok: true,
      status: 200,
      data: { cart: cart("1", null) },
    });
    evaluateCart.mockResolvedValue(evaluation("1", "19900", null));
    let finishApply: ((value: unknown) => void) | undefined;
    applyCartCoupon.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishApply = resolve;
        }),
    );

    render(<CartClient brandId={brandId} />);
    await waitFor(() => expect(narrowCoupon().getByTestId("coupon-input")).toBeInTheDocument());

    await user.type(narrowCoupon().getByTestId("coupon-input"), "E2E10");
    await user.click(narrowCoupon().getByTestId("coupon-apply"));
    await waitFor(() => expect(applyCartCoupon).toHaveBeenCalledTimes(1));
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.focus();
    finishApply?.({ ok: false, code: "NETWORK_ERROR", status: 0 });

    await waitFor(() => {
      expect(narrowCoupon().getByTestId("coupon-result")).toHaveTextContent(IMP036J_COPY.RETRY);
    });
    expect(narrowCoupon().getByTestId("coupon-retry")).toBeInTheDocument();
    await waitFor(() => {
      expect(focusedCouponControl()).toHaveAttribute("data-testid", "coupon-apply");
    });
    expect(narrowCoupon().getByTestId("coupon-input")).toHaveValue("E2E10");
    expect(applyCartCoupon).toHaveBeenCalledTimes(1);
    expect(removeCartCoupon).not.toHaveBeenCalled();
  });

  it("retries Remove, not Apply, after a failed remove", async () => {
    const user = userEvent.setup();
    getActiveCart.mockResolvedValue({
      ok: true,
      status: 200,
      data: { cart: cart("2", "E2E10") },
    });
    evaluateCart.mockResolvedValue(evaluation("2", "18900", "E2E10"));
    removeCartCoupon.mockResolvedValue({ ok: false, code: "NETWORK_ERROR", status: 0 });

    render(<CartClient brandId={brandId} />);
    await waitFor(() => expect(narrowCoupon().getByTestId("coupon-remove")).toBeInTheDocument());

    await user.click(narrowCoupon().getByTestId("coupon-remove"));
    await waitFor(() => {
      expect(narrowCoupon().getByTestId("coupon-retry")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(focusedCouponControl()).toHaveAttribute("data-testid", "coupon-remove");
    });

    removeCartCoupon.mockResolvedValue({
      ok: true,
      status: 200,
      data: { cart: cart("3", null) },
    });
    evaluateCart.mockResolvedValue(evaluation("3", "19900", null));
    await user.click(narrowCoupon().getByTestId("coupon-retry"));

    await waitFor(() => expect(removeCartCoupon).toHaveBeenCalledTimes(2));
    expect(applyCartCoupon).not.toHaveBeenCalled();
  });
});
