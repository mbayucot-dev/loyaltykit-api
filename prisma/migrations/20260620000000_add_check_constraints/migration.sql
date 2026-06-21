-- Add DB-level check constraints for data invariants already validated at the Zod/app layer.
-- Defense-in-depth: these protect the data even if a future code path bypasses the DTO layer.

-- ---------------------------------------------------------------------------
-- Reward
-- ---------------------------------------------------------------------------

-- Date range must be strictly forward
ALTER TABLE "Reward"
  ADD CONSTRAINT "reward_valid_range_chk"
    CHECK ("validTo" > "validFrom");

-- POINTS type requires a positive pointsValue
ALTER TABLE "Reward"
  ADD CONSTRAINT "reward_points_requires_value_chk"
    CHECK (type <> 'POINTS' OR "pointsValue" IS NOT NULL),
  ADD CONSTRAINT "reward_points_value_positive_chk"
    CHECK ("pointsValue" IS NULL OR "pointsValue" > 0);

-- VOUCHER type requires a voucherValue string
ALTER TABLE "Reward"
  ADD CONSTRAINT "reward_voucher_requires_value_chk"
    CHECK (type <> 'VOUCHER' OR "voucherValue" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- Campaign
-- ---------------------------------------------------------------------------

-- Date range must be strictly forward
ALTER TABLE "Campaign"
  ADD CONSTRAINT "campaign_date_range_chk"
    CHECK ("endsAt" > "startsAt");

-- Age filter: minAge non-negative, maxAge positive, maxAge > minAge when both set
ALTER TABLE "Campaign"
  ADD CONSTRAINT "campaign_min_age_nonneg_chk"
    CHECK ("minAge" IS NULL OR "minAge" >= 0),
  ADD CONSTRAINT "campaign_max_age_positive_chk"
    CHECK ("maxAge" IS NULL OR "maxAge" > 0),
  ADD CONSTRAINT "campaign_age_range_valid_chk"
    CHECK ("minAge" IS NULL OR "maxAge" IS NULL OR "maxAge" > "minAge");

-- Birth-month filter must be a valid calendar month
ALTER TABLE "Campaign"
  ADD CONSTRAINT "campaign_birth_month_range_chk"
    CHECK ("birthMonth" IS NULL OR ("birthMonth" >= 1 AND "birthMonth" <= 12));

-- ---------------------------------------------------------------------------
-- Member
-- ---------------------------------------------------------------------------

-- Birth month (denormalised from birthDate) must be 1–12
-- (pointsBalance >= 0 is already in the init migration as Member_pointsBalance_nonneg)
ALTER TABLE "Member"
  ADD CONSTRAINT "member_birth_month_range_chk"
    CHECK ("birthMonth" >= 1 AND "birthMonth" <= 12);

-- ---------------------------------------------------------------------------
-- RewardTransaction
-- ---------------------------------------------------------------------------

-- POINTS type must record the number of points awarded
ALTER TABLE "RewardTransaction"
  ADD CONSTRAINT "txn_points_requires_awarded_chk"
    CHECK (type <> 'POINTS' OR "pointsAwarded" IS NOT NULL);

-- Points awarded must be positive when set
ALTER TABLE "RewardTransaction"
  ADD CONSTRAINT "txn_points_awarded_positive_chk"
    CHECK ("pointsAwarded" IS NULL OR "pointsAwarded" > 0);
