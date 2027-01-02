"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { fetchCustomerSession } from "@/lib/customer-auth/client";
import { loginUrlWithReturn } from "@/lib/customer-auth/return-to";
import {
  applyCartCoupon,
  claimGuestCart,
  clearGuestCartCredential,
  createOwnAddress,
  evaluateCheckout,
  getActiveCart,
  getActiveCheckout,
  getCustomerMenu,
  listCheckoutPickupOptions,
  listCheckoutScheduledWindows,
  listCustomerOrders,
  listOwnAddresses,
  readGuestCartCredential,
  readPaymentRecovery,
  reconcileGuestCart,
  removeCartCoupon,
  setCheckoutDestination,
  setCheckoutFulfilment,
  setCheckoutFulfilmentTiming,
  startCheckout,
  updateOwnAddress,
  type CartReconciliationResolution,
  type CommerceAddress,
  type CommerceCart,
  type CommerceCheckout,
  type CommerceCheckoutSnapshot,
  type CommercePickupOption,
  type CommerceScheduledWindows,
} from "@/lib/customer-commerce";
import { ReconcileConflictDialog } from "@/components/ordering/ReconcileConflictDialog";
import {
  CheckoutDestinationFlow,
  type CheckoutDestinationDraft,
} from "@/components/ordering/CheckoutDestinationFlow";
import {
  CheckoutFulfilmentChoice,
  type CheckoutFulfilmentChoiceMode,
} from "@/components/ordering/CheckoutFulfilmentChoice";
import { CheckoutTimingChoice } from "@/components/ordering/CheckoutTimingChoice";
import { formatOutletLocalWindowLabel } from "@/shared/scheduled-fulfilment/presentation";
import {
  CheckoutPickupOutletStep,
  type PickupSelectionPolicy,
} from "@/components/ordering/CheckoutPickupOutletStep";
import {
  CheckoutSnapshotLineList,
  CheckoutStepIndicator,
} from "@/components/ordering/CheckoutReviewSections";
import { CommercialOfferStack } from "@/components/ordering/CommercialOfferStack";
import { CouponField } from "@/components/ordering/CouponField";
import { IMP036J_COPY } from "@/components/ordering/imp036j-copy";
import {
  hasAuthoritativeSaving,
  offerDroppedFromAuthoritativeExplanations,
  parseCommercialExplanation,
} from "@/components/ordering/commercial-explanation-presentation";
import {
  couponFieldStatusFromExplanation,
  couponFieldStatusFromMutationFailure,
  isIncompleteCouponTransport,
  isReviewCommercialCurrent,
} from "@/components/ordering/coupon-result-presentation";
import { postCommittedPresentationObservation } from "@/components/ordering/committed-presentation-observation";
import { narrowCheckoutSnapshotLines } from "@/components/ordering/checkout-line-presentation";
import { PaymentPanel } from "@/components/ordering/PaymentPanel";
import { PreviousPaymentRecoveryView } from "@/components/ordering/PreviousPaymentRecoveryView";
import { cartChangedRecoveryPresentation } from "@/components/ordering/cart-changed-recovery-presentation";
import { resolveResumePaymentId } from "@/components/ordering/resolve-resume-payment-id";
import {
  decideStaleRecoveryPresentation,
  type StaleRecoveryPresentation,
} from "@/components/ordering/stale-recovery-presentation";
import { CheckoutItemAttentionNotice } from "@/components/ordering/CheckoutItemAttentionNotice";
import {
  namedCartLinesForCheckout,
  presentCheckoutItemAttention,
  type CheckoutItemAttention,
} from "@/components/ordering/checkout-unavailable-item-presentation";
import { commerceErrorCopy } from "@/components/ordering/error-copy";
import {
  fulfilmentModeLabel,
  pickupAddressLines,
} from "@/components/ordering/pickup-location-presentation";

type Screen =
  | "loading"
  | "empty"
  | "conflict"
  | "fulfilment"
  | "destination"
  | "pickup"
  | "timing"
  | "review"
  | "payment"
  | "cart_changed_unresolved"
  | "cart_changed_fresh"
  | "error";

async function waitForCustomerOrder(): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const listed = await listCustomerOrders({ limit: 5 });
    if (listed.ok && listed.data.items[0]) return listed.data.items[0].orderId;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

function destinationSummary(snapshot: CommerceCheckoutSnapshot | null): string | null {
  const destination = snapshot?.destination;
  if (!destination) return null;
  return [destination.recipientName, destination.addressLine1, destination.city, destination.postalCode]
    .filter(Boolean)
    .join(" · ");
}

function snapshotHasDeliveryFee(snapshot: CommerceCheckoutSnapshot): boolean {
  return snapshot.charges.some((raw) => {
    if (typeof raw !== "object" || raw === null) return false;
    const code = (raw as { chargeCode?: unknown }).chargeCode;
    return code === "delivery";
  });
}

