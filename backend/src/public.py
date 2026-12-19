"""Public, unauthenticated, aggregate-only activity endpoint."""

from common import error_response, get_bundles_table, get_requests_table, json_response, scan_all


def get_activity(event, context):
    """Return aggregate-only counts and public collection points (never PII or private IDs)."""
    try:
        bundles = scan_all(get_bundles_table())
        requests_list = scan_all(get_requests_table())

        available_units = 0
        claimed_units = 0
        delivered_units = 0
        served_request_ids = set()
        points = {}

        for b in bundles:
            qty = int(b.get("quantity", 0))
            status = b.get("status")
            item_type = b.get("itemType")
            cp = b.get("collectionPoint", "Collection Point")

            if status == "available":
                available_units += qty
                entry = points.setdefault(
                    cp,
                    {"collectionPoint": cp, "availableBlankets": 0, "availableJackets": 0},
                )
                if item_type == "blanket":
                    entry["availableBlankets"] += qty
                elif item_type == "jacket":
                    entry["availableJackets"] += qty
            elif status == "claimed":
                claimed_units += qty
            elif status == "delivered" and b.get("deliveryConfirmedAt"):
                delivered_units += qty
                if b.get("assignedRequestId"):
                    served_request_ids.add(b["assignedRequestId"])

        open_requests = sum(1 for r in requests_list if r.get("status") == "open")
        collection_points = sorted(points.values(), key=lambda x: x["collectionPoint"])

        return json_response(
            200,
            {
                "summary": {
                    "totalBundles": len(bundles),
                    "availableUnits": available_units,
                    "claimedUnits": claimed_units,
                    "deliveredUnits": delivered_units,
                    "sheltersServed": len(served_request_ids),
                    "openRequests": open_requests,
                },
                "collectionPoints": collection_points,
            },
        )
    except Exception as exc:
        print(f"get_activity error: {exc}")
        return error_response(500, "Could not load public activity.")
