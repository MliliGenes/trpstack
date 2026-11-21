use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::env;
use std::fmt;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

pub const MAX_BRIDGE_LINE_BYTES: usize = 1_048_576;
const MAX_SAFE_REQUEST_ID: u64 = 9_007_199_254_740_991;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BridgeOperation {
    Open,
    Edit,
    Validate,
    Preview,
    Save,
    Apply,
    Doctor,
}

#[derive(Debug, Serialize)]
pub struct BridgeRequest<A> {
    pub id: u64,
    pub op: BridgeOperation,
    pub args: A,
}

#[derive(Debug, Deserialize)]
pub struct BridgeResponse {
    pub id: Option<u64>,
    pub ok: bool,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<BridgeFailure>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct BridgeFailure {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub details: Option<Map<String, Value>>,
}

#[derive(Debug, Serialize)]
pub struct OpenArgs {
    pub path: String,
}

#[derive(Debug, Default, Serialize)]
pub struct EmptyArgs {}

#[derive(Debug, Default, Serialize)]
pub struct ForceArgs {
    #[serde(default, skip_serializing_if = "is_false")]
    pub force: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EditOperation {
    SetProject {
        value: String,
    },
    SetRuntime {
        value: String,
    },
    SetAppPort {
        name: String,
        value: Option<u16>,
    },
    SetAppKind {
        name: String,
        value: String,
    },
    SetAppRuntime {
        name: String,
        value: Option<String>,
    },
    SetAppPackage {
        name: String,
        package: String,
        version: Option<String>,
    },
    SetAppDependencies {
        name: String,
        value: Vec<String>,
    },
    AddApp {
        name: String,
        value: BTreeMap<String, Value>,
    },
    DeleteApp {
        name: String,
    },
    AddDatabase {
        name: String,
        value: BTreeMap<String, Value>,
    },
    DeleteDatabase {
        name: String,
    },
}

#[derive(Debug)]
pub enum BridgeClientError {
    Spawn(String),
    SerializeRequest(String),
    InvalidPath,
    Io(String),
    ChildExited(Option<String>),
    RequestTooLarge,
    ResponseTooLarge,
    MalformedResponse(String),
    UnexpectedResponseId { expected: u64, actual: Option<u64> },
    InvalidResponse(String),
    RequestIdsExhausted,
    Bridge(BridgeFailure),
}

impl fmt::Display for BridgeClientError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Spawn(message) => write!(formatter, "could not start bridge: {message}"),
            Self::SerializeRequest(message) => {
                write!(formatter, "could not encode bridge request: {message}")
            }
            Self::InvalidPath => write!(formatter, "spec path is not valid UTF-8"),
            Self::Io(message) => write!(formatter, "bridge I/O failed: {message}"),
            Self::ChildExited(status) => match status {
                Some(status) => write!(formatter, "bridge process exited: {status}"),
                None => write!(formatter, "bridge closed its output unexpectedly"),
            },
            Self::RequestTooLarge => write!(
                formatter,
                "bridge request exceeded {MAX_BRIDGE_LINE_BYTES} bytes"
            ),
            Self::ResponseTooLarge => write!(
                formatter,
                "bridge response exceeded {MAX_BRIDGE_LINE_BYTES} bytes"
            ),
            Self::MalformedResponse(message) => {
                write!(formatter, "bridge returned malformed JSON: {message}")
            }
            Self::UnexpectedResponseId { expected, actual } => {
                write!(
                    formatter,
                    "bridge response ID mismatch: expected {expected}, got {actual:?}"
                )
            }
            Self::InvalidResponse(message) => {
                write!(formatter, "bridge returned an invalid response: {message}")
            }
            Self::RequestIdsExhausted => write!(formatter, "bridge request IDs are exhausted"),
            Self::Bridge(error) => write!(formatter, "{}: {}", error.code, error.message),
        }
    }
}

impl std::error::Error for BridgeClientError {}

pub struct BridgeClient {
    command: PathBuf,
    process: Option<BridgeProcess>,
    next_id: Option<u64>,
}

struct BridgeProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl BridgeClient {
    pub fn new(command: impl Into<PathBuf>) -> Self {
        Self {
            command: command.into(),
            process: None,
            next_id: Some(1),
        }
    }

    /// Locate the CLI companion, preferring an explicit override and then a sibling binary.
    pub fn discover() -> Self {
        if let Some(command) = env::var_os("TRPSTACK_CLI") {
            return Self::new(PathBuf::from(command));
        }

        if let Ok(current_executable) = env::current_exe() {
            if let Some(parent) = current_executable.parent() {
                let sibling = parent.join(cli_binary_name());
                if sibling.is_file() {
                    return Self::new(sibling);
                }
            }
        }

        Self::new(PathBuf::from(cli_binary_name()))
    }

    pub fn open(&mut self, path: impl AsRef<Path>) -> Result<Value, BridgeClientError> {
        let path = path
            .as_ref()
            .to_str()
            .ok_or(BridgeClientError::InvalidPath)?
            .to_owned();
        self.request(BridgeOperation::Open, &OpenArgs { path })
    }