export function CheckoutClient(props: { brandId: string }) {
  const brandId = props.brandId;
  const publishedNamesRef = useRef<readonly { variantId: string; name: string }[]>([]);
  const [screen, setScreen] = useState<Screen>("loading");
  const [pending, setPending] = useState(false);
  const [error, setCheckoutError] = useState<string | null>(null);
  const [itemAttention, setItemAttention] = useState<readonly CheckoutItemAttention[] | null>(null);
  const [cart, setCart] = useState<CommerceCart | null>(null);
  const [checkout, setCheckout] = useState<CommerceCheckout | null>(null);
  const [snapshot, setSnapshot] = useState<CommerceCheckoutSnapshot | null>(null);
  const [evaluationId, setEvaluationId] = useState<string | null>(null);
  const [reviewSurfaceToken, setReviewSurfaceToken] = useState<string | null>(null);
  const [reviewQuote, setReviewQuote] = useState<{ commercialExplanation?: unknown } | null>(
    null,
  );
  const [cartActivationId, setCartActivationId] = useState<string | null>(null);
  const [couponDraft, setCouponDraft] = useState("");
  const [couponPending, setCouponPending] = useState(false);
  const submittedReviewCouponCode = (): string =>
    couponDraft.trim() || cart?.manualCouponCode?.trim() || "";
  const [couponStatusOverride, setCouponStatusOverride] = useState<
    ReturnType<typeof couponFieldStatusFromMutationFailure> | null
  >(null);
  const [couponFocusInputToken, setCouponFocusInputToken] = useState(0);
  const [couponFocusResultToken, setCouponFocusResultToken] = useState(0);
  const [couponFocusAction, setCouponFocusAction] = useState<
    "apply" | "change" | "remove" | "retry" | null
  >(null);
  const [couponFocusActionToken, setCouponFocusActionToken] = useState(0);
  const lastCouponActionRef = useRef<"apply" | "change" | "remove">("apply");
  const [staleRecovery, setStaleRecovery] = useState<StaleRecoveryPresentation | null>(
    null,
  );
  /**
   * Single owner for concurrent Review-affecting async work: automatic stale
   * recovery, coupon-driven rebase, and fulfilment escape that abandons recovery.
   * Older in-flight responses must not write Review / recovery presentation once
   * a newer generation has begun.
   */
  const reviewAsyncGenerationRef = useRef(0);
  /**
   * Focus the coupon result once, only when Review first shows a coupon that
   * was already on the cart after sign-in. A later review mutation owns focus.
   */
  const carriedCouponResultFocusRef = useRef(false);
  const [giftGone, setGiftGone] = useState(false);
  const [offerDropped, setOfferDropped] = useState(false);
  const reviewSummaryRef = useRef<HTMLDivElement | null>(null);
  const [addresses, setAddresses] = useState<readonly CommerceAddress[]>([]);
  const [guestRevision, setGuestRevision] = useState<string | null>(null);
  const [customerRevision, setCustomerRevision] = useState<string | null>(null);
  const [resumePaymentId, setResumePaymentId] = useState<string | null>(null);
  const [cartChangedWhilePending, setCartChangedWhilePending] = useState(false);
  const [chosenMode, setChosenMode] = useState<CheckoutFulfilmentChoiceMode | null>(null);
  const [pickupLoading, setPickupLoading] = useState(false);
  const [pickupPolicy, setPickupPolicy] = useState<PickupSelectionPolicy | null>(null);
  const [pickupOutlets, setPickupOutlets] = useState<readonly CommercePickupOption[]>([]);
  const [selectedPickupOutletId, setSelectedPickupOutletId] = useState<string | null>(null);
  const [timingLoading, setTimingLoading] = useState(false);
  const [scheduledWindows, setScheduledWindows] = useState<CommerceScheduledWindows | null>(null);
  const [selectedWindowStart, setSelectedWindowStart] = useState<string | null>(null);
  const reviewExplanation = parseCommercialExplanation(reviewQuote);
  const [sawComplimentaryLine, setSawComplimentaryLine] = useState(false);
  const reviewComplimentaryCompeting = reviewExplanation?.complimentary?.competingOffers ?? null;
  const reviewComplimentaryVariantId =
    reviewExplanation?.complimentary?.competingOffers === "NONE"
      ? reviewExplanation.complimentary.variantId
      : null;
  if (
    !sawComplimentaryLine &&
    reviewComplimentaryCompeting === "NONE" &&
    reviewComplimentaryVariantId
  ) {
    setSawComplimentaryLine(true);
  }
  const showGiftConflict =
    sawComplimentaryLine && reviewComplimentaryCompeting === "NONE_CHOSEN";
  const reviewCommercialCurrent = isReviewCommercialCurrent({
    cartRevision: cart?.revision ?? null,
    snapshotSourceCartRevision: snapshot?.sourceCartRevision ?? null,
  });
  const reviewMoneyConfirmed =
    reviewCommercialCurrent &&
    (staleRecovery == null || staleRecovery.showFreshPayableAsCurrent);

  function showTextError(message: string | null) {
    setItemAttention(null);
    setCheckoutError(message);
  }

  function showCommerceFailure(failure: {
    code: string;
    problems?: readonly { cartLineId: string; code: string }[];
  }) {
    const attention = presentCheckoutItemAttention(
      failure.problems,
      namedCartLinesForCheckout({
        cart,
        catalog: { items: publishedNamesRef.current },
        snapshotLines: snapshot?.lines,
      }),
    );
    if (attention.length > 0) {
      setCheckoutError(null);
      setItemAttention(attention);
      return;
    }
    showTextError(commerceErrorCopy(failure.code));
  }

  function beginReviewAsync(): number {
    return ++reviewAsyncGenerationRef.current;
  }

  function isReviewAsyncCurrent(generation: number): boolean {
    return generation === reviewAsyncGenerationRef.current;
  }

  function adoptEvaluated(evaluated: {
    checkout: CommerceCheckout;
    snapshot: CommerceCheckoutSnapshot;
    evaluationId?: string;
    reviewSurfaceToken?: string;
    quote?: { commercialExplanation?: unknown };
  }): void {
    const hadGift = snapshot?.lines.some((line) => {
      return (
        typeof line === "object" &&
        line !== null &&
        "lineOrigin" in line &&
        (line as { lineOrigin?: string }).lineOrigin === "complimentary_offer"
      );
    });
    const hasGift = evaluated.snapshot.lines.some((line) => {
      return (
        typeof line === "object" &&
        line !== null &&
        "lineOrigin" in line &&
        (line as { lineOrigin?: string }).lineOrigin === "complimentary_offer"
      );
    });
    const previousExplanation = parseCommercialExplanation(reviewQuote);
    const nextExplanation = parseCommercialExplanation(evaluated.quote ?? null);
    const competingNoneChosen = nextExplanation?.complimentary?.competingOffers === "NONE_CHOSEN";
    if (hadGift && !hasGift && !competingNoneChosen) setGiftGone(true);
    if (hasAuthoritativeSaving(nextExplanation)) {
      setOfferDropped(false);
    } else if (offerDroppedFromAuthoritativeExplanations(previousExplanation, nextExplanation)) {
      setOfferDropped(true);
    } else if (!nextExplanation) {
      setOfferDropped(false);
    }
    setCheckout(evaluated.checkout);
    setSnapshot(evaluated.snapshot);
    setEvaluationId(evaluated.evaluationId ?? null);
    setReviewSurfaceToken(evaluated.reviewSurfaceToken ?? null);
    setReviewQuote(evaluated.quote ?? null);
  }

  useEffect(() => {
    if (carriedCouponResultFocusRef.current) return;
    if (screen !== "review" || couponPending || staleRecovery?.kind || couponStatusOverride) return;
    if (!cart?.manualCouponCode) return;
    const status = couponFieldStatusFromExplanation({
      explanation: parseCommercialExplanation(reviewQuote),
      fulfilmentMode: snapshot?.fulfilmentMode ?? chosenMode,
    });
    if (!status?.text || status.invalid || status.showSignIn) return;
    carriedCouponResultFocusRef.current = true;
    document
      .querySelector<HTMLElement>("[data-testid='checkout-review'] [data-testid='coupon-result']")
      ?.focus();
  }, [
    screen,
    evaluationId,
    cart?.manualCouponCode,
    couponPending,
    couponStatusOverride,
    staleRecovery?.kind,
    reviewQuote,
    snapshot?.fulfilmentMode,
    chosenMode,
  ]);

  useEffect(() => {
    if (screen !== "review" || !evaluationId || couponPending) return;
    void postCommittedPresentationObservation(reviewSummaryRef.current, {
      evaluationId,
      reviewSurfaceToken,
      cartActivationId,
    });
  }, [screen, evaluationId, reviewSurfaceToken, cartActivationId, snapshot?.id, couponPending]);

  useEffect(() => {
    if (screen !== "review" || !staleRecovery?.kind) return;
    document.querySelector<HTMLElement>("[data-testid='copy-stale']")?.focus();
    // Key on message/kind so identical failure rewrites do not steal focus again.
  }, [screen, staleRecovery?.message, staleRecovery?.kind, snapshot?.id]);

  async function recoverStaleReview(triggerCode: string): Promise<void> {
    const generation = beginReviewAsync();
    const priorSnapshot = snapshot;
    const priorCheckout = checkout;
    const priorGrandTotalPaise = priorSnapshot?.grandTotalPaise ?? null;
    // Immediate neutral alert — never claim a monetary change from the error code.
    setStaleRecovery(
      decideStaleRecoveryPresentation({
        trigger: triggerCode,
        priorGrandTotalPaise,
        freshGrandTotalPaise: null,
        freshSnapshotConfirmed: false,
      }),
    );
    setScreen("review");
    if (!cart) {
      showTextError(commerceErrorCopy("CART_NOT_FOUND"));
      return;
    }
    const refreshed = await getActiveCart(brandId, { guestToken: false });
    if (!isReviewAsyncCurrent(generation)) return;
    if (!refreshed.ok || !refreshed.data.cart) {
      // Keep the already-set unconfirmed presentation; surface a retryable error.
      // Coupon / fulfilment correction remain available as escape paths.
      if (refreshed.ok === false) showCommerceFailure(refreshed);
      else showTextError(commerceErrorCopy("CART_NOT_FOUND"));
      return;
    }
    setCart(refreshed.data.cart);
    const rebased = await rebaseReviewAfterCouponMutation(
      refreshed.data.cart,
      priorSnapshot,
      priorCheckout,
      generation,
    );
    if (!isReviewAsyncCurrent(generation)) return;
    if (!rebased.ok) {
      if (rebased.code === "REVIEW_ASYNC_SUPERSEDED") return;
      // rebase already setError; keep unconfirmed presentation from the initial write.
      setScreen("review");
      return;
    }
    showTextError(null);
    setStaleRecovery(
      decideStaleRecoveryPresentation({
        trigger: triggerCode,
        priorGrandTotalPaise,
        freshGrandTotalPaise: rebased.snapshot.grandTotalPaise,
        freshSnapshotConfirmed: true,
      }),
    );
    setScreen("review");
  }

  type ReviewRebaseResult =
    | {
        ok: true;
        snapshot: CommerceCheckoutSnapshot;
        quote: { commercialExplanation?: unknown } | null;
      }
    | { ok: false; code: string };

  /**
   * After Review coupon APPLY/CHANGE/REMOVE advances Cart revision, rebase onto
   * the canonical T4 successor/reuse Checkout and re-establish fulfilment context.
   * Also used by automatic stale recovery. All Review writes are generation-gated.
   */
  async function rebaseReviewAfterCouponMutation(
    nextCart: CommerceCart,
    priorSnapshot: CommerceCheckoutSnapshot | null,
    priorCheckout: CommerceCheckout | null,
    generation: number,
  ): Promise<ReviewRebaseResult> {
    const started = await startCheckout({ cartId: nextCart.id });
    if (!isReviewAsyncCurrent(generation)) {
      return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
    }
    if (!started.ok) {
      showCommerceFailure(started);
      return { ok: false, code: started.code };
    }
    let current = started.data.checkout;
    setCheckout(current);
    const mode = priorSnapshot?.fulfilmentMode ?? current.fulfilmentMode;
    if (mode === "DELIVERY" || mode === "PICKUP") {
      const fulfilled = await setCheckoutFulfilment({
        checkoutId: current.id,
        expectedCheckoutRevision: current.revision,
        fulfilmentMode: mode,
        ...(mode === "PICKUP"
          ? {
              pickupOutletId:
                priorCheckout?.pickupOutletId ??
                current.pickupOutletId ??
                priorSnapshot?.selectedOutletId ??
                null,
            }
          : { pickupOutletId: null }),
      });
      if (!isReviewAsyncCurrent(generation)) {
        return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
      }
      if (!fulfilled.ok) {
        showCommerceFailure(fulfilled);
        return { ok: false, code: fulfilled.code };
      }
      current = fulfilled.data.checkout;
      setCheckout(current);
    }
    if (mode === "DELIVERY" && priorSnapshot?.destination) {
      const dest = priorSnapshot.destination;
      const destinationInput =
        dest.sourceSavedAddressId != null && dest.sourceSavedAddressId.length > 0
          ? {
              kind: "SAVED_ADDRESS" as const,
              savedAddressId: dest.sourceSavedAddressId,
            }
          : {
              kind: "ONE_TIME_ADDRESS" as const,
              recipientName: dest.recipientName,
              recipientPhone: dest.recipientPhone,
              addressLine1: dest.addressLine1,
              addressLine2: dest.addressLine2,
              landmark: dest.landmark,
              locality: dest.locality,
              city: dest.city,
              stateCode: dest.stateCode,
              postalCode: dest.postalCode,
              coordinates: dest.coordinates,
              label: dest.label,
            };
      const setDest = await setCheckoutDestination({
        checkoutId: current.id,
        expectedCheckoutRevision: current.revision,
        destination: destinationInput,
      });
      if (!isReviewAsyncCurrent(generation)) {
        return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
      }
      if (!setDest.ok) {
        showCommerceFailure(setDest);
        return { ok: false, code: setDest.code };
      }
      current = setDest.data.checkout;
      setCheckout(current);
    }
    if (
      priorSnapshot?.fulfilmentTiming === "SCHEDULED" &&
      priorSnapshot.scheduledWindowStartAt &&
      priorSnapshot.scheduledWindowEndAt
    ) {
      const timed = await setCheckoutFulfilmentTiming({
        checkoutId: current.id,
        expectedCheckoutRevision: current.revision,
        fulfilmentTiming: "SCHEDULED",
        scheduledWindowStartAt: priorSnapshot.scheduledWindowStartAt,
        scheduledWindowEndAt: priorSnapshot.scheduledWindowEndAt,
      });
      if (!isReviewAsyncCurrent(generation)) {
        return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
      }
      if (!timed.ok) {
        showCommerceFailure(timed);
        return { ok: false, code: timed.code };
      }
      current = timed.data.checkout;
      setCheckout(current);
    } else if (priorSnapshot?.fulfilmentTiming === "ASAP" || !priorSnapshot?.fulfilmentTiming) {
      const timed = await setCheckoutFulfilmentTiming({
        checkoutId: current.id,
        expectedCheckoutRevision: current.revision,
        fulfilmentTiming: "ASAP",
      });
      if (!isReviewAsyncCurrent(generation)) {
        return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
      }
      if (timed.ok) {
        current = timed.data.checkout;
        setCheckout(current);
      }
    }
    const evaluated = await evaluateCheckout({
      checkoutId: current.id,
      expectedCheckoutRevision: current.revision,
    });
    if (!isReviewAsyncCurrent(generation)) {
      return { ok: false, code: "REVIEW_ASYNC_SUPERSEDED" };
    }
    if (!evaluated.ok) {
      showCommerceFailure(evaluated);
      return { ok: false, code: evaluated.code };
    }
    adoptEvaluated(evaluated.data);
    setChosenMode(evaluated.data.snapshot.fulfilmentMode);
    setScreen("review");
    return {
      ok: true,
      snapshot: evaluated.data.snapshot,
      quote: evaluated.data.quote ?? null,
    };
  }

  function focusCouponRecovery(
    status: ReturnType<typeof couponFieldStatusFromMutationFailure>,
    action: "apply" | "change" | "remove" | "retry",
  ): void {
    if (status.invalid) {
      setCouponFocusInputToken((token) => token + 1);
      return;
    }
    if (status.retryVisible) {
      setCouponFocusAction(action);
      setCouponFocusActionToken((token) => token + 1);
    }
  }

  async function mutateReviewCoupon(
    work: () => Promise<{ ok: true; data: { cart: CommerceCart } } | { ok: false; code: string }>,
    action: "apply" | "change" | "remove" | "retry",
  ): Promise<void> {
    if (!cart || couponPending) return;
    if (action !== "retry") lastCouponActionRef.current = action;
    // A review mutation owns focus from here. The carried-coupon effect must
    // not move focus back to a preserved successful result after a failure.
    carriedCouponResultFocusRef.current = true;
    // Customer coupon mutation supersedes any in-flight automatic recovery.
    const generation = beginReviewAsync();
    const priorSnapshot = snapshot;
    const priorCart = cart;
    const priorDraft = couponDraft;
    const priorCheckout = checkout;
    const priorEvaluationId = evaluationId;
    const priorToken = reviewSurfaceToken;
    const priorQuote = reviewQuote;
    setCouponPending(true);
    setCouponStatusOverride(null);
    const result = await work();
    if (!isReviewAsyncCurrent(generation)) {
      setCouponPending(false);
      return;
    }
    if (!result.ok) {
      setCouponPending(false);
      const status = couponFieldStatusFromMutationFailure(result.code);
      setCouponStatusOverride(status);
      if (isIncompleteCouponTransport(result.code)) {
        setCart(priorCart);
        setCouponDraft(priorDraft);
        setCheckout(priorCheckout);
        setSnapshot(priorSnapshot);
        setEvaluationId(priorEvaluationId);
        setReviewSurfaceToken(priorToken);
        setReviewQuote(priorQuote);
      }
      focusCouponRecovery(status, action);
      return;
    }
    // Cart coupon write committed — keep intent even if Review evaluation fails.
    setCart(result.data.cart);
    setCouponDraft(result.data.cart.manualCouponCode ?? "");
    const rebased = await rebaseReviewAfterCouponMutation(
      result.data.cart,
      priorSnapshot,
      priorCheckout,
      generation,
    );
    if (!isReviewAsyncCurrent(generation)) {
      setCouponPending(false);
      return;
    }
    setCouponPending(false);
    if (!rebased.ok) {
      if (rebased.code === "REVIEW_ASYNC_SUPERSEDED") return;
      // Do not describe a successful cart write as a failed coupon mutation.
      // Drop the prior quote so a stale payable is not presented as current.
      setReviewQuote(null);
      setEvaluationId(null);
      setReviewSurfaceToken(null);
      const status = couponFieldStatusFromMutationFailure(rebased.code);
      setCouponStatusOverride(status);
      focusCouponRecovery(status, action);
      setScreen("review");
      return;
    }
    setCouponStatusOverride(null);
    const appliedStatus = couponFieldStatusFromExplanation({
      explanation: parseCommercialExplanation(rebased.quote),
      fulfilmentMode: rebased.snapshot.fulfilmentMode,
    });
    if (appliedStatus?.invalid) {
      setCouponFocusInputToken((token) => token + 1);
    } else {
      setCouponFocusResultToken((token) => token + 1);
    }
    // Case E / recovery escape — a successful coupon-driven re-evaluation is a
    // fresh authoritative Review; clear prior payment-start recovery chrome.
    setStaleRecovery(null);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await fetchCustomerSession();
      if (cancelled) return;
      if (!session.ok || !session.data.authenticated) {
        window.location.assign(loginUrlWithReturn("/order/checkout/"));
        return;
      }
      await bootstrap();
    })();
    return () => {
      cancelled = true;
    };
    // bootstrap is intentionally invoked once on mount after auth check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadPublishedLineNames(): Promise<void> {
    try {
      const menu = await getCustomerMenu({ brandId });
      if (!menu.ok) return;
      publishedNamesRef.current = menu.data.menu.items.map((item) => ({
        variantId: item.variantId,
        name: item.name,
      }));
    } catch {
      publishedNamesRef.current = [];
    }
  }

  async function bootstrap(): Promise<void> {
    showTextError(null);
    await loadPublishedLineNames();
    const guest = readGuestCartCredential();
    const customerCartResult = await getActiveCart(brandId, { guestToken: false });
    if (!customerCartResult.ok && customerCartResult.code !== "CART_NOT_FOUND") {
      if (customerCartResult.code === "NETWORK_ERROR") {
        setScreen("error");
        showCommerceFailure(customerCartResult);
        return;
      }
      if (customerCartResult.code === "CUSTOMER_AUTH_REQUIRED") {
        window.location.assign(loginUrlWithReturn("/order/checkout/"));
        return;
      }
    }
    const customerCart = customerCartResult.ok ? customerCartResult.data.cart : null;

    if (guest && !customerCart) {
      const claimed = await claimGuestCart({
        brandId,
        expectedGuestRevision: guest.revision,
      });
      if (!claimed.ok) {
        if (claimed.code === "CART_RECONCILIATION_CONFLICT") {
          const again = await getActiveCart(brandId, { guestToken: false });
          const existing = again.ok ? again.data.cart : null;
          if (existing) {
            setGuestRevision(guest.revision);
            setCustomerRevision(existing.revision);
            setScreen("conflict");
            return;
          }
        }
        if (claimed.code === "CART_EXPIRED" || claimed.code === "CART_NOT_FOUND") {
          clearGuestCartCredential();
        } else {
          setScreen("error");
          showCommerceFailure(claimed);
          return;
        }
      } else {
        clearGuestCartCredential();
        setCart(claimed.data.cart);
        await continueWithCart(claimed.data.cart);
        return;
      }
    }

    if (guest && customerCart) {
      setGuestRevision(guest.revision);
      setCustomerRevision(customerCart.revision);
      const reconciled = await reconcileGuestCart({
        brandId,
        expectedGuestRevision: guest.revision,
        expectedCustomerRevision: customerCart.revision,
      });
      if (!reconciled.ok) {
        if (reconciled.code === "CART_RECONCILIATION_CONFLICT") {
          setScreen("conflict");
          return;
        }
        setScreen("error");
        showCommerceFailure(reconciled);
        return;
      }
      clearGuestCartCredential();
      setCart(reconciled.data.cart);
      await continueWithCart(reconciled.data.cart);
      return;
    }

    if (!customerCart || customerCart.lines.length === 0) {
      setCart(customerCart);
      setScreen("empty");
      return;
    }
    setCart(customerCart);
    await continueWithCart(customerCart);
  }

  async function continueWithCart(ownedCart: CommerceCart): Promise<void> {
    const active = await getActiveCheckout({ cartId: ownedCart.id });
    if (!active.ok) {
      setScreen("error");
      showCommerceFailure(active);
      return;
    }
    let current = active.data.checkout;
    if (
      current &&
      current.sourceCartRevision !== ownedCart.revision &&
      (current.status === "DRAFT" || current.status === "READY_FOR_PAYMENT")
    ) {
      // Server getActiveCheckout should already hide these; belt-and-braces.
      current = null;
    }
    if (current && current.status === "PAYMENT_PENDING") {
      // Payment authority first — never present the old snapshot as current checkout.
      // Resume id comes from server openPaymentId; session storage is cache-only.
      setCheckout(current);
      setSnapshot(current.activeSnapshot);
      showTextError(null);
      setResumePaymentId(
        resolveResumePaymentId({
          checkoutId: current.id,
          openPaymentId: current.openPaymentId,
          recovery: readPaymentRecovery(),
        }),
      );
      if (current.sourceCartRevision !== ownedCart.revision) {
        setCartChangedWhilePending(true);
        setScreen("cart_changed_unresolved");
        return;
      }
      setCartChangedWhilePending(false);
      setScreen("payment");
      return;
    }
    setCartChangedWhilePending(false);
    setResumePaymentId(null);
    const activationId = window.sessionStorage.getItem("boba.cartActivationId");
    if (activationId) {
      // Consume exactly once for this Cart→Checkout gesture, including reused checkout.
      window.sessionStorage.removeItem("boba.cartActivationId");
      setCartActivationId(activationId);
    }
    if (!current || activationId) {
      const started = await startCheckout({
        cartId: ownedCart.id,
        ...(activationId ? { cartActivationId: activationId } : {}),
      });
      if (!started.ok) {
        setScreen("error");
        showCommerceFailure(started);
        return;
      }
      current = started.data.checkout;
    }
    setCheckout(current);

    const listed = await listOwnAddresses();
    if (listed.ok) setAddresses(listed.data.addresses);

    if (
      current.status === "READY_FOR_PAYMENT" &&
      current.activeSnapshot &&
      current.sourceCartRevision === ownedCart.revision
    ) {
      setSnapshot(current.activeSnapshot);
      setChosenMode(current.activeSnapshot.fulfilmentMode);
      setStaleRecovery(null);
      setScreen("payment");
      return;
    }
    setSnapshot(current.activeSnapshot);
    setChosenMode(null);
    setScreen("fulfilment");
  }

  async function startFreshCheckoutFromCurrentCart(): Promise<void> {
    if (pending || !cart) return;
    setPending(true);
    showTextError(null);
    setCartChangedWhilePending(false);
    setResumePaymentId(null);
    const started = await startCheckout({ cartId: cart.id });
    setPending(false);
    if (!started.ok) {
      // Domain may still hold PAYMENT_PENDING — keep unresolved recovery, never plain dead-end.
      if (started.code === "CHECKOUT_STATE_CONFLICT" || started.code === "CHECKOUT_CONFLICT") {
        setScreen("cart_changed_unresolved");
        return;
      }
      setScreen("error");
      showCommerceFailure(started);
      return;
    }
    const fresh = started.data.checkout;
    if (fresh.status === "PAYMENT_PENDING") {
      setCheckout(fresh);
      setSnapshot(fresh.activeSnapshot);
      setResumePaymentId(
        resolveResumePaymentId({
          checkoutId: fresh.id,
          openPaymentId: fresh.openPaymentId,
          recovery: readPaymentRecovery(),
        }),
      );
      if (fresh.sourceCartRevision !== cart.revision) {
        setCartChangedWhilePending(true);
        setScreen("cart_changed_unresolved");
        return;
      }
      setCartChangedWhilePending(false);
      setScreen("payment");
      return;
    }
    await continueWithCart(cart);
  }

  async function chooseResolution(resolution: CartReconciliationResolution): Promise<void> {
    if (pending || !guestRevision || !customerRevision) return;
    setPending(true);
    showTextError(null);
    const reconciled = await reconcileGuestCart({
      brandId,
      expectedGuestRevision: guestRevision,
      expectedCustomerRevision: customerRevision,
      resolution,
    });
    setPending(false);
    if (!reconciled.ok) {
      showCommerceFailure(reconciled);
      return;
    }
    clearGuestCartCredential();
    setCart(reconciled.data.cart);
    await continueWithCart(reconciled.data.cart);
  }

  async function chooseFulfilmentMode(mode: CheckoutFulfilmentChoiceMode): Promise<void> {
    if (pending || !checkout) return;
    setPending(true);
    showTextError(null);
    setChosenMode(mode);
    const fulfilled = await setCheckoutFulfilment({
      checkoutId: checkout.id,
      expectedCheckoutRevision: checkout.revision,
      fulfilmentMode: mode,
      ...(mode === "DELIVERY" ? { pickupOutletId: null } : {}),
    });
    setPending(false);
    if (!fulfilled.ok) {
      showCommerceFailure(fulfilled);
      return;
    }
    setCheckout(fulfilled.data.checkout);
    setSnapshot(fulfilled.data.checkout.activeSnapshot);
    if (mode === "DELIVERY") {
      setPickupOutlets([]);
      setPickupPolicy(null);
      setSelectedPickupOutletId(null);
      setScreen("destination");
      return;
    }
    await loadPickupOptions(fulfilled.data.checkout);
  }

  async function loadPickupOptions(currentCheckout: CommerceCheckout): Promise<void> {
    setPickupLoading(true);
    showTextError(null);
    setScreen("pickup");
    const options = await listCheckoutPickupOptions({ checkoutId: currentCheckout.id });
    setPickupLoading(false);
    if (!options.ok) {
      showCommerceFailure(options);
      setPickupPolicy("UNAVAILABLE");
      setPickupOutlets([]);
      setSelectedPickupOutletId(null);
      return;
    }
    setPickupPolicy(options.data.selectionPolicy);
    setPickupOutlets(options.data.outlets);
    const pickupAttention = presentCheckoutItemAttention(
      options.data.merchandiseProblems,
      namedCartLinesForCheckout({
        cart,
        catalog: { items: publishedNamesRef.current },
        snapshotLines: currentCheckout.activeSnapshot?.lines ?? snapshot?.lines,
      }),
    );
    if (
      (options.data.selectionPolicy === "UNAVAILABLE" || options.data.outlets.length === 0) &&
      pickupAttention.length > 0
    ) {
      setCheckoutError(null);
      setItemAttention(pickupAttention);
    }
    if (options.data.selectionPolicy === "AUTO_SELECT" && options.data.outlets.length === 1) {
      setSelectedPickupOutletId(options.data.outlets[0]!.outletId);
    } else if (
      currentCheckout.pickupOutletId &&
      options.data.outlets.some((o) => o.outletId === currentCheckout.pickupOutletId)
    ) {
      setSelectedPickupOutletId(currentCheckout.pickupOutletId);
    } else {
      setSelectedPickupOutletId(null);
    }
  }

  async function continuePickupWithOutlet(): Promise<void> {
    if (pending || !checkout || !selectedPickupOutletId) return;
    setPending(true);
    showTextError(null);
    const fulfilled = await setCheckoutFulfilment({
      checkoutId: checkout.id,
      expectedCheckoutRevision: checkout.revision,
      fulfilmentMode: "PICKUP",
      pickupOutletId: selectedPickupOutletId,
    });
    if (!fulfilled.ok) {
      setPending(false);
      showCommerceFailure(fulfilled);
      return;
    }
    const nextCheckout = fulfilled.data.checkout;
    setCheckout(nextCheckout);
    const evaluated = await evaluateCheckout({
      checkoutId: nextCheckout.id,
      expectedCheckoutRevision: nextCheckout.revision,
    });
    setPending(false);
    if (!evaluated.ok) {
      showCommerceFailure(evaluated);
      return;
    }
    adoptEvaluated(evaluated.data);
    setChosenMode("PICKUP");
    await openTiming(evaluated.data.checkout);
  }

  async function openTiming(current: CommerceCheckout): Promise<void> {
    setScreen("timing");
    setTimingLoading(true);
    showTextError(null);
    const listed = await listCheckoutScheduledWindows({ checkoutId: current.id });
    setTimingLoading(false);
    if (!listed.ok) {
      setScheduledWindows(null);
      showCommerceFailure(listed);
      return;
    }
    setScheduledWindows(listed.data);
    setSelectedWindowStart(current.scheduledWindowStartAt ?? null);
  }

  async function confirmTiming(
    choice:
      | Readonly<{ timing: "ASAP" }>
      | Readonly<{ timing: "SCHEDULED"; startAt: string; endAt: string }>,
  ): Promise<void> {
    if (pending || !checkout) return;
    setPending(true);
    showTextError(null);
    let current = checkout;
    const saved = await setCheckoutFulfilmentTiming({
      checkoutId: current.id,
      expectedCheckoutRevision: current.revision,
      fulfilmentTiming: choice.timing,
      ...(choice.timing === "SCHEDULED"
        ? { scheduledWindowStartAt: choice.startAt, scheduledWindowEndAt: choice.endAt }
        : {}),
    });
    if (!saved.ok) {
      setPending(false);
      showCommerceFailure(saved);
      if (saved.code === "CHECKOUT_STATE_CONFLICT" || saved.code === "CHECKOUT_REPRICED") {
        await openTiming(current);
      }
      return;
    }
    current = saved.data.checkout;
    setCheckout(current);
    const evaluated = await evaluateCheckout({
      checkoutId: current.id,
      expectedCheckoutRevision: current.revision,
    });
    setPending(false);
    if (!evaluated.ok) {
      showCommerceFailure(evaluated);
      if (evaluated.code === "CHECKOUT_STATE_CONFLICT" || evaluated.code === "CHECKOUT_REPRICED") {
        await openTiming(evaluated.ok ? current : current);
      }
      return;
    }
    adoptEvaluated(evaluated.data);
    setScreen("review");
  }

  async function applyDestinationDraft(draft: CheckoutDestinationDraft): Promise<void> {
    if (pending || !checkout) return;
    setPending(true);
    showTextError(null);

    let destinationCheckout = checkout;

    if (draft.kind === "UPDATE_SAVED_COORDINATES") {
      const updated = await updateOwnAddress(draft.savedAddressId, { coordinates: draft.coordinates });
      if (!updated.ok) {
        setPending(false);
        showCommerceFailure(updated);
        return;
      }
      const dest = await setCheckoutDestination({
        checkoutId: checkout.id,
        expectedCheckoutRevision: checkout.revision,
        destination: { kind: "SAVED_ADDRESS", savedAddressId: draft.savedAddressId },
      });
      if (!dest.ok) {
        setPending(false);
        showCommerceFailure(dest);
        return;
      }
      destinationCheckout = dest.data.checkout;
    } else if (draft.kind === "SAVED_ADDRESS") {
      const dest = await setCheckoutDestination({
        checkoutId: checkout.id,
        expectedCheckoutRevision: checkout.revision,
        destination: { kind: "SAVED_ADDRESS", savedAddressId: draft.savedAddressId },
      });
      if (!dest.ok) {
        setPending(false);
        showCommerceFailure(dest);
        return;
      }
      destinationCheckout = dest.data.checkout;
    } else if (draft.kind === "NEW_SAVED_ADDRESS") {
      const created = await createOwnAddress({
        ...draft.createInput,
        makeDefault: addresses.length === 0,
      });
      if (!created.ok) {
        setPending(false);
        showCommerceFailure(created);
        return;
      }
      setAddresses((current) => [...current, created.data.address]);
      const dest = await setCheckoutDestination({
        checkoutId: checkout.id,
        expectedCheckoutRevision: checkout.revision,
        destination: { kind: "SAVED_ADDRESS", savedAddressId: created.data.address.id },
      });
      if (!dest.ok) {
        setPending(false);
        showCommerceFailure(dest);
        return;
      }
      destinationCheckout = dest.data.checkout;
    } else {
      const dest = await setCheckoutDestination({
        checkoutId: checkout.id,
        expectedCheckoutRevision: checkout.revision,
        destination: {
          kind: "ONE_TIME_ADDRESS",
          recipientName: draft.recipientName,
          recipientPhone: draft.recipientPhone,
          addressLine1: draft.addressLine1,
          addressLine2: draft.addressLine2,
          landmark: draft.landmark,
          locality: draft.locality,
          city: draft.city,
          stateCode: draft.stateCode,
          postalCode: draft.postalCode,
          coordinates: draft.coordinates,
          label: draft.label,
        },
      });
      if (!dest.ok) {
        setPending(false);
        showCommerceFailure(dest);
        return;
      }
      destinationCheckout = dest.data.checkout;
    }

    setCheckout(destinationCheckout);
    const evaluated = await evaluateCheckout({
      checkoutId: destinationCheckout.id,
      expectedCheckoutRevision: destinationCheckout.revision,
    });
    setPending(false);
    if (!evaluated.ok) {
      showCommerceFailure(evaluated);
      return;
    }
    adoptEvaluated(evaluated.data);
    setChosenMode("DELIVERY");
    await openTiming(evaluated.data.checkout);
  }

  function adoptCheckoutRevision(revision: string): void {
    setCheckout((current) => (current ? { ...current, revision } : current));
  }

  /**
   * Back-nav into fulfilment must use authoritative server checkout revision.
   * Payment start/failure advances revision inside PaymentPanel; parent state
   * must not keep a pre-payment expectedCheckoutRevision.
   */
  async function returnToFulfilment(): Promise<void> {
    if (pending || couponPending || !checkout || !cart) return;
    // Fulfilment escape supersedes in-flight automatic recovery / coupon rebase.
    // Do not clear recovery presentation until navigation succeeds — a failed
    // escape must not re-enable Continue on an unconfirmed prior payable.
    beginReviewAsync();
    setPending(true);
    showTextError(null);
    const active = await getActiveCheckout({ cartId: cart.id });
    if (!active.ok) {
      setPending(false);
      showCommerceFailure(active);
      return;
    }
    const current = active.data.checkout;
    if (!current || current.id !== checkout.id) {
      setPending(false);
      showTextError(commerceErrorCopy("CHECKOUT_NOT_FOUND"));
      return;
    }
    setCheckout(current);
    if (current.activeSnapshot) {
      setSnapshot(current.activeSnapshot);
    }
    setPending(false);
    if (current.status === "PAYMENT_PENDING") {
      // Existing domain forbids fulfilment mutation while PAYMENT_PENDING.
      showTextError(commerceErrorCopy("CHECKOUT_STATE_CONFLICT"));
      return;
    }
    setChosenMode(null);
    setPickupOutlets([]);
    setPickupPolicy(null);
    setSelectedPickupOutletId(null);
    setStaleRecovery(null);
    setScreen("fulfilment");
  }

  useEffect(() => {
    if (screen !== "cart_changed_unresolved" || !cart) return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      const recovery = readPaymentRecovery();
      const active = await getActiveCheckout({ cartId: cart.id });
      if (cancelled) return;
      if (!active.ok) return;
      const current = active.data.checkout;
      if (current?.status === "COMPLETED") {
        const orderId = await waitForCustomerOrder();
        if (cancelled) return;
        if (orderId) {
          window.location.assign(`/order/confirmation/?orderId=${encodeURIComponent(orderId)}`);
        }
        return;
      }
      if (!current) {
        setCartChangedWhilePending(false);
        setScreen("cart_changed_fresh");
        return;
      }
      if (current.status === "PAYMENT_PENDING") {
        setCheckout(current);
        setSnapshot(current.activeSnapshot);
        setResumePaymentId(
          resolveResumePaymentId({
            checkoutId: current.id,
            openPaymentId: current.openPaymentId,
            recovery,
          }),
        );
        if (current.sourceCartRevision !== cart.revision) {
          setCartChangedWhilePending(true);
          setScreen("cart_changed_unresolved");
          return;
        }
        setCartChangedWhilePending(false);
        setScreen("payment");
        return;
      }
      if (current.sourceCartRevision !== cart.revision) {
        // READY/DRAFT after payment resolved to non-pending — safe to offer fresh checkout.
        setCartChangedWhilePending(false);
        setScreen("cart_changed_fresh");
        return;
      }
      setCartChangedWhilePending(false);
      setResumePaymentId(null);
      await continueWithCart(cart);
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [screen, cart]);

  const recoveryScreens = screen === "cart_changed_unresolved" || screen === "cart_changed_fresh";
  // Prefer explicit customer choice / sealed snapshot. Do not use Checkout's
  // historical DELIVERY default to label the first step before selection.
  const reviewMode = chosenMode ?? snapshot?.fulfilmentMode ?? null;
  const activeStep =
    screen === "fulfilment" || screen === "destination" || screen === "pickup" || screen === "timing"
      ? "fulfilment"
      : screen === "review"
        ? "review"
        : "payment";

  const freshPresentation = cartChangedRecoveryPresentation("fresh_checkout");
  const pickupLocation = snapshot?.pickupLocation ?? null;

  return (
    <main id="main-content" tabIndex={-1} className="bg-[var(--bg-page)] focus:outline-none">
      {screen === "conflict" ? (
        <ReconcileConflictDialog pending={pending} onChoose={(choice) => void chooseResolution(choice)} />
      ) : null}

      <div className="mx-auto max-w-[640px] px-5 py-12 md:py-16 flex flex-col gap-8">
        <header className="flex flex-col gap-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-tertiary)]">
            Boba Bear · Checkout
          </p>
          <h1 className="font-display text-[clamp(36px,8vw,56px)] leading-[0.95] text-[var(--text-primary)]">
            Checkout
          </h1>
          {!recoveryScreens ? (
            <CheckoutStepIndicator activeStep={activeStep} fulfilmentMode={reviewMode} />
          ) : null}
        </header>

        {screen === "loading" ? (
          <p className="font-body text-[15px] text-[var(--text-secondary)]">Preparing checkout…</p>
        ) : null}

        {itemAttention &&
        itemAttention.length > 0 &&
        screen !== "cart_changed_unresolved" &&
        screen !== "cart_changed_fresh" &&
        screen !== "fulfilment" &&
        screen !== "pickup" ? (
          <CheckoutItemAttentionNotice items={itemAttention} />
        ) : error &&
        screen !== "cart_changed_unresolved" &&
        screen !== "cart_changed_fresh" &&
        screen !== "fulfilment" &&
        screen !== "pickup" ? (
          <p role="alert" className="font-body text-[14px] text-[var(--text-secondary)]">
            {error}
          </p>
        ) : null}

        {screen === "empty" ? (
          <div className="flex flex-col gap-4">
            <p className="font-body text-[15px] text-[var(--text-secondary)]">
              Your cart is empty. Add something before checkout.
            </p>
            <Button asChild variant="primary">
              <a href="/order/">Back to menu</a>
            </Button>
          </div>
        ) : null}

        {screen === "cart_changed_unresolved" && cart ? (
          <PreviousPaymentRecoveryView
            cart={cart}
            previousSnapshot={snapshot}
            paymentSlot={
              checkout && snapshot ? (
                <PaymentPanel
                  checkout={checkout}
                  snapshot={snapshot}
                  brandId={brandId}
                  activeCartRevision={cart.revision}
                  resumePaymentId={resumePaymentId}
                  cartChangedWhilePending
                  embeddedInPreviousPaymentRecovery
                  onCheckoutRevisionChange={adoptCheckoutRevision}
                  onPaymentTerminalForCartChange={() => {
                    setCartChangedWhilePending(false);
                    setResumePaymentId(null);
                    setScreen("cart_changed_fresh");
                  }}
                  onOrderReady={(orderId) => {
                    window.location.assign(
                      `/order/confirmation/?orderId=${encodeURIComponent(orderId)}`,
                    );
                  }}
                />
              ) : null
            }
          />
        ) : null}

        {screen === "cart_changed_fresh" ? (
          <div className="flex flex-col gap-4" data-testid="cart-changed-fresh">
            <h2 className="font-body text-[18px] font-semibold text-[var(--text-primary)]">
              {freshPresentation.headline}
            </h2>
            <p className="font-body text-[14px] text-[var(--text-secondary)]">{freshPresentation.body}</p>
            <Button
              type="button"
              variant="primary"
              size="lg"
              className="min-h-[44px]"
              data-testid={freshPresentation.primaryTestId ?? "cart-changed-start-fresh"}
              disabled={pending}
              onClick={() => void startFreshCheckoutFromCurrentCart()}
            >
              {freshPresentation.primaryActionLabel}
            </Button>
            <Button asChild variant="outline" className="min-h-[44px]">
              <a
                href={freshPresentation.secondaryHref ?? "/order/cart/"}
                data-testid={freshPresentation.secondaryTestId ?? "cart-changed-review-cart"}
              >
                {freshPresentation.secondaryActionLabel}
              </a>
            </Button>
          </div>
        ) : null}

        {screen === "fulfilment" && checkout ? (
          <CheckoutFulfilmentChoice
            pending={pending}
            selectedMode={chosenMode}
            errorId="checkout-fulfilment-error"
            errorMessage={error}
            onSelect={(mode) => void chooseFulfilmentMode(mode)}
          />
        ) : null}

        {screen === "destination" && checkout ? (
          <div className="flex flex-col gap-4" data-testid="checkout-delivery-path">
            <CheckoutDestinationFlow
              brandId={brandId}
              addresses={addresses}
              pending={pending}
              onComplete={(draft) => void applyDestinationDraft(draft)}
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-[44px]"
              disabled={pending}
              data-testid="checkout-back-to-fulfilment"
              onClick={() => void returnToFulfilment()}
            >
              Change fulfilment
            </Button>
          </div>
        ) : null}

        {screen === "pickup" && checkout ? (
          <CheckoutPickupOutletStep
            pending={pending}
            loading={pickupLoading}
            selectionPolicy={pickupPolicy}
            outlets={pickupOutlets}
            selectedOutletId={selectedPickupOutletId}
            errorId="checkout-pickup-error"
            errorMessage={error}
            itemAttention={itemAttention}
            onSelectOutlet={setSelectedPickupOutletId}
            onContinue={() => void continuePickupWithOutlet()}
            onChooseDelivery={() => void chooseFulfilmentMode("DELIVERY")}
            onBackToMode={() => {
              showTextError(null);
              setChosenMode(null);
              setScreen("fulfilment");
            }}
          />
        ) : null}

        {screen === "timing" && checkout ? (
          <div className="flex flex-col gap-4">
            <CheckoutTimingChoice
              pending={pending}
              loading={timingLoading}
              mode={chosenMode === "PICKUP" ? "PICKUP" : "DELIVERY"}
              selectedTiming={
                selectedWindowStart
                  ? "SCHEDULED"
                  : checkout.fulfilmentTiming === "SCHEDULED"
                    ? "SCHEDULED"
                    : "ASAP"
              }
              selectedWindowStart={selectedWindowStart}
              windows={scheduledWindows?.windows ?? []}
              availability={scheduledWindows?.availability ?? null}
              message={scheduledWindows?.message ?? null}
              timeZone={scheduledWindows?.timeZone ?? null}
              cancellationCutoffMinutes={
                selectedWindowStart ? (scheduledWindows?.cancellationCutoffMinutes ?? null) : null
              }
              errorId="checkout-timing-error"
              errorMessage={error}
              onSelectAsap={() => {
                setSelectedWindowStart(null);
                void confirmTiming({ timing: "ASAP" });
              }}
              onSelectWindow={(window) => {
                setSelectedWindowStart(window.startAt);
                void confirmTiming({
                  timing: "SCHEDULED",
                  startAt: window.startAt,
                  endAt: window.endAt,
                });
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={pending}
              data-testid="checkout-timing-back"
              onClick={() => {
                showTextError(null);
                setScreen(chosenMode === "PICKUP" ? "pickup" : "destination");
              }}
            >
              Back
            </Button>
          </div>
        ) : null}

        {screen === "review" && snapshot && checkout ? (
          <div className="flex flex-col gap-4" data-testid="checkout-review">
            <section className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-section)] p-4">
              <h2 className="mb-2 font-body text-[15px] font-semibold text-[var(--text-primary)]">
                {snapshot.fulfilmentMode === "PICKUP" ? "Pickup" : "Delivery destination"}
              </h2>
              <p data-testid="checkout-review-timing" className="mb-2 font-body text-[14px] text-[var(--text-secondary)]">
                {snapshot.fulfilmentTiming === "SCHEDULED" &&
                snapshot.scheduledWindowStartAt &&
                snapshot.scheduledWindowEndAt &&
                snapshot.scheduledTimezone
                  ? snapshot.fulfilmentMode === "DELIVERY"
                    ? `Delivery window ${formatOutletLocalWindowLabel(
                        new Date(snapshot.scheduledWindowStartAt),
                        new Date(snapshot.scheduledWindowEndAt),
                        snapshot.scheduledTimezone,
                      )} (${snapshot.scheduledTimezone})`
                    : `Pickup window ${formatOutletLocalWindowLabel(
                        new Date(snapshot.scheduledWindowStartAt),
                        new Date(snapshot.scheduledWindowEndAt),
                        snapshot.scheduledTimezone,
                      )} (${snapshot.scheduledTimezone})`
                  : "As soon as possible"}
              </p>
              {snapshot.fulfilmentMode === "PICKUP" && pickupLocation ? (
                <div data-testid="checkout-review-pickup" className="flex flex-col gap-1">
                  <p className="font-body text-[14px] font-semibold text-[var(--text-primary)]">
                    {fulfilmentModeLabel("PICKUP")} · {pickupLocation.displayName}
                  </p>
                  {pickupAddressLines(pickupLocation).map((line) => (
                    <p key={line} className="font-body text-[14px] text-[var(--text-secondary)]">
                      {line}
                    </p>
                  ))}
                  {pickupLocation.instructions ? (
                    <p className="mt-1 font-body text-[14px] text-[var(--text-primary)]">
                      <span className="font-semibold">Instructions: </span>
                      {pickupLocation.instructions}
                    </p>
                  ) : null}
                  {!snapshotHasDeliveryFee(snapshot) ? (
                    <p
                      data-testid="checkout-review-no-delivery-fee"
                      className="mt-2 font-body text-[13px] text-[var(--text-secondary)]"
                    >
                      No delivery fee
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="font-body text-[14px] text-[var(--text-secondary)]">
                  {destinationSummary(snapshot) ?? "Delivery destination confirmed"}
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                className="mt-3 min-h-[44px]"
                data-testid="checkout-back-to-delivery"
                disabled={pending || couponPending}
                onClick={() => void returnToFulfilment()}
              >
                {snapshot.fulfilmentMode === "PICKUP" ? "Change fulfilment" : "Edit delivery"}
              </Button>
            </section>
            <CheckoutSnapshotLineList
              title="Your items"
              lines={narrowCheckoutSnapshotLines(snapshot.lines)}
            />
            <div ref={reviewSummaryRef}>
              <CommercialOfferStack
                explanation={reviewMoneyConfirmed ? reviewExplanation : null}
                payableLabel={IMP036J_COPY.TOTAL_PAYABLE}
                payablePaise={
                  reviewMoneyConfirmed ? snapshot.grandTotalPaise : "0"
                }
                fulfilmentMode={snapshot.fulfilmentMode}
                baseSnapshot={reviewMoneyConfirmed ? snapshot : null}
                stale={staleRecovery != null}
                staleMessage={staleRecovery?.message ?? null}
                giftGone={giftGone}
                dropped={offerDropped}
                showGiftConflict={showGiftConflict}
                complimentaryName={
                  reviewMoneyConfirmed
                    ? narrowCheckoutSnapshotLines(snapshot.lines).find(
                        (line) => line.lineOrigin === "complimentary_offer",
                      )?.productName ?? null
                    : null
                }
                hidePayable={!reviewMoneyConfirmed}
                waitingText={
                  couponPending
                    ? IMP036J_COPY.CHECKING
                    : reviewMoneyConfirmed
                      ? null
                      : IMP036J_COPY.UPDATING
                }
              />
            </div>
            <Button
              type="button"
              variant="primary"
              size="lg"
              data-testid="continue-to-payment"
              disabled={pending || couponPending || !reviewMoneyConfirmed}
              onClick={() => {
                // Case E — clear presentation recovery once the customer proceeds
                // on a confirmed Review. Does not clear payment/checkout authority.
                setStaleRecovery(null);
                setScreen("payment");
              }}
            >
              Continue to payment
            </Button>
            <CouponField
              code={couponDraft || cart?.manualCouponCode || ""}
              appliedCode={cart?.manualCouponCode ?? null}
              pending={couponPending}
              disabled={pending}
              onCodeChange={(value) => {
                setCouponDraft(value);
                setCouponStatusOverride(null);
              }}
              onApply={() => {
                if (!cart) return;
                void mutateReviewCoupon(
                  () =>
                    applyCartCoupon({
                      brandId,
                      couponCode: submittedReviewCouponCode(),
                      expectedRevision: cart.revision,
                      sourceCommandId: crypto.randomUUID(),
                      reviewSurfaceToken,
                    }),
                  cart.manualCouponCode ? "change" : "apply",
                );
              }}
              onRemove={() => {
                if (!cart) return;
                void mutateReviewCoupon(
                  () =>
                    removeCartCoupon({
                      brandId,
                      expectedRevision: cart.revision,
                      sourceCommandId: crypto.randomUUID(),
                      reviewSurfaceToken,
                    }),
                  "remove",
                );
              }}
              statusText={
                (
                  couponStatusOverride ??
                  couponFieldStatusFromExplanation({
                    explanation: reviewExplanation,
                    fulfilmentMode: snapshot.fulfilmentMode,
                  })
                )?.text ?? null
              }
              statusTone={
                (
                  couponStatusOverride ??
                  couponFieldStatusFromExplanation({
                    explanation: reviewExplanation,
                    fulfilmentMode: snapshot.fulfilmentMode,
                  })
                )?.tone ?? null
              }
              invalid={
                (
                  couponStatusOverride ??
                  couponFieldStatusFromExplanation({
                    explanation: reviewExplanation,
                    fulfilmentMode: snapshot.fulfilmentMode,
                  })
                )?.invalid
              }
              retryVisible={couponStatusOverride?.retryVisible}
              onRetry={() => {
                if (!cart) return;
                if (lastCouponActionRef.current === "remove") {
                  void mutateReviewCoupon(
                    () =>
                      removeCartCoupon({
                        brandId,
                        expectedRevision: cart.revision,
                        sourceCommandId: crypto.randomUUID(),
                        reviewSurfaceToken,
                      }),
                    "retry",
                  );
                  return;
                }
                void mutateReviewCoupon(
                  () =>
                    applyCartCoupon({
                      brandId,
                      couponCode: submittedReviewCouponCode(),
                      expectedRevision: cart.revision,
                      sourceCommandId: crypto.randomUUID(),
                      reviewSurfaceToken,
                    }),
                  "retry",
                );
              }}
              returnPath="/order/checkout/"
              showSignIn={
                (
                  couponStatusOverride ??
                  couponFieldStatusFromExplanation({
                    explanation: reviewExplanation,
                    fulfilmentMode: snapshot.fulfilmentMode,
                  })
                )?.showSignIn
              }
              focusInputToken={couponFocusInputToken || null}
              focusAction={couponFocusAction}
              focusActionToken={couponFocusActionToken || null}
              focusResultToken={couponFocusResultToken || null}
            />
          </div>
        ) : null}

        {screen === "payment" && snapshot && checkout && !cartChangedWhilePending ? (
          <div className="flex flex-col gap-4" data-testid="checkout-ready">
            <CheckoutSnapshotLineList
              title="Your items"
              lines={narrowCheckoutSnapshotLines(snapshot.lines)}
            />
            <PaymentPanel
              checkout={checkout}
              snapshot={snapshot}
              brandId={brandId}
              activeCartRevision={cart?.revision}
              resumePaymentId={resumePaymentId}
              onCheckoutRevisionChange={adoptCheckoutRevision}
              onBackToReview={(revision) => {
                adoptCheckoutRevision(revision);
                setScreen("review");
              }}
              onStaleReview={(code) => {
                void recoverStaleReview(code);
              }}
              onOrderReady={(orderId) => {
                window.location.assign(`/order/confirmation/?orderId=${encodeURIComponent(orderId)}`);
              }}
            />
          </div>
        ) : null}
      </div>
    </main>
  );
}
