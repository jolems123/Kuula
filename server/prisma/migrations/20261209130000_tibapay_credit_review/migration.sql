
CREATE TABLE tibapay_credit_reviews (
 intake_id UUID PRIMARY KEY REFERENCES tibapay_healthcare_intakes(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 stage VARCHAR(40) NOT NULL DEFAULT 'officer_review' CHECK (stage IN ('officer_review','manager_review','final_review','conditional_recommendation','not_recommended')),
 evidence JSONB,
 assessment JSONB,
 officer_id UUID,
 manager_id UUID,
 final_approver_id UUID,
 reviewed_at TIMESTAMP(3),
 decided_at TIMESTAMP(3),
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (officer_id IS NULL OR manager_id IS NULL OR officer_id <> manager_id),
 CHECK (final_approver_id IS NULL OR (final_approver_id IS DISTINCT FROM officer_id AND final_approver_id IS DISTINCT FROM manager_id))
);
CREATE INDEX tibapay_credit_reviews_stage_updated_at_idx ON tibapay_credit_reviews(stage, updated_at);
