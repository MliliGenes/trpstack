use super::theme::{Theme, Tone};
use crate::screens::{self, BridgeApi, ScreenController};
use crate::state::{Action, EditorState, Focus, QuitChoice, QuitState, Transition};
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use ratatui::layout::{Constraint, Direction, Layout, Margin, Rect};
use ratatui::style::Style;
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Borders, Clear, Paragraph, Tabs, Wrap};
use ratatui::Frame;

const MIN_COLUMNS: u16 = 80;
const MIN_ROWS: u16 = 24;
const WIDE_COLUMNS: u16 = 96;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Screen {
    #[default]
    Project,
    Apps,
    Databases,
    Dependencies,
    Preview,
    Generate,
    Doctor,
}

impl Screen {
    pub const ALL: [Self; 7] = [
        Self::Project,
        Self::Apps,
        Self::Databases,
        Self::Dependencies,
        Self::Preview,
        Self::Generate,
        Self::Doctor,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Project => "Project",
            Self::Apps => "Apps",
            Self::Databases => "Databases",
            Self::Dependencies => "Dependencies",
            Self::Preview => "Preview",
            Self::Generate => "Generate",
            Self::Doctor => "Doctor",
        }
    }

    pub const fn summary(self) -> &'static str {
        match self {
            Self::Project => "Project name and default runtime",
            Self::Apps => "App kind, runtime, port, exact packages, dependencies",
            Self::Databases => "Postgres and Redis configuration",
            Self::Dependencies => "Dependencies and cycle diagnostics",
            Self::Preview => "Planned files and bounded diffs",
            Self::Generate => "Apply plan with explicit conflict confirmation",
            Self::Doctor => "Host tooling and port checks",
        }
    }

    fn index(self) -> usize {
        Self::ALL
            .iter()
            .position(|screen| *screen == self)
            .unwrap_or(0)
    }

    fn at(index: usize) -> Self {
        Self::ALL[index % Self::ALL.len()]
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Overlay {
    Help,
    ConfirmQuit { discard_selected: bool },
}

pub struct UiState {
    screen: Screen,
    editor: EditorState<String>,
    controller: ScreenController,
    overlay: Option<Overlay>,
    status: String,
}

impl Default for UiState {
    fn default() -> Self {
        Self {
            screen: Screen::Project,
            editor: EditorState::new(String::new()),
            controller: ScreenController::default(),
            overlay: None,
            status: "Ready · bridge not connected".to_owned(),
        }
    }
}

impl UiState {
    pub fn screen(&self) -> Screen {
        self.screen
    }

    pub fn focus(&self) -> Focus {
        self.editor.focus()
    }

    pub fn is_dirty(&self) -> bool {
        self.editor.is_dirty() || self.controller.is_dirty()
    }

    pub fn open<B: BridgeApi>(&mut self, bridge: &mut B, path: &str) -> bool {
        let opened = self.controller.open(bridge, path);
        self.editor = EditorState::new(String::new());
        opened
    }

    /// Dispatch a typed editor action from a screen and keep shell overlays in sync.
    pub fn dispatch(&mut self, action: Action<String>) -> Transition {
        if matches!(&action, Action::RequestQuit)
            && self.controller.is_dirty()
            && !self.editor.is_dirty()
        {
            self.editor
                .reduce(Action::EditDraft("bridge-draft".to_owned()));
        }
        let quit_cancelled = matches!(&action, Action::ResolveQuit(QuitChoice::Cancel));
        let transition = self.editor.reduce(action);
        match transition {
            Transition::ConfirmDiscard => {
                self.overlay = Some(Overlay::ConfirmQuit {
                    discard_selected: false,
                });
            }
            Transition::Quit => self.overlay = None,
            Transition::Changed if quit_cancelled => self.overlay = None,
            _ => {}
        }
        transition
    }

    pub fn handle_key_with_bridge<B: BridgeApi>(&mut self, key: KeyEvent, bridge: &mut B) -> bool {
        if self.overlay.is_some() {
            return self.handle_key(key);
        }
        if is_shift_save_key(&key) && !self.controller.blocks_global_save_shortcut() {
            if self.controller.save(bridge) {
                self.editor.reduce(Action::SaveSucceeded);
            }
            return false;
        }
        if self
            .controller
            .handle_key(self.screen, self.editor.focus(), key, bridge)
        {
            if !self.controller.is_dirty()
                && self.editor.is_dirty()
                && self.controller.status().starts_with("Bridge connected")
            {
                self.editor = EditorState::new(String::new());
            }
            return self.editor.quit_state() == QuitState::QuitRequested;
        }
        if key.kind == crossterm::event::KeyEventKind::Press
            && key.code == KeyCode::Char('s')
            && key.modifiers.contains(KeyModifiers::CONTROL)
        {
            if self.controller.save(bridge) {
                self.editor.reduce(Action::SaveSucceeded);
            }
            return false;
        }
        let previous_screen = self.screen;
        let quit = self.handle_key(key);
        if self.controller.open_attempted() {
            self.controller.set_status(self.status.clone());
        }
        if self.screen != previous_screen {
            self.controller.activate_screen(self.screen, bridge);
        }
        quit
    }

    pub fn handle_key(&mut self, key: KeyEvent) -> bool {
        if let Some(overlay) = self.overlay {
            return self.handle_overlay_key(key, overlay);
        }
        if self.editor.quit_state() == QuitState::QuitRequested {
            return true;
        }
        if key.kind != crossterm::event::KeyEventKind::Press {
            return false;
        }

        match (key.code, key.modifiers) {
            (KeyCode::Char('?'), _) => self.overlay = Some(Overlay::Help),
            (KeyCode::Tab, modifiers) if modifiers.contains(KeyModifiers::SHIFT) => {
                self.dispatch(Action::FocusPrevious);
            }
            (KeyCode::BackTab, _) => {
                self.dispatch(Action::FocusPrevious);
            }
            (KeyCode::Tab, _) => {
                self.dispatch(Action::FocusNext);
            }
            (KeyCode::Left, _) => self.move_screen(-1),
            (KeyCode::Right, _) => self.move_screen(1),
            (KeyCode::Char('s'), modifiers) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.status = "Save is available from the editor screens".to_owned();
            }
            (KeyCode::Char('S'), modifiers)
                if !modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
            {
                self.status = "Save is available from the editor screens".to_owned();
            }
            (KeyCode::Char('s'), modifiers)
                if modifiers.contains(KeyModifiers::SHIFT)
                    && !modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
            {
                self.status = "Save is available from the editor screens".to_owned();
            }
            (KeyCode::Char('p'), modifiers) if modifiers.is_empty() => {
                self.screen = Screen::Preview;
                self.controller.reset_selection();
                self.status = "Preview selected · draft changes are allowed".to_owned();
            }
            (KeyCode::Char('g'), modifiers) if modifiers.is_empty() => {
                self.screen = Screen::Generate;
                self.controller.reset_selection();
                self.status = if !self.is_dirty() {
                    "Generate selected · saved spec only; Enter reviews apply".to_owned()
                } else {
                    "Save the draft before generating".to_owned()
                };
            }
            (KeyCode::Char('q'), modifiers) if modifiers.is_empty() => {
                self.dispatch(Action::RequestQuit);
            }
            (KeyCode::Esc, _) => self.status = "No edit to cancel".to_owned(),
            _ => {}
        }
        self.editor.quit_state() == QuitState::QuitRequested
    }

    fn handle_overlay_key(&mut self, key: KeyEvent, overlay: Overlay) -> bool {
        if key.kind != crossterm::event::KeyEventKind::Press {
            return false;
        }
        match overlay {
            Overlay::Help => match key.code {
                KeyCode::Esc | KeyCode::Char('?') | KeyCode::Enter => {
                    self.overlay = None;
                }
                _ => {}
            },
            Overlay::ConfirmQuit { discard_selected } => match key.code {
                KeyCode::Esc => {
                    self.dispatch(Action::ResolveQuit(QuitChoice::Cancel));
                    self.status = "Quit cancelled · draft retained".to_owned();
                }
                KeyCode::Left | KeyCode::Right | KeyCode::Tab => {
                    self.overlay = Some(Overlay::ConfirmQuit {
                        discard_selected: !discard_selected,
                    });
                }
                KeyCode::Char('d') => {
                    self.dispatch(Action::ResolveQuit(QuitChoice::Discard));
                }
                KeyCode::Char('c') => {
                    self.dispatch(Action::ResolveQuit(QuitChoice::Cancel));
                    self.status = "Quit cancelled · draft retained".to_owned();
                }
                KeyCode::Enter if discard_selected => {
                    self.dispatch(Action::ResolveQuit(QuitChoice::Discard));
                }
                KeyCode::Enter => {
                    self.dispatch(Action::ResolveQuit(QuitChoice::Cancel));
                    self.status = "Quit cancelled · draft retained".to_owned();
                }
                _ => {}
            },
        }
        self.editor.quit_state() == QuitState::QuitRequested
    }

    fn move_screen(&mut self, delta: isize) {
        let index =
            (self.screen.index() as isize + delta).rem_euclid(Screen::ALL.len() as isize) as usize;
        self.screen = Screen::at(index);
        self.controller.reset_selection();
        self.status = format!("{} · {}", self.screen.label(), self.screen.summary());
        if self.controller.open_attempted() {
            self.controller.set_status(self.status.clone());
        }
    }
}

