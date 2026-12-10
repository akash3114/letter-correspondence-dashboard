# Microsoft Entra SSO — operator and security guide

Status: implemented in code on 2026-12-10; local tests and non-production
migration rehearsal are recorded in the final report. Real-tenant UAT, staging
and production rollout remain **NOT VERIFIED** until the handoff items at the
end of this document are completed.

This guide implements the approved decisions in the 2026-12-10 plan. It does
not reopen them.

## 1. What is enforced

- **Identity is the Entra object ID (`oid`), never email, UPN,
  `preferred_username` or `sub`.** The app stores one Microsoft `Account` per
  user with `accountId = oid` and `entraTenantId = configured tenant GUID`.
- The tenant `tid`, issuer, audience and `oid` are checked in
  `validateEntraUserInfo` (`lib/auth/sso.ts`). The provider is also configured
  with the concrete tenant GUID, so its authorization and JWKS endpoints are
  tenant-scoped.
- **Allowlist only.** A person must already have an app user and an exact linked
  Microsoft account. There is no JIT signup, email/UPN matching, implicit
  linking or automatic account creation.
- **The app database is the only role/permission authority.** Entra groups,
  app roles, directory roles and token claims are never mapped to app roles or
  scopes.
- **Regular Entra users have no local password.** `User.passwordHash` remains
  required and contains an undisclosed random Argon2id hash. There is no
  credential `Account`. Password login, password change and admin password reset
  are rejected server-side for `authSource = ENTRA`.
- **Local accounts are approved exceptions / break-glass.** They require an
  exception justification on creation or conversion. There is no expiry field
  in v1; the approval register and periodic manual review are the governance
  control.
- **At least one active local Super Admin must remain.** Conversion to Entra,
  deactivation or demotion of a local Super Admin is blocked when it would leave
  zero. An Entra Super Admin does not satisfy this guard. This guard applies to
  later admin changes; a fresh environment may instead be bootstrapped directly
  in ENTRA mode (section 4A), which is an explicit Entra-only recovery choice.
- **Sessions:** local sessions keep the existing idle timeout behaviour. Entra
  sessions have a 48-hour absolute cap in addition to the idle timeout. The cap
  is derived from the immutable `Session.createdAt` and clamped on provider
  session creation and on every `getCurrentUser` refresh.
- **Admin deactivation immediately deletes all sessions** (existing behaviour,
  covered by tests).
- **Public Better Auth mutations stay disabled.** `/api/auth/sign-in/social`
  returns 404 on the public route. Login starts through the server action
  `startSsoAction`; only `/api/auth/callback/microsoft` is public.
- **Scopes are exactly `openid profile email`.** No Graph `User.Read`, no
  `offline_access`, no profile photo, no refresh-token use. The provider is
  configured with `disableDefaultScope: true`, `disableProfilePhoto: true`,
  `updateAccountOnSignIn: false`.
- **Managed users may omit email.** The callback requires a non-empty profile
  email, so `mapProfileToUser` supplies a deterministic, non-deliverable
  placeholder `<oid>@entra.placeholder.invalid` only in flight. It is not
  persisted for a pre-linked account: `User.authEmail` stays null and the real
  contact email, if provided, stays in `User.email`.
- **Audit is best-effort and never blocks login.** SSO events use
  `auth.sso.*` and never contain tokens, secrets, authorization codes or email
  addresses.

## 2. Entra app registration

Create a **separate app registration for dev, staging and production**. Do not
share client IDs, certificates or redirect URIs between environments.

For each environment:

1. **Supported account types:** single tenant only.
2. **Redirect URI:** Web platform, exact value:
   `https://<canonical-host>/api/auth/callback/microsoft`.
   The app derives this from `BETTER_AUTH_URL`; do not add wildcards.
3. **Certificates & secrets:** production uses a certificate/private key.
   Upload the public certificate to the registration and keep the private key in
   the deployment secret manager. No production client secret.
4. **Authentication:** do not enable implicit grant or public client flows.
   The app uses authorization code + PKCE and a confidential client assertion.
5. **API permissions:** Microsoft Graph is **not required**. The only scopes
   requested are `openid`, `profile` and `email` (OpenID Connect permissions).
   Do not grant `User.Read`, `offline_access` or mail/file permissions.
6. **Enterprise application:** require user assignment. Only the approved
   allowlist population should be assigned.
7. **Conditional Access:** production must require MFA (and any approved
   compliant-device/location policy) for this enterprise app. Record the policy
   name, scope and evidence in the environment's access review file.
