#!/usr/bin/env bash
# Build from the reviewed checkout. Inputs live outside Git.
set -euo pipefail
src="$(cd -- "$(dirname -- "$0")" && pwd)"
workspace="$(cd -- "$src/.." && pwd)"
checkout="$(realpath "${1:?Indica el checkout de Rheolyra ya compilado}")"
tools="$workspace/herramientas"
out="${2:?Indica un directorio de salida NUEVO}"
mkdir "$out"
out="$(realpath "$out")"
node_checks="$checkout/scripts/node-runtime.json"
version="$(python -c 'import json,re,sys; v=json.load(open(sys.argv[1]))["version"]; assert re.fullmatch(r"\d+\.\d+\.\d+",v); print(v)' "$checkout/package.json")"
name="Rheolyra-$version-Prueba-Windows-x64.exe"
sha_for() { python -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$node_checks" "$1"; }
(
 cd "$tools"
 printf '%s  %s\n' "$(sha_for shasumsSha256)" SHASUMS256.txt "$(sha_for signatureSha256)" SHASUMS256.txt.sig | sha256sum -c
 keyhome="$(mktemp -d)"
 trap 'rm -r -- "$keyhome"' EXIT
 gpg --no-options --homedir "$keyhome" --no-autostart --batch --output "$keyhome/node-release.gpg" --dearmor node-key.asc
 report="$(gpg --no-options --homedir "$keyhome" --no-autostart --batch --no-default-keyring \
  --keyring "$keyhome/node-release.gpg" --status-fd 1 --verify SHASUMS256.txt.sig SHASUMS256.txt)"
 test "$(awk '/^\[GNUPG:\] VALIDSIG /{print $NF}' <<< "$report")" = "$(sha_for releaseKeyFingerprint)"
 awk '$2=="win-x64/node.exe" {print $1 "  node.exe"}' SHASUMS256.txt | sha256sum -c
)
python "$src/preparar.py" "$checkout" "$tools" "$out/stage" "$out/gen"
export GOCACHE="$workspace/go-cache" GOTOOLCHAIN=local GOTELEMETRY=off GOWORK=off GOPROXY=off CGO_ENABLED=0 GOOS=windows GOARCH=amd64
"$tools/go/bin/gofmt" -w "$out/gen/"*.go
"$tools/go/bin/go" build -trimpath -buildvcs=false -ldflags="-s -w -buildid=" -o "$out/stage/Rheolyra.exe" "$out/gen/"*.go
export NSISDIR="$tools/nsis/usr/share/nsis"
cp "$src/setup.nsi" "$out/gen/setup.nsi"
"$tools/nsis/usr/bin/makensis" -NOCD "-DVERSION=$version" "-DOUTPUT=$out/$name" \
 "-DINSTALL_LIST=$out/gen/install.nsh" "-DUNINSTALL_LIST=$out/gen/uninstall.nsh" "$out/gen/setup.nsi"
file "$out/stage/Rheolyra.exe" "$out/$name"
(cd "$out" && sha256sum "$name" > SHA256.txt)