fn is_shift_save_key(key: &KeyEvent) -> bool {
    key.kind == crossterm::event::KeyEventKind::Press
        && (key.code == KeyCode::Char('S')
            || (key.code == KeyCode::Char('s') && key.modifiers.contains(KeyModifiers::SHIFT)))
        && !key
            .modifiers
            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT)
}

pub fn render(frame: &mut Frame<'_>, state: &UiState, theme: &Theme) {
    let area = frame.area();
    if area.width < MIN_COLUMNS || area.height < MIN_ROWS {
        render_small_terminal(frame, area, theme);
        return;
    }

    frame.render_widget(Block::default().style(theme.base()), area);
    let content = area.inner(Margin {
        horizontal: 2,
        vertical: 0,
    });
    let sections = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(2),
            Constraint::Length(2),
            Constraint::Min(1),
            Constraint::Length(2),
        ])
        .split(content);

    render_header(frame, sections[0], state, theme);
    render_navigation(frame, sections[1], state, theme);
    render_body(frame, sections[2], area.width >= WIDE_COLUMNS, state, theme);
    render_footer(frame, sections[3], state, theme);

    if state.controller.open_attempted() {
        screens::render_overlay(frame, area, &state.controller, theme);
    }
    match state.overlay {
        Some(Overlay::Help) => render_help(frame, area, theme),
        Some(Overlay::ConfirmQuit { discard_selected }) => {
            render_quit_dialog(frame, area, discard_selected, theme);
        }
        None => {}
    }
}

