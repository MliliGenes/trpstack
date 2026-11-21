use super::{render, render_overlay, ScreenAction, ScreenController};
use crate::state::Focus;
use crate::transport::BridgeClient;
use crate::ui::{Screen, UiTheme};
use crossterm::event::{KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use ratatui::backend::TestBackend;
use ratatui::Terminal;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_PROJECT_ID: AtomicU64 = AtomicU64::new(0);

struct TestProject {
    directory: PathBuf,
    spec_path: PathBuf,
}

impl TestProject {
    fn new(spec: &str) -> Self {
        let id = NEXT_PROJECT_ID.fetch_add(1, Ordering::Relaxed);
        let directory = std::env::temp_dir().join(format!(
            "trpstack-tui-screen-test-{}-{id}",
            std::process::id()
        ));
        fs::create_dir(&directory).expect("isolated test directory is created");
        let spec_path = directory.join("stack.yaml");
        fs::write(&spec_path, spec).expect("test spec is written");
        Self {
            directory,
            spec_path,
        }
    }

    fn cli(&self, args: &[&str]) -> std::process::Output {
        Command::new(cli_binary())
            .args(args)
            .current_dir(&self.directory)
            .output()
            .expect("the CLI companion starts")
    }
}

impl Drop for TestProject {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

fn cli_binary() -> PathBuf {
    let file = if cfg!(windows) {
        "trpstack.exe"
    } else {
        "trpstack"
    };
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dist")
        .join(file)
}

fn valid_spec() -> &'static str {
    "version: 1\nproject: demo\nruntime: bun\napps:\n  api:\n    kind: hono\n    port: 3000\n"
}

fn bridge() -> BridgeClient {
    BridgeClient::new(cli_binary())
}

fn open_controller(project: &TestProject, client: &mut BridgeClient) -> ScreenController {
    let mut controller = ScreenController::default();
    assert!(controller.open(client, project.spec_path.to_str().unwrap()));
    controller
}

fn press(code: KeyCode, modifiers: KeyModifiers) -> KeyEvent {
    KeyEvent::new_with_kind(code, modifiers, KeyEventKind::Press)
}

fn frame_text(controller: &ScreenController, screen: Screen, width: u16, height: u16) -> String {
    let backend = TestBackend::new(width, height);
    let mut terminal = Terminal::new(backend).expect("test terminal initializes");
    let theme = UiTheme::resolve(true, Some("vt100"));
    terminal
        .draw(|frame| {
            render(
                frame,
                frame.area(),
                screen,
                Focus::List,
                width >= 96,
                controller,
                &theme,
            )
        })
        .expect("screen frame renders");
    let buffer = terminal.backend().buffer();
    let mut result = String::new();
    for y in 0..buffer.area.height {
        for x in 0..buffer.area.width {
            result.push_str(buffer[(x, y)].symbol());
        }
        result.push('\n');
    }
    result
}

fn overlay_text(controller: &ScreenController, width: u16, height: u16) -> String {
    let backend = TestBackend::new(width, height);
    let mut terminal = Terminal::new(backend).expect("test terminal initializes");
    let theme = UiTheme::resolve(true, Some("vt100"));
    terminal
        .draw(|frame| render_overlay(frame, frame.area(), controller, &theme))
        .expect("confirmation overlay renders");
    let buffer = terminal.backend().buffer();
    let mut result = String::new();
    for y in 0..buffer.area.height {
        for x in 0..buffer.area.width {
            result.push_str(buffer[(x, y)].symbol());
        }
        result.push('\n');
    }
    result
}

#[test]
fn project_apps_and_databases_dispatch_add_edit_remove_through_bridge() {
    let project = TestProject::new(valid_spec());
    let original = fs::read(&project.spec_path).expect("read original spec bytes");
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);
    controller
        .dispatch(
            ScreenAction::AddApp {
                name: "worker".to_owned(),
                value: std::collections::BTreeMap::from([(
                    "kind".to_owned(),
                    Value::String("bare".to_owned()),
                )]),
            },
            &mut client,
        )
        .expect("app add is accepted by the bridge");
    assert_eq!(controller.spec().unwrap()["apps"]["worker"]["kind"], "bare");
    assert!(controller.is_dirty());

    controller
        .dispatch(
            ScreenAction::SetAppKind {
                name: "worker".to_owned(),
                value: "hono".to_owned(),
            },
            &mut client,
        )
        .expect("app edit is accepted by the bridge");
    controller
        .dispatch(
            ScreenAction::SetAppPort {
                name: "worker".to_owned(),
                value: Some(3001),
            },
            &mut client,
        )
        .expect("port edit is accepted by the bridge");
    assert_eq!(controller.spec().unwrap()["apps"]["worker"]["kind"], "hono");
    assert_eq!(controller.spec().unwrap()["apps"]["worker"]["port"], 3001);

    controller
        .dispatch(
            ScreenAction::DeleteApp {
                name: "worker".to_owned(),
            },
            &mut client,
        )
        .expect("app remove is accepted by the bridge");
    assert!(controller.spec().unwrap()["apps"].get("worker").is_none());

    controller
        .dispatch(
            ScreenAction::AddDatabase {
                name: "cache".to_owned(),
                value: std::collections::BTreeMap::from([
                    ("engine".to_owned(), Value::String("redis".to_owned())),
                    ("version".to_owned(), Value::String("7".to_owned())),
                ]),
            },
            &mut client,
        )
        .expect("database add is accepted by the bridge");
    controller
        .dispatch(
            ScreenAction::ReplaceDatabase {
                name: "cache".to_owned(),
                value: std::collections::BTreeMap::from([
                    ("engine".to_owned(), Value::String("mongodb".to_owned())),
                    ("version".to_owned(), Value::String("8".to_owned())),
                    ("volume".to_owned(), Value::Bool(true)),
                ]),
            },
            &mut client,
        )
        .expect("database edit is accepted by the bridge");
    assert_eq!(
        controller.spec().unwrap()["databases"]["cache"]["engine"],
        "mongodb"
    );
    controller
        .dispatch(
            ScreenAction::DeleteDatabase {
                name: "cache".to_owned(),
            },
            &mut client,
        )
        .expect("database remove is accepted by the bridge");
    assert!(controller.spec().unwrap()["databases"]
        .get("cache")
        .is_none());
    assert!(controller.validation().is_empty());
    assert_eq!(
        fs::read(&project.spec_path).unwrap(),
        original,
        "edits remain drafts until save"
    );
}