8. **Token configuration:** no optional claims are needed. The app reads `oid`,
   `tid`, `iss`, `aud`, `sub`, `name`, `email` when present, from the ID token.

## 3. Configuration

The loader is `lib/auth/entra-config.ts`. It is lazy and fail-closed:

- No Entra variables in development/test → SSO is disabled; local login remains.
- Any partial configuration, invalid GUID, origin mismatch, unreadable file,
  mismatched key/certificate, expired certificate or missing production
  configuration → startup/login fails closed.
- Production requires `ENTRA_CLIENT_CERTIFICATE`/`ENTRA_PRIVATE_KEY` (or their
  `_FILE` variants) and rejects `ENTRA_CLIENT_SECRET`.
- `BETTER_AUTH_URL` and `APP_ORIGIN` must be the same canonical origin.
  Production must use `https`.

Required/optional variables:

| Variable                        | Required | Notes                                                                                            |
| ------------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `ENTRA_TENANT_ID`               | yes      | Concrete tenant GUID, never `common`/`organizations`.                                            |
| `ENTRA_CLIENT_ID`               | yes      | App registration client ID (GUID).                                                               |
| `ENTRA_AUTHORITY`               | no       | Default `https://login.microsoftonline.com`. Sovereign clouds may override with an https origin. |
| `ENTRA_CLIENT_CERTIFICATE_FILE` | prod     | PEM certificate file. Preferred over inline.                                                     |
| `ENTRA_PRIVATE_KEY_FILE`        | prod     | PEM private key file. Preferred over inline.                                                     |
| `ENTRA_CLIENT_CERTIFICATE`      | prod alt | Inline PEM chain; first certificate is the leaf.                                                 |
| `ENTRA_PRIVATE_KEY`             | prod alt | Inline PEM private key.                                                                          |
| `ENTRA_CLIENT_SECRET`           | dev only | Short-lived development secret; rejected in production.                                          |
| `BETTER_AUTH_URL`               | yes      | Canonical app origin, no path.                                                                   |
| `APP_ORIGIN`                    | prod     | Must equal `BETTER_AUTH_URL`; used for the fixed callback/error URLs.                            |

Never pass certificates, private keys or client secrets as Docker build args.
The Compose file forwards them as runtime environment variables only, and
production should inject them from the secret manager.

The client assertion is built by `lib/auth/entra-client-assertion.ts`:

- `alg = PS256`
- `x5t#S256` = base64url SHA-256 of the leaf certificate DER
- `iss`/`sub` = client ID, `aud` = the tenant token endpoint
- fresh `jti` for every assertion, 300-second lifetime
- no key or certificate material in logs or errors

## 4. Provisioning, relinking and conversion

All operations are in `/admin/users` and are audited. They are transactional and
require a Super Admin with `configure` access.

### Add an Entra user

