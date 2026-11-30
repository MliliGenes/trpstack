#!/usr/bin/env python3
import fcntl
import os
import pty
import select
import struct
import subprocess
import sys
import termios
import time

tui, cli, working_directory = sys.argv[1:4]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
environment = os.environ.copy()
environment["TERM"] = "xterm-256color"
environment["NO_COLOR"] = "1"
environment["TRPSTACK_CLI"] = cli
process = subprocess.Popen(
    [tui],
    cwd=working_directory,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    env=environment,
    close_fds=True,
)
os.close(slave)
output = bytearray()


def drain(seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        readable, _, _ = select.select([master], [], [], 0.05)
        if not readable:
            continue
        try:
            output.extend(os.read(master, 65536))
        except OSError:
            break


def send(data):
    os.write(master, data)
    drain(0.2)


try:
    drain(0.5)
    for key in [b"e", b"\r", b"\x15", b"pty-saved", b"\r", b"\x13", b"\x13"]:
        send(key)
    drain(0.5)
    send(b"q")
    try:
        status = process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        process.terminate()
        process.wait(timeout=5)
        raise SystemExit("TUI did not save and exit after the PTY key sequence")
finally:
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=5)
    try:
        while True:
            readable, _, _ = select.select([master], [], [], 0.05)
            if not readable:
                break
            output.extend(os.read(master, 65536))
    except OSError:
        pass
    os.close(master)

if status != 0 or b"Spec saved" not in output:
    raise SystemExit(
        f"TUI PTY save failed (exit {status}); visible output was {bytes(output)!r}"
    )
