-- Bind each session to the provider identity validated at issuance and enforce
-- the binding at the database boundary, atomically with the Session INSERT.
--
-- Entra sessions store `microsoft:<oid>:<tenantId>`. Local sessions leave this
-- null. The trigger locks the current User and Account rows, then rejects the
-- insert unless the current identity state matches the row. This closes the
-- relink/conversion/deactivation window between the application hook read and
-- the INSERT. `getCurrentUser` revalidates again as defense in depth.
--
-- Additive only; existing sessions are local, so null is correct.

ALTER TABLE "Session"
  ADD COLUMN "authIdentity" TEXT;

CREATE OR REPLACE FUNCTION "enforce_session_identity_binding"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_auth_source "AuthSource";
  v_is_active boolean;
  v_microsoft_count integer;
  v_credential_count integer;
  v_oid text;
  v_tenant text;
  v_expected text;
BEGIN
  SELECT "authSource", "isActive"
    INTO v_auth_source, v_is_active
    FROM "User"
   WHERE "id" = NEW."userId"
   FOR UPDATE;

  IF NOT FOUND OR v_is_active IS NOT TRUE THEN
    RAISE EXCEPTION
      'Session identity binding rejected: user is missing or inactive';
  END IF;

  -- Serialize against relink/conversion updating the linked accounts.
  PERFORM 1
    FROM "Account"
   WHERE "userId" = NEW."userId"
   FOR UPDATE;

  SELECT
    count(*) FILTER (WHERE "providerId" = 'microsoft'),
    count(*) FILTER (WHERE "providerId" = 'credential')
    INTO v_microsoft_count, v_credential_count
    FROM "Account"
   WHERE "userId" = NEW."userId";

  IF v_auth_source = 'ENTRA' THEN
    IF NEW."authIdentity" IS NULL THEN
      RAISE EXCEPTION
        'Session identity binding rejected: Entra session has no identity binding';
    END IF;
    IF v_microsoft_count <> 1 OR v_credential_count <> 0 THEN
      RAISE EXCEPTION
        'Session identity binding rejected: Entra account invariants not met';
    END IF;

    SELECT "accountId", "entraTenantId"
      INTO v_oid, v_tenant
      FROM "Account"
     WHERE "userId" = NEW."userId"
       AND "providerId" = 'microsoft';

    IF v_tenant IS NULL THEN
      RAISE EXCEPTION
        'Session identity binding rejected: Entra tenant binding is missing';
    END IF;

    v_expected := 'microsoft:' || lower(v_oid) || ':' || lower(v_tenant);
    IF NEW."authIdentity" <> v_expected THEN
      RAISE EXCEPTION
        'Session identity binding rejected: Entra identity changed';
    END IF;
  ELSIF v_auth_source = 'LOCAL' THEN
    IF NEW."authIdentity" IS NOT NULL THEN
      RAISE EXCEPTION
        'Session identity binding rejected: local session has a provider binding';
    END IF;
    IF v_credential_count < 1 THEN
      RAISE EXCEPTION
        'Session identity binding rejected: local credential account is missing';
    END IF;
  ELSE
    RAISE EXCEPTION
      'Session identity binding rejected: unsupported auth source';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "Session_identity_binding_check" ON "Session";
CREATE TRIGGER "Session_identity_binding_check"
  BEFORE INSERT ON "Session"
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_session_identity_binding"();
