#!/bin/sh

if [ "$1" != "bridge" ] || [ "$2" != "--protocol" ] || [ "$3" != "1" ]; then
	exit 64
fi

directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 65
mode=$(cat "$directory/mode") || exit 66
starts=0
if [ -f "$directory/starts" ]; then
	starts=$(cat "$directory/starts") || exit 67
fi
starts=$((starts + 1))
printf '%s' "$starts" > "$directory/starts" || exit 68

if [ "$mode" = "crash-first" ] && [ "$starts" -eq 1 ]; then
	IFS= read -r request || exit 23
	id=$(printf '%s\n' "$request" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
	[ -n "$id" ] || exit 69
	printf '%s\n' "$id" >> "$directory/requests"
	exit 23
fi

while IFS= read -r request; do
	id=$(printf '%s\n' "$request" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
	[ -n "$id" ] || exit 69
	printf '%s\n' "$id" >> "$directory/requests"
	case "$mode" in
		structured-error)
			printf '{"id":%s,"ok":false,"error":{"code":"SPEC_CHANGED","message":"spec moved","details":{"path":"stack.yaml"}}}\n' "$id"
			;;
		malformed)
			printf '{not-json}\n'
			;;
		oversized)
			printf '{"id":%s,"ok":true,"result":"' "$id"
			head -c 1048577 /dev/zero | tr '\000' x
			printf '"}\n'
			;;
		wrong-id)
			wrong_id=$((id + 1))
			printf '{"id":%s,"ok":true,"result":{"requestId":%s}}\n' "$wrong_id" "$wrong_id"
			;;
		*)
			printf '{"id":%s,"ok":true,"result":{"requestId":%s}}\n' "$id" "$id"
			;;
	esac
done
