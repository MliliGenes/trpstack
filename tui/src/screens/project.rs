use super::{diagnostics_lines, Panels, ScreenController};
use crate::ui::UiTheme;
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let spec = controller.spec();
    let project = spec
        .and_then(|value| value.get("project"))
        .and_then(Value::as_str)
        .unwrap_or("(missing)");
    let runtime = spec
        .and_then(|value| value.get("runtime"))
        .and_then(Value::as_str)
        .unwrap_or("bun (default)");
    let selected = controller.field_selected();
    let left = Text::from(vec![
        field_line(0, selected, "Project", project, theme),
        field_line(1, selected, "Runtime", runtime, theme),
        Line::from(""),
        Line::from(Span::styled(
            "Enter/e edits the selected value",
            theme.muted(),
        )),
    ]);
    let mut right = vec![
        Line::from(Span::styled("Project settings", theme.title())),
        Line::from(""),
        Line::from(format!("Name: {project}")),
        Line::from(format!("Default runtime: {runtime}")),
        Line::from(""),
        Line::from(Span::styled(
            "Runtime choices are validated by the bridge.",
            theme.muted(),
        )),
    ];
    right.extend(diagnostics_lines(controller, Some("project"), theme));
    Panels {
        left_title: "Project fields".to_owned(),
        left,
        right_title: "Project".to_owned(),
        right: Text::from(right),
    }
}

fn field_line(
    index: usize,
    selected: usize,
    label: &str,
    value: &str,
    theme: &UiTheme,
) -> Line<'static> {
    let marker = if index == selected { "› " } else { "  " };
    let style = if index == selected {
        theme.focused_title(true)
    } else {
        theme.text()
    };
    Line::from(vec![
        Span::styled(marker, style),
        Span::styled(format!("{label}: "), theme.title()),
        Span::raw(value.to_owned()),
    ])
}
