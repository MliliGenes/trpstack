#![cfg(unix)]

use super::{
    BridgeClient, BridgeClientError, BridgeOperation, BridgeRequest, EditOperation, EmptyArgs,
    MAX_BRIDGE_LINE_BYTES,
};
use serde_json::{json, Value};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

static NEXT_DIRECTORY_ID: AtomicU64 = AtomicU64::new(0);
static PROCESS_TEST_LOCK: Mutex<()> = Mutex::new(());

const FAKE_BRIDGE: &str = include_str!("../../tests/fixtures/fake-bridge.sh");

#[test]
fn typed_requests_use_protocol_v1_operation_and_edit_names() {
    let request = BridgeRequest {
        id: 9,
        op: BridgeOperation::Edit,
        args: EditOperation::SetAppPackage {
            name: "api".to_owned(),
            package: "zod".to_owned(),
            version: None,
        },
    };
    let encoded = serde_json::to_value(request).expect("request should serialize");

    assert_eq!(
        encoded,
        json!({
            "id": 9,
            "op": "edit",
            "args": {
                "type": "set_app_package",
                "name": "api",
                "package": "zod",
                "version": null
            }
        })
    );
}

#[test]
fn request_ids_increment_and_structured_errors_keep_the_child_alive() {
    let _serial = process_test_guard();
    let fake = FakeBridge::new("structured-error");
    let mut client = fake.client();

    for _ in 0..2 {
        let error = client
            .request(BridgeOperation::Validate, &EmptyArgs::default())
            .expect_err("fake bridge should return its structured error");
        match error {
            BridgeClientError::Bridge(error) => {
                assert_eq!(error.code, "SPEC_CHANGED");
                assert_eq!(error.message, "spec moved");
                assert_eq!(
                    error
                        .details
                        .as_ref()
                        .and_then(|details| details.get("path"))
                        .and_then(Value::as_str),
                    Some("stack.yaml")
                );
            }
            other => panic!("expected structured bridge error, got {other:?}"),
        }
    }
    assert_eq!(fake.request_ids(), "1\n2\n");
    assert_eq!(fake.start_count(), 1, "valid errors keep the child alive");
    client.shutdown().expect("fake bridge should shut down");
}

#[test]
fn an_unexpected_child_exit_is_reported_and_the_next_request_restarts_it() {
    let _serial = process_test_guard();
    let fake = FakeBridge::new("crash-first");
    let mut client = fake.client();
    let first = client
        .validate()
        .expect_err("first fake child should exit without responding");
    assert!(matches!(&first, BridgeClientError::ChildExited(_)));

    let second = client
        .validate()
        .expect("the next call should launch a new fake bridge");
    assert_eq!(second["requestId"], 2);
    assert_eq!(fake.request_ids(), "1\n2\n");
    assert_eq!(fake.start_count(), 2);
    client
        .shutdown()
        .expect("restarted fake bridge should shut down");
}

#[test]
fn oversized_response_is_rejected_before_json_parsing() {
    let _serial = process_test_guard();
    let fake = FakeBridge::new("oversized");
    let mut client = fake.client();
    let error = client
        .validate()
        .expect_err("oversized response must be rejected");
    assert!(
        matches!(&error, BridgeClientError::ResponseTooLarge),
        "unexpected error: {error:?}"
    );
    assert_eq!(MAX_BRIDGE_LINE_BYTES, 1_048_576);
}

#[test]
fn malformed_json_response_is_rejected() {
    let _serial = process_test_guard();
    let fake = FakeBridge::new("malformed");
    let mut client = fake.client();
    let error = client
        .validate()
        .expect_err("malformed response must be rejected");
    assert!(
        matches!(&error, BridgeClientError::MalformedResponse(_)),
        "unexpected error: {error:?}"
    );
}

#[test]
fn mismatched_response_id_is_rejected() {
    let _serial = process_test_guard();
    let fake = FakeBridge::new("wrong-id");
    let mut client = fake.client();
    let error = client
        .validate()
        .expect_err("response must echo the request ID");
    assert!(
        matches!(
            &error,
            BridgeClientError::UnexpectedResponseId {
                expected: 1,
                actual: Some(2)
            }
        ),
        "unexpected error: {error:?}"
    );
}

struct FakeBridge {
    directory: PathBuf,
    command: PathBuf,
}

impl FakeBridge {
    fn new(mode: &str) -> Self {
        let unique = NEXT_DIRECTORY_ID.fetch_add(1, Ordering::Relaxed);
        let directory = std::env::temp_dir().join(format!(
            "trpstack-fake-bridge-{}-{unique}",
            std::process::id()
        ));
        fs::create_dir(&directory).expect("create isolated fake bridge directory");
        let command = directory.join("fake-bridge");
        fs::write(&command, FAKE_BRIDGE).expect("write fake bridge script");
        let mut permissions = fs::metadata(&command)
            .expect("read fake bridge metadata")
            .permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&command, permissions).expect("make fake bridge executable");
        fs::write(directory.join("mode"), mode).expect("select fake bridge behavior");
        Self { directory, command }
    }

    fn client(&self) -> BridgeClient {
        BridgeClient::new(self.command.clone())
    }

    fn start_count(&self) -> u64 {
        fs::read_to_string(self.directory.join("starts"))
            .expect("fake bridge should record process starts")
            .parse()
            .expect("start count should be an integer")
    }

    fn request_ids(&self) -> String {
        fs::read_to_string(self.directory.join("requests"))
            .expect("fake bridge should record request IDs")
    }
}

impl Drop for FakeBridge {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

fn process_test_guard() -> MutexGuard<'static, ()> {
    PROCESS_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}
