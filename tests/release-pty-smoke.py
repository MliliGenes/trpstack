#!/usr/bin/env python3
import fcntl
import os
import pty
import struct
import subprocess
import sys
import termios
import time

launcher = sys.argv[1]
working_directory = sys.argv[2]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 100, 0, 0))
environment = os.environ.copy()
environment["TERM"] = "xterm-256color"
environment.pop("TRPSTACK_CLI", None)
process = subprocess.Popen(
    [launcher],
    cwd=working_directory,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    env=environment,
    close_fds=True,
)
os.close(slave)
time.sleep(0.75)
os.write(master, b"q")
try:
    status = process.wait(timeout=10)
except subprocess.TimeoutExpired:
    process.terminate()
    raise SystemExit("installed CLI/TUI pair did not respond to the PTY quit key")
output = bytearray()
while True:
    try:
        output.extend(os.read(master, 65536))
    except OSError:
        break
os.close(master)
if status != 0 or b"TrpStack" not in output:
    raise SystemExit(f"installed CLI/TUI pair failed PTY launch (exit {status})")