    pub fn edit(&mut self, operation: EditOperation) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Edit, &operation)
    }

    pub fn validate(&mut self) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Validate, &EmptyArgs::default())
    }

    pub fn preview(&mut self, force: bool) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Preview, &ForceArgs { force })
    }

    pub fn save(&mut self) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Save, &EmptyArgs::default())
    }

    pub fn apply(&mut self, force: bool) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Apply, &ForceArgs { force })
    }

    pub fn doctor(&mut self) -> Result<Value, BridgeClientError> {
        self.request(BridgeOperation::Doctor, &EmptyArgs::default())
    }

    /// Send one request. Failed or malformed exchanges are not replayed; a later call
    /// will start a fresh child if this one was invalidated.
    pub fn request<A: Serialize>(
        &mut self,
        operation: BridgeOperation,
        args: &A,
    ) -> Result<Value, BridgeClientError> {
        let id = self.next_id.ok_or(BridgeClientError::RequestIdsExhausted)?;
        self.next_id = if id == MAX_SAFE_REQUEST_ID {
            None
        } else {
            Some(id + 1)
        };

        let request = BridgeRequest {
            id,
            op: operation,
            args,
        };
        let mut encoded = serde_json::to_vec(&request)
            .map_err(|error| BridgeClientError::SerializeRequest(error.to_string()))?;
        if encoded.len() > MAX_BRIDGE_LINE_BYTES {
            return Err(BridgeClientError::RequestTooLarge);
        }
        encoded.push(b'\n');

        self.ensure_started()?;
        let response = match self
            .process
            .as_mut()
            .expect("ensure_started guarantees a running child")
            .exchange(&encoded, id)
        {
            Ok(response) => response,
            Err(error) => {
                self.invalidate();
                return Err(error);
            }
        };

        let outcome = match (response.ok, response.result, response.error) {
            (true, Some(result), None) => Ok(result),
            (false, None, Some(error)) => Err(BridgeClientError::Bridge(error)),
            (true, _, _) => Err(BridgeClientError::InvalidResponse(
                "successful response must contain only result".to_owned(),
            )),
            (false, _, _) => Err(BridgeClientError::InvalidResponse(
                "failed response must contain only error".to_owned(),
            )),
        };
        if matches!(outcome, Err(BridgeClientError::InvalidResponse(_))) {
            self.invalidate();
        }
        outcome
    }

    /// Close stdin for a clean bridge shutdown and wait for it to exit.
    pub fn shutdown(&mut self) -> Result<(), BridgeClientError> {
        let Some(mut process) = self.process.take() else {
            return Ok(());
        };
        drop(process.stdin);
        process
            .child
            .wait()
            .map(|_| ())
            .map_err(|error| BridgeClientError::Io(error.to_string()))
    }

    fn ensure_started(&mut self) -> Result<(), BridgeClientError> {
        if let Some(process) = &mut self.process {
            match process.child.try_wait() {
                Ok(None) => return Ok(()),
                Ok(Some(_)) => self.invalidate(),
                Err(error) => {
                    self.invalidate();
                    return Err(BridgeClientError::Io(error.to_string()));
                }
            }
        }

        let mut child = Command::new(&self.command)
            .args(["bridge", "--protocol", "1"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|error| BridgeClientError::Spawn(error.to_string()))?;
        let Some(stdin) = child.stdin.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(BridgeClientError::Spawn(
                "child stdin was not piped".to_owned(),
            ));
        };
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(BridgeClientError::Spawn(
                "child stdout was not piped".to_owned(),
            ));
        };
        self.process = Some(BridgeProcess {
            child,
            stdin,
            stdout: BufReader::new(stdout),
        });
        Ok(())
    }

    fn invalidate(&mut self) {
        if let Some(mut process) = self.process.take() {
            let _ = process.child.kill();
            let _ = process.child.wait();
        }
    }
}

impl Drop for BridgeClient {
    fn drop(&mut self) {
        self.invalidate();
    }
}

impl BridgeProcess {
    fn exchange(
        &mut self,
        request: &[u8],
        expected_id: u64,
    ) -> Result<BridgeResponse, BridgeClientError> {
        self.stdin
            .write_all(request)
            .and_then(|()| self.stdin.flush())
            .map_err(|error| BridgeClientError::Io(error.to_string()))?;

        let line = read_bounded_line(&mut self.stdout)?;
        let Some(line) = line else {
            let status = self
                .child
                .try_wait()
                .map_err(|error| BridgeClientError::Io(error.to_string()))?
                .map(|status| status.to_string());
            return Err(BridgeClientError::ChildExited(status));
        };
        let response: BridgeResponse = serde_json::from_slice(&line)
            .map_err(|error| BridgeClientError::MalformedResponse(error.to_string()))?;
        if response.id != Some(expected_id) {
            return Err(BridgeClientError::UnexpectedResponseId {
                expected: expected_id,
                actual: response.id,
            });
        }
        Ok(response)
    }
}

fn read_bounded_line<R: BufRead>(reader: &mut R) -> Result<Option<Vec<u8>>, BridgeClientError> {
    let mut line = Vec::new();
    loop {
        let (chunk, consumed, terminated) = {
            let available = reader
                .fill_buf()
                .map_err(|error| BridgeClientError::Io(error.to_string()))?;
            if available.is_empty() {
                if line.is_empty() {
                    return Ok(None);
                }
                return Err(BridgeClientError::MalformedResponse(
                    "response ended before newline".to_owned(),
                ));
            }
            let newline = available.iter().position(|byte| *byte == b'\n');
            let length = newline.unwrap_or(available.len());
            if line.len() + length > MAX_BRIDGE_LINE_BYTES {
                return Err(BridgeClientError::ResponseTooLarge);
            }
            (
                available[..length].to_vec(),
                length + usize::from(newline.is_some()),
                newline.is_some(),
            )
        };
        line.extend_from_slice(&chunk);
        reader.consume(consumed);
        if terminated {
            return Ok(Some(line));
        }
    }
}

fn cli_binary_name() -> &'static str {
    if cfg!(windows) {
        "trpstack.exe"
    } else {
        "trpstack"
    }
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[cfg(test)]
mod tests;
