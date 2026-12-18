"""End-to-end API, auth, RBAC, ownership, and concurrency test suite for Blanket Run."""

from concurrent.futures import ThreadPoolExecutor
import os
import sys
import time
import uuid
import requests

BASE_URL = os.environ.get("API_URL", "http://127.0.0.1:3000").rstrip("/")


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


def main() -> None:
    wait_for_api()
    tag = uuid.uuid4().hex[:8]

    # 1. Public activity works without auth and leaks no private fields
    r = requests.get(f"{BASE_URL}/public/activity", timeout=30)
    assert r.status_code == 200
    pub = r.json()
    assert "summary" in pub and "collectionPoints" in pub
    assert "users" not in pub and "passwordHash" not in r.text
    print("1. Public aggregate activity endpoint verified (no PII)")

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
    shelter_b_token = shelter_b_auth["token"]
    shelter_b_id = shelter_b_auth["user"]["userId"]
    assert shelter_a_auth["user"]["status"] == "pending"
    print("4. Signup, duplicate rejection, bad login, and public-admin block verified")

    # 5. Pending shelter can read /auth/me, cannot create requests until approved
    me_pending = requests.get(f"{BASE_URL}/auth/me", headers=auth_headers(shelter_a_token), timeout=30)
    assert me_pending.status_code == 200
    assert me_pending.json()["user"]["status"] == "pending"
    assert "passwordHash" not in me_pending.text

    blocked_req = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_a_token),
        json={"itemType": "blanket", "quantityNeeded": 20},
        timeout=30,
    )
    assert blocked_req.status_code == 403
    print("5. Pending shelter sees status on /auth/me and is blocked from creating requests")

    # 6. Admin endpoints: donor blocked, self-suspend blocked, role change blocked, shelter approval works
    assert (
        requests.get(f"{BASE_URL}/admin/users", headers=auth_headers(donor_token), timeout=30).status_code
        == 403
    )
    admin_users = requests.get(f"{BASE_URL}/admin/users", headers=auth_headers(admin_token), timeout=30)
    assert admin_users.status_code == 200 and "passwordHash" not in admin_users.text

    self_patch = requests.patch(
        f"{BASE_URL}/admin/users/{admin_auth['user']['userId']}",
        headers=auth_headers(admin_token),
        json={"status": "rejected"},
        timeout=30,
    )
    assert self_patch.status_code == 400

    role_patch = requests.patch(
        f"{BASE_URL}/admin/users/{donor_id}",
        headers=auth_headers(admin_token),
        json={"status": "approved", "role": "admin"},
        timeout=30,
    )
    assert role_patch.status_code == 400

    for sid in (shelter_a_id, shelter_b_id):
        ap = requests.patch(
            f"{BASE_URL}/admin/users/{sid}",
            headers=auth_headers(admin_token),
            json={"status": "approved"},
            timeout=30,
        )
        assert ap.status_code == 200 and ap.json()["user"]["status"] == "approved"
    print("6. Admin approvals and guardrails verified")

    # 7. Donor creates donation (donorId set from identity); volunteer/shelter cannot
    assert (
        requests.post(
            f"{BASE_URL}/bundles",
            headers=auth_headers(vol_a_token),
            json={"collectionPoint": "Test", "itemType": "blanket", "quantity": 10},
            timeout=30,
        ).status_code
        == 403
    )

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
    bundle = r.json()["bundle"]
    bundle_id = bundle["id"]
    assert bundle["donorId"] == donor_id

    donations = requests.get(f"{BASE_URL}/donations", headers=auth_headers(donor_token), timeout=30)
    assert donations.status_code == 200
    assert any(d["id"] == bundle_id for d in donations.json()["donations"])
    print("7. Donor bundle creation and /donations history verified")

    # 8. Shelter A creates request (shelterUserId and shelterName derived from identity); RBAC & ownership enforced
    assert (
        requests.post(
            f"{BASE_URL}/requests",
            headers=auth_headers(vol_a_token),
            json={"itemType": "blanket", "quantityNeeded": 20},
            timeout=30,
        ).status_code
        == 403
    )

    r = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_a_token),
        json={"shelterName": "Spoofed Name", "shelterUserId": "spoof", "itemType": "blanket", "quantityNeeded": 20},
        timeout=30,
    )
    assert r.status_code == 201
    req1 = r.json()["request"]
    req1_id = req1["id"]
    assert req1["shelterUserId"] == shelter_a_id
    assert req1["shelterName"] == f"Asha Test Shelter {tag}"

    # Shelter B cannot edit Shelter A's request; Volunteer cannot edit shelter request
    assert (
        requests.patch(
            f"{BASE_URL}/requests/{req1_id}",
            headers=auth_headers(shelter_b_token),
            json={"quantityNeeded": 5},
            timeout=30,
        ).status_code
        == 403
    )
    assert (
        requests.patch(
            f"{BASE_URL}/requests/{req1_id}",
            headers=auth_headers(vol_a_token),
            json={"quantityNeeded": 5},
            timeout=30,
        ).status_code
        == 403
    )
    print("8. Shelter request ownership and RBAC verified")

    # 9. GET /bundles trims donorId/volunteerId from unrelated viewers
    vol_view = requests.get(f"{BASE_URL}/bundles", headers=auth_headers(vol_a_token), timeout=30).json()["bundles"]
    seen_bundle = next(b for b in vol_view if b["id"] == bundle_id)
    assert "donorId" not in seen_bundle

    # Shelter cannot claim
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            headers=auth_headers(shelter_a_token),
            json={"requestId": req1_id, "claimQty": 10},
            timeout=30,
        ).status_code
        == 403
    )

    # 10. Partial claim (20 of 50) uses verified volunteerId even if body sends a spoofed volunteerId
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
    assert claimed_bundle["quantity"] == 20
    assert r.json()["updatedRequest"]["quantityNeeded"] == 0
    assert r.json()["updatedRequest"]["status"] == "closed"

    all_bundles = requests.get(f"{BASE_URL}/bundles", headers=auth_headers(admin_token), timeout=30).json()["bundles"]
    orig = next(b for b in all_bundles if b["id"] == bundle_id)
    assert orig["quantity"] == 30 and orig["status"] == "available"
    print("9-10. Partial claim, verified volunteerId, and field trimming verified")

    # 11. Invalid claimQty, closed request, and mid-route shelter need change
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

    assert (
        requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            headers=auth_headers(vol_b_token),
            json={"requestId": req1_id, "claimQty": 10},
            timeout=30,
        ).status_code
        == 409
    )

    req2_id = requests.post(
        f"{BASE_URL}/requests",
        headers=auth_headers(shelter_b_token),
        json={"itemType": "blanket", "quantityNeeded": 25},
        timeout=30,
    ).json()["request"]["id"]
    assert (
        requests.patch(
            f"{BASE_URL}/requests/{req2_id}",
            headers=auth_headers(shelter_b_token),
            json={"quantityNeeded": 10},
            timeout=30,
        ).status_code
        == 200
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
    print("11. Bad inputs, closed request, and mid-route need drop rejections verified")

    # 12. Volunteer B cannot deliver Volunteer A's pickup; Volunteer A delivers; Shelter A confirms receipt (once)
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_b_token),
            timeout=30,
        ).status_code
        == 403
    )
    # Cannot confirm receipt before delivery
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/confirm-receipt",
            headers=auth_headers(shelter_a_token),
            timeout=30,
        ).status_code
        == 409
    )
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            timeout=30,
        ).status_code
        == 200
    )
    # Double deliver rejected
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/deliver",
            headers=auth_headers(vol_a_token),
            timeout=30,
        ).status_code
        == 409
    )
    # Shelter B cannot confirm Shelter A's delivery
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/confirm-receipt",
            headers=auth_headers(shelter_b_token),
            timeout=30,
        ).status_code
        == 403
    )
    # Shelter A confirms receipt; second attempt rejected (idempotent guard)
    c1 = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/confirm-receipt",
        headers=auth_headers(shelter_a_token),
        timeout=30,
    )
    assert c1.status_code == 200 and c1.json()["bundle"].get("deliveryConfirmedAt")
    assert (
        requests.post(
            f"{BASE_URL}/bundles/{claimed_id}/confirm-receipt",
            headers=auth_headers(shelter_a_token),
            timeout=30,
        ).status_code
        == 409
    )

    # Pickups & Deliveries scoped reads
    pickups_a = requests.get(f"{BASE_URL}/pickups", headers=auth_headers(vol_a_token), timeout=30).json()["pickups"]
    assert any(p["id"] == claimed_id for p in pickups_a)
    deliveries_a = requests.get(
        f"{BASE_URL}/deliveries", headers=auth_headers(shelter_a_token), timeout=30
    ).json()["deliveries"]
    assert any(d["id"] == claimed_id and d.get("deliveryConfirmedAt") for d in deliveries_a)
    print("12. Delivery ownership, shelter receipt confirmation, pickups & deliveries verified")

    # 13. Concurrent race test: two volunteers simultaneously claim the remaining 30 units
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
    assert statuses == [200, 409], f"Expected [200, 409], got {statuses}: A={res_a.text}, B={res_b.text}"
    print("13. Concurrent claim race test passed! Winner=200, Loser=409")

    # 14. Logout works
    assert (
        requests.post(f"{BASE_URL}/auth/logout", headers=auth_headers(vol_a_token), timeout=30).status_code
        == 200
    )
    print("\nALL AUTH, RBAC, OWNERSHIP, AND CONCURRENCY TESTS PASSED!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("TEST FAILED:", exc, file=sys.stderr)
        sys.exit(1)
