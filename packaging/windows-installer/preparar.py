"""Generate the launcher pin table and the installer file lists from reviewed build inputs."""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

checkout, tools, stage, gen = (Path(arg).resolve() for arg in sys.argv[1:])
stage.mkdir()
gen.mkdir()
for name in ["app", "runtime", "server"]:
    (stage / name).mkdir()
shutil.copytree(checkout / "dist", stage / "app", dirs_exist_ok=True)
for name in ["ohmnia-portable.mjs", "static-server.mjs"]:
    shutil.copyfile(checkout / "scripts" / name, stage / "server" / name)
for name in ["node.exe", "LICENSE-NODE.txt", "SHASUMS256.txt", "SHASUMS256.txt.sig"]:
    shutil.copyfile(tools / name, stage / "runtime" / name)
for name in ["LICENSE", "THIRD-PARTY-NOTICES.md"]:
    shutil.copyfile(checkout / name, stage / (name + ".txt" if name == "LICENSE" else name))
shutil.copyfile(Path(__file__).with_name("LEER-PRIMERO.txt"), stage / "LEER-PRIMERO.txt")
build = json.loads((stage / "app/ohmnia-health.json").read_text())
version = json.loads((checkout / "package.json").read_text())["version"]
assert re.fullmatch(r"\d+\.\d+\.\d+", version)
assert build["version"] == version and re.fullmatch(r"[a-f0-9]{64}", build["buildId"])
manifest = json.loads((stage / "app/ohmnia-build.json").read_text())
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
for name, sha in manifest.items():
    assert digest(stage / "app" / name) == sha
pins = {x: digest(stage / x) for x in ["runtime/node.exe", "server/ohmnia-portable.mjs", "server/static-server.mjs",
                                       "app/ohmnia-build.json", "app/ohmnia-health.json"]}
(go_file := gen / "pins_windows.go").write_text(
    "package main\nconst appVersion = " + json.dumps(version) + "\nconst buildID = " + json.dumps(build["buildId"]) + "\nvar checks = map[string]string{\n" +
    "".join(f' {json.dumps(path)}: "{hash_value}",\n' for path, hash_value in pins.items()) + "}\n"
)
shutil.copyfile(Path(__file__).with_name("launcher_windows.go"), gen / "launcher_windows.go")
files = sorted([x.relative_to(stage) for x in stage.rglob("*") if x.is_file()] + [Path("Rheolyra.exe")])
install, uninstall, dirs = [], [], set()
def win(p): return str(p).replace("/", "\\")
for path in files:
    d = path.parent
    assert all(re.fullmatch(r"[\w.-]+", part) for part in path.parts)
    install.extend([f'SetOutPath "$INSTDIR{chr(92)+win(d) if d.parts else ""}"',
                    f'File "{stage / path}"'])
    uninstall.append(f'Delete "$INSTDIR\\{win(path)}"')
    dirs.update(p for p in path.parents if p.parts)
uninstall.extend(f'RMDir "$INSTDIR\\{win(d)}"' for d in sorted(dirs, key=lambda x: (-len(x.parts), str(x))))
(gen / "install.nsh").write_text("\n".join(install) + "\n")
(gen / "uninstall.nsh").write_text("\n".join(uninstall) + "\n")
