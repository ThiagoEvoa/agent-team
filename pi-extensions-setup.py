#!/usr/bin/env python3
"""
pi-extensions-setup.py

Sets up and wires custom TypeScript extensions to ~/.pi/agent/extensions.

Installation options:
  1. Direct installation (default):
     - Copies / symlinks files directly to ~/.pi/agent/extensions (or custom --target-dir)
  2. Via ~/.agents canonical storage (--store-in-agents / --user):
     - Places extension files into ~/.agents/extension/ (or /Users/{user}/.agents/extension/)
     - Wires (symlinks) them from ~/.agents/extension/ into ~/.pi/agent/extensions/
"""

import argparse
import getpass
import os
import shutil
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from typing import Optional
from pathlib import Path

EXTENSION_FILES = {
    "custom-tui": [("extension/custom-tui/custom-tui.ts", "custom-tui.ts")],
    "agent-switcher": [("extension/agent-switcher/agent-switcher.ts", "agent-switcher.ts")],
    "subagent-spawner": [
        ("extension/subagent-spawner/subagent-runtime/wrap-up.ts", "subagent-runtime/wrap-up.ts"),
        ("extension/subagent-spawner/subagent-spawner.ts", "subagent-spawner.ts"),
    ],
    "notes": [("extension/notes-extension/notes-extension.ts", "notes-extension.ts")],
    "pdf-img-ocr": [("extension/pdf-img-ocr/pdf-img-ocr.ts", "pdf-img-ocr.ts")],
    # Keep the TTS module beside its entry point for relative imports in every install mode.
    "tts": [
        ("extension/tts-extension/tts.ts", "tts.ts"),
        ("extension/tts-extension/tts/core.ts", "tts/core.ts"),
        ("extension/tts-extension/tts/README.md", "tts/README.md"),
    ],
    # STT runtime assets stay together because stt.ts resolves the recorder here.
    "stt": [
        ("extension/stt-extension/stt.ts", "stt.ts"),
        ("extension/stt-extension/stt/README.md", "stt/README.md"),
        ("extension/stt-extension/stt/build-macos.sh", "stt/build-macos.sh"),
        ("extension/stt-extension/stt/recorder.swift", "stt/recorder.swift"),
        ("extension/stt-extension/stt/macos-recorder", "stt/macos-recorder"),
    ],
    "pi-remote": [
        ("compact-team/extension/pi-remote/pi-remote", "pi-remote"),
        ("compact-team/extension/pi-remote/pi-remote.ts", "pi-remote.ts"),
    ],
}
DEFAULT_EXTENSIONS = [name for name in EXTENSION_FILES if name != "pi-remote"]

DEFAULT_PI_DIR = Path.home() / ".pi" / "agent" / "extensions"
DEFAULT_AGENTS_DIR = Path.home() / ".agents"


def resolve_user_home(username: Optional[str]) -> Path:
    if username:
        # Resolve /Users/<username> on macOS or /home/<username> on Linux
        user_home_macos = Path("/Users") / username
        user_home_linux = Path("/home") / username
        if user_home_macos.exists():
            return user_home_macos
        elif user_home_linux.exists():
            return user_home_linux
        else:
            # Fallback to path under /Users if macos style
            return user_home_macos
    return Path.home()


def link_or_copy(src_path: Path, dest_path: Path, use_symlinks: bool = False, force: bool = True) -> bool:
    return place_extensions([(src_path, dest_path)], use_symlinks, force)