#[test]
fn app_form_add_edit_and_confirmed_remove_flow_uses_typed_bridge_edits() {
    let project = TestProject::new(valid_spec());
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);

    assert!(controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('a'), KeyModifiers::NONE),
        &mut client
    ));
    assert!(controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client
    ));
    for character in "worker".chars() {
        controller.handle_key(
            Screen::Apps,
            Focus::List,
            press(KeyCode::Char(character), KeyModifiers::NONE),
            &mut client,
        );
    }
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('s'), KeyModifiers::CONTROL),
        &mut client,
    );
    assert_eq!(controller.spec().unwrap()["apps"]["worker"]["kind"], "bare");

    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('e'), KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('u'), KeyModifiers::CONTROL),
        &mut client,
    );
    for character in "fastify".chars() {
        controller.handle_key(
            Screen::Apps,
            Focus::List,
            press(KeyCode::Char(character), KeyModifiers::NONE),
            &mut client,
        );
    }
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('s'), KeyModifiers::CONTROL),
        &mut client,
    );
    assert_eq!(
        controller.spec().unwrap()["apps"]["worker"]["kind"],
        "fastify"
    );

    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('d'), KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Apps,
        Focus::List,
        press(KeyCode::Char('y'), KeyModifiers::NONE),
        &mut client,
    );
    assert!(controller.spec().unwrap()["apps"].get("worker").is_none());
    assert!(controller.is_dirty());
}

#[test]
fn invalid_spec_diagnostics_match_cli_and_block_save_without_writing() {
    let project =
        TestProject::new("version: 1\nproject: demo\napps:\n  api:\n    kind: not-supported\n");
    let before = fs::read(&project.spec_path).expect("save original invalid bytes");
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);
    assert!(!controller.validation().is_empty());

    let output = project.cli(&["doctor", "--json"]);
    assert!(
        output.status.success(),
        "doctor should report validation as data"
    );
    let doctor: Value = serde_json::from_slice(&output.stdout).expect("doctor JSON parses");
    assert_eq!(
        controller.validation(),
        doctor["result"]["validation"].as_array().unwrap(),
        "the TUI surfaces the same TS-owned diagnostics as the CLI"
    );
    let frame = frame_text(&controller, Screen::Apps, 120, 40);
    assert!(frame.contains("INVALID_APP_KIND"));
    assert!(frame.contains("Choose vite-react, next, hono, express, fastify, nest, or bare."));

    assert!(
        !controller.save(&mut client),
        "invalid specs are blocked before save"
    );
    assert!(controller.status().contains("Save blocked"));
    assert_eq!(fs::read(&project.spec_path).unwrap(), before);
}

