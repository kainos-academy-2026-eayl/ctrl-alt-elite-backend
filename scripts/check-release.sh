#!/usr/bin/env bash
set -euo pipefail

group=$1
frontend_app=$2
backend_app=$3

check_image() {
  local app=$1 container=$2 expected_image=$3 revision attempt
  for ((attempt = 1; attempt <= 12; attempt++)); do
    revision=$(az containerapp show --resource-group "$group" --name "$app" \
      --query properties.latestReadyRevisionName --output tsv --only-show-errors) || return
    if [[ -n "$revision" ]] &&
      az containerapp revision show --resource-group "$group" --name "$app" --revision "$revision" \
        --output json --only-show-errors |
        jq -e --arg container "$container" --arg image "$expected_image" '
          .properties | .active and .healthState == "Healthy" and .trafficWeight == 100
          and any(.template.containers[]; .name == $container and .image == $image)
        ' >/dev/null; then
      printf '%s\n' "$revision"
      return
    fi
    sleep 5
  done
  printf '%s is not serving all traffic with %s.\n' "$app" "$expected_image" >&2
  return 1
}

frontend_revision=$(check_image "$frontend_app" frontend "$FRONTEND_IMAGE")
backend_revision=$(check_image "$backend_app" backend "$BACKEND_IMAGE")
host=$(az containerapp show --resource-group "$group" --name "$frontend_app" \
  --query properties.configuration.ingress.fqdn --output tsv --only-show-errors)
if [[ -z "$host" ]]; then
  echo 'The frontend has no ingress hostname.' >&2
  exit 1
fi

url="https://$host"
if ! curl -fsS --retry 4 --retry-delay 3 --max-time 10 "$url/health" |
  jq -e '.status == "ok"' >/dev/null; then
  echo 'The frontend /health check failed.' >&2
  exit 1
fi
if ! product_count=$(curl -fsS --retry 4 --retry-delay 3 --max-time 10 "$url/api/products" |
  jq -e '.products | select(type == "array") | length'); then
  echo 'The backend-backed /api/products check failed.' >&2
  exit 1
fi

frontend_after=$(check_image "$frontend_app" frontend "$FRONTEND_IMAGE")
backend_after=$(check_image "$backend_app" backend "$BACKEND_IMAGE")
if [[ "$frontend_revision" != "$frontend_after" || "$backend_revision" != "$backend_after" ]]; then
  echo 'The active revision changed during smoke testing. Run the checks again.' >&2
  exit 1
fi

jq -n --arg url "$url" --arg frontend "$frontend_revision" --arg backend "$backend_revision" \
  --argjson count "$product_count" '{
    url: $url, revisions: {frontend: $frontend, backend: $backend},
    tests: [
      {path: "/health", result: "passed"},
      {path: "/api/products", result: "passed", product_count: $count}
    ]
  }'