fn render_header(frame: &mut Frame<'_>, area: Rect, state: &UiState, theme: &Theme) {
    let dirty = if state.is_dirty() {
        "  ● UNSAVED"
    } else {
        "  ✓ saved"
    };
    let project_name = if state.controller.open_attempted() {
        state.controller.project_name().unwrap_or("unavailable")
    } else {
        "new-project"
    };
    let row = Line::from(vec![
        Span::styled("TrpStack", theme.title()),
        Span::raw("  ·  "),
        Span::styled(format!("Project: {project_name}"), theme.text()),
        Span::styled(
            dirty,
            theme.tone(if state.is_dirty() {
                Tone::Warning
            } else {
                Tone::Success
            }),
        ),
    ]);
    let spec = Line::from(Span::styled(
        format!("Spec: {}", state.controller.path()),
        theme.muted(),
    ));
    frame.render_widget(Paragraph::new(vec![row, spec]), area);
}

fn render_navigation(frame: &mut Frame<'_>, area: Rect, state: &UiState, theme: &Theme) {
    let tabs = Tabs::new(Screen::ALL.iter().map(|screen| screen.label()))
        .select(state.screen.index())
        .highlight_style(theme.tab_highlight())
        .divider(Span::styled(" │ ", theme.muted()))
        .padding("", "");
    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Length(1), Constraint::Length(1)])
        .split(area);
    frame.render_widget(tabs, chunks[0]);
    frame.render_widget(
        Paragraph::new(Line::from(Span::styled(
            state.screen.summary(),
            theme.muted(),
        ))),
        chunks[1],
    );
}

