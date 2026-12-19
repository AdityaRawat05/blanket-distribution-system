"""End-to-end API, auth, RBAC, ownership, OTP handover, and concurrency tests."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import os
import sys
import time
import uuid
import boto3
import requests

BASE_URL = os.environ.get("API_URL", "http://127.0.0.1:3000").rstrip("/")
DYNAMODB_ENDPOINT = os.environ.get("DYNAMODB_ENDPOINT", "http://localhost:4566")
AWS_REGION = os.environ.get("AWS_REGION", "ap-south-1")
BUNDLES_TABLE = os.environ.get("BUNDLES_TABLE", "Bundles")

FORBIDDEN_BUNDLE_KEYS = {
    "handoverCodeHash",
    "handoverCodeExpiresAt",
    "handoverAttempts",
    "handoverCodeIssuedAt",
    "adminOverrideBy",
}


def get_bundles_table():
    """Return local/AWS DynamoDB Bundles table for deterministic expiry/cooldown test setup."""
    kwargs = {"region_name": AWS_REGION}
    if DYNAMODB_ENDPOINT:
        kwargs["endpoint_url"] = DYNAMODB_ENDPOINT
        kwargs["aws_access_key_id"] = os.environ.get("AWS_ACCESS_KEY_ID", "test")
        kwargs["aws_secret_access_key"] = os.environ.get("AWS_SECRET_ACCESS_KEY", "test")
    return boto3.resource("dynamodb", **kwargs).Table(BUNDLES_TABLE)


def wait_for_api(timeout_seconds: int = 120) -> None:
    """Wait until GET /public/activity responds."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            r = requests.get(f"{BASE_URL}/public/activity", timeout=90)
            if r.status_code == 200:
                print(f"API ready at {BASE_URL}")
                return
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError(f"API at {BASE_URL} did not become ready within {timeout_seconds}s")


def auth_headers(token: str) -> dict:
    """Return Bearer auth headers for an authenticated request."""
    return {"Authorization": f"Bearer {token}"}


def signup_user(name: str, email: str, password: str, role: str, org_name: str | None = None) -> dict:
    """Sign up a test user in local auth mode and return {token, user}."""
    payload = {
        "name": name,
        "email": email,
        "password": password,
        "requestedRole": role,
    }
    if org_name:
        payload["organizationName"] = org_name
    r = requests.post(f"{BASE_URL}/auth/signup", json=payload, timeout=30)
    assert r.status_code == 201, f"Signup failed ({r.status_code}): {r.text}"
    return r.json()


def login_user(email: str, password: str) -> dict:
    """Log in a user and return {token, user}."""
    r = requests.post(
        f"{BASE_URL}/auth/login",
        json={"email": email, "password": password},
        timeout=30,
    )
    assert r.status_code == 200, f"Login failed ({r.status_code}): {r.text}"
    return r.json()


def assert_no_internal_handover_fields(bundle_obj: dict, context_label: str) -> None:
    """Assert raw handover hashes/secrets never appear in any bundle payload."""
    leaked = FORBIDDEN_BUNDLE_KEYS.intersection(bundle_obj.keys())
    assert not leaked, f"Forbidden fields {leaked} leaked in {context_label}: {bundle_obj}"


