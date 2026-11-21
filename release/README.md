# Native release packages

The npm launcher is `release/npm/`; each `trpstack-platform-*` package contains a
matched standalone `trpstack` CLI and `trpstack-tui` binary. The launcher chooses
the package by Node's OS/CPU and fails with an install hint if the optional
package or either companion binary is missing. The compiled CLI and TUI remain
separate executables; the TUI finds the CLI beside itself.

Supported packages are Linux GNU x64/arm64 and macOS x64/arm64. Linux musl and
Windows are not supported. Build a pair on a host with the corresponding Rust
target linker and Bun cross-compile support:

```sh
release/build-pair.sh linux-x64
```

The script refuses to overwrite an existing generated package directory. On CI,
build each target on its native runner, download all four `release/dist/`
directories, then run:

```sh
release/pack.sh
```

This produces five npm tarballs: the four platform packages and the `trpstack`
launcher. Publish all four platform packages before publishing the launcher;
their versions must remain in lockstep. `npm pack` can inspect each tarball
without publishing. The release workflow builds and uploads these tarballs but
does not publish them.
