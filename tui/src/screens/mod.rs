mod apps;
mod databases;
mod dependencies;
mod doctor;
mod generate;
mod preview;
mod project;

use crate::state::Focus;
use crate::transport::{BridgeClient, BridgeClientError, EditOperation};
use crate::ui::{Screen, UiTheme};
use crossterm::event::{KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use ratatui::layout::{Constraint, Direction, Layout, Margin, Rect};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Borders, Clear, Paragraph, Wrap};
use ratatui::Frame;
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub trait BridgeApi {
    fn open(&mut self, path: &str) -> Result<Value, BridgeClientError>;
    fn edit(&mut self, operation: EditOperation) -> Result<Value, BridgeClientError>;
    fn validate(&mut self) -> Result<Value, BridgeClientError>;
    fn save(&mut self) -> Result<Value, BridgeClientError>;
    fn preview(&mut self, force: bool) -> Result<Value, BridgeClientError>;
    fn apply(&mut self, force: bool) -> Result<Value, BridgeClientError>;
    fn doctor(&mut self) -> Result<Value, BridgeClientError>;
}

impl BridgeApi for BridgeClient {
    fn open(&mut self, path: &str) -> Result<Value, BridgeClientError> {
        BridgeClient::open(self, path)
    }

    fn edit(&mut self, operation: EditOperation) -> Result<Value, BridgeClientError> {
        BridgeClient::edit(self, operation)
    }

    fn validate(&mut self) -> Result<Value, BridgeClientError> {
        BridgeClient::validate(self)
    }

    fn save(&mut self) -> Result<Value, BridgeClientError> {
        BridgeClient::save(self)
    }

    fn preview(&mut self, force: bool) -> Result<Value, BridgeClientError> {
        BridgeClient::preview(self, force)
    }

    fn apply(&mut self, force: bool) -> Result<Value, BridgeClientError> {
        BridgeClient::apply(self, force)
    }

    fn doctor(&mut self) -> Result<Value, BridgeClientError> {
        BridgeClient::doctor(self)
    }
}

#[derive(Clone, Debug)]
pub enum ScreenAction {
    SetProject(String),
    SetRuntime(String),
    SetAppKind {
        name: String,
        value: String,
    },
    SetAppRuntime {
        name: String,
        value: Option<String>,
    },
    SetAppPort {
        name: String,
        value: Option<u16>,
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
    ReplaceDatabase {
        name: String,
        value: BTreeMap<String, Value>,
    },
}

#[derive(Clone, Debug)]
struct FormField {
    label: &'static str,
    value: String,
    editable: bool,
}

#[derive(Clone, Debug)]
enum FormTarget {
    Project,
    AddApp,
    EditApp { name: String },
    AddDatabase,
    EditDatabase { name: String },
}

#[derive(Clone, Debug)]
struct FormState {
    target: FormTarget,
    fields: Vec<FormField>,
    selected: usize,
    capture: Option<String>,
}

#[derive(Clone, Debug)]
enum DeleteTarget {
    App(String),
    Database(String),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ApplyConfirmation {
    Apply,
    ForceOwnedFiles,
}

pub struct ScreenController {
    open_attempted: bool,
    session_open: bool,
    path: String,
    spec: Option<Value>,
    validation: Vec<Value>,
    dirty: bool,
    status: String,
    selected: usize,
    field_selected: usize,
    form: Option<FormState>,
    delete_confirmation: Option<DeleteTarget>,
    reopen_confirmation: bool,
    apply_confirmation: Option<ApplyConfirmation>,
    preview: Option<Value>,
    apply_result: Option<Value>,
    doctor_report: Option<Value>,
    undo: Vec<ScreenAction>,
    redo: Vec<ScreenAction>,
}

impl Default for ScreenController {
    fn default() -> Self {
        Self {
            open_attempted: false,
            session_open: false,
            path: "stack.yaml".to_owned(),
            spec: None,
            validation: Vec::new(),
            dirty: false,
            status: "Ready · bridge not connected".to_owned(),
            selected: 0,
            field_selected: 0,
            form: None,
            delete_confirmation: None,
            reopen_confirmation: false,
            apply_confirmation: None,
            preview: None,
            apply_result: None,
            doctor_report: None,
            undo: Vec::new(),
            redo: Vec::new(),
        }
    }
}

impl ScreenController {
    pub fn open<B: BridgeApi>(&mut self, bridge: &mut B, path: &str) -> bool {
        self.open_attempted = true;
        self.path = path.to_owned();
        match bridge.open(path) {
            Ok(result) => {
                self.session_open = true;
                self.path = result["path"].as_str().unwrap_or(path).to_owned();
                self.spec = result
                    .get("spec")
                    .filter(|value| value.is_object())
                    .cloned();
                self.validation = json_array(result.get("validation"));
                self.dirty = result["dirty"].as_bool().unwrap_or(false);
                self.status = format!("Bridge connected · {}", self.path);
                self.selected = 0;
                self.field_selected = 0;
                self.form = None;
                self.delete_confirmation = None;
                self.reopen_confirmation = false;
                self.apply_confirmation = None;
                self.preview = None;
                self.apply_result = None;
                self.doctor_report = None;
                self.undo.clear();
                self.redo.clear();
                true
            }
            Err(error) => {
                self.session_open = false;
                self.set_error(error);
                false
            }
        }
    }

