"use client";

import { useCallback, useEffect, useState } from "react";

import { Alert } from "@/components/enterprise/Alert";
import { EmptyState } from "@/components/enterprise/EmptyState";
import { LoadingState } from "@/components/enterprise/LoadingState";
import { StatusBadge } from "@/components/enterprise/StatusBadge";
import {
  enterpriseFieldClass,
  enterprisePanelClass,
} from "@/components/enterprise/enterprise-tokens";
import { Button } from "@/components/ui/Button";
import {
  activateCoupon,
  activatePromotion,
  createCoupon,
  createPromotion,
  disableCoupon,
  enableCoupon,
  getPromotion,
  listCoupons,
  listPromotions,
  previewCouponConsequence,
  previewPromotionConsequence,
  retireCoupon,
  retirePromotion,
  savePromotionBenefit,
  savePromotionDraft,
  setPromotionTargets,
  type Coupon,
  type CouponStatus,
  type Promotion,
  type PromotionStatus,
  type PromotionTarget,
} from "@/lib/administration/commercial-promotions";
import {
  describeAdminFailure,
  fieldErrorFromResult,
  MOBILE_AUTHORING_MESSAGE,
} from "@/lib/administration/commercial-errors";
import { parseInrToPaise } from "@/lib/administration/commercial-money";
import { cn } from "@/lib/utils";
import { CHARGE_DEFINITION_DELIVERY_ID } from "@/shared/pricing/constants";
import {
  COPY_CANCEL,
  COPY_OP_AUTO,
  COPY_OP_COUPON,
  COPY_OP_COUPON_CODE_HELP,
  COPY_OP_COUPON_CODE_LABEL,
  COPY_OP_COUPON_CODE_REQUIRED,
  COPY_OP_COUPON_CREATED_DRAFT,
  COPY_OP_DELIVERY,
  COPY_OP_GIFT,
  COPY_OP_IDENTIFIER_HELP,
  COPY_OP_IDENTIFIER_INVALID,
  COPY_OP_IDENTIFIER_LABEL,
  COPY_OP_NO_COUPON_CODES,
  COPY_OP_ORDER,
  COPY_OP_RETIRED,
  COPY_OP_STATE_UNKNOWN,
  COPY_RETIRE_BODY,
  COPY_RETIRE_CONFIRM,
  COPY_RETIRE_TITLE,
} from "@/shared/promotions/operator-copy";

import { ConsequenceReviewDialog } from "./ConsequenceReviewDialog";
import type { CommercialCapabilities, CommercialContext } from "./commercial-types";
import {
  describeBenefitForOperator,
  describeEligibilityForOperator,
  isValidCouponCode,
  isValidPromotionIdentifier,
  promotionReadiness,
} from "./promotion-readiness";

type PromotionsEditorProps = Readonly<{
  context: CommercialContext;
  capabilities: CommercialCapabilities;
  authoringAllowed: boolean;
  onStatus: (message: string) => void;
}>;

/** Strict positive integer parse — rejects decimals, suffixes, and empty. */
function parseStrictPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

type OfferBenefitType =
  | "percentage_discount"
  | "fixed_amount_discount"
  | "buy_x_get_y"
  | "delivery_fee_waiver"
  | "complimentary_item";

type PromotionScopeType = "brand" | "territory" | "organization" | "outlet";

type RedemptionCounts = Readonly<{
  reservedCount: number;
  consumedCount: number;
  releasedCount: number;
  applicationCount: number;
}>;

type ReviewState = Readonly<{
  kind: "promotion" | "coupon";
  id: string;
  expectedRevision: string;
  proposedStatus: string;
  couponAction?: "activate" | "disable" | "enable" | "retire";
  draftLabel: string;
  effectiveLabel: string;
  dimensions: readonly Readonly<{ label: string; value: string }>[];
}>;

