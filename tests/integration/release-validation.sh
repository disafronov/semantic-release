#!/usr/bin/env bash
set -euo pipefail
: "${IMAGE:?Published image required}"
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
export GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.org
export GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.org

fixture() {
    mkdir "$root/$1"
    cd "$root/$1"
    git init -q -b main
}

validate() {
    local branch=$1 expected=$2
    git add .
    git commit -qm 'chore: initial fixture'
    git tag v1.0.0
    git update-ref refs/remotes/origin/main HEAD
    if [[ "$branch" == rc ]]; then
        git switch -qc rc
        git update-ref refs/remotes/origin/rc HEAD
    fi
    git commit --allow-empty -qm 'feat: fixture feature'
    docker run --rm --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp:exec \
        -v "$PWD:/workspace" -w /workspace "$IMAGE" \
        --validate --base-branch "$branch" --diff-output release.diff | tee "$root/$scenario.log"
    grep -F "Created tags: v$expected" "$root/$scenario.log"
    git apply --check release.diff
    git apply release.diff
}

scenario=npm
fixture "$scenario"
cat > package.json <<'EOF'
{"name":"fixture","version":"1.0.0"}
EOF
cat > package-lock.json <<'EOF'
{"name":"fixture","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"fixture","version":"1.0.0"}}}
EOF
validate main 1.1.0
python3 - <<'PY'
import json
for file in ('package.json', 'package-lock.json'):
    assert json.load(open(file))['version'] == '1.1.0', file
assert json.load(open('package-lock.json'))['packages']['']['version'] == '1.1.0'
PY

scenario=uv
fixture "$scenario"
cat > pyproject.toml <<'EOF'
[project]
name = "fixture"
version = "1.0.0"
requires-python = ">=3.12"
dependencies = []
EOF
docker run --rm --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp:exec \
    -v "$PWD:/workspace" -w /workspace --entrypoint uv "$IMAGE" lock --offline
validate main 1.1.0
python3 - <<'PY'
import tomllib
with open('pyproject.toml', 'rb') as f:
    assert tomllib.load(f)['project']['version'] == '1.1.0'
with open('uv.lock', 'rb') as f:
    assert next(p for p in tomllib.load(f)['package'] if p['name'] == 'fixture')['version'] == '1.1.0'
PY
docker run --rm --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp:exec \
    -v "$PWD:/workspace" -w /workspace --entrypoint uv "$IMAGE" lock --check --offline

debian_fixture() {
    mkdir debian
    cat > debian/control <<'EOF'
Source: fixture
Section: utils
Priority: optional
Maintainer: Fixture <fixture@example.org>
Standards-Version: 4.6.2
Rules-Requires-Root: no

Package: fixture
Architecture: all
Description: Release validation fixture
EOF
    printf '#!/usr/bin/make -f\n%%:\n\tdh $@\n' > debian/rules
    chmod +x debian/rules
}

scenario=debian-create
fixture "$scenario"
debian_fixture
validate main 1.1.0
test "$(dpkg-parsechangelog -SVersion)" = 1.1.0
test "$(dpkg-parsechangelog -SSource)" = fixture
grep -F 'fixture feature' debian/changelog

scenario=debian-update
fixture "$scenario"
debian_fixture
cat > debian/changelog <<'EOF'
fixture (1.0.0) unstable; urgency=medium

  * Initial release.

 -- Fixture <fixture@example.org>  Wed, 23 Dec 2026 12:00:00 +0000
EOF
cp debian/changelog "$root/previous"
validate rc 1.1.0-rc.1
test "$(dpkg-parsechangelog -SVersion)" = 1.1.0~rc.1
grep -F 'fixture feature' debian/changelog
tail -n "$(wc -l < "$root/previous")" debian/changelog | cmp - "$root/previous"
echo 'All four release validation scenarios passed.'