def place_extensions(entries: list[tuple[Path, Path]], use_symlinks: bool, force: bool) -> bool:
    """Stage all entries before replacement and restore earlier entries if placement fails."""
    def exists(path: Path) -> bool:
        return path.exists() or path.is_symlink()

    try:
        with ExitStack() as staging:
            changes = []
            for src_path, dest_path in entries:
                source = src_path.resolve(strict=True)
                if dest_path.exists() and os.path.samefile(source, dest_path):
                    print(f"⏭️ Already wired: {dest_path}")
                    continue
                if exists(dest_path) and not force:
                    print(f"⚠️ Skipping {dest_path}: already exists")
                    continue
                dest_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = Path(staging.enter_context(tempfile.TemporaryDirectory(
                    prefix=".extension-setup-", dir=dest_path.parent,
                )))
                staged, backup = tmp / "new", tmp / "old"
                if use_symlinks:
                    staged.symlink_to(source)
                elif source.is_dir():
                    shutil.copytree(source, staged, symlinks=True)
                else:
                    shutil.copy2(source, staged)
                changes.append((src_path, dest_path, staged, backup))

            placed = []
            try:
                for src_path, dest_path, staged, backup in changes:
                    if exists(dest_path):
                        dest_path.rename(backup)
                    placed.append((dest_path, staged, backup))
                    staged.rename(dest_path)
            except Exception:
                for installed_path, staged, backup in reversed(placed):
                    if exists(installed_path):
                        installed_path.rename(staged)
                    if exists(backup):
                        backup.rename(installed_path)
                raise
            for src_path, dest_path, _, _ in changes:
                print(f"{'🔗 Linked' if use_symlinks else '📋 Copied'}: {src_path} -> {dest_path}")
        return True
    except Exception as error:
        print(f"❌ Failed placing {src_path} -> {dest_path}: {error}", file=sys.stderr)
        return False


def setup_pi_remote(
    source_root: Path,
    target_dir: Path,
    agents_store_dir: Optional[Path],
    use_symlinks: bool,
    force: bool,
) -> bool:
    package_info, entry_info = EXTENSION_FILES["pi-remote"]
    package, entry = (source_root / package_info[0], source_root / entry_info[0])
    names = (package_info[1], entry_info[1])
    install_dir = agents_store_dir or target_dir
    destinations = [parent / name for parent in {install_dir, target_dir} for name in names]
    if not force and any(path.exists() or path.is_symlink() for path in destinations):
        print("⚠️ Skipping pi-remote: an existing installation was found")
        return True

    npm = shutil.which("npm")
    if not npm:
        print("❌ Pi Remote requires Node.js and npm on PATH.", file=sys.stderr)
        return False

    try:
        entry = entry.resolve(strict=True)
        with tempfile.TemporaryDirectory(prefix=".pi-remote-deps-") as temp_dir:
            prepared = Path(temp_dir) / "pi-remote"
            shutil.copytree(package, prepared, ignore=shutil.ignore_patterns("node_modules", ".DS_Store"))
            subprocess.run(
                [npm, "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
                cwd=prepared, check=True, timeout=180,
            )
            if use_symlinks:
                # Pi resolves linked imports in the checkout, so dependencies live beside the source.
                if not link_or_copy(prepared / "node_modules", package / "node_modules"):
                    return False
            files = [(package if use_symlinks else prepared, install_dir / names[0]), (entry, install_dir / names[1])]
            if not place_extensions(files, use_symlinks, force):
                return False
            if agents_store_dir and install_dir != target_dir:
                return place_extensions([(install_dir / name, target_dir / name) for name in names], True, force)
            return True
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"❌ Failed preparing Pi Remote: {error}", file=sys.stderr)
        return False