#[test]
fn dependency_screen_renders_the_complete_bridge_cycle_path_and_blocks_save() {
    let project = TestProject::new(
		"version: 1\nproject: cycle\napps:\n  api:\n    kind: hono\n    depends_on: [worker]\n  worker:\n    kind: bare\n",
	);
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);
    assert!(controller.validation().is_empty());
    controller
        .dispatch(
            ScreenAction::SetAppDependencies {
                name: "worker".to_owned(),
                value: vec!["api".to_owned()],
            },
            &mut client,
        )
        .expect("the bridge accepts the draft edit and reports validation");
    assert!(controller.validation().iter().any(|issue| {
        issue["code"] == "DEPENDENCY_CYCLE"
            && issue["path"] == "apps.api.depends_on"
            && issue["message"] == "Dependency cycle detected: api -> worker -> api."
    }));
    let frame = frame_text(&controller, Screen::Dependencies, 120, 40);
    assert!(frame.contains("Dependency cycle detected: api"));
    assert!(frame.contains("-> worker -> api."));
    assert!(frame.contains("[DEPENDENCY_CYCLE]"));
    assert!(!controller.save(&mut client));
    assert!(controller.status().contains("Save blocked"));
}

#[test]
fn project_and_app_frames_show_current_bridge_values_and_invalid_markers() {
    let project = TestProject::new(valid_spec());
    let mut client = bridge();
    let controller = open_controller(&project, &mut client);
    let project_frame = frame_text(&controller, Screen::Project, 80, 24);
    let app_frame = frame_text(&controller, Screen::Apps, 120, 40);
    let database_frame = frame_text(&controller, Screen::Databases, 120, 40);
    assert!(project_frame.contains("Project: demo"));
    assert!(app_frame.contains("api"));
    assert!(app_frame.contains("Kind: hono"));
    assert!(database_frame.contains("No databases yet"));
}

#[test]
fn preview_plan_matches_the_apply_result_and_requires_confirmation() {
    let project = TestProject::new(valid_spec());
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);

    controller.activate_screen(Screen::Preview, &mut client);
    let preview = controller
        .preview_data()
        .expect("preview activation requests the bridge plan");
    assert_eq!(preview["unsaved"], false);
    let planned_paths = controller
        .preview_files()
        .iter()
        .map(|file| file["path"].as_str().unwrap().to_owned())
        .collect::<std::collections::BTreeSet<_>>();
    assert!(!planned_paths.is_empty());
    assert!(!project.spec_path.with_file_name(".trpstack").exists());

    controller.activate_screen(Screen::Generate, &mut client);
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    assert!(controller.apply_confirmation());
    let prompt = overlay_text(&controller, 100, 24);
    assert!(prompt.contains("Confirm apply"));
    assert!(prompt.contains("y Apply"));
    assert!(!project.spec_path.with_file_name(".trpstack").exists());

    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Char('y'), KeyModifiers::NONE),
        &mut client,
    );
    assert!(!controller.apply_confirmation());
    assert!(controller.status().contains("Apply complete"));
    let result = controller
        .apply_result()
        .expect("successful apply is summarized");
    assert!(result["created"].as_u64().unwrap_or(0) > 0);
    let applied_paths = controller
        .preview_files()
        .iter()
        .map(|file| file["path"].as_str().unwrap().to_owned())
        .collect::<std::collections::BTreeSet<_>>();
    assert_eq!(planned_paths, applied_paths);
    assert!(controller
        .preview_files()
        .iter()
        .all(|file| file["status"] == "unchanged"));
    assert!(project.directory.join(".trpstack/manifest.json").is_file());
}