fn render_body(
    frame: &mut Frame<'_>,
    area: Rect,
    wide_terminal: bool,
    state: &UiState,
    theme: &Theme,
) {
    let body = area.inner(Margin {
        horizontal: 0,
        vertical: 1,
    });
    if state.controller.open_attempted() {
        screens::render(
            frame,
            area,
            state.screen,
            state.editor.focus(),
            wide_terminal,
            &state.controller,
            theme,
        );
    } else if !wide_terminal {
        let focus = state.editor.focus();
        let (title, content) = match focus {
            Focus::List => ("Sections · compact view", section_panel(state.screen)),
            Focus::Details => (state.screen.label(), details_panel(state.screen)),
        };
        render_panel(frame, body, title, content, true, theme);
    } else {
        let panes = Layout::default()
            .direction(Direction::Horizontal)
            .constraints([
                Constraint::Percentage(36),
                Constraint::Length(1),
                Constraint::Min(1),
            ])
            .split(body);
        render_panel(
            frame,
            panes[0],
            "Sections",
            section_panel(state.screen),
            state.editor.focus() == Focus::List,
            theme,
        );
        render_panel(
            frame,
            panes[2],
            state.screen.label(),
            details_panel(state.screen),
            state.editor.focus() == Focus::Details,
            theme,
        );
    }
}

fn section_panel(screen: Screen) -> Text<'static> {
    let entries: &[&str] = match screen {
        Screen::Project => &["Project identity", "Default runtime", "Spec file"],
        Screen::Apps => &[
            "App services",
            "Runtime and kind",
            "Packages",
            "Dependencies",
        ],
        Screen::Databases => &["Postgres", "Redis", "MongoDB"],
        Screen::Dependencies => &["Service graph", "Health checks", "Diagnostics"],
        Screen::Preview => &["Planned files", "Changes", "Diff"],
        Screen::Generate => &["Apply plan", "Conflicts", "Result"],
        Screen::Doctor => &["Host tools", "Ports", "Diagnostics"],
    };
    Text::from(
        entries
            .iter()
            .map(|entry| Line::from(format!("  • {entry}")))
            .collect::<Vec<_>>(),
    )
}

fn details_panel(screen: Screen) -> Text<'static> {
    Text::from(vec![
        Line::from(Span::styled(
            screen.summary(),
            Style::default().add_modifier(ratatui::style::Modifier::BOLD),
        )),
        Line::from(""),
        Line::from("This workspace is edited through stack.yaml."),
        Line::from("The TypeScript bridge validates and saves changes."),
        Line::from(""),
        Line::from("Use ← / → to switch screens; ? opens help."),
    ])
}

fn render_panel(
    frame: &mut Frame<'_>,
    area: Rect,
    title: &str,
    content: Text<'static>,
    focused: bool,
    theme: &Theme,
) {
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(theme.border(focused))
        .title(Span::styled(
            format!(" {title} "),
            theme.focused_title(focused),
        ))
        .style(theme.panel(focused));
    frame.render_widget(
        Paragraph::new(content)
            .wrap(Wrap { trim: true })
            .block(block),
        area,
    );
}

fn render_footer(frame: &mut Frame<'_>, area: Rect, state: &UiState, theme: &Theme) {
    let status_text = if state.controller.open_attempted() {
        state.controller.status()
    } else {
        &state.status
    };
    let status = Line::from(vec![
        Span::styled("● ", theme.tone(Tone::Info)),
        Span::styled(status_text, theme.text()),
    ]);
    let hints = if state.controller.open_attempted() {
        Line::from(vec![
            Span::styled("?", theme.title()),
            Span::raw(" Help · "),
            Span::styled("←/→", theme.title()),
            Span::raw(" Tabs · "),
            Span::styled("Tab", theme.title()),
            Span::raw(" Focus · "),
            Span::styled("S/^S", theme.title()),
            Span::raw(" Save · "),
            Span::styled("a/e/d", theme.title()),
            Span::raw(" Edit · "),
            Span::styled("p/g", theme.title()),
            Span::raw(" Preview/Generate · "),
            Span::styled("q", theme.title()),
            Span::raw(" Quit"),
        ])
    } else {
        Line::from(vec![
            Span::styled("?", theme.title()),
            Span::styled(" Help   ", theme.muted()),
            Span::styled("←/→", theme.title()),
            Span::styled(" Screens   ", theme.muted()),
            Span::styled("Tab", theme.title()),
            Span::styled(" Pane  ", theme.muted()),
            Span::styled("Shift+S", theme.title()),
            Span::styled(" Save  ", theme.muted()),
            Span::styled("p", theme.title()),
            Span::styled(" Preview  ", theme.muted()),
            Span::styled("g", theme.title()),
            Span::styled(" Generate  ", theme.muted()),
            Span::styled("q", theme.title()),
            Span::styled(" Quit", theme.muted()),
        ])
    };
    frame.render_widget(Paragraph::new(vec![status, hints]), area);
}

