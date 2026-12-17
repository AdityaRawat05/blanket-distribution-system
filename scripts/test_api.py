"""End-to-end API & concurrency test suite for Blanket Run (local SAM or live API)."""

from concurrent.futures import ThreadPoolExecutor
import os
import sys
import time
import uuid
import requests

BASE_URL = os.environ.get("API_URL", "http://127.0.0.1:3000").rstrip("/")


def wait_for_api(timeout_seconds: int = 120) -> None:
    """Wait until GET /bundles responds (first SAM cold-start pulls the Python Lambda image)."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            r = requests.get(f"{BASE_URL}/bundles", timeout=90)
            if r.status_code == 200:
                print(f"API ready at {BASE_URL}")
                return
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError(f"API at {BASE_URL} did not become ready within {timeout_seconds}s")


def main() -> None:
    wait_for_api()

    volunteer_a = f"vol-{uuid.uuid4().hex[:8]}"
    volunteer_b = f"vol-{uuid.uuid4().hex[:8]}"

    # 1. Add stock (50 blankets)
    r = requests.post(
        f"{BASE_URL}/bundles",
        json={"collectionPoint": "Indiranagar Metro Gate 2", "itemType": "blanket", "quantity": 50},
        timeout=30,
    )
    assert r.status_code == 201, f"Expected 201, got {r.status_code}: {r.text}"
    bundle = r.json()["bundle"]
    bundle_id = bundle["id"]
    print("1. Added bundle:", bundle_id, bundle["quantity"])

    # 2. Update available bundle stock (50 -> 50 via PATCH check)
    r = requests.patch(f"{BASE_URL}/bundles/{bundle_id}", json={"quantity": 50}, timeout=30)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"

    # 3. Add shelter request (needs 20 blankets)
    r = requests.post(
        f"{BASE_URL}/requests",
        json={"shelterName": "Asha Night Shelter", "itemType": "blanket", "quantityNeeded": 20},
        timeout=30,
    )
    assert r.status_code == 201, f"Expected 201, got {r.status_code}: {r.text}"
    req1 = r.json()["request"]
    req1_id = req1["id"]
    print("2. Added shelter request:", req1_id, req1["quantityNeeded"])

    # 4. Partial claim (20 of 50)
    r = requests.post(
        f"{BASE_URL}/bundles/{bundle_id}/claim",
        json={"volunteerId": volunteer_a, "requestId": req1_id, "claimQty": 20},
        timeout=30,
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
    claimed_bundle = r.json()["claimedBundle"]
    assert claimed_bundle["quantity"] == 20
    assert claimed_bundle["status"] == "claimed"
    assert r.json()["updatedRequest"]["quantityNeeded"] == 0
    assert r.json()["updatedRequest"]["status"] == "closed"
    print("3. Partial claim succeeded (20 claimed, request closed)")

    # Verify original bundle dropped to 30 available
    all_bundles = requests.get(f"{BASE_URL}/bundles", timeout=30).json()["bundles"]
    orig = next(b for b in all_bundles if b["id"] == bundle_id)
    assert orig["quantity"] == 30 and orig["status"] == "available", orig
    print("4. Verified original bundle dropped to 30 available")

    # 5. Invalid inputs rejected
    for bad_qty in [0, -5, "abc", 2.5]:
        r = requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            json={"volunteerId": volunteer_a, "requestId": req1_id, "claimQty": bad_qty},
            timeout=30,
        )
        assert r.status_code == 400, f"Expected 400 for {bad_qty}, got {r.status_code}: {r.text}"
    print("5. Bad claimQty inputs rejected with 400")

    # 6. Claiming against closed request rejected
    r = requests.post(
        f"{BASE_URL}/bundles/{bundle_id}/claim",
        json={"volunteerId": volunteer_b, "requestId": req1_id, "claimQty": 10},
        timeout=30,
    )
    assert r.status_code == 409, f"Expected 409, got {r.status_code}: {r.text}"
    print("6. Closed shelter claim rejected:", r.json()["error"])

    # 7. Mid-route shelter need change test
    req2_id = requests.post(
        f"{BASE_URL}/requests",
        json={"shelterName": "Sneha Winter Home", "itemType": "blanket", "quantityNeeded": 25},
        timeout=30,
    ).json()["request"]["id"]
    r = requests.patch(f"{BASE_URL}/requests/{req2_id}", json={"quantityNeeded": 10}, timeout=30)
    assert r.status_code == 200 and r.json()["request"]["quantityNeeded"] == 10
    r = requests.post(
        f"{BASE_URL}/bundles/{bundle_id}/claim",
        json={"volunteerId": volunteer_b, "requestId": req2_id, "claimQty": 20},
        timeout=30,
    )
    assert r.status_code == 409, f"Expected 409, got {r.status_code}: {r.text}"
    print("7. Mid-route lowered need rejected:", r.json()["error"])

    # 8. Deliver bundle + double-deliver/re-claim guard + My Pickups
    claimed_id = claimed_bundle["id"]
    r = requests.post(f"{BASE_URL}/bundles/{claimed_id}/deliver", timeout=30)
    assert r.status_code == 200 and r.json()["bundle"]["status"] == "delivered"
    r2 = requests.post(f"{BASE_URL}/bundles/{claimed_id}/deliver", timeout=30)
    assert r2.status_code == 409
    r3 = requests.post(
        f"{BASE_URL}/bundles/{claimed_id}/claim",
        json={"volunteerId": volunteer_b, "requestId": req2_id, "claimQty": 5},
        timeout=30,
    )
    assert r3.status_code == 409
    pickups = requests.get(f"{BASE_URL}/pickups", params={"volunteerId": volunteer_a}, timeout=30).json()["pickups"]
    assert any(p["id"] == claimed_id and p["status"] == "delivered" for p in pickups)
    print("8. Delivery flow, double-delivery guard, and pickups verified")

    # 9. Concurrent race test: two volunteers claim the remaining 30 units simultaneously
    race_req_id = requests.post(
        f"{BASE_URL}/requests",
        json={"shelterName": "Seva Mandir Shelter", "itemType": "blanket", "quantityNeeded": 30},
        timeout=30,
    ).json()["request"]["id"]

    def attempt_claim(vid: str):
        return requests.post(
            f"{BASE_URL}/bundles/{bundle_id}/claim",
            json={"volunteerId": vid, "requestId": race_req_id, "claimQty": 30},
            timeout=30,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        res_a, res_b = list(pool.map(attempt_claim, [volunteer_a, volunteer_b]))

    statuses = sorted([res_a.status_code, res_b.status_code])
    assert statuses == [200, 409], f"Expected [200, 409], got {statuses}: A={res_a.text}, B={res_b.text}"
    loser = res_a if res_a.status_code == 409 else res_b
    print("9. Concurrent race test passed! Winner=200, Loser=409:", loser.json()["error"])
    print("\nALL API & CONCURRENCY TESTS PASSED!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("TEST FAILED:", exc, file=sys.stderr)
        sys.exit(1)