def main() -> None:
    wait_for_api()
    tag = uuid.uuid4().hex[:8]
    bundles_table = get_bundles_table()

    # 1. Public activity works without auth, counts confirmed deliveries, and leaks no PII
    r = requests.get(f"{BASE_URL}/public/activity", timeout=30)
    assert r.status_code == 200
    pub_before = r.json()
    assert "summary" in pub_before and "collectionPoints" in pub_before
    assert pub_before["summary"]["deliveredUnits"] >= 12, pub_before
    assert "users" not in pub_before and "passwordHash" not in r.text
    print("1. Public aggregate activity endpoint verified (counts confirmed deliveries, no PII)")

    # 2. Protected endpoints reject unauthenticated callers
    assert requests.get(f"{BASE_URL}/bundles", timeout=30).status_code == 401
    assert requests.get(f"{BASE_URL}/auth/me", timeout=30).status_code == 401
    print("2. Unauthenticated access rejected with 401")

    # 3. Login seeded admin
    admin_auth = login_user("admin@blanketrun.local", "Blanket123!")
    admin_token = admin_auth["token"]
    assert admin_auth["user"]["role"] == "admin"
    assert "passwordHash" not in admin_auth["user"]
    print("3. Seeded admin logged in; no passwordHash leaked")

    # 4. Signup tests: public admin signup blocked, duplicate email rejected, invalid login rejected
    bad_admin = requests.post(
        f"{BASE_URL}/auth/signup",
        json={
            "name": "Fake Admin",
            "email": f"fakeadmin-{tag}@test.local",
            "password": "Password123!",
            "requestedRole": "admin",
        },
        timeout=30,
    )
    assert bad_admin.status_code == 400

    donor_email = f"donor-{tag}@test.local"
    donor_auth = signup_user("Test Donor", donor_email, "Password123!", "donor")
    donor_token = donor_auth["token"]
    donor_id = donor_auth["user"]["userId"]
    assert donor_auth["user"]["role"] == "donor" and donor_auth["user"]["status"] == "approved"

    dup = requests.post(
        f"{BASE_URL}/auth/signup",
        json={
            "name": "Dup Donor",
            "email": donor_email,
            "password": "Password123!",
            "requestedRole": "donor",
        },
        timeout=30,
    )
    assert dup.status_code == 409

    bad_login = requests.post(
        f"{BASE_URL}/auth/login",
        json={"email": donor_email, "password": "wrong-password"},
        timeout=30,
    )
    assert bad_login.status_code == 401

    vol_a_auth = signup_user("Volunteer A", f"vola-{tag}@test.local", "Password123!", "volunteer")
    vol_b_auth = signup_user("Volunteer B", f"volb-{tag}@test.local", "Password123!", "volunteer")
    vol_a_token, vol_a_id = vol_a_auth["token"], vol_a_auth["user"]["userId"]
    vol_b_token, vol_b_id = vol_b_auth["token"], vol_b_auth["user"]["userId"]

    shelter_a_auth = signup_user(
        "Shelter A Staff",
        f"sheltera-{tag}@test.local",
        "Password123!",
        "shelter",
        org_name=f"Asha Test Shelter {tag}",
    )
    shelter_b_auth = signup_user(
        "Shelter B Staff",
        f"shelterb-{tag}@test.local",
        "Password123!",
        "shelter",
        org_name=f"Sneha Test Shelter {tag}",
    )
    shelter_a_token, shelter_a_id = shelter_a_auth["token"], shelter_a_auth["user"]["userId"]
    shelter_b_token, shelter_b_id = shelter_b_auth["token"], shelter_b_auth["user"]["userId"]
    assert shelter_a_auth["user"]["status"] == "pending"
    print("4. Signup, duplicate rejection, bad login, and public-admin block verified")

    # 5. Pending shelter can read /auth/me, cannot create requests until approved
    me_pending = requests.get(f"{BASE_URL}/auth/me", headers=auth_headers(shelter_a_token), timeout=30)
    assert me_pending.status_code == 200 and me_pending.json()["user"]["status"] == "pending"
    assert (
        requests.post(
            f"{BASE_URL}/requests",
            headers=auth_headers(shelter_a_token),
            json={"itemType": "blanket", "quantityNeeded": 20},
            timeout=30,
        ).status_code
        == 403
    )
    print("5. Pending shelter sees status on /auth/me and is blocked from creating requests")

    # 6. Admin endpoints: donor blocked, self-suspend blocked, role change blocked, shelter approval works
    assert (
        requests.get(f"{BASE_URL}/admin/users", headers=auth_headers(donor_token), timeout=30).status_code
        == 403
    )
    admin_users = requests.get(f"{BASE_URL}/admin/users", headers=auth_headers(admin_token), timeout=30)
    assert admin_users.status_code == 200 and "passwordHash" not in admin_users.text
    assert (
        requests.patch(
            f"{BASE_URL}/admin/users/{admin_auth['user']['userId']}",
            headers=auth_headers(admin_token),
            json={"status": "rejected"},
            timeout=30,
        ).status_code
        == 400
    )
    assert (
        requests.patch(
            f"{BASE_URL}/admin/users/{donor_id}",
            headers=auth_headers(admin_token),
            json={"status": "approved", "role": "admin"},
            timeout=30,
        ).status_code
        == 400
    )
    for sid in (shelter_a_id, shelter_b_id):
        ap = requests.patch(
            f"{BASE_URL}/admin/users/{sid}",
            headers=auth_headers(admin_token),
            json={"status": "approved"},
            timeout=30,
        )
        assert ap.status_code == 200 and ap.json()["user"]["status"] == "approved"
    print("6. Admin approvals and guardrails verified")

    # 7. Donor creates donation (donorId set from identity)
    r = requests.post(
        f"{BASE_URL}/bundles",
        headers=auth_headers(donor_token),
        json={
            "collectionPoint": "Indiranagar Metro Gate 2",
            "itemType": "blanket",
            "quantity": 50,
            "donorId": "spoofed-donor-id",
        },
        timeout=30,
    )
    assert r.status_code == 201
    bundle_id = r.json()["bundle"]["id"]
    assert r.json()["bundle"]["donorId"] == donor_id

    # Generating code for an available (non-claimed) bundle fails with 409
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/handover-code",
            headers=auth_headers(admin_token),
            timeout=30,
        ).status_code
        == 409
    )
    print("7. Donor bundle creation and non-claimed code rejection verified")

    # 8. Shelter A creates request; ownership and RBAC enforced
    r = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_a_token),
        json={"shelterName": "Spoofed Name", "itemType": "blanket", "quantityNeeded": 20},
        timeout=30,
    )
    assert r.status_code == 201
    req1 = r.json()["request"]
    req1_id = req1["id"]
    assert req1["shelterUserId"] == shelter_a_id
    assert (
        requests.patch(
            f"{BASE_URL}/requests/{req1_id}",
            headers=auth_headers(shelter_b_token),
            json={"quantityNeeded": 5},
            timeout=30,
        ).status_code
        == 403
    )
    print("8. Shelter request ownership and RBAC verified")

    # 9-10. Partial claim (20 of 50) uses verified volunteerId
    r = requests.post(
        f"{BASE_URL}/bundles/{bundle_id}/claim",
        headers=auth_headers(vol_a_token),
        json={"volunteerId": vol_b_id, "requestId": req1_id, "claimQty": 20},
        timeout=30,
    )
    assert r.status_code == 200, r.text
    claimed_bundle = r.json()["claimedBundle"]
    claimed_id = claimed_bundle["id"]
    assert claimed_bundle["volunteerId"] == vol_a_id
    assert r.json()["updatedRequest"]["status"] == "closed"
    assert_no_internal_handover_fields(claimed_bundle, "POST /claim")
    print("9-10. Partial claim with verified volunteerId verified")

    # 11. Bad inputs, closed request, and mid-route shelter need change
    for bad_qty in [0, -5, "abc", 2.5]:
        assert (
            requests.post(
                f"{BASE_URL}/bundles/{bundle_id}/claim",
                headers=auth_headers(vol_a_token),
                json={"requestId": req1_id, "claimQty": bad_qty},
                timeout=30,
            ).status_code
            == 400
        )

    req2_id = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_b_token),
        json={"itemType": "blanket", "quantityNeeded": 25},
        timeout=30,
    ).json()["request"]["id"]
    requests.patch(
        f"{BASE_URL}/requests/{req2_id}",
        headers=auth_headers(shelter_b_token),
        json={"quantityNeeded": 10},
        timeout=30,
    )
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            headers=auth_headers(vol_b_token),
            json={"requestId": req2_id, "claimQty": 20},
            timeout=30,
        ).status_code
        == 409
    )
    print("11. Bad claimQty and mid-route shelter need drop rejections verified")

    # 12. Phase A OTP Handover Tests
    # 12a. Unrelated roles/shelter cannot generate code; missing bundle returns same 403
    for tok in (shelter_b_token, vol_a_token, donor_token):
        assert (
            requests.post(
                f"{BASE_URL}/bundles/{claimed_id}/handover-code",
                headers=auth_headers(tok),
                timeout=30,
            ).status_code
            == 403
        )
    missing_shelter_res = requests.post(
        f"{BASE_URL}/bundles/does-not-exist-{tag}/handover-code",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert missing_shelter_res.status_code == 403

    # 12b. Volunteer cannot deliver before code is generated (409)
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": "123456"},
            timeout=30,
        ).status_code
        == 409
    )

    # 12c. Owning shelter generates code; immediate regeneration blocked with 429 cooldown
    gen1 = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/handover-code",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert gen1.status_code == 200, gen1.text
    code1 = gen1.json()["code"]
    assert len(code1) == 6 and code1.isdigit()

    cooldown_res = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/handover-code",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert cooldown_res.status_code == 429 and cooldown_res.json().get("retryAfterSeconds", 0) >= 1

    # 12d. Another volunteer (and missing bundle) get same 403
    wrong_vol = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/deliver",
        headers=auth_headers(vol_b_token),
        json={"code": code1},
        timeout=30,
    )
    missing_vol = requests.post(
        f"{BASE_URL}/bundles/does-not-exist-{tag}/deliver",
        headers=auth_headers(vol_a_token),
        json={"code": code1},
        timeout=30,
    )
    assert wrong_vol.status_code == 403 and missing_vol.status_code == 403
    assert wrong_vol.json()["error"] == missing_vol.json()["error"]

    # 12e. Verify no handoverCodeHash appears in ANY bundle endpoint, and donor sees no handover meta
    for url, tok in [
        (f"{BASE_URL}/bundles", vol_a_token),
        (f"{BASE_URL}/bundles", shelter_a_token),
        (f"{BASE_URL}/bundles", donor_token),
        (f"{BASE_URL}/bundles", admin_token),
        (f"{BASE_URL}/pickups", vol_a_token),
        (f"{BASE_URL}/deliveries", shelter_a_token),
        (f"{BASE_URL}/donations", donor_token),
    ]:
        resp = requests.get(url, headers=auth_headers(tok), timeout=30)
        assert resp.status_code == 200
        assert "handoverCodeHash" not in resp.text
        assert code1 not in resp.text
        key = next(k for k in ("bundles", "pickups", "deliveries", "donations") if k in resp.json())
        for item in resp.json()[key]:
            assert_no_internal_handover_fields(item, url)
            if tok == donor_token:
                assert "hasActiveCode" not in item and "attemptsRemaining" not in item

    # 12f. 5 wrong tries: 1..4 return 400 with tries left, 5th returns 429 lockout
    wrong_code = "000000" if code1 != "000000" else "999999"
    for attempt_num in range(1, 5):
        wr = requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": wrong_code},
            timeout=30,
        )
        assert wr.status_code == 400, f"Attempt {attempt_num}: {wr.status_code} {wr.text}"
        assert wr.json()["attemptsRemaining"] == 5 - attempt_num

    lock_res = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/deliver",
        headers=auth_headers(vol_a_token),
        json={"code": wrong_code},
        timeout=30,
    )
    assert lock_res.status_code == 429, lock_res.text

    # Even the right code is now rejected while locked
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": code1},
            timeout=30,
        ).status_code
        == 429
    )

    # 12g. Regenerate code (backdate handoverCodeIssuedAt in DB to bypass 30s wait deterministically)
    past_issued = (datetime.now(timezone.utc) - timedelta(seconds=60)).replace(microsecond=0).isoformat()
    bundles_table.update_item(
        Key={"id": claimed_id},
        UpdateExpression="SET handoverCodeIssuedAt = :p",
        ExpressionAttributeValues={":p": past_issued},
    )
    gen2 = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/handover-code",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert gen2.status_code == 200
    code2 = gen2.json()["code"]

    # Old code before regeneration is rejected (400) when different from code2
    if code1 != code2:
        old_try = requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": code1},
            timeout=30,
        )
        assert old_try.status_code == 400 and old_try.json()["attemptsRemaining"] == 4

    # 12h. Expired code test
    past_exp = (datetime.now(timezone.utc) - timedelta(seconds=10)).replace(microsecond=0).isoformat()
    bundles_table.update_item(
        Key={"id": claimed_id},
        UpdateExpression="SET handoverCodeExpiresAt = :e, handoverCodeIssuedAt = :p",
        ExpressionAttributeValues={":e": past_exp, ":p": past_issued},
    )
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": code2},
            timeout=30,
        ).status_code
        == 409
    )

    # Generate fresh valid code3 and test concurrent OTP submission race
    gen3 = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/handover-code",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert gen3.status_code == 200
    code3 = gen3.json()["code"]

    # Volunteer cannot skip code using adminOverrideReason
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"adminOverrideReason": "Trying to bypass"},
            timeout=30,
        ).status_code
        == 400
    )

    def submit_otp(_):
        return requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": code3},
            timeout=30,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        otp_a, otp_b = list(pool.map(submit_otp, [1, 2]))

    otp_statuses = sorted([otp_a.status_code, otp_b.status_code])
    assert otp_statuses == [200, 409], f"Expected [200, 409], got {otp_statuses}: {otp_a.text} | {otp_b.text}"
    winner_json = otp_a.json() if otp_a.status_code == 200 else otp_b.json()
    delivered_bundle = winner_json["bundle"]
    assert delivered_bundle["status"] == "delivered"
    assert delivered_bundle.get("deliveredAt") and delivered_bundle.get("deliveryConfirmedAt")
    assert_no_internal_handover_fields(delivered_bundle, "POST /deliver")

    # Used code cannot be used again; confirm-receipt is idempotent (200)
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            json={"code": code3},
            timeout=30,
        ).status_code
        == 409
    )
    cr = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/confirm-receipt",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert cr.status_code == 200 and cr.json()["bundle"].get("deliveryConfirmedAt")

    # Public activity deliveredUnits increased by 20
    pub_after = requests.get(f"{BASE_URL}/public/activity", timeout=30).json()
    assert pub_after["summary"]["deliveredUnits"] >= pub_before["summary"]["deliveredUnits"] + 20
    print("12. OTP generation, cooldown, 5-try lockout, regen, expiry, concurrency & public totals verified")

    # 13. Concurrent claim race + Admin override tests
    race_req_id = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_a_token),
        json={"itemType": "blanket", "quantityNeeded": 30},
        timeout=30,
    ).json()["request"]["id"]

    def attempt_claim(tok: str):
        return requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            headers=auth_headers(tok),
            json={"requestId": race_req_id, "claimQty": 30},
            timeout=30,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        res_a, res_b = list(pool.map(attempt_claim, [vol_a_token, vol_b_token]))

    statuses = sorted([res_a.status_code, res_b.status_code])
    assert statuses == [200, 409], f"Expected [200, 409], got {statuses}"
    race_claimed_id = (res_a if res_a.status_code == 200 else res_b).json()["claimedBundle"]["id"]

    # Admin override fails without reason (400), fails on already delivered bundle (409), succeeds on claimed
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{race_claimed_id}/deliver",
            headers=auth_headers(admin_token),
            json={},
            timeout=30,
        ).status_code
        == 400
    )
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(admin_token),
            json={"adminOverrideReason": "Already delivered"},
            timeout=30,
        ).status_code
        == 409
    )
    ov = requests.post(
        f"{BASE_URL}/bundles/{race_claimed_id}/deliver",
        headers=auth_headers(admin_token),
        json={"adminOverrideReason": "Shelter phone battery died at gate"},
        timeout=30,
    )
    assert ov.status_code == 200 and ov.json()["bundle"]["adminOverrideReason"]
    assert_no_internal_handover_fields(ov.json()["bundle"], "POST /deliver admin override")

    # Non-admin (donor) does not see adminOverrideReason
    donor_bundles = requests.get(f"{BASE_URL}/bundles", headers=auth_headers(donor_token), timeout=30).json()["bundles"]
    race_donor_view = next(b for b in donor_bundles if b["id"] == race_claimed_id)
    assert "adminOverrideReason" not in race_donor_view
    print("13. Concurrent claim race and admin override audit/visibility rules verified")

    # 14. Logout works
    assert (
        requests.post(f"{BASE_URL}/auth/logout", headers=auth_headers(vol_a_token), timeout=30).status_code
        == 200
    )
    print("\nALL PHASE A OTP HANDOVER, RBAC, SANITIZATION, AND CONCURRENCY TESTS PASSED!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("TEST FAILED:", exc, file=sys.stderr)
        sys.exit(1)
