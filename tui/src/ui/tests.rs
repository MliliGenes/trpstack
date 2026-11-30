use super::shell::UiState;
use super::theme::{Theme, Tone};
use super::{render_shell, Screen};
use crate::screens::BridgeApi;
use crate::state::{Action, Focus, Transition};
use crate::transport::{BridgeClientError, EditOperation};
use crossterm::event::{KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use ratatui::backend::TestBackend;
use ratatui::layout::Rect;
use ratatui::style::Modifier;
use ratatui::Terminal;
use serde_json::{json, Value};

#[derive(Default)]
struct SaveTrackingBridge {
    saves: usize,
}

impl BridgeApi for SaveTrackingBridge {
    fn open(&mut self, path: &str) -> Result<Value, BridgeClientError> {
        Ok(json!({
            "path": path,
            "spec": {
                "version": 1,
                "project": "demo",
                "runtime": "bun",
                "apps": {}
            },
            "validation": [],
            "dirty": false
        }))
    }

    fn edit(&mut self, _operation: EditOperation) -> Result<Value, BridgeClientError> {
        unreachable!("shortcut coverage does not edit the spec")
    }

    fn validate(&mut self) -> Result<Value, BridgeClientError> {
        Ok(json!({ "validation": [], "dirty": false }))
    }

    fn save(&mut self) -> Result<Value, BridgeClientError> {
        self.saves += 1;
        Ok(json!({ "saved": true, "dirty": false }))
    }

    fn preview(&mut self, _force: bool) -> Result<Value, BridgeClientError> {
        unreachable!("shortcut coverage does not preview")
    }

    fn apply(&mut self, _force: bool) -> Result<Value, BridgeClientError> {
        unreachable!("shortcut coverage does not apply")
    }

    fn doctor(&mut self) -> Result<Value, BridgeClientError> {
        unreachable!("shortcut coverage does not run doctor")
    }
}

fn rendered_frame(terminal: &Terminal<TestBackend>) -> String {
    let buffer = terminal.backend().buffer();
    let mut lines = Vec::with_capacity(buffer.area.height as usize);
    for y in 0..buffer.area.height {
        let mut line = String::new();
        for x in 0..buffer.area.width {
            line.push_str(buffer[(x, y)].symbol());
        }
        lines.push(line.trim_end().to_owned());
    }
    lines.join("\n")
}

fn snapshot_text(terminal: &Terminal<TestBackend>) -> String {
    rendered_frame(terminal)
        .lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty() && !line.chars().all(|character| matches!(character, '│' | ' '))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn draw_at(width: u16, height: u16, state: &UiState, theme: &Theme) -> Terminal<TestBackend> {
    let backend = TestBackend::new(width, height);
    let mut terminal = Terminal::new(backend).expect("test terminal initializes");
    terminal
        .draw(|frame| render_shell(frame, state, theme))
        .expect("frame renders");
    terminal
}

fn key(code: KeyCode, modifiers: KeyModifiers) -> KeyEvent {
    KeyEvent::new_with_kind(code, modifiers, KeyEventKind::Press)
}

#[test]
fn renders_compact_frame_at_80_by_24() {
    let state = UiState::default();
    let theme = Theme::resolve(false, Some("xterm-256color"));
    let terminal = draw_at(80, 24, &state, &theme);
    let frame = rendered_frame(&terminal);
    assert_eq!(
        snapshot_text(&terminal),
        include_str!("snapshots/80x24.txt").trim_end()
    );
    assert!(frame.contains("TrpStack"));
    assert!(frame.contains("Project: new-project"));
    assert!(frame.contains("Sections · compact view"));
    assert!(
        frame.contains("Doctor"),
        "all screen tabs should fit at 80 columns"
    );
    assert!(frame.contains("←/→"));
}

#[test]
fn renders_wide_two_pane_frame_at_120_by_40() {
    let state = UiState::default();
    let theme = Theme::resolve(false, Some("xterm-256color"));
    let terminal = draw_at(120, 40, &state, &theme);
    let frame = rendered_frame(&terminal);
    assert_eq!(
        snapshot_text(&terminal),
        include_str!("snapshots/120x40.txt").trim_end()
    );
    assert!(frame.contains("Sections"));
    assert!(frame.contains("Project"));
    assert!(frame.contains("Use ← / → to switch screens"));
}

#[test]
fn resize_redraw_switches_compact_wide_and_fallback_layouts() {
    let state = UiState::default();
    let theme = Theme::resolve(false, Some("xterm-256color"));
    let mut terminal = draw_at(80, 24, &state, &theme);
    assert!(rendered_frame(&terminal).contains("Sections · compact view"));

    terminal.backend_mut().resize(120, 40);
    terminal
        .resize(Rect::new(0, 0, 120, 40))
        .expect("terminal viewport resizes");
    terminal
        .draw(|frame| render_shell(frame, &state, &theme))
        .expect("wide frame redraws after resize");
    let wide = rendered_frame(&terminal);
    assert!(wide.contains("Sections"));
    assert!(wide.contains("Use ← / → to switch screens"));

    terminal.backend_mut().resize(79, 24);
    terminal
        .resize(Rect::new(0, 0, 79, 24))
        .expect("terminal viewport resizes to narrow width");
    terminal
        .draw(|frame| render_shell(frame, &state, &theme))
        .expect("fallback frame redraws after resize");
    assert!(rendered_frame(&terminal).contains("TrpStack needs at least 80 columns × 24 rows"));
}

#[test]
fn narrow_terminal_shows_fallback_below_either_minimum_dimension() {
    let state = UiState::default();
    let theme = Theme::resolve(false, Some("xterm-256color"));
    for (width, height) in [(79, 24), (80, 23)] {
        let frame = rendered_frame(&draw_at(width, height, &state, &theme));
        assert!(
            frame.contains("TrpStack needs at least 80 columns × 24 rows"),
            "expected fallback at {width}x{height}, got:\n{frame}"
        );
    }
}

#[test]
fn pane_layout_switches_at_the_96_column_breakpoint() {
    let state = UiState::default();
    let theme = Theme::resolve(false, Some("xterm-256color"));
    let compact = rendered_frame(&draw_at(95, 24, &state, &theme));
    let wide = rendered_frame(&draw_at(96, 24, &state, &theme));
    assert!(compact.contains("Sections · compact view"));
    assert!(wide.contains("This workspace is edited through stack.yaml."));
}

#[test]
fn no_color_and_monochrome_terminals_use_accessible_modifiers() {
    let no_color = Theme::resolve(true, Some("xterm-256color"));
    let monochrome = Theme::resolve(false, Some("vt100"));
    let color = Theme::resolve(false, Some("xterm-256color"));
    assert!(!no_color.color_enabled());
    assert!(!monochrome.color_enabled());
    assert!(color.color_enabled());
    assert_eq!(no_color.base(), ratatui::style::Style::default());
    assert!(no_color
        .tone(Tone::Error)
        .add_modifier
        .contains(Modifier::BOLD));
    assert!(no_color
        .tone(Tone::Warning)
        .add_modifier
        .contains(Modifier::UNDERLINED));
    assert!(no_color
        .border(true)
        .add_modifier
        .contains(Modifier::REVERSED));

    let state = UiState::default();
    let frame = rendered_frame(&draw_at(80, 24, &state, &no_color));
    assert!(frame.contains("Project"));
    assert!(frame.contains("Sections · compact view"));
}

#[test]
fn screen_keys_wrap_and_help_is_reachable_and_dismissible() {
    let mut state = UiState::default();
    assert_eq!(state.screen(), Screen::Project);
    assert!(!state.handle_key(key(KeyCode::Left, KeyModifiers::NONE)));
    assert_eq!(state.screen(), Screen::Doctor);
    assert!(!state.handle_key(key(KeyCode::Right, KeyModifiers::NONE)));
    assert_eq!(state.screen(), Screen::Project);
    assert!(!state.handle_key(key(KeyCode::Char('?'), KeyModifiers::NONE)));
    let theme = Theme::resolve(true, Some("xterm-256color"));
    let help = rendered_frame(&draw_at(80, 24, &state, &theme));
    assert!(help.contains("Keyboard navigation"));
    assert!(help.contains("Tab / Shift+Tab"));
    assert!(help.contains("Shift+S / Ctrl+S"));
    assert!(!state.handle_key(key(KeyCode::Esc, KeyModifiers::NONE)));
    assert!(!rendered_frame(&draw_at(80, 24, &state, &theme)).contains("Keyboard navigation"));
}

#[test]
fn global_keys_move_focus_and_select_preview_generate_and_save_status() {
    let mut state = UiState::default();
    assert_eq!(state.focus(), Focus::List);
    assert!(!state.handle_key(key(KeyCode::Tab, KeyModifiers::NONE)));
    assert_eq!(state.focus(), Focus::Details);
    assert!(!state.handle_key(key(KeyCode::BackTab, KeyModifiers::NONE)));
    assert_eq!(state.focus(), Focus::List);

    assert!(!state.handle_key(key(KeyCode::Char('p'), KeyModifiers::NONE)));
    assert_eq!(state.screen(), Screen::Preview);
    assert!(!state.handle_key(key(KeyCode::Char('g'), KeyModifiers::NONE)));
    assert_eq!(state.screen(), Screen::Generate);
    assert!(!state.handle_key(key(KeyCode::Char('s'), KeyModifiers::CONTROL)));
    let theme = Theme::resolve(true, Some("xterm-256color"));
    assert!(rendered_frame(&draw_at(80, 24, &state, &theme)).contains("Save is available"));
    assert!(state.handle_key(key(KeyCode::Char('q'), KeyModifiers::NONE)));
}

#[test]
fn shift_s_and_ctrl_s_save_without_a_capturing_text_field() {
    let mut state = UiState::default();
    let mut bridge = SaveTrackingBridge::default();
    assert!(state.open(&mut bridge, "stack.yaml"));

    assert!(!state.handle_key_with_bridge(
        key(KeyCode::Char('S'), KeyModifiers::NONE),
        &mut bridge
    ));
    assert_eq!(bridge.saves, 1, "uppercase S is Shift+S in a terminal event");

    assert!(!state.handle_key_with_bridge(
        key(KeyCode::Char('s'), KeyModifiers::SHIFT),
        &mut bridge
    ));
    assert_eq!(bridge.saves, 2, "explicit Shift modifier is also accepted");

    assert!(!state.handle_key_with_bridge(
        key(KeyCode::Char('s'), KeyModifiers::CONTROL),
        &mut bridge
    ));
    assert_eq!(bridge.saves, 3, "Ctrl+S remains supported");
}

#[test]
fn shifted_s_is_typed_instead_of_saving_while_a_field_captures_input() {
    let mut state = UiState::default();
    let mut bridge = SaveTrackingBridge::default();
    assert!(state.open(&mut bridge, "stack.yaml"));
    assert!(!state.handle_key_with_bridge(
        key(KeyCode::Char('e'), KeyModifiers::NONE),
        &mut bridge
    ));
    assert!(!state.handle_key_with_bridge(key(KeyCode::Enter, KeyModifiers::NONE), &mut bridge));

    assert!(!state.handle_key_with_bridge(
        key(KeyCode::Char('S'), KeyModifiers::NONE),
        &mut bridge
    ));
    assert_eq!(bridge.saves, 0, "text capture must take precedence over save");
    let theme = Theme::resolve(true, Some("xterm-256color"));
    assert!(rendered_frame(&draw_at(120, 40, &state, &theme)).contains("demoS"));
}

#[test]
fn dirty_quit_defaults_to_cancel_and_requires_explicit_discard() {
    let mut state = UiState::default();
    state.dispatch(Action::EditDraft("unsaved change".to_owned()));
    assert!(state.is_dirty());
    assert_eq!(
        state.dispatch(Action::RequestQuit),
        Transition::ConfirmDiscard
    );

    assert!(!state.handle_key(key(KeyCode::Enter, KeyModifiers::NONE)));
    assert!(state.is_dirty(), "cancel keeps the draft in memory");

    assert!(!state.handle_key(key(KeyCode::Char('q'), KeyModifiers::NONE)));
    assert!(!state.handle_key(key(KeyCode::Right, KeyModifiers::NONE)));
    assert!(state.handle_key(key(KeyCode::Enter, KeyModifiers::NONE)));
}