    pub fn open_attempted(&self) -> bool {
        self.open_attempted
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn blocks_global_save_shortcut(&self) -> bool {
        self.form
            .as_ref()
            .is_some_and(|form| form.capture.is_some())
            || self.delete_confirmation.is_some()
            || self.reopen_confirmation
            || self.apply_confirmation.is_some()
    }

    pub fn status(&self) -> &str {
        &self.status
    }

    pub fn set_status(&mut self, status: impl Into<String>) {
        self.status = status.into();
    }

    pub fn path(&self) -> &str {
        &self.path
    }

    pub fn project_name(&self) -> Option<&str> {
        self.spec.as_ref()?.get("project")?.as_str()
    }

    pub fn spec(&self) -> Option<&Value> {
        self.spec.as_ref()
    }

    pub fn validation(&self) -> &[Value] {
        &self.validation
    }

    pub fn selected(&self) -> usize {
        self.selected
    }

    pub fn field_selected(&self) -> usize {
        self.field_selected
    }

    pub fn reset_selection(&mut self) {
        self.selected = 0;
        self.field_selected = 0;
    }

    pub fn selected_app_name(&self) -> Option<String> {
        let names = names_at(self.spec.as_ref()?, "apps");
        names.get(self.selected).cloned()
    }

    pub fn selected_database_name(&self) -> Option<String> {
        let names = names_at(self.spec.as_ref()?, "databases");
        names.get(self.selected).cloned()
    }

    pub fn app_names(&self) -> Vec<String> {
        self.spec
            .as_ref()
            .map(|spec| names_at(spec, "apps"))
            .unwrap_or_default()
    }

    pub fn database_names(&self) -> Vec<String> {
        self.spec
            .as_ref()
            .map(|spec| names_at(spec, "databases"))
            .unwrap_or_default()
    }

    pub fn dispatch<B: BridgeApi>(
        &mut self,
        action: ScreenAction,
        bridge: &mut B,
    ) -> Result<(), String> {
        self.apply_action(action, bridge, true)
    }

    pub fn save<B: BridgeApi>(&mut self, bridge: &mut B) -> bool {
        if !self.session_open || self.spec.is_none() {
            self.status = "Open a spec before saving".to_owned();
            return false;
        }
        match bridge.validate() {
            Ok(result) => self.update_validation(&result),
            Err(error) => {
                self.set_error(error);
                return false;
            }
        }
        if !self.validation.is_empty() {
            self.status = format!(
                "Save blocked · {} validation issue(s)",
                self.validation.len()
            );
            return false;
        }
        match bridge.save() {
            Ok(result) => {
                self.dirty = result["dirty"].as_bool().unwrap_or(false);
                self.status = if result["saved"].as_bool().unwrap_or(false) {
                    "Spec saved".to_owned()
                } else {
                    "Spec unchanged".to_owned()
                };
                self.undo.clear();
                self.redo.clear();
                true
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn activate_screen<B: BridgeApi>(&mut self, screen: Screen, bridge: &mut B) {
        match screen {
            Screen::Preview | Screen::Generate => {
                self.refresh_preview(bridge);
            }
            Screen::Doctor => {
                self.refresh_doctor(bridge);
            }
            _ => {}
        }
    }

    pub fn refresh_preview<B: BridgeApi>(&mut self, bridge: &mut B) -> bool {
        match bridge.preview(false) {
            Ok(result) => {
                let unsaved = result["unsaved"].as_bool().unwrap_or(self.dirty);
                self.preview = Some(result);
                self.selected = self
                    .selected
                    .min(self.preview_files().len().saturating_sub(1));
                self.status = if unsaved {
                    "Preview updated · unsaved draft · save before apply".to_owned()
                } else {
                    "Preview updated · no files written".to_owned()
                };
                true
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn refresh_doctor<B: BridgeApi>(&mut self, bridge: &mut B) -> bool {
        match bridge.doctor() {
            Ok(report) => {
                self.doctor_report = Some(report);
                self.status = "Doctor checks updated · read only".to_owned();
                true
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn preview_data(&self) -> Option<&Value> {
        self.preview.as_ref()
    }

    pub fn preview_files(&self) -> &[Value] {
        self.preview
            .as_ref()
            .and_then(|preview| preview.get("files"))
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
    }

    pub fn selected_preview_file(&self) -> Option<&Value> {
        self.preview_files().get(self.selected)
    }

    pub fn apply_result(&self) -> Option<&Value> {
        self.apply_result.as_ref()
    }

    pub fn doctor_report(&self) -> Option<&Value> {
        self.doctor_report.as_ref()
    }

    pub fn apply_confirmation(&self) -> bool {
        self.apply_confirmation.is_some()
    }

    fn prepare_apply<B: BridgeApi>(&mut self, bridge: &mut B) {
        self.apply_result = None;
        if !self.refresh_preview(bridge) {
            return;
        }
        if self.dirty
            || self
                .preview_data()
                .and_then(|preview| preview.get("unsaved"))
                .and_then(Value::as_bool)
                .unwrap_or(false)
        {
            self.status = "Apply blocked · save the current spec draft first".to_owned();
            return;
        }
        let has_untracked = self
            .preview_files()
            .iter()
            .any(|file| file["status"] == "conflict" && file["conflict"] == "untracked");
        if has_untracked {
            self.status = "Apply blocked · untracked files are never overwritten".to_owned();
            return;
        }
        let has_owned_modified = self
            .preview_files()
            .iter()
            .any(|file| file["status"] == "conflict" && file["conflict"] == "owned_modified");
        if has_owned_modified {
            self.apply_confirmation = Some(ApplyConfirmation::ForceOwnedFiles);
            self.status =
                "Owned generated files changed · explicit force confirmation required".to_owned();
        } else {
            self.apply_confirmation = Some(ApplyConfirmation::Apply);
            self.status = "Review the plan and confirm apply".to_owned();
        }
    }

    fn resolve_apply_confirmation<B: BridgeApi>(&mut self, key: KeyEvent, bridge: &mut B) {
        let Some(confirmation) = self.apply_confirmation else {
            return;
        };
        match key.code {
            KeyCode::Char('y') => {
                self.apply_confirmation = None;
                self.execute_apply(bridge, confirmation == ApplyConfirmation::ForceOwnedFiles);
            }
            KeyCode::Esc | KeyCode::Char('n') => {
                self.apply_confirmation = None;
                self.status = "Apply cancelled · no files written".to_owned();
            }
            _ => {}
        }
    }

    fn execute_apply<B: BridgeApi>(&mut self, bridge: &mut B, force: bool) {
        match bridge.apply(force) {
            Ok(result) => {
                let created = result["created"].as_u64().unwrap_or(0);
                let updated = result["updated"].as_u64().unwrap_or(0);
                let unchanged = result["unchanged"].as_u64().unwrap_or(0);
                self.apply_result = Some(result);
                self.status = format!(
                    "Apply complete · {created} created · {updated} updated · {unchanged} unchanged"
                );
                let _ = self.refresh_preview(bridge);
                self.status = format!(
                    "Apply complete · {created} created · {updated} updated · {unchanged} unchanged"
                );
            }
            Err(error) => {
                self.set_error(error);
            }
        }
    }

    pub fn handle_key<B: BridgeApi>(
        &mut self,
        screen: Screen,
        focus: Focus,
        key: KeyEvent,
        bridge: &mut B,
    ) -> bool {
        if key.kind != KeyEventKind::Press {
            return false;
        }
        if self.form.is_some() {
            self.handle_form_key(key, bridge);
            return true;
        }
        if self.delete_confirmation.is_some() {
            self.handle_delete_key(key, bridge);
            return true;
        }
        if self.reopen_confirmation {
            match key.code {
                KeyCode::Char('y') | KeyCode::Enter => {
                    let path = self.path.clone();
                    self.open(bridge, &path);
                }
                _ => {
                    self.reopen_confirmation = false;
                    self.status = "Reopen cancelled · draft retained".to_owned();
                }
            }
            return true;
        }
        if self.apply_confirmation.is_some() {
            self.resolve_apply_confirmation(key, bridge);
            return true;
        }
        let refreshing_screen =
            matches!(screen, Screen::Preview | Screen::Generate | Screen::Doctor)
                && self.session_open
                && self.spec.is_some();
        if key.code == KeyCode::Char('r') && !refreshing_screen {
            if self.dirty {
                self.reopen_confirmation = true;
            } else {
                let path = self.path.clone();
                self.open(bridge, &path);
            }
            return true;
        }
        if !self.session_open || self.spec.is_none() {
            return false;
        }

        if key.modifiers.contains(KeyModifiers::CONTROL) {
            match key.code {
                KeyCode::Char('z') => {
                    self.undo(bridge);
                    return true;
                }
                KeyCode::Char('y') => {
                    self.redo(bridge);
                    return true;
                }
                _ => {}
            }
        }

        match (screen, key.code) {
            (_, KeyCode::Up) => {
                let count = self.item_count(screen);
                if count > 0 {
                    if focus == Focus::Details {
                        self.field_selected = self.field_selected.saturating_sub(1);
                    } else {
                        self.selected = self.selected.saturating_sub(1);
                    }
                }
                true
            }
            (_, KeyCode::Down) => {
                let count = self.item_count(screen);
                if count > 0 {
                    if focus == Focus::Details {
                        self.field_selected =
                            (self.field_selected + 1).min(self.field_count(screen) - 1);
                    } else {
                        self.selected = (self.selected + 1).min(count.saturating_sub(1));
                    }
                }
                true
            }
            (Screen::Project, KeyCode::Enter | KeyCode::Char('e')) => {
                self.begin_project_form();
                true
            }
            (Screen::Apps, KeyCode::Char('a')) => {
                self.begin_add_app();
                true
            }
            (Screen::Apps, KeyCode::Enter | KeyCode::Char('e')) => {
                if let Some(name) = self.selected_app_name() {
                    self.begin_edit_app(name, None);
                }
                true
            }
            (Screen::Apps, KeyCode::Char('d')) => {
                if let Some(name) = self.selected_app_name() {
                    self.delete_confirmation = Some(DeleteTarget::App(name));
                }
                true
            }
            (Screen::Databases, KeyCode::Char('a')) => {
                self.begin_add_database();
                true
            }
            (Screen::Databases, KeyCode::Enter | KeyCode::Char('e')) => {
                if let Some(name) = self.selected_database_name() {
                    self.begin_edit_database(name);
                }
                true
            }
            (Screen::Databases, KeyCode::Char('d')) => {
                if let Some(name) = self.selected_database_name() {
                    self.delete_confirmation = Some(DeleteTarget::Database(name));
                }
                true
            }
            (Screen::Dependencies, KeyCode::Enter | KeyCode::Char('e')) => {
                if let Some(name) = self.selected_app_name() {
                    self.begin_edit_app(name, Some(3));
                }
                true
            }
            (Screen::Preview, KeyCode::Enter | KeyCode::Char('r')) => {
                self.refresh_preview(bridge);
                true
            }
            (Screen::Generate, KeyCode::Enter) => {
                self.prepare_apply(bridge);
                true
            }
            (Screen::Generate, KeyCode::Char('r')) => {
                self.refresh_preview(bridge);
                true
            }
            (Screen::Doctor, KeyCode::Enter | KeyCode::Char('r')) => {
                self.refresh_doctor(bridge);
                true
            }
            _ => false,
        }
    }

    pub fn render(
        &self,
        frame: &mut Frame<'_>,
        area: Rect,
        screen: Screen,
        focus: Focus,
        wide_terminal: bool,
        theme: &UiTheme,
    ) {
        if !self.session_open || self.spec.is_none() {
            let message = if self.session_open {
                "Spec YAML could not be loaded; correct the syntax diagnostics.".to_owned()
            } else if self.open_attempted {
                format!(
                    "{}\nPress r to retry · run trpstack init to create a spec",
                    self.status
                )
            } else {
                "No project loaded".to_owned()
            };
            let mut lines = vec![Line::from(message)];
            lines.extend(diagnostics_lines(self, None, theme));
            frame.render_widget(
                Paragraph::new(lines)
                    .wrap(Wrap { trim: true })
                    .block(screen_block("Bridge", true, theme)),
                area,
            );
            return;
        }

        let panels = match screen {
            Screen::Project => project::panels(self, theme),
            Screen::Apps => apps::panels(self, theme),
            Screen::Databases => databases::panels(self, theme),
            Screen::Dependencies => dependencies::panels(self, theme),
            Screen::Preview => preview::panels(self, theme),
            Screen::Generate => generate::panels(self, theme),
            Screen::Doctor => doctor::panels(self, theme),
        };
        let body = area.inner(Margin {
            horizontal: 0,
            vertical: 1,
        });
        if wide_terminal {
            let panes = Layout::default()
                .direction(Direction::Horizontal)
                .constraints([
                    Constraint::Percentage(36),
                    Constraint::Length(1),
                    Constraint::Min(1),
                ])
                .split(body);
            frame.render_widget(
                Paragraph::new(panels.left)
                    .wrap(Wrap { trim: true })
                    .block(screen_block(
                        &panels.left_title,
                        focus == Focus::List,
                        theme,
                    )),
                panes[0],
            );
            frame.render_widget(
                Paragraph::new(panels.right)
                    .wrap(Wrap { trim: true })
                    .block(screen_block(
                        &panels.right_title,
                        focus == Focus::Details,
                        theme,
                    )),
                panes[2],
            );
        } else {
            let (title, text) = if focus == Focus::List {
                (panels.left_title, panels.left)
            } else {
                (panels.right_title, panels.right)
            };
            frame.render_widget(
                Paragraph::new(text)
                    .wrap(Wrap { trim: true })
                    .block(screen_block(&title, true, theme)),
                body,
            );
        }
    }

    pub fn render_overlay(&self, frame: &mut Frame<'_>, area: Rect, theme: &UiTheme) {
        if let Some(form) = &self.form {
            let dialog = centered(area, 72, 19);
            frame.render_widget(Clear, dialog);
            let title = match &form.target {
                FormTarget::Project => "Edit project",
                FormTarget::AddApp => "Add app",
                FormTarget::EditApp { .. } => "Edit app",
                FormTarget::AddDatabase => "Add database",
                FormTarget::EditDatabase { .. } => "Edit database",
            };
            let lines = form
                .fields
                .iter()
                .enumerate()
                .map(|(index, field)| {
                    let selected = index == form.selected;
                    let marker = if selected { "› " } else { "  " };
                    let shown = if field.editable {
                        if selected {
                            form.capture.as_deref().unwrap_or(&field.value)
                        } else {
                            &field.value
                        }
                    } else {
                        &field.value
                    };
                    Line::from(vec![
                        Span::styled(
                            marker,
                            if selected {
                                theme.focused_title(true)
                            } else {
                                theme.text()
                            },
                        ),
                        Span::styled(format!("{}: ", field.label), theme.title()),
                        Span::raw(shown.to_owned()),
                        if selected && form.capture.is_some() {
                            Span::styled("_", theme.title())
                        } else {
                            Span::raw("")
                        },
                    ])
                })
                .collect::<Vec<_>>();
            let mut content = lines;
            content.push(Line::from(""));
            content.push(Line::from(Span::styled(
                if form.capture.is_some() {
                    "Type a value · Enter accepts · Esc cancels this field"
                } else {
					"↑/↓ or Tab selects · Enter edits · Ctrl+U clears · Ctrl+S applies · Esc cancels"
                },
                theme.muted(),
            )));
            let block = Block::default()
                .borders(Borders::ALL)
                .border_style(theme.border(true))
                .title(Span::styled(
                    format!(" {title} "),
                    theme.focused_title(true),
                ))
                .style(theme.dialog_surface());
            frame.render_widget(
                Paragraph::new(content)
                    .wrap(Wrap { trim: true })
                    .block(block),
                dialog,
            );
        }
        if let Some(target) = &self.delete_confirmation {
            let (kind, name) = match target {
                DeleteTarget::App(name) => ("app", name),
                DeleteTarget::Database(name) => ("database", name),
            };
            let dialog = centered(area, 60, 7);
            frame.render_widget(Clear, dialog);
            let block = Block::default()
                .borders(Borders::ALL)
                .border_style(theme.border(true))
                .title(Span::styled(" Confirm delete ", theme.focused_title(true)))
                .style(theme.dialog_surface());
            frame.render_widget(
                Paragraph::new(vec![
                    Line::from(format!("Delete {kind} '{name}' from the draft?")),
                    Line::from("y Delete · n/Esc Cancel (default)"),
                ])
                .block(block),
                dialog,
            );
        }
        if self.reopen_confirmation {
            let dialog = centered(area, 64, 7);
            frame.render_widget(Clear, dialog);
            let block = Block::default()
                .borders(Borders::ALL)
                .border_style(theme.border(true))
                .title(Span::styled(" Reopen spec ", theme.focused_title(true)))
                .style(theme.dialog_surface());
            frame.render_widget(
                Paragraph::new(vec![
                    Line::from("Discard the in-memory draft and reopen stack.yaml?"),
                    Line::from("n / Esc Cancel (default) · y Reopen"),
                ])
                .block(block),
                dialog,
            );
        }
        if let Some(confirmation) = self.apply_confirmation {
            let (title, message, hint) = match confirmation {
                ApplyConfirmation::Apply => (
                    "Confirm apply",
                    "Write the generated files shown in the current plan?",
                    "y Apply · n/Esc Cancel (default)",
                ),
                ApplyConfirmation::ForceOwnedFiles => (
                    "Confirm force apply",
                    "Overwrite modified generator-owned files? Untracked files remain protected.",
                    "y Force apply · n/Esc Cancel (default)",
                ),
            };
            let dialog = centered(area, 76, 8);
            frame.render_widget(Clear, dialog);
            let block = Block::default()
                .borders(Borders::ALL)
                .border_style(theme.border(true))
                .title(Span::styled(
                    format!(" {title} "),
                    theme.focused_title(true),
                ))
                .style(theme.dialog_surface());
            frame.render_widget(
                Paragraph::new(vec![Line::from(message), Line::from(hint)])
                    .wrap(Wrap { trim: true })
                    .block(block),
                dialog,
            );
        }
    }

    fn item_count(&self, screen: Screen) -> usize {
        match screen {
            Screen::Project => 2,
            Screen::Apps | Screen::Dependencies => self.app_names().len(),
            Screen::Databases => self.database_names().len(),
            _ => 0,
        }
    }

    fn field_count(&self, screen: Screen) -> usize {
        match screen {
            Screen::Project => 2,
            Screen::Apps => 5,
            Screen::Databases => 3,
            Screen::Dependencies => 1,
            Screen::Preview | Screen::Generate => self.preview_files().len(),
            Screen::Doctor => 1,
        }
    }

    fn begin_project_form(&mut self) {
        let project = self
            .spec_value("project")
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let runtime = self
            .spec_value("runtime")
            .as_str()
            .unwrap_or("bun")
            .to_owned();
        self.form = Some(FormState {
            target: FormTarget::Project,
            fields: vec![
                field("Project name", project, true),
                field("Default runtime", runtime, true),
            ],
            selected: self.field_selected.min(1),
            capture: None,
        });
    }

    fn begin_add_app(&mut self) {
        self.form = Some(FormState {
            target: FormTarget::AddApp,
            fields: vec![
                field("Name", "".to_owned(), true),
                field("Kind", "bare".to_owned(), true),
                field("Runtime override (blank = default)", "".to_owned(), true),
                field("Port (blank = none)", "".to_owned(), true),
                field("Dependencies (comma separated)", "".to_owned(), true),
                field(
                    "Packages (name@version, comma separated)",
                    "".to_owned(),
                    true,
                ),
            ],
            selected: 0,
            capture: None,
        });
    }

    fn begin_edit_app(&mut self, name: String, focus_field: Option<usize>) {
        let Some(app) = self.spec_section_entry("apps", &name) else {
            self.status = format!("App '{name}' is unavailable in the current draft");
            return;
        };
        let packages = app
            .get("packages")
            .and_then(Value::as_object)
            .map(|packages| {
                packages
                    .iter()
                    .map(|(name, version)| {
                        format!("{name}@{}", version.as_str().unwrap_or_default())
                    })
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let dependencies = app
            .get("depends_on")
            .and_then(Value::as_array)
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        self.form = Some(FormState {
            target: FormTarget::EditApp { name },
            fields: vec![
                field(
                    "Name (fixed)",
                    self.selected_app_name().unwrap_or_default(),
                    false,
                ),
                field(
                    "Kind",
                    app["kind"].as_str().unwrap_or_default().to_owned(),
                    true,
                ),
                field(
                    "Runtime override (blank = default)",
                    app["runtime"].as_str().unwrap_or_default().to_owned(),
                    true,
                ),
                field(
                    "Port (blank = none)",
                    app["port"]
                        .as_u64()
                        .map(|port| port.to_string())
                        .unwrap_or_default(),
                    true,
                ),
                field("Dependencies (comma separated)", dependencies, true),
                field("Packages (name@version, comma separated)", packages, true),
            ],
            selected: focus_field
                .map(|index| index + 1)
                .unwrap_or(self.field_selected.min(4) + 1)
                .min(5),
            capture: None,
        });
    }

    fn begin_add_database(&mut self) {
        self.form = Some(FormState {
            target: FormTarget::AddDatabase,
            fields: vec![
                field("Name", "".to_owned(), true),
                field("Engine", "postgres".to_owned(), true),
                field("Version (blank = default)", "".to_owned(), true),
                field("Volume (true/false, blank = default)", "".to_owned(), true),
            ],
            selected: 0,
            capture: None,
        });
    }

    fn begin_edit_database(&mut self, name: String) {
        let Some(database) = self.spec_section_entry("databases", &name) else {
            self.status = format!("Database '{name}' is unavailable in the current draft");
            return;
        };
        self.form = Some(FormState {
            target: FormTarget::EditDatabase { name: name.clone() },
            fields: vec![
                field("Name (fixed)", name, false),
                field(
                    "Engine",
                    database["engine"].as_str().unwrap_or_default().to_owned(),
                    true,
                ),
                field(
                    "Version (blank = default)",
                    database["version"].as_str().unwrap_or_default().to_owned(),
                    true,
                ),
                field(
                    "Volume (true/false, blank = default)",
                    database["volume"]
                        .as_bool()
                        .map(|value| value.to_string())
                        .unwrap_or_default(),
                    true,
                ),
            ],
            selected: (self.field_selected.min(2) + 1).min(3),
            capture: None,
        });
    }

    fn handle_form_key<B: BridgeApi>(&mut self, key: KeyEvent, bridge: &mut B) {
        if self.form.as_ref().is_none_or(|form| form.capture.is_none())
            && key.code == KeyCode::Char('s')
            && key.modifiers.contains(KeyModifiers::CONTROL)
        {
            self.submit_form(bridge);
            return;
        }
        let Some(form) = self.form.as_mut() else {
            return;
        };
        if let Some(input) = form.capture.as_mut() {
            match key.code {
                KeyCode::Esc => form.capture = None,
                KeyCode::Enter => {
                    form.fields[form.selected].value = std::mem::take(input);
                    form.capture = None;
                }
                KeyCode::Backspace => {
                    input.pop();
                }
                KeyCode::Char('u') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                    input.clear()
                }
                KeyCode::Char(character)
                    if !key
                        .modifiers
                        .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                {
                    input.push(character)
                }
                _ => {}
            }
            return;
        }
        match key.code {
            KeyCode::Esc => self.form = None,
            KeyCode::Up => form.selected = form.selected.saturating_sub(1),
            KeyCode::Down | KeyCode::Tab => {
                form.selected = (form.selected + 1).min(form.fields.len() - 1)
            }
            KeyCode::BackTab => form.selected = form.selected.saturating_sub(1),
            KeyCode::Enter if form.fields[form.selected].editable => {
                form.capture = Some(form.fields[form.selected].value.clone());
            }
            _ => {}
        }
    }

    fn submit_form<B: BridgeApi>(&mut self, bridge: &mut B) {
        let Some(form) = self.form.clone() else {
            return;
        };
        let result = self.form_actions(&form);
        let actions = match result {
            Ok(actions) => actions,
            Err(message) => {
                self.status = message;
                return;
            }
        };
        if actions.is_empty() {
            self.status = "No changes".to_owned();
            self.form = None;
            return;
        }
        for action in actions {
            if let Err(message) = self.dispatch(action, bridge) {
                self.status = message;
                return;
            }
        }
        self.form = None;
    }

    fn form_actions(&self, form: &FormState) -> Result<Vec<ScreenAction>, String> {
        let value = |index: usize| {
            form.fields
                .get(index)
                .map(|field| field.value.trim())
                .unwrap_or("")
        };
        match &form.target {
            FormTarget::Project => {
                let mut actions = Vec::new();
                let current_project = self
                    .spec_value("project")
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                let current_runtime = self
                    .spec_value("runtime")
                    .as_str()
                    .unwrap_or("bun")
                    .to_owned();
                if value(0).is_empty() {
                    return Err("Project name cannot be empty".to_owned());
                }
                if value(0) != current_project {
                    actions.push(ScreenAction::SetProject(value(0).to_owned()));
                }
                if value(1).is_empty() {
                    return Err("Default runtime cannot be empty".to_owned());
                }
                if value(1) != current_runtime {
                    actions.push(ScreenAction::SetRuntime(value(1).to_owned()));
                }
                Ok(actions)
            }
            FormTarget::AddApp => {
                let name = value(0);
                if name.is_empty() {
                    return Err("App name cannot be empty".to_owned());
                }
                let mut app =
                    BTreeMap::from([("kind".to_owned(), Value::String(value(1).to_owned()))]);
                if !value(2).is_empty() {
                    app.insert("runtime".to_owned(), Value::String(value(2).to_owned()));
                }
                if !value(3).is_empty() {
                    app.insert("port".to_owned(), Value::from(parse_port(value(3))?));
                }
                let dependencies = parse_csv(value(4));
                if !dependencies.is_empty() {
                    app.insert(
                        "depends_on".to_owned(),
                        Value::Array(dependencies.into_iter().map(Value::String).collect()),
                    );
                }
                let packages = parse_packages(value(5))?;
                if !packages.is_empty() {
                    app.insert(
                        "packages".to_owned(),
                        Value::Object(packages.into_iter().collect()),
                    );
                }
                Ok(vec![ScreenAction::AddApp {
                    name: name.to_owned(),
                    value: app,
                }])
            }
            FormTarget::EditApp { name } => {
                let current = self
                    .spec_section_entry("apps", name)
                    .ok_or_else(|| "Selected app is no longer in the draft".to_owned())?;
                let mut actions = Vec::new();
                if value(1) != current["kind"].as_str().unwrap_or_default() {
                    actions.push(ScreenAction::SetAppKind {
                        name: name.clone(),
                        value: value(1).to_owned(),
                    });
                }
                let runtime = optional_text(value(2));
                if runtime != current["runtime"].as_str().map(str::to_owned) {
                    actions.push(ScreenAction::SetAppRuntime {
                        name: name.clone(),
                        value: runtime,
                    });
                }
                let port = if value(3).is_empty() {
                    None
                } else {
                    Some(parse_port(value(3))?)
                };
                if port.map(u64::from) != current["port"].as_u64() {
                    actions.push(ScreenAction::SetAppPort {
                        name: name.clone(),
                        value: port,
                    });
                }
                let dependencies = parse_csv(value(4));
                let old_dependencies = current["depends_on"]
                    .as_array()
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                if dependencies != old_dependencies {
                    actions.push(ScreenAction::SetAppDependencies {
                        name: name.clone(),
                        value: dependencies,
                    });
                }
                let packages = parse_packages(value(5))?;
                let old_packages = current["packages"].as_object().cloned().unwrap_or_default();
                let new_packages: Map<String, Value> = packages.into_iter().collect();
                let package_names = old_packages
                    .keys()
                    .chain(new_packages.keys())
                    .cloned()
                    .collect::<std::collections::BTreeSet<_>>();
                for package in package_names {
                    let old = old_packages.get(&package).and_then(Value::as_str);
                    let new = new_packages.get(&package).and_then(Value::as_str);
                    if old != new {
                        actions.push(ScreenAction::SetAppPackage {
                            name: name.clone(),
                            package,
                            version: new.map(str::to_owned),
                        });
                    }
                }
                Ok(actions)
            }
            FormTarget::AddDatabase => {
                let name = value(0);
                if name.is_empty() {
                    return Err("Database name cannot be empty".to_owned());
                }
                let mut database =
                    BTreeMap::from([("engine".to_owned(), Value::String(value(1).to_owned()))]);
                if !value(2).is_empty() {
                    database.insert("version".to_owned(), Value::String(value(2).to_owned()));
                }
                if !value(3).is_empty() {
                    database.insert("volume".to_owned(), Value::Bool(parse_bool(value(3))?));
                }
                Ok(vec![ScreenAction::AddDatabase {
                    name: name.to_owned(),
                    value: database,
                }])
            }
            FormTarget::EditDatabase { name } => {
                let current = self
                    .spec_section_entry("databases", name)
                    .ok_or_else(|| "Selected database is no longer in the draft".to_owned())?;
                let mut database = current
                    .as_object()
                    .cloned()
                    .ok_or_else(|| "Database settings are not a mapping".to_owned())?;
                if value(1).is_empty() {
                    return Err("Database engine cannot be empty".to_owned());
                }
                database.insert("engine".to_owned(), Value::String(value(1).to_owned()));
                if value(2).is_empty() {
                    database.remove("version");
                } else {
                    database.insert("version".to_owned(), Value::String(value(2).to_owned()));
                }
                if value(3).is_empty() {
                    database.remove("volume");
                } else {
                    database.insert("volume".to_owned(), Value::Bool(parse_bool(value(3))?));
                }
                let value = database.into_iter().collect();
                Ok(vec![ScreenAction::ReplaceDatabase {
                    name: name.clone(),
                    value,
                }])
            }
        }
    }

    fn handle_delete_key<B: BridgeApi>(&mut self, key: KeyEvent, bridge: &mut B) {
        let Some(target) = self.delete_confirmation.take() else {
            return;
        };
        match key.code {
            KeyCode::Char('y') | KeyCode::Enter => {
                let action = match target {
                    DeleteTarget::App(name) => ScreenAction::DeleteApp { name },
                    DeleteTarget::Database(name) => ScreenAction::DeleteDatabase { name },
                };
                if let Err(message) = self.dispatch(action, bridge) {
                    self.status = message;
                }
            }
            _ => self.status = "Delete cancelled".to_owned(),
        }
    }

    fn undo<B: BridgeApi>(&mut self, bridge: &mut B) {
        let Some(action) = self.undo.pop() else {
            self.status = "Nothing to undo".to_owned();
            return;
        };
        let redo_action = self.inverse_action(&action);
        match self.apply_action(action.clone(), bridge, false) {
            Ok(()) => {
                if let Some(redo_action) = redo_action {
                    self.redo.push(redo_action);
                }
                self.status = "Draft edit undone".to_owned();
            }
            Err(error) => {
                self.undo.push(action);
                self.status = error;
            }
        }
    }

    fn redo<B: BridgeApi>(&mut self, bridge: &mut B) {
        let Some(action) = self.redo.pop() else {
            self.status = "Nothing to redo".to_owned();
            return;
        };
        let inverse = self.inverse_action(&action);
        match self.apply_action(action.clone(), bridge, false) {
            Ok(()) => {
                if let Some(inverse) = inverse {
                    self.undo.push(inverse);
                }
                self.status = "Draft edit restored".to_owned();
            }
            Err(error) => {
                self.redo.push(action);
                self.status = error;
            }
        }
    }

    fn apply_action<B: BridgeApi>(
        &mut self,
        action: ScreenAction,
        bridge: &mut B,
        record: bool,
    ) -> Result<(), String> {
        let inverse = if record {
            self.inverse_action(&action)
        } else {
            None
        };
        if let ScreenAction::ReplaceDatabase { name, value } = &action {
            let old = self
                .spec_section_entry("databases", name)
                .cloned()
                .ok_or_else(|| format!("Database '{name}' is missing"))?;
            self.bridge_edit(bridge.edit(EditOperation::DeleteDatabase { name: name.clone() }))?;
            match bridge.edit(EditOperation::AddDatabase {
                name: name.clone(),
                value: value.clone(),
            }) {
                Ok(result) => self.update_response(&result),
                Err(error) => {
                    let message = self.format_error(error);
                    match bridge.edit(EditOperation::AddDatabase {
                        name: name.clone(),
                        value: value_map(&old).unwrap_or_default(),
                    }) {
                        Ok(restore) => self.update_response(&restore),
                        Err(restore_error) => {
                            self.status = format!(
                                "Database edit failed: {message}; rollback failed: {restore_error}"
                            )
                        }
                    }
                    return Err(message);
                }
            }
        } else {
            let operation = bridge_operation(&action);
            let result = bridge
                .edit(operation)
                .map_err(|error| self.format_error(error))?;
            self.update_response(&result);
        }
        self.apply_local(&action);
        self.preview = None;
        self.apply_result = None;
        match &action {
            ScreenAction::AddApp { name, .. } => {
                self.selected = self
                    .app_names()
                    .iter()
                    .position(|entry| entry == name)
                    .unwrap_or(0);
            }
            ScreenAction::DeleteApp { .. } => {
                self.selected = self.selected.min(self.app_names().len().saturating_sub(1));
            }
            ScreenAction::AddDatabase { name, .. } => {
                self.selected = self
                    .database_names()
                    .iter()
                    .position(|entry| entry == name)
                    .unwrap_or(0);
            }
            ScreenAction::DeleteDatabase { .. } => {
                self.selected = self
                    .selected
                    .min(self.database_names().len().saturating_sub(1));
            }
            _ => {}
        }
        if record {
            if let Some(inverse) = inverse {
                self.undo.push(inverse);
                self.redo.clear();
            }
        }
        self.status = "Draft updated · not saved".to_owned();
        Ok(())
    }

    fn bridge_edit(&mut self, result: Result<Value, BridgeClientError>) -> Result<(), String> {
        match result {
            Ok(value) => {
                self.update_response(&value);
                Ok(())
            }
            Err(error) => Err(self.format_error(error)),
        }
    }

    fn inverse_action(&self, action: &ScreenAction) -> Option<ScreenAction> {
        match action {
            ScreenAction::SetProject(value) => {
                let previous = self.spec_value("project").as_str()?.to_owned();
                (value != &previous).then_some(ScreenAction::SetProject(previous))
            }
            ScreenAction::SetRuntime(value) => {
                let previous = self
                    .spec_value("runtime")
                    .as_str()
                    .unwrap_or("bun")
                    .to_owned();
                (value != &previous).then_some(ScreenAction::SetRuntime(previous))
            }
            ScreenAction::SetAppKind { name, value } => {
                let previous = self.spec_section_entry("apps", name)?["kind"]
                    .as_str()?
                    .to_owned();
                (value != &previous).then_some(ScreenAction::SetAppKind {
                    name: name.clone(),
                    value: previous,
                })
            }
            ScreenAction::SetAppRuntime { name, value } => {
                let previous = self.spec_section_entry("apps", name)?["runtime"]
                    .as_str()
                    .map(str::to_owned);
                (value != &previous).then_some(ScreenAction::SetAppRuntime {
                    name: name.clone(),
                    value: previous,
                })
            }
            ScreenAction::SetAppPort { name, value } => {
                let previous = self.spec_section_entry("apps", name)?["port"]
                    .as_u64()
                    .and_then(|port| u16::try_from(port).ok());
                (value != &previous).then_some(ScreenAction::SetAppPort {
                    name: name.clone(),
                    value: previous,
                })
            }
            ScreenAction::SetAppPackage {
                name,
                package,
                version,
            } => {
                let previous = self.spec_section_entry("apps", name)?["packages"][package]
                    .as_str()
                    .map(str::to_owned);
                (version != &previous).then_some(ScreenAction::SetAppPackage {
                    name: name.clone(),
                    package: package.clone(),
                    version: previous,
                })
            }
            ScreenAction::SetAppDependencies { name, value } => {
                let old = self.spec_section_entry("apps", name)?["depends_on"]
                    .as_array()
                    .map(|values| {
                        values
                            .iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
                (value != &old).then_some(ScreenAction::SetAppDependencies {
                    name: name.clone(),
                    value: old,
                })
            }
            ScreenAction::AddApp { name, .. } => {
                Some(ScreenAction::DeleteApp { name: name.clone() })
            }
            ScreenAction::DeleteApp { name } => Some(ScreenAction::AddApp {
                name: name.clone(),
                value: value_map(self.spec_section_entry("apps", name)?)?,
            }),
            ScreenAction::AddDatabase { name, .. } => {
                Some(ScreenAction::DeleteDatabase { name: name.clone() })
            }
            ScreenAction::DeleteDatabase { name } => Some(ScreenAction::AddDatabase {
                name: name.clone(),
                value: value_map(self.spec_section_entry("databases", name)?)?,
            }),
            ScreenAction::ReplaceDatabase { name, .. } => Some(ScreenAction::ReplaceDatabase {
                name: name.clone(),
                value: value_map(self.spec_section_entry("databases", name)?)?,
            }),
        }
    }

    fn apply_local(&mut self, action: &ScreenAction) {
        let Some(spec) = self.spec.as_mut().and_then(Value::as_object_mut) else {
            return;
        };
        match action {
            ScreenAction::SetProject(value) => {
                spec.insert("project".to_owned(), Value::String(value.clone()));
            }
            ScreenAction::SetRuntime(value) => {
                spec.insert("runtime".to_owned(), Value::String(value.clone()));
            }
            ScreenAction::SetAppKind { name, value } => {
                set_entry_field(
                    spec,
                    "apps",
                    name,
                    "kind",
                    Some(Value::String(value.clone())),
                );
            }
            ScreenAction::SetAppRuntime { name, value } => {
                set_entry_field(
                    spec,
                    "apps",
                    name,
                    "runtime",
                    value.as_ref().map(|v| Value::String(v.clone())),
                );
            }
            ScreenAction::SetAppPort { name, value } => {
                set_entry_field(
                    spec,
                    "apps",
                    name,
                    "port",
                    value.map(|v| Value::from(v as u64)),
                );
            }
            ScreenAction::SetAppPackage {
                name,
                package,
                version,
            } => {
                if let Some(app) = entry_object_mut(spec, "apps", name) {
                    let packages = app
                        .entry("packages".to_owned())
                        .or_insert_with(|| Value::Object(Map::new()));
                    if let Some(packages) = packages.as_object_mut() {
                        match version {
                            Some(value) => {
                                packages.insert(package.clone(), Value::String(value.clone()));
                            }
                            None => {
                                packages.remove(package);
                            }
                        }
                        if packages.is_empty() {
                            app.remove("packages");
                        }
                    }
                }
            }
            ScreenAction::SetAppDependencies { name, value } => {
                set_entry_field(
                    spec,
                    "apps",
                    name,
                    "depends_on",
                    Some(Value::Array(
                        value.iter().cloned().map(Value::String).collect(),
                    )),
                );
            }
            ScreenAction::AddApp { name, value } => {
                insert_entry(
                    spec,
                    "apps",
                    name,
                    Value::Object(value.clone().into_iter().collect()),
                );
            }
            ScreenAction::DeleteApp { name } => {
                delete_entry(spec, "apps", name);
            }
            ScreenAction::AddDatabase { name, value } => {
                insert_entry(
                    spec,
                    "databases",
                    name,
                    Value::Object(value.clone().into_iter().collect()),
                );
            }
            ScreenAction::DeleteDatabase { name } => {
                delete_entry(spec, "databases", name);
            }
            ScreenAction::ReplaceDatabase { name, value } => {
                insert_entry(
                    spec,
                    "databases",
                    name,
                    Value::Object(value.clone().into_iter().collect()),
                );
            }
        }
    }

    fn update_response(&mut self, result: &Value) {
        self.dirty = result.get("dirty").and_then(Value::as_bool).unwrap_or(true);
        self.validation = json_array(result.get("validation"));
    }

    fn update_validation(&mut self, result: &Value) {
        self.validation = json_array(result.get("validation"));
        self.dirty = result
            .get("dirty")
            .and_then(Value::as_bool)
            .unwrap_or(self.dirty);
    }

    fn set_error(&mut self, error: BridgeClientError) {
        self.status = self.format_error(error);
    }

    fn format_error(&mut self, error: BridgeClientError) -> String {
        if let BridgeClientError::Bridge(failure) = &error {
            if let Some(details) = &failure.details {
                if let Some(validation) = details.get("validation").and_then(Value::as_array) {
                    self.validation = validation.clone();
                }
            }
            if failure.code == "SPEC_CHANGED" {
                return format!(
                    "External change · {} · reopen before saving",
                    failure.message
                );
            }
            return format!("{} · {}", failure.code, failure.message);
        }
        error.to_string()
    }

    fn spec_value(&self, key: &str) -> Value {
        self.spec
            .as_ref()
            .and_then(|spec| spec.get(key))
            .cloned()
            .unwrap_or(Value::Null)
    }

    fn spec_section_entry(&self, section: &str, name: &str) -> Option<&Value> {
        self.spec.as_ref()?.get(section)?.get(name)
    }
}

pub struct Panels {
    pub left_title: String,
    pub left: Text<'static>,
    pub right_title: String,
    pub right: Text<'static>,
}

pub fn render(
    frame: &mut Frame<'_>,
    area: Rect,
    screen: Screen,
    focus: Focus,
    wide_terminal: bool,
    controller: &ScreenController,
    theme: &UiTheme,
) {
    controller.render(frame, area, screen, focus, wide_terminal, theme);
}

pub fn render_overlay(
    frame: &mut Frame<'_>,
    area: Rect,
    controller: &ScreenController,
    theme: &UiTheme,
) {
    controller.render_overlay(frame, area, theme);
}

pub fn screen_block(title: &str, focused: bool, theme: &UiTheme) -> Block<'static> {
    Block::default()
        .borders(Borders::ALL)
        .border_style(theme.border(focused))
        .title(Span::styled(
            format!(" {title} "),
            theme.focused_title(focused),
        ))
        .style(theme.panel(focused))
}

pub fn diagnostics_lines(
    controller: &ScreenController,
    path_prefix: Option<&str>,
    theme: &UiTheme,
) -> Vec<Line<'static>> {
    let mut lines = Vec::new();
    for issue in controller.validation() {
        let path = issue.get("path").and_then(Value::as_str).unwrap_or("");
        if path_prefix.is_some_and(|prefix| !path.starts_with(prefix)) {
            continue;
        }
        let message = issue
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Validation issue");
        let code = issue
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or("INVALID_SPEC");
        let hint = issue.get("hint").and_then(Value::as_str).unwrap_or("");
        lines.push(Line::from(Span::styled(
            format!("! [{code}] {path}: {message}"),
            theme.tone(crate::ui::Tone::Error),
        )));
        if !hint.is_empty() {
            lines.push(Line::from(Span::styled(format!("  {hint}"), theme.muted())));
        }
    }
    lines
}

fn field(label: &'static str, value: String, editable: bool) -> FormField {
    FormField {
        label,
        value,
        editable,
    }
}

fn parse_port(value: &str) -> Result<u16, String> {
    value
        .parse::<u16>()
        .map_err(|_| "Port must be a number from 0 to 65535".to_owned())
}

fn parse_bool(value: &str) -> Result<bool, String> {
    match value.to_ascii_lowercase().as_str() {
        "true" => Ok(true),
        "false" => Ok(false),
        _ => Err("Volume must be true or false".to_owned()),
    }
}

fn parse_csv(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(str::to_owned)
        .collect()
}

fn parse_packages(value: &str) -> Result<BTreeMap<String, Value>, String> {
    let mut packages = BTreeMap::new();
    for item in parse_csv(value) {
        let Some(split) = item.rfind('@') else {
            return Err(format!("Package '{item}' must use name@exact-version"));
        };
        let (name, version) = item.split_at(split);
        let version = version.trim_start_matches('@');
        if name.is_empty() || version.is_empty() {
            return Err(format!("Package '{item}' must use name@exact-version"));
        }
        packages.insert(name.to_owned(), Value::String(version.to_owned()));
    }
    Ok(packages)
}

fn optional_text(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_owned())
}

fn bridge_operation(action: &ScreenAction) -> EditOperation {
    match action {
        ScreenAction::SetProject(value) => EditOperation::SetProject {
            value: value.clone(),
        },
        ScreenAction::SetRuntime(value) => EditOperation::SetRuntime {
            value: value.clone(),
        },
        ScreenAction::SetAppKind { name, value } => EditOperation::SetAppKind {
            name: name.clone(),
            value: value.clone(),
        },
        ScreenAction::SetAppRuntime { name, value } => EditOperation::SetAppRuntime {
            name: name.clone(),
            value: value.clone(),
        },
        ScreenAction::SetAppPort { name, value } => EditOperation::SetAppPort {
            name: name.clone(),
            value: *value,
        },
        ScreenAction::SetAppPackage {
            name,
            package,
            version,
        } => EditOperation::SetAppPackage {
            name: name.clone(),
            package: package.clone(),
            version: version.clone(),
        },
        ScreenAction::SetAppDependencies { name, value } => EditOperation::SetAppDependencies {
            name: name.clone(),
            value: value.clone(),
        },
        ScreenAction::AddApp { name, value } => EditOperation::AddApp {
            name: name.clone(),
            value: value.clone(),
        },
        ScreenAction::DeleteApp { name } => EditOperation::DeleteApp { name: name.clone() },
        ScreenAction::AddDatabase { name, value } => EditOperation::AddDatabase {
            name: name.clone(),
            value: value.clone(),
        },
        ScreenAction::DeleteDatabase { name } => {
            EditOperation::DeleteDatabase { name: name.clone() }
        }
        ScreenAction::ReplaceDatabase { .. } => {
            unreachable!("database replacements use delete/add transaction")
        }
    }
}

fn json_array(value: Option<&Value>) -> Vec<Value> {
    value.and_then(Value::as_array).cloned().unwrap_or_default()
}

fn names_at(spec: &Value, section: &str) -> Vec<String> {
    let mut names = spec
        .get(section)
        .and_then(Value::as_object)
        .map(|entries| entries.keys().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    names.sort();
    names
}

fn value_map(value: &Value) -> Option<BTreeMap<String, Value>> {
    Some(
        value
            .as_object()?
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect(),
    )
}

fn entry_object_mut<'a>(
    spec: &'a mut Map<String, Value>,
    section: &str,
    name: &str,
) -> Option<&'a mut Map<String, Value>> {
    spec.get_mut(section)?
        .as_object_mut()?
        .get_mut(name)?
        .as_object_mut()
}

fn set_entry_field(
    spec: &mut Map<String, Value>,
    section: &str,
    name: &str,
    field: &str,
    value: Option<Value>,
) {
    if let Some(entry) = entry_object_mut(spec, section, name) {
        match value {
            Some(value) => {
                entry.insert(field.to_owned(), value);
            }
            None => {
                entry.remove(field);
            }
        }
    }
}

fn insert_entry(spec: &mut Map<String, Value>, section: &str, name: &str, value: Value) {
    let entries = spec
        .entry(section.to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if let Some(entries) = entries.as_object_mut() {
        entries.insert(name.to_owned(), value);
    }
}

fn delete_entry(spec: &mut Map<String, Value>, section: &str, name: &str) {
    let mut remove_section = false;
    if let Some(entries) = spec.get_mut(section).and_then(Value::as_object_mut) {
        entries.remove(name);
        remove_section = entries.is_empty();
    }
    if remove_section {
        spec.remove(section);
    }
}

fn centered(area: Rect, max_width: u16, max_height: u16) -> Rect {
    let width = area.width.min(max_width).max(1);
    let height = area.height.min(max_height).max(1);
    Rect::new(
        area.x + area.width.saturating_sub(width) / 2,
        area.y + area.height.saturating_sub(height) / 2,
        width,
        height,
    )
}

#[cfg(test)]
mod tests;