1. Confirm the person is approved for the app (allowlist/enterprise assignment).
2. Get the **object ID** from Entra (the user's `oid`, not the UPN/email).
3. Use **Add a Microsoft Entra user**. Enter username, display name, optional
   contact email, role and the oid.
4. The app creates `User.authSource = ENTRA`, one Microsoft account and no
   credential account. The contact email is stored only in `User.email`.

### Bootstrap the first Super Admin in ENTRA mode (fresh environment only)

`db:seed` keeps LOCAL as the backward-compatible default. A fresh deployment can
instead create its first Super Admin as an Entra-only identity:

1. Confirm the person's exact Entra object ID (`oid`), not email or UPN, and the
   target tenant GUID.
2. Set `SEED_ADMIN_AUTH_SOURCE=ENTRA`, `ENTRA_TENANT_ID`, `SEED_ADMIN_OID`, and
   the desired `SEED_ADMIN_USERNAME`/`SEED_ADMIN_DISPLAY_NAME`.
3. Run the seed once from an operator checkout, or set `RUN_SEED=true` for the
   first container start and then return it to `false`:

   ```bash
   SEED_ADMIN_AUTH_SOURCE=ENTRA \
   ENTRA_TENANT_ID="<tenant-guid>" \
   SEED_ADMIN_OID="<entra-object-id>" \
   SEED_ADMIN_USERNAME="entra-admin" \
   npm run db:seed
   ```

   Replace `<entra-object-id>` with the exact object ID from Entra.

The seed validates both GUIDs, lowercases them, and requires no
`SEED_ADMIN_PASSWORD`. It creates one active `SUPER_ADMIN` with
`authSource = ENTRA`, `mustChangePassword = false`, an undisclosed random
Argon2id password hash, `authEmail = null`, no credential account, and exactly
one Microsoft account bound to the configured oid and tenant. The
`user.seeded` audit event records the Entra auth source and oid. Seeding the
user does not configure SSO itself: the environment still needs the app
registration configuration from section 3 (`ENTRA_CLIENT_ID`, redirect URI, and
certificate/private-key credential) before the account can sign in.

- An existing username is left unchanged and is never converted between LOCAL
  and ENTRA; use the explicit admin conversion flow for that.
- If the oid is already linked to another user, the seed fails and writes
  nothing.
- ENTRA-only means there is **no local break-glass Super Admin**. If Entra
  sign-in is unavailable, recovery depends on the tenant identity path and an
  approved out-of-band database procedure. Operators choosing this bootstrap
  intentionally accept that risk and must record it in the environment's
  access/recovery record.
- The admin UI's last-local-admin guard is not removed. It still blocks a later
  local-to-Entra conversion or deactivation that would leave zero active local
  Super Admins.

### Relink an Entra identity

Use **Update Entra oid** when Entra recreates the account and the oid changes.
This updates the one Microsoft account, revokes the user's sessions and audits
`auth.sso.account.relinked`. The old oid can no longer sign in.

### Convert an approved local exception to Entra

Use **Convert to Microsoft Entra**, provide the oid and a conversion
justification. The credential account is removed, sessions are revoked and the
local password hash is replaced with an undisclosed random Argon2id hash. The
last active local Super Admin guard applies.

### Convert an Entra user to a local exception

Use **Convert to local exception**, set a temporary local password and record
the approval/justification. The Microsoft account is removed, a credential
account is created, `mustChangePassword` becomes true and all sessions are
revoked. Local `authEmail` is left null to avoid a unique-email collision; the
person signs in with their username.

### Local exception register

There is no expiry column in v1. Keep an approval register outside the app with:

- person, username, role, business owner and approving manager;
- reason the exception is needed (break-glass, contractor, integration test);
- creation/change date and the audit event reference;
- review date and outcome;
- removal/conversion date.

Approval justification text must not contain email addresses, tokens, secrets or
credentials. Use a short approval reference (for example `SEC-2026-014`) instead.
The admin action rejects unsafe text before writing the user or audit event.

Review active local accounts at least quarterly and after any privileged
personnel change. Remove or convert exceptions that are no longer approved.

Do **not** run `npm run seed:access` or `npm run seed:demo-claims` in
production; those commands create demonstration local accounts. A one-time
`npm run db:seed` / `RUN_SEED=true` is allowed only for a deliberate fresh
bootstrap (LOCAL or ENTRA as documented above), and `RUN_SEED` must return to
`false` afterwards. In production, provision people through **Add a Microsoft
Entra user**, and keep separately controlled local Super Admin break-glass
account(s) unless the environment intentionally chose ENTRA-only bootstrap.

## 5. Session and lifecycle rules

- Local: existing 7-day cookie horizon, settings-driven idle timeout.
- Entra: 48-hour absolute cap from `Session.createdAt` plus the same idle timeout.
  At 47:59 an Entra session is still valid and its expiry is clamped to the cap;
  at exactly 48:00 it is rejected and deleted.
- Issuance binds the validated Microsoft Account to `Session.authIdentity`
  (`microsoft:<oid>:<tenantId>`). A PostgreSQL `BEFORE INSERT` trigger on
  `"Session"` locks the current User/Account rows and rejects the insert unless
  the current identity state matches: ENTRA active + exactly one matching
  Microsoft account + zero credential accounts; LOCAL active + null binding +
  a credential account. `getCurrentUser` re-reads the current Account as defense
  in depth. Relink, conversion and deactivation therefore cannot leave a stale
  in-flight callback session.
- Admin deactivation revokes every session immediately.
- `mustChangePassword` remains in `requireUser`; Entra users are provisioned with
  it false and cannot use the local password-change path.
- The Proxy remains a presence-only UX redirect and never authorizes data.

## 6. Audit vocabulary

New events:

- `auth.sso.user.provisioned`
- `auth.sso.account.linked`
- `auth.sso.account.relinked`
- `auth.sso.user.converted_to_entra`
- `auth.sso.user.converted_to_local`
- `auth.sso.login.succeeded`
- `auth.sso.login.denied`

Denial metadata contains only a static reason code (for example
`tenant_mismatch`, `account_not_linked`, `credential_account_present`). It never
contains the profile email, token, authorization code, assertion or secret.
Identities rejected before `validateUserInfo` (unknown/unlinked oid, signup
disabled, state/code failures) are audited by the callback-stage hook with the
concrete Better Auth error code as the reason, so `account_not_linked` and
`signup_disabled` are visible to monitoring even though no local user was
resolved.
Existing `auth.login.failed` records password attempts against an Entra user with
`reason: sso_only`. Audit writes are best-effort and cannot block a successful
login or change a denial into an allow.

## 7. Certificate rotation

1. Generate a new RSA key pair and certificate with the approved CA/profile.
2. Upload the new public certificate to the environment's app registration
   **before** deploying the private key. Entra accepts multiple certificates.
3. Store the new private key and certificate in the secret manager. Point
   `ENTRA_PRIVATE_KEY_FILE` and `ENTRA_CLIENT_CERTIFICATE_FILE` at the mounted
   files.
4. Deploy and verify a test sign-in in that environment. The assertion header
   must carry the new `x5t#S256` thumbprint (never log the assertion itself; use
   the app registration sign-in logs and a canary account).
5. Remove the old certificate from the app registration after the rollback
   window. Keep the old secret version until the window closes.
6. If a private key is suspected compromised: remove its certificate from the
   app registration first (this invalidates assertions), rotate the secret,
   review Entra sign-in logs and the app audit stream, then redeploy.

## 8. Monitoring and alerts

- Alert on sustained `auth.sso.login.denied` reasons:
  `tenant_mismatch`, `issuer_mismatch`, `audience_mismatch`,
  `account_not_linked`, `signup_disabled`, `account_tenant_mismatch`,
  `credential_account_present`, and repeated state/code callback errors.
- Alert on Entra sign-in failures for the enterprise app (Entra sign-in logs) and
  on certificate expiry (at least 30 days before `notAfter`).
- Alert on `auth.sso.account.relinked`, conversion events and local exception
  creation; these are rare and should be reviewed.
- Check `/api/health` and the configured document mount separately; SSO health is
  covered by the provider configuration loader failing closed.
- Do not log tokens, assertions, authorization codes or profile emails. The audit
  viewer's redaction is a viewer-only safety net, not a logging licence.

## 9. Migration and rollback

Forward migration: `prisma/migrations/20261210120000_entra_sso`.

- Additive only: `AuthSource` enum, `User.authSource` (default `LOCAL`), index,
  `Account.entraTenantId` nullable and index, `Session.authIdentity` nullable,
  and the `enforce_session_identity_binding` trigger/function
  (`20261210130000_entra_session_binding`).
- The migration **refuses to run if any Microsoft account already exists**.
  Review and backfill pre-existing links manually before applying.
- Existing users become `LOCAL`.
- Prisma client must be regenerated (`npm run db:generate`) after applying.

Rollback: `docs/migrations/entra-sso-rollback.sql`.

- Refuses while any `User.authSource = ENTRA`, any Microsoft account or any
  `entraTenantId` exists.
- Deactivate/convert those users, take a backup and obtain deployment approval
  first. The script drops the session binding trigger/function,
  `Session.authIdentity`, the indexes, columns and enum; it does not touch local
  users, roles, grants, audit or history.
- Rehearsal: `npx vitest run --project db tests/entra-migration.db.test.ts`
  against the disposable test database only.

## 10. Manual handoff still required

The repository cannot verify the following without real tenant owners and
credentials. Record each as **NOT VERIFIED** until evidence exists:

1. Dev/staging/prod app registrations with exact redirect URIs, single tenant,
   certificate-only production credential, enterprise assignment and
   Conditional Access/MFA.
2. A real Entra sign-in in dev/staging using a pre-provisioned test user,
   including a managed user with no email and a B2B guest.
3. Certificate/private-key assertion acceptance by the real tenant (the
   repository test proves PS256 and `x5t#S256` structure/signature locally; it
   does not prove the tenant trusts the certificate).
4. Staging UAT with the approved personas (Super Admin, Project Manager, HO
   User, scoped denied user, Auditor), including deny/deny precedence and the
   submitter/verifier guard.
5. Production rollout approval, backup/restore evidence, monitoring wiring and
   incident/rollback owners.

When those are complete, attach the environment, date, test user (no secrets),
policy names and audit event IDs to the environment's access review record.
