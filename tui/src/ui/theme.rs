use ratatui::style::{Color, Modifier, Style};

const BACKGROUND: Color = Color::Rgb(16, 20, 23);
const SURFACE: Color = Color::Rgb(25, 32, 37);
const FOCUSED_SURFACE: Color = Color::Rgb(37, 49, 56);
const BORDER: Color = Color::Rgb(53, 67, 75);
const TEXT: Color = Color::Rgb(230, 235, 232);
const MUTED: Color = Color::Rgb(156, 170, 168);
const ACCENT: Color = Color::Rgb(101, 214, 173);
const ACCENT_TEXT: Color = Color::Rgb(16, 20, 23);
const SUCCESS: Color = Color::Rgb(125, 217, 170);
const WARNING: Color = Color::Rgb(240, 198, 116);
const ERROR: Color = Color::Rgb(242, 139, 130);
const INFO: Color = Color::Rgb(143, 200, 240);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Tone {
    Normal,
    Success,
    Warning,
    Error,
    Info,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Theme {
    color_enabled: bool,
}

impl Theme {
    pub fn from_environment() -> Self {
        Self::resolve(
            std::env::var_os("NO_COLOR").is_some(),
            std::env::var("TERM").ok().as_deref(),
        )
    }

    pub fn resolve(no_color: bool, term: Option<&str>) -> Self {
        let monochrome_term = term.is_some_and(|value| {
            let value = value.to_ascii_lowercase();
            value == "dumb" || value == "vt100" || value.contains("mono")
        });
        Self {
            color_enabled: !no_color && !monochrome_term,
        }
    }

    pub fn color_enabled(self) -> bool {
        self.color_enabled
    }

    pub fn base(self) -> Style {
        if self.color_enabled {
            Style::default().fg(TEXT).bg(BACKGROUND)
        } else {
            Style::default()
        }
    }

    pub fn text(self) -> Style {
        if self.color_enabled {
            Style::default().fg(TEXT)
        } else {
            Style::default()
        }
    }

    pub fn title(self) -> Style {
        if self.color_enabled {
            Style::default().fg(ACCENT).add_modifier(Modifier::BOLD)
        } else {
            Style::default().add_modifier(Modifier::BOLD)
        }
    }

    pub fn muted(self) -> Style {
        if self.color_enabled {
            Style::default().fg(MUTED)
        } else {
            Style::default().add_modifier(Modifier::DIM)
        }
    }

    pub fn border(self, focused: bool) -> Style {
        if self.color_enabled {
            Style::default().fg(if focused { ACCENT } else { BORDER })
        } else if focused {
            Style::default().add_modifier(Modifier::REVERSED)
        } else {
            Style::default()
        }
    }

    pub fn focused_title(self, focused: bool) -> Style {
        if self.color_enabled {
            if focused {
                Style::default()
                    .fg(ACCENT_TEXT)
                    .bg(ACCENT)
                    .add_modifier(Modifier::BOLD)
            } else {
                self.title()
            }
        } else if focused {
            Style::default().add_modifier(Modifier::REVERSED | Modifier::BOLD)
        } else {
            Style::default().add_modifier(Modifier::BOLD)
        }
    }

    pub fn panel(self, focused: bool) -> Style {
        if self.color_enabled {
            Style::default()
                .fg(TEXT)
                .bg(if focused { FOCUSED_SURFACE } else { SURFACE })
        } else {
            Style::default()
        }
    }

    pub fn tab_highlight(self) -> Style {
        if self.color_enabled {
            Style::default()
                .fg(ACCENT_TEXT)
                .bg(ACCENT)
                .add_modifier(Modifier::BOLD)
        } else {
            Style::default().add_modifier(Modifier::REVERSED | Modifier::BOLD)
        }
    }

    pub fn tone(self, tone: Tone) -> Style {
        if self.color_enabled {
            let color = match tone {
                Tone::Normal => TEXT,
                Tone::Success => SUCCESS,
                Tone::Warning => WARNING,
                Tone::Error => ERROR,
                Tone::Info => INFO,
            };
            Style::default().fg(color)
        } else {
            let modifier = match tone {
                Tone::Normal | Tone::Info => Modifier::empty(),
                Tone::Success | Tone::Error => Modifier::BOLD,
                Tone::Warning => Modifier::UNDERLINED,
            };
            Style::default().add_modifier(modifier)
        }
    }

    pub fn dialog_surface(self) -> Style {
        if self.color_enabled {
            Style::default().fg(TEXT).bg(SURFACE)
        } else {
            Style::default()
        }
    }
}