#[test]
fn owned_conflict_requires_force_confirmation_but_untracked_conflict_stays_blocked() {
    let owned_project = TestProject::new(valid_spec());
    let mut client = bridge();
    let mut controller = open_controller(&owned_project, &mut client);
    controller.activate_screen(Screen::Preview, &mut client);
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Char('y'), KeyModifiers::NONE),
        &mut client,
    );
    let owned_file = owned_project.directory.join("apps/api/src/server.js");
    assert!(
        owned_file.is_file(),
        "first apply creates an owned app source file"
    );
    let original = fs::read_to_string(&owned_file).unwrap();
    fs::write(&owned_file, format!("{original}\n// user-owned sentinel\n")).unwrap();
    let modified = fs::read_to_string(&owned_file).unwrap();

    controller.activate_screen(Screen::Preview, &mut client);
    assert!(controller.preview_files().iter().any(|file| {
        file["path"] == "apps/api/src/server.js"
            && file["status"] == "conflict"
            && file["conflict"] == "owned_modified"
    }));
    let plan_frame = frame_text(&controller, Screen::Generate, 120, 40);
    assert!(plan_frame.contains("owned · force required"));
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    assert!(controller.apply_confirmation());
    let prompt = overlay_text(&controller, 120, 40);
    assert!(prompt.contains("Confirm force apply"));
    assert!(prompt.contains("Untracked files remain"));
    assert!(prompt.contains("protected."));
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Char('n'), KeyModifiers::NONE),
        &mut client,
    );
    assert_eq!(
        fs::read_to_string(&owned_file).unwrap(),
        modified,
        "cancel keeps owned edits"
    );
    assert!(!controller.apply_confirmation());

    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut client,
    );
    controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Char('y'), KeyModifiers::NONE),
        &mut client,
    );
    assert!(controller.status().contains("Apply complete"));
    assert!(!fs::read_to_string(&owned_file)
        .unwrap()
        .contains("user-owned sentinel"));

    let untracked_project = TestProject::new(valid_spec());
    let untracked_file = untracked_project.directory.join(".dockerignore");
    fs::write(&untracked_file, "untracked sentinel\n").unwrap();
    let mut untracked_client = bridge();
    let mut untracked_controller = open_controller(&untracked_project, &mut untracked_client);
    untracked_controller.activate_screen(Screen::Preview, &mut untracked_client);
    assert!(untracked_controller.preview_files().iter().any(|file| {
        file["path"] == ".dockerignore"
            && file["status"] == "conflict"
            && file["conflict"] == "untracked"
    }));
    let untracked_frame = frame_text(&untracked_controller, Screen::Generate, 120, 40);
    assert!(untracked_frame.contains("untracked · protected"));
    untracked_controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Enter, KeyModifiers::NONE),
        &mut untracked_client,
    );
    assert!(!untracked_controller.apply_confirmation());
    assert!(untracked_controller
        .status()
        .contains("untracked files are never overwritten"));
    untracked_controller.handle_key(
        Screen::Generate,
        Focus::List,
        press(KeyCode::Char('y'), KeyModifiers::NONE),
        &mut untracked_client,
    );
    assert_eq!(
        fs::read_to_string(&untracked_file).unwrap(),
        "untracked sentinel\n"
    );
    assert!(!untracked_project
        .directory
        .join(".trpstack/manifest.json")
        .exists());
}

#[test]
fn doctor_screen_matches_cli_bridge_tools_ports_and_validation_without_writes() {
    let project = TestProject::new(valid_spec());
    let before = fs::read(&project.spec_path).unwrap();
    let mut client = bridge();
    let mut controller = open_controller(&project, &mut client);
    controller.activate_screen(Screen::Doctor, &mut client);
    let bridge_report = controller
        .doctor_report()
        .expect("Doctor activation requests bridge report");
    let cli = project.cli(&["doctor", "--json"]);
    assert!(cli.status.success());
    let cli_json: Value = serde_json::from_slice(&cli.stdout).unwrap();
    let cli_result = &cli_json["result"];
    for (name, value) in bridge_report["tools"].as_object().unwrap() {
        assert_eq!(
            cli_result["tools"][name], *value,
            "tool result parity for {name}"
        );
    }
    assert_eq!(bridge_report["ports"], cli_result["ports"]);
    assert_eq!(
        controller.validation(),
        cli_result["validation"].as_array().unwrap()
    );
    let frame = frame_text(&controller, Screen::Doctor, 120, 40);
    assert!(frame.contains("Host tools"));
    assert!(frame.contains("App ports"));
    assert!(frame.contains("Spec diagnostics"));
    assert_eq!(fs::read(&project.spec_path).unwrap(), before);
    assert!(!project.directory.join(".trpstack/manifest.json").exists());
}