export function PromotionsEditor(props: PromotionsEditorProps) {
  const { context, capabilities, authoringAllowed } = props;
  const canRead = capabilities.promotionsRead || capabilities.couponsRead;
  const canManagePromo = capabilities.promotionsManage && authoringAllowed;
  const canActivatePromo = capabilities.promotionsActivate && authoringAllowed;
  // Server activate requires promotions.manage + promotions.activate; retire requires activate only.
  const canCompletePromotionActivation = canManagePromo && canActivatePromo;
  const canRetirePromotion = canActivatePromo;
  const canManageCoupon = capabilities.couponsManage && authoringAllowed;

  const [loading, setLoading] = useState(false);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<Promotion | null>(null);
  const [benefit, setBenefit] = useState<unknown>(null);
  const [qualifierTargets, setQualifierTargets] = useState<readonly PromotionTarget[]>([]);
  const [benefitTargets, setBenefitTargets] = useState<readonly PromotionTarget[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [couponsLoaded, setCouponsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [triggerType, setTriggerType] = useState<"automatic" | "coupon">("automatic");
  const [createScopeType, setCreateScopeType] = useState<PromotionScopeType>("brand");
  const [createTerritoryId, setCreateTerritoryId] = useState("");
  const [createOrganizationId, setCreateOrganizationId] = useState("");
  const [createOutletId, setCreateOutletId] = useState("");
  const [draftName, setDraftName] = useState("");
  const [benefitType, setBenefitType] = useState<OfferBenefitType>("percentage_discount");
  const [percentageBps, setPercentageBps] = useState("1000");
  const [fixedInr, setFixedInr] = useState("");
  const [buyQuantity, setBuyQuantity] = useState("1");
  const [getQuantity, setGetQuantity] = useState("1");
  const [bogoRepeatable, setBogoRepeatable] = useState(false);
  const [maximumRewardQuantity, setMaximumRewardQuantity] = useState("");
  const [firstOrderOnly, setFirstOrderOnly] = useState(false);
  const [modeDelivery, setModeDelivery] = useState(false);
  const [modePickup, setModePickup] = useState(false);
  const [timingAsap, setTimingAsap] = useState(false);
  const [timingScheduled, setTimingScheduled] = useState(false);
  const [stackingPolicy, setStackingPolicy] = useState("exclusive");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [minInr, setMinInr] = useState("");
  const [minItemQuantity, setMinItemQuantity] = useState("");
  const [maxRedemptions, setMaxRedemptions] = useState("");
  const [maxPerCustomer, setMaxPerCustomer] = useState("");
  const [giftProductId, setGiftProductId] = useState("");
  const [giftVariantId, setGiftVariantId] = useState("");
  const [giftFieldError, setGiftFieldError] = useState<{
    field: string;
    message: string;
  } | null>(null);
  const [redemptionCounts, setRedemptionCounts] = useState<RedemptionCounts | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [couponCodeError, setCouponCodeError] = useState<string | null>(null);

  const [review, setReview] = useState<ReviewState | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!context.brandId || !capabilities.promotionsRead) return;
    setLoading(true);
    setError(null);
    const result = await listPromotions(context.brandId);
    setLoading(false);
    if (!result.ok) {
      setError(describeAdminFailure(result));
      return;
    }
    setPromotions(result.data.promotions);
  }, [capabilities.promotionsRead, context.brandId]);

  const loadDetail = useCallback(async () => {
    if (!context.brandId || !selectedId || !capabilities.promotionsRead) {
      setPromotion(null);
      setQualifierTargets([]);
      setBenefitTargets([]);
      setCoupons([]);
      setCouponsLoaded(false);
      return;
    }
    setLoading(true);
    const [promoResult, couponResult] = await Promise.all([
      getPromotion(context.brandId, selectedId),
      capabilities.couponsRead
        ? listCoupons(context.brandId, selectedId)
        : Promise.resolve(null),
    ]);
    setLoading(false);
    if (!promoResult.ok) {
      setError(describeAdminFailure(promoResult));
      return;
    }
    setPromotion(promoResult.data.promotion);
    setBenefit(promoResult.data.benefit);
    setQualifierTargets(promoResult.data.qualifierTargets);
    setBenefitTargets(promoResult.data.benefitTargets);
    setRedemptionCounts(promoResult.data.redemptionCounts);
    const loaded = promoResult.data.promotion;
    setDraftName(loaded.displayName);
    setFirstOrderOnly(loaded.firstOrderOnly === true);
    setModeDelivery(loaded.eligibleFulfilmentModes?.includes("DELIVERY") === true);
    setModePickup(loaded.eligibleFulfilmentModes?.includes("PICKUP") === true);
    setTimingAsap(loaded.eligibleFulfilmentTimings?.includes("ASAP") === true);
    setTimingScheduled(loaded.eligibleFulfilmentTimings?.includes("SCHEDULED") === true);
    setStackingPolicy(loaded.stackingPolicy);
    setStartsAt(loaded.startsAt);
    setEndsAt(loaded.endsAt ?? "");
    setMinInr(
      loaded.minimumQualifyingAmountPaise
        ? (Number(loaded.minimumQualifyingAmountPaise) / 100).toString()
        : "",
    );
    setMinItemQuantity(
      loaded.minimumItemQuantity != null ? loaded.minimumItemQuantity.toString() : "",
    );
    setMaxRedemptions(loaded.maximumRedemptions?.toString() ?? "");
    setMaxPerCustomer(loaded.maximumRedemptionsPerCustomer?.toString() ?? "");
    const loadedBenefit = promoResult.data.benefit as
      | {
          benefitType?: OfferBenefitType;
          percentageBps?: number | null;
          fixedAmountPaise?: string | null;
          buyQuantity?: number | null;
          getQuantity?: number | null;
          repeatable?: boolean | null;
          maximumRewardQuantity?: number | null;
          complimentaryProductId?: string | null;
          complimentaryVariantId?: string | null;
        }
      | null;
    if (loadedBenefit?.benefitType === "delivery_fee_waiver") {
      setBenefitType("delivery_fee_waiver");
    } else if (loadedBenefit?.benefitType === "complimentary_item") {
      setBenefitType("complimentary_item");
    } else if (loadedBenefit?.benefitType === "buy_x_get_y") {
      setBenefitType("buy_x_get_y");
      setBuyQuantity(loadedBenefit.buyQuantity?.toString() ?? "1");
      setGetQuantity(loadedBenefit.getQuantity?.toString() ?? "1");
      setBogoRepeatable(loadedBenefit.repeatable === true);
      setMaximumRewardQuantity(
        loadedBenefit.maximumRewardQuantity != null
          ? loadedBenefit.maximumRewardQuantity.toString()
          : "",
      );
    } else if (loadedBenefit?.benefitType === "fixed_amount_discount") {
      setBenefitType("fixed_amount_discount");
      setFixedInr(
        loadedBenefit.fixedAmountPaise
          ? (Number(loadedBenefit.fixedAmountPaise) / 100).toString()
          : "",
      );
    } else if (loadedBenefit?.benefitType === "percentage_discount") {
      setBenefitType("percentage_discount");
      setPercentageBps(loadedBenefit.percentageBps?.toString() ?? "1000");
    } else {
      setBenefitType("percentage_discount");
    }
    setGiftProductId(loadedBenefit?.complimentaryProductId ?? "");
    setGiftVariantId(loadedBenefit?.complimentaryVariantId ?? "");
    setGiftFieldError(null);
    setActivationError(null);
    if (
      couponResult &&
      couponResult.ok &&
      promoResult.data.promotion.triggerType === "coupon"
    ) {
      setCoupons(couponResult.data.coupons);
      setCouponsLoaded(true);
    } else {
      setCoupons([]);
      setCouponsLoaded(false);
    }
  }, [capabilities.couponsRead, capabilities.promotionsRead, context.brandId, selectedId]);

  useEffect(() => {
    // Data-fetch effect: initial loading state is set inside the async loader.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external Admin HTTP sync
    void loadList();
  }, [loadList]);

  useEffect(() => {
    // Data-fetch effect: initial loading state is set inside the async loader.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external Admin HTTP sync
    void loadDetail();
  }, [loadDetail]);

  if (!canRead) {
    return (
      <Alert tone="warning" title="Promotions read required">
        You need promotions.read or coupons.read to inspect this section.
      </Alert>
    );
  }

  if (!context.brandId) {
    return (
      <Alert tone="info" title="Select a brand">
        Choose a brand to author promotions and coupons.
      </Alert>
    );
  }

  if (loading && promotions.length === 0 && !promotion) {
    return <LoadingState label="Loading promotions…" />;
  }

  async function handleCreatePromotion() {
    if (!canManagePromo || !context.brandId) return;
    if (!isValidPromotionIdentifier(code)) {
      setIdentifierError(COPY_OP_IDENTIFIER_INVALID);
      props.onStatus(COPY_OP_IDENTIFIER_INVALID);
      return;
    }
    setIdentifierError(null);
    const outletId =
      createScopeType === "outlet"
        ? createOutletId.trim() || context.outletId || ""
        : "";
    if (createScopeType === "territory" && !createTerritoryId.trim()) {
      props.onStatus("Enter a territory id for territory scope.");
      return;
    }
    if (createScopeType === "organization" && !createOrganizationId.trim()) {
      props.onStatus("Enter an organization id for organization scope.");
      return;
    }
    if (createScopeType === "outlet" && !outletId) {
      props.onStatus("Select or enter an outlet id for outlet scope.");
      return;
    }
    setBusy(true);
    const result = await createPromotion(context.brandId, {
      code: code.trim(),
      displayName: displayName.trim(),
      scopeType: createScopeType,
      triggerType,
      startsAt: new Date().toISOString(),
      ...(createScopeType === "territory"
        ? { territoryId: createTerritoryId.trim() }
        : {}),
      ...(createScopeType === "organization"
        ? { organizationId: createOrganizationId.trim() }
        : {}),
      ...(createScopeType === "outlet" ? { outletId } : {}),
    });
    setBusy(false);
    if (!result.ok) {
      props.onStatus(describeAdminFailure(result));
      return;
    }
    setCode("");
    setDisplayName("");
    setTriggerType("automatic");
    setCreateScopeType("brand");
    setCreateTerritoryId("");
    setCreateOrganizationId("");
    setCreateOutletId("");
    setSelectedId(result.data.promotion.id);
    props.onStatus("Promotion created as draft.");
    await loadList();
  }

  async function handleSetTargets(
    targetRole: "qualifier" | "benefit",
    targetType: "all_merchandise" | "product" | "variant" | "charge",
  ) {
    if (!canManagePromo || !context.brandId || !promotion) return;
    if (targetRole === "benefit" && benefitType === "delivery_fee_waiver" && targetType !== "charge") {
      props.onStatus("Delivery fee waiver benefit target must be the canonical delivery charge.");
      return;
    }
    if (targetType === "product" && !context.productId) {
      props.onStatus("Select a product in commercial context first.");
      return;
    }
    if (targetType === "variant" && !context.variantId) {
      props.onStatus("Select a variant in commercial context first.");
      return;
    }
    setBusy(true);
    const targets =
      targetType === "all_merchandise"
        ? [
            {
              targetType: "all_merchandise" as const,
              productId: null,
              variantId: null,
              chargeDefinitionId: null,
            },
          ]
        : targetType === "charge"
          ? [
              {
                targetType: "charge" as const,
                productId: null,
                variantId: null,
                chargeDefinitionId: CHARGE_DEFINITION_DELIVERY_ID,
              },
            ]
          : targetType === "product"
            ? [
                {
                  targetType: "product" as const,
                  productId: context.productId!,
                  variantId: null,
                  chargeDefinitionId: null,
                },
              ]
            : [
                {
                  targetType: "variant" as const,
                  variantId: context.variantId!,
                  productId: null,
                  chargeDefinitionId: null,
                },
              ];
    const result = await setPromotionTargets(context.brandId, promotion.id, {
      expectedPromotionRevision: promotion.revision,
      targetRole,
      targets,
    });
    setBusy(false);
    if (!result.ok) {
      props.onStatus(`${result.code}: ${describeAdminFailure(result)}`);
      return;
    }
    props.onStatus(`${targetRole} targets updated.`);
    await loadDetail();
  }

  function formatTarget(target: PromotionTarget) {
    if (target.targetType === "product") {
      return `product ${target.productId ?? "—"}`;
    }
    if (target.targetType === "variant") {
      return `variant ${target.variantId ?? "—"}${
        target.productId ? ` (product ${target.productId})` : ""
      }`;
    }
    if (target.targetType === "all_merchandise") {
      return "all merchandise";
    }
    return `${target.targetType}${
      target.chargeDefinitionId ? ` ${target.chargeDefinitionId}` : ""
    }`;
  }

  async function handleSaveDraft() {
    if (!canManagePromo || !context.brandId || !promotion) return;
    setBusy(true);
    const modes = [
      ...(modeDelivery ? (["DELIVERY"] as const) : []),
      ...(modePickup ? (["PICKUP"] as const) : []),
    ];
    const timings = [
      ...(timingAsap ? (["ASAP"] as const) : []),
      ...(timingScheduled ? (["SCHEDULED"] as const) : []),
    ];
    const minPaise = minInr.trim() ? parseInrToPaise(minInr) : null;
    if (minInr.trim() && (minPaise === null || minPaise === "0" || minPaise.startsWith("-"))) {
      setBusy(false);
      props.onStatus("Enter a valid minimum INR amount greater than zero, or leave blank.");
      return;
    }
    let minimumItemQuantity: number | null = null;
    if (minItemQuantity.trim()) {
      const parsedQty = parseStrictPositiveInt(minItemQuantity);
      if (parsedQty === null) {
        setBusy(false);
        props.onStatus("Enter a valid minimum item quantity (positive integer), or leave blank.");
        return;
      }
      minimumItemQuantity = parsedQty;
    }
    let maximumRedemptionsValue: number | null = null;
    if (maxRedemptions.trim()) {
      maximumRedemptionsValue = parseStrictPositiveInt(maxRedemptions);
      if (maximumRedemptionsValue === null) {
        setBusy(false);
        props.onStatus("Enter a valid maximum redemptions (positive integer), or leave blank.");
        return;
      }
    }
    let maximumPerCustomerValue: number | null = null;
    if (maxPerCustomer.trim()) {
      maximumPerCustomerValue = parseStrictPositiveInt(maxPerCustomer);
      if (maximumPerCustomerValue === null) {
        setBusy(false);
        props.onStatus(
          "Enter a valid maximum redemptions per customer (positive integer), or leave blank.",
        );
        return;
      }
    }
    const result = await savePromotionDraft(context.brandId, promotion.id, {
      expectedPromotionRevision: promotion.revision,
      displayName: draftName,
      stackingPolicy,
      startsAt: startsAt || undefined,
      endsAt: endsAt ? endsAt : null,
      minimumQualifyingAmountPaise: minPaise,
      minimumItemQuantity,
      firstOrderOnly,
      eligibleFulfilmentModes: modes.length > 0 ? modes : null,
      eligibleFulfilmentTimings: timings.length > 0 ? timings : null,
      maximumRedemptions: maximumRedemptionsValue,
      maximumRedemptionsPerCustomer: maximumPerCustomerValue,
    });
    setBusy(false);
    if (!result.ok) {
      props.onStatus(describeAdminFailure(result));
      return;
    }
    props.onStatus("Promotion draft saved.");
    await loadDetail();
  }

  async function handleSaveBenefit() {
    if (!canManagePromo || !context.brandId || !promotion) return;
    setBusy(true);
    setGiftFieldError(null);
    let result;
    if (benefitType === "percentage_discount") {
      const bps = parseStrictPositiveInt(percentageBps);
      if (bps === null) {
        setBusy(false);
        props.onStatus("Enter percentage in basis points (e.g. 1000 = 10%).");
        return;
      }
      result = await savePromotionBenefit(context.brandId, promotion.id, {
        expectedPromotionRevision: promotion.revision,
        benefitType: "percentage_discount",
        percentageBps: bps,
      });
    } else if (benefitType === "fixed_amount_discount") {
      const paise = parseInrToPaise(fixedInr);
      if (paise === null) {
        setBusy(false);
        props.onStatus("Enter a valid fixed INR amount.");
        return;
      }
      result = await savePromotionBenefit(context.brandId, promotion.id, {
        expectedPromotionRevision: promotion.revision,
        benefitType: "fixed_amount_discount",
        fixedAmountPaise: paise,
      });
    } else if (benefitType === "buy_x_get_y") {
      const buy = parseStrictPositiveInt(buyQuantity);
      const get = parseStrictPositiveInt(getQuantity);
      if (buy === null || get === null) {
        setBusy(false);
        props.onStatus("Enter valid BOGO buy and get quantities.");
        return;
      }
      let maxReward: number | undefined;
      if (bogoRepeatable && maximumRewardQuantity.trim()) {
        const parsedMax = parseStrictPositiveInt(maximumRewardQuantity);
        if (parsedMax === null) {
          setBusy(false);
          props.onStatus("Enter a valid maximum reward quantity, or leave blank.");
          return;
        }
        if (parsedMax % get !== 0) {
          setBusy(false);
          props.onStatus("Maximum reward quantity must be a multiple of get quantity.");
          return;
        }
        maxReward = parsedMax;
      }
      result = await savePromotionBenefit(context.brandId, promotion.id, {
        expectedPromotionRevision: promotion.revision,
        benefitType: "buy_x_get_y",
        buyQuantity: buy,
        getQuantity: get,
        repeatable: bogoRepeatable,
        ...(bogoRepeatable && maxReward !== undefined ? { maximumRewardQuantity: maxReward } : {}),
        includeModifiers: false,
        includeBundleDeltas: false,
      });
    } else if (benefitType === "delivery_fee_waiver") {
      result = await savePromotionBenefit(context.brandId, promotion.id, {
        expectedPromotionRevision: promotion.revision,
        benefitType: "delivery_fee_waiver",
      });
    } else {
      result = await savePromotionBenefit(context.brandId, promotion.id, {
        expectedPromotionRevision: promotion.revision,
        benefitType: "complimentary_item",
        complimentaryProductId: giftProductId.trim() || context.productId || null,
        complimentaryVariantId: giftVariantId.trim() || context.variantId || null,
      });
    }
    setBusy(false);
    if (!result.ok) {
      const mapped = fieldErrorFromResult(result);
      if (result.code === "PROMOTION_COMPLIMENTARY_INVALID") {
        setGiftFieldError({
          field: mapped?.field ?? "complimentaryVariantId",
          message: mapped?.message ?? describeAdminFailure(result),
        });
      }
      props.onStatus(`${result.code}: ${describeAdminFailure(result)}`);
      return;
    }
    if (benefitType === "delivery_fee_waiver" && result.ok) {
      const targetResult = await setPromotionTargets(context.brandId, promotion.id, {
        expectedPromotionRevision: result.data.revision,
        targetRole: "benefit",
        targets: [
          {
            targetType: "charge",
            productId: null,
            variantId: null,
            chargeDefinitionId: CHARGE_DEFINITION_DELIVERY_ID,
          },
        ],
      });
      if (!targetResult.ok) {
        props.onStatus(
          `${targetResult.code}: Delivery waiver benefit saved, but canonical delivery charge target failed: ${describeAdminFailure(targetResult)}`,
        );
        await loadDetail();
        return;
      }
    }
    props.onStatus("Benefit saved on draft.");
    await loadDetail();
  }

  async function openPromotionReview(proposedStatus: PromotionStatus) {
    if (!context.brandId || !promotion) return;
    if (proposedStatus === "active" && !canCompletePromotionActivation) return;
    if (proposedStatus === "retired" && !canRetirePromotion) return;
    const result = await previewPromotionConsequence(context.brandId, promotion.id, {
      proposedStatus,
    });
    if (!result.ok) {
      setActivationError(`${result.code}: ${describeAdminFailure(result)}`);
      props.onStatus(`${result.code}: ${describeAdminFailure(result)}`);
      return;
    }
    const preview = result.data.preview;
    setReview({
      kind: "promotion",
      id: promotion.id,
      expectedRevision: preview.expectedPromotionRevision,
      proposedStatus,
      draftLabel: `Proposed status: ${preview.proposedStatus}`,
      effectiveLabel: `Current status: ${preview.currentStatus}`,
      dimensions: [
        { label: "Customer implication", value: preview.customerVisibleImplication },
        {
          label: "Supported lifecycle",
          value: preview.supportedLifecycleStates.join(", "),
        },
      ],
    });
    setReviewError(null);
    setActivationError(null);
  }

  async function openCouponReview(
    coupon: Coupon,
    proposedStatus: CouponStatus,
    couponAction: "activate" | "disable" | "enable" | "retire",
  ) {
    if (!canManageCoupon || !context.brandId) return;
    const result = await previewCouponConsequence(context.brandId, coupon.id, { proposedStatus });
    if (!result.ok) {
      props.onStatus(`${result.code}: ${describeAdminFailure(result)}`);
      return;
    }
    const preview = result.data.preview;
    setReview({
      kind: "coupon",
      id: coupon.id,
      expectedRevision: preview.expectedCouponRevision,
      proposedStatus,
      couponAction,
      draftLabel: `Proposed: ${preview.proposedStatus}`,
      effectiveLabel: `Current: ${preview.currentStatus} (${preview.canonicalCode})`,
      dimensions: [
        { label: "Customer implication", value: preview.customerVisibleImplication },
        {
          label: "Supported lifecycle",
          value: preview.supportedLifecycleStates.join(", "),
        },
      ],
    });
    setReviewError(null);
  }

  async function confirmReview() {
    if (!review || !context.brandId) return;
    setReviewBusy(true);
    setReviewError(null);
    let result;
    if (review.kind === "promotion") {
      const body = { expectedPromotionRevision: review.expectedRevision };
      result =
        review.proposedStatus === "active"
          ? await activatePromotion(context.brandId, review.id, body)
          : await retirePromotion(context.brandId, review.id, body);
    } else {
      const body = { expectedCouponRevision: review.expectedRevision };
      const action = review.couponAction ?? "activate";
      if (action === "activate") {
        result = await activateCoupon(context.brandId, review.id, body);
      } else if (action === "disable") {
        result = await disableCoupon(context.brandId, review.id, body);
      } else if (action === "enable") {
        result = await enableCoupon(context.brandId, review.id, body);
      } else {
        result = await retireCoupon(context.brandId, review.id, body);
      }
    }
    setReviewBusy(false);
    if (!result.ok) {
      const msg = `${result.code}: ${describeAdminFailure(result)}`;
      setReviewError(msg);
      if (review.kind === "promotion" && review.proposedStatus === "active") {
        setActivationError(msg);
        if (result.code === "PROMOTION_COMPLIMENTARY_INVALID") {
          const mapped = fieldErrorFromResult(result);
          setGiftFieldError({
            field: mapped?.field ?? "complimentaryVariantId",
            message: mapped?.message ?? describeAdminFailure(result),
          });
        }
      }
      return;
    }
    setReview(null);
    props.onStatus(
      review.kind === "promotion" && review.proposedStatus === "retired"
        ? COPY_OP_RETIRED
        : "Lifecycle effect applied.",
    );
    await loadList();
    await loadDetail();
  }

  async function handleCreateCoupon() {
    if (!canManageCoupon || !context.brandId || !selectedId) return;
    if (!couponCode.trim()) {
      setCouponCodeError(COPY_OP_COUPON_CODE_REQUIRED);
      return;
    }
    if (!isValidCouponCode(couponCode)) {
      setCouponCodeError(COPY_OP_COUPON_CODE_HELP);
      return;
    }
    setCouponCodeError(null);
    setBusy(true);
    const result = await createCoupon(context.brandId, selectedId, {
      origin: "manual",
      canonicalCode: couponCode.trim(),
    });
    setBusy(false);
    if (!result.ok) {
      props.onStatus(`${result.code}: ${describeAdminFailure(result)}`);
      return;
    }
    setCouponCode("");
    props.onStatus(`${COPY_OP_COUPON_CREATED_DRAFT} Code: ${result.data.coupon.canonicalCode}.`);
    await loadDetail();
  }

  function statusTone(status: string) {
    if (status === "active") return "success" as const;
    if (status === "retired" || status === "disabled") return "danger" as const;
    return "neutral" as const;
  }

  const readiness = promotion
    ? promotionReadiness({ promotion, benefit, coupons, couponsReadable: couponsLoaded })
    : null;

  return (
    <div data-testid="promotions-editor" className="space-y-4">
      {!authoringAllowed ? (
        <Alert tone="info" title="Inspection only on this viewport">
          {MOBILE_AUTHORING_MESSAGE}
        </Alert>
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {activationError ? (
        <Alert tone="danger" title="Activation readiness">
          {activationError}
        </Alert>
      ) : null}

      <div className={cn(enterprisePanelClass, "space-y-3 px-4 py-4")}>
        <h3 className="text-sm font-semibold">Promotions</h3>
        <p className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
          Lifecycle states: draft, active, retired only. Coupons may also be disabled.
        </p>
        {promotions.length === 0 ? (
          <EmptyState title="No promotions" description="Create a draft promotion to begin." />
        ) : (
          <ul className="space-y-2">
            {promotions.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={cn(
                    "w-full rounded-md px-3 py-2 text-left text-sm hover:bg-[var(--bg-surface,#2E4720)]",
                    selectedId === p.id && "bg-[var(--bg-surface,#2E4720)] font-semibold",
                  )}
                  onClick={() => setSelectedId(p.id)}
                >
                  {p.displayName}{" "}
                  <span className="text-xs font-normal text-[var(--enterprise-muted,#C4D4A8)]">
                    (identifier: {p.code})
                  </span>
                  <StatusBadge className="ml-2" tone={statusTone(p.status)}>
                    {p.status}
                  </StatusBadge>
                </button>
              </li>
            ))}
          </ul>
        )}

        {canManagePromo ? (
          <fieldset className="grid gap-2 sm:grid-cols-4" disabled={busy}>
            <legend className="mb-1 text-sm font-semibold">Create promotion</legend>
            <label className="flex flex-col gap-1 text-sm">
              <span>{COPY_OP_IDENTIFIER_LABEL}</span>
              <input
                className={cn(enterpriseFieldClass)}
                placeholder="e.g. summer-10"
                aria-label="Promotion identifier"
                aria-invalid={identifierError ? true : undefined}
                aria-describedby={identifierError ? "promotion-identifier-error" : "promotion-identifier-help"}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (identifierError) setIdentifierError(null);
                }}
              />
              {identifierError ? (
                <span id="promotion-identifier-error" role="alert" className="text-xs">
                  {identifierError}
                </span>
              ) : (
                <span
                  id="promotion-identifier-help"
                  className="text-xs text-[var(--enterprise-muted,#C4D4A8)]"
                >
                  {COPY_OP_IDENTIFIER_HELP}
                </span>
              )}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Display name</span>
              <input
                className={cn(enterpriseFieldClass)}
                placeholder="e.g. Summer 10% off"
                aria-label="Promotion display name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Trigger type</span>
              <select
                className={cn(enterpriseFieldClass)}
                aria-label="Trigger type"
                aria-describedby="trigger-type-help"
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value as "automatic" | "coupon")}
              >
                <option value="automatic">automatic</option>
                <option value="coupon">coupon</option>
              </select>
              <span id="trigger-type-help" className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
                {triggerType === "automatic" ? COPY_OP_AUTO : COPY_OP_COUPON}
              </span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Scope</span>
              <select
                className={cn(enterpriseFieldClass)}
                aria-label="Promotion scope"
                value={createScopeType}
                onChange={(e) => setCreateScopeType(e.target.value as PromotionScopeType)}
              >
                <option value="brand">brand</option>
                <option value="territory">territory</option>
                <option value="organization">organization</option>
                <option value="outlet">outlet</option>
              </select>
            </label>
            {createScopeType === "territory" ? (
              <input
                className={cn(enterpriseFieldClass)}
                placeholder="Territory id"
                aria-label="Territory id"
                value={createTerritoryId}
                onChange={(e) => setCreateTerritoryId(e.target.value)}
              />
            ) : null}
            {createScopeType === "organization" ? (
              <input
                className={cn(enterpriseFieldClass)}
                placeholder="Organization id"
                aria-label="Organization id"
                value={createOrganizationId}
                onChange={(e) => setCreateOrganizationId(e.target.value)}
              />
            ) : null}
            {createScopeType === "outlet" ? (
              <input
                className={cn(enterpriseFieldClass)}
                placeholder={context.outletId ? `Outlet (${context.outletLabel ?? context.outletId})` : "Outlet id"}
                aria-label="Outlet id"
                value={createOutletId || context.outletId || ""}
                onChange={(e) => setCreateOutletId(e.target.value)}
              />
            ) : null}
            <Button type="button" onClick={() => void handleCreatePromotion()}>
              Create
            </Button>
          </fieldset>
        ) : null}
      </div>

      {promotion ? (
        <div className={cn(enterprisePanelClass, "space-y-4 px-4 py-4")}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">{promotion.displayName}</h3>
            <StatusBadge tone={statusTone(promotion.status)}>{promotion.status}</StatusBadge>
            <span className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
              Trigger: {promotion.triggerType} —{" "}
              {promotion.triggerType === "coupon" ? COPY_OP_COUPON : COPY_OP_AUTO}
            </span>
            <span
              className="text-xs text-[var(--enterprise-muted,#C4D4A8)]"
              data-testid="promotion-identifier"
            >
              Promotion identifier: {promotion.code} (internal, not a coupon code)
            </span>
            <span className="text-xs text-[var(--enterprise-muted,#C4D4A8)]" data-testid="promotion-scope">
              Scope: {promotion.scopeType}
              {promotion.territoryId ? ` · territory ${promotion.territoryId}` : ""}
              {promotion.organizationId ? ` · organization ${promotion.organizationId}` : ""}
              {promotion.outletId ? ` · outlet ${promotion.outletId}` : ""}
            </span>
            <span className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
              Revision {promotion.revision}
            </span>
          </div>

          {readiness ? (
            <div data-testid="promotion-readiness">
              <Alert
                tone={readiness.tone === "neutral" ? "info" : readiness.tone}
                title="Customer readiness"
              >
                <p>{readiness.headline}</p>
                <p data-testid="promotion-window-readiness">{readiness.promotionWindowLabel}</p>
                <p>{readiness.cue}</p>
                {readiness.customerReadyCouponCodes.length > 0 ? (
                  <p>Customer-ready coupon codes: {readiness.customerReadyCouponCodes.join(", ")}</p>
                ) : null}
                {readiness.couponReadiness.map((row) => (
                  <p key={row.id} data-testid={`readiness-coupon-${row.code}`}>
                    {row.code}: {row.label}
                  </p>
                ))}
                {readiness.nextStep ? <p className="font-semibold">{readiness.nextStep}</p> : null}
                <ol className="mt-2 list-decimal space-y-0.5 pl-5">
                  {readiness.steps.map((step) => (
                    <li key={step.label}>
                      {step.label} — {step.done ? "done" : "to do"}
                    </li>
                  ))}
                </ol>
              </Alert>
            </div>
          ) : null}

          <div
            className="space-y-1 text-sm text-[var(--enterprise-text-secondary,#EBD9A6)]"
            data-testid="promotion-customer-meaning"
          >
            <p className="font-semibold">What customers get (saved settings)</p>
            <p data-testid="promotion-window-claim">{readiness?.promotionWindowLabel}</p>
            <p>
              {promotion.triggerType === "coupon" ? COPY_OP_COUPON : COPY_OP_AUTO}.{" "}
              {describeBenefitForOperator(benefit)}
            </p>
            <ul className="list-disc pl-5">
              {describeEligibilityForOperator(promotion).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>

          {canManagePromo && promotion.status === "draft" ? (
            <>
              <label className="flex flex-col gap-1 text-sm">
                <span>Display name</span>
                <input
                  className={cn(enterpriseFieldClass, "w-full")}
                  value={draftName}
                  aria-label="Display name"
                  onChange={(e) => setDraftName(e.target.value)}
                />
              </label>
              <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
                <legend className="text-sm font-semibold">Eligibility</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={firstOrderOnly}
                    onChange={(e) => setFirstOrderOnly(e.target.checked)}
                  />
                  First order only
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Stacking posture</span>
                  <select
                    className={cn(enterpriseFieldClass)}
                    aria-label="Stacking posture"
                    value={stackingPolicy}
                    onChange={(e) => setStackingPolicy(e.target.value)}
                  >
                    <option value="exclusive">exclusive</option>
                    <option value="combinable">combinable</option>
                  </select>
                </label>
                <fieldset className="space-y-1">
                  <legend className="text-sm">Fulfilment mode</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={modeDelivery}
                      onChange={(e) => setModeDelivery(e.target.checked)}
                    />
                    Delivery
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={modePickup}
                      onChange={(e) => setModePickup(e.target.checked)}
                    />
                    Pickup
                  </label>
                </fieldset>
                <fieldset className="space-y-1">
                  <legend className="text-sm">Timing</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={timingAsap}
                      onChange={(e) => setTimingAsap(e.target.checked)}
                    />
                    ASAP
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={timingScheduled}
                      onChange={(e) => setTimingScheduled(e.target.checked)}
                    />
                    Scheduled
                  </label>
                </fieldset>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Starts at</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Starts at"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Ends at</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Ends at"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                  />
                </label>
              </fieldset>
              <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
                <legend className="text-sm font-semibold">Limits</legend>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Minimum INR amount</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Minimum INR amount"
                    inputMode="decimal"
                    value={minInr}
                    onChange={(e) => setMinInr(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Minimum item quantity</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Minimum item quantity"
                    inputMode="numeric"
                    value={minItemQuantity}
                    onChange={(e) => setMinItemQuantity(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Maximum redemptions</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Maximum redemptions"
                    inputMode="numeric"
                    value={maxRedemptions}
                    onChange={(e) => setMaxRedemptions(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Maximum redemptions per customer</span>
                  <input
                    className={cn(enterpriseFieldClass)}
                    aria-label="Maximum redemptions per customer"
                    inputMode="numeric"
                    value={maxPerCustomer}
                    onChange={(e) => setMaxPerCustomer(e.target.value)}
                  />
                </label>
              </fieldset>
              <Button type="button" disabled={busy} onClick={() => void handleSaveDraft()}>
                Save draft
              </Button>

              <fieldset className="space-y-2" data-testid="promotion-targets" disabled={busy}>
                <legend className="text-sm font-semibold">Targets</legend>
                <div className="text-sm text-[var(--enterprise-text-secondary,#EBD9A6)]">
                  Qualifier targets:{" "}
                  {qualifierTargets.length === 0
                    ? "None configured"
                    : qualifierTargets.map(formatTarget).join("; ")}
                </div>
                <div className="text-sm text-[var(--enterprise-text-secondary,#EBD9A6)]">
                  Benefit targets:{" "}
                  {benefitTargets.length === 0
                    ? "None configured"
                    : benefitTargets.map(formatTarget).join("; ")}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSetTargets("qualifier", "all_merchandise")}
                  >
                    Set qualifier to all merchandise
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!context.productId}
                    onClick={() => void handleSetTargets("qualifier", "product")}
                  >
                    Set qualifier to selected product
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!context.variantId}
                    onClick={() => void handleSetTargets("qualifier", "variant")}
                  >
                    Set qualifier to selected variant
                  </Button>
                  {benefitType === "delivery_fee_waiver" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleSetTargets("benefit", "charge")}
                    >
                      Set benefit to delivery charge
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleSetTargets("benefit", "all_merchandise")}
                      >
                        Set benefit to all merchandise
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!context.productId}
                        onClick={() => void handleSetTargets("benefit", "product")}
                      >
                        Set benefit to selected product
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!context.variantId}
                        onClick={() => void handleSetTargets("benefit", "variant")}
                      >
                        Set benefit to selected variant
                      </Button>
                    </>
                  )}
                </div>
                {benefitType === "delivery_fee_waiver" ? (
                  <p className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
                    Delivery fee waiver benefit target is the canonical delivery charge. Qualifier
                    targets remain independently configurable.
                  </p>
                ) : !context.productId && !context.variantId ? (
                  <p className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
                    Select a product or variant in commercial context to set merchandise targets, or
                    use all merchandise.
                  </p>
                ) : null}
              </fieldset>

              <fieldset className="space-y-2" disabled={busy}>
                <legend className="text-sm font-semibold">Benefit</legend>
                <select
                  className={cn(enterpriseFieldClass)}
                  value={benefitType}
                  aria-label="Benefit type"
                  onChange={(e) => setBenefitType(e.target.value as OfferBenefitType)}
                >
                  <option value="percentage_discount">Percentage discount</option>
                  <option value="fixed_amount_discount">Fixed amount discount</option>
                  <option value="buy_x_get_y">Buy X get Y</option>
                  <option value="delivery_fee_waiver">Delivery fee waiver</option>
                  <option value="complimentary_item">Complimentary item</option>
                </select>
                {benefitType === "percentage_discount" ? (
                  <label className="flex flex-col gap-1 text-sm">
                    <span>Percentage (basis points, 1000 = 10%)</span>
                    <input
                      className={cn(enterpriseFieldClass)}
                      aria-label="Percentage basis points"
                      value={percentageBps}
                      onChange={(e) => setPercentageBps(e.target.value)}
                    />
                    <span className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">{COPY_OP_ORDER}</span>
                  </label>
                ) : null}
                {benefitType === "fixed_amount_discount" ? (
                  <label className="flex flex-col gap-1 text-sm">
                    <span>Fixed INR amount</span>
                    <input
                      className={cn(enterpriseFieldClass)}
                      value={fixedInr}
                      inputMode="decimal"
                      aria-label="Fixed INR amount"
                      onChange={(e) => setFixedInr(e.target.value)}
                    />
                    <span className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">{COPY_OP_ORDER}</span>
                  </label>
                ) : null}
                {benefitType === "buy_x_get_y" ? (
                  <fieldset className="grid gap-2 sm:grid-cols-2">
                    <legend className="text-sm">Buy X get Y</legend>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Buy quantity</span>
                      <input
                        className={cn(enterpriseFieldClass)}
                        aria-label="Buy quantity"
                        inputMode="numeric"
                        value={buyQuantity}
                        onChange={(e) => setBuyQuantity(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Get quantity</span>
                      <input
                        className={cn(enterpriseFieldClass)}
                        aria-label="Get quantity"
                        inputMode="numeric"
                        value={getQuantity}
                        onChange={(e) => setGetQuantity(e.target.value)}
                      />
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        aria-label="BOGO repeatable"
                        checked={bogoRepeatable}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setBogoRepeatable(next);
                          if (!next) setMaximumRewardQuantity("");
                        }}
                      />
                      Repeatable
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Maximum reward quantity</span>
                      <input
                        className={cn(enterpriseFieldClass)}
                        aria-label="Maximum reward quantity"
                        inputMode="numeric"
                        value={maximumRewardQuantity}
                        onChange={(e) => setMaximumRewardQuantity(e.target.value)}
                        disabled={!bogoRepeatable}
                      />
                    </label>
                  </fieldset>
                ) : null}
                {benefitType === "delivery_fee_waiver" ? (
                  <p className="text-sm text-[var(--enterprise-text-secondary,#EBD9A6)]">
                    {COPY_OP_DELIVERY}. Saving this benefit binds the canonical delivery charge
                    target.
                  </p>
                ) : null}
                {benefitType === "complimentary_item" ? (
                  <fieldset className="space-y-2">
                    <legend className="text-sm">{COPY_OP_GIFT}</legend>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Complimentary product id</span>
                      <input
                        className={cn(enterpriseFieldClass)}
                        aria-label="Complimentary product id"
                        aria-invalid={
                          giftFieldError?.field === "complimentaryProductId" ? true : undefined
                        }
                        aria-describedby={
                          giftFieldError?.field === "complimentaryProductId"
                            ? "gift-invalid-reason"
                            : undefined
                        }
                        value={giftProductId}
                        onChange={(e) => setGiftProductId(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Complimentary variant id</span>
                      <input
                        className={cn(enterpriseFieldClass)}
                        aria-label="Complimentary variant id"
                        aria-invalid={
                          giftFieldError?.field === "complimentaryVariantId" ? true : undefined
                        }
                        aria-describedby={
                          giftFieldError?.field === "complimentaryVariantId"
                            ? "gift-invalid-reason"
                            : undefined
                        }
                        value={giftVariantId}
                        onChange={(e) => setGiftVariantId(e.target.value)}
                      />
                    </label>
                    {giftFieldError ? (
                      <p id="gift-invalid-reason" role="alert" className="text-sm">
                        {giftFieldError.message}
                      </p>
                    ) : null}
                  </fieldset>
                ) : null}
                <Button type="button" disabled={busy} onClick={() => void handleSaveBenefit()}>
                  Save benefit
                </Button>
              </fieldset>
            </>
          ) : null}

          <div
            className="text-sm text-[var(--enterprise-text-secondary,#EBD9A6)]"
            data-testid="redemption-counts"
          >
            Applications: {redemptionCounts?.applicationCount ?? 0}. Reserved:{" "}
            {redemptionCounts?.reservedCount ?? 0}. Consumed: {redemptionCounts?.consumedCount ?? 0}.
            Released: {redemptionCounts?.releasedCount ?? 0}.
          </div>

          <div className="flex flex-wrap gap-2">
            {promotion.status === "draft" && canCompletePromotionActivation ? (
              <Button type="button" variant="secondary" onClick={() => void openPromotionReview("active")}>
                Review &amp; activate
              </Button>
            ) : null}
            {promotion.status !== "retired" && canRetirePromotion ? (
              <Button type="button" variant="outline" onClick={() => void openPromotionReview("retired")}>
                Review &amp; retire
              </Button>
            ) : null}
          </div>

          {capabilities.couponsRead ? (
            <div className="space-y-3 border-t border-[var(--enterprise-border,#3D6026)] pt-3">
              <h4 className="text-sm font-semibold">Coupons</h4>
              {promotion.triggerType === "automatic" ? (
                <Alert tone="info" title="Coupons require a coupon-triggered Promotion">
                  This promotion uses automatic trigger type. Create or select a coupon-triggered
                  promotion to author coupons. Coupons are not valid on automatic promotions.
                </Alert>
              ) : (
                <div className="space-y-3" data-testid="coupon-authoring">
                  <p className="text-xs text-[var(--enterprise-muted,#C4D4A8)]">
                    Customers type a coupon code at Cart or Checkout. The promotion identifier
                    above does not work as a coupon code.
                    {promotion.status === "draft"
                      ? " Coupon codes can be activated after the promotion is active."
                      : ""}
                  </p>
                  <ul className="space-y-2 text-sm">
                    {coupons.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {c.canonicalCode}{" "}
                          <StatusBadge tone={statusTone(c.status)}>{c.status}</StatusBadge>{" "}
                          <span data-testid={`coupon-readiness-${c.canonicalCode}`}>
                            {readiness?.couponReadiness.find((row) => row.id === c.id)?.label ??
                              COPY_OP_STATE_UNKNOWN}
                          </span>
                        </span>
                        {canManageCoupon ? (
                          <div className="flex flex-wrap gap-1">
                            {c.status === "draft" ? (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => void openCouponReview(c, "active", "activate")}
                              >
                                Activate
                              </Button>
                            ) : null}
                            {c.status === "active" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void openCouponReview(c, "disabled", "disable")}
                              >
                                Disable
                              </Button>
                            ) : null}
                            {c.status === "disabled" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void openCouponReview(c, "active", "enable")}
                              >
                                Enable
                              </Button>
                            ) : null}
                            {c.status !== "retired" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void openCouponReview(c, "retired", "retire")}
                              >
                                Retire
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    ))}
                    {coupons.length === 0 && couponsLoaded ? (
                      <li
                        className="text-[var(--enterprise-muted,#C4D4A8)]"
                        data-testid="coupon-empty-state"
                      >
                        {COPY_OP_NO_COUPON_CODES}
                      </li>
                    ) : null}
                  </ul>
                  {canManageCoupon ? (
                    <fieldset className="flex flex-wrap items-end gap-2" disabled={busy}>
                      <legend className="sr-only">Create coupon</legend>
                      <label className="flex flex-col gap-1 text-sm">
                        <span>{COPY_OP_COUPON_CODE_LABEL}</span>
                        <input
                          className={cn(enterpriseFieldClass)}
                          placeholder="e.g. SUMMER10"
                          aria-label="Coupon code"
                          aria-invalid={couponCodeError ? true : undefined}
                          aria-describedby={couponCodeError ? "coupon-code-error" : "coupon-code-help"}
                          value={couponCode}
                          onChange={(e) => {
                            setCouponCode(e.target.value);
                            if (couponCodeError) setCouponCodeError(null);
                          }}
                        />
                        {couponCodeError ? (
                          <span id="coupon-code-error" role="alert" className="text-xs">
                            {couponCodeError}
                          </span>
                        ) : (
                          <span
                            id="coupon-code-help"
                            className="text-xs text-[var(--enterprise-muted,#C4D4A8)]"
                          >
                            {COPY_OP_COUPON_CODE_HELP}
                          </span>
                        )}
                      </label>
                      <Button type="button" onClick={() => void handleCreateCoupon()}>
                        Create coupon
                      </Button>
                    </fieldset>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <ConsequenceReviewDialog
        open={review !== null}
        title={
          review?.kind === "promotion" && review.proposedStatus === "retired"
            ? COPY_RETIRE_TITLE
            : "Review lifecycle effect"
        }
        draftLabel={
          review?.kind === "promotion" && review.proposedStatus === "retired"
            ? COPY_RETIRE_BODY
            : (review?.draftLabel ?? "")
        }
        effectiveLabel={review?.effectiveLabel ?? ""}
        dimensions={review?.dimensions ?? []}
        revisionLabel="Expected revision"
        revisionValue={review?.expectedRevision ?? ""}
        busy={reviewBusy}
        error={reviewError}
        confirmLabel={
          review?.kind === "promotion" && review.proposedStatus === "retired"
            ? COPY_RETIRE_CONFIRM
            : "Confirm effect"
        }
        cancelLabel={COPY_CANCEL}
        initialFocus={
          (review?.kind === "promotion" && review.proposedStatus === "retired") ||
          (review?.kind === "coupon" && review.couponAction === "retire")
            ? "cancel"
            : "primary"
        }
        onCancel={() => {
          if (reviewBusy) return;
          const retiring = review?.kind === "promotion" && review.proposedStatus === "retired";
          setReview(null);
          props.onStatus(
            retiring ? "Retirement cancelled. The offer is still active." : "No effect — draft work remains.",
          );
        }}
        onConfirm={() => void confirmReview()}
      />
    </div>
  );
}