fn render_small_terminal(frame: &mut Frame<'_>, area: Rect, theme: &Theme) {
    frame.render_widget(Block::default().style(theme.base()), area);
    let message =
        "TrpStack needs at least 80 columns × 24 rows. Resize the terminal or use the CLI.";
    let panel = centered_rect(area, 80, 5);
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(theme.border(true))
        .title(Span::styled(
            " Terminal too small ",
            theme.focused_title(true),
        ));
    frame.render_widget(
        Paragraph::new(message)
            .alignment(ratatui::layout::Alignment::Center)
            .wrap(Wrap { trim: true })
            .block(block),
        panel,
    );
}

fn render_help(frame: &mut Frame<'_>, area: Rect, theme: &Theme) {
    let dialog = centered_rect(area, 76, 18);
    frame.render_widget(Clear, dialog);
    let lines = vec![
        Line::from(Span::styled("Keyboard navigation", theme.title())),
        Line::from("← / →   Previous or next screen tab"),
        Line::from("Tab / Shift+Tab   Move pane focus (compact view switches pane)"),
        Line::from("Shift+S / Ctrl+S  Validate and save the current draft"),
        Line::from("p       Open Preview"),
        Line::from("g       Open Generate; Enter asks before writing, y confirms"),
        Line::from("Preview: Enter/r refreshes · Generate: r refreshes plan"),
        Line::from("Doctor: Enter/r refreshes read-only tool, port and validation checks"),
        Line::from("a/e/d   Add, edit, or delete selected apps/databases"),
        Line::from("Ctrl+Z/Y Undo or redo an accepted draft edit"),
        Line::from("r       Reopen the spec; dirty drafts require confirmation"),
        Line::from("q       Quit; unsaved changes require confirmation"),
        Line::from("Esc     Close help or cancel the current dialog"),
        Line::from(""),
        Line::from(Span::styled(
            "stack.yaml is authoritative; the bridge owns validation and writes.",
            theme.muted(),
        )),
        Line::from("Press ? or Esc to close"),
    ];
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(theme.border(true))
        .title(Span::styled(" Help ", theme.focused_title(true)))
        .style(theme.dialog_surface());
    frame.render_widget(
        Paragraph::new(lines).block(block).wrap(Wrap { trim: true }),
        dialog,
    );
}

fn render_quit_dialog(frame: &mut Frame<'_>, area: Rect, discard_selected: bool, theme: &Theme) {
    let dialog = centered_rect(area, 60, 9);
    frame.render_widget(Clear, dialog);
    let cancel_style = if discard_selected {
        theme.text()
    } else {
        theme.focused_title(true)
    };
    let discard_style = if discard_selected {
        theme
            .tone(Tone::Error)
            .add_modifier(ratatui::style::Modifier::REVERSED)
    } else {
        theme.text()
    };
    let lines = vec![
        Line::from("Discard unsaved changes and quit?"),
        Line::from(""),
        Line::from(vec![
            Span::styled(" [ Keep editing ] ", cancel_style),
            Span::raw("  "),
            Span::styled(" [ Discard draft ] ", discard_style),
        ]),
        Line::from(Span::styled(
            "Default: Keep editing · ←/→ then Enter",
            theme.muted(),
        )),
    ];
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(theme.border(true))
        .title(Span::styled(" Confirm quit ", theme.focused_title(true)))
        .style(theme.dialog_surface());
    frame.render_widget(
        Paragraph::new(lines).block(block).wrap(Wrap { trim: true }),
        dialog,
    );
}

fn centered_rect(area: Rect, max_width: u16, max_height: u16) -> Rect {
    let width = area.width.min(max_width).max(1);
    let height = area.height.min(max_height).max(1);
    Rect::new(
        area.x + area.width.saturating_sub(width) / 2,
        area.y + area.height.saturating_sub(height) / 2,
        width,
        height,
    )
}
