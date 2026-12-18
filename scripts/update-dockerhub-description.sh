#!/usr/bin/env bash
# Sets the Docker Hub description of an image repository from a Markdown file.
#
#   bash scripts/update-dockerhub-description.sh DOCKERHUB.md
#
# The release-docker workflow runs this script after the image push. The job
# needs the `id-token: write` permission. The script gets a Docker token
# through the Docker OIDC connection, so it uses no stored secret:
#   1. It gets a GitHub ID token for the audience https://identity.docker.com.
#   2. It exchanges the ID token for a Docker token.
#   3. It exchanges the Docker token for a Docker Hub API token.
#   4. It sends the file as the full description of the repository.
#
# Environment:
#   DOCKERHUB_OIDC_CONNECTIONID  the ID of the Docker OIDC connection
#   DOCKERHUB_NAMESPACE          the Docker organization, for example hyphenai
#   DOCKERHUB_REPOSITORY         the repository name, for example incident-command
#   SHORT_DESCRIPTION            the short description (100 bytes or less)
#   ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN come from
#   GitHub Actions.
set -euo pipefail

readme="${1:?Give the path of the Markdown file.}"
: "${DOCKERHUB_OIDC_CONNECTIONID:?}" "${DOCKERHUB_NAMESPACE:?}" "${DOCKERHUB_REPOSITORY:?}" "${SHORT_DESCRIPTION:?}"
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?Give the job the id-token: write permission.}"
: "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?Give the job the id-token: write permission.}"

# Docker Hub refuses a full description of more than 25,000 bytes, and a short
# description of more than 100 bytes.
if [ "$(wc -c < "$readme")" -gt 25000 ]; then
	echo "::error::$readme has more than 25000 bytes."
	exit 1
fi
if [ "$(printf '%s' "$SHORT_DESCRIPTION" | wc -c)" -gt 100 ]; then
	echo "::error::SHORT_DESCRIPTION has more than 100 bytes."
	exit 1
fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT

# Runs curl with the arguments, and writes the response body to stdout.
# For an HTTP error, it writes the status and the start of the body as an
# error and fails.
# A token is never in the body of an error response.
request() {
	status=$(curl -sS -o "$body" -w '%{http_code}' "$@")
	case "$status" in
	2*) cat "$body" ;;
	*)
		echo "::error::HTTP $status from $1: $(head -c 500 "$body" | tr -s "[:space:]" " ")" >&2
		return 1
		;;
	esac
}

# Stops the script if a response has no token.
require_token() {
	if [ -z "$2" ] || [ "$2" = "null" ]; then
		echo "::error::The response has no $1."
		exit 1
	fi
	echo "::add-mask::$2"
}

id_token=$(request "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=https://identity.docker.com" \
	-H "Authorization: Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" | jq -r .value)
require_token "GitHub ID token" "$id_token"

docker_token=$(request https://identity.docker.com/oauth/token \
	--data-urlencode 'grant_type=urn:ietf:params:oauth:grant-type:token-exchange' \
	--data-urlencode 'subject_token_type=urn:ietf:params:oauth:token-type:id_token' \
	--data-urlencode "subject_token=${id_token}" \
	--data-urlencode "connection_id=${DOCKERHUB_OIDC_CONNECTIONID}" \
	--data-urlencode 'expires_in=300' | jq -r .access_token)
require_token "Docker token" "$docker_token"

hub_token=$(jq -n --arg identifier "$DOCKERHUB_NAMESPACE" --arg secret "$docker_token" \
	'{identifier: $identifier, secret: $secret}' |
	request https://hub.docker.com/v2/auth/token \
		-H 'Content-Type: application/json' --data @- | jq -r .access_token)
require_token "Docker Hub API token" "$hub_token"

jq -n --rawfile full "$readme" --arg short "$SHORT_DESCRIPTION" \
	'{full_description: $full, description: $short}' |
	request "https://hub.docker.com/v2/repositories/${DOCKERHUB_NAMESPACE}/${DOCKERHUB_REPOSITORY}/" \
		-X PATCH -H 'Content-Type: application/json' \
		-H "Authorization: Bearer ${hub_token}" --data @- > /dev/null

echo "Updated the Docker Hub description of ${DOCKERHUB_NAMESPACE}/${DOCKERHUB_REPOSITORY}."