def setup_extensions(
    source_root: Path,
    target_dir: Path,
    extensions: list[str],
    agents_store_dir: Optional[Path] = None,
    use_symlinks: bool = False,
    force: bool = True,
) -> bool:
    selected = [name for name in extensions if name != "pi-remote"]
    success = "pi-remote" not in extensions or setup_pi_remote(source_root, target_dir, agents_store_dir, use_symlinks, force)
    target_dir.mkdir(parents=True, exist_ok=True)

    if agents_store_dir:
        # Mode: Store into ~/.agents/extension and wire to ~/.pi/agent/extensions
        print(f"📦 Storing canonical extensions in: {agents_store_dir}")
        print(f"🔌 Wiring pi agent extensions in: {target_dir}")
        agents_store_dir.mkdir(parents=True, exist_ok=True)

        for extension in selected:
            for src_rel, filename in EXTENSION_FILES[extension]:
                src_path = source_root / src_rel
                agent_ext_dest = agents_store_dir / filename
                pi_ext_dest = target_dir / filename

                if not src_path.exists():
                    print(f"❌ Error: Source file not found: {src_path}", file=sys.stderr)
                    success = False
                    continue

                # Step 1: Put file into ~/.agents/extension/
                ok_store = link_or_copy(src_path, agent_ext_dest, use_symlinks=use_symlinks, force=force)
                if not ok_store:
                    success = False
                    continue

                # Step 2: Wire from ~/.agents/extension/ into ~/.pi/agent/extensions/ via symlink
                ok_wire = link_or_copy(agent_ext_dest, pi_ext_dest, use_symlinks=True, force=force)
                if not ok_wire:
                    success = False

    else:
        # Standard direct mode
        print(f"Target extensions directory: {target_dir}")
        for extension in selected:
            for src_rel, target_filename in EXTENSION_FILES[extension]:
                src_path = source_root / src_rel
                dest_path = target_dir / target_filename

                if not src_path.exists():
                    print(f"❌ Error: Source file not found: {src_path}", file=sys.stderr)
                    success = False
                    continue

                ok = link_or_copy(src_path, dest_path, use_symlinks=use_symlinks, force=force)
                if not ok:
                    success = False

    return success


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Wire pi agent extensions into ~/.pi/agent/extensions and optionally store in ~/.agents/extension"
    )
    parser.add_argument(
        "--user",
        "-u",
        type=str,
        default=None,
        help="Specify target system username (e.g., thiagoevoa) to install under /Users/{user}/.agents and /Users/{user}/.pi",
    )
    parser.add_argument(
        "--store-in-agents",
        "-a",
        action="store_true",
        help="Store extension files inside ~/.agents/extension (or /Users/{user}/.agents/extension) and wire to ~/.pi/agent/extensions",
    )
    parser.add_argument(
        "--target-dir",
        type=Path,
        default=None,
        help="Custom target directory for pi extensions (default: ~/.pi/agent/extensions)",
    )
    parser.add_argument(
        "--agents-target",
        type=Path,
        default=None,
        help="Custom target directory for .agents (default: ~/.agents)",
    )
    parser.add_argument(
        "--symlink",
        "-s",
        action="store_true",
        help="Create symbolic links instead of copying files",
    )
    parser.add_argument(
        "--no-force",
        action="store_true",
        help="Do not overwrite existing files in the target directory",
    )
    parser.add_argument(
        "--extensions",
        nargs="+",
        choices=EXTENSION_FILES.keys(),
        metavar="EXTENSION",
        help="Install selected extensions (default: standard extensions). Pi Remote is opt-in. Choices: " + ", ".join(EXTENSION_FILES),
    )

    args = parser.parse_args()
    selected_extensions = args.extensions or DEFAULT_EXTENSIONS
    source_root = Path(__file__).resolve().parent

    current_user = args.user or getpass.getuser()
    user_home = resolve_user_home(args.user)
    target_dir = args.target_dir or (user_home / ".pi" / "agent" / "extensions")
    agents_base = args.agents_target or (user_home / ".agents")

    agents_store_dir = (args.agents_target or agents_base) / "extension" if args.store_in_agents else None

    print(f"Wiring pi extensions from: {source_root}")
    print(f"Detected user: {current_user} -> Home: {user_home}")
    print(f"Selected extensions: {', '.join(selected_extensions)}")

    ok = setup_extensions(
        source_root=source_root,
        target_dir=target_dir,
        extensions=selected_extensions,
        agents_store_dir=agents_store_dir,
        use_symlinks=args.symlink,
        force=not args.no_force,
    )

    if ok:
        print("\n✅ Extensions successfully wired.")
    else:
        print("\n⚠️  Completed with errors.", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
