mod shell;
mod theme;

use crate::screens::BridgeApi;
use crate::transport::BridgeClient;
use crossterm::event::{self, Event};
use shell::{render, UiState};
use std::io::{self, IsTerminal};
use theme::Theme;

pub use shell::{Screen, UiState as ShellState};
pub use theme::Theme as UiTheme;
pub use theme::Tone;

pub fn run() -> io::Result<()> {
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return Err(io::Error::new(
            io::ErrorKind::NotConnected,
            "requires an interactive terminal; use the trpstack CLI for headless operation",
        ));
    }

    let theme = Theme::from_environment();
    let mut state = UiState::default();
    let mut terminal = ratatui::try_init()?;
    let mut bridge = BridgeClient::discover();
    state.open(&mut bridge, "stack.yaml");
    let result = event_loop(&mut terminal, &mut state, &theme, &mut bridge);
    let shutdown = bridge.shutdown();
    let restore = ratatui::try_restore();
    result.and(shutdown.map_err(io::Error::other)).and(restore)
}

fn event_loop(
    terminal: &mut ratatui::DefaultTerminal,
    state: &mut UiState,
    theme: &Theme,
    bridge: &mut impl BridgeApi,
) -> io::Result<()> {
    loop {
        terminal.draw(|frame| render(frame, state, theme))?;
        match event::read()? {
            Event::Key(key) if state.handle_key_with_bridge(key, bridge) => return Ok(()),
            Event::Resize(_, _) | Event::Key(_) | Event::Mouse(_) | Event::Paste(_) => {}
            _ => {}
        }
    }
}

pub use shell::render as render_shell;

#[cfg(test)]
mod tests;
