set -eu
cd /APP/tvi
test "$(git rev-parse HEAD)" = 2ab3f98be798c5102015e835d8edf04d98ffbbcf
git ls-files -m -o --exclude-standard -- src/server src/client | while read -r file; do
    case "$file" in
        *.js|*.json|*.html) ;;
        *) exit 1 ;;
    esac
    mkdir -p "/tmp/reservations/runtime/$(dirname "$file")" "/tmp/reservations/base/$(dirname "$file")"
    cp "$file" "/tmp/reservations/runtime/$file"
    if git cat-file -e "HEAD:$file" 2>/dev/null; then
        git show "HEAD:$file" > "/tmp/reservations/base/$file"
    fi
done
