# TUI walkthrough

This short recording uses the minimal spec in
[`examples/minimal/stack.yaml`](examples/minimal/stack.yaml):

[Play or download the terminal recording](tui-walkthrough.cast)

The run shows the Project screen, app details, a read-only generated-file
preview, the Generate confirmation (cancelled in the recording), and the
read-only Doctor report. In Generate, `Enter` builds a fresh plan; `y` confirms
an apply. If a modified owned file is present, the TUI asks separately before
forcing it. An untracked collision remains blocked.

To try the same flow from a source checkout, run `make build`, copy one of the
example specs to a temporary project as `stack.yaml`, then run
`./dist/trpstack tui` from that directory. Use Left/Right to change tabs, Tab to
move focus, `p` to preview, `g` to open Generate, and `q` to quit. A dirty spec
requires an explicit discard confirmation.
