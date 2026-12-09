
CREATE TABLE tibapay_bill_closures (
 bill_ref VARCHAR(100) PRIMARY KEY,
 hospital_ref VARCHAR(100) NOT NULL,
 amount BIGINT NOT NULL CHECK (amount BETWEEN 20000 AND 2000000),
 intake_id UUID REFERENCES tibapay_healthcare_intakes(id) ON DELETE RESTRICT,
 request_ref VARCHAR(100) NOT NULL UNIQUE,
 closed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- A closure is permanent. Do not reuse the old hospital bill reference.
CREATE FUNCTION tibapay_immutable_bill_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'TibaPay bill closure is immutable'; END; $$;
CREATE TRIGGER tibapay_bill_closure_immutable BEFORE UPDATE OR DELETE ON tibapay_bill_closures
FOR EACH ROW EXECUTE FUNCTION tibapay_immutable_bill_closure();
