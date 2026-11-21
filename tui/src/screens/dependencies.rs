use super::{diagnostics_lines, Panels, ScreenController};
use crate::ui::UiTheme;
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let names = controller.app_names();
    let selected = controller.selected();
    let mut left = names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let dependencies = controller
                .spec()
                .and_then(|spec| spec.get("apps"))
                .and_then(|apps| apps.get(name))
                .and_then(|app| app.get("depends_on"))
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .filter(|items| !items.is_empty())
                .unwrap_or_else(|| "none".to_owned());
            Line::from(vec![
                Span::styled(
                    if index == selected { "› " } else { "  " },
                    if index == selected {
                        theme.focused_title(true)
                    } else {
                        theme.text()
                    },
                ),
                Span::styled(name.clone(), theme.title()),
                Span::raw(format!(" → {dependencies}")),
            ])
        })
        .collect::<Vec<_>>();
    if names.is_empty() {
        left.push(Line::from("No app dependencies"));
    }
    left.push(Line::from(""));
    left.push(Line::from(Span::styled(
        "Enter/e edits dependencies",
        theme.muted(),
    )));

    let mut right = vec![
        Line::from(Span::styled("Dependency diagnostics", theme.title())),
        Line::from(""),
    ];
    let issues = diagnostics_lines(controller, None, theme);
    if issues.is_empty() {
        right.push(Line::from("No dependency errors reported by the bridge."));
    } else {
        right.extend(issues.into_iter().filter(|line| {
            line.spans.iter().any(|span| {
                span.content.contains("DEPENDENCY") || span.content.contains("depends_on")
            })
        }));
        if right.len() == 2 {
            right.push(Line::from("No dependency errors reported by the bridge."));
        }
    }
    Panels {
        left_title: "App dependencies".to_owned(),
        left: Text::from(left),
        right_title: "Validation".to_owned(),
        right: Text::from(right),
    }
}
